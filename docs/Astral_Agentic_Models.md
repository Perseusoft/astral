# Astral: LLM Models and Agentic System

This document describes how Astral uses language models (LLM) in its agentic system, including supported models, API integration, system prompts, and the complete tool calling flow.

---

## 1. Supported Models

Astral has been tested with the following models:

| Model                     | Provider          | Speed      | Quality              | Notes                                                |
|---------------------------|-------------------|------------|----------------------|------------------------------------------------------|
| **Claude Haiku 4.5**     | Anthropic         | ~0.8s      | Excellent            | Primary model. Fast, follows instructions, reliable tool calling |
| Claude Sonnet 4.6        | Anthropic         | ~2s        | Excellent            | Higher quality than Haiku, more expensive              |
| Mistral Medium 3         | NVIDIA (OpenAI-compat) | ~1.2s | Good                 | Good instruction following                            |
| Kimi K2 Instruct         | NVIDIA (OpenAI-compat) | ~3.5s | Decent               | Does not consistently follow complex prompts          |
| Llama 3.1 70B Instruct   | NVIDIA (OpenAI-compat) | ~2s   | Acceptable           | Generic responses, works for basic summaries          |
| Llama 3.3 70B Instruct   | NVIDIA (OpenAI-compat) | Variable | Acceptable         | Frequently offline or timing out                      |

### Recommendation

**Claude Haiku 4.5** is the recommended model for its balance of speed, cost, and tool calling quality. If `ANTHROPIC_API_KEY` is not available, the system falls back to NVIDIA.

---

## 2. API Priority

Astral checks APIs in this order:

```
1. ANTHROPIC_API_KEY (sk-ant-...) → Anthropic Messages API
   └── Model: CLAUDE_MODEL (default: "claude-haiku-4-5")

2. MIND_LLM_API_KEY → OpenAI-compatible API (NVIDIA, Mistral, etc.)
   └── Endpoint: MIND_LLM_ENDPOINT (default: "https://integrate.api.nvidia.com/v1")
   └── Model: MIND_LLM_MODEL (default: "meta/llama-3.3-70b-instruct")

3. No API key → Hardcoded fallback response
   └── "I found some results for you! Check the panels on the left."
```

Verification in Rust:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1042)
async fn call_llm_with_persona(&self, prompt: &str) -> String {
    let anthropic_key = std::env::var("ANTHROPIC_API_KEY").ok();

    if let Some(ref api_key) = anthropic_key {
        if !api_key.is_empty() && api_key.starts_with("sk-ant-") {
            // → Anthropic API
            return self.call_anthropic(api_key, &claude_model, ...).await;
        }
    }

    // → Fallback to OpenAI-compatible (NVIDIA)
    if self.config.llm_api_key.is_empty() {
        return "I found some results for you!".to_string();  // no key
    }
    self.call_openai_compat(&model, ...).await
}
```

---

## 3. Anthropic Integration (Claude)

### 3.1 Endpoint and Headers

```
POST https://api.anthropic.com/v1/messages

Headers:
  x-api-key: sk-ant-...
  anthropic-version: 2023-06-01
  content-type: application/json
```

### 3.2 Request Format

```json
{
  "model": "claude-haiku-4-5",
  "max_tokens": 300,
  "system": "You are Astral, the AI agent inside the Astral browser...",
  "messages": [
    {"role": "user", "content": "Show me MacBook Pro reviews"}
  ]
}
```

### 3.3 Response Format

```json
{
  "content": [
    {"type": "text", "text": "Found some great reviews..."}
  ],
  "usage": {
    "input_tokens": 450,
    "output_tokens": 120
  }
}
```

### 3.4 Response Parsing

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1127)
if let Some(content) = raw["content"].as_array() {
    if let Some(first) = content.first() {
        if let Some(response_text) = first["text"].as_str() {
            return (response_text.to_string(), usage_json);
        }
    }
}
```

### 3.5 Usage and Cost Tracking

