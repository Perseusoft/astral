// Types and schemas
export {
  UadpObjectSchema,
  UadpResponseSchema,
  AuthorSchema,
  MoneySchema,
  MerchantSchema,
  UadpPostSchema,
  UadpTransactionSchema,
  UadpAccountSchema,
  UadpArticleSchema,
  UadpSearchResultSchema,
  UadpMediaPostSchema,
  UadpProductSchema,
  UadpWebPageSchema,
  MediaKindSchema,
  UadpMediaItemSchema,
  CHANNEL_FLOOR,
  ChannelRailRoleSchema,
  ChannelRailSchema,
  ChannelKindSchema,
  UadpChannelSchema,
  UadpScheduleEntrySchema,
} from './types';

export type {
  UadpObject,
  UadpResponse,
  Author,
  Money,
  Merchant,
  UadpPost,
  UadpTransaction,
  UadpAccount,
  UadpArticle,
  UadpSearchResult,
  UadpMediaPost,
  UadpProduct,
  UadpWebPage,
  MediaKind,
  UadpMediaItem,
  ChannelRailRole,
  ChannelRail,
  ChannelKind,
  UadpChannel,
  UadpScheduleEntry,
} from './types';

// Playback — how a media item is watched: stream / embed / origin (UADP_Channel.md §3)
export {
  PLAYBACK_FLOOR,
  DRM_SYSTEMS,
  PlaybackModeSchema,
  StreamFormatSchema,
  PlayheadSchema,
  OriginReasonSchema,
  WatchOnSchema,
  DrmSchema,
  PlaybackSchema,
  resolvePlayback,
  playbackFromLegacy,
  playbackOf,
} from './playback';
export type {
  PlaybackFloor,
  PlaybackMode,
  StreamFormat,
  Playhead,
  OriginReason,
  WatchOn,
  Drm,
  Playback,
  PlaybackCapabilities,
  ResolvedPlayback,
  LegacyEmbedItem,
} from './playback';

// Derived objects — provenance for what the client derived from a page (§24)
export {
  DerivedSchema,
  DerivedMethodSchema,
  DerivedSignalSchema,
  DERIVED_FLOOR,
  isDerived,
  stripClientDerivations,
  derivedAgeSeconds,
  ASTRAL_DERIVERS,
} from './derived';
export type { Derived, DerivedMethod } from './derived';

// ComponentConfig and related types
export {
  FieldConfigSchema,
  ThemeConfigSchema,
  ExtFieldDisplaySchema,
  ComponentConfigSchema,
  LayoutSectionSchema,
  SavedLayoutSchema,
  TextSizeSchema,
  UserPreferencesSchema,
  ServiceConnectionSchema,
  UserProfileSchema,
} from './component-config';

export type {
  FieldConfig,
  ThemeConfig,
  ExtFieldDisplay,
  ComponentConfig,
  LayoutSection,
  SavedLayout,
  TextSize,
  UserPreferences,
  ServiceConnection,
  UserProfile,
} from './component-config';

// Rendering types (v3 — AI-driven rendering)
export {
  LayoutTypeSchema,
  FormatPipeSchema,
  ConditionalFieldSchema,
  CardFieldSchema,
  CardMappingSchema,
  DetailViewSchema,
  ActionDeclarationSchema,
  ComposableViewSchema,
  LayoutFragmentSchema,
  LayoutFragmentsSchema,
  ContextRuleSchema,
  SmartGroupingSchema,
  AiRenderHintsSchema,
  DerivedFieldSchema,
  AiTransformSchema,
  DensityRuleSchema,
  AdaptiveDensitySchema,
  InteractionActionSchema,
  InteractionModelSchema,
  RenderCapabilitiesSchema,
  CrossServiceSourceSchema,
  CrossServiceViewSchema,
  EmptyStateSchema,
  PrescriptiveRenderingSchema,
} from './rendering';

export type {
  LayoutType,
  FormatPipe,
  ConditionalField,
  CardField,
  CardMapping,
  DetailView,
  ActionDeclaration,
  ComposableView,
  LayoutFragment,
  LayoutFragments,
  ContextRule,
  SmartGrouping,
  AiRenderHints,
  DerivedField,
  AiTransform,
  DensityRule,
  AdaptiveDensity,
  InteractionAction,
  InteractionModel,
  RenderCapabilities,
  CrossServiceSource,
  CrossServiceView,
  EmptyState,
  PrescriptiveRendering,
} from './rendering';

