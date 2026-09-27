import { z } from 'zod';
import { ServiceThemeSchema } from './theme';

// ---------------------------------------------------------------------------
// Layout Types — canonical layout enum for UADP rendering
// ---------------------------------------------------------------------------

export const LayoutTypeSchema = z.enum([
  'timeline',
  'media_grid',
  'finance_dashboard',
  'video_gallery',
  'music_player',
  'product_catalog',
  'article_reader',
  'email_inbox',
  'chat_threads',
  'poster_grid',
  'trip_list',
  'calendar_agenda',
]);

export type LayoutType = z.infer<typeof LayoutTypeSchema>;

// ---------------------------------------------------------------------------
// Format Pipes — deterministic + AI-powered format transformations
// ---------------------------------------------------------------------------

export const FormatPipeSchema = z.enum([
  // Deterministic pipes
  'number',
  'money',
  'duration',
  'date',
  'date_abs',
  'stars',
  'initials',
  'percent',
  // AI pipes — computed by the agent at render time
  'ai:summarize',
  'ai:sentiment_emoji',
  'ai:top_relevant',
  'ai:relative_context',
  'ai:translate',
]);

export type FormatPipe = z.infer<typeof FormatPipeSchema>;

// ---------------------------------------------------------------------------
// Conditional Field — fields that appear based on data conditions
// ---------------------------------------------------------------------------

export const ConditionalFieldSchema = z.object({
  field: z.string(),
  show_when: z.string(), // expression: "$.direction == 'out' && $.amount.value > 500"
  badge: z.boolean().optional(),
  highlight: z.boolean().optional(),
  style: z.enum(['normal', 'warning', 'success', 'error', 'info']).optional(),
});

export type ConditionalField = z.infer<typeof ConditionalFieldSchema>;

// ---------------------------------------------------------------------------
// Card Mapping — JSONPath field mapping for card rendering
// ---------------------------------------------------------------------------

export const CardFieldSchema = z.union([
  z.string(), // simple: "$.title" or "$.price | money"
  ConditionalFieldSchema, // conditional: { field, show_when, badge }
]);

export type CardField = z.infer<typeof CardFieldSchema>;

export const CardMappingSchema = z.object({
  title: z.string().optional(),
  subtitle: z.string().optional(),
  body: z.string().optional(),
  image: z.string().optional(),
  avatar: z.string().optional(),
  badge: CardFieldSchema.optional(),
  price: z.string().optional(),
  meta: z.array(CardFieldSchema).optional(),
  color_field: z.string().optional(),
});

export type CardMapping = z.infer<typeof CardMappingSchema>;

// ---------------------------------------------------------------------------
// Detail View — expanded view configuration
// ---------------------------------------------------------------------------

export const DetailViewSchema = z.object({
  body: z.string().optional(), // "$.body_markdown || $.body || $.summary"
  media: z.string().optional(),
  media_type: z.enum(['video_embed', 'image', 'audio', 'iframe']).optional(),
  fields: z
    .array(
      z.object({
        label: z.string(),
        value: z.string(),
      }),
    )
    .optional(),
});

export type DetailView = z.infer<typeof DetailViewSchema>;

// ---------------------------------------------------------------------------
// Action Declaration — service-declared user interactions
// ---------------------------------------------------------------------------

