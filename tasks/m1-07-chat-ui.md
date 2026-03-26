---
id: m1-07
milestone: M1
area: TS
status: pending
agent: typescript-pro
skill: solid-component
---

# Basic chat window with input + message area in Solid.js

- `apps/desktop/src/index.tsx` — Solid.js render entry point
- `apps/desktop/src/App.tsx` — Root component with chat layout
- `apps/desktop/src/components/chat/ChatContainer.tsx` — main chat wrapper
- `apps/desktop/src/components/chat/MessageList.tsx` — scrollable message area
- `apps/desktop/src/components/chat/MessageBubble.tsx` — single message (user/assistant)
- `apps/desktop/src/components/chat/ChatInput.tsx` — text input + send button
- `apps/desktop/src/store/chat.ts` — Zustand store for messages