Each call to Claude calculates and reports:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1096)
let usage_json = raw.get("usage").map(|usage| {
    let input_tokens = usage["input_tokens"].as_u64().unwrap_or(0);
    let output_tokens = usage["output_tokens"].as_u64().unwrap_or(0);

    // Pricing per MTok (million tokens)
    let (input_rate, output_rate) = if model.contains("haiku") {
        (0.80, 4.00)
    } else if model.contains("sonnet") {
        (3.00, 15.00)
    } else {
        (15.00, 75.00)   // Opus or others
    };

    let cost = (input_tokens as f64 * input_rate / 1_000_000.0)
             + (output_tokens as f64 * output_rate / 1_000_000.0);

    serde_json::json!({
        "prompt_tokens": input_tokens,
        "completion_tokens": output_tokens,
        "total_tokens": input_tokens + output_tokens,
        "cost_usd": cost,
        "model": model
    })
});
```

---

## 4. System Prompts

Astral has different prompts depending on the layer (Tauri vs Gateway) and the mode (UADP vs Web).

### 4.1 ASTRAL_PERSONA (Rust / Tauri)

Used by `mind.rs` in all desktop LLM calls:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1031)
const ASTRAL_PERSONA: &'static str = "\
    You are Astral, the AI agent inside the Astral browser by PerseuSoft. \
    Your name is Astral — always refer to yourself as Astral.\n\
    You are warm, friendly, enthusiastic, and conversational...\n\
    Keep responses to 2-3 sentences. Be specific...\n\
    Always respond in the same language the user writes in.\n\
    Never say 'Data loaded' or generic robot messages. Be a friend.";
```

Key principles:
- Identity: always "Astral", never "an assistant"
- Personality: warm, friendly, enthusiastic
- Brevity: 2-3 sentences maximum
- Specific: mention titles, names, quantities from the data
- Bilingual: respond in the user's language

### 4.2 ASTRAL_SYSTEM_PROMPT (TypeScript / Gateway — UADP mode)

```typescript
// packages/astral-gateway/src/llm/system-prompt.ts (line ~12)
export const ASTRAL_SYSTEM_PROMPT = `You are Astral, the AI agent...

## UADP Services available
- **Nova** — Social posts, tweets, timelines
- **Pulse** — Visual social (photos, reels, stories)
- **Orbit** — Banking, accounts, balances, transactions
...

## How to respond
**When users ask for data**: USE THE TOOLS to fetch data.
**When users want to DO something**: Use the action tools.
**Multi-service queries**: search multiple services simultaneously.
...`;
```

This prompt includes:
- Astral identity and personality
- List of 14 UADP services with descriptions
- 4 action tools with examples of when to use them
- Detailed instructions on how to respond (with good/bad examples)
- Multi-service rules and proactive context

### 4.3 ASTRAL_WEB_PROMPT (TypeScript / Gateway — Web mode)

```typescript
// packages/astral-gateway/src/llm/system-prompt.ts (line ~121)
export const ASTRAL_WEB_PROMPT = `You are Astral... Right now you are in **Web Mode** —
you are searching the real, live internet using DuckDuckGo.

## How to respond
- ALWAYS call web_search first. Never answer from memory alone.
- ALWAYS cite your sources: mention the domain or site name.
- Synthesize multiple results. Flag conflicting info.
...`;
```

Key differences vs UADP prompt:
- Focused on a single tool (`web_search`)
- Strict source citation rules
- Synthesis of multiple results
- Transparency about limitations

### 4.4 Prompt Selection

```typescript
// packages/astral-gateway/src/llm/system-prompt.ts (line ~7)
export function getSystemPrompt(mode: "uadp" | "web"): string {
  if (mode === "web") return ASTRAL_WEB_PROMPT;
  return ASTRAL_SYSTEM_PROMPT;
}
```

---

## 5. Agentic Flow in Gateway

The Gateway implements a **real agentic loop** where the LLM decides which tools to call iteratively.

### 5.1 Loop Diagram

