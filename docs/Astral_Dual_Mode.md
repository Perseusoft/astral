# Astral Dual-Mode: UADP vs Web Search

Astral operates in **two search modes** that the user can toggle at any time: **UADP Mode** (structured data from Cosmos services) and **Web Mode** (real internet search via DuckDuckGo). Both modes share the same chat interface and rendering, but obtain data from completely different sources.

---

## 1. Dual-Mode Architecture

```
                              ┌──────────────┐
                              │   User       │
                              │  (InputBar)  │
                              └──────┬───────┘
                                     │
                              ┌──────▼───────┐
                              │   Topbar     │
                              │  Toggle Mode │
                              │ [UADP | Web] │
                              └──────┬───────┘
                                     │
                          ┌──────────┴──────────┐
                          │                     │
                    mode="uadp"            mode="web"
                          │                     │
              ┌───────────▼──────────┐  ┌───────▼──────────────┐
              │   UADP Pipeline      │  │   Web Pipeline        │
              │                      │  │                       │
              │ 1. is_conversational │  │ 1. extract_query()    │
              │ 2. match_services()  │  │ 2. DuckDuckGo HTML    │
              │ 3. UADP HTTP calls   │  │ 3. regex parsing      │
              │ 4. LLM summary      │  │ 4. uadp:web_result    │
              └───────────┬──────────┘  │ 5. LLM summary       │
                          │             └───────┬──────────────┘
                          │                     │
              ┌───────────▼─────────────────────▼──────────────┐
              │              Frontend Rendering                 │
              │   ComponentConfig → Cards / Panels / Chat       │
              └─────────────────────────────────────────────────┘
```

### Desktop Flow (Tauri)

```
InputBar → invoke("agent_process") → mind.rs::process(mode)
                                         │
                                    mode == "web"?
                                    ├── yes → process_web_search()
                                    └── no  → is_conversational()?
                                              ├── yes → direct LLM
                                              └── no  → match_services() → UADP calls → LLM summary
```

### Gateway Flow

```
POST /chat → agent.ts::agentChat(messages, mode)
                          │
                     buildTools(mode)
                     ├── "uadp" → search_nova, search_pulse, ... (14 tools) + action tools
                     └── "web"  → web_search + action tools
                          │
                     Agentic Loop (max 8 iterations)
                     LLM decides which tools to call → execute → feedback → final response
```

---

## 2. UADP Mode

UADP mode connects to the **14 Cosmos services** (local simulators of real services) through the UADP protocol. Each service publishes a manifest at `/.well-known/uadp.json` that Astral discovers automatically.

### 2.1 Cosmos Services

| ID        | Port   | Category               | Real-world equivalent           |
|-----------|--------|------------------------|---------------------------------|
| `nova`    | 4001   | media:social:reading   | Twitter/X                       |
| `pulse`   | 4002   | media:social:visual    | Instagram/TikTok                |
| `orbit`   | 4003   | finance:banking        | Online banking                  |
| `zinc`    | 4004   | finance:payments       | Venmo/PayPal                    |
| `market`  | 4005   | commerce:marketplace   | Amazon/eBay                     |
| `stream`  | 4006   | media:video            | YouTube                         |
| `echo`    | 4007   | communication:email    | Gmail/Outlook                   |
| `herald`  | 4008   | media:news             | Google News                     |
| `lyra`    | 4009   | media:music            | Spotify                         |
| `vortex`  | 4010   | productivity:storage   | Google Drive/Dropbox            |
| `beacon`  | 4011   | communication:alerts   | Notifications                   |
| `compass` | 4012   | maps:navigation        | Google Maps/Uber                |
| `flame`   | 4013   | food:delivery          | Uber Eats/DoorDash              |
| `atlas`   | 4014   | productivity:calendar  | Google Calendar                 |

### 2.2 Manifest Discovery

Each service exposes a UADP manifest:

```
GET https://uadp.perseusoft.tech/nova/.well-known/uadp.json
```

The manifest contains:

