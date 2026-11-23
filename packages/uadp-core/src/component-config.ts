import { z } from 'zod';
import {
  InteractionModelSchema,
  AdaptiveDensitySchema,
  CrossServiceViewSchema,
} from './rendering';

// ---------------------------------------------------------------------------
// FieldConfig — how a single field is displayed
// ---------------------------------------------------------------------------

export const FieldConfigSchema = z.object({
  field: z.string(),
  visible: z.boolean(),
  position: z.enum(['header', 'body', 'footer', 'meta']),
  style: z.enum(['normal', 'muted', 'bold', 'accent']).optional(),
  format: z.string().optional(),
  // Conditional visibility (#4) — field appears only when condition is met
  show_when: z.string().optional(), // expression: "$.direction == 'out'"
});

export type FieldConfig = z.infer<typeof FieldConfigSchema>;

// ---------------------------------------------------------------------------
// ThemeConfig — visual theming per component
// ---------------------------------------------------------------------------

export const ThemeConfigSchema = z.object({
  accent: z.string(),
  surface: z.enum(['default', 'elevated', 'flat']),
  border_radius: z.enum(['none', 'small', 'medium', 'large', 'pill']),
  font_size: z.enum(['small', 'normal', 'large']),
  dark_mode: z.enum(['auto', 'always', 'never']),
});

export type ThemeConfig = z.infer<typeof ThemeConfigSchema>;

// ---------------------------------------------------------------------------
// ExtFieldDisplay — how extension fields are rendered
// ---------------------------------------------------------------------------

export const ExtFieldDisplaySchema = z.object({
  visible: z.boolean(),
  label_override: z.string().optional(),
  format: z.string().optional(),
  show_when: z.string().optional(), // conditional (#4)
});

export type ExtFieldDisplay = z.infer<typeof ExtFieldDisplaySchema>;

// ---------------------------------------------------------------------------
// ComponentConfig — full configuration for rendering a UADP type (v2)
// ---------------------------------------------------------------------------

export const ComponentConfigSchema = z.object({
  uadp_type: z.string(),
  config_version: z.string(),

  // Layout
  layout: z.enum(['card', 'row', 'compact', 'expanded', 'minimal']),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  density: z.enum(['comfortable', 'compact', 'spacious']),

  // Fields
  fields: z.array(FieldConfigSchema),

  // Theme
  theme: ThemeConfigSchema,

  // Behavior
  on_tap: z.enum(['expand', 'open_detail', 'nothing']),
  show_actions: z.boolean(),
  media_autoplay: z.boolean(),

  // Extension field display
  ext_display: z.record(z.string(), ExtFieldDisplaySchema).optional(),

  // --- New in v2 ---

  // Interaction model (#9) — gesture/interaction mapping
  interaction_model: InteractionModelSchema.optional(),

  // Adaptive density (#6) — auto-adjust density based on context
  adaptive_density: AdaptiveDensitySchema.optional(),

  // Active composable view — which alternative view is currently active
  active_view: z.string().optional(), // composable_view id or null for default
});

export type ComponentConfig = z.infer<typeof ComponentConfigSchema>;

// ---------------------------------------------------------------------------
// SavedLayout — a user-saved arrangement of service panels
// ---------------------------------------------------------------------------

export const LayoutSectionSchema = z.object({
  service: z.string(),
  action: z.string(),
  position: z.object({
    col: z.number(),
    row: z.number(),
    width: z.number(),
    height: z.number(),
  }),
});

export type LayoutSection = z.infer<typeof LayoutSectionSchema>;

export const SavedLayoutSchema = z.object({
  id: z.string(),
  name: z.string(),
  sections: z.array(LayoutSectionSchema),
  created_at: z.number(),
});

export type SavedLayout = z.infer<typeof SavedLayoutSchema>;

// ---------------------------------------------------------------------------
// UserPreferences — global user preferences
// ---------------------------------------------------------------------------

/**
 * The user's text size for UADP content. `small | normal | large` are the
 * original protocol values and stay valid; `x-small` and `x-large` widen the
 * range. Client-side only: no service sees UserPreferences, and the per-component
 * `ThemeConfig.font_size` keeps its three values (relative to this base).
 */
export const TextSizeSchema = z.enum(['x-small', 'small', 'normal', 'large', 'x-large']);

export type TextSize = z.infer<typeof TextSizeSchema>;

export const UserPreferencesSchema = z.object({
  language: z.string(),
  theme: z.enum(['light', 'dark', 'auto']),
  font_size: TextSizeSchema.optional(),
  reduce_motion: z.boolean().optional(),
  // How much of a service's declared identity (rendering.theme) to honour.
  // Taste, not safety: the client floor applies at every level.
  //   full         — palette, typography, shape and motion (default)
  //   palette_only — colours only; the client's own type, shape and motion
  //   off          — the client's theme, with the service accent measured as ink
  service_theme: z.enum(['full', 'palette_only', 'off']).optional(),
  // What to do when a service cannot serve the user's language (§19.8).
  //   never  — show the source language, labelled; never call a translator
  //   ask    — offer once per service and session (default)
  //   always — translate automatically, labelled, within the budget
  translate_content: z.enum(['never', 'ask', 'always']).optional(),
  audio_enabled: z.boolean(),
  audio_voice: z.string().optional(),
});

export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

// ---------------------------------------------------------------------------
// ServiceConnection — a connected service in the user's profile
// ---------------------------------------------------------------------------

export const ServiceConnectionSchema = z.object({
  service_id: z.string(),
  domain: z.string(),
  connected_at: z.number(),
  last_used: z.number().optional(),
  scopes_granted: z.array(z.string()).optional(),
});

export type ServiceConnection = z.infer<typeof ServiceConnectionSchema>;

// ---------------------------------------------------------------------------
// UserProfile — full user profile with configs, layouts, and preferences (v2)
// ---------------------------------------------------------------------------

export const UserProfileSchema = z.object({
  user_id: z.string(),
  profile_version: z.string().optional(),
  last_synced: z.number().optional(),

  // ComponentConfig per UADP type
  configs: z.record(z.string(), ComponentConfigSchema),

  // Saved layouts
  layouts: z.array(SavedLayoutSchema).optional(),
  active_layout: z.string().optional(),

  // Global preferences
  preferences: UserPreferencesSchema,

  // Connected services
  services: z.array(ServiceConnectionSchema).optional(),

  // Cross-service views (#7) — unified views from multiple services
  cross_service_views: z.array(CrossServiceViewSchema).optional(),

  // Render capabilities (#10) — device capabilities sent to the agent
  render_capabilities: z
    .lazy(() =>
      z.object({
        screen: z.boolean(),
        touch: z.boolean(),
        voice_output: z.boolean().optional(),
        voice_input: z.boolean().optional(),
        max_columns: z.number().optional(),
        viewport_width: z.number().optional(),
        viewport_height: z.number().optional(),
        supports_video_embed: z.boolean().optional(),
        supports_charts: z.boolean().optional(),
        supports_maps: z.boolean().optional(),
        dark_mode: z.boolean().optional(),
        accessibility_level: z
          .enum(['none', 'wcag_a', 'wcag_aa', 'wcag_aaa'])
          .optional(),
        animation_support: z.enum(['none', 'reduced', 'full']).optional(),
        platform: z
          .enum(['desktop', 'mobile', 'tablet', 'watch', 'voice'])
          .optional(),
      }),
    )
    .optional(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;