```
                      ┌───────────────────────┐
                      │  System Prompt + Tools │
                      │  + Conversation History│
                      └───────────┬───────────┘
                                  │
                      ┌───────────▼───────────┐
                 ┌───>│       LLM Call         │
                 │    │  (OpenAI-compatible)   │
                 │    └───────────┬───────────┘
                 │                │
                 │    ┌───────────▼───────────┐
                 │    │  tool_calls in         │
                 │    │   the response?         │
                 │    └─────┬──────────┬──────┘
                 │          │          │
                 │        YES         NO
                 │          │          │
                 │    ┌─────▼─────┐   │
                 │    │ Execute    │   │
                 │    │ tools in   │   │
                 │    │ parallel   │   │
                 │    │ (Promise.  │   │
                 │    │  all)      │   │
                 │    └─────┬─────┘   │
                 │          │         │
                 │    ┌─────▼─────┐   │
                 │    │ Add        │   │
                 │    │ results    │   │
                 │    │ to context │   │
                 │    └─────┬─────┘   │
                 │          │         │
                 └──────────┘   ┌─────▼─────────┐
                  (max 8 iter)  │ Final response │
                                │ content + data │
                                │ + usage stats  │
                                └────────────────┘
```

### 5.2 LLM Call Configuration

```typescript
// packages/astral-gateway/src/agent/agent.ts (line ~134)
const body = {
  model: config.llm.model,
  messages,               // system + user + assistant + tool results
  max_tokens: config.llm.maxTokens,    // default: 2000
  temperature: config.llm.temperature,  // default: 0.3
  tools,                  // 18 tools (UADP) or 5 tools (Web)
  tool_choice: "auto",
  parallel_tool_calls: true,  // LLM can call multiple tools at once
};
```

### 5.3 Tool Call Execution

```typescript
// packages/astral-gateway/src/agent/agent.ts (line ~82)
const toolResults = await Promise.all(
  toolCalls.map(async (tc) => {
    const args = JSON.parse(tc.function.arguments);
    const result = tc.function.name === "web_search"
      ? await executeWebSearch(args.query)          // → DuckDuckGo
      : await executeToolCall(tc.function.name, args); // → UADP service
    return { tc, result };
  })
);
```

### 5.4 Result Truncation

To avoid token overflow, results are truncated before sending them to the LLM:

```typescript
// packages/astral-gateway/src/agent/agent.ts (line ~104)
const resultContent = JSON.stringify(result.data?.items?.slice(0, 10) ?? result.data, null, 2);
const truncated = resultContent.length > 4000
  ? resultContent.slice(0, 4000) + "\n... (truncated)"
  : resultContent;
```

### 5.5 Retry and Timeout

- **Timeout**: 30 seconds per LLM call
- **Retries**: 3 attempts with exponential backoff (1s, 2s, 3s)
- **Rate limit (429)**: informative error, no retry
- **Server errors (5xx)**: automatic retry

---

## 6. Agentic Flow in Tauri

The Tauri flow is simpler: it does not use LLM tool calling, but rather keyword matching + direct calls.

### 6.1 Decision Pipeline

```
User input
       │
       ├── mode == "web"?
       │   └── YES → process_web_search()
       │              1. extract_query() — remove stop words
       │              2. web_search() — DuckDuckGo HTML
       │              3. Emit agent:action_result
       │              4. LLM summarizes web results
       │
       ├── is_conversational()?
       │   └── YES → process_conversation_with_history()
       │              1. Registry summary of connected services
       │              2. LLM with conversation history
       │
       ├── match_services() has results?
       │   └── YES → process_matched_services()
       │              1. Parallel UADP calls (futures::join_all)
       │              2. Emit agent:action_result per service
       │              3. Data summary with titles and metrics
       │              4. LLM summarizes found data
       │
       └── No match → process_conversation()
                         1. LLM suggests which services could help
```

