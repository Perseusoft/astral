/**
 * GuidedDemo — an interactive walkthrough of Astral's agentic browser value prop.
 *
 * 5 scenes, auto-advancing, with typewriter effects, checklist reveals,
 * staggered card entrances, a mini spend chart, and a final synthesis message.
 *
 * Respects `prefers-reduced-motion`: all animations collapse to instant reveals.
 */

import {
  createSignal,
  createEffect,
  For,
  Show,
  onMount,
  onCleanup,
  type Component,
} from "solid-js";

// ─── Types ──────────────────────────────────────────────────────────────────

interface ServiceItem {
  id: string;
  name: string;
  color: string;
  icon: string;
}

interface TransactionItem {
  label: string;
  amount: string;
  date: string;
  category: string;
  color: string;
}

interface ChartBar {
  label: string;
  value: number;
  color: string;
}

interface DemoPanel {
  id: string;
  service: string;
  type: "transaction" | "chart" | "summary";
  title: string;
  items?: TransactionItem[];
  bars?: ChartBar[];
  text?: string;
  accent: string;
}

interface AgentAction {
  type: "identify" | "fetch" | "parse" | "synthesize";
  label: string;
  detail?: string;
  services?: ServiceItem[];
  durationMs: number;
}

interface DemoScene {
  id: string;
  userPrompt?: string;
  agentAction?: AgentAction;
  panels?: DemoPanel[];
  summary?: string;
  autoAdvanceMs: number;
}

// ─── Data ────────────────────────────────────────────────────────────────────

const SERVICES: Record<string, ServiceItem> = {
  orbit: { id: "orbit", name: "orbit", color: "#FFB84D", icon: "bank" },
  market: { id: "market", name: "market", color: "#00C9DB", icon: "shop" },
};

const TRANSACTIONS: TransactionItem[] = [
  { label: "Blue Bottle Coffee", amount: "-$6.50", date: "May 5", category: "Coffee", color: "#FFB84D" },
  { label: "Stumptown Roasters", amount: "-$8.25", date: "May 4", category: "Coffee", color: "#FFB84D" },
  { label: "Freelancer — Design", amount: "+$1,200.00", date: "May 3", category: "Income", color: "#34D399" },
  { label: "Verve Coffee", amount: "-$5.75", date: "May 2", category: "Coffee", color: "#FFB84D" },
  { label: "Whole Foods Market", amount: "-$84.30", date: "May 1", category: "Groceries", color: "#C084FC" },
  { label: "Intelligentsia Coffee", amount: "-$12.50", date: "Apr 30", category: "Coffee", color: "#FFB84D" },
  { label: "Four Barrel Coffee", amount: "-$7.00", date: "Apr 29", category: "Coffee", color: "#FFB84D" },
  { label: "Ritual Coffee Roasters", amount: "-$7.00", date: "Apr 28", category: "Coffee", color: "#FFB84D" },
];

const SPEND_BARS: ChartBar[] = [
  { label: "Coffee", value: 47, color: "#FFB84D" },
  { label: "Groceries", value: 84, color: "#C084FC" },
  { label: "Transport", value: 32, color: "#00C9DB" },
  { label: "Dining", value: 118, color: "#FF7A3D" },
  { label: "Utilities", value: 60, color: "#34D399" },
];

const SCENES: DemoScene[] = [
  {
    id: "user-ask",
    userPrompt: "Show me my latest transactions and how much I spent on coffee",
    autoAdvanceMs: 3800,
  },
  {
    id: "agent-identify",
    agentAction: {
      type: "identify",
      label: "Identifying services",
      detail: "Matched 2 UADP services for this request",
      services: [SERVICES.orbit, SERVICES.market],
      durationMs: 1400,
    },
    autoAdvanceMs: 3200,
  },
  {
    id: "agent-fetch",
    agentAction: {
      type: "fetch",
      label: "Fetching structured data",
      detail: "orbit → /v1/transactions · market → /v1/categories",
      durationMs: 1200,
    },
    panels: [
      {
        id: "txn",
        service: "orbit",
        type: "transaction",
        title: "Recent Transactions",
        items: TRANSACTIONS,
        accent: "#FFB84D",
      },
    ],
    autoAdvanceMs: 4000,
  },
  {
    id: "agent-parse",
    agentAction: {
      type: "parse",
      label: "Parsing & categorising",
      detail: "8 transactions matched · coffee category detected",
      durationMs: 900,
    },
    panels: [
      {
        id: "txn2",
        service: "orbit",
        type: "transaction",
        title: "Recent Transactions",
        items: TRANSACTIONS,
        accent: "#FFB84D",
      },
      {
        id: "chart",
        service: "market",
        type: "chart",
        title: "Spending by Category — May",
        bars: SPEND_BARS,
        accent: "#00C9DB",
      },
    ],
    autoAdvanceMs: 5000,
  },
  {
    id: "agent-synthesize",
    agentAction: {
      type: "synthesize",
      label: "Synthesising answer",
      detail: "Aggregating coffee transactions from orbit",
      durationMs: 800,
    },
    summary:
      "You spent $47.00 on coffee this month across 5 visits. That's 12 % of your total dining & beverage spend. Your biggest purchase was Intelligentsia Coffee on Apr 30 ($12.50). You're on track compared to last month ($51.25).",
    autoAdvanceMs: 0, // final scene — no auto-advance
  },
];

