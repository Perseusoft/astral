import { Elysia, t } from "elysia";
import { SignJWT } from "jose";
import { v7 as uuidv7 } from "uuid";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import {
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { db, schema } from "../db/index.js";
import { eq } from "drizzle-orm";
import { JWT_SECRET } from "../config.js";

const JWT_TTL = parseInt(process.env.JWT_TTL ?? "3600", 10);
const WEBAUTHN_RP_ID = process.env.WEBAUTHN_RP_ID ?? "localhost";
const WEBAUTHN_RP_NAME = process.env.WEBAUTHN_RP_NAME ?? "Astral Sentinel (dev)";
const WEBAUTHN_ORIGIN = process.env.WEBAUTHN_ORIGIN ?? "http://localhost:1420";

// In-memory challenge store (dev). In production use Redis or DB.
const challengeStore = new Map<
  string,
  { challenge: string; userId?: string; expiresAt: number }
>();

// Cleanup expired challenges every 5 minutes
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of challengeStore) {
    if (now >= entry.expiresAt) challengeStore.delete(key);
  }
}, 300_000);
if (typeof cleanupTimer === "object" && "unref" in cleanupTimer) {
  (cleanupTimer as NodeJS.Timeout).unref();
}

function generateChallenge(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url");
}

function hashJwt(jwt: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(jwt)));
}

export const authRoutes = new Elysia({ prefix: "/auth" })
  // ─── Generate Challenge ─────────────────────────────────────────────────
  .post(
    "/challenge",
    async ({ body }) => {
      const sessionId = uuidv7();
      const challenge = generateChallenge();

      challengeStore.set(sessionId, {
        challenge,
        userId: body.user_id,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });

      return {
        challenge,
        session_id: sessionId,
        rp: { id: WEBAUTHN_RP_ID, name: WEBAUTHN_RP_NAME },
        origin: WEBAUTHN_ORIGIN,
        timeout: 300_000,
      };
    },
    {
      body: t.Object({
        user_id: t.Optional(t.String()),
      }),
    }
  )

  // ─── Register (create user + passkey) ───────────────────────────────────
  .post(
    "/register",
    async ({ body, set }) => {
      const { session_id, display_name, locale, credential_id, public_key } = body;

      const session = challengeStore.get(session_id);
      if (!session) {
        set.status = 400;
        return { error: "Invalid or expired challenge session" };
      }
      challengeStore.delete(session_id);

      const userId = uuidv7();
      const passkeyId = uuidv7();

      await db.insert(schema.users).values({
        id: userId,
        displayName: display_name,
        locale: locale ?? "en-US",
        avatarSeed: Buffer.from(
          crypto.getRandomValues(new Uint8Array(32))
        ).toString("hex"),
      });

      await db.insert(schema.passkeys).values({
        id: passkeyId,
        userId,
        credentialId: credential_id,
        publicKey: public_key,
        counter: 0,
      });

      // Create default voice config
      await db.insert(schema.voiceConfigs).values({
        id: uuidv7(),
        userId,
      });

      return { user_id: userId, passkey_id: passkeyId };
    },
    {
      body: t.Object({
        session_id: t.String(),
        display_name: t.String({ minLength: 1, maxLength: 100 }),
        locale: t.Optional(t.String()),
        credential_id: t.String(),
        public_key: t.String(),
      }),
    }
  )

  // ─── Verify (authenticate + issue JWT) ──────────────────────────────────
  .post(
    "/verify",
    async ({ body, set }) => {
      const {
        session_id,
        credential_id,
        authenticator_data,
        client_data_json,
        signature,
      } = body;

      const session = challengeStore.get(session_id);
      if (!session) {
        set.status = 400;
        return { error: "Invalid or expired challenge session" };
      }
      challengeStore.delete(session_id);

      // Look up passkey by credential_id
      const [passkey] = await db
        .select()
        .from(schema.passkeys)
        .where(eq(schema.passkeys.credentialId, credential_id))
        .limit(1);

      if (!passkey) {
        set.status = 401;
        return { error: "Unknown credential" };
      }

      // If the challenge was requested for a specific user (session.userId),
      // the credential presented at /verify must belong to that same user.
      // Without this check an attacker who knows any credential_id (they are
      // not secret per the WebAuthn spec — they're broadcast in
      // allowCredentials on every login) could authenticate as a different
      // user than the one the challenge was issued for.
      if (session.userId && session.userId !== passkey.userId) {
        set.status = 401;
        return { error: "Credential does not match challenge session" };
      }

      // Reconstruct the WebAuthn AuthenticationResponseJSON shape expected by
      // @simplewebauthn/server from the flat fields the client sends.
      const authenticationResponse: AuthenticationResponseJSON = {
        id: credential_id,
        rawId: credential_id,
        response: {
          clientDataJSON: client_data_json,
          authenticatorData: authenticator_data,
          signature,
        },
        clientExtensionResults: {},
        type: "public-key",
      };

      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: authenticationResponse,
          expectedChallenge: session.challenge,
          expectedOrigin: WEBAUTHN_ORIGIN,
          expectedRPID: WEBAUTHN_RP_ID,
          credential: {
            id: passkey.credentialId,
            publicKey: isoBase64URL.toBuffer(passkey.publicKey),
            counter: passkey.counter,
          },
        });
      } catch (err) {
        set.status = 401;
        return {
          error: "WebAuthn assertion verification failed",
          details: err instanceof Error ? err.message : String(err),
        };
      }

      if (!verification.verified) {
        set.status = 401;
        return { error: "WebAuthn assertion verification failed" };
      }

      // Persist the authenticator-reported counter (never trust a blind
      // increment — it must strictly increase to guard against cloned
      // authenticators/replay).
      await db
        .update(schema.passkeys)
        .set({ counter: verification.authenticationInfo.newCounter })
        .where(eq(schema.passkeys.id, passkey.id));

      const deviceId = body.device_id ?? "unknown-device";

      const scopes = [
        "sentinel:read",
        "sentinel:write",
        "sentinel:connectors",
        "sentinel:agents",
        "sentinel:history",
      ];

      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + JWT_TTL;

      const jwt = await new SignJWT({
        user_id: passkey.userId,
        scopes,
        device_id: deviceId,
      })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt(now)
        .setExpirationTime(expiresAt)
        .sign(JWT_SECRET);

      // Store session
      const jwtHash = hashJwt(jwt);
      await db.insert(schema.sessions).values({
        id: uuidv7(),
        userId: passkey.userId,
        deviceId,
        jwtHash,
        expiresAt: new Date(expiresAt * 1000),
      });

      return {
        jwt,
        expires_at: expiresAt,
        user_id: passkey.userId,
      };
    },
    {
      body: t.Object({
        session_id: t.String(),
        credential_id: t.String(),
        authenticator_data: t.String(),
        client_data_json: t.String(),
        signature: t.String(),
        device_id: t.Optional(t.String()),
      }),
    }
  )

  // ─── Logout ─────────────────────────────────────────────────────────────
  .delete("/session", async ({ headers, set }) => {
    const authorization = headers["authorization"];
    if (!authorization?.startsWith("Bearer ")) {
      set.status = 401;
      return { error: "Missing authorization" };
    }

    const token = authorization.slice(7);
    const jwtHash = hashJwt(token);

    await db
      .delete(schema.sessions)
      .where(eq(schema.sessions.jwtHash, jwtHash));

    set.status = 204;
    return null;
  });
