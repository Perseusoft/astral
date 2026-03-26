---
id: m1-04
milestone: M1
area: INFRA
status: pending
agent: typescript-pro
skill: monorepo-setup
---

# Configure packages/uadp-core as shared TypeScript package

- `packages/uadp-core/package.json` — @astral/uadp-core, exports src/index.ts
- `packages/uadp-core/tsconfig.json` — strict mode
- `packages/uadp-core/src/index.ts` — re-exports all types
- `packages/uadp-core/src/types.ts` — base UADP types (UadpObject, UadpResponse)
- `packages/uadp-core/src/component-config.ts` — ComponentConfig, FieldConfig, ThemeConfig interfaces
- `packages/uadp-core/src/manifest.ts` — Manifest type definition
