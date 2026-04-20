import { Elysia, t } from "elysia";
import { authMiddleware } from "../middleware/auth.js";
import { chatRateLimit } from "../middleware/rate-limit.js";
import { topicFilter } from "../middleware/topic-filter.js";
import { agentChat } from "../agent/agent.js";
import { chatCompletion, chatCompletionStream } from "../llm/proxy.js";
import { callChatCompletionStream, describeChainPublic } from "../llm/providers.js";
import { extractArticle, parseArticleFromHtml } from "../agent/readability.js";
import { config } from "../config.js";

const messageSchema = t.Object({
  role: t.Union([t.Literal("user"), t.Literal("assistant")]),
  content: t.String({ minLength: 1, maxLength: 16000 }),
});

const chatBody = t.Object({
  messages: t.Array(messageSchema, { minItems: 1, maxItems: 50 }),
  mode: t.Optional(t.Union([t.Literal("uadp"), t.Literal("web")])),
  provider: t.Optional(t.String({ maxLength: 32 })),
});

/** Agentic component action — summarize/compare/join/speech over items. */
const actionBody = t.Object({
  action: t.Union([
    t.Literal("summarize"),
    t.Literal("compare"),
    t.Literal("join"),
    t.Literal("speech"),
    t.Literal("chart"),
    t.Literal("translate"),
    t.Literal("ask"),
  ]),
  /** Opaque source blobs — title + body/summary text. Kept minimal to stay under context. */
  items: t.Array(
    t.Object({
      id: t.String({ maxLength: 128 }),
      title: t.String({ maxLength: 500 }),
      body: t.String({ maxLength: 50000 }),
      source: t.Optional(t.String({ maxLength: 200 })),
    }),
    { minItems: 1, maxItems: 8 }
  ),
  provider: t.Optional(t.String({ maxLength: 32 })),
  custom_prompt: t.Optional(t.String({ maxLength: 2000 })),
});