export const ActionDeclarationSchema = z.object({
  id: z.string().optional(),
  label: z.string(),
  icon: z.string().optional(),
  endpoint: z.string(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']),
  confirm: z.boolean().optional(),
  deprecated: z.boolean().optional(),
  replaced_by: z.string().optional(),
  deprecation_message: z.string().optional(),
});

export type ActionDeclaration = z.infer<typeof ActionDeclarationSchema>;

// ---------------------------------------------------------------------------
// Composable Views — alternative views the AI can activate based on intent
// ---------------------------------------------------------------------------

export const ComposableViewSchema = z.object({
  id: z.string(),
  layout: z.enum([
    'table',
    'chart',
    'card_single',
    'comparison',
    'kanban',
    'map',
    'calendar',
    'stats_row',
  ]),
  max_items: z.number().optional(),
  fields: z.array(z.string()).optional(), // which fields to show
  chart_type: z.enum(['bar', 'line', 'pie', 'area', 'scatter']).optional(),
  x: z.string().optional(), // JSONPath for x-axis
  y: z.string().optional(), // JSONPath for y-axis
  ai_generated: z.boolean().optional(), // AI builds the content
  activate_when: z.string().optional(), // condition hint for the AI
});

export type ComposableView = z.infer<typeof ComposableViewSchema>;

// ---------------------------------------------------------------------------
// Layout Fragments — composable sections within a layout
// ---------------------------------------------------------------------------

export const LayoutFragmentSchema = z.object({
  type: z.string(), // e.g. "balance_summary", "transaction_list", "budget_chart"
  fields: z.array(z.string()).optional(),
  card: CardMappingSchema.optional(),
  data: z.string().optional(), // JSONPath to the data source
  actions: z.array(z.string()).optional(),
  collapsible: z.boolean().optional(),
  default_collapsed: z.boolean().optional(),
});

export type LayoutFragment = z.infer<typeof LayoutFragmentSchema>;

export const LayoutFragmentsSchema = z.object({
  header: LayoutFragmentSchema.optional(),
  main: LayoutFragmentSchema.optional(),
  sidebar: LayoutFragmentSchema.optional(),
  footer: LayoutFragmentSchema.optional(),
  ai_can_rearrange: z.boolean().optional(),
  ai_can_hide_fragments: z.boolean().optional(),
});

export type LayoutFragments = z.infer<typeof LayoutFragmentsSchema>;

// ---------------------------------------------------------------------------
// AI Render Hints — contextual rules for intelligent rendering
// ---------------------------------------------------------------------------

export const ContextRuleSchema = z.object({
  when: z.string(), // expression evaluated against data + context
  suggest: z.string().optional(), // layout or composable_view id to suggest
  highlight: z.boolean().optional(),
  style: z.enum(['normal', 'warning', 'success', 'error', 'info']).optional(),
  reason: z.string(), // explanation for the AI
});

export type ContextRule = z.infer<typeof ContextRuleSchema>;

export const SmartGroupingSchema = z.object({
  enabled: z.boolean(),
  group_by: z.array(z.string()), // JSONPath expressions
  collapse_after: z.number().optional(),
  sort_within_group: z.string().optional(), // "$.ts desc"
});

export type SmartGrouping = z.infer<typeof SmartGroupingSchema>;

export const AiRenderHintsSchema = z.object({
  context_rules: z.array(ContextRuleSchema).optional(),
  smart_grouping: SmartGroupingSchema.optional(),
  ai_summary_position: z
    .enum(['before_list', 'after_list', 'floating', 'none'])
    .optional(),
  allow_ai_reorder: z.boolean().optional(),
  allow_ai_filter: z.boolean().optional(),
  max_ai_latency_ms: z.number().optional(), // timeout for AI pipes
});

export type AiRenderHints = z.infer<typeof AiRenderHintsSchema>;

// ---------------------------------------------------------------------------
// AI Transform — derived fields computed before rendering
// ---------------------------------------------------------------------------

export const DerivedFieldSchema = z.object({
  name: z.string(),
  type: z.enum(['formula', 'ai_computed']),
  formula: z.string().optional(), // safe arithmetic: "($.amount.value / context.monthly_budget) * 100"
  prompt: z.string().optional(), // for ai_computed type
  format: z.string().optional(), // format pipe to apply
  label: z.string(),
  cache_ttl: z.number().optional(), // seconds
});

export type DerivedField = z.infer<typeof DerivedFieldSchema>;

export const AiTransformSchema = z.object({
  derived_fields: z.array(DerivedFieldSchema),
});

export type AiTransform = z.infer<typeof AiTransformSchema>;

// ---------------------------------------------------------------------------
// Adaptive Density — automatic density adjustment based on context
// ---------------------------------------------------------------------------

export const DensityRuleSchema = z.object({
  when: z.string(), // expression
  use: z.enum(['comfortable', 'compact', 'spacious']),
  reason: z.string().optional(),
});

export type DensityRule = z.infer<typeof DensityRuleSchema>;

export const AdaptiveDensitySchema = z.object({
  default: z.enum(['comfortable', 'compact', 'spacious']),
  rules: z.array(DensityRuleSchema),
});

export type AdaptiveDensity = z.infer<typeof AdaptiveDensitySchema>;

// ---------------------------------------------------------------------------
// Interaction Model — gesture and interaction mapping
// ---------------------------------------------------------------------------

export const InteractionActionSchema = z.object({
  action: z.string(), // action id or endpoint
  confirm: z.boolean().optional(),
  animation: z.string().optional(),
});

export type InteractionAction = z.infer<typeof InteractionActionSchema>;

export const InteractionModelSchema = z.object({
  tap: z.enum(['open_detail', 'expand', 'play_inline', 'nothing']).optional(),
  long_press: z
    .enum(['show_actions_menu', 'select', 'preview', 'nothing'])
    .optional(),
  swipe_left: InteractionActionSchema.optional(),
  swipe_right: InteractionActionSchema.optional(),
  hover: z.enum(['preview_detail', 'highlight', 'nothing']).optional(),
  double_tap: InteractionActionSchema.optional(),
  ai_contextual: z
    .object({
      enabled: z.boolean(),
      rules: z.array(z.string()).optional(), // natural language rules for the AI
    })
    .optional(),
});

export type InteractionModel = z.infer<typeof InteractionModelSchema>;

// ---------------------------------------------------------------------------
// Render Capabilities — what the browser/device can render
// ---------------------------------------------------------------------------

export const RenderCapabilitiesSchema = z.object({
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
  platform: z.enum(['desktop', 'mobile', 'tablet', 'watch', 'voice']).optional(),
});

export type RenderCapabilities = z.infer<typeof RenderCapabilitiesSchema>;

// ---------------------------------------------------------------------------
// Cross-Service Rendering — unified views from multiple services
// ---------------------------------------------------------------------------

export const CrossServiceSourceSchema = z.object({
  service: z.string(),
  action: z.string(),
  uadp_type: z.string(),
  field_mapping: z.record(z.string(), z.string()).optional(), // normalize fields
  filter: z.string().optional(), // JSONPath filter expression
});

export type CrossServiceSource = z.infer<typeof CrossServiceSourceSchema>;

export const CrossServiceViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  sources: z.array(CrossServiceSourceSchema),
  unified_layout: LayoutTypeSchema,
  merge_strategy: z.enum([
    'interleave_by_ts',
    'group_by_service',
    'ai_ranked',
    'group_by_type',
  ]),
  ai_instructions: z.string().optional(),
  card: CardMappingSchema.optional(), // unified card mapping
  smart_grouping: SmartGroupingSchema.optional(),
});