```json
{
  "name": "Nova Social",
  "category": "media:social:reading",
  "endpoints": [
    {
      "path": "/uadp/v1/search",
      "method": "GET",
      "description": "Search posts",
      "params": [{"name": "q", "type": "string"}]
    },
    {
      "path": "/uadp/v1/feed",
      "method": "GET",
      "description": "Timeline feed"
    }
  ],
  "ai_hints": {
    "key_concepts": ["tweet", "post", "timeline", "social"],
    "rendering": { "card_type": "social_post" }
  }
}
```

### 2.3 Service Matching

In Tauri (`mind.rs`), matching is done by keywords:

1. `keywords` are extracted from the manifest: name, category, `ai_hints.key_concepts`
2. Fallback keywords are added per category (e.g., `"video"` → `["video", "videos", "watch", "stream", "youtube"]`)
3. `match_services()` searches for matches between the user's input and the keywords

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~95)
fn match_services(&self, input: &str) -> Vec<&UadpServiceEntry> {
    let lower = input.to_lowercase();
    for svc in self.services.values() {
        for kw in &svc.keywords {
            if lower.contains(kw.as_str()) { ... }
        }
    }
}
```

In Gateway (`agent.ts`), the LLM decides which services to call using tool calling — there is no keyword matching.

### 2.4 Structured Data

All UADP responses use guaranteed base fields:

```json
{
  "uadp_type": "uadp:video",
  "id": "stream-vid-001",
  "ts": 1711843200,
  "label": "MacBook Pro M4 Review",
  "title": "MacBook Pro M4 Review — Is It Worth It?",
  "channel": { "name": "MKBHD" },
  "views": 2400000,
  "duration_s": 1020
}
```

Data is rendered in panels with `hints.category` determining the card type (video card, banking card, product card, etc.).

---

## 3. Web Mode

Web mode searches the real internet using **DuckDuckGo HTML** — no API key, no API rate limits, completely free.

### 3.1 Endpoint

```
GET https://html.duckduckgo.com/html/?q={query}
```

- User-Agent: `Mozilla/5.0 (compatible; Astral/1.0)`
- Timeout: 8 seconds
- No API key required

### 3.2 HTML Parsing

DuckDuckGo HTML is parsed with regex in both Rust and TypeScript:

**Extracting links:**
```regex
class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>
```

**Extracting snippets:**
```regex
class="result__snippet">(.*?)</span>
```

**URL unwrapping:** DDG wraps URLs in redirects:
```
//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpage
```
The `uddg` parameter is extracted and decoded with `decodeURIComponent` (TS) or `urlencoding::decode` (Rust).

### 3.3 Normalization to UADP

Results are normalized to the `uadp:web_result` type:

```json
{
  "uadp_type": "uadp:web_result",
  "id": "web-0-1711843200",
  "ts": 1711843200,
  "label": "MacBook Pro M4 Review - The Verge",
  "title": "MacBook Pro M4 Review - The Verge",
  "url": "https://theverge.com/macbook-pro-m4-review",
  "snippet": "Apple's new MacBook Pro M4 delivers impressive...",
  "source_domain": "theverge.com",
  "favicon_url": "https://www.google.com/s2/favicons?domain=theverge.com&sz=32"
}
```

Maximum **10 results** per search.

### 3.4 Rust Implementation (Tauri)

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1359)
async fn web_search(&self, query: &str) -> Vec<serde_json::Value> {
    let url = format!("https://html.duckduckgo.com/html/?q={}", urlencoding::encode(query));
    // ... fetch + regex parsing → Vec<serde_json::Value>
}
```

### 3.5 TypeScript Implementation (Gateway)

```typescript
// packages/astral-gateway/src/agent/web-executor.ts (line ~5)
export async function executeWebSearch(query: string): Promise<ServiceResult> {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    // ... fetch + regex parsing → ServiceResult with items
}
```

### 3.6 Buscador y sugerencias de la barra de direcciones (#120)

Lo anterior (secciones 3.1 a 3.5) es la búsqueda que hace el **agente** en modo Web (DuckDuckGo HTML, sin cambios). La búsqueda que escribe el **usuario** en la barra de direcciones de un panel del navegador es otra cosa: abre la página de resultados del buscador elegido en el propio panel.

