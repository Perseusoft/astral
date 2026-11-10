import { Elysia, t } from "elysia";
import { SignJWT } from "jose";
import { v7 as uuidv7 } from "uuid";
import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { db, schema } from "../db/index.js";
import { eq } from "drizzle-orm";
import {
  JWT_SECRET,
  JWT_ISSUER,
  JWT_AUDIENCE,
  STRICT_REGISTRATION,
  MAX_CHALLENGES_PER_CLIENT,
  WEBAUTHN_RP_ID,
  WEBAUTHN_ORIGIN,
} from "../config.js";
import { hashJwt } from "../middleware/claims.js";
import { clientIp } from "../middleware/ratelimit.js";
import { ChallengeStore, checkClientData } from "../auth/challenge-store.js";

const JWT_TTL = parseInt(process.env.JWT_TTL ?? "3600", 10);
const WEBAUTHN_RP_NAME = process.env.WEBAUTHN_RP_NAME ?? "Astral Sentinel (dev)";

// In-memory challenge store, bounded by size (10k), TTL (5 min) and a
// per-client cap (SENTINEL_MAX_CHALLENGES_PER_CLIENT, default 5).
const challengeStore = new ChallengeStore(10_000, 5 * 60 * 1000, MAX_CHALLENGES_PER_CLIENT);

function generateChallenge(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url");
}

export const authRoutes = new Elysia({ prefix: "/auth" })
  // ─── Generate Challenge ─────────────────────────────────────────────────
  .post(
    "/challenge",
    async ({ body, request }) => {
      const sessionId = uuidv7();
      const challenge = generateChallenge();

      challengeStore.put(sessionId, challenge, body.user_id, Date.now(), clientIp(request));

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
        user_id: t.Optional(t.String({ maxLength: 64 })),
      }),
    }
  )

  // ─── Register (create user + passkey) ───────────────────────────────────
  .post(
    "/register",
    async ({ body, set }) => {
      const { session_id, display_name, locale } = body;
      let { credential_id, public_key } = body;

      // The challenge must be one this server issued and not yet expired.
      const session = challengeStore.take(session_id);
      if (!session) {
        set.status = 400;
        return { error: "Invalid or expired challenge session" };
      }

      if (STRICT_REGISTRATION) {
        // Full attestation verification (SENTINEL_STRICT_REGISTRATION=true).
        if (!body.client_data_json || !body.attestation_object) {
          set.status = 400;
          return { error: "Attestation required" };
        }
        try {
          const response: RegistrationResponseJSON = {
            id: credential_id,
            rawId: credential_id,
            type: "public-key",
            clientExtensionResults: {},
            response: {
              clientDataJSON: body.client_data_json,
              attestationObject: body.attestation_object,
            },
          };
          const result = await verifyRegistrationResponse({
            response,
            expectedChallenge: session.challenge,
            expectedOrigin: WEBAUTHN_ORIGIN,
            expectedRPID: WEBAUTHN_RP_ID,
          });
          if (!result.verified) throw new Error("not verified");
          credential_id = result.registrationInfo.credential.id;
          public_key = isoBase64URL.fromBuffer(result.registrationInfo.credential.publicKey);
        } catch (err) {
          console.warn("[sentinel] registration attestation failed:", err);
          set.status = 400;
          return { error: "Registration verification failed" };
        }
      } else if (body.client_data_json) {
        // Lenient mode: clients that do send clientDataJSON are still checked
        // against the challenge we issued and the configured origin.
        const ok = checkClientData(body.client_data_json, {
          type: "webauthn.create",
          challenge: session.challenge,
          origin: WEBAUTHN_ORIGIN,
        });
        if (!ok) {
          set.status = 400;
          return { error: "Registration verification failed" };
        }
      }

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
        session_id: t.String({ maxLength: 64 }),
        display_name: t.String({ minLength: 1, maxLength: 100 }),
        locale: t.Optional(t.String()),
        credential_id: t.String({ minLength: 1, maxLength: 1024 }),
        public_key: t.String({ minLength: 1, maxLength: 4096 }),
        client_data_json: t.Optional(t.String({ maxLength: 4096 })),
        attestation_object: t.Optional(t.String({ maxLength: 16384 })),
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

      const session = challengeStore.take(session_id);
      if (!session) {
        set.status = 400;
        return { error: "Invalid or expired challenge session" };
      }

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
        // Detail stays in the server log; the client gets a fixed message.
        console.warn("[sentinel] assertion verification failed:", err);
        set.status = 401;
        return { error: "WebAuthn assertion verification failed" };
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
        .setIssuer(JWT_ISSUER)
        .setAudience(JWT_AUDIENCE)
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
        session_id: t.String({ maxLength: 64 }),
        credential_id: t.String({ maxLength: 1024 }),
        authenticator_data: t.String({ maxLength: 4096 }),
        client_data_json: t.String({ maxLength: 4096 }),
        signature: t.String({ maxLength: 4096 }),
        device_id: t.Optional(t.String({ maxLength: 255 })),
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
