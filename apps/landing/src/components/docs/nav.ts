/** The docs pages, in sidebar order. */
export interface DocsPage {
  href: string;
  title: string;
  blurb: string;
}

export const DOCS_PAGES: readonly DocsPage[] = [
  { href: "/docs", title: "Getting started", blurb: "Install Astral, turn on Developer mode, connect your agent." },
  { href: "/docs/connect", title: "Connect your agent", blurb: "Claude Code, Codex, Copilot, Cursor, Windsurf and more: one command or a manual config." },
  { href: "/docs/tools", title: "Tool reference", blurb: "Every tool an agent can call, with its parameters." },
  { href: "/docs/test-runs", title: "Test runs", blurb: "Steps, expectations, recordings and evidence." },
  { href: "/docs/saved-tests", title: "Saved tests", blurb: "Environments, credentials and replay." },
  { href: "/docs/ci", title: "Run in CI", blurb: "The astral-test runner, JUnit and NDJSON." },
  { href: "/docs/guides", title: "Guide mode", blurb: "Turn a walkthrough into a user guide." },
  { href: "/docs/platforms", title: "Platforms", blurb: "What is verified on macOS, Linux and Windows." },
];
