---
name: uadp-schema
description: Creates or validates UADP schema types, manifests, and scraping adapters. Use when user says "create UADP type", "add schema", "write adapter", "mock server", "validate manifest", or needs to define new UADP data structures for services.
---

# UADP Schema & Adapter Creator

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit schema files, manifests, or adapter YAML yourself — delegate to the `uadp-architect` subagent (or `rust-engineer` / `typescript-pro` for language-specific parts) via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Creates UADP schema types (Rust + TypeScript), autodiscovery manifests, scraping adapter YAML, and mock servers.

## Instructions

### Creating a New Schema Type

#### Step 1: Define Base Fields

Every UADP object MUST include these base fields:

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

Reference `docs/UADP_Schema_Registry.md` for the 52 existing types and which category they belong to.

#### Step 2: Add Type-Specific Fields

Add fields appropriate to the schema category. Keep them minimal — service-specific data goes in `ext.*`.

#### Step 3: Create Rust Type

File: `crates/uadp-client/src/types/{type_name}.rs`

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct UadpTypeName {
    pub uadp_type: String,
    pub uadp_version: String,
    pub id: String,
    pub ts: i64,
    pub label: String,
    // type-specific fields
    pub ext: serde_json::Value,
}
```

#### Step 4: Create TypeScript Type + Zod Schema

File: `packages/uadp-core/src/types/{type_name}.ts`

```typescript
import { z } from 'zod';

export const uadpTypeNameSchema = z.object({
  uadp_type: z.literal('uadp:{type_name}'),
  uadp_version: z.string(),
  id: z.string(),
  ts: z.number(),
  label: z.string(),
  // type-specific fields
  ext: z.record(z.unknown()).default({}),
});

export type UadpTypeName = z.infer<typeof uadpTypeNameSchema>;
```

### Creating a Scraping Adapter

File: `adapters/{service}.yaml`

```yaml
service: service_name
domain: service.com
category: uadp:{category}
schema_types:
  - uadp:{type}

rules:
  - action: feed.get
    url: "https://service.com/feed"
    selectors:
      container: ".feed-item"
      fields:
        id: { selector: "[data-id]", attr: "data-id" }
        body: { selector: ".content", text: true }
        author.handle: { selector: ".username", text: true }
        ts: { selector: "time", attr: "datetime", parse: "iso8601" }
    normalize_to: uadp:{type}
```

### Creating a Mock UADP Server

For development, create Node.js mock servers that serve `/.well-known/uadp.json` and fake UADP endpoints.

File: `mocks/{service}/server.js`

Must serve:
1. `GET /.well-known/uadp.json` — autodiscovery manifest
2. `POST /uadp/v1/auth/challenge` — returns challenge bytes
3. `GET /uadp/v1/{action}` — returns UADP+JSON with correct schema types

### Validating a Manifest

Check against `docs/UADP_Architecture.md` section 3:
- Has `provider`, `category`, `schema_types`, `actions`, `endpoints`
- `auth.type` is `uadp_token`
- `pagination.strategy` is `cursor` or `offset`
- `security_tier` is `standard` or `elevated`
- All referenced `schema_types` exist in the registry

## Reference

Consult these docs for full details:
- `docs/UADP_Schema_Registry.md` — all 52 types with field definitions
- `docs/UADP_Flexibility.md` — extension namespace rules, ai_hints format
- `docs/UADP_Architecture.md` — manifest spec, auth flow, pagination
