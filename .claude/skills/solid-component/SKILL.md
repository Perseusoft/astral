---
name: solid-component
description: Creates Solid.js UADP renderer components driven by ComponentConfig. Use when user says "create component for", "add renderer for uadp type", "new solid component", "render uadp:", or needs to build UI for a UADP schema type.
---

# Solid.js UADP Component Creator

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit the component yourself — delegate to the `typescript-pro` subagent via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Creates Solid.js components in `packages/uadp-renderer/` that render UADP data types driven by ComponentConfig JSON.

## Instructions

### Key Concept

Components in Astral are NOT hardcoded layouts. They render based on `ComponentConfig` — a serializable JSON object that the user customizes via voice commands. The component reads the config and adapts its layout, visible fields, theme, and behavior accordingly.

Read `docs/Astral_RenderLayer.md` for the full ComponentConfig schema.

### Step 1: Identify the UADP Type

Check `docs/UADP_Schema_Registry.md` for the type's fields. Confirm the Zod schema exists in `packages/uadp-core/src/types/`.

### Step 2: Create Component

File: `packages/uadp-renderer/src/components/{TypeName}.tsx`

```tsx
import { Component, For, Show } from 'solid-js';
import type { UadpTypeName } from '@astral/uadp-core';
import type { ComponentConfig } from '@astral/uadp-core';
import { FieldRenderer } from './FieldRenderer';

interface Props {
  data: UadpTypeName;
  config: ComponentConfig;
}

const TypeName: Component<Props> = (props) => {
  // Read layout from config
  const layout = () => props.config.layout;
  const visibleFields = () =>
    props.config.fields.filter((f) => f.visible);

  return (
    <div
      class={`astral-${layout()}`}
      style={{
        '--accent': props.config.theme.accent,
        'border-radius': radiusMap[props.config.theme.border_radius],
      }}
    >
      <For each={visibleFields()}>
        {(fieldConfig) => (
          <FieldRenderer
            data={props.data}
            field={fieldConfig}
          />
        )}
      </For>
    </div>
  );
};

export default TypeName;
```

### Step 3: Create Default ComponentConfig

File: `packages/uadp-renderer/src/defaults/{type_name}.ts`

```typescript
import type { ComponentConfig } from '@astral/uadp-core';

export const defaultTypeNameConfig: ComponentConfig = {
  uadp_type: 'uadp:{type_name}',
  config_version: '1.0',
  layout: 'card',
  columns: 1,
  density: 'comfortable',
  fields: [
    { field: 'label', visible: true, position: 'header', style: 'bold' },
    // add type-specific fields
  ],
  theme: {
    accent: '#7F77DD',
    surface: 'elevated',
    border_radius: 'medium',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'expand',
  show_actions: true,
  media_autoplay: false,
};
```

### Step 4: Register in Dispatcher

File: `packages/uadp-renderer/src/index.ts`

Add the new component to the `AstralComponent` dispatcher that maps `uadp_type` string → Solid component.

### Step 5: Add Test

File: `packages/uadp-renderer/src/components/__tests__/{TypeName}.test.tsx`

Test that:
- Renders with default config without errors
- Respects `fields[].visible` — hidden fields don't appear in DOM
- Theme changes (e.g., accent color) apply to rendered output
- Layout changes (`card` vs `row` vs `compact`) produce different structures

## Solid.js Patterns

- Use `createSignal` for local state, `createEffect` for side effects
- No VDOM — Solid compiles to direct DOM operations
- Props are accessed via `props.field`, NOT destructured (breaks reactivity)
- Use `<Show>` for conditional rendering, `<For>` for lists
- Use Tailwind classes + CSS custom properties for theming

## Reference

- `docs/Astral_RenderLayer.md` — ComponentConfig schema, FieldConfig, ThemeConfig
- `docs/UADP_Schema_Registry.md` — field definitions per type
- `packages/uadp-core/src/` — TypeScript type definitions
