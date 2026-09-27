import { z } from 'zod';
import {
  PrescriptiveRenderingSchema,
  RenderCapabilitiesSchema,
} from './rendering';
import { I18nOverlaySchema, LanguagesSchema } from './language';
import { NavigationSchema, checkNavigationLanguages } from './navigation';

// ---------------------------------------------------------------------------
// AI Hints — instructions from the service to the agent (v3)
// ---------------------------------------------------------------------------

export const AiHintsVersioningSchema = z.object({
  hints_version: z.string(),
  last_updated: z.number(),
  changelog: z.string().optional(),
});

export type AiHintsVersioning = z.infer<typeof AiHintsVersioningSchema>;

export const AiHintsSchema = z.object({
  // Identity
  hints_version: z.string(),
  persona: z.string().optional(),
  // Deprecated in favour of the manifest-level `languages` block (§19.3).
  // Still accepted; when both are present it must equal `languages.default`.
  language: z.string().optional(),
  locale_notes: z.string().optional(),

  // Versioning
  versioning: AiHintsVersioningSchema.optional(),

  // Prescriptive rendering (v3 — composable, AI-aware)
  rendering: PrescriptiveRenderingSchema.optional(),

  // Key concepts — explains ext fields to the AI
  key_concepts: z.record(z.string(), z.string()).optional(),

  // User goals — common intents for this service
  user_goals: z.array(z.string()).optional(),

  // Safety rules — hard constraints the agent must follow
  safety_rules: z.array(z.string()).optional(),

  // Proactive suggestions — when to volunteer info
  proactive_suggestions: z.array(z.string()).optional(),

  // Render components — legacy text hints (v1 compat)
  render_components: z.record(z.string(), z.string()).optional(),

  // Required render capabilities (#10) — what the browser must support
  required_capabilities: RenderCapabilitiesSchema.optional(),

  // Free-form instructions (v1 compat)
  instructions: z.string().optional(),
});

export type AiHints = z.infer<typeof AiHintsSchema>;

// ---------------------------------------------------------------------------
// Pagination config
// ---------------------------------------------------------------------------

export const PaginationConfigSchema = z.object({
  strategy: z.enum(['cursor', 'offset', 'page']),
  default_page_size: z.number(),
  max: z.number().optional(),
});

export type PaginationConfig = z.infer<typeof PaginationConfigSchema>;

// ---------------------------------------------------------------------------
// Auth config
// ---------------------------------------------------------------------------

export const AuthConfigSchema = z.object({
  type: z.enum(['webauthn', 'oauth2', 'api_key', 'national_eid']),
  challenge_endpoint: z.string(),
  scopes_elevated: z.array(z.string()).optional(),
});

export type AuthConfig = z.infer<typeof AuthConfigSchema>;

// ---------------------------------------------------------------------------
// Realtime config — SSE/WebSocket streaming
// ---------------------------------------------------------------------------

export const RealtimeConfigSchema = z.object({
  transport: z.enum(['sse', 'websocket', 'polling']),
  endpoint: z.string(),
  events: z.array(z.string()).optional(),
});

export type RealtimeConfig = z.infer<typeof RealtimeConfigSchema>;

// ---------------------------------------------------------------------------
// UadpManifest — matches /.well-known/uadp.json (v3)
// ---------------------------------------------------------------------------

export const UadpManifestSchema = z.object({
  uadp_version: z.string().optional().default('1.0'),
  provider: z.union([
    z.string(),
    z.object({
      name: z.string(),
      domain: z.string(),
      logo_url: z.string().optional(),
    }),
  ]),
  category: z.string(),
  schema_types: z.array(z.string()),
  actions: z.array(z.string()),
  endpoints: z.record(z.string(), z.string()),
  auth: AuthConfigSchema,
  pagination: PaginationConfigSchema,
  ai_hints: AiHintsSchema.optional(),
  security_tier: z.enum(['standard', 'elevated']),
  token_ttl_seconds: z.number().optional(),
  write_confirmation: z
    .enum(['none', 'user_confirm', 'biometric_per_action'])
    .optional(),
  realtime: RealtimeConfigSchema.optional(),
  purchase_confirmation: z.enum(['required', 'optional']).optional(),
  // Multi-collection structure (§18): the map of nodes and the home node.
  navigation: NavigationSchema.optional(),
  // Content language declaration (§19): default, available, negotiation, prose rules.
  languages: LanguagesSchema.optional(),
  // Translated USER-facing manifest strings, keyed by language (§19.4).
  i18n: I18nOverlaySchema.optional(),
}).superRefine((m, ctx) => {
  if (m.ai_hints?.language && m.languages && m.ai_hints.language !== m.languages.default) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['ai_hints', 'language'],
      message: 'ai_hints.language (deprecated) must equal languages.default',
    });
  }
  if (m.navigation && m.languages) {
    for (const msg of checkNavigationLanguages(m.navigation, m.languages.content)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['navigation'], message: msg });
    }
  }
  if (m.i18n && m.navigation) {
    const ids = new Set(m.navigation.nodes.map((n) => n.id));
    for (const [lang, overlay] of Object.entries(m.i18n)) {
      for (const id of Object.keys(overlay.navigation ?? {})) {
        if (!ids.has(id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['i18n', lang, 'navigation', id],
            message: `${id} is not a navigation node`,
          });
        }
      }
    }
  }
});

export type UadpManifest = z.infer<typeof UadpManifestSchema>;
