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
  'uadp:knowledge_panel': SearchResultComponent,
  'uadp:featured_snippet': SearchResultComponent,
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
  // Maps / travel
  'uadp:place': PlaceComponent,
  'uadp:route': RouteComponent,
  'uadp:transport': RideRequestComponent,
  'uadp:booking': OrderComponent,      // bookings render like orders
  // Web search
  'uadp:web_result': WebResultComponent,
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
export { EmailCompose } from './components/EmailCompose';
export { CalendarGrid } from './components/CalendarGrid';
export { FieldRenderer } from './components/FieldRenderer';

// Composable views
export { ComposableViewRenderer, TableView, ComparisonView, ChartView, StatsRow } from './composable/index';

// Fragments
export { LayoutFragmentRenderer } from './fragments/FragmentRenderer';

// Expression evaluator
export { evaluateExpression, resolveJsonPath, parseFieldRef } from './lib/expression';

// Defaults
export { defaultConfigs } from './defaults/index';

export type { AstralComponentProps as ComponentProps };