**Elegir buscador.** Ajustes, General, "Buscador". El buscador por defecto es una constante (`DEFAULT_SEARCH_ENGINE` en `lib/search-engines.ts`). Las plantillas son URL simples (`{q}` va codificado con `encodeURIComponent`, sin ningún parámetro de afiliado, de socio ni de seguimiento; los buscadores se muestran por su nombre, sin logotipos):

| Buscador | Plantilla |
|---|---|
| DuckDuckGo | `https://duckduckgo.com/?q={q}` |
| Google | `https://www.google.com/search?q={q}` (sin sugerencias) |
| Wikipedia | `https://{lang}.wikipedia.org/wiki/Special:Search?search={q}` |
| Ecosia | `https://www.ecosia.org/search?q={q}` |
| Qwant | `https://www.qwant.com/?q={q}` |
| Bing | `https://www.bing.com/search?q={q}` |
| YouTube | `https://www.youtube.com/results?search_query={q}` |
| MDN | `https://developer.mozilla.org/search?q={q}` |

`{lang}` es el idioma de la interfaz (`en` o `es`); cualquier otro valor cae a `en`. Una dirección escrita (`ejemplo.com`, `https://...`) no es una búsqueda. Una dirección vacía abre la portada del buscador. La preferencia se guarda en el dispositivo (`astral:search-engine`). Código: `apps/desktop/src/lib/search-engines.ts` (tabla y construcción de URL), `store/search-engine.ts` (preferencia), `store/browser.ts` (`normalizeUserUrl`). Si el frontend no resuelve el texto, Rust (`commands/browser.rs`, `normalize_url`) usa DuckDuckGo. Un texto que parezca una dirección, una credencial o un host local (esquema, `host:puerto`, `@`, IP, dominio con `?` o `#`, `localhost`) nunca se envía como sugerencia. Elegir una sugerencia siempre busca ese texto.

**Sugerencias (opcionales, desactivadas por defecto).** Ajustes, General, "Mostrar sugerencias de búsqueda al escribir". Solo DuckDuckGo (`https://ac.duckduckgo.com/ac/?q={q}&type=list`) y Wikipedia (`https://{lang}.wikipedia.org/w/api.php?action=opensearch&search={q}&format=json`) tienen endpoint; con otro buscador no se pide nada. Reglas:

- Las pide Rust (comando `search_suggest`, solo la ventana principal), no la página. Un único cliente HTTP compartido, sin cookies, sin redirecciones, tiempo máximo 500 ms, cuerpo máximo 32 KB, `User-Agent` `Astral/<versión> (search suggestions)`, sin datos personales.
- La respuesta debe tener la forma `[consulta, [cadenas]]` y `consulta` debe ser exactamente lo escrito; si no, se descarta (lista vacía). Máximo 6 cadenas, sin caracteres de control. El cuerpo se lee por trozos y se corta pasados 32 KB. Cualquier fallo es "sin sugerencias", nunca un error visible.
- Nunca en pestañas privadas (perfil efímero): lo rechaza Rust (`known_profile_of(tabId)`: perfil efímero, o una pestaña que Rust no conoce o que aún se está abriendo) y la barra ni lo intenta.
- Con retardo de 250 ms (debounce) y solo para texto de al menos 2 caracteres que no parezca una dirección.
- Lo escrito se envía al buscador elegido al activar el ajuste; el texto del ajuste lo dice.

Teclado: el campo conserva el foco. Flecha abajo y arriba mueven la selección (dan la vuelta), Intro en una sugerencia seleccionada la busca, Intro sin selección busca lo escrito, Escape cierra la lista. La lista es una franja bajo la barra, no una ventana flotante sobre la página.

---

## 4. Toggle UI

The mode toggle lives in the Topbar and persists in `localStorage`.

### 4.1 Mode Store

