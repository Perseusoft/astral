/**
 * Seed script for astral-sentinel development database.
 * Run with: bun run src/db/seed.ts
 */
import { v7 as uuidv7 } from "uuid";
import { db, schema } from "./index.js";

function randomBase64Url(byteLength: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(byteLength))).toString(
    "base64url"
  );
}

async function seed() {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Refusing to run db:seed with NODE_ENV=production — this script inserts a well-known dev user, connector, and passkey credential into the database."
    );
  }

  console.log("Seeding astral-sentinel database...");

  // ─── Test User ────────────────────────────────────────────────────────
  const userId = uuidv7();
  await db.insert(schema.users).values({
    id: userId,
    displayName: "Dev User",
    locale: "es-MX",
    avatarSeed: "dev-avatar-seed-deterministic-2024",
  });
  console.log(`  Created user: ${userId}`);

  // ─── Passkey (fake credential for dev) ────────────────────────────────
  // credentialId is randomly generated per seed run rather than hardcoded:
  // WebAuthn credential IDs aren't secret, but a fixed, publicly-known value
  // committed to source lets anyone probe any deployment seeded from this
  // script with a known-valid /auth/verify credential_id.
  const passkeyId = uuidv7();
  await db.insert(schema.passkeys).values({
    id: passkeyId,
    userId,
    credentialId: randomBase64Url(32),
    // NOTE: this is not a real COSE-encoded public key, so this seeded
    // passkey cannot complete a real WebAuthn assertion via /auth/verify.
    // It exists only to satisfy FK/schema constraints for other seeded rows.
    publicKey: randomBase64Url(32),
    counter: 0,
  });
  console.log(`  Created passkey: ${passkeyId}`);

  // ─── Connector (Nova service) ─────────────────────────────────────────
  const connectorId = uuidv7();
  await db.insert(schema.connectors).values({
    id: connectorId,
    userId,
    serviceId: "nova",
    serviceName: "Nova Social",
    uadpEndpoint: "uadp://nova.cosmos.local",
    encryptedToken: "ZmFrZS1lbmNyeXB0ZWQtdG9rZW4", // fake base64 encrypted token
    tokenIv: "ZmFrZS1pdi0xMjM0NTY3OA==", // fake base64 IV
    scopes: ["feed:read", "post:write"],
  });
  console.log(`  Created connector: nova (${connectorId})`);

  // ─── Agent Instance ───────────────────────────────────────────────────
  const agentId = uuidv7();
  await db.insert(schema.agents).values({
    id: agentId,
    userId,
    name: "General Assistant",
    systemPrompt:
      "Eres un asistente general dentro del navegador Astral. Ayudas al usuario con tareas cotidianas, buscas informacion y gestionas sus servicios conectados.",
    model: "claude-sonnet-4-6",
    toolsEnabled: ["nova", "orbit"],
  });
  console.log(`  Created agent: General Assistant (${agentId})`);

  // ─── Agent Memory (initial context) ───────────────────────────────────
  await db.insert(schema.agentMemory).values({
    id: uuidv7(),
    agentId,
    content: "El usuario prefiere respuestas en espanol y comunicacion directa.",
    role: "system",
  });

  // ─── Shortcuts ────────────────────────────────────────────────────────
  const shortcut1Id = uuidv7();
  const shortcut2Id = uuidv7();
  await db.insert(schema.shortcuts).values([
    {
      id: shortcut1Id,
      userId,
      trigger: "/finanzas",
      action: "Muestra un resumen de mis finanzas del mes actual usando los datos de mis conectores bancarios.",
      description: "Resumen financiero mensual",
      icon: "wallet",
    },
    {
      id: shortcut2Id,
      userId,
      trigger: "/noticias",
      action: "Dame un resumen de las noticias mas relevantes del dia basandote en mis feeds de Nova.",
      description: "Resumen de noticias del dia",
      icon: "newspaper",
    },
  ]);
  console.log(`  Created shortcuts: /finanzas, /noticias`);

  // ─── Voice Config (defaults for es-MX) ────────────────────────────────
  const voiceId = uuidv7();
  await db.insert(schema.voiceConfigs).values({
    id: voiceId,
    userId,
    ttsModel: "magpie-tts-multilingual",
    ttsVoice: "Magpie-Multilingual.ES-MX.Sofia",
    sttModel: "nemotron-asr-streaming",
    sttLanguage: "es-MX",
    speakingSpeed: 1.0,
    wakeWordEnabled: false,
  });
  console.log(`  Created voice config: ${voiceId}`);

  // ─── Component Config (default for uadp:post) ────────────────────────
  const configId = uuidv7();
  await db.insert(schema.componentConfigs).values({
    id: configId,
    userId,
    uadpType: "uadp:post",
    config: {
      layout: "card",
      show_media: true,
      show_reactions: true,
      max_text_lines: 6,
      theme_variant: "default",
    },
  });
  console.log(`  Created component config: uadp:post (${configId})`);

  console.log("\nSeed completed successfully.");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
