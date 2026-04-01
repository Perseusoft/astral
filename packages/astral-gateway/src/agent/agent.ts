/**
 * Agentic chat — the LLM decides what services to call via tool use,
 * we execute those calls, and return data + response.
 */

import { config } from "../config.js";
import { getSystemPrompt } from "../llm/system-prompt.js";
import { llmHeaders, llmUrl } from "../llm/client.js";
import { buildTools } from "./tools.js";
import { executeToolCall, type ServiceResult } from "./executor.js";
import { executeWebSearch } from "./web-executor.js";

export interface AgentMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AgentResponse {
  /** The assistant's text response. */
  content: string;
  /** Model used. */
  model: string;
  /** Data fetched from UADP services (decided by the LLM). */
  data: ServiceResult[];
  /** Token usage. */
  usage: { prompt_tokens: number; completion_tokens: number };
  /** Total wall-clock time for the agent loop in milliseconds. */
  response_time_ms: number;
}

/**
 * Run the agentic loop:
 * 1. Send messages + tools to LLM
 * 2. If LLM returns tool calls, execute them in parallel against UADP
 * 3. Send full tool results back to LLM for final response
 * 4. Return chat + data
 */
export async function agentChat(
  messages: AgentMessage[],
  mode: "uadp" | "web" = "uadp"
): Promise<AgentResponse> {
  const startTime = Date.now();
  const tools = buildTools(mode);
  const allData: ServiceResult[] = [];

  // Build conversation with system prompt
  const conversation: any[] = [
    { role: "system", content: getSystemPrompt(mode) },
    ...messages.filter((m) => m.role !== "system" as any),
  ];

  let totalUsage = { prompt_tokens: 0, completion_tokens: 0 };

  // Agentic loop — keeps calling LLM until no more tool calls
  const MAX_ITERATIONS = 8;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const response = await callLLM(conversation, tools);
    const choice = response.choices?.[0];
    totalUsage.prompt_tokens += response.usage?.prompt_tokens ?? 0;
    totalUsage.completion_tokens += response.usage?.completion_tokens ?? 0;

    // No tool calls — we have the final response
    if (!choice?.message?.tool_calls || choice.message.tool_calls.length === 0) {
      return {
        content: choice?.message?.content ?? "Here are your results.",
        model: response.model ?? config.llm.model,
        data: allData,
        usage: totalUsage,
        response_time_ms: Date.now() - startTime,
      };
    }

    // Execute all tool calls for this iteration in parallel
    const toolCalls = choice.message.tool_calls;
    console.log(`[agent] iteration ${i + 1}: ${toolCalls.length} tool call(s):`,
      toolCalls.map((tc: any) => tc.function.name));

    // Add assistant message with tool calls to conversation first
    conversation.push(choice.message);

    // Run all tool calls concurrently
    const toolResults = await Promise.all(
      toolCalls.map(async (tc: any) => {
        const args = typeof tc.function.arguments === "string"
          ? JSON.parse(tc.function.arguments)
          : tc.function.arguments;

        console.log(`[agent] → ${tc.function.name}(${JSON.stringify(args)})`);
        const result =
          tc.function.name === "web_search"
            ? await executeWebSearch(args.query as string)
            : await executeToolCall(tc.function.name, args);
        console.log(`[agent] ← ${tc.function.name}: ${result.success ? `${result.data?.items?.length ?? "?"} items` : result.error}`);

        return { tc, result };
      })
    );

    // Build tool result messages from parallel results
    for (const { tc, result } of toolResults) {
      allData.push(result);

      // Pass full data to LLM (truncated to prevent token overflow)
      const resultContent = JSON.stringify(result.data?.items?.slice(0, 10) ?? result.data ?? result, null, 2);
      const truncated = resultContent.length > 4000
        ? resultContent.slice(0, 4000) + "\n... (truncated)"
        : resultContent;

      conversation.push({
        role: "tool",
        tool_call_id: tc.id,
        content: truncated,
      });
    }
    // Loop back — LLM may want to call more tools or give final response
  }

  // Max iterations reached — get final response without tools
  const finalResponse = await callLLM(conversation, []);
  const finalChoice = finalResponse.choices?.[0];
  totalUsage.prompt_tokens += finalResponse.usage?.prompt_tokens ?? 0;
  totalUsage.completion_tokens += finalResponse.usage?.completion_tokens ?? 0;

  return {
    content: finalChoice?.message?.content ?? "Here are your results.",
    model: finalResponse.model ?? config.llm.model,
    data: allData,
    usage: totalUsage,
    response_time_ms: Date.now() - startTime,
  };
}

/** Call the LLM API (OpenAI-compatible) with timeout and retry logic. */
async function callLLM(messages: any[], tools: any[]): Promise<any> {
  const body: any = {
    model: config.llm.model,
    messages,
    max_tokens: config.llm.maxTokens,
    temperature: config.llm.temperature,
  };

  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
    body.parallel_tool_calls = true;
  }

  const maxRetries = 3;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000); // 30s timeout

    try {
      const res = await fetch(llmUrl("/chat/completions"), {
        method: "POST",
        headers: llmHeaders(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      // Retry on 5xx errors (except on last attempt)
      if (res.status >= 500 && attempt < maxRetries - 1) {
        console.warn(`[agent] LLM returned ${res.status}, retrying (attempt ${attempt + 1}/${maxRetries})...`);
        await new Promise<void>((r) => setTimeout(r, 1000 * (attempt + 1))); // exponential backoff
        continue;
      }

      if (!res.ok) {
        const text = await res.text();
        if (res.status === 429) {
          throw Object.assign(new Error("Rate limit reached. Please wait a moment and try again."), { status: 429 });
        }
        throw new Error(`LLM error (${res.status}): ${text}`);
      }

      return res.json();
    } catch (err: any) {
      if (err.name === "AbortError" && attempt < maxRetries - 1) {
        console.warn(`[agent] LLM request timed out, retrying (attempt ${attempt + 1}/${maxRetries})...`);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }
}
