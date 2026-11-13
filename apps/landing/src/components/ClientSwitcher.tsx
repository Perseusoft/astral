import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";

/**
 * `astral-mcp setup --client <x>` per client, with where it writes.
 * Source: the client table in docs/Astral_Integrations.md
 * (crates/astral-mcp/src/setup/clients.rs, verified 2026-11-09).
 * Names are plain text: no third-party logos.
 */
export interface McpClient {
  id: string;
  name: string;
  /** Two-letter mark drawn in place of a logo. */
  mark: string;
  command: string;
  /** Where the entry ends up, in one or two short sentences. */
  where: string;
  /** `setup` prints instructions instead of writing a file. */
  printOnly?: boolean;
}

export const CLIENTS: readonly McpClient[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    mark: "CC",
    command: "astral-mcp setup --client claude-code --project .",
    where:
      "Writes .mcp.json in the project. Without --project it prints the official claude mcp add --scope user command instead of editing Claude Code's own state file.",
  },
  {
    id: "codex",
    name: "Codex",
    mark: "Cx",
    command: "astral-mcp setup --client codex",
    where: "Adds [mcp_servers.astral] to ~/.codex/config.toml, keeping comments and formatting. --project writes .codex/config.toml.",
  },
  {
    id: "vscode",
    name: "VS Code · Copilot",
    mark: "VS",
    command: "astral-mcp setup --client vscode --project .",
    where: "Writes .vscode/mcp.json for VS Code and GitHub Copilot agent mode. Without --project, ~/.copilot/mcp-config.json.",
  },
  {
    id: "cursor",
    name: "Cursor",
    mark: "Cu",
    command: "astral-mcp setup --client cursor",
    where: "Writes ~/.cursor/mcp.json. --project writes .cursor/mcp.json.",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    mark: "Ws",
    command: "astral-mcp setup --client windsurf",
    where: "Writes ~/.codeium/windsurf/mcp_config.json. Windsurf has no per-project config.",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    mark: "Ag",
    command: "astral-mcp setup --client antigravity",
    where: "Writes ~/.gemini/config/mcp_config.json. --project writes .agents/mcp_config.json.",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    mark: "Gm",
    command: "astral-mcp setup --client gemini-cli",
    where: "Merges an mcpServers entry into ~/.gemini/settings.json. --project writes .gemini/settings.json.",
  },
  {
    id: "jetbrains",
    name: "JetBrains",
    mark: "JB",
    command: "astral-mcp setup --client jetbrains --print",
    where:
      "Prints the JSON to paste into Settings | Tools | AI Assistant | Model Context Protocol (MCP). A JetBrains plugin is coming.",
    printOnly: true,
  },
  {
    id: "orca",
    name: "Orca",
    mark: "Or",
    command: "astral-mcp setup --client orca --print",
    where:
      "Prints the steps for Settings → Integrations → MCP, or set up the agent you run inside Orca (for example --client claude-code --project <worktree>).",
    printOnly: true,
  },
];

/** Strings of the switcher. The home page uses the English defaults; the translated docs pass their own. */
export interface SwitcherLabels {
  ariaLabel: string;
  copy: string;
  copied: string;
  /** `{command}` is replaced with the command. */
  copyCommand: string;
  commandCopied: string;
  printsOnly: string;
  /** Replaces `where` per client id. */
  where?: Record<string, string>;
}

const DEFAULT_LABELS: SwitcherLabels = {
  ariaLabel: "MCP client",
  copy: "Copy",
  copied: "Copied",
  copyCommand: "Copy command: {command}",
  commandCopied: "Command copied",
  printsOnly: "prints only",
};

function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return Promise.reject(new Error("clipboard unavailable"));
}

export default function ClientSwitcher(props: { labels?: SwitcherLabels }) {
  const labels = () => props.labels ?? DEFAULT_LABELS;
  const [selected, setSelected] = createSignal(0);
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tabs: HTMLButtonElement[] = [];

  const client = createMemo(() => CLIENTS[selected()]);

  const select = (i: number, focus = false) => {
    const n = CLIENTS.length;
    const next = ((i % n) + n) % n;
    setSelected(next);
    setCopied(false);
    if (focus) tabs[next]?.focus();
  };

  // WAI-ARIA tabs: arrows move and select, Home/End jump.
  const onKeyDown = (e: KeyboardEvent) => {
    const i = selected();
    if (e.key === "ArrowRight" || e.key === "ArrowDown") select(i + 1, true);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") select(i - 1, true);
    else if (e.key === "Home") select(0, true);
    else if (e.key === "End") select(CLIENTS.length - 1, true);
    else return;
    e.preventDefault();
  };

  const copy = () => {
    copyText(client().command)
      .then(() => {
        setCopied(true);
        clearTimeout(timer);
        timer = setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        // The command is on screen and selectable.
      });
  };

  onCleanup(() => clearTimeout(timer));

  return (
    <div class="rounded-2xl border border-white/[0.08] bg-[#0d0a1a]/80">
      <div
        role="tablist"
        aria-label={labels().ariaLabel}
        class="flex flex-wrap gap-1.5 border-b border-white/[0.06] p-3"
        onKeyDown={onKeyDown}
      >
        <For each={CLIENTS}>
          {(c, i) => (
            <button
              ref={(el) => (tabs[i()] = el)}
              type="button"
              role="tab"
              id={`mcp-client-tab-${c.id}`}
              aria-selected={selected() === i()}
              aria-controls="mcp-client-panel"
              tabIndex={selected() === i() ? 0 : -1}
              onClick={() => select(i())}
              class="inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#00C9DB]"
              classList={{
                "border-[#00C9DB]/40 bg-[#00C9DB]/10 text-white": selected() === i(),
                "border-white/[0.06] text-gray-400 hover:text-gray-200 hover:border-white/[0.12]": selected() !== i(),
              }}
            >
              <span
                class="inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[9px] font-bold"
                classList={{
                  "bg-[#00C9DB]/20 text-[#00C9DB]": selected() === i(),
                  "bg-white/[0.05] text-gray-500": selected() !== i(),
                }}
                aria-hidden="true"
              >
                {c.mark}
              </span>
              {c.name}
            </button>
          )}
        </For>
      </div>

      <div
        id="mcp-client-panel"
        role="tabpanel"
        aria-labelledby={`mcp-client-tab-${client().id}`}
        class="p-4 sm:p-5"
      >
        <div class="flex items-stretch gap-2 rounded-lg border border-white/[0.07] bg-[#0a0a14]">
          <code class="flex-1 min-w-0 overflow-x-auto whitespace-pre-wrap break-words sm:whitespace-pre sm:break-normal px-3 py-2.5 font-mono text-xs text-[#00C9DB] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <span class="select-none text-[#FFB84D]" aria-hidden="true">$ </span>
            {client().command}
          </code>
          <button
            type="button"
            onClick={copy}
            class="flex flex-shrink-0 items-center rounded-r-lg border-l border-white/[0.07] px-3 text-[11px] font-medium text-gray-400 transition-colors hover:bg-white/[0.04] hover:text-[#00C9DB] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#00C9DB]"
            aria-label={copied() ? labels().commandCopied : labels().copyCommand.replace("{command}", client().command)}
          >
            {copied() ? labels().copied : labels().copy}
          </button>
        </div>
        <p class="mt-3 text-xs leading-relaxed text-gray-400" aria-live="polite">
          <Show when={client().printOnly}>
            <span class="mr-1.5 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              {labels().printsOnly}
            </span>
          </Show>
          {labels().where?.[client().id] ?? client().where}
        </p>
      </div>
    </div>
  );
}
