import { Component, lazy } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { UadpObject, ComponentConfig } from '@astral/uadp-core';
import { UnknownComponent } from './components/Unknown';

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
  // M1: only the Unknown fallback is implemented.
  // Future milestones will register type-specific components:
  // 'uadp:post':        PostComponent,
  // 'uadp:transaction': TransactionComponent,
  // 'uadp:article':     ArticleComponent,
  // 'uadp:product':     ProductComponent,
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

export { UnknownComponent } from './components/Unknown';
export { FieldRenderer } from './components/FieldRenderer';
export { defaultConfigs } from './defaults/index';
export type { AstralComponentProps as ComponentProps };
