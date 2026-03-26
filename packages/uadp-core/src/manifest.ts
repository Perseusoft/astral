import { z } from 'zod';

// ---------------------------------------------------------------------------
// AI Hints — optional instructions from the service to the agent
// ---------------------------------------------------------------------------

export const AiHintsSchema = z.object({
  hints_version: z.string(),
  instructions: z.string(),
});

export type AiHints = z.infer<typeof AiHintsSchema>;

// ---------------------------------------------------------------------------
// Pagination config
// ---------------------------------------------------------------------------

export const PaginationConfigSchema = z.object({
  strategy: z.string(),
  default_page_size: z.number(),
  max: z.number().optional(),
});

export type PaginationConfig = z.infer<typeof PaginationConfigSchema>;

// ---------------------------------------------------------------------------
// Auth config
// ---------------------------------------------------------------------------

export const AuthConfigSchema = z.object({
  type: z.string(),
  challenge_endpoint: z.string(),
});

export type AuthConfig = z.infer<typeof AuthConfigSchema>;

// ---------------------------------------------------------------------------
// UadpManifest — matches /.well-known/uadp.json
// ---------------------------------------------------------------------------

export const UadpManifestSchema = z.object({
  provider: z.string(),
  category: z.string(),
  schema_types: z.array(z.string()),
  actions: z.array(z.string()),
  endpoints: z.record(z.string(), z.string()),
  auth: AuthConfigSchema,
  pagination: PaginationConfigSchema,
  ai_hints: AiHintsSchema.optional(),
  security_tier: z.enum(['standard', 'elevated']),
});

export type UadpManifest = z.infer<typeof UadpManifestSchema>;