### 6.2 Conversational Detection

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1184)
fn is_conversational(input: &str) -> bool {
    let lower = input.to_lowercase();
    let word_count = lower.split_whitespace().count();

    // Short greetings (≤5 words)
    if word_count <= 5 {
        let greetings = ["hi", "hey", "hello", "hola", "holi", "buenas",
                         "how are you", "como estas", "que tal", ...];
        // ...
    }

    // Questions about Astral
    if lower.contains("astral") && (lower.contains("what") || lower.contains("que")) {
        return true;
    }
    false
}
```

### 6.3 Conversation History

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1258)
async fn get_history_context(&self) -> String {
    let hist = self.history.read().await;  // last 10 messages
    if hist.len() <= 1 { return String::new(); }
    // Returns the last 5 previous messages as context
    hist[..hist.len() - 1].iter()
        .rev().take(5).collect::<Vec<_>>()
        .into_iter().rev()
        .map(|s| format!("- {}", s))
        .collect::<Vec<_>>().join("\n")
}
```

The history is used to:
- Contextualize LLM responses
- Extract queries when the current input is ambiguous (e.g., "and also videos" → "macbook pro")

### 6.4 Query Extraction with Context

When `extract_query()` cannot extract a clear topic, Claude is used to infer it from the history:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1270)
async fn extract_query_with_context(&self, input: &str) -> String {
    let basic = Self::extract_query(input);
    if basic != "latest" { return basic; }

    // Use Claude to infer the topic from history
    let prompt = format!(
        "Previous messages:\n{}\n\nCurrent: \"{}\"\n\
         Extract the main topic. Reply with ONLY keywords.",
        history, input
    );
    let (result, _) = self.call_anthropic(key, model, system, &prompt).await;
    // ...
}
```

---

## 7. Model Configuration

### 7.1 Environment Variables — Tauri (Desktop)

```bash
# Anthropic (preferred)
ANTHROPIC_API_KEY=sk-ant-api03-...    # Anthropic key
CLAUDE_MODEL=claude-haiku-4-5         # Claude model (default: claude-haiku-4-5)

# NVIDIA OpenAI-compatible (fallback)
MIND_LLM_ENDPOINT=https://integrate.api.nvidia.com/v1
MIND_LLM_MODEL=meta/llama-3.3-70b-instruct
MIND_LLM_API_KEY=nvapi-...

# Parameters
MIND_LLM_MAX_TOKENS=4096              # Max response tokens
MIND_LLM_TEMPERATURE=0.7              # Creativity (0-1)
```

### 7.2 Environment Variables — Gateway (Web)

```bash
# packages/astral-gateway/.env.example

GATEWAY_PORT=4030
GATEWAY_LLM_ENDPOINT=https://integrate.api.nvidia.com/v1
GATEWAY_LLM_MODEL=moonshotai/kimi-k2-instruct
GATEWAY_LLM_API_KEY=nvapi-...
GATEWAY_LLM_MAX_TOKENS=2000
GATEWAY_LLM_TEMPERATURE=0.7

JWT_SECRET=dev-secret-change-in-production-minimum-32-chars!!
GATEWAY_ALLOWED_ORIGINS=http://localhost:1420,http://localhost:4321
```

### 7.3 Configuration Loading

**Tauri** — loaded in `MindConfig::from_env()`:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~30)
impl MindConfig {
    pub fn from_env() -> Self {
        Self {
            llm_endpoint: std::env::var("MIND_LLM_ENDPOINT")
                .unwrap_or_else(|_| "https://integrate.api.nvidia.com/v1".into()),
            llm_model: std::env::var("MIND_LLM_MODEL")
                .unwrap_or_else(|_| "meta/llama-3.3-70b-instruct".into()),
            llm_api_key: std::env::var("MIND_LLM_API_KEY").ok(),
            // ...
        }
    }
}
```

**Gateway** — loaded in `config.ts`:

