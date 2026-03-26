import { z } from 'zod';

// ---------------------------------------------------------------------------
// FieldConfig — how a single field is displayed
// ---------------------------------------------------------------------------

export const FieldConfigSchema = z.object({
  field: z.string(),
  visible: z.boolean(),
  position: z.enum(['header', 'body', 'footer', 'meta']),
  style: z.enum(['normal', 'muted', 'bold', 'accent']).optional(),
  format: z.string().optional(),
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
});

export type ExtFieldDisplay = z.infer<typeof ExtFieldDisplaySchema>;

// ---------------------------------------------------------------------------
// ComponentConfig — the full configuration for rendering a UADP type
// ---------------------------------------------------------------------------

export const ComponentConfigSchema = z.object({
  uadp_type: z.string(),
  config_version: z.string(),
  layout: z.enum(['card', 'row', 'compact', 'expanded', 'minimal']),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  density: z.enum(['comfortable', 'compact', 'spacious']),
  fields: z.array(FieldConfigSchema),
  theme: ThemeConfigSchema,
  on_tap: z.enum(['expand', 'open_detail', 'nothing']),
  show_actions: z.boolean(),
  media_autoplay: z.boolean(),
  ext_display: z.record(z.string(), ExtFieldDisplaySchema).optional(),
});

export type ComponentConfig = z.infer<typeof ComponentConfigSchema>;

// ---------------------------------------------------------------------------
// UserPreferences — global user preferences
// ---------------------------------------------------------------------------

export const UserPreferencesSchema = z.object({
  language: z.string(),
  theme: z.enum(['light', 'dark', 'auto']),
  audio_enabled: z.boolean(),
});

export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

// ---------------------------------------------------------------------------
// UserProfile — full user profile with configs and preferences
// ---------------------------------------------------------------------------

export const UserProfileSchema = z.object({
  user_id: z.string(),
  configs: z.record(z.string(), ComponentConfigSchema),
  preferences: UserPreferencesSchema,
});

export type UserProfile = z.infer<typeof UserProfileSchema>;