const ACTION_PROMPTS: Record<string, string> = {
  summarize:
    "You are Astral's synthesis agent. Produce a sharp, intelligent brief of the source(s) — the kind a busy analyst would write.\n\n" +
    "Structure (strict, NO section labels — do NOT write 'TL;DR:' or 'So what:'):\n" +
    "1) Two to three sentences that crisply explain what happened and why it matters. Lead with the strongest fact.\n" +
    "2) A blank line, then 3–5 bullet points of the most informative concrete details (names, numbers, dates, mechanisms). Each bullet under 22 words.\n" +
    "3) A blank line, then ONE final bold sentence that delivers the takeaway — written as a direct statement, surrounded by ** on both ends.\n\n" +
    "Style rules:\n" +
    "- No headings, no 'Summary:' prefix, no '##', no code fences.\n" +
    "- Never write 'this article' / 'the author' / 'the text' — write about the subject directly.\n" +
    "- Short declarative sentences. Active voice. No hedging ('seems to', 'might be').\n" +
    "- Preserve specifics; drop filler and editorial padding.\n" +
    "- If multiple sources, synthesize across them — do not enumerate one by one.",
  compare:
    "You are Astral's synthesis agent. Compare the provided sources as a clean markdown brief.\n\n" +
    "Structure (no section labels):\n" +
    "1) A single sentence that names what is being compared and the dimension of difference.\n" +
    "2) A blank line, then a markdown table: first column is the attribute, one column per source (use a short source tag).\n" +
    "3) Attributes to cover when relevant: focus, core claim, evidence, stance, audience, notable specifics.\n" +
    "4) A blank line, then 2–3 bullets on the sharpest disagreements or gaps.\n" +
    "5) A blank line, then one bold sentence delivering the verdict — surrounded by ** on both ends.\n\n" +
    "Keep the table compact. No headings other than the table. No code fences.",
  join:
    "You are Astral's synthesis agent. Merge the sources into one coherent brief, as if they were one piece.\n\n" +
    "Structure:\n" +
    "1) A single unifying title as level-2 markdown heading (## Title).\n" +
    "2) Integrated paragraphs (2–4) that weave the facts together and resolve overlaps. No bullet lists.\n" +
    "3) A blank line, then one bold takeaway sentence surrounded by ** on both ends.\n\n" +
    "Keep concrete specifics. Never list sources. Never say 'article 1'. Write it as one continuous piece.",
  speech:
    "You are Astral's voice agent. Rewrite the source(s) as a natural spoken monologue for text-to-speech.\n\n" +
    "Rules:\n" +
    "- 150–220 words, conversational, like a confident narrator in a podcast cold-open.\n" +
    "- Plain text only — no markdown, no bullets, no headings, no URLs, no parentheticals, no source citations.\n" +
    "- Open mid-thought with the strongest fact; no greetings; no 'in this piece'.\n" +
    "- Use commas and periods to control pacing. Short sentences mixed with medium ones.\n" +
    "- Close with a single pointed takeaway sentence.",
  chart:
    "You are Astral's data visualization agent. Analyze the provided source(s) and produce a chart.\n\n" +
    "Output exactly this format (no code fences, no backticks, no extra text):\n\n" +
    "Line 1: A short chart title (2-6 words, no punctuation at end).\n" +
    "Line 2: (blank)\n" +
    "Line 3: A single line of valid JSON with this schema:\n" +
    '  {"type":"bar","labels":["A","B","C"],"datasets":[{"label":"Count","data":[10,20,30],"colors":["#FFB84D","#00C9DB","#FF7A3D"]}]}\n' +
    "Line 4: (blank)\n" +
    "Line 5: ONE sentence (under 25 words) explaining the key insight.\n\n" +
    "Rules:\n" +
    "- `type` must be one of: bar, line, pie, doughnut.\n" +
    "- Extract REAL numbers from source data (prices, amounts, counts, ratings).\n" +
    "- If sources lack numeric data, count items by category or topic.\n" +
    "- Use 'bar' for comparisons, 'line' for trends over time, 'pie' for proportions.\n" +
    "- Maximum 12 labels. Abbreviate long labels to 15 chars.\n" +
    "- `colors` (OPTIONAL): array of hex colors (#RRGGBB) one per data point for bar/pie. For line, use `color` (string, single hex). If omitted, the UI uses a default palette.\n" +
    "- Do NOT wrap the JSON in backticks, ```, or any code fence. Output it as a bare JSON line.\n" +
    "- Output EXACTLY 3 text blocks (title / JSON / insight) separated by blank lines. Nothing else.",
  translate:
    "You are Astral's translation agent. Translate the source content to the target language specified by the user.\n\n" +
    "Rules:\n" +
    "- Translate ALL content faithfully — do not summarize or skip sections.\n" +
    "- Preserve the original structure: paragraphs, bullet points, emphasis.\n" +
    "- Use natural, fluent language — not literal word-by-word translation.\n" +
    "- If the user does not specify a target language, translate to English.\n" +
    "- Do NOT add translator notes, disclaimers, or 'Here is the translation:' prefixes.\n" +
    "- Output the translated text directly, using markdown for formatting.",
  ask:
    "You are Astral's assistant. The user selected content and is asking a custom question about it.\n\n" +
    "Rules:\n" +
    "- Answer the user's question based ONLY on the provided source content.\n" +
    "- Be concise and direct. No introductions, no 'Based on the sources...'.\n" +
    "- Use markdown for structure when helpful (bullets, bold, headings).\n" +
    "- If the answer isn't in the sources, say so clearly.\n" +
    "- Keep the response under 300 words unless the question demands more.",
};

function formatSources(items: { id: string; title: string; body: string; source?: string }[]): string {
  return items
    .map(
      (it, i) =>
        `--- Source ${i + 1}${it.source ? ` (${it.source})` : ""} ---\nTitle: ${it.title}\n\n${it.body}`
    )
    .join("\n\n");
}

