/**
 * English docs dictionary: the source of truth and the shape every other
 * locale must match (`DocsDict`). Values are HTML fragments rendered with
 * `set:html`, so inline `<code>`, `<a>`, `<strong>` live in the text. Internal
 * links are written with English paths (`/docs/tools`) and rewritten per
 * locale. Never translate code, commands, tool names, parameter names, file
 * paths or JSON keys.
 */
import type { DocsSlug } from "../locales";
import type { SwitcherLabels } from "../../components/ClientSwitcher";

interface PageMeta {
  title: string;
  blurb: string;
  description: string;
}

interface ClientText {
  name: string;
  where: string;
  file: string;
  /** Empty when the client has no note. */
  note: string;
}

export interface DocsDict {
  ui: {
    titleSuffix: string;
    documentation: string;
    docsPrefix: string;
    pagesAria: string;
    prevNextAria: string;
    previous: string;
    next: string;
    language: string;
    viewMarkdown: string;
    /** `{url}` is replaced with the canonical HTML URL. */
    markdownSource: string;
    pages: Record<DocsSlug, PageMeta>;
  };
  index: {
    h1: string;
    lead: string;
    canH: string;
    can: string[];
    /** `{tools}` and `{groups}` are replaced. */
    canTools: string;
    installH: string;
    install: string;
    devH: string;
    devSteps: string[];
    devAfter: string;
    connectH: string;
    connect1: string;
    switcher: SwitcherLabels;
    connect2: string;
    promptH: string;
    prompt1: string;
    promptCode1: string;
    prompt2: string;
    promptCode2: string;
    next: string;
    markdown: string;
  };
  connect: {
    h1: string;
    lead: string;
    beforeH: string;
    /** `{BIN}` is replaced with the macOS binary path. */
    beforeItems: string[];
    setupH: string;
    setup1: string;
    setup2: string;
    thOption: string;
    thEffect: string;
    optionRows: string[];
    setup3: string;
    clientsH: string;
    clients: Record<string, ClientText>;
    manualConfig: string;
    macPath: string;
    source: string;
    opencode1: string;
    opencode2: string;
    opencodeV2: string;
    opencodeV1: string;
    opencodeV1Note: string;
    opencodeSource: string;
    anyTitle: string;
    any1: string;
    thField: string;
    thValueCol: string;
    fieldTransport: string;
    fieldCommand: string;
    fieldCommandValue: string;
    fieldArgs: string;
    fieldEnv: string;
    none: string;
    any2: string;
    verifyH: string;
    verify1: string;
    verifyPrompt: string;
    verify2: string;
    troubleH: string;
    troubleItems: string[];
  };
  tools: {
    h1: string;
    /** `{tools}` and `{groups}` are replaced. */
    lead: string;
    permissions: string;
    /** Shown on translated pages only: the catalogue text stays in English. */
    englishNote: string;
    groupsH: string;
    thGroup: string;
    thTools: string;
    thDefault: string;
    on: string;
    off: string;
    onByDefault: string;
    offByDefault: string;
    /** `{name}` is replaced. */
    linkTo: string;
    noParams: string;
    thParameter: string;
    thType: string;
    thRequired: string;
    thDescription: string;
    required: string;
    optional: string;
    promptsH: string;
    prompts: string;
    thArgument: string;
  };
  testRuns: {
    h1: string;
    lead: string;
    intro: string;
    exampleH: string;
    example: string;
    testStepH: string;
    test: string;
    step: string;
    scriptTest: string;
    expectH: string;
    thCall: string;
    thPasses: string;
    expectRows: string[];
    locator: string;
    recordH: string;
    thMode: string;
    thCaptured: string;
    /** One entry per mode; empty for none. */
    recordDefault: string[];
    recordRows: string[];
    markers: string;
    evidenceH: string;
    evidence1: string;
    evidenceItems: string[];
    evidence2: string;
    ticketsH: string;
    tickets1: string;
    tickets2: string;
  };
  savedTests: {
    h1: string;
    lead: string;
    whereH: string;
    whereItems: string[];
    where: string;
    config: string;
    thKey: string;
    thWhat: string;
    configRows: string[];
    credH: string;
    cred1: string;
    thRef: string;
    thValue: string;
    refRows: string[];
    credItems: string[];
    protectedH: string;
    protected: string;
    viewportsH: string;
    viewports1: string;
    thPreset: string;
    thSize: string;
    thRatio: string;
    thTouch: string;
    yes: string;
    no: string;
    viewports2: string;
    layoutH: string;
    layout1: string;
    thRule: string;
    thFinds: string;
    ruleRows: string[];
    layoutWays: string;
    layoutWayItems: string[];
    layout2: string;
    replayH: string;
    replay: string;
  };
  ci: {
    h1: string;
    lead: string;
    installH: string;
    install1: string;
    install2: string;
    cliH: string;
    cliItems: string[];
    exitH: string;
    thCode: string;
    thMeaning: string;
    exitRows: string[];
    exitNote: string;
    enginesH: string;
    /** Rows of [label, lite, cdp]. */
    engineRows: string[][];
    engineDefault: string;
    credH: string;
    cred1: string;
    cred2: string;
    outH: string;
    junitH: string;
    junit1: string;
    junitItems: string[];
    ndjsonH: string;
    ndjson1: string;
    ndjson2: string;
    ghH: string;
    gitlab: string;
  };
  guides: {
    h1: string;
    badge: string;
    lead: string;
    getH: string;
    get1: string;
    getItems: string[];
    askH: string;
    ask1: string;
    askArgs: string[];
    ask2: string;
    optionH: string;
    option1: string;
    option2: string;
    langH: string;
    lang: string;
    pwH: string;
    pw: string;
    failedH: string;
    failed: string;
    exampleH: string;
    example1: string;
    example2: string;
    platformsH: string;
    platforms: string;
  };
  platforms: {
    h1: string;
    lead: string;
    thPlatform: string;
    thTools: string;
    thStatus: string;
    platforms: { name: string; tools: string; status: string }[];
    old: string;
    recordingH: string;
    recording: string;
    diffH: string;
    diffCredentials: string;
    diffPerf: string;
    diffPerfText: string;
    diffVideo: string;
    diffVideoLinux: string;
    runnerH: string;
    runner: string;
  };
}

