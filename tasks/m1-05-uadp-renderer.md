---
id: m1-05
milestone: M1
area: INFRA
status: pending
agent: typescript-pro
skill: solid-component
---

# Configure packages/uadp-renderer as shared Solid package

- `packages/uadp-renderer/package.json` — @astral/uadp-renderer, depends on @astral/uadp-core + solid-js
- `packages/uadp-renderer/tsconfig.json` — Solid JSX config
- `packages/uadp-renderer/src/index.ts` — AstralComponent dispatcher (uadp_type → component)
- `packages/uadp-renderer/src/components/Unknown.tsx` — fallback component showing label
- Placeholder exports for future components (Post, Transaction, Article)
