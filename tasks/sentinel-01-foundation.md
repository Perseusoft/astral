---
id: sentinel-01
area: TS
status: pending
agent: typescript-pro
---

# Sentinel Foundation — Server, DB Schema, Middleware, Crypto, UADP Discovery

## package.json
Bun + Elysia + Drizzle ORM + PostgreSQL driver + jose (JWT) + @noble/ciphers (AES-256-GCM)

## DB Schema (Drizzle + PostgreSQL)
Tables: users, passkeys, sessions, connectors, component_configs, agents, agent_memory, shortcuts, history

## Middleware
- JWT auth validation
- Rate limiting

## Crypto
- AES-256-GCM encrypt/decrypt for connector tokens
- HKDF-SHA256 key derivation

## UADP Discovery
- /.well-known/uadp.json endpoint

## .env
- All vars from spec
