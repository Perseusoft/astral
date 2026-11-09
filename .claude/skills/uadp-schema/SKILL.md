---
name: uadp-schema
description: Creates or validates UADP schema types and autodiscovery manifests. Use when user says "create UADP type", "add schema", "new uadp: type", "validate manifest", or needs to define a new UADP data structure for a service. Not for rendering a type (solid-component), and not for Developer mode or MCP tools (mcp-tool), which are outside the protocol.
---

# UADP Schema & Manifest

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit schema files, manifests, or adapter YAML yourself — delegate to the `uadp-architect` subagent (or `rust-engineer` / `typescript-pro` for language-specific parts) via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Adds a UADP schema type to the spec and to both implementations, or checks a manifest against the spec.

## Instructions

### Creating a New Schema Type

#### Step 1: Base fields

Every UADP object includes:

```json
{
  "uadp_type": "uadp:{type_name}",
  "uadp_version": "1.0",
  "id": "unique_id",
  "ts": 1742600000,
  "label": "Human-readable one-line summary",
  "ext": {}
}
```

Check `docs/UADP_Schema_Registry.md` first: the type may exist, or an existing type may fit with fields in `ext.{service_slug}`.

#### Step 2: Type-specific fields

Keep them minimal. Service-specific data goes in `ext.*` (`docs/UADP_Flexibility.md`). A field that installed builds cannot read is a breaking change: add fields, do not rename or remove them.

#### Step 3: The spec (docs)

Add the type to `docs/UADP_Schema_Registry.md` in its category, with its fields. This is the design step and belongs to `uadp-architect`.

#### Step 4: TypeScript type and Zod schema

File: `packages/uadp-core/src/types.ts`. All schemas are in this one file and extend `UadpObjectSchema`:

```typescript
export const UadpTypeNameSchema = UadpObjectSchema.extend({
  uadp_type: z.literal('uadp:{type_name}'),
  // type-specific fields
});

export type UadpTypeName = z.infer<typeof UadpTypeNameSchema>;
```

Follow `UadpPostSchema` in the same file. Add a test in `packages/uadp-core/tests/`.

#### Step 5: Rust

`crates/uadp-client` carries responses generically (`UadpResponse` in `src/client_types.rs`); it has no struct per schema type. Only change Rust if the new type needs the client to treat it specially, and then read `crates/uadp-client/src/` and `crates/prism/src/types.rs` (types prism can derive from pages) before adding anything.

#### Step 6: Render it

A type with no component renders through the `Unknown` fallback. To give it its own component, use the `solid-component` skill.

### Validating a Manifest

The authoritative shape is the Zod schema in `packages/uadp-core/src/manifest.ts`, mirrored in `crates/uadp-client/src/manifest.rs`; the prose is `docs/UADP_Architecture.md`. Check:

- `provider`, `category`, `schema_types`, `actions`, `endpoints` are present
- `security_tier` is `standard` or `elevated`
- every entry of `schema_types` exists in the registry
- `ai_hints.language`, if present, equals `languages.default` (it is deprecated in favour of `languages`)

`packages/uadp-anime-guide/src/manifest.ts` is a working manifest in this repo.

### What this repo does not have

There is no `adapters/` directory (YAML scraping adapters) and no `mocks/` directory (per-service mock servers); both were in the original plan. Pages that do not publish UADP are handled by `crates/prism`, which derives a marked UADP object from the page's own structured data.

### Verify

```bash
pnpm vitest run packages/uadp-core
pnpm type-check
cargo test -p uadp-client      # if Rust changed
```

## Reference

- `docs/UADP_Schema_Registry.md`: all types with field definitions
- `docs/UADP_Flexibility.md`: extension namespace rules, `ai_hints`, rendering layouts
- `docs/UADP_Architecture.md`: manifest spec, auth flow, pagination
- `docs/UADP_Channel.md`: `uadp:channel`, `playback`, `uadp:schedule_entry`