export const en: DocsDict = {
  ui: {
    titleSuffix: "Astral docs",
    documentation: "Documentation",
    docsPrefix: "Docs",
    pagesAria: "Docs pages",
    prevNextAria: "Previous and next page",
    previous: "Previous",
    next: "Next",
    language: "Language",
    viewMarkdown: "View as Markdown",
    markdownSource: "Source: {url}",
    pages: {
      index: {
        title: "Getting started",
        blurb: "Install Astral, turn on Developer mode, connect your agent.",
        description:
          "Connect an AI agent to Astral's MCP server so it can open pages, click, read the network and console, run tests and leave evidence.",
      },
      connect: {
        title: "Connect your agent",
        blurb: "Claude Code, Codex, Copilot, Cursor, Windsurf and more: one command or a manual config.",
        description:
          "Connect Astral's local MCP server to Claude Code, Codex, VS Code and Copilot, Cursor, Windsurf, Antigravity, Gemini CLI, JetBrains, Orca, OpenCode or any other MCP client.",
      },
      tools: {
        title: "Tool reference",
        blurb: "Every tool an agent can call, with its parameters.",
        description: "Every MCP tool an agent can call in Astral, by group, with each parameter's type and whether it is required.",
      },
      "test-runs": {
        title: "Test runs",
        blurb: "Steps, expectations, recordings and evidence.",
        description:
          "How an agent turns a flow into a test run in Astral: astral.test, steps, expectations, record modes, and the evidence each run leaves for a ticket.",
      },
      "saved-tests": {
        title: "Saved tests",
        blurb: "Environments, credentials and replay.",
        description:
          "Save a tested flow as a reproducible test: .astral/config.json environments, credentials kept in the system keychain, protected environments, viewports and the layout check.",
      },
      ci: {
        title: "Run in CI",
        blurb: "The astral-test runner, JUnit and NDJSON.",
        description:
          "astral-test runs your saved Astral tests without the app: in CI or in an agent's loop, with exit codes, JUnit and NDJSON output.",
      },
      guides: {
        title: "Guide mode",
        blurb: "Turn a walkthrough into a user guide.",
        description:
          "Available from 0.2.4: an agent walks through a flow in any web app and Astral writes a user guide with numbered steps, a screenshot per action and the recording.",
      },
      platforms: {
        title: "Platforms",
        blurb: "What is verified on macOS, Linux and Windows.",
        description:
          "Which platforms Astral's developer tools are verified on: macOS and Linux today, Windows ships but is not verified on a real machine.",
      },
    },
  },

  index: {
    h1: "Astral docs",
    lead: "Astral's Developer mode lets an AI agent drive a real browser tab over MCP (the Model Context Protocol). The agent can read a page, click and type, look at the network and the console, take screenshots, and run a test that leaves a report with evidence. This page gets you connected.",
    canH: "What a connected agent can do",
    can: [
      "Open tabs, navigate and wait for the page, then read it as text or as an accessibility snapshot.",
      "Click, type, press keys, scroll and select, using trusted input like a person would.",
      "Inspect requests, console messages and grouped page errors, and read page performance.",
      "Check a page's responsive layout and get the CSS fix for every finding.",
      "Write and run a test: steps, expectations, screenshots and a recording, then save it so it can be replayed by you, by another agent or in CI.",
    ],
    canTools:
      'That is {tools} tools in {groups} groups. Each group is a permission you switch on or off, and a few are off by default. See the <a href="/docs/tools">tool reference</a>.',
    installH: "1. Install Astral",
    install:
      'Download the installer for your system from the <a href="/#download">downloads section</a>. The MCP bridge, <code>astral-mcp</code>, is inside the installer: there is nothing else to install to connect an agent.',
    devH: "2. Turn on Developer mode",
    devSteps: [
      "Open <strong>Settings → Developer</strong> and turn on Developer mode.",
      'The <strong>Connection</strong> card shows the command that registers Astral with your agent, for example <code>claude mcp add --scope user astral -- "/Applications/Astral.app/Contents/MacOS/astral-mcp"</code>.',
      "Use <strong>Share with AI</strong> in the panel header to choose which tabs the agent can see. The scope is chosen on the same screen.",
    ],
    devAfter:
      "Every call an agent makes shows up in the activity feed and in the audit log. Each tool group (read, navigate, interact, network, console, screenshot, evaluate, script, tests) can be switched on or off in Settings → Developer.",
    connectH: "3. Connect your agent",
    connect1:
      "<code>astral-mcp setup</code> writes the right entry for the client you use. Pick yours, copy the command and run it in a terminal.",
    switcher: {
      ariaLabel: "MCP client",
      copy: "Copy",
      copied: "Copied",
      copyCommand: "Copy command: {command}",
      commandCopied: "Command copied",
      printsOnly: "prints only",
      where: {
        "claude-code":
          "Writes .mcp.json in the project. Without --project it prints the official claude mcp add --scope user command instead of editing Claude Code's own state file.",
        codex:
          "Adds [mcp_servers.astral] to ~/.codex/config.toml, keeping comments and formatting. --project writes .codex/config.toml.",
        vscode: "Writes .vscode/mcp.json for VS Code and GitHub Copilot agent mode. Without --project, ~/.copilot/mcp-config.json.",
        cursor: "Writes ~/.cursor/mcp.json. --project writes .cursor/mcp.json.",
        windsurf: "Writes ~/.codeium/windsurf/mcp_config.json. Windsurf has no per-project config.",
        antigravity: "Writes ~/.gemini/config/mcp_config.json. --project writes .agents/mcp_config.json.",
        "gemini-cli": "Merges an mcpServers entry into ~/.gemini/settings.json. --project writes .gemini/settings.json.",
        jetbrains:
          "Prints the JSON to paste into Settings | Tools | AI Assistant | Model Context Protocol (MCP). A JetBrains plugin is coming.",
        orca: "Prints the steps for Settings → Integrations → MCP, or set up the agent you run inside Orca (for example --client claude-code --project <worktree>).",
      },
    },
    connect2:
      '<code>astral-mcp setup --list</code> shows every supported client and whether it is installed; <code>--client all-detected</code> sets up all of them, and <code>--dry-run</code> shows the diff first. Manual snippets, the check that it worked and clients that are not in the list (OpenCode, any other MCP client) are on <a href="/docs/connect">Connect your agent</a>.',
    promptH: "4. A first prompt to try",
    prompt1: "With a tab shared and your agent connected, ask something like:",
    promptCode1:
      "Open https://example.com in Astral, read the page, and tell me\nwhat is on it. Then check its layout on a mobile viewport and\nlist any problems you find.",
    prompt2: "Once that works, ask for a real test:",
    promptCode2:
      "Test the sign-up flow on my local app at http://localhost:3000.\nWrite it as a test with a step per screen, expect no console or network\nerrors, record the actions, and show me the report.",
    next: 'Continue with <a href="/docs/test-runs">test runs</a> to see what the agent writes and what it leaves behind.',
    markdown: 'Every docs page is also available as <a href="/docs.md">Markdown</a>, so you can hand its URL to an AI agent: add <code>.md</code> to the page URL, or give the agent <a href="/llms.txt">llms.txt</a>, an index of all the pages.',
  },

  connect: {
    h1: "Connect your agent",
    lead: "Astral's MCP server is a local one: your coding agent starts <code>astral-mcp</code>, which talks to the open app. Every client below needs the same thing, the path to that binary. <code>astral-mcp setup</code> writes it for you.",
    beforeH: "Before you start",
    beforeItems: [
      "<strong>Astral is open, with Developer mode and MCP turned on</strong> (Settings → Developer). The agent talks to the running app; with Astral closed the bridge reports an error.",
      "<strong>No API key and no environment variables.</strong> The bridge authenticates with a token from the local socket at run time. <code>setup</code> only writes the binary path and an empty <code>args</code> list.",
      "<strong>The binary ships inside the installer.</strong> On macOS it is <code>{BIN}</code>. The <strong>Connection</strong> card in Settings → Developer shows the exact path on your machine. The Windows and Linux install paths are not documented here, and the Windows build is not verified on a real machine.",
      'Developer mode is tested on macOS and Linux (X11) and compiled but not verified on Windows; see <a href="/docs/platforms">Platforms</a>.',
    ],
    setupH: "The setup command",
    setup1:
      "Run it with the binary's full path (it is not on your <code>PATH</code>), or add that folder to <code>PATH</code>:",
    setup2: "The examples below write <code>astral-mcp</code> for short.",
    thOption: "Option",
    thEffect: "Effect",
    optionRows: [
      "<code>claude-code</code>, <code>codex</code>, <code>vscode</code> (also Copilot), <code>cursor</code>, <code>windsurf</code>, <code>antigravity</code>, <code>jetbrains</code>, <code>gemini-cli</code>, <code>orca</code>, or <code>all-detected</code>. Several can be separated by commas.",
      "The project's config (the current directory by default).",
      "The user's config, for every project. It is the default when the client has a documented global file.",
      "Shows the snippet and where it goes; writes nothing.",
      "Shows the diff; writes nothing.",
      "Also adds Astral's section to the project's <code>AGENTS.md</code> (<code>GEMINI.md</code> for Gemini CLI).",
      "Registers that <code>astral-mcp</code> instead of the one running.",
      "Lists the clients, their files and whether each is found on this machine.",
    ],
    setup3:
      "Setup merges into the file instead of overwriting it: other servers and keys are kept, only the <code>astral</code> entry changes, a file that already has it right is left alone, and an existing file is copied to <code>&lt;file&gt;.astral-backup-&lt;timestamp&gt;</code> first. A malformed file is reported with its line and column and nothing is written. <code>all-detected</code> is a heuristic: a client counts as installed if its config folder exists or its command is on <code>PATH</code>.",
    clientsH: "By client",
    clients: {
      "claude-code": {
        name: "Claude Code",
        where:
          "Writes .mcp.json in the project. Without --project it prints the official command for the user scope instead of editing ~/.claude.json, which Claude Code rewrites on every session.",
        file: ".mcp.json (project), or the command below for every project",
        note: "Claude Code asks you to approve a project server from .mcp.json the first time you start claude there.",
      },
      codex: {
        name: "Codex (CLI and IDE)",
        where:
          "Adds [mcp_servers.astral] to ~/.codex/config.toml (or $CODEX_HOME/config.toml), keeping comments and formatting. With --project it writes .codex/config.toml, which Codex only reads in trusted projects.",
        file: "~/.codex/config.toml",
        note: "",
      },
      vscode: {
        name: "VS Code and GitHub Copilot",
        where:
          "Writes .vscode/mcp.json, read by VS Code and by Copilot's agent mode. Without --project it writes ~/.copilot/mcp-config.json (the Copilot global file, also read by GitHub Copilot CLI), which uses mcpServers instead of servers.",
        file: ".vscode/mcp.json",
        note: "Start the server from the CodeLens above it in the file, or from the MCP: List Servers command.",
      },
      cursor: {
        name: "Cursor",
        where: "Writes ~/.cursor/mcp.json. With --project it writes .cursor/mcp.json.",
        file: "~/.cursor/mcp.json",
        note: "Reload the MCP servers or restart Cursor to pick it up.",
      },
      windsurf: {
        name: "Windsurf",
        where: "Writes ~/.codeium/windsurf/mcp_config.json. Windsurf has no per-project MCP config.",
        file: "~/.codeium/windsurf/mcp_config.json",
        note: "Reload the MCP servers or restart Windsurf. The next and insiders channels use other folders (~/.codeium/windsurf-next, ~/.codeium/windsurf-insiders) that setup does not write.",
      },
      antigravity: {
        name: "Antigravity",
        where: "Writes ~/.gemini/config/mcp_config.json. With --project it writes .agents/mcp_config.json.",
        file: "~/.gemini/config/mcp_config.json",
        note: "Reload the MCP servers or restart Antigravity. Older installs used ~/.gemini/antigravity/mcp_config.json.",
      },
      "gemini-cli": {
        name: "Gemini CLI",
        where:
          "Merges an mcpServers entry into ~/.gemini/settings.json and keeps the rest of your settings. With --project it writes .gemini/settings.json.",
        file: "~/.gemini/settings.json",
        note: "Run /mcp inside gemini to check it.",
      },
      jetbrains: {
        name: "JetBrains AI Assistant",
        where:
          "JetBrains keeps MCP servers in the IDE settings, not in a documented file, so setup prints the JSON instead of writing it. In Settings | Tools | AI Assistant | Model Context Protocol (MCP), choose Add, then JSON configuration, paste it and pick the server level (global or this project).",
        file: "IDE settings (no file)",
        note: "",
      },
      orca: {
        name: "Orca",
        where:
          "Orca runs other agents (Claude Code, Codex and so on) and forwards the MCP servers registered in Settings → Integrations → MCP to them. Register the astral-mcp path there, or set up the agent you run inside Orca, for example --client claude-code --project &lt;worktree&gt;.",
        file: "Orca settings (no file)",
        note: "",
      },
    },
    manualConfig: "Manual config:",
    macPath: "The path above is the macOS one; use the path of <code>astral-mcp</code> on your machine.",
    source: "Source:",
    opencode1:
      "<code>astral-mcp setup</code> does not support OpenCode, so configure it by hand. OpenCode's docs describe a local server as a command it starts over stdio. Its latest docs (V2) add one from the terminal:",
    opencode2:
      "Add <code>--global</code> to make it available in every project; without it the server goes in the project's configuration. By hand, in <code>opencode.jsonc</code>:",
    opencodeV2: "V2, latest docs",
    opencodeV1: "V1 docs",
    opencodeV1Note:
      "V1 puts the server directly under <code>mcp</code>; V2 puts it under <code>mcp.servers</code>. Use the one that matches your OpenCode version.",
    opencodeSource:
      'Source: <a href="https://opencode.ai/docs/mcp-servers/">OpenCode: MCP servers</a> (V2) and <a href="https://opencode.ai/v1/docs/mcp-servers/">the V1 page</a>. Not tested against a running OpenCode.',
    anyTitle: "Any other MCP client",
    any1: "Astral's server is a standard stdio MCP server. In any client that can launch one, register:",
    thField: "Field",
    thValueCol: "Value",
    fieldTransport: "Transport",
    fieldCommand: "Command",
    fieldCommandValue: "the path to <code>astral-mcp</code> (macOS: <code>{BIN}</code>)",
    fieldArgs: "Arguments",
    fieldEnv: "Environment",
    none: "none",
    any2: "Most clients take that as JSON with a <code>command</code> and an <code>args</code> list, as in the snippets above. Check your client's own MCP page for the file name and the top-level key.",
    verifyH: "Check that it works",
    verify1: "With Astral open and Developer mode on, restart or reload the agent's MCP servers and ask:",
    verifyPrompt: "List the tools you have from the Astral MCP server.",
    verify2:
      'You should see the tools from the <a href="/docs/tools">tool reference</a>. For a call that touches the app, ask it to run <code>test_list</code> in your project: it returns your saved tests, or an empty list. In Gemini CLI, <code>/mcp</code> shows the server and its status.',
    troubleH: "If it does not show up",
    troubleItems: [
      "Make sure Astral is running and Developer → MCP is on, then reload the client's MCP servers.",
      "Run <code>astral-mcp setup --list</code> to see where each client's file is and whether it was detected.",
      "Run the same command with <code>--dry-run</code> to see what would change, or <code>--print</code> for the snippet.",
      "Rerunning setup is safe: it changes nothing if the entry is already right.",
      "Add <code>--instructions</code> so the agent also gets Astral's short usage guide in <code>AGENTS.md</code>.",
    ],
  },

  tools: {
    h1: "Tool reference",
    lead: "{tools} tools in {groups} groups. This page is generated from the tool list Astral itself serves, so it always matches what an agent sees.",
    permissions:
      'Each group is a permission: you switch it on or off in <strong>Settings → Developer</strong>. Groups marked <span class="badge badge-off">off by default</span> need you to turn them on. Page content the tools return is untrusted data.',
    englishNote: "",
    groupsH: "Groups",
    thGroup: "Group",
    thTools: "Tools",
    thDefault: "By default",
    on: "on",
    off: "off",
    onByDefault: "on by default",
    offByDefault: "off by default",
    linkTo: "Link to {name}",
    noParams: "No parameters.",
    thParameter: "Parameter",
    thType: "Type",
    thRequired: "Required",
    thDescription: "Description",
    required: "required",
    optional: "optional",
    promptsH: "Prompts",
    prompts: "Prompts are ready-made starting points your agent lists next to the tools (in most clients, as a slash command).",
    thArgument: "Argument",
  },

  testRuns: {
    h1: "Test runs",
    lead: "A test run turns a script into evidence. The agent wraps a flow in <code>astral.test</code>, splits it into steps, states what should be true, and Astral records what happened.",
    intro:
      'Test runs use the <code>run_script</code> tool, which runs agent-written JavaScript in a sandbox that calls the other tools. The <code>script</code> group is off by default; the <code>tests</code> group is on by default but only takes effect while <code>script</code> is on. See <a href="/docs/tools#group-script">the script group</a>.',
    exampleH: "An example",
    example: "Give <code>run_script</code> a <code>timeoutMs</code> of 60000 to 120000 for a test: evidence takes time.",
    testStepH: "astral.test and astral.step",
    test: "<code>astral.test(name, fn, options)</code> options: <code>tabId</code>, <code>continueOnFailure</code> (default false) and <code>record</code>. It does not throw when a step fails: check the <code>status</code> in the result, which also has the totals, a Markdown <code>summary</code>, and the paths of the report.",
    step: "<code>astral.step(name, fn)</code> groups actions. At its end, and always on failure, Astral saves a screenshot, the URL and title, the requests made during the step (failing ones with headers and bodies redacted), console errors and warnings, and any new error groups. A step fails when its function throws or an expectation in it fails. Without <code>continueOnFailure</code> the test stops at the first failed step.",
    scriptTest:
      "<code>run_script</code> also accepts <code>test: {name, continueOnFailure, ...}</code> to treat the whole script as one test.",
    expectH: "Expectations",
    thCall: "Call",
    thPasses: "Passes when",
    expectRows: [
      "The element is visible, waiting up to <code>timeoutMs</code> (default 5000).",
      "The element is not visible.",
      "The element contains the text, or the text appears anywhere on the page.",
      "The tab's URL matches.",
      "A matching request was made since the step started. <code>status</code> is a number, <code>'2xx'</code> or <code>'error'</code>.",
      "No new error group appeared since the step started. Ignore statuses like 401 or messages by substring.",
      'The page\'s responsive layout has no errors at the run\'s viewport. See <a href="/docs/saved-tests#layout">the layout check</a>.',
    ],
    locator:
      'A locator is <code>{role, name, text, nth, exact}</code>, a snapshot ref such as <code>"e12"</code>, or a text. A failed expectation throws an assertion error with what was expected and what was found, and the report shows it. <code>astral.screenshot({name, fullPage})</code> inside a test adds a named screenshot to the current step.',
    recordH: "Record modes",
    thMode: "Mode",
    thCaptured: "What is captured",
    recordDefault: ["", "(default)", "", ""],
    recordRows: [
      "Screenshots only of failures.",
      "One screenshot at the end of every step.",
      "Also one after every click, type, select, key press and navigation, taken while a marker shows the target: a box, a ripple at the click point and a caption such as <em>click \"Sign in\"</em>.",
      "Also frames of the tab at 4 per second (up to 5 minutes or 200 MB), saved as an animated <code>recording.png</code>, and <code>recording.mp4</code> where Astral can encode one (macOS), with a frame player in the report.",
    ],
    markers:
      'Markers are drawn in every mode except <code>\'off\'</code>, disappear after 2.5 seconds and at the end of the run, and never catch clicks. Text typed into a password, one-time-code or card field is never written: captions show •••••• and the value is masked everywhere else in the report. See <a href="/docs/platforms">Platforms</a> for video support.',
    evidenceH: "What a run leaves",
    evidence1: "Each run writes a folder in Astral's data directory containing:",
    evidenceItems: [
      "<code>report.html</code>: a readable report with a summary, a card per step with its screenshots, the failed assertion, failing requests, console errors, grouped page errors, an actions timeline and a performance section.",
      "<code>report.json</code>: the same data, plus a Markdown summary written to be pasted into an issue.",
      "The screenshots as PNG files, and the recording if you asked for one.",
    ],
    evidence2:
      "The newest 50 runs are kept (configurable in Settings → Developer, where test runs can also be turned off). The agent reads runs back with <code>test_runs_list</code> and <code>test_run_get</code>.",
    ticketsH: "Evidence for tickets",
    tickets1:
      "The Markdown summary is meant to be pasted into an issue, next to the screenshots and the report. If your agent is connected to your ticket tool, it can post that evidence there for you. Astral itself does not integrate with any ticket tool: it writes the evidence and leaves the posting to you or your agent.",
    tickets2:
      "Test names, steps, screenshot names and everything Astral writes about a run are in English, whatever language you, the ticket or the page use. Only locators keep the page's own text.",
  },

  savedTests: {
    h1: "Saved tests",
    lead: "A flow an agent has tested can be kept as a saved test: a script plus a few details (name, ticket, environment, credentials it uses, record mode). Any agent can replay it, you can watch it, and CI can run it.",
    whereH: "Where tests live",
    whereItems: [
      "<strong>Project tests</strong> are saved in <code>.astral/tests/&lt;id&gt;.astral.js</code> inside your project and versioned with your repository. The id is a slug of the test's name.",
      "<strong>Temporary tests</strong> are kept in Astral's data folder and expire after a number of days (7 by default).",
    ],
    where:
      "The agent saves one with <code>test_save</code> and can link it to a ticket. A saved test replays the script, not the model, so a replay spends no model tokens and runs the same steps every time.",
    config:
      "The project's <code>.astral/config.json</code> declares the environments your tests run against and the credentials they may use, <strong>by name</strong>. Tests navigate with <code>astral.url('/login')</code>, so the same test runs against local, staging or production.",
    thKey: "Key",
    thWhat: "What it is",
    configRows: [
      "Named base URLs. <code>protected: true</code> marks an environment such as production. No user name or password in the URL.",
      "The environment used when none is given.",
      "Tests run in order as one group, with a pass or fail summary and a report linking each test's.",
      "Named logins: a username, a password, a one-time-code seed and extra fields. Secrets are references, never values.",
      "Selectors the layout check ignores and its thresholds.",
    ],
    credH: "Credentials and the keychain",
    cred1:
      "A secret in <code>config.json</code> is a reference to where it lives, never the value. A plain-text password in the file is rejected. A reference is one of:",
    thRef: "Reference",
    thValue: "Where the value is",
    refRows: [
      "Your system keychain. You set it in Astral; an agent can never read it back.",
      "An environment variable whose name starts with <code>ASTRAL_TEST_</code>.",
      "<code>.astral/secrets.local.json</code>, which must be in <code>.gitignore</code>. Astral refuses to create it otherwise and warns if it already exists unignored.",
    ],
    credItems: [
      "The agent only ever sees the credential's name and username. <code>astral.fill</code> resolves the value itself and types it with real key strokes; the agent only learns that it was typed and masked.",
      "A secret is typed only into a sensitive field (password, one-time code, card) on the environment's own origin, so it cannot be read back or sent to another site. Reports show •••••• in its place.",
      "A keychain secret is stored together with the environments' origins at that moment and only typed into those, even if <code>config.json</code> is edited later. For sensitive logins, prefer the keychain.",
    ],
    protectedH: "Protected environments",
    protected:
      "On an environment marked <code>protected</code> (production, say), only tests declared <code>readOnly</code> run, and only after a person approves that exact version of the test in Astral. An agent can ask for <code>readOnly: true</code>, but that is a request, not an approval: you approve it with <strong>Approve as read-only</strong> in the Tests panel, the approval is kept outside the project, and it is lost if the test is edited. In a collection, tests that are not approved are skipped with the reason.",
    viewportsH: "Viewports",
    viewports1: "A test or a collection can run at one or several viewports, and Astral runs every test at each one.",
    thPreset: "Preset",
    thSize: "Size (CSS px)",
    thRatio: "Pixel ratio",
    thTouch: "Touch",
    yes: "yes",
    no: "no",
    viewports2:
      "A custom viewport has a width and a height from 200 to 4096 px, and optionally a pixel ratio, touch, a user agent and a name. Inside Astral the tab's panel is resized to the viewport for the run and given back its own size afterwards; pixel ratio, touch and user agent are not emulated there, and the run says so. The headless runner with Chrome emulates all of them.",
    layoutH: "The layout check",
    layout1:
      "The layout check looks at the page as it is rendered and reports findings, each with a rule, a severity, a selector, a rectangle, a message and a suggested CSS fix.",
    thRule: "Rule",
    thFinds: "What it finds",
    ruleRows: [
      "The page is wider than the viewport; it names the element that escapes.",
      "Visible text or controls on top of each other.",
      "Text cut by overflow, or a long word spilling out of its box.",
      "A control outside the horizontal viewport.",
      "A touch target under 24 × 24 px is an error; under 44 × 44, a warning. Touch viewports only.",
      "Text under 12 px on screens up to 600 px wide.",
    ],
    layoutWays: "Three ways to use it:",
    layoutWayItems: [
      'The <a href="/docs/tools#tool-layout_check"><code>layout_check</code></a> tool: the agent finds a problem, fixes the CSS and checks again.',
      "<code>astral.expect.layout()</code> as a step of a test.",
      "<code>layoutCheck: true</code> on a test or collection, to add a check at the end of each viewport run.",
    ],
    layout2:
      "With a screenshot, the page is captured with every finding outlined. On an engine that does not lay pages out the check is reported as skipped, never as passed.",
    replayH: "Replay with Play",
    replay:
      "The agent calls <code>test_open_in_astral</code> and Astral opens its Tests panel with the test loaded and paused. You press <strong>Play</strong> to watch it run: slow motion, pause, step by step and stop. By default the agent cannot start it: Play is also a safety control. For demos and reviews you asked it to drive, the agent can start it with <code>play: true</code>; that needs the same permission as <code>test_run</code>, works only for tests saved in a project you have allowed, and you keep Pause, Step and Stop.",
  },

  ci: {
    h1: "Run in CI",
    lead: "<code>astral-test</code> runs a project's saved tests without opening Astral and without bundling or downloading a browser. Use it in CI, or in an agent's loop to re-run tests after a fix.",
    installH: "Install",
    install1:
      '<code>astral-test</code> is a single binary for macOS (Apple Silicon and Intel) and Linux x64, linked from the <a href="/#developer-downloads">developer downloads</a>. A Windows build may be missing from a release because Windows is <a href="/docs/platforms">not verified yet</a>.',
    install2:
      "It needs a browser already on the machine: Google Chrome, Chromium or Microsoft Edge (the <code>cdp</code> engine; <code>ASTRAL_CHROME</code> points at a specific binary), any browser already started with DevTools through <code>--cdp-url</code>, or Lightpanda in your <code>PATH</code> (the <code>lite</code> engine). <code>astral-test doctor</code> reports what it found and what it would use.",
    cliH: "Commands",
    cliItems: [
      "With no <code>--test</code> or <code>--collection</code>, every saved test runs, ordered by id.",
      "<code>--env</code> takes an environment of <code>config.json</code> or an http(s) URL.",
      "<code>--bail</code> reports the rest as skipped after the first failure.",
      "Each test runs in a fresh browser context: no cookies or storage carry over.",
    ],
    exitH: "Exit codes",
    thCode: "Code",
    thMeaning: "Meaning",
    exitRows: [
      "Every selected test passed (skipped ones do not fail).",
      "At least one test failed: the app did not do what the test expects.",
      "Usage or configuration: bad arguments, project, <code>config.json</code>, unknown test or environment, a credential that cannot be resolved.",
      "Engine: no browser found, or it would not start, answer or stay alive.",
    ],
    exitNote: "With several problems, the most serious wins: 3, then 2, then 1.",
    enginesH: "Engines",
    engineRows: [
      ["Fidelity", "DOM and JavaScript, no rendering or CSS layout.", "Full."],
      ["Evidence", "Page trees instead of screenshots; no video.", "Screenshots and an animated-PNG recording."],
      ["Layout checks", "Reported as skipped, never passed.", "Yes, with viewport emulation."],
      ["Use", "Fast flows with no visual dependency.", "Layout and screenshot-dependent tests."],
    ],
    engineDefault: "By default <code>lite</code> is used if Lightpanda is installed, otherwise <code>cdp</code>.",
    credH: "Credentials in CI",
    cred1:
      '<code>{ "env": "ASTRAL_TEST_..." }</code> reads a process environment variable, which in CI is a secret. <code>{ "local": "..." }</code> reads <code>.astral/secrets.local.json</code>. A <code>keychain</code> reference is not available outside the app: the test fails with a message saying which variable to set. Secret values never appear in the output.',
    cred2:
      "In CI the repository is the source of truth: on a protected environment, <code>astral-test</code> trusts the <code>readOnly</code> declaration in the test file, so a change under <code>.astral/</code> needs code review.",
    outH: "Output",
    junitH: "JUnit and artifacts",
    junit1: "With <code>--reporter junit</code> and <code>--out DIR</code> you get:",
    junitItems: [
      "<code>junit.xml</code>, one test case per test (and per viewport, suffixed like <code>[mobile]</code>).",
      "<code>&lt;testId&gt;/report.html</code> and <code>report.json</code>, the same report the app writes.",
      "Screenshots (or page trees on <code>lite</code>) and the full page tree at the point of a failure.",
    ],
    ndjsonH: "NDJSON for agents",
    ndjson1:
      "<code>--reporter json</code> prints one JSON object per line on stdout, flushed as it goes. Every line has <code>type</code>, <code>schemaVersion</code> (currently 1) and <code>ts</code>.",
    ndjson2:
      "A failed test's <code>failure</code> says what step failed and why: its kind (assertion, action, script, timeout, config, engine or stopped), the expectation, what was expected and what was found, the target element, the URL, a short excerpt of the page tree around the element, console errors and failing requests, all with secrets masked. <code>failed</code> is a verdict on your app; <code>error</code> means the test could not run as configured.",
    ghH: "GitHub Actions",
    gitlab: "On GitLab, publish <code>astral-test-results/junit.xml</code> under <code>artifacts: reports: junit</code>.",
  },

  guides: {
    h1: "Guide mode",
    badge: "Available from 0.2.4",
    lead: "Walk an agent through a flow in any web app and Astral writes the user guide for you.",
    getH: "What you get",
    get1: "A guide written from a recorded run, in the run's folder next to <code>report.html</code>:",
    getItems: [
      "<code>guide.md</code> and <code>guide.html</code> (a self-contained page): a title, an intro, one numbered section per step and a numbered instruction for each action.",
      "One screenshot per action, taken before a click, with the target marked.",
      "A final <strong>Result</strong> section with a closing screenshot.",
      "A link to the recording: an MP4 on macOS, an animated PNG elsewhere.",
      "Only relative file names, so the folder can be moved or zipped as it is.",
    ],
    askH: "Ask your agent",
    ask1: 'Any MCP agent connected to Astral can do it. Ask it, for example: <em>"write a user guide for creating a customer in Spanish"</em>. Behind that is the <code>write-guide</code> MCP prompt, which your agent lists with the others (see <a href="/docs/tools">the tool reference</a>). Its arguments:',
    askArgs: [
      '<code>task</code> (required): what the guide teaches, such as "how to create an account".',
      "<code>lang</code>: the guide's language as a code, <code>es</code> or <code>en</code> (default <code>en</code>).",
      "<code>url</code>: where the walkthrough starts (optional: the current tab otherwise).",
    ],
    ask2: 'The agent explores the flow, runs it once as a <a href="/docs/test-runs">test run</a> with the <code>guide</code> option, checks the result and reports the files.',
    optionH: "The guide option",
    option1: "The prompt uses an option of <code>astral.test</code>, which you can also set yourself in a script:",
    option2:
      "<code>guide</code> takes <code>lang</code>, <code>title</code> and <code>intro</code>. It turns on per-action screenshots by itself; add <code>record: 'video'</code> to get a recording too. The result of the run carries <code>guide: {md, html, lang}</code>.",
    langH: "Languages",
    lang: 'The captions drawn on the page and the guide\'s labels (Result, Watch the recording, Screenshot) are translated for English and Spanish. Any other language code falls back to English captions, while the step names, the title and the intro stay in whatever language the agent wrote them. Name each step as the user would, such as "Create your account", not as a test would.',
    pwH: "Passwords",
    pw: 'A typed password never reaches the guide. The instruction reads "Type your password in «Password»" (or "Escribe tu contraseña en «Password»") and the value is not written to any file.',
    failedH: "Failed walkthroughs",
    failed:
      'If a step fails, the guide is still written but starts with a warning, "This walkthrough did not complete: step N failed. Do not publish this guide as it is.", and the failed step is marked. Fix the flow and run it again.',
    exampleH: "What it looks like",
    example1: "The <code>guide.md</code> of a real run against the DevLab demo app (only the address is replaced):",
    example2: "The field names come from the app's own labels, so an English app gives «Email» inside Spanish sentences.",
    platformsH: "Platforms",
    platforms:
      "Verified on macOS only. The MP4 recording is encoded on macOS; on other systems the recording is an animated PNG. Windows and Linux are not verified for guide mode.",
  },

  platforms: {
    h1: "Platforms",
    lead: "What works where, and what has been checked on a real machine. Windows is marked plainly as not verified.",
    thPlatform: "Platform",
    thTools: "Developer tools",
    thStatus: "Status",
    platforms: [
      { name: "macOS", tools: "All of them. Page engine: WebKit.", status: "Tested." },
      { name: "Linux", tools: "All of them. Page engine: WebKitGTK 2.40 or newer.", status: "Tested on X11. Wayland is not verified." },
      {
        name: "Windows",
        tools: "The build ships with the same tools. Page engine: WebView2.",
        status: "<strong>Not verified on a real machine.</strong> It is compiled and unit-tested in CI only.",
      },
    ],
    old: "On a system or a Linux install with a WebKitGTK older than 2.40, Developer mode reports that the platform is not supported instead of half working.",
    recordingH: "Recordings",
    recording:
      "Test runs recorded with <code>record: 'video'</code> produce an MP4 on <strong>macOS only</strong>. On Linux and Windows the recording is an animated PNG (<code>recording.png</code>), with the same frame player in the report.",
    diffH: "Differences worth knowing",
    diffCredentials: "Saved credentials",
    diffPerf: "Page performance",
    diffPerfText: "Load timings are measured; layout shift, long tasks and memory are reported as unsupported, never as 0.",
    diffVideo: "Video of a run",
    diffVideoLinux: "Animated PNG",
    runnerH: "The headless runner",
    runner:
      '<a href="/docs/ci"><code>astral-test</code></a> is published for macOS (Apple Silicon and Intel) and Linux x64. A Windows build may be missing from a release because Windows is not verified yet.',
  },
};
