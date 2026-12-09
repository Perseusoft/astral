/**
 * Tailwind class lists of the inline tags inside catalog texts. A text such as
 * `<a href="/uadp" class="@c3">UADP</a>` carries the alias, never the class list,
 * so a translator copies `@c3` as it is. `richText()` expands the aliases.
 * This file is scanned by Tailwind, so every class here is generated.
 */
export const CLASS_ALIASES: Record<string, string> = {
  "@c1": "inline-block h-2 w-2 rounded-full bg-accent-line animate-pulse",
  "@c2": "inline-block h-2 w-2 rounded-full bg-dot",
  "@c3": "text-accent-ink underline decoration-dotted underline-offset-4 hover:text-tangerine-ink transition",
  "@c4": "text-horizon-ink underline decoration-dotted underline-offset-4 hover:opacity-80 transition",
  "@c5": "inline-block h-2 w-2 rounded-full bg-accent-line",
  "@c6": "bg-gradient-to-r from-grad-from via-grad-via to-grad-to bg-clip-text text-transparent",
  "@c7": "text-accent-ink underline decoration-dotted underline-offset-4 hover:opacity-80 transition",
  "@c8": "inline-block h-2 w-2 rounded-full bg-horizon-line animate-pulse",
  "@c9": "text-horizon-ink text-base",
  "@c10": "text-horizon-ink text-xs bg-code px-1 py-0.5 rounded",
  "@c11": "text-fg-muted",
  "@c12": "inline-block h-1.5 w-1.5 rounded-full bg-accent-line animate-pulse",
  "@c13": "text-fg-soft",
  "@c14": "text-accent-ink",
  "@c15": "ms-1 rounded bg-ink/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-fg-muted",
  "@c16": "status-dot",
  "@c17": "text-horizon-ink",
  "@c18": "ms-1 rounded bg-accent/10 px-1.5 py-0.5 font-sans text-[10px] uppercase tracking-wider",
  "@c19": "text-fg-soft underline decoration-dotted underline-offset-2 hover:text-accent-ink",
  "@c20": "sr-only",
  "@c21": "text-fg-muted underline decoration-dotted underline-offset-2 hover:text-accent-ink",
};