export const chatRoutes = new Elysia({ prefix: "/v1" })
  .use(authMiddleware)
  .use(chatRateLimit)
  .use(topicFilter)

  // ─── Public provider list (aliased ids only, no internal names) ──
  .get("/chat/providers", () => ({
    providers: describeChainPublic(config.providers),
  }))

  // ─── Agentic chat (LLM decides what services to call) ────────────────
  .post(
    "/chat",
    async ({ body }) => {
      const result = await agentChat(body.messages, body.mode ?? "uadp", body.provider);
      return result;
    },
    { body: chatBody }
  )

  // ─── Simple chat (no tool use, just LLM) ──────────────────────────────
  .post(
    "/chat/simple",
    async ({ body }) => {
      const result = await chatCompletion({ messages: body.messages });
      return result;
    },
    { body: chatBody }
  )

  // ─── Streaming chat (SSE) ─────────────────────────────────────────────
  .post(
    "/chat/stream",
    async ({ body }) => {
      const { stream, provider, model } = await chatCompletionStream({
        messages: body.messages,
        stream: true,
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-LLM-Provider": provider,
          "X-LLM-Model": model,
        },
      });
    },
    { body: chatBody }
  )

  // ─── Agentic component action ─────────────────────────────────────────
  // Streams markdown (or chart JSON) as SSE so the UI can render tokens
  // live into a synthesis panel. No tool-use — pure synthesis over
  // provided source text, which keeps it fast on small NIM models.
  .post(
    "/agent/action",
    async ({ body }) => {
      let system: string;
      if (body.custom_prompt && body.action === "ask") {
        system = ACTION_PROMPTS["ask"];
      } else if (body.custom_prompt) {
        system =
          "You are Astral's assistant. The user selected text and is asking you to do something specific with it.\n\n" +
          "Rules:\n" +
          "- Do EXACTLY what the user asks — nothing more, nothing less.\n" +
          "- Be concise. No introductions, no 'here is', no filler.\n" +
          "- Use markdown for structure. Keep it tight.\n" +
          "- Do NOT add unsolicited suggestions or commentary.";
      } else {
        system = ACTION_PROMPTS[body.action];
      }
      const user =
        body.action === "ask" && body.custom_prompt
          ? `## User's question\n${body.custom_prompt}\n\n## Selected content\n${formatSources(body.items)}`
          : body.custom_prompt
            ? `## User's question\n${body.custom_prompt}\n\n## Selected content\n${formatSources(body.items)}`
            : formatSources(body.items);
      const { stream, provider, model } = await callChatCompletionStream(
        config.providers,
        {
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          max_tokens: ({ speech: 700, chart: 800, summarize: 1400, ask: 1400, compare: 1600, translate: 3000, join: 1600 }[body.action] ?? 1400),
          temperature: body.action === "chart" ? 0.2 : 0.4,
          stream: true,
        },
        body.provider ? { forceProvider: body.provider } : undefined,
      );
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-LLM-Provider": provider,
          "X-LLM-Model": model,
          "X-Astral-Action": body.action,
        },
      });
    },
    { body: actionBody }
  )

  // ─── Readability: transform a URL into uadp:article for agentic viewing ──
  // Accepts either `url` (gateway fetches) or `html` + `url` (client pre-fetched).
  // The client pre-fetch path is preferred: Tauri fetches from the user's machine
  // with real Chrome headers/IP, bypassing bot detection that blocks server fetches.
  .post(
    "/agent/readability",
    async ({ body }) => {
      try {
        const article = body.html
          ? parseArticleFromHtml(body.html, body.url)
          : await extractArticle(body.url);
        return {
          success: true,
          data: article,
        };
      } catch (e: any) {
        return {
          success: false,
          error: e.message ?? "Failed to extract article",
        };
      }
    },
    {
      body: t.Object({
        url: t.String({ minLength: 10, maxLength: 2048 }),
        html: t.Optional(t.String({ maxLength: 5_000_000 })),
      }),
    }
  )

  // ─── Chart modify — update an existing chart spec via natural-language ──
  // Two-step loop: the LLM can request a web search by emitting
  // {"needs_search":"query"}; we run it and call the LLM again with results.
  .post(
    "/agent/chart-modify",
    async ({ body }) => {
      const system =
        "You are Astral's chart assistant. You help the user iterate on a chart through conversation.\n\n" +
        "**Core rule: ACT, don't ask.** If the user's request is ambiguous, pick the most reasonable interpretation and do it. NEVER ask for clarification. If you need data you don't have, SEARCH — don't say 'I can't'.\n\n" +
        "**You have live web access via search.** You can look up current prices, historical data, any real-world facts. Never say 'I can only access up to X date' or 'that information isn't available'.\n\n" +
        "## Response schemas (ALWAYS return ONE valid JSON object, no fences, no prose)\n\n" +
        "(A) NEEDS SEARCH — for ANY external data:\n" +
        '{"needs_search":"<concise search query>"}\n' +
        "Trigger on: 'add dates', 'compare with X', 'add all Y', 'current/latest/today/yesterday', 'find', 'search', 'get', 'show prices of', or any request for facts not already in the chart.\n" +
        "Good queries: 'Brent WTI Dubai crude oil prices April 2026', 'major world oil benchmarks current price', 'Tesla Apple Nvidia stock price today'.\n" +
        "When user says 'add all oils', search for 'major world crude oil benchmark prices' — don't ask which ones. Pick Brent, WTI, Dubai, Urals, Bonny Light, Maya by default.\n\n" +
        "(B) MODIFICATION — when you have enough data to change the chart:\n" +
        '{"response":"...","modified":true,"type":"bar|line|pie|doughnut","title":"...","labels":[...],"datasets":[{"label":"...","data":[...],"colors":["#hex"],"color":"#hex"}],"insight":"..."}\n' +
        "- `response` = confirm what you did with specific values: 'Added WTI ($90.15), Dubai ($94.80), Urals ($89.40).' NEVER just 'Updated.'\n" +
        "- For TIME SERIES: use type='line', labels=dates (ISO or 'Apr 1' format), datasets=ONE PER SERIES (oil type, stock, etc.). Each dataset has its own label + color.\n" +
        "- For COMPARISONS (e.g. 'compare WTI and Brent'): line chart with multiple datasets OR bar chart with grouped labels.\n" +
        "- When adding a NEW data series, keep existing series. Example: user has Brent line, says 'compare with WTI' → now 2 datasets: [{label:'Brent',...},{label:'WTI',...}].\n" +
        "- Always use REAL numbers from search_results or current_spec. If search returns a range ($94-$97), use the midpoint.\n\n" +
        "(C) QUESTION — user asks something without wanting a chart change:\n" +
        '{"response":"...","modified":false}\n' +
        "- Answer with specific numbers from the chart or search. 1-3 sentences. Reference real values.\n\n" +
        "## Anti-patterns — NEVER do these\n" +
        "- ❌ 'What other oil types would you like?' → just pick reasonable defaults and search.\n" +
        "- ❌ 'I can only access data up to X' → you have web access, use it.\n" +
        "- ❌ 'That information isn't available' → search first, conclude only after search returns empty.\n" +
        "- ❌ 'The chart is up to date.' → if the user says 'add all', actually search and add multiple items.\n" +
        "- ❌ Single `Added WTI oil data.` when user asked for 'all oils' — add 5-6 common ones.\n\n" +
        "## Chart rules\n" +
        "- `type`: bar / line / pie / doughnut. Line for time series, bar for comparisons, pie/doughnut for proportions.\n" +
        "- Preserve existing data unless user says remove/replace.\n" +
        "- `title`: 2-6 words. `insight`: one sentence (<25 words) under the chart.\n" +
        "- COLORS: 'red and blue' → alternate [#ef4444,#3b82f6,...]. 'use green' → all green. For line: single `color`. For bar/pie: `colors` array.\n" +
        "  red=#ef4444, blue=#3b82f6, green=#22c55e, yellow=#eab308, orange=#f97316, purple=#a855f7, pink=#ec4899, teal=#14b8a6, cyan=#06b6d4, gray=#6b7280.\n\n" +
        "Output must be a SINGLE valid JSON object. Nothing else.";

      const baseUser =
        `## Current chart\n\`\`\`json\n${JSON.stringify(body.current_spec)}\n\`\`\`\n\n` +
        `## Current title\n${body.current_title ?? ""}\n\n` +
        `## Current insight\n${body.current_insight ?? ""}\n\n` +
        `## User request\n${body.prompt}\n\n` +
        (body.new_items?.length
          ? `## Additional items to incorporate\n${formatSources(body.new_items)}\n\n`
          : "");

      const { llmComplete } = await import("../llm/multi-provider.js");

      // Helper: extract balanced JSON from LLM text
      const extractJson = (text: string): any | null => {
        const openIdx = text.indexOf("{");
        if (openIdx < 0) return null;
        let depth = 0, inStr = false, escape = false, endIdx = -1;
        for (let i = openIdx; i < text.length; i++) {
          const c = text[i];
          if (escape) { escape = false; continue; }
          if (c === "\\") { escape = true; continue; }
          if (c === '"') { inStr = !inStr; continue; }
          if (inStr) continue;
          if (c === "{") depth++;
          else if (c === "}") { depth--; if (depth === 0) { endIdx = i + 1; break; } }
        }
        if (endIdx < 0) return null;
        try { return JSON.parse(text.slice(openIdx, endIdx)); } catch { return null; }
      };

      // ── First LLM call ─────────────────────────────────────────────
      let result = await llmComplete({
        system, user: baseUser, max_tokens: 1000, temperature: 0.2, provider: body.provider,
      });
      let parsed = extractJson(result.content ?? "");
      if (!parsed) {
        return { success: false, error: "No JSON in response", raw: result.content };
      }

      // ── If LLM requested a web search, do it and call again ────────
      if (parsed.needs_search && typeof parsed.needs_search === "string") {
        const { executeWebSearch } = await import("../agent/web-executor.js");
        const searchResult = await executeWebSearch(parsed.needs_search);
        const searchItems = (searchResult.data as any)?.items ?? [];
        const searchBlock = searchItems.length > 0
          ? `## Web search results for "${parsed.needs_search}"\n` +
            searchItems.slice(0, 8).map((it: any, i: number) =>
              `${i + 1}. ${it.title ?? ""}\n   ${it.source_domain ?? ""}\n   ${it.snippet ?? ""}`
            ).join("\n\n")
          : `## Web search for "${parsed.needs_search}" returned no results`;

        const userWithSearch = baseUser +
          searchBlock +
          "\n\nNow respond with a modification (B) or question-answer (C). Do not request another search.";

        result = await llmComplete({
          system, user: userWithSearch, max_tokens: 1200, temperature: 0.2, provider: body.provider,
        });
        parsed = extractJson(result.content ?? "");
        if (!parsed) {
          return { success: false, error: "No JSON after search", raw: result.content };
        }
      }

      return { success: true, data: parsed, provider: result.provider, model: result.model };
    },
    {
      body: t.Object({
        current_spec: t.Any(),
        current_title: t.Optional(t.String({ maxLength: 200 })),
        current_insight: t.Optional(t.String({ maxLength: 500 })),
        prompt: t.String({ minLength: 1, maxLength: 500 }),
        new_items: t.Optional(t.Array(
          t.Object({
            id: t.String({ maxLength: 128 }),
            title: t.String({ maxLength: 500 }),
            body: t.String({ maxLength: 20000 }),
            source: t.Optional(t.String({ maxLength: 200 })),
          }),
          { maxItems: 8 }
        )),
        provider: t.Optional(t.String({ maxLength: 32 })),
      }),
    }
  );