```typescript
// apps/desktop/src/store/search-mode.ts
import { createSignal } from 'solid-js';

export type SearchMode = 'uadp' | 'web';
const STORAGE_KEY = 'astral:search-mode';

const [searchMode, setSearchModeSignal] = createSignal<SearchMode>(readPersistedMode());

export function toggleMode() {
  setMode(searchMode() === 'uadp' ? 'web' : 'uadp');
}

export function setMode(mode: SearchMode) {
  setSearchModeSignal(mode);
  localStorage.setItem(STORAGE_KEY, mode);
}
```

### 4.2 Topbar Button

```tsx
// apps/desktop/src/components/shell/Topbar.tsx (line ~229)
<button onClick={toggleMode}
  title={searchMode() === 'uadp' ? 'UADP Mode' : 'Web Mode'}
  style={searchMode() === 'uadp'
    ? { background: 'rgba(255,122,61,0.15)', color: 'var(--accent)' }   // orange UADP
    : { background: 'rgba(0,201,219,0.12)', color: '#00C9DB' }          // cyan Web
  }>
  {searchMode() === 'uadp' ? <AstralIcon /> : <GlobeIcon />}
</button>
```

- **UADP Mode**: triangular Astral icon, orange tone
- **Web Mode**: globe icon, cyan tone

---

## 5. Tauri Flow (Desktop)