export type CrossServiceView = z.infer<typeof CrossServiceViewSchema>;

// ---------------------------------------------------------------------------
// Empty State — what to show when no data is available
// ---------------------------------------------------------------------------

export const EmptyStateSchema = z.object({
  icon: z.string(),
  message: z.string(),
  action: z.string().optional(), // suggested action
});

export type EmptyState = z.infer<typeof EmptyStateSchema>;

// ---------------------------------------------------------------------------
// Prescriptive Rendering — complete rendering specification (v3)
// ---------------------------------------------------------------------------

export const PrescriptiveRenderingSchema = z.object({
  // Core layout (required)
  layout: LayoutTypeSchema,
  // v2 shorthand: the accent for whichever scheme `theme.palette` does not
  // declare. When both exist, `theme.palette.<scheme>.accent` wins.
  accent: z.string().optional(),
  // Visual identity (#11) — palette per scheme, typography, shape, motion.
  // Closed vocabulary; the client enforces THEME_FLOOR (see theme.ts, §17).
  theme: ServiceThemeSchema.optional(),
  date_format: z.enum(['relative', 'absolute', 'smart']).optional(),
  number_format: z.enum(['full', 'compact']).optional(),

  // Field mapping
  card: CardMappingSchema.optional(),
  detail: DetailViewSchema.optional(),

  // Composable alternative views (#1)
  composable_views: z.array(ComposableViewSchema).optional(),

  // Layout fragments (#3)
  fragments: LayoutFragmentsSchema.optional(),

  // Actions
  actions: z.array(ActionDeclarationSchema).optional(),

  // AI rendering intelligence (#2)
  ai_render_hints: AiRenderHintsSchema.optional(),

  // AI data transforms (#5)
  ai_transform: AiTransformSchema.optional(),

  // Adaptive density (#6)
  adaptive_density: AdaptiveDensitySchema.optional(),

  // Interaction model (#9)
  interaction_model: InteractionModelSchema.optional(),

  // Layout-specific config
  config: z.record(z.string(), z.unknown()).optional(),

  // Empty state
  empty_state: EmptyStateSchema.optional(),
});

export type PrescriptiveRendering = z.infer<typeof PrescriptiveRenderingSchema>;
