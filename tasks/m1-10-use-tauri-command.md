---
id: m1-10
milestone: M1
area: TS
status: pending
agent: typescript-pro
skill: tauri-command
---

# Typed useTauriCommand hook for all invoke() calls

- `apps/desktop/src/hooks/useTauriCommand.ts` — generic hook wrapping `invoke<T>()`
- Handles loading state, error state, and result
- Type-safe: `useTauriCommand<ResponseType>('command_name', { params })`
- `apps/desktop/src/lib/commands.ts` — typed command definitions (ping for now)