// Service theme — visual identity (palette, typography, shape, motion,
// and since v3.3: ink treatments, brand marks, ambient motion — §17, §20)
export {
  HexColorSchema,
  RampSchema,
  PaletteSchemeSchema,
  PaletteSchema,
  FontProviderSchema,
  FontGenericSchema,
  FontWeightSchema,
  FontFamilyNameSchema,
  FontFaceSchema,
  TypeScaleSchema,
  TypographySchema,
  ShapeSchema,
  MotionSchema,
  InkTreatmentSchema,
  InkSchema,
  WordmarkTextSchema,
  WordmarkSchema,
  MarkPathSchema,
  MarkShapeSchema,
  MarkSchema,
  HaloSchema,
  BrandSchema,
  AmbientSchema,
  ServiceThemeSchema,
  THEME_FLOOR,
  ATTRIBUTION_GATED_BLOCKS,
  rampSamples,
  stepRamp,
} from './theme';

export type {
  HexColor,
  Ramp,
  PaletteScheme,
  Palette,
  FontProvider,
  FontGeneric,
  FontWeight,
  FontFace,
  TypeScale,
  Typography,
  Shape,
  Motion,
  InkTreatment,
  Ink,
  WordmarkText,
  Wordmark,
  MarkPath,
  MarkShape,
  Mark,
  Halo,
  Brand,
  Ambient,
  ServiceTheme,
  ThemeFloor,
  AttributionGatedBlock,
} from './theme';

// Navigation — multi-collection map and object links (§18)
export {
  NAVIGATION_FLOOR,
  NodeIdSchema,
  EndpointPathSchema,
  LinkHrefSchema,
  LinkRelSchema,
  LinkSchema,
  LinksSchema,
  SectionIdSchema,
  SectionRefSchema,
  NavigationNodeSchema,
  MenuEmphasisSchema,
  PrimaryEntrySchema,
  NavigationSchema,
  linkIsSameOrigin,
  nodeChildren,
  nodeAncestors,
  nodeLanguages,
  nodeShortLabel,
  primaryMenu,
  checkNavigationLanguages,
} from './navigation';

export type {
  NavigationFloor,
  NodeId,
  EndpointPath,
  LinkHref,
  LinkRel,
  Link,
  Links,
  SectionId,
  SectionRef,
  NavigationNode,
  MenuEmphasis,
  PrimaryEntry,
  Navigation,
  NodeTranslation,
  MenuEntry,
  PrimaryMenu,
} from './navigation';

// Content language — declaration, negotiation, provenance, prose rules (§19)
export {
  LANGUAGE_FLOOR,
  PROSE_FIELDS,
  UNTRANSLATABLE_BASE_FIELDS,
  LangTagSchema,
  FieldPathSchema,
  FieldPathsByTypeSchema,
  NegotiationSchema,
  LanguagesSchema,
  I18nOverlayLangSchema,
  I18nOverlaySchema,
  TranslationSchema,
  primarySubtag,
  buildAcceptLanguage,
  parseAcceptLanguage,
  negotiateLanguage,
  resolveFieldPath,
  translatableFields,
  translationCacheKey,
} from './language';

export type {
  LanguageFloor,
  ProseField,
  LangTag,
  FieldPath,
  FieldPathsByType,
  Negotiation,
  Languages,
  I18nOverlayLang,
  I18nOverlay,
  Translation,
  ResolvedField,
} from './language';

// Forward compatibility — one vocabulary, two readers (§23)
export { closed, readBlock, lintBlock, ignoredKeyPath, READ_PASSES_MAX } from './compat';

export type { IgnoredKey, BlockReading, BlockLint } from './compat';

// Manifest types
export {
  AiHintsSchema,
  AiHintsVersioningSchema,
  PaginationConfigSchema,
  AuthConfigSchema,
  RealtimeConfigSchema,
  UadpManifestSchema,
} from './manifest';

export type {
  AiHints,
  AiHintsVersioning,
  PaginationConfig,
  AuthConfig,
  RealtimeConfig,
  UadpManifest,
} from './manifest';

// Service registry
export {
  UADP_SERVICES,
  SERVICE_BY_ID,
  SERVICE_PORTS,
  SERVICE_COLORS,
  SERVICE_IDS,
} from './services';

export type { UadpServiceDef } from './services';

// Action types
export {
  AgentResponseTypeSchema,
  AgentResponseSchema,
} from './actions';

// Data source inference
export { inferDataSource } from './source';
export type { DataSource } from './source';

export type {
  AgentResponseType,
  AgentResponse,
} from './actions';