// ─── Sub-components ───────────────────────────────────────────────────────────

const ServiceBadge: Component<{ service: ServiceItem; visible: boolean; delay: number }> = (props) => {
  return (
    <div
      class="flex items-center gap-2.5 rounded-lg px-3 py-2 border transition-all duration-500"
      style={{
        background: props.visible ? `${props.service.color}14` : "rgba(255,255,255,0.02)",
        "border-color": props.visible ? `${props.service.color}35` : "rgba(255,255,255,0.06)",
        opacity: props.visible ? "1" : "0.2",
        transform: props.visible ? "translateX(0)" : "translateX(-8px)",
        "transition-delay": props.visible ? `${props.delay}ms` : "0ms",
      }}
    >
      <span
        class="inline-block h-2 w-2 rounded-full"
        style={{ background: props.visible ? props.service.color : "rgba(255,255,255,0.2)" }}
      />
      <span class="font-mono text-xs font-medium" style={{ color: props.service.color }}>
        uadp:{props.service.name}
      </span>
      <Show when={props.visible}>
        <svg
          class="ml-auto h-3.5 w-3.5"
          style={{ color: props.service.color }}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path
            fill-rule="evenodd"
            d="M16.707 5.293a1 1 0 00-1.414 0L8 12.586 4.707 9.293a1 1 0 00-1.414 1.414l4 4a1 1 0 001.414 0l8-8a1 1 0 000-1.414z"
            clip-rule="evenodd"
          />
        </svg>
      </Show>
    </div>
  );
};

const AgentBadge: Component<{ action: AgentAction; active: boolean }> = (props) => {
  return (
    <div
      class="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium border"
      style={{
        background: "rgba(0,201,219,0.08)",
        "border-color": "rgba(0,201,219,0.22)",
        color: "#00C9DB",
      }}
    >
      <span
        class="inline-block h-2 w-2 rounded-full"
        style={{
          background: "#00C9DB",
          animation: props.active ? "pulse 1.4s ease-in-out infinite" : "none",
        }}
      />
      <span>{props.action.label}</span>
    </div>
  );
};

