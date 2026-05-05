import { createSignal, For, onMount, Show } from "solid-js";

interface Message {
  role: "user" | "assistant";
  content: string;
  meta?: { provider: string; model: string; tokens: number };
}

interface Provider {
  id: string;
  model: string;
}

const GATEWAY_URL = import.meta.env.PUBLIC_GATEWAY_URL ?? "https://astral-gateway.perseusoft.tech";

const SUGGESTIONS = [
  "Show me my latest transactions",
  "What's happening on my social feeds?",
  "Plan my week from my calendar",
  "Find a recipe with what's in my fridge",
  "Summarize today's news in one paragraph",
];

export default function ChatPlayground() {
  const [messages, setMessages] = createSignal<Message[]>([]);
  const [input, setInput] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [showSuggestions, setShowSuggestions] = createSignal(true);
  const [providers, setProviders] = createSignal<Provider[]>([]);
  const [selectedProvider, setSelectedProvider] = createSignal<string>("");
  let chatEnd: HTMLDivElement | undefined;

  onMount(() => {
    setMessages([
      {
        role: "assistant",
        content:
          "Welcome to the Astral Playground! Ask me anything about Astral, the UADP protocol, or how to get started.",
      },
    ]);

    // Load available providers
    fetch(`${GATEWAY_URL}/v1/chat/providers`)
      .then((r) => r.json())
      .then((data: { providers: Provider[] }) => setProviders(data.providers ?? []))
      .catch(() => setProviders([]));
  });

  function scrollToBottom() {
    setTimeout(() => chatEnd?.scrollIntoView({ behavior: "smooth" }), 50);
  }

  async function send(text: string) {
    if (!text.trim() || loading()) return;

    setInput("");
    setError(null);
    setShowSuggestions(false);
    const userMsg: Message = { role: "user", content: text.trim() };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    scrollToBottom();

    try {
      const history = messages()
        .filter((m) => m.role !== "assistant" || messages().indexOf(m) > 0)
        .concat(userMsg)
        .slice(-20);

      const res = await fetch(`${GATEWAY_URL}/v1/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history,
          ...(selectedProvider() ? { provider: selectedProvider() } : {}),
        }),
      });

      if (res.status === 422) {
        const data = (await res.json()) as any;
        setMessages((prev) => [...prev, { role: "assistant", content: data.message }]);
        return;
      }

      if (res.status === 429) {
        setError("Rate limit reached. Please wait a moment before trying again.");
        return;
      }

      if (!res.ok) {
        setError(`Request failed (${res.status})`);
        return;
      }

      const data = (await res.json()) as any;
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.content,
          meta: {
            provider: data.provider ?? "",
            model: data.model ?? "",
            tokens: data.usage?.total_tokens ?? 0,
          },
        },
      ]);
    } catch (e: any) {
      setError(e.message ?? "Failed to connect to gateway");
    } finally {
      setLoading(false);
      scrollToBottom();
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send(input());
    }
  }

  return (
    <div class="flex flex-col h-[600px] max-w-3xl mx-auto rounded-2xl border border-white/[0.06] bg-[#0d0a1a] overflow-hidden shadow-2xl shadow-black/30">
      {/* Header */}
      <div class="flex items-center gap-3 border-b border-white/[0.06] px-5 py-3 bg-[#0a0a14]">
        <img src="/logo-icon-flat.svg" alt="" class="h-5 w-5" />
        <span class="text-sm font-semibold bg-gradient-to-r from-[#FFB84D] to-[#FF7A3D] bg-clip-text text-transparent">
          Astral Assistant
        </span>

        <Show when={providers().length > 0}>
          <div class="ml-auto flex items-center gap-2">
            <label class="text-xs text-gray-500" for="provider-select">
              Model:
            </label>
            <select
              id="provider-select"
              value={selectedProvider()}
              onChange={(e) => setSelectedProvider(e.currentTarget.value)}
              disabled={loading()}
              class="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-gray-300 outline-none transition hover:border-[#FF7A3D]/40 focus:border-[#FF7A3D]/60 disabled:opacity-50"
            >
              <option value="">Auto (fallback chain)</option>
              <For each={providers()}>
                {(p) => (
                  <option value={p.id}>
                    {p.id} · {p.model.split("/").pop()}
                  </option>
                )}
              </For>
            </select>
            <span class="h-2 w-2 rounded-full bg-[#00C9DB] animate-pulse" />
          </div>
        </Show>
        <Show when={providers().length === 0}>
          <div class="ml-auto flex items-center gap-2">
            <span class="h-2 w-2 rounded-full bg-[#00C9DB] animate-pulse" />
            <span class="text-xs text-gray-500">UADP Playground</span>
          </div>
        </Show>
      </div>

      {/* Messages */}
      <div class="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        <For each={messages()}>
          {(msg) => (
            <div class={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}>
              <div
                class={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  msg.role === "user"
                    ? "bg-gradient-to-r from-[#FF7A3D] to-[#FFB84D] text-[#0a0a14] font-medium rounded-br-md"
                    : "bg-white/[0.04] text-gray-300 border border-white/[0.06] rounded-bl-md"
                }`}
              >
                {msg.content}
              </div>
              <Show when={msg.meta && msg.meta.provider}>
                <div class="mt-1 px-2 text-[10px] text-gray-500 font-mono tracking-tight">
                  {msg.meta!.provider} · {msg.meta!.model.split("/").pop()} ·{" "}
                  {msg.meta!.tokens} tok
                </div>
              </Show>
            </div>
          )}
        </For>

        {/* Suggestions */}
        <Show when={showSuggestions() && !loading()}>
          <div class="pt-2">
            <p class="text-xs text-gray-500 mb-2">Try asking:</p>
            <div class="flex flex-wrap gap-2">
              <For each={SUGGESTIONS}>
                {(q) => (
                  <button
                    class="rounded-full border border-white/[0.06] bg-white/[0.02] px-4 py-2.5 text-xs text-gray-400 transition hover:border-[#FF7A3D]/25 hover:text-[#FFB84D] hover:bg-[#FF7A3D]/5"
                    style="min-height: 44px;"
                    onClick={() => send(q)}
                  >
                    {q}
                  </button>
                )}
              </For>
            </div>
            <p class="mt-3 text-[10px] text-gray-600 leading-relaxed">
              These are example prompts — the live playground currently answers questions about Astral &amp; UADP.
            </p>
          </div>
        </Show>

        <Show when={loading()}>
          <div class="flex justify-start">
            <div class="bg-white/[0.04] border border-white/[0.06] rounded-2xl rounded-bl-md px-4 py-3 text-sm">
              <span class="inline-flex gap-1 text-[#FFB84D]">
                <span class="animate-bounce" style="animation-delay: 0ms">.</span>
                <span class="animate-bounce" style="animation-delay: 150ms">.</span>
                <span class="animate-bounce" style="animation-delay: 300ms">.</span>
              </span>
            </div>
          </div>
        </Show>

        <Show when={error()}>
          <div class="text-center text-sm text-[#FF7A3D] bg-[#FF7A3D]/10 border border-[#FF7A3D]/20 rounded-xl px-4 py-2">
            {error()}
          </div>
        </Show>

        <div ref={chatEnd} />
      </div>

      {/* Input */}
      <div class="border-t border-white/[0.06] px-4 py-3 bg-[#0a0a14]">
        <div class="flex items-center gap-3">
          <input
            type="text"
            value={input()}
            onInput={(e) => setInput(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about Astral or UADP..."
            disabled={loading()}
            class="flex-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-sm text-white placeholder-gray-500 outline-none transition focus:border-[#FF7A3D]/40 focus:ring-1 focus:ring-[#FF7A3D]/20 disabled:opacity-50"
            style="min-height: 44px;"
          />
          <button
            onClick={() => send(input())}
            disabled={loading() || !input().trim()}
            class="rounded-xl bg-gradient-to-r from-[#FF7A3D] to-[#FFB84D] px-5 py-3 text-sm font-semibold text-[#0a0a14] transition hover:opacity-90 disabled:opacity-30 disabled:cursor-not-allowed"
            style="min-height: 44px; min-width: 44px;"
          >
            Send
          </button>
        </div>
        <p class="mt-2 text-center text-xs text-gray-500">
          This assistant only answers questions about Astral and the UADP protocol.
        </p>
      </div>
    </div>
  );
}