```typescript
// packages/astral-gateway/src/config.ts (line ~19)
export const config = {
  llm: {
    endpoint: process.env.GATEWAY_LLM_ENDPOINT ?? "https://integrate.api.nvidia.com/v1",
    model: process.env.GATEWAY_LLM_MODEL ?? "meta/llama-3.3-70b-instruct",
    apiKey: process.env.GATEWAY_LLM_API_KEY ?? "",
    maxTokens,
    temperature,  // default: 0.3 (lower for better tool calling)
  },
  // ...
};
```

---

## 8. Costs

### 8.1 Pricing Table by Model

| Model                 | Input ($/MTok) | Output ($/MTok) | Estimated cost/message |
|-----------------------|----------------|-----------------|------------------------|
| Claude Haiku 4.5      | $0.80          | $4.00           | ~$0.0003-$0.0008       |
| Claude Sonnet 4.6     | $3.00          | $15.00          | ~$0.002-$0.005         |
| Claude Opus           | $15.00         | $75.00          | ~$0.01-$0.03           |
| Mistral Medium 3      | Included NVIDIA | Included NVIDIA | ~$0 (API credits)     |
| Kimi K2 Instruct      | Included NVIDIA | Included NVIDIA | ~$0 (API credits)     |
| Llama 3.1/3.3 70B     | Included NVIDIA | Included NVIDIA | ~$0 (API credits)     |

### 8.2 Cost Calculation

Cost is calculated per call and included in the `agent:response` event:

```
Cost = (input_tokens * input_rate / 1,000,000) + (output_tokens * output_rate / 1,000,000)
```

**Example with Haiku 4.5:**
- Input: 450 tokens * $0.80/MTok = $0.00036
- Output: 120 tokens * $4.00/MTok = $0.00048
- **Total: $0.00084 per message**

### 8.3 Typical Tokens by Query Type

| Query type                 | Input tokens | Output tokens | Cost (Haiku) |
|----------------------------|-------------|---------------|----------------|
| Simple greeting            | ~200        | ~80           | ~$0.0005       |
| Search in 1 service        | ~600        | ~120          | ~$0.001        |
| Multi-service search       | ~1200       | ~150          | ~$0.002        |
| Web search with synthesis  | ~500        | ~120          | ~$0.0008       |
| Query extraction (ctx)     | ~300        | ~30           | ~$0.0004       |

### 8.4 Frontend Visualization

Usage data is emitted via Tauri IPC to the frontend:

```rust
// apps/desktop/src-tauri/src/agent_runtime/mind.rs (line ~1565)
fn emit_response_with_usage(&self, content: &str, usage: Option<serde_json::Value>, app: &tauri::AppHandle) {
    let mut payload = serde_json::json!({"text": content, "modality": "text"});
    if let Some(u) = usage {
        payload["usage"] = u;  // includes prompt_tokens, completion_tokens, cost_usd, model
    }
    let _ = app.emit("agent:response", payload);
}
```

The frontend can display the cost and tokens in the chat UI for full transparency with the user.

---

## Reference Files

| File | Responsibility |
|------|----------------|
| `apps/desktop/src-tauri/src/agent_runtime/mind.rs` | Tauri agentic engine: LLM calls, UADP discovery, web search, history |
| `packages/astral-gateway/src/agent/agent.ts` | Gateway agentic loop: iterative tool calling with LLM |
| `packages/astral-gateway/src/agent/tools.ts` | LLM tool definitions (search + actions) |
| `packages/astral-gateway/src/agent/executor.ts` | UADP tool call executor |
| `packages/astral-gateway/src/agent/web-executor.ts` | Web search executor (DuckDuckGo) |
| `packages/astral-gateway/src/llm/system-prompt.ts` | UADP and Web system prompts |
| `packages/astral-gateway/src/llm/client.ts` | Headers and URL helpers for LLM API |
| `packages/astral-gateway/src/config.ts` | Gateway configuration from env vars |
| `packages/astral-gateway/.env.example` | Example environment variables |
| `apps/desktop/src/store/search-mode.ts` | Reactive UADP/Web mode store |