On the desktop, `mind.rs` receives the mode as a parameter and routes the processing:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~622)
pub async fn process(&self, input: UnifiedInput, mode: String, ...) -> Result<(), MindError> {
    // Save to history (last 10 messages)
    // ...

    // Web mode → DuckDuckGo
    if mode == "web" {
        let query = Self::extract_query(&input.content);
        return self.process_web_search(&query, &input.content, &app).await;
    }

    // UADP mode → intent detection
    if Self::is_conversational(&input.content) {
        return self.process_conversation_with_history(...).await;
    }

    // Discovery + service matching
    self.ensure_discovered().await;
    self.ensure_auth().await;
    let matched = reg.match_services(&input.content);

    if !matched.is_empty() {
        return self.process_matched_services(&matched, &query, ...).await;
    }

    // No match → conversation with LLM
    return self.process_conversation(&input.content, &app).await;
}
```

### Web Pipeline in Tauri

1. `extract_query()` — removes stop words from input
2. `web_search()` — fetch to DuckDuckGo HTML + regex parsing
3. Emits `agent:action_result` with normalized data
4. Builds data summary with titles and domains
5. LLM generates conversational response mentioning sources

### UADP Pipeline in Tauri

1. `is_conversational()` — detects greetings and small talk
2. `ensure_discovered()` — probes `/.well-known/uadp.json` on 14 services
3. `match_services()` — keyword matching against registry
4. Parallel HTTP calls to UADP services (with auth token)
5. Emits `agent:action_result` per service with rendering hints
6. LLM summarizes data highlighting specific items

---

## 6. Gateway Flow

The Gateway uses an agentic loop where the **LLM decides** which tools to call:

```typescript
// packages/astral-gateway/src/agent/agent.ts (line ~38)
export async function agentChat(messages: AgentMessage[], mode: "uadp" | "web"): Promise<AgentResponse> {
    const tools = buildTools(mode);   // ← mode determines available tools
    // ...
    for (let i = 0; i < MAX_ITERATIONS; i++) {  // MAX_ITERATIONS = 8
        const response = await callLLM(conversation, tools);

        if (!choice?.message?.tool_calls) {
            return { content, model, data, usage, response_time_ms };
        }

        // Execute tool calls in parallel
        const toolResults = await Promise.all(
            toolCalls.map(async (tc) => {
                return tc.function.name === "web_search"
                    ? await executeWebSearch(args.query)
                    : await executeToolCall(tc.function.name, args);
            })
        );
        // Feedback to LLM → next iteration
    }
}
```

### buildTools(mode)

```typescript
// packages/astral-gateway/src/agent/tools.ts (line ~35)
export function buildTools(mode: "uadp" | "web"): ServiceTool[] {
    if (mode === "web") {
        return [webSearchTool, ...actionTools];    // 1 search + 4 actions
    }
    return [...searchTools, ...actionTools];       // 14 search + 4 actions
}
```

**UADP Mode**: `search_nova`, `search_pulse`, `search_orbit`, ..., `search_atlas` (14) + `compose_email`, `create_calendar_event`, `request_ride`, `get_directions` (4) = **18 tools**

**Web Mode**: `web_search` (1) + 4 action tools = **5 tools**

---

## 7. Comparison Metrics

| Metric                    | UADP Mode                           | Web Mode                        |
|---------------------------|--------------------------------------|---------------------------------|
| Data source               | 14 Cosmos services (localhost/prod)  | DuckDuckGo HTML                 |
| API Key required          | UADP_DEV_TOKEN (dev)                 | None                            |
| Results per query         | Variable (5-50 per service)          | Maximum 10                      |
| Data type                 | Structured (`uadp:video`, etc.)      | Generic web (`uadp:web_result`) |
| Response time (data)      | ~200-500ms (local services)          | ~500-2000ms (network)           |
| LLM tokens per message    | ~800-1500 (data summary)             | ~400-800 (snippets)             |
| Estimated LLM cost        | ~$0.0005/msg (Haiku)                 | ~$0.0003/msg (Haiku)            |
| Rendering                 | Specialized cards per type            | Web cards with favicon + snippet|
| Available actions          | 4 (email, calendar, ride, nav)       | 4 (same)                        |
| Parallel calls             | Yes (multiple services)              | Yes (Gateway: multiple queries) |

### Metrics Emitted by Tauri

Web mode attaches additional metrics to the `agent:response` event:

```json
{
  "usage": {
    "prompt_tokens": 450,
    "completion_tokens": 120,
    "cost_usd": 0.00084,
    "model": "claude-haiku-4-5",
    "search_mode": "web",
    "response_time_ms": 1200,
    "result_count": 8
  }
}
```

---

## 8. Key Files

### Frontend (TypeScript/Solid.js)

| File | Description |
|------|-------------|
| `apps/desktop/src/store/search-mode.ts` | Reactive mode store (Solid.js signal + localStorage) |
| `apps/desktop/src/components/shell/Topbar.tsx` | UADP/Web toggle button with icons and colors |
| `apps/desktop/src/components/shell/InputBar.tsx` | Sends `mode` when invoking `agent_process` |
| `apps/desktop/src/components/chat/ChatContainer.tsx` | Renders responses and data panels |

### Tauri Backend (Rust)

| File | Description |
|------|-------------|
| `apps/desktop/src-tauri/src/agent_runtime/mind.rs` | Main engine: routing by mode, UADP discovery, keyword matching, web search, LLM calls |

Key functions in `mind.rs`:
- `process()` (line ~622) — entry point, routes by `mode`
- `process_web_search()` (line ~1472) — complete web pipeline
- `web_search()` (line ~1359) — fetch + DuckDuckGo HTML parsing
- `process_matched_services()` (line ~807) — parallel UADP calls
- `match_services()` (line ~95) — keyword matching in registry
- `is_conversational()` (line ~1184) — chat vs data detection
- `call_anthropic()` (line ~1071) — Anthropic API with usage tracking
- `call_openai_compat()` (line ~1149) — OpenAI-compatible API (NVIDIA)

### Gateway (TypeScript/Bun)

| File | Description |
|------|-------------|
| `packages/astral-gateway/src/agent/agent.ts` | Agentic loop: LLM → tool calls → execute → feedback |
| `packages/astral-gateway/src/agent/tools.ts` | LLM tool definitions by mode (`buildTools()`) |
| `packages/astral-gateway/src/agent/executor.ts` | UADP tool call executor (search + actions) |
| `packages/astral-gateway/src/agent/web-executor.ts` | Web search executor (DuckDuckGo) |
| `packages/astral-gateway/src/llm/system-prompt.ts` | System prompts: `ASTRAL_SYSTEM_PROMPT` (UADP) and `ASTRAL_WEB_PROMPT` (Web) |
| `packages/astral-gateway/src/llm/client.ts` | Headers and URL helpers for LLM calls |
| `packages/astral-gateway/src/config.ts` | Configuration from env vars |
| `packages/astral-gateway/.env.example` | Example environment variables |