const TransactionCard: Component<{ panel: DemoPanel; visible: boolean; delay: number }> = (
  props
) => {
  return (
    <div
      class="rounded-xl border p-4 transition-all"
      style={{
        background: "rgba(255,255,255,0.04)",
        "border-color": "rgba(255,255,255,0.08)",
        "backdrop-filter": "blur(8px)",
        opacity: props.visible ? "1" : "0",
        transform: props.visible ? "translateX(0) scale(1)" : "translateX(-20px) scale(0.96)",
        "transition-property": "opacity, transform",
        "transition-duration": "400ms",
        "transition-timing-function": "cubic-bezier(0.34, 1.56, 0.64, 1)",
        "transition-delay": props.visible ? `${props.delay}ms` : "0ms",
      }}
    >
      <div class="flex items-center justify-between mb-3">
        <span class="text-xs font-semibold text-white">{props.panel.title}</span>
        <span
          class="text-[10px] font-mono rounded-full px-2 py-0.5"
          style={{ background: `${props.panel.accent}18`, color: props.panel.accent }}
        >
          {props.panel.service}
        </span>
      </div>
      <div class="space-y-1.5 max-h-52 overflow-y-auto scrollbar-hide">
        <For each={props.panel.items ?? []}>
          {(item) => (
            <div class="flex items-center justify-between py-1.5 border-b border-white/[0.04] last:border-0">
              <div class="flex items-center gap-2 min-w-0">
                <span
                  class="inline-block h-1.5 w-1.5 rounded-full flex-shrink-0"
                  style={{ background: item.color }}
                />
                <span class="text-xs text-gray-300 truncate">{item.label}</span>
              </div>
              <div class="flex items-center gap-2 ml-2 flex-shrink-0">
                <span class="text-[10px] text-gray-500">{item.date}</span>
                <span
                  class="text-xs font-mono font-medium"
                  style={{ color: item.amount.startsWith("+") ? "#34D399" : "#e2e8f0" }}
                >
                  {item.amount}
                </span>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
};

const ChartCard: Component<{ panel: DemoPanel; visible: boolean; delay: number }> = (props) => {
  const max = Math.max(...(props.panel.bars ?? []).map((b) => b.value));

  return (
    <div
      class="rounded-xl border p-4 transition-all"
      style={{
        background: "rgba(255,255,255,0.04)",
        "border-color": "rgba(255,255,255,0.08)",
        "backdrop-filter": "blur(8px)",
        opacity: props.visible ? "1" : "0",
        transform: props.visible ? "translateX(0) scale(1)" : "translateX(-20px) scale(0.96)",
        "transition-property": "opacity, transform",
        "transition-duration": "400ms",
        "transition-timing-function": "cubic-bezier(0.34, 1.56, 0.64, 1)",
        "transition-delay": props.visible ? `${props.delay}ms` : "0ms",
      }}
    >
      <div class="flex items-center justify-between mb-4">
        <span class="text-xs font-semibold text-white">{props.panel.title}</span>
        <span
          class="text-[10px] font-mono rounded-full px-2 py-0.5"
          style={{ background: `${props.panel.accent}18`, color: props.panel.accent }}
        >
          {props.panel.service}
        </span>
      </div>
      <div class="space-y-2.5">
        <For each={props.panel.bars ?? []}>
          {(bar) => (
            <div class="flex items-center gap-2">
              <span class="text-[10px] text-gray-400 w-16 text-right flex-shrink-0">
                {bar.label}
              </span>
              <div class="flex-1 h-4 rounded-full bg-white/[0.05] overflow-hidden">
                <div
                  class="h-full rounded-full transition-all duration-700"
                  style={{
                    width: props.visible ? `${(bar.value / max) * 100}%` : "0%",
                    background: `linear-gradient(90deg, ${bar.color}99, ${bar.color})`,
                    "transition-delay": props.visible ? `${props.delay + 200}ms` : "0ms",
                  }}
                />
              </div>
              <span class="text-[10px] font-mono text-gray-300 w-10 flex-shrink-0">
                ${bar.value}
              </span>
            </div>
          )}
        </For>
      </div>
    </div>
  );
};

// ─── Typewriter ───────────────────────────────────────────────────────────────

function useTypewriter(text: string, charDelayMs: number, reducedMotion: boolean) {
  const [displayed, setDisplayed] = createSignal("");
  const [done, setDone] = createSignal(false);

  createEffect(() => {
    if (reducedMotion) {
      setDisplayed(text);
      setDone(true);
      return;
    }
    setDisplayed("");
    setDone(false);
    let i = 0;
    const tick = () => {
      i++;
      setDisplayed(text.slice(0, i));
      if (i < text.length) {
        setTimeout(tick, charDelayMs);
      } else {
        setDone(true);
      }
    };
    const t = setTimeout(tick, charDelayMs);
    onCleanup(() => clearTimeout(t));
  });

  return { displayed, done };
}

// ─── Main component ──────────────────────────────────────────────────────────

const GuidedDemo: Component = () => {
  const [sceneIndex, setSceneIndex] = createSignal(0);
  const [playing, setPlaying] = createSignal(true);
  const [panelsVisible, setPanelsVisible] = createSignal(false);
  const [servicesVisible, setServicesVisible] = createSignal<boolean[]>([]);
  const [agentDone, setAgentDone] = createSignal(false);
  const [reducedMotion, setReducedMotion] = createSignal(false);

  onMount(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    mq.addEventListener("change", (e) => setReducedMotion(e.matches));
  });

  const scene = () => SCENES[sceneIndex()];

  // Reset per-scene state when scene changes
  createEffect(() => {
    const s = scene();
    setPanelsVisible(false);
    setAgentDone(false);
    setServicesVisible([]);

    if (!s) return;

    if (s.agentAction?.services) {
      const svcs = s.agentAction.services;
      if (reducedMotion()) {
        setServicesVisible(svcs.map(() => true));
      } else {
        svcs.forEach((_, idx) => {
          setTimeout(
            () => setServicesVisible((prev) => { const next = [...prev]; next[idx] = true; return next; }),
            300 + idx * 320
          );
        });
      }
    }

    // Agent action completes after durationMs, then panels appear
    const dur = s.agentAction?.durationMs ?? 0;
    const agentTimer = setTimeout(() => {
      setAgentDone(true);
      if (s.panels?.length) {
        setTimeout(() => setPanelsVisible(true), reducedMotion() ? 0 : 120);
      }
    }, reducedMotion() ? 0 : dur);

    onCleanup(() => clearTimeout(agentTimer));
  });

  // Auto-advance
  createEffect(() => {
    const s = scene();
    if (!playing() || !s || s.autoAdvanceMs === 0) return;

    const t = setTimeout(() => {
      setSceneIndex((i) => Math.min(i + 1, SCENES.length - 1));
    }, s.autoAdvanceMs);

    onCleanup(() => clearTimeout(t));
  });

  function goTo(idx: number) {
    setSceneIndex(idx);
  }

  function togglePlay() {
    setPlaying((p) => !p);
  }

  function replay() {
    setSceneIndex(0);
    setPlaying(true);
  }

  const currentScene = scene();
  const userScene = () => SCENES[0];
  const { displayed: typedPrompt, done: typedDone } = useTypewriter(
    userScene()?.userPrompt ?? "",
    30,
    reducedMotion()
  );

  return (
    <div
      class="rounded-2xl border overflow-hidden"
      style={{
        background: "#0d0a1a",
        "border-color": "rgba(255,255,255,0.06)",
        "box-shadow": "0 32px 80px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,122,61,0.04)",
      }}
    >
      {/* ── Header ── */}
      <div
        class="flex items-center gap-3 px-5 py-3 border-b"
        style={{
          background: "#0a0a14",
          "border-color": "rgba(255,255,255,0.06)",
        }}
      >
        <img src="/logo-icon-flat.svg" alt="" class="h-5 w-5" aria-hidden="true" />
        <span
          class="text-sm font-semibold bg-clip-text text-transparent"
          style={{ "background-image": "linear-gradient(90deg, #FFB84D, #FF7A3D)" }}
        >
          Astral Agent
        </span>
        <span
          class="text-[10px] font-mono rounded-full px-2 py-0.5 ml-1"
          style={{ background: "rgba(0,201,219,0.1)", color: "#00C9DB" }}
        >
          demo
        </span>
        <div class="ml-auto flex items-center gap-1">
          <span class="h-1.5 w-1.5 rounded-full bg-[#34D399] animate-pulse" />
          <span class="text-[10px] text-gray-500 font-mono">UADP live</span>
        </div>
      </div>

      {/* ── Scene progress dots ── */}
      <div class="flex items-center justify-center gap-2 px-5 py-3">
        <For each={SCENES}>
          {(s, i) => (
            <button
              aria-label={`Go to scene ${i() + 1}`}
              onClick={() => goTo(i())}
              class="rounded-full transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A3D]"
              style={{
                width: sceneIndex() === i() ? "24px" : "8px",
                height: "8px",
                background:
                  sceneIndex() === i()
                    ? "linear-gradient(90deg, #FF7A3D, #FFB84D)"
                    : i() < sceneIndex()
                    ? "rgba(255,184,77,0.4)"
                    : "rgba(255,255,255,0.12)",
              }}
            />
          )}
        </For>
      </div>

      {/* ── Scene body ── */}
      <div class="px-5 pb-5 min-h-[360px] flex flex-col gap-4">

        {/* Scene 0 — user prompt with typewriter */}
        <Show when={sceneIndex() === 0}>
          <div class="flex flex-col gap-3 pt-2">
            <p class="text-[11px] text-gray-500 font-mono uppercase tracking-wider">User request</p>
            <div
              class="rounded-xl px-4 py-3 text-sm font-medium self-end max-w-[90%]"
              style={{
                background: "linear-gradient(135deg, #FF7A3D, #FFB84D)",
                color: "#0a0a14",
              }}
            >
              <span>{typedPrompt()}</span>
              <Show when={!typedDone()}>
                <span class="terminal-cursor" aria-hidden="true" />
              </Show>
            </div>
            <Show when={typedDone()}>
              <div
                class="rounded-xl px-4 py-3 text-xs text-gray-400 border self-start max-w-[80%] animate-[fadeIn_0.4s_ease]"
                style={{
                  background: "rgba(255,255,255,0.03)",
                  "border-color": "rgba(255,255,255,0.06)",
                }}
              >
                Processing your request...
              </div>
            </Show>
          </div>
        </Show>

        {/* Scenes 1–4 — agent action + optional content */}
        <Show when={sceneIndex() > 0}>
          <div class="flex flex-col gap-4 pt-2">

            {/* Echo the user prompt in a smaller bubble */}
            <div
              class="rounded-xl px-3.5 py-2 text-xs self-end max-w-[85%] opacity-60"
              style={{
                background: "linear-gradient(135deg, #FF7A3D, #FFB84D)",
                color: "#0a0a14",
                "font-weight": "500",
              }}
            >
              Show me my latest transactions and how much I spent on coffee
            </div>

            {/* Agent action indicator */}
            <Show when={scene().agentAction}>
              {(action) => (
                <div class="flex flex-col gap-3">
                  <AgentBadge action={action()} active={!agentDone()} />
                  <Show when={action().detail && agentDone()}>
                    <p
                      class="text-[11px] font-mono pl-1"
                      style={{ color: "rgba(0,201,219,0.65)" }}
                    >
                      {action().detail}
                    </p>
                  </Show>

                  {/* Service checklist — scene 1 (identify) */}
                  <Show when={action().services}>
                    <div class="flex flex-col gap-2 pl-1">
                      <For each={action().services}>
                        {(svc, i) => (
                          <ServiceBadge
                            service={svc}
                            visible={servicesVisible()[i()] ?? false}
                            delay={0}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              )}
            </Show>

            {/* Panels — transaction cards + chart */}
            <Show when={scene().panels?.length}>
              <div class="grid gap-3" style={{ "grid-template-columns": "repeat(auto-fit, minmax(260px, 1fr))" }}>
                <For each={scene().panels}>
                  {(panel, i) => (
                    <>
                      <Show when={panel.type === "transaction"}>
                        <TransactionCard panel={panel} visible={panelsVisible()} delay={i() * 80} />
                      </Show>
                      <Show when={panel.type === "chart"}>
                        <ChartCard panel={panel} visible={panelsVisible()} delay={i() * 80} />
                      </Show>
                    </>
                  )}
                </For>
              </div>
            </Show>

            {/* Final synthesis — scene 4 */}
            <Show when={scene().summary && agentDone()}>
              <div
                class="rounded-xl border px-4 py-3.5 text-sm leading-relaxed text-gray-200 self-start max-w-full"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  "border-color": "rgba(255,184,77,0.18)",
                  animation: "fadeIn 0.5s ease",
                }}
              >
                <div class="flex items-center gap-2 mb-2">
                  <span
                    class="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px]"
                    style={{ background: "rgba(255,184,77,0.15)", color: "#FFB84D" }}
                  >
                    A
                  </span>
                  <span class="text-[11px] font-semibold" style={{ color: "#FFB84D" }}>
                    Astral Agent
                  </span>
                </div>
                {scene().summary}
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* ── Controls ── */}
      <div
        class="flex items-center justify-between px-5 py-3 border-t"
        style={{
          background: "#0a0a14",
          "border-color": "rgba(255,255,255,0.05)",
        }}
      >
        <div class="flex items-center gap-2">
          {/* Play/Pause */}
          <button
            onClick={togglePlay}
            aria-label={playing() ? "Pause demo" : "Play demo"}
            class="rounded-lg px-3 py-1.5 text-xs font-medium border transition-all hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A3D]"
            style={{
              background: "rgba(255,255,255,0.04)",
              "border-color": "rgba(255,255,255,0.08)",
              color: "rgba(255,255,255,0.7)",
            }}
          >
            {playing() ? "⏸ Pause" : "▶ Play"}
          </button>

          {/* Replay */}
          <button
            onClick={replay}
            aria-label="Replay demo from start"
            class="rounded-lg px-3 py-1.5 text-xs font-medium border transition-all hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A3D]"
            style={{
              background: "rgba(255,255,255,0.04)",
              "border-color": "rgba(255,255,255,0.08)",
              color: "rgba(255,255,255,0.7)",
            }}
          >
            ↺ Replay
          </button>

          {/* Skip to end */}
          <Show when={sceneIndex() < SCENES.length - 1}>
            <button
              onClick={() => goTo(SCENES.length - 1)}
              aria-label="Skip to final scene"
              class="rounded-lg px-3 py-1.5 text-xs font-medium border transition-all hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A3D]"
              style={{
                background: "rgba(255,255,255,0.04)",
                "border-color": "rgba(255,255,255,0.08)",
                color: "rgba(255,255,255,0.7)",
              }}
            >
              ⏭ Skip
            </button>
          </Show>
        </div>

        <div class="text-[10px] font-mono" style={{ color: "rgba(255,255,255,0.25)" }}>
          {sceneIndex() + 1} / {SCENES.length}
        </div>
      </div>
    </div>
  );
};

export default GuidedDemo;
