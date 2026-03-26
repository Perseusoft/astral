import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  jsonb,
  real,
  boolean,
  index,
  unique,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ─── Users ──────────────────────────────────────────────────────────────────

export const users = pgTable("users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  displayName: varchar("display_name", { length: 100 }).notNull(),
  locale: varchar("locale", { length: 10 }).notNull().default("en-US"),
  avatarSeed: varchar("avatar_seed", { length: 64 }).notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  passkeys: many(passkeys),
  sessions: many(sessions),
  connectors: many(connectors),
  componentConfigs: many(componentConfigs),
  agents: many(agents),
  shortcuts: many(shortcuts),
  history: many(history),
  voiceConfig: one(voiceConfigs),
}));

// ─── Passkeys ───────────────────────────────────────────────────────────────

export const passkeys = pgTable("passkeys", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  credentialId: text("credential_id").notNull().unique(),
  publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const passkeysRelations = relations(passkeys, ({ one }) => ({
  user: one(users, { fields: [passkeys.userId], references: [users.id] }),
}));

// ─── Sessions ───────────────────────────────────────────────────────────────

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  deviceId: varchar("device_id", { length: 255 }).notNull(),
  jwtHash: varchar("jwt_hash", { length: 64 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

// ─── Connectors ─────────────────────────────────────────────────────────────

export const connectors = pgTable("connectors", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  serviceId: varchar("service_id", { length: 50 }).notNull(),
  serviceName: varchar("service_name", { length: 100 }).notNull(),
  uadpEndpoint: text("uadp_endpoint").notNull(),
  encryptedToken: text("encrypted_token").notNull(),
  tokenIv: varchar("token_iv", { length: 32 }).notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
});

export const connectorsRelations = relations(connectors, ({ one }) => ({
  user: one(users, { fields: [connectors.userId], references: [users.id] }),
}));

// ─── Component Configs ──────────────────────────────────────────────────────

export const componentConfigs = pgTable(
  "component_configs",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    uadpType: varchar("uadp_type", { length: 100 }).notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("uq_user_uadp_type").on(table.userId, table.uadpType)]
);

export const componentConfigsRelations = relations(componentConfigs, ({ one }) => ({
  user: one(users, { fields: [componentConfigs.userId], references: [users.id] }),
}));

// ─── Agents ─────────────────────────────────────────────────────────────────

export const agents = pgTable("agents", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 200 }).notNull(),
  systemPrompt: text("system_prompt").notNull().default(""),
  model: varchar("model", { length: 100 }).notNull().default("claude-sonnet-4-6"),
  toolsEnabled: jsonb("tools_enabled").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastActive: timestamp("last_active", { withTimezone: true }).notNull().defaultNow(),
});

export const agentsRelations = relations(agents, ({ one, many }) => ({
  user: one(users, { fields: [agents.userId], references: [users.id] }),
  memory: many(agentMemory),
  history: many(history),
}));

// ─── Agent Memory ───────────────────────────────────────────────────────────

export const agentMemory = pgTable("agent_memory", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  role: varchar("role", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const agentMemoryRelations = relations(agentMemory, ({ one }) => ({
  agent: one(agents, { fields: [agentMemory.agentId], references: [agents.id] }),
}));

// ─── Shortcuts ──────────────────────────────────────────────────────────────

export const shortcuts = pgTable(
  "shortcuts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trigger: varchar("trigger", { length: 100 }).notNull(),
    action: text("action").notNull(),
    description: varchar("description", { length: 500 }).notNull().default(""),
    icon: varchar("icon", { length: 50 }).notNull().default("command"),
  },
  (table) => [unique("uq_user_trigger").on(table.userId, table.trigger)]
);

export const shortcutsRelations = relations(shortcuts, ({ one }) => ({
  user: one(users, { fields: [shortcuts.userId], references: [users.id] }),
}));

// ─── History ────────────────────────────────────────────────────────────────

export const history = pgTable(
  "history",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    role: varchar("role", { length: 20 }).notNull(),
    content: text("content").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_history_user_created").on(table.userId, table.createdAt)]
);

export const historyRelations = relations(history, ({ one }) => ({
  user: one(users, { fields: [history.userId], references: [users.id] }),
  agent: one(agents, { fields: [history.agentId], references: [agents.id] }),
}));

// ─── Voice Configs ──────────────────────────────────────────────────────────

export const voiceConfigs = pgTable("voice_configs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" })
    .unique(),
  ttsModel: varchar("tts_model", { length: 100 }).notNull().default("magpie-tts-multilingual"),
  ttsVoice: varchar("tts_voice", { length: 200 })
    .notNull()
    .default("Magpie-Multilingual.ES-MX.Sofia"),
  sttModel: varchar("stt_model", { length: 100 }).notNull().default("nemotron-asr-streaming"),
  sttLanguage: varchar("stt_language", { length: 10 }).notNull().default("es-MX"),
  speakingSpeed: real("speaking_speed").notNull().default(1.0),
  wakeWordEnabled: boolean("wake_word_enabled").notNull().default(false),
});

export const voiceConfigsRelations = relations(voiceConfigs, ({ one }) => ({
  user: one(users, { fields: [voiceConfigs.userId], references: [users.id] }),
}));
