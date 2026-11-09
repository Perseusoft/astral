---
name: solid-component
description: Creates Solid.js UADP renderer components driven by ComponentConfig. Use when user says "create component for", "add renderer for uadp type", "new solid component", "render uadp:", or needs to build UI for a UADP schema type. Not for the desktop shell's own components (apps/desktop/src/components), which typescript-pro handles directly.
---

# Solid.js UADP Component Creator

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit the component yourself — delegate to the `typescript-pro` subagent via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Creates Solid.js components in `packages/uadp-renderer/` that render UADP data types driven by ComponentConfig JSON.

## Instructions

### Key Concept

Components in Astral are not hardcoded layouts. They render from `ComponentConfig`, a serializable JSON object the user can customize. The component reads the config and adapts density, visible fields, theme and behaviour.

Read `docs/Astral_RenderLayer.md` for the ComponentConfig schema, and an existing component (`packages/uadp-renderer/src/components/Post.tsx`) for the house pattern before writing a new one.

### Step 1: Identify the UADP Type

Check `docs/UADP_Schema_Registry.md` for the type's fields. Confirm its Zod schema exists in `packages/uadp-core/src/types.ts` (for example `UadpPostSchema`); if it does not, that is the `uadp-schema` skill's job first.

### Step 2: Create the Component

File: `packages/uadp-renderer/src/components/{TypeName}.tsx`

```tsx
import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';

/** Renderer for uadp:{type_name}. */
export const TypeNameComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const config = () => props.config;

  return (
    <div data-uadp-type="uadp:{type_name}">
      <Show when={d().label}>
        <span>{d().label as string}</span>
      </Show>
    </div>
  );
};
```

- Every component takes `AstralComponentProps` (`data`, `config`).
- Read data and config through accessors (`d()`, `config()`), never by destructuring `props`.
- Style with the CSS custom properties the existing components use (`var(--border-subtle)`, `var(--surface-1)`) and `config().theme.accent`; shared formatters are exported from `components/FieldRenderer.tsx`.

### Step 3: Add the Default ComponentConfig

File: `packages/uadp-renderer/src/defaults/index.ts` (one file for all defaults). Add `{typeName}Default` next to `postDefault`, with the same `config_version` the others use, and export it.

### Step 4: Register in the Dispatcher

File: `packages/uadp-renderer/src/index.tsx`. Import the component and add its `uadp_type` to `REGISTRY`. Related types can share a component (`'uadp:thread': PostComponent`).

### Step 5: Tests

- Pure logic (formatting, mapping, models) goes in `packages/uadp-renderer/src/lib/*.ts` with a colocated `*.test.ts`, which the root `pnpm test` runs.
- The root Vitest config has no Solid plugin, so it cannot mount a component, and `apps/desktop/vitest.solid.config.ts` only collects `apps/desktop/src/**/*.client-spec.tsx`. There is no component-test harness for this package: keep the component thin, put the logic in `lib/`, and do not name a file `*.test.tsx`.

### Step 6: Verify

```bash
pnpm type-check
pnpm test
```

Rendering is then checked in the running app (`qa-tester`, or by eye); a type check does not show that a component looks right.

## Solid.js Patterns

- `createSignal` for local state, `createMemo` for derived values, `createEffect` for side effects
- No VDOM: Solid compiles to direct DOM operations, and the component function runs once
- Props are accessed as `props.field`, never destructured (that breaks reactivity)
- `<Show>` for conditionals, `<For>` for lists

## Reference

- `docs/Astral_RenderLayer.md`: ComponentConfig, FieldConfig, ThemeConfig
- `docs/UADP_Schema_Registry.md`: field definitions per type
- `packages/uadp-core/src/`: TypeScript types and Zod schemas
