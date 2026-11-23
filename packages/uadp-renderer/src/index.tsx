import { Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { UadpObject, ComponentConfig } from '@astral/uadp-core';

// Components
import { UnknownComponent } from './components/Unknown';
import { PostComponent } from './components/Post';
import { TransactionComponent } from './components/Transaction';
import { ArticleComponent } from './components/Article';
import { ProductComponent } from './components/Product';
import { MediaPostComponent } from './components/MediaPost';
import { SearchResultComponent } from './components/SearchResult';
import { AccountComponent } from './components/Account';
import { CardComponent } from './components/Card';
import { OrderComponent } from './components/Order';
import { EmailComponent } from './components/Email';
import { CalendarEventComponent } from './components/CalendarEvent';
import { PlaylistComponent } from './components/Playlist';
import { ConversationComponent } from './components/Conversation';
import { PlaceComponent } from './components/Place';
import { RideRequestComponent } from './components/RideRequest';
import { RouteComponent } from './components/Route';
import { WebResultComponent } from './components/WebResult';
// Astral's own UADP service (service_id: "astral")
import { KnowledgePanelComponent } from './components/KnowledgePanel';
import { FlowStepComponent } from './components/FlowStep';
import { FeatureComponent } from './components/Feature';
import { ContentSectionComponent } from './components/ContentSection';
import { DownloadComponent } from './components/Download';
// Local app plugins (Astral_Plugins.md §7.2)
import { MusicPlayerComponent } from './components/MusicPlayer';

// ---------------------------------------------------------------------------
// Component Props — shared interface for all UADP components
// ---------------------------------------------------------------------------

export interface AstralComponentProps {
  data: UadpObject;
  config: ComponentConfig;
}

// ---------------------------------------------------------------------------
// Component Registry — maps uadp_type to the matching Solid component
// ---------------------------------------------------------------------------

const REGISTRY: Record<string, Component<AstralComponentProps>> = {
  // Text social
  'uadp:post': PostComponent,
  'uadp:thread': PostComponent,        // threads render as posts
  'uadp:link_post': PostComponent,     // link posts render as posts
  // Visual social
  'uadp:media_post': MediaPostComponent,
  'uadp:reel': MediaPostComponent,     // reels render as media posts
  'uadp:story': MediaPostComponent,    // stories render as media posts
  // News / publishing
  'uadp:article': ArticleComponent,
  'uadp:wiki_article': ArticleComponent,
  'uadp:breaking_news': ArticleComponent,
  'uadp:news_feed': ArticleComponent,
  // Search
  'uadp:search_result': SearchResultComponent,
  'uadp:featured_snippet': SearchResultComponent,
  // Informational services (Astral's own manifest publishes all five).
  // uadp:knowledge_panel used to fall through to SearchResultComponent, which
  // renders a blue search link — wrong for a product hero.
  'uadp:knowledge_panel': KnowledgePanelComponent,
  'uadp:flow_step': FlowStepComponent,
  'uadp:feature': FeatureComponent,
  'uadp:content_section': ContentSectionComponent,
  'uadp:download': DownloadComponent,
  // Banking / finance
  'uadp:account': AccountComponent,
  'uadp:transaction': TransactionComponent,
  'uadp:card': CardComponent,
  // Commerce
  'uadp:product': ProductComponent,
  'uadp:order': OrderComponent,
  // Email / messaging
  'uadp:email': EmailComponent,
  'uadp:conversation': ConversationComponent,
  'uadp:message': ConversationComponent,
  'uadp:inbox_summary': ConversationComponent,
  // Calendar / productivity
  'uadp:calendar_event': CalendarEventComponent,
  // Streaming / music
  'uadp:playlist': PlaylistComponent,
  // A local music plugin's now playing: the `music_player` layout. A new type,
  // so registering it changes nothing any existing panel draws.
  'uadp:playback_state': MusicPlayerComponent,
  // Maps / travel
  'uadp:place': PlaceComponent,
  'uadp:route': RouteComponent,
  'uadp:transport': RideRequestComponent,
  'uadp:booking': OrderComponent,      // bookings render like orders
  // Web search
  'uadp:web_result': WebResultComponent,
  // The floor for a page the client derived and could not honestly type
  // further (Flexibility §24.5): a URL, a title, a description — the same
  // shape a web result has, so the same card draws it.
  'uadp:web_page': WebResultComponent,
};

/**
 * Register a component for a specific uadp_type at runtime.
 * Allows lazy registration from consuming apps without modifying this package.
 */
export function registerComponent(
  uadpType: string,
  component: Component<AstralComponentProps>,
): void {
  REGISTRY[uadpType] = component;
}

/**
 * Resolve which component should render the given uadp_type.
 * Falls back to UnknownComponent if no specific component is registered.
 */
export function resolveComponent(
  uadpType: string,
): Component<AstralComponentProps> {
  return REGISTRY[uadpType] ?? UnknownComponent;
}

// ---------------------------------------------------------------------------
// AstralComponent — the main dispatcher
// Takes any UadpObject + its ComponentConfig and renders the right component.
// ---------------------------------------------------------------------------

export const AstralComponent: Component<AstralComponentProps> = (props) => {
  const Renderer = () => resolveComponent(props.data.uadp_type);

  return (
    <Dynamic
      component={Renderer()}
      data={props.data}
      config={props.config}
    />
  );
};

// ---------------------------------------------------------------------------
// Re-exports
// ---------------------------------------------------------------------------

// Components
export { UnknownComponent } from './components/Unknown';
export { PostComponent } from './components/Post';
export { TransactionComponent } from './components/Transaction';
export { ArticleComponent } from './components/Article';
export { ProductComponent } from './components/Product';
export { MediaPostComponent } from './components/MediaPost';
export { SearchResultComponent } from './components/SearchResult';
export { AccountComponent } from './components/Account';
export { CardComponent } from './components/Card';
export { OrderComponent } from './components/Order';
export { EmailComponent } from './components/Email';
export { CalendarEventComponent } from './components/CalendarEvent';
export { PlaylistComponent } from './components/Playlist';
export { ConversationComponent } from './components/Conversation';
export { PlaceComponent } from './components/Place';
export { RideRequestComponent } from './components/RideRequest';
export { RouteComponent } from './components/Route';
export { WebResultComponent } from './components/WebResult';
export { KnowledgePanelComponent } from './components/KnowledgePanel';
export { FlowStepComponent } from './components/FlowStep';
export { FeatureComponent } from './components/Feature';
export { ContentSectionComponent } from './components/ContentSection';
export { DownloadComponent } from './components/Download';
export { MusicPlayerComponent } from './components/MusicPlayer';
export type { MusicPlayerProps } from './components/MusicPlayer';
export {
  MUSIC_PLAYER_ACTION_EVENT,
  MUSIC_TEXT_MAX,
  controlRequest,
  formatClock,
  nextRepeat,
  plainText,
  progressPercent,
  readMusicPlayer,
  safeArtwork,
  seekTarget,
  stateAllows,
} from './lib/music-player';
export type {
  MusicControl,
  MusicItemView,
  MusicPlayerAction,
  MusicPlayerActionDetail,
  MusicPlayerView,
  PlaybackCapabilities,
  RepeatMode,
} from './lib/music-player';
export { AstralSectionsView } from './components/AstralSectionsView';
export { astralIcon } from './components/AstralIcons';
export { EmailCompose } from './components/EmailCompose';
export { CalendarGrid } from './components/CalendarGrid';
export { FieldRenderer } from './components/FieldRenderer';

// Composable views
export { ComposableViewRenderer, TableView, ComparisonView, ChartView, StatsRow } from './composable/index';

// Fragments
export { LayoutFragmentRenderer } from './fragments/FragmentRenderer';

// Expression evaluator
export { evaluateExpression, resolveJsonPath, parseFieldRef } from './lib/expression';

// Astral service view — grouping, download resolution, i18n bridge
export {
  ASTRAL_SECTION_ORDER,
  ASTRAL_SECTION_PRESENTATION,
  astralExt,
  groupAstralSections,
  hasAstralSections,
  isKnownAstralSection,
} from './lib/astral-sections';
export type { AstralExt, AstralResolve, AstralSectionGroup, AstralSectionId } from './lib/astral-sections';
export {
  clearReleaseManifestCache,
  displayVersion,
  fetchReleaseManifest,
  installerUrl,
  ReleaseManifestError,
  setReleaseManifestFetcher,
} from './lib/release-manifest';
export type { JsonFetcher, ReleaseManifest, ReleaseManifestErrorReason } from './lib/release-manifest';
export { clearReleaseManifestStates, releaseManifestState } from './lib/release-manifest-store';
export type { ReleaseManifestEntry, ReleaseManifestState } from './lib/release-manifest-store';
export { parseSimpleMarkdown, parseMarkdownSpans } from './lib/simple-markdown';
export type { MarkdownBlock, MarkdownSpan } from './lib/simple-markdown';
export {
  contrastRatio,
  contrastRatioHex,
  currentColorScheme,
  ensureContrast,
  fadeToward,
  mixHex,
  readableAccent,
  relativeLuminance,
  themeBackground,
} from './lib/astral-theme';
export type { ContrastResult } from './lib/astral-theme';

// The user's text size for UADP content
export { TEXT_SIZES, DEFAULT_TEXT_SIZE, resolveTextSize, textSizeBasePx, textScale, textSizeVars } from './lib/text-size';

// Service visual identity (§17) — a service's declared theme, scoped and floored
export { ServiceThemedRegion } from './components/ServiceThemedRegion';
export type { ServiceThemedRegionProps } from './components/ServiceThemedRegion';
export {
  CLIENT_PRODUCT_NAME,
  CLIENT_PUBLISHER_DOMAINS,
  CLIENT_THEME_FLOOR,
  STILL_AMBIENT,
  neutralServiceThemeVars,
  prefersReducedMotion,
  resolveServiceTheme,
  staggerIndexStyle,
} from './lib/service-theme';
export type {
  ColorScheme,
  IdentityRefusal,
  ResolvedAmbient,
  ResolvedBrand,
  ResolvedIdentity,
  ResolvedInk,
  ResolvedServiceTheme,
  ServiceThemeLevel,
  ServiceThemeOptions,
  ServiceThemeReport,
  SurfaceRefusal,
} from './lib/service-theme';
// §20 — the three identity blocks becoming paint: the lockup, the run
// controller behind every ambient loop, and the size rule an ink treatment
// has to clear before it is applied at all.
export { ServiceBrandLockup } from './components/ServiceBrandLockup';
export type { ServiceBrandLockupProps } from './components/ServiceBrandLockup';
export { ambientRunnerCount, attachAmbientRunner } from './lib/ambient';
export type { AmbientRunner } from './lib/ambient';
export { LARGE_TEXT_FLOOR, attachInkTreatment, isLargeText, treatmentFor } from './lib/ink-treatment';
export type { InkRole, InkSource } from './lib/ink-treatment';
export { SERVICE_THEME_CSS, ensureServiceThemeStyles } from './lib/service-theme-styles';
// The chrome escape hatch: the class Astral's own statements wear inside a
// themed region, and the token list it restores. It lives here, next to the
// rebinding it defends against, so the two lists cannot drift apart.
export {
  ASTRAL_CHROME_CLASS,
  ASTRAL_CHROME_CSS,
  ASTRAL_CHROME_STRIP_CLASS,
  ASTRAL_OWN_TOKENS,
  CHROME_GUTTER_PX,
  CHROME_GUTTER_VAR,
  CHROME_STRIP_SELECTORS,
  astralOwnAlias,
  ensureAstralChromeStyles,
} from './lib/chrome-tokens';
// Navigation (§18) — the service's map of itself, and one object's pointers.
// Both render in Astral's chrome: a menu is a control surface, and a control
// surface a publisher can paint is a decision a publisher can shape.
export { ServiceNavigation } from './components/ServiceNavigation';
export type { ServiceNavigationProps } from './components/ServiceNavigation';
// The same map, drawn as the page's own bar: themed, inside the region, inset
// from every edge Astral's chrome occupies. One model, two registers.
export { ServiceNavBar } from './components/ServiceNavBar';
export type { ServiceNavBarProps } from './components/ServiceNavBar';
export { ObjectLinks } from './components/ObjectLinks';
export { RefusedLink } from './components/RefusedLink';
export type { RefusedLinkProps } from './components/RefusedLink';
// The one gate between a service-supplied URL and the OS handler, and the one
// seam by which a link asks the host app to open it *inside* Astral instead.
export {
  OPEN_LINK_EVENT,
  externalRefusal,
  externalRefusalTip,
  openExternal,
  requestOpenLink,
} from './lib/astral-chrome';
export type { ExternalRefusal, OpenLinkRequest } from './lib/astral-chrome';
export type { ObjectLinksProps } from './components/ObjectLinks';
export { buildServiceMenu, objectLinks } from './lib/navigation-model';
export type {
  NavDestination,
  NavGroup,
  ObjectLink,
  PrimaryMenuModel,
  ServiceMenu,
  ServiceMenuInput,
} from './lib/navigation-model';
export { normalizeDomain, providerIdentity } from './lib/provider-identity';
export type { ProviderIdentity } from './lib/provider-identity';
export { attributedTo, attributionRendered, isAttributionProof } from './lib/service-attribution';
export type { AttributionProof } from './lib/service-attribution';
export { BUNDLED_STACKS, DEFAULT_BODY_STACK, bundledFamilies, resolveFontFace } from './lib/service-fonts';
export type { ResolvedFontFace } from './lib/service-fonts';
export { rLanguageName, setRendererLocale, setRendererTranslator } from './lib/i18n';
export type { Translate } from './lib/i18n';

// Defaults
export { defaultConfigs } from './defaults/index';

export type { AstralComponentProps as ComponentProps };
export type { AstralSectionsViewProps } from './components/AstralSectionsView';
export type { FlowStepProps } from './components/FlowStep';
export type { FeatureProps } from './components/Feature';
