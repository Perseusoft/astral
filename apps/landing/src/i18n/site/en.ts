/**
 * English source catalog of the landing site: the texts of every marketing page,
 * component and layout. It is the source of truth for the other 11 locales
 * (`./<code>.ts`, typed `SiteOverride`); a key a locale does not define falls back
 * to the text here at build time.
 *
 * Layout: one namespace per page or component (`hero`, `vsArc`, `footer`, ...).
 * Inside it, `t` holds the texts of the template, in reading order; other keys
 * (`faqJsonLd`, `data`, ...) mirror the lists the page builds from them.
 *
 * Values are plain text unless the same value holds HTML (inline tags such as
 * `<a>`, `<strong>`, `<br />`, entities). In HTML values the classes are written
 * as aliases (`class="@c3"`, see `./classes.ts`) and links as English paths
 * (`href="/uadp"`); both are resolved when the page is rendered.
 * Keep brand and product names, code, commands and URLs as they are.
 */

import { DOWNLOADS } from "../../data/downloads";

export const en = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "What is Astral and how is it different from Chrome or Arc?",
          acceptedAnswer: {
            text: "Astral is the agentic browser for the agentic era: AI agents and you work in the same real browser tabs. Coding agents connect over MCP to drive and test the pages you build while you watch, and Astral's own agents use UADP (Universal Agentic Data Protocol) to reach services through structured data instead of HTML.",
          },
        },
        {
          name: "What is UADP (Universal Agentic Data Protocol)?",
          acceptedAnswer: {
            text: "UADP is a protocol specification that lets services describe and expose structured data to AI agents as JSON instead of HTML, found through /.well-known/uadp.json. It gives agents a typed alternative to web scraping.",
          },
        },
        {
          name: "Can Claude Code, Cursor or other MCP clients use Astral?",
          acceptedAnswer: {
            text: "Yes, verified on macOS and Linux (implemented but not yet verified on Windows). Astral is an MCP server: connect Claude Code, Cursor, VS Code or any MCP client with one-click setup in Settings > Developer. Agents drive real tabs, run tests with step reports, screenshots and, on macOS, video, save reproducible tests in .astral/tests linked to tickets, and read network, console, errors and performance. Credentials come from the OS keychain and are never shown to the agent.",
          },
        },
        {
          name: "Is Astral free to use?",
          acceptedAnswer: {
            text: "Yes. Astral is a free download. It runs locally on Windows, macOS, and Linux using Tauri. Credentials stay in the OS keychain. Connected services and AI providers process the requests you send to them.",
          },
        },
        {
          name: "How does Astral compare to Perplexity Comet or Dia browser?",
          acceptedAnswer: {
            text: "Comet and Dia add an AI assistant to a traditional browser. Astral is built around agents: external coding agents connect over MCP and work in the same tabs you see, with permissions, consent and an audit log, and services that speak UADP return structured data that Astral renders as adaptive UI components instead of HTML.",
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: "Astral — Your AI agent, in your real browser tabs",
      astralIsTheAgenticBrowser: "Astral is the agentic browser: AI agents and you work in the same real tabs. Connect Claude Code, Cursor or any MCP client and save reproducible tests.",
      skipToContent: "Skip to content",
      yourDevelopmentLoop: "YOUR DEVELOPMENT LOOP",
      connectBuildVerifyRepeat: "Connect. Build. Verify. Repeat.",
      startWithTheWorkflowYou: "Start with the workflow you need. Open the details when you’re ready.",
      connectYourCodingAgent: "Connect your coding agent",
      realTabsSharedDevtoolsAnd: "Real tabs, shared DevTools and controlled access",
      turnAWorkingFlowInto: "Turn a working flow into a reusable test",
      stepReportsScreenshotsAndTests: "Step reports, screenshots and tests saved in your repo",
      takeTheSameTestsInto: "Take the same tests into CI",
      exploreTheRunnerAndIts: "Explore the runner and its current availability",
      beyondTheDevelopmentLoop: "BEYOND THE DEVELOPMENT LOOP",
      stillYourEverydayBrowser: "Still your everyday browser.",
      chatWithPagesKeepYour: "Chat with pages, keep your bookmarks close, and bring local apps into your workspace.",
      browseChatAndInspect: "Browse, chat and inspect",
      pageContextAndDevtoolsFor: "Page context and DevTools for you and your agent",
      makeTheWorkspaceYours: "Make the workspace yours",
      bookmarksAndLocalAppPlugins: "Bookmarks and local app plugins",
      meetUadpAstralSStructured: "<strong>Meet UADP, Astral’s structured data protocol.</strong><br />Explore how agents work with connected services.",
      aFewMoreThings: "A FEW MORE THINGS",
      beforeYouGetStarted: "Before you get started.",
      exploreTheUadpPlayground: "Explore the UADP Playground ↗",
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: "What is an agentic browser?",
        a: "An agentic browser is a browser where an AI agent works alongside you in the same real tabs, instead of in a hidden session. Astral is built around this model: coding agents connect over MCP and you watch each action.",
      },
      {
        q: "How is an agentic browser different from a regular AI chatbot?",
        a: "A chatbot answers from its training data. An agentic browser gives the agent tabs to open, read and click through, so it can check a flow or look something up on a live site while you watch.",
      },
      {
        q: "Is an agentic browser safe?",
        a: "Astral is local-first: bookmarks and passwords stay on your device, and credentials and your own model keys live in the OS keychain, never shown to the agent. You choose which tabs and tools an agent may use, and every call is logged.",
      },
      {
        q: "Does Astral replace my current browser?",
        a: "No. Astral is a complementary browser for working with AI agents, such as building and testing web apps with a coding agent. It renders ordinary web pages, so you can also use it for everyday browsing, and you can keep your current browser alongside it.",
      },
      {
        q: "What is UADP and why does an agentic browser need it?",
        a: "UADP (Universal Agentic Data Protocol) is the structured JSON protocol that lets services expose data in a format agents can read directly. Without a protocol like UADP, agents must scrape HTML — fragile, slow, and easily broken. UADP gives agents a reliable, type-safe interface.",
      },
      {
        q: "When will Astral be available?",
        a: "Astral is currently pre-alpha. Architecture and core protocol work is in progress. Desktop builds for macOS, Windows and Linux are available from the downloads section.",
      },
    ],
    t: {
      whatIsAnAgenticBrowser: "What is an Agentic Browser? — Astral",
      anAgenticBrowserReplacesTabs: "An agentic browser is one where AI agents work in the same real tabs you do. See how Astral does it with MCP and UADP.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Pillar Guide &middot; Agentic Browsing",
      whatIsAn: "What is an",
      agenticBrowser: "Agentic Browser?",
      aNewCategoryOfSoftware: "A browser where AI agents work in the same real tabs you do, inside permissions you set, with every action visible to you.",
      howAstralWorks: "How Astral works",
      astralSArchitectureHasFour: "Three things shape how Astral works:",
      whyUadpMatters: "Why UADP matters",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> is a specification for how services describe their data to agents. Without a shared contract, every agent has to learn each site its own way.",
      uadpDefines52CanonicalSchema: "UADP defines 52 canonical schema types across 10 service categories: social posts, financial transactions, articles, calendar events, messages, products, and more. When a service speaks UADP, an agent can query it reliably, compare data across services, and take actions — all without reading a single line of HTML.",
      servicesThatDonTYet: "UADP is published as an open specification: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explore it on GitHub</a>.",
      agenticBrowserVsAiChatbot: "Agentic browser vs AI chatbot",
      thisDistinctionMattersAnAi: "A chatbot answers from its training data inside a chat window. An agentic browser gives the agent a real browser to work in.",
      anAiFirstBrowserLike: "In Astral, an agent reads and clicks through real tabs you can see, within the permissions you set, and you can stop it at any moment. The model reasons; the browser is where the work happens.",
      frequentlyAskedQuestions: "Frequently asked questions",
      keepExploring: "Keep exploring",
      seeAgentDrivenBrowsingIn: "See agent-driven browsing in action",
      downloadAstralAndAskIts: "Download Astral, connect your coding agent and watch it work in your tabs.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          title: "Real tabs",
          body: "Astral is a desktop browser built on Tauri and Solid.js. Pages load in real tabs, and what an agent does there is what you see.",
        },
        {
          title: "Your agent connects over MCP",
          body: "Claude Code, Cursor, VS Code or any MCP client drives the tabs you share with it, inside permissions you choose, and every call lands in an audit log.",
        },
        {
          title: "Browse mode in the chat",
          body: "With Browse on, Astral’s chat can open, read and click through a tab on your own model key. It asks before it submits, pays or deletes anything.",
        },
      ],
      list2: [
        {
          label: "What is UADP?",
        },
        {
          label: "Astral vs Chrome",
        },
        {
          label: "Astral vs Arc",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Agents should work where you can see them.",
        body: "A hidden automation session is hard to trust. An agent should act in a real tab, with its steps visible, its permissions set by you and a stop button within reach.",
      },
      {
        title: "Agents should not scrape what could be queried.",
        body: "Scraping HTML to extract data is the equivalent of reading a newspaper aloud to someone who wanted a single fact. If a service can expose structured data, it must. UADP is that contract.",
      },
      {
        title: "Secrets stay out of the model.",
        body: "Credentials belong in the OS keychain. Astral types a saved credential itself and masks it in every result, so the agent can use a login without ever reading it.",
      },
      {
        title: "Agents need hints, not guesses.",
        body: "ai_hints is a first-class UADP field — machine-readable guidance written by service developers for the agents that consume their data. What's stale? What actions are common? What should the agent prioritize? These are protocol-level concerns, not afterthoughts.",
      },
      {
        title: "Open protocols beat closed gardens.",
        body: "The web won because HTTP and HTML were open. Email scaled because SMTP was open. UADP is open. Any service can implement it, any agent can consume it, any developer can extend it. A closed protocol for agentic data access would repeat every mistake the platform era already made.",
      },
    ],
    articleJsonLd: {
      headline: "The Agentic Web Manifesto",
      description: "Five theses on how AI agents should work with the web: in tabs you can see, on structured data, with secrets kept out of the model.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "The Agentic Web Manifesto — Astral",
      nineThesesOnWhyThe: "Five theses on how AI agents should work with the web: in tabs you can see, on structured data, with secrets kept out of the model.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Published 2026-04-17 &middot; PerseuSoft",
      the: "The",
      agenticWebManifesto: "<span class=\"@c6\"> Agentic Web </span> <br />Manifesto",
      theWebWasDesignedFor: "The web was designed for humans reading HTML. Agents deserve better.",
      theseArenTPredictionsThey: "These aren't predictions. They're the design constraints we're building Astral around today. The agentic web isn't a feature of some distant future browser — it's a different kind of software, built on different assumptions, with a different protocol at its foundation.",
      ifYouThinkTheseConstraints: "If you think these constraints are right, read the <a href=\"/uadp\" class=\"@c4\">UADP protocol spec</a>, <a href=\"/#download\" class=\"@c7\">download Astral</a>, and build on top of it. The protocol is open.",
      perseusoftApril2026: "&mdash; PerseuSoft, April 2026",
      readyToBrowseDifferently: "Ready to browse differently?",
      astralIsWhereTheManifesto: "Astral is where the manifesto starts to take shape: agents work in your real tabs, and you stay in control.",
      downloadAstral: "Download Astral",
      readTheUadpSpec: "Read the UADP spec",
    },
  },
  uadp: {
    faqItems: [
      {
        q: "What is UADP?",
        a: "UADP (Universal Agentic Data Protocol) is an open protocol that lets services expose their data as structured JSON instead of HTML. AI agents query UADP endpoints directly, receiving typed objects they can reason over and act on — no HTML parsing required.",
      },
      {
        q: "How does UADP autodiscovery work?",
        a: "A service publishes a manifest at /.well-known/uadp.json describing its endpoints, supported schema types, and authentication requirements. Astral's UADP client fetches this manifest on first contact and caches it. The agent then knows exactly what data the service can provide.",
      },
      {
        q: "Is the UADP specification public?",
        a: "Yes. The UADP specification is published on GitHub under the MIT license, so any service can implement it without licensing fees. Astral itself is a free download and its source code is not public.",
      },
    ],
    serviceCategories: [
      {
        name: "Social",
      },
      {
        name: "Finance",
      },
      {
        name: "Commerce",
      },
      {
        name: "Calendar",
      },
      {
        name: "Messaging",
      },
      {
        name: "Content",
      },
      {
        name: "Music",
      },
      {
        name: "Maps",
      },
      {
        name: "Food",
      },
      {
        name: "Email",
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: "UADP — Universal Agentic Data Protocol",
      uadpIsTheOpenProtocol: "UADP is the open protocol that lets AI agents read service data as structured JSON instead of HTML: autodiscovery and a schema registry.",
      openProtocolAgentReadableWeb: "<span class=\"@c8\"></span> Open Protocol &middot; Agent-Readable Web",
      uadp: "UADP",
      universalAgenticDataProtocol: "Universal Agentic Data Protocol",
      aProtocolThatGivesAi: "A protocol that gives AI agents direct, structured access to service data — no HTML scraping, no browser automation, no guessing. Just typed JSON that agents can reason over.",
      viewOnGithub: "View on GitHub",
      whatIsAnAgenticBrowser: "What is an agentic browser? &rarr;",
      theProblemWithHtmlFor: "The problem with HTML for agents",
      everyWebsiteOnTheInternet: "Every website on the internet was built for human eyes. The data you actually care about — your balance, your inbox, your order status — is buried inside HTML templates, React components, and JavaScript that runs only in a browser runtime. Agents cannot use any of that efficiently.",
      theCurrentStateOfThe: "The current state of the art is browser automation: agents spin up a Chromium instance, navigate to a URL, wait for JavaScript to render, parse the DOM, and hope the layout hasn't changed since the last time someone updated the adapter. It's slow, it's brittle, and it fails silently.",
      uadpSolvesThisAtThe: "UADP solves this at the protocol level. Instead of agents reading pages, services expose data. Instead of scraping, agents query. Instead of layout-dependent parsing, agents receive typed schema objects.",
      uadpIn60Seconds: "UADP in 60 seconds",
      whatTheProtocolDefines: "What the protocol defines",
      autodiscoveryWellKnownUadpJson: "Autodiscovery — <code class=\"@c9\">/.well-known/uadp.json</code>",
      anyServiceThatSupportsUadp: "Any service that supports UADP publishes a manifest at a well-known path. Astral fetches this on first contact. No manual configuration required.",
      schemaRegistry10Categories52: "Schema registry — 10 categories, 52 types",
      everyUadpObjectCarriesGuaranteed: "Every UADP object carries guaranteed base fields: <code class=\"@c10\">uadp_type</code>, <code class=\"@c10\">id</code>, <code class=\"@c10\">ts</code>, <code class=\"@c10\">label</code>, <code class=\"@c10\">ext</code>. Service-specific fields live in <code class=\"@c10\">ext.*</code> namespaces.",
      aiHintsContextForAgents: "ai_hints — context for agents, not users",
      uadpManifestsAndResponsesInclude: "UADP manifests and responses include an <code class=\"@c10\">ai_hints</code> field — free-form guidance written for the agent, not displayed to the user. Hints describe how to paginate, what actions are common, what data is stale, and what the agent should prioritize.",
      whyAgentsNeedAProtocol: "Why agents need a protocol",
      theHistoryOfTheWeb: "The history of the web is a history of protocols: HTTP for transport, HTML for documents, CSS for style. Each protocol solved a coordination problem — it gave publishers and browsers a shared contract so either side could evolve independently.",
      theAgenticWebNeedsThe: "The agentic web needs the same thing. Without UADP, every AI agent team builds its own scraping layer for every service, and those layers break every time a service updates its layout. With UADP, services expose a stable API, agents consume a typed schema, and both sides can evolve independently.",
      thisIsTheSameBet: "This is the same bet the web made in 1994: standardize the protocol, let the ecosystem grow on top. UADP is that bet for agents. Explore the spec and implementation at <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Frequently asked questions",
      relatedPages: "Related pages",
      talkToAnAgentThat: "Read the spec, then try Astral",
      astralSAgentWorksOn: "Astral includes a UADP client that discovers service manifests and reads their schema types. Read the specification, then download the browser.",
      downloadAstral: "Download Astral",
      readTheSpec: "Read the spec",
    },
    data: {
      list1: [
        {
          title: "Autodiscovery",
          body: "A service publishes /.well-known/uadp.json. Astral finds it, parses the manifest, and knows what data is available — before the agent asks anything.",
        },
        {
          title: "Typed schema",
          body: "52 canonical types across 10 categories. Every uadp:transaction has the same guaranteed fields. Agents don't adapt per-service — they read the schema.",
        },
      ],
      list2: [
        {
          label: "What is an agentic browser?",
        },
        {
          label: "The Agentic Web Manifesto",
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: "Page not found | Astral",
      thisPageDoesNotExist: "This page does not exist.",
      nothingHere: "Nothing here.",
      thePageYouAskedFor: "The page you asked for does not exist, or it moved.",
      backToTheHomePage: "Back to the home page",
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Is Astral a replacement for Arc?",
          acceptedAnswer: {
            text: "Not directly. Arc redesigned how people browse; Astral is built so AI agents and you work in the same real tabs. You can run both side by side.",
          },
        },
        {
          name: "Can I run Astral alongside Arc?",
          acceptedAnswer: {
            text: "Yes. Astral is a native Tauri 2 desktop application and runs alongside Arc, Chrome or any other browser. Use Arc for its Spaces and command bar; use Astral when you want an AI agent to work in your tabs.",
          },
        },
        {
          name: "Does Astral have a visual browsing interface like Arc?",
          acceptedAnswer: {
            text: "Yes. Astral has real tabs and renders ordinary web pages, with a chat panel, bookmarks and a DevTools drawer. It does not have Arc's Spaces or Easels.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral vs Arc: The Agentic Alternative to the Arc Browser",
      arcReimaginedBrowsingForHumans: "Arc reimagined browsing for humans. Astral is a browser where AI agents work in the same tabs you do. See how they compare.",
      breadcrumb: "Breadcrumb",
      astral: "Astral",
      vsArc: "vs Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparison &middot; Agentic Browser vs Arc",
      astralVsArcTheAgentic2: "Astral vs Arc:<br /> <span class=\"@c6\"> The Agentic Alternative to the Arc Browser </span>",
      arcIsGenuinelyBeautifulThe: "Arc is genuinely beautiful. The Browser Company set a new standard for what a browser could look and feel like — Spaces, Easels, Little Arc, command bar. It is the most thoughtful browser UX in years, and we mean that sincerely.",
      astralIsTheNextStep: "Astral asks a different question: what if your AI agent worked in the same real tabs you do? Coding agents connect over MCP and you watch every action, and services can describe their data to agents through the open <a href=\"/uadp\" class=\"@c3\">UADP protocol</a>. Read what an <a href=\"/agentic-browser\" class=\"@c3\">agentic browser</a> is.",
      sideBySideAgenticAlternative: "Side-by-side: Agentic alternative vs Arc browser",
      dimension: "Dimension",
      agentic: "(agentic)",
      arc: "Arc",
      ifYouLovedArcYou: "If you loved Arc, you will love Astral",
      arcUsersTendToShare: "Arc users tend to share a certain disposition: they want their computer to work intelligently, not just render pages. Astral takes that instinct to its logical conclusion.",
      frequentlyAskedQuestions: "Frequently asked questions",
      whatIsAnAgenticBrowser: "What is an agentic browser?",
      aboutUadp: "About UADP",
      astralVsChrome: "Astral vs Chrome",
      astralVsDia: "Astral vs Dia",
      takeTheNextStepBeyond: "Take the next step beyond Arc",
      downloadAstralAndSeeWhat: "Download Astral and see what it is like to share your tabs with an AI agent.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          feature: "Philosophy",
          astral: "A browser you share with AI agents: real tabs, with an agent working alongside you",
          arc: "Beautiful browsing — reimagined tabs, spaces, and command bar",
        },
        {
          feature: "Tabs",
          astral: "Real tabs; your agent works in the tabs you share with it",
          arc: "Spaces, pinned tabs, and auto-archive",
        },
        {
          feature: "AI integration",
          astral: "Agents connect over MCP and work in real tabs; chat Browse mode runs on your own model key",
          arc: "Arc Max AI features (summaries, question-answering) as add-ons",
        },
        {
          feature: "Privacy",
          astral: "Local-first: bookmarks and passwords on your device, secrets in the OS keychain",
          arc: "Cloud-synced via The Browser Company servers",
        },
        {
          feature: "Open protocol",
          astral: "Yes — UADP is an open spec anyone can implement",
          arc: "No open protocol; proprietary sync and AI layer",
        },
      ],
      list2: [
        {
          title: "You want AI to do more",
          body: "Arc Max adds AI features to a browser. In Astral, your own coding agent connects to the browser and works in the same tabs you see.",
        },
        {
          title: "You care about privacy",
          body: "If Arc's cloud sync ever felt like a compromise, Astral keeps bookmarks and passwords on your device and secrets in the OS keychain.",
        },
      ],
      list3: [
        {
          q: "Is Astral a replacement for Arc?",
          a: "Not directly. Arc redesigned how people browse; Astral is built so AI agents and you work in the same real tabs. You can run both side by side.",
        },
        {
          q: "Can I run Astral alongside Arc?",
          a: "Yes. Astral is a native Tauri 2 desktop application and runs alongside Arc, Chrome or any other browser. Use Arc for its Spaces and command bar; use Astral when you want an AI agent to work in your tabs.",
        },
        {
          q: "Does Astral have a visual browsing interface like Arc?",
          a: "Yes. Astral has real tabs and renders ordinary web pages, with a chat panel, bookmarks and a DevTools drawer. It does not have Arc's Spaces or Easels.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Does Astral replace Chrome?",
          acceptedAnswer: {
            text: "Not entirely — at least not yet. Chrome has a rich extension ecosystem and is the browser most sites are tested against. Astral is a complementary browser for working with AI agents: building and testing web apps with a coding agent, and chatting with the page you are on.",
          },
        },
        {
          name: "Can I use both Astral and Chrome at the same time?",
          acceptedAnswer: {
            text: "Absolutely. Astral runs as a native desktop app (Tauri 2) alongside any browser you already have. Use Chrome for extensions and your everyday accounts; use Astral when you want a coding agent to drive and test your app in a tab you can watch.",
          },
        },
        {
          name: "Does Astral support Chrome extensions?",
          acceptedAnswer: {
            text: "No — Astral does not run Chrome extensions. Capabilities are added through local app plugins instead. If you rely on a specific extension, keep using Chrome for that.",
          },
        },
        {
          name: "Is Astral available on Windows, Mac, and Linux?",
          acceptedAnswer: {
            text: "Yes. Astral is built with Tauri 2 and targets macOS, Windows, and Linux from a single codebase. Desktop installers are in pre-alpha, and Windows has not been verified on a real machine yet.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral vs Chrome: An Agentic Browser vs a Traditional One",
      chromeRendersPagesForHumans: "Chrome renders pages for humans. Astral lets AI agents work in the same real tabs you do. Compare the two and see when each wins.",
      breadcrumb: "Breadcrumb",
      astral: "Astral",
      vsChrome: "vs Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparison &middot; Agentic Browser vs Chrome",
      astralVsChromeWhyAn2: "Astral vs Chrome:<br /> <span class=\"@c6\"> Why an Agentic Browser Beats a Traditional One </span>",
      chromeIsAMasterpieceOf: "Chrome is a masterpiece of rendering-engine engineering — it turns raw HTML into pixels for human eyes. Astral is a different kind of browser: real tabs that you and your AI agents share. Coding agents connect over MCP and work in the tabs you see, and services can describe their data to agents through the open <a href=\"/uadp\" class=\"@c3\">UADP protocol</a>.",
      theAgenticBrowserVsChrome: "The agentic browser vs Chrome debate is not about which renders a page faster. It is about whether your agent works in a hidden automation session or in the same tabs you see.",
      sideBySideAgenticBrowser: "Side-by-side: Agentic browser vs Chrome",
      feature: "Feature",
      agenticBrowser: "(agentic browser)",
      chrome: "Chrome",
      whenChromeStillWins: "When Chrome still wins",
      astralIsComplementaryToChrome: "Astral is complementary to Chrome, not a drop-in replacement. Be honest about the limits.",
      whenAstralWins: "When Astral wins",
      agenticWorkflowsWhereYouWant: "Building and checking web apps together with a coding agent.",
      frequentlyAskedQuestions: "Frequently asked questions",
      whatIsAnAgenticBrowser: "What is an agentic browser?",
      aboutUadp: "About UADP",
      astralVsArc: "Astral vs Arc",
      astralVsDia: "Astral vs Dia",
      readyToBrowseWithAn: "Ready to browse with an agent?",
      downloadAstralTalkToAn: "Download Astral, connect your coding agent and see the difference for yourself.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          feature: "Primary interface",
          astral: "Real tabs, plus a chat that can browse for you and an MCP server for your coding agent",
          chrome: "Visual — click, scroll, type in web pages",
        },
        {
          feature: "Data access",
          astral: "Renders ordinary web pages; services that publish UADP can also return structured JSON",
          chrome: "Renders HTML; no structured data layer",
        },
        {
          feature: "Privacy model",
          astral: "Local-first: bookmarks and passwords on your device, secrets in the OS keychain",
          chrome: "Cloud-synced profile, cookies, third-party tracking",
        },
        {
          feature: "Extensions",
          astral: "Local app plugins; Chrome extensions are not supported",
          chrome: "Rich extension ecosystem (Manifest V3)",
        },
        {
          feature: "AI integration",
          astral: "Agent-ready: an MCP server and a chat Browse mode",
          chrome: "AI bolt-on (Gemini Nano, optional)",
        },
        {
          feature: "Works with your agent",
          astral: "Yes — built for agent-driven workflows end-to-end",
          chrome: "Partial — agents can drive via CDP, not native",
        },
      ],
      list2: [
        {
          title: "Chrome extensions",
          body: "Astral does not run Chrome extensions. If you rely on one, keep using Chrome for that.",
        },
        {
          title: "DRM streaming",
          body: "Services that need Widevine DRM cannot play inside Astral. Use Chrome for those.",
        },
        {
          title: "DevTools & web development",
          body: "Chrome DevTools remain the gold standard for frontend debugging. If you are building or inspecting a web page, Chrome is the right tool.",
        },
      ],
      list3: [
        {
          title: "Building with a coding agent",
          body: "Connect Claude Code, Cursor or VS Code over MCP. The agent drives the tab in front of you while you watch.",
        },
        {
          title: "Keeping the test",
          body: "Turn a working flow into a saved test with step reports and screenshots, and replay it in CI with astral-test.",
        },
        {
          title: "Debugging together",
          body: "Network, console, an Error Inbox and page performance, shared with your agent.",
        },
      ],
      list4: [
        {
          q: "Does Astral replace Chrome?",
          a: "Not entirely — at least not yet. Chrome has a rich extension ecosystem and is the browser most sites are tested against. Astral is a complementary browser for working with AI agents: building and testing web apps with a coding agent, and chatting with the page you are on.",
        },
        {
          q: "Can I use both Astral and Chrome at the same time?",
          a: "Absolutely. Astral runs as a native desktop app (Tauri 2) alongside any browser you already have. Use Chrome for extensions and your everyday accounts; use Astral when you want a coding agent to drive and test your app in a tab you can watch.",
        },
        {
          q: "Does Astral support Chrome extensions?",
          a: "No — Astral does not run Chrome extensions. Capabilities are added through local app plugins instead. If you rely on a specific extension, keep using Chrome for that.",
        },
        {
          q: "Is Astral available on Windows, Mac, and Linux?",
          a: "Yes. Astral is built with Tauri 2 and targets macOS, Windows, and Linux from a single codebase. Desktop installers are in pre-alpha, and Windows has not been verified on a real machine yet.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "How is Astral different from Dia?",
          acceptedAnswer: {
            text: "Both put AI at the centre of the browser experience. Astral lets external agents such as Claude Code connect over MCP and work in the same tabs you see, and it follows UADP, an open protocol for structured data. Credentials stay in your OS keychain. Dia wraps an AI layer around a conventional browser with a proprietary approach.",
          },
        },
        {
          name: "Is Astral open source?",
          acceptedAnswer: {
            text: "No. Astral is a free download, but its source code is not public. What is open is the protocol: the UADP specification is published on GitHub under the MIT license, so any service can implement it and any agent can consume it. We believe open protocols are essential for an agentic web.",
          },
        },
        {
          name: "What does local-first mean for Astral?",
          acceptedAnswer: {
            text: "Local-first means your bookmarks, passwords and saved tests live on your device, and secrets such as credentials and your own model keys stay in the OS keychain. Astral does not sync across devices yet.",
          },
        },
        {
          name: "Can Astral access services that don't support UADP?",
          acceptedAnswer: {
            text: "Yes. Astral renders ordinary web pages in real tabs, so you can visit any site. Services that speak UADP additionally return structured data that agents read directly.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral vs Dia: An Open-Protocol Agentic Browser Alternative",
      diaIsTheBrowserCompany: "Dia is The Browser Company's AI browser. Astral is a local-first agentic browser where AI agents work in your real tabs. Compare approach, privacy and protocol.",
      breadcrumb: "Breadcrumb",
      astral: "Astral",
      vsDia: "vs Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparison &middot; Astral vs Dia Browser",
      astralVsDiaAnOpen2: "Astral vs Dia:<br /> <span class=\"@c6\"> An Open-Protocol Agentic Browser Alternative </span>",
      diaIsTheBrowserCompany2: "Dia is The Browser Company's answer to the AI browser moment — and it is an interesting one. Taking the heritage of Arc and layering an AI-native experience on top of a browser engine is a reasonable approach. We respect the ambition.",
      astralStartsFromADifferent: "Astral starts from a different premise: your AI agent should work in the same real tabs you do, with you watching. Coding agents connect over MCP, and services can describe their data to agents through an open protocol called <a href=\"/uadp\" class=\"@c3\">UADP</a>. Local-first, and built for the <a href=\"/agentic-browser\" class=\"@c3\">agentic web</a>.",
      astralVsDiaOpenProtocol: "Astral vs Dia: open protocol meets AI browser",
      dimension: "Dimension",
      openProtocolLocalFirst: "(open protocol, local-first)",
      dia: "Dia",
      whatMakesAstralDifferent: "What makes Astral different",
      threeArchitecturalDecisionsSetAstral: "Three architectural decisions set Astral apart from any AI-browser approach.",
      frequentlyAskedQuestions: "Frequently asked questions",
      whatIsAnAgenticBrowser: "What is an agentic browser?",
      aboutUadp: "About UADP",
      astralVsChrome: "Astral vs Chrome",
      astralVsArc: "Astral vs Arc",
      tryTheOpenProtocolAgentic: "Try the open-protocol agentic alternative",
      experienceWhatLocalFirstOpen: "Try local-first browsing where your AI agent works in the same tabs you do. Free download, no account needed.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          feature: "Model",
          astral: "Real browser tabs shared with AI agents over MCP",
          dia: "AI-augmented browser — browser engine with an AI layer on top",
        },
        {
          feature: "Protocol",
          astral: "Open UADP — structured JSON, autodiscovery via /.well-known/uadp.json",
          dia: "Proprietary AI layer over standard HTTP / HTML",
        },
        {
          feature: "Privacy / local-first",
          astral: "Local-first: bookmarks and passwords in a local database, secrets in the OS keychain",
          dia: "Cloud-backed AI features; data processed server-side",
        },
        {
          feature: "Agent access",
          astral: "An MCP server: Claude Code, Cursor, VS Code or any MCP client drives tabs and runs tests",
          dia: "An AI sidebar inside the browser",
        },
        {
          feature: "Open protocol",
          astral: "UADP spec published on GitHub (MIT); the Astral app is a free download",
          dia: "Proprietary product; no published protocol spec",
        },
      ],
      list2: [
        {
          title: "Open UADP protocol",
          body: "UADP is not a product — it is a specification. Services publish a /.well-known/uadp.json manifest, agents discover it automatically, and the data comes back as structured JSON schema types. No HTML parsing, no fragile scraping. Any developer can implement UADP.",
          link: {
            label: "Read the spec",
          },
        },
        {
          title: "Agents in your real tabs",
          body: "Connect Claude Code, Cursor, VS Code or any MCP client. The agent drives the tab you are looking at, within permissions you set, and every call is logged.",
        },
        {
          title: "Secrets stay local",
          body: "Credentials and your own model keys live in the OS keychain. Tests name a credential and Astral types it, so the agent never sees it.",
        },
      ],
      list3: [
        {
          q: "How is Astral different from Dia?",
          a: "Both put AI at the centre of the browser experience. Astral lets external agents such as Claude Code connect over MCP and work in the same tabs you see, and it follows UADP, an open protocol for structured data. Credentials stay in your OS keychain. Dia wraps an AI layer around a conventional browser with a proprietary approach.",
        },
        {
          q: "Is Astral open source?",
          a: "No. Astral is a free download, but its source code is not public. What is open is the protocol: the UADP specification is published on GitHub under the MIT license, so any service can implement it and any agent can consume it. We believe open protocols are essential for an agentic web.",
        },
        {
          q: "What does local-first mean for Astral?",
          a: "Local-first means your bookmarks, passwords and saved tests live on your device, and secrets such as credentials and your own model keys stay in the OS keychain. Astral does not sync across devices yet.",
        },
        {
          q: "Can Astral access services that don't support UADP?",
          a: "Yes. Astral renders ordinary web pages in real tabs, so you can visit any site. Services that speak UADP additionally return structured data that agents read directly.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: "Your agent, your tabs",
        body: "Connect Claude Code, Cursor, VS Code or any MCP client in one click. Agents read compact page snapshots and click, type and navigate in the real tabs you see, as trusted native input.",
      },
      {
        title: "Test runs with evidence",
        body: "astral.test, step and expect produce a report per step: screenshots with the click drawn on them, network and console evidence, page performance and an optional video of the run.",
      },
      {
        title: "Saved, reproducible tests",
        body: "Tests live in .astral/tests in your repo, linked to the ticket they verify. The agent opens one in Astral; you press ▶ Play and watch it in slow motion, pause or go step by step.",
      },
      {
        title: "Credentials stay in the keychain",
        body: "Scripts refer to a credential by name. Astral types the secret itself, only on the project's own origins, and masks it in every result, report and log. The agent never sees it.",
      },
      {
        title: "DevTools shared with your agent",
        body: "Network, console, an Error Inbox that groups failures and links them to the click that caused them, and page performance with web vitals. It persists across reloads, and agents read the same data.",
      },
      {
        title: "You stay in control",
        body: "Choose which panels an agent may see, switch tool groups on and off, and follow every call in a live activity feed and an audit log.",
      },
    ],
    t: {
      mcpServerMacosAndLinux: "MCP server · macOS and Linux",
      builtForAgenticDevelopment: "Built for agentic development",
      astralIsAnMcpServer: "Astral is an MCP server for testing the pages you build. Your coding agent drives the tab in front of you, and you see exactly what it does.",
      connectInOneLine: "Connect in one line",
      turnOnDeveloperModeThen: "Turn on Developer mode, then use the one-click setup in Settings &rarr; Developer, or paste the command it shows into your terminal.",
      terminal: "Terminal",
      commandThatAddsAstralAs: "Command that adds Astral as an MCP server to Claude Code on macOS",
      thePathIsWhereMacos: "The path is where macOS installs Astral; Settings shows the exact command for your install. Developer mode is verified on macOS and Linux, and implemented but not yet verified on Windows. Cursor, VS Code, Claude Desktop and Windsurf get the same one-click setup.",
      aTestYourAgentCan: "A test your agent can write — and you can replay",
      checkoutAstralJs: "checkout.astral.js",
      credentialShopDemoIsA: "<code class=\"@c11\">credential: 'shop.demo'</code> is a name from <code class=\"@c11\">.astral/config.json</code>; the password itself comes from the OS keychain and shows as ••••••.",
    },
  },
  bookmarks: {
    points: [
      "☆ in the address bar, or ⌘D / Ctrl+D, saves the page; ★ lets you rename it or move it to a folder.",
      "A Bookmarks section in the Workspace sidebar, with folders and search that ignores case and accents.",
      "Imports keep the folder structure, skip what you already have, and never write to the other browser's files.",
      "Export everything as a standard bookmarks HTML file whenever you want.",
    ],
    t: {
      localNoAccount: "Local · no account",
      bookmarksThatStayOnYour: "Bookmarks that stay on your device",
      bringYourBookmarksWithYou: "Bring your bookmarks with you in one click. They are stored in a local database on your machine: no account, no server, nothing leaves the device.",
      importFrom: "Import from",
      completeOnMacosWhereSome: "Complete on macOS, where some browsers' data needs Full Disk Access (or an HTML export); best effort on Windows and Linux.",
      htmlFile: "HTML file",
    },
  },
  chatBrowse: {
    points: [
      "Turn on Browse in the chat composer and the chat can open, read and click through a tab.",
      "Every step shows live in the conversation, and Stop is always one click away.",
      "It asks before it submits, pays or deletes anything. Saved passwords never reach the model.",
      "Runs with your own model key: page content goes only to the provider you choose.",
    ],
    t: {
      previewBringYourOwnKey: "Preview · bring your own key",
      aChatThatCanUse: "A chat that can use the browser",
      noCodingAgentNeededAsk: "No coding agent needed. Ask Astral's chat to look something up or try a flow on a site, and it works in a real tab while you watch.",
    },
  },
  devToolsPerf: {
    vitals: [
      {
        name: "TTFB",
      },
      {
        name: "FCP",
      },
      {
        name: "LCP",
      },
      {
        name: "INP",
      },
      {
        name: "CLS",
      },
    ],
    points: [
      {
        title: "Measured where the page cannot touch it",
        body: "The collector runs in an isolated world, so the page cannot see or fake it. Load phases, FCP, LCP and its element, INP, and resources by type and weight, for every document a tab shows.",
      },
      {
        title: "Honest gaps",
        body: "What the engine cannot measure says not available, and what has not happened yet says waiting. Never a 0.",
      },
      {
        title: "Did it get slower?",
        body: "The last loads of each page are kept while Astral is open, with every metric compared against their median: better, same or worse.",
      },
      {
        title: "Same numbers for the agent and the report",
        body: "Agents call page_performance; test reports include a performance table for every navigation of the run.",
      },
      {
        title: "The agent can show you",
        body: "With devtools_show, an agent opens the DevTools drawer on Issues, Network, Console or Performance, or on one request's timings, while it explains what it found.",
      },
    ],
    t: {
      devtoolsPerformance: "DevTools · performance",
      webVitalsYouAndYour: "Web Vitals you and your agent both read",
      thePerformanceTabOfThe: "The Performance tab of the DevTools drawer rates every load green, amber or red, explains the slow part in a sentence, and draws the load timeline.",
      ratingThresholdsForEachMetric: "Rating thresholds for each metric",
      metric: "Metric",
      good: "Good",
      poor: "Poor",
      theWebVitalsThresholdsOn: "The web-vitals thresholds. On macOS and Linux the WebKit engines do not report CLS, long tasks or JavaScript memory, so those read \"not available\".",
    },
  },
  docsSection: {
    topics: [
      {
        title: "Getting started",
        text: "Install Astral, turn on Developer mode and make your first call from an agent.",
      },
      {
        title: "Connect your agent",
        text: "One command for Claude Code, Codex, VS Code, Cursor, Windsurf and more, or a manual config.",
      },
      {
        title: "Tool reference",
        text: "Every MCP tool, by permission group, with each parameter's type. Generated from the server itself.",
      },
      {
        title: "Saved tests",
        text: "Keep a tested flow in your repository, with environments and credentials in the system keychain.",
      },
      {
        title: "Run in CI",
        text: "Replay saved tests with astral-test, with exit codes, JUnit and NDJSON output.",
      },
    ],
    t: {
      documentation: "Documentation",
      docs: "Docs",
      fromTheFirstInstallTo: "From the first install to a test running in CI: how to connect your agent, what it can call, and how to keep what it tests.",
      readTheDocs: "Read the docs",
      alsoIn: "Also in",
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: "<span class=\"@c12\"></span> Pre-alpha · v0.2",
      downloadAstral: "Download Astral",
      nativeDesktopBuildsForMacos: "Native desktop builds for macOS, Windows, and Linux. Free download, runs locally — credentials stay in your OS keychain.",
      astralDesktop: "Astral desktop",
      unsignedBuildInstallAtYour: "Unsigned build · install at your own decision",
      astralIsInPreAlpha: "Astral is in pre-alpha and ships <strong class=\"@c13\">without code-signing certificates</strong> from Apple or Microsoft. macOS Gatekeeper and Windows SmartScreen <strong class=\"@c13\">will warn you</strong> when you try to open the installer. By downloading, you accept that you are installing software that has not been notarized by an OS vendor. We will introduce signing once the project exits pre-alpha.",
      howToBypassTheOs: "How to bypass the OS warning",
      macos: "macOS",
      macosAttachesAComApple: "macOS attaches a <code class=\"@c14\">com.apple.quarantine</code> flag to every file your browser downloads. Gatekeeper blocks the app until the flag is removed — even if you allowed apps from anywhere in System Settings.",
      ifYouAlreadyMovedAstral: "<strong class=\"@c13\">If you already moved Astral to Applications</strong> and it refuses to open (\"damaged\" / \"cannot be verified\"), run:",
      thenDoubleClickAstralAlternative: "Then double-click Astral. Alternative: clean the <code class=\"@c14\">.dmg</code> <em>before</em> mounting it:",
      windows: "Windows",
      whenSmartscreenSaysWindowsProtected: "When SmartScreen says <em>\"Windows protected your PC\"</em>, click <strong class=\"@c13\">More info</strong> → <strong class=\"@c13\">Run anyway</strong>.",
      linux: "Linux",
      makeTheAppimageExecutableAnd: "Make the AppImage executable and run it:",
      orInstallTheDebOn: "Or install the <code class=\"@c14\">.deb</code> on Debian/Ubuntu:",
      developerToolsAvailability: "Developer tools & availability",
      developerTools: "Developer tools",
      theCiRunnerIsPublished: "The CI runner is published. The MCP bridge has no download of its own: it ships inside each desktop installer. The editor extension and the Claude Code plugin are not published yet and are listed so you know what is coming; nothing below is a dead link.",
      onceItIsPublished: "Once it is published",
      opensInANewTab: "(opens in a new tab)",
      comingSoon: "Coming soon",
    },
  },
  editorIntegrations: {
    setupFacts: [
      "Merges into the existing file and keeps every other server and key",
      "Backs the file up before changing it; running it twice changes nothing",
      "Writes only the binary path: no tokens, no secrets",
      "--dry-run shows the diff, --instructions adds Astral's section to AGENTS.md",
    ],
    extensionPoints: [
      "Saved tests and collections in the Test Explorer, run through astral-test",
      "Failures land on the line of the step that failed, with expected and actual as a diff",
      "▶ Run and ▶ Open in Astral above every test file",
      "Never sends a non-readOnly test to a protected environment",
    ],
    t: {
      mcpExtensionsPlugins: "MCP · extensions · plugins",
      worksWithYourEditorAnd: "Works with your editor and agent",
      oneCommandRegistersAstralS: "One command registers Astral's MCP server with the client you already use, and your agent gets a short guide on how to test with it.",
      astralMcpSetupClientX: "astral-mcp setup --client &lt;x&gt;",
      astralMcpSetupListShows: "<code class=\"@c11\">astral-mcp setup --list</code> shows every client and whether it is installed; <code class=\"@c11\">--client all-detected</code> sets up all of them.",
      vsCodeExtension: "VS Code extension",
      comingSoon: "Coming soon",
      visualStudioMarketplaceAndOpen: "Visual Studio Marketplace and Open VSX: Cursor, Windsurf, Antigravity, VSCodium",
      inVsCode1101: "In VS Code 1.101 and later it also registers the Astral MCP server for you.",
      claudeCodePlugin: "Claude Code plugin",
      theAstralTestingSkill: "The astral-testing skill",
      whenToReachForAstral: "When to reach for Astral, how to save, run and read tests, and the credential rules: never ask for or print a secret.",
      notPublishedYetOnceIt: "Not published yet. Once it is, two commands install it:",
      thePluginBringsTheSkill: "The plugin brings the skill; <code class=\"@c11\">astral-mcp setup --client claude-code</code> connects the server.",
      anyAgentThatReadsAgents: "Any agent that reads AGENTS.md",
      codexCursorAntigravityGeminiMd: "Codex, Cursor, Antigravity · GEMINI.md for Gemini CLI",
      instructionsAddsTheSameGuide: "<code class=\"@c13\">--instructions</code> adds the same guide, shorter, between <code class=\"@c13\">astral:begin</code> and <code class=\"@c13\">astral:end</code> markers. Running it again replaces the block instead of duplicating it.",
      jetbrainsPluginComing: "JetBrains <span class=\"@c15\">plugin coming</span>",
      todayClientJetbrainsPrintGives: "Today: <code class=\"@c11\">--client jetbrains --print</code> gives you the JSON for AI Assistant's MCP settings.",
    },
  },
  footer: {
    t: {
      astral: "Astral",
      astral2: "ASTRAL",
      theAgenticBrowserForThe: "The agentic browser for the agentic era.",
      by: "by",
      perseusoftPerseusoftTech: "PerseuSoft — perseusoft.tech",
      visitPerseusoftTech: "Visit perseusoft.tech",
      perseusoft: "PerseuSoft",
      product: "Product",
      forDevelopers: "For developers",
      docs: "Docs",
      savedTests: "Saved tests",
      runInCi: "Run in CI",
      editorsAndAgents: "Editors and agents",
      plugins: "Plugins",
      features: "Features",
      downloads: "Downloads",
      whyAstral: "Why Astral",
      protocol: "Protocol",
      uadp: "UADP",
      githubRepo: "GitHub repo",
      manifesto: "Manifesto",
      compare: "Compare",
      vsChrome: "vs Chrome",
      vsArc: "vs Arc",
      vsDia: "vs Dia",
      perseusoftAllRightsReserved: "PerseuSoft. All rights reserved.",
      builtWithTauriSolidJs: "Built with Tauri · Solid.js · UADP",
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: "ASTRAL / THE AGENTIC BROWSER",
      yourAgentYourBrowserThe: "Your agent.<br />Your browser.<br /><span>The same tabs.</span>",
      buildDebugAndTestAlongside: "Build, debug and test alongside your AI agent. Connect your coding tools to Astral, watch every action, and keep the tests worth running again.",
      downloadAstral: "Download Astral <span aria-hidden=\"true\">↓</span>",
      seeHowItWorks: "See how it works <span aria-hidden=\"true\">↗</span>",
      freePreAlphaMacosWindows: "Free · Pre-alpha · macOS, Windows & Linux<br />Developer tools are verified on macOS and Linux; Windows is not verified yet.",
      illustrativeWorkflowAnAgentChecks: "Illustrative workflow: an agent checks a local checkout page and saves a reusable test",
      astral: "Astral",
      sharedWorkspace: "Shared workspace",
      localhost3000Checkout: "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      yourLocalApp: "YOUR LOCAL APP",
      almostYours: "Almost yours.",
      a: "A",
      studioEssentials: "Studio essentials",
      sampleCheckout: "Sample checkout",
      subtotal: "Subtotal",
      shipping: "Shipping",
      free: "Free",
      placeOrder: "Place order <span aria-hidden=\"true\">↗</span>",
      agentChecksThisStep: "↖ Agent checks this step",
      agentActivity: "AGENT ACTIVITY",
      checkTheCheckoutFlowAnd: "“Check the checkout flow and save a test.”",
      openYourLocalApp: "Open your local app",
      inspectTheCheckout: "Inspect the checkout",
      verifyTheConfirmation: "Verify the confirmation",
      reusableTest: "✓ Reusable test",
      checkoutTestTs: "checkout.test.ts",
      youSeeThePageYour: "<span class=\"@c16\" aria-hidden=\"true\"></span> You see the page. Your agent sees the context.<span>Illustrative workflow</span>",
      mcpClientCompatibility: "MCP client compatibility",
      bringYourCodingAgent: "BRING YOUR CODING AGENT",
      claudeCode: "Claude Code",
      cursor: "Cursor",
      vsCode: "VS Code",
      anyMcpClient: "Any MCP client",
      connectionDetails: "Connection details ↗",
    },
  },
  howDifferent: {
    others: [
      {
        name: "Playwright MCP",
        body: "A mature way to let an agent drive Chromium, Firefox or WebKit through Playwright. It can save traces and video and generate Playwright code, and Playwright scales to large parallel suites.",
      },
      {
        name: "A browser extension",
        body: "Puts an agent inside the browser you already use, with your everyday profile and the sites you are signed in to. Nothing new to install beyond the extension.",
      },
    ],
    adds: [
      {
        title: "Evidence reports",
        body: "Each run's report has a screenshot per step with the click marked, plus that step's requests, console errors and performance.",
      },
      {
        title: "Token-free replay",
        body: "Saved tests replay from the script in your repo, with ▶ Play in the app or astral-test in CI. No model call per run.",
      },
      {
        title: "Protected environments",
        body: "Production can be marked protected, and then only tests saved as readOnly may run there.",
      },
      {
        title: "The same DevTools",
        body: "For the tabs you let it reach, the agent reads the same network, console, Error Inbox and performance data you see in the DevTools drawer.",
      },
      {
        title: "Keychain credentials",
        body: "Tests name a credential; Astral types it on the project's origins. The agent never receives the secret.",
      },
    ],
    t: {
      howIsAstralDifferentFrom: "How is Astral different from Playwright MCP or a browser extension?",
      bothAreGoodToolsAnd: "Both are good tools, and you can use them alongside Astral. Here is what each is built around.",
      whatAstralAdds: "What Astral adds",
    },
  },
  navigation: {
    t: {
      mainNavigation: "Main navigation",
      astral: "ASTRAL",
      developers: "Developers",
      features: "Features",
      whyAstral: "Why Astral",
      uadp: "UADP",
      docs: "Docs",
      downloads: "Downloads",
      openMenu: "Open menu",
      closeMenu: "Close menu",
      language: "Language",
      theme: "Theme",
      themeSystem: "System",
      themeLight: "Light",
      themeDark: "Dark",
    },
  },
  plugins: {
    types: [
      {
        name: "music",
      },
      {
        name: "video",
      },
      {
        name: "tasks",
      },
      {
        name: "notes",
      },
      {
        name: "messaging",
      },
      {
        name: "generic",
      },
    ],
    facts: [
      {
        title: "Pick a type, get the UI",
        body: "A plugin declares what it is. A music player gets a now-playing pill and a player panel with its queue and library; other types work today through generic action panels.",
      },
      {
        title: "Control it without switching apps",
        body: "Play, pause, skip or pick from the queue in Astral while the audio keeps playing in your app. Each plugin only gets the scopes you approved when pairing.",
      },
      {
        title: "Paired, local, scoped",
        body: "Plugins talk to Astral on 127.0.0.1 only. You pair each app with a 6-digit code, its token lives in the OS keychain, and every action lands in an audit log.",
      },
      {
        title: "No SDK to install",
        body: "The contract is HTTP, JSON and server-sent events. The Plugin SDK guide walks through it, with a mock plugin and a conformance suite to test against.",
      },
    ],
    t: {
      yourLocalAppsInsideAstral: "Your local apps, inside Astral",
      pluginsLetTheAppsAlready: "Plugins let the apps already running on your computer — a music player, a task list, your notes — show up in Astral while they're open.",
      pluginTypes: "Plugin types",
    },
  },
  productOverview: {
    benefits: [
      {
        title: "See what your agent sees.",
        body: "Work in real browser tabs. Inspect the same page, requests and console errors while your agent works.",
        label: "Explore the developer workflow",
      },
      {
        title: "Keep the test. Not just the chat.",
        body: "Save reproducible tests in your repo, with screenshots and step reports. Replay them without a model call for each run.",
        label: "Explore saved tests",
      },
      {
        title: "Keep credentials in the keychain.",
        body: "Tests reference a credential by name. Astral types it on the project’s origins without passing the secret to your agent.",
        label: "See what makes Astral different",
      },
    ],
    t: {
      lessHandoffMoreBuilding: "LESS HANDOFF. MORE BUILDING.",
      fromItShouldWorkTo: "From “it should work”<br />to seeing it work.",
      aBrowserBuiltForThe: "A browser built for the loop between you, your app and your coding agent.",
    },
  },
  provenTests: {
    points: [
      {
        title: "A report, not a claim",
        body: "Every run writes report.html and report.json: a screenshot per step with the click drawn on it, the network requests, console errors and Error Inbox groups of that step, performance per navigation, and an optional video.",
      },
      {
        title: "▶ Play replays without tokens",
        body: "A saved test is a script in .astral/tests, versioned with your repo and linked to its ticket. ▶ Play, test_run and the CI runner execute that script, not the model, so a replay spends no tokens and runs the same steps every time.",
      },
      {
        title: "Collections and environments",
        body: "Group tests into ordered collections and run them against local, staging or prod from .astral/config.json. Collections run in order, in one visible tab, and write a summary report with a link to each test.",
      },
      {
        title: "Production stays protected",
        body: "Mark an environment protected and only tests saved as readOnly may run there. Agents get a clear refusal, collections skip the rest with the reason, and the app asks before it runs anything on it.",
      },
      {
        title: "History at a glance",
        body: "Each replay is added to a local run history, kept on this machine and never in the repo. The Tests panel shows the latest runs per environment as green and red dots; agents read the same history with test_history.",
      },
      {
        title: "Watch it, or let the agent press Play",
        body: "By default the agent opens the test paused and you press ▶ Play: slow motion, pause, step by step. For demos it can start Play itself and open DevTools on the view it wants to show you. The run is labelled with the agent's name and you keep Pause, Step and Stop.",
      },
    ],
    t: {
      savedTestsMacosAndLinux: "Saved tests · macOS and Linux",
      testsYourAgentsCanProve: "Tests your agents can prove",
      whenAnAgentSaysA: "When an agent says a flow works, it hands you the run: what it did at every step, what the page answered, and a test you can replay yourself.",
      oneFileDescribesWhereTests: "One file describes where tests may run",
      environmentsCollectionsAndCredentialsLive: "Environments, collections and credentials live in <code class=\"@c14\">.astral/config.json</code>. A secret is never written there: it is a reference to the OS keychain, an <code class=\"@c13\">ASTRAL_TEST_*</code> variable or a git-ignored local file, and Astral refuses a password in plain text.",
      astralConfigJson: ".astral/config.json",
      exampleProjectConfigurationWithA: "Example project configuration with a protected prod environment and a smoke collection",
    },
  },
  runInCi: {
    stats: [
      {
        label: "one binary, no browser bundled",
      },
      {
        label: "engine start",
      },
      {
        label: "per test",
      },
      {
        label: "runner memory, plus the browser",
      },
    ],
    exitCodes: [
      {
        text: "every selected test passed",
      },
      {
        text: "a test failed: the app did not do what the test expects",
      },
      {
        text: "usage or config: unknown test, env or credential",
      },
      {
        text: "engine: no browser found, or it did not start",
      },
    ],
    t: {
      astralTestHeadlessRunner: "astral-test · headless runner",
      runThemInCi: "Run them in CI",
      astralTestRunsTheSame: "<code class=\"@c17\">astral-test</code> runs the same saved tests without opening Astral: in GitHub Actions, in GitLab, or inside your agent's loop. Same collections, same protected-environment rules.",
      measuredOnMacosWithChrome: "Measured on macOS with Chrome against a demo app. The browser's own memory is not included.",
      dropItIntoAWorkflow: "Drop it into a workflow",
      githubWorkflowsE2eYml: ".github/workflows/e2e.yml",
      junitForYourCiS: "JUnit for your CI's test view, and a <code class=\"@c11\">report.html</code> per test as an artifact. In CI, credentials come from <code class=\"@c11\">ASTRAL_TEST_*</code> secrets; the keychain stays in the app, and every resolved secret is masked in the output.",
      outputAnAgentCanAct: "Output an agent can act on",
      withReporterJsonOneJson: "With <code class=\"@c17\">--reporter json</code>, one JSON event per line: which step failed, what was expected, what the page showed, the URL, an excerpt of the page tree around the target, failing requests and console errors.",
      stdoutNdjson: "stdout · NDJSON",
      trimmedFromARealRun: "Trimmed from a real run (fields elided). Every line carries <code class=\"@c11\">type</code> and <code class=\"@c11\">schemaVersion</code>; <code class=\"@c11\">run_end</code> is always last.",
      exitCodes: "Exit codes",
      engineCdp: "--engine cdp",
      googleChromeChromiumOrMicrosoft: "Google Chrome, Chromium or Microsoft Edge already on the machine, or any browser you started with DevTools (<code class=\"@c13\">--cdp-url</code>). Full rendering, screenshots and video. Nothing is downloaded.",
      engineLiteExperimental: "--engine lite <span class=\"@c18\">experimental</span>",
      lightpandaOpensInANew: "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\"> (opens in a new tab)</span></a>, if you installed it: DOM and JavaScript without rendering, page trees instead of screenshots. Not verified or measured yet. Lightpanda is AGPL-3.0; astral-test only starts it as a separate process.",
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: "Where it runs",
        astral: "In the tab you are looking at, with a separate profile per project",
        classic: "In a separate browser, usually headless, started for each run",
      },
      {
        aspect: "Seeing what happened",
        astral: "Watch it live, or press ▶ Play to replay in slow motion, step by step",
        classic: "Traces, logs and videos you open after the run",
      },
      {
        aspect: "Credentials",
        astral: "OS keychain; Astral types them and the agent never sees them",
        classic: "Often environment variables or .env files the test process can read",
      },
      {
        aspect: "Debugging context",
        astral: "Network, console, Error Inbox and performance, shared with the agent",
        classic: "Whatever the test collects, read after the fact",
      },
      {
        aspect: "Best at",
        astral: "The daily loop: you and your agent building and checking a flow together",
        classic: "Large suites in CI, run in parallel across several browser engines",
      },
    ],
    t: {
      theSameTabNotA: "The same tab, not a hidden one",
      howAstralComparesWithClassic: "How Astral compares with classic headless automation.",
      astralComparedWithClassicHeadless: "Astral compared with classic headless browser automation",
      aspect: "Aspect",
      astral: "Astral",
      classicHeadlessAutomation: "Classic headless automation",
      astralDoesnTReplaceYour: "Astral doesn't replace your CI suite. Use it where you build and review flows with your agent; the same saved tests can then run headless in CI with <a href=\"#ci\" class=\"@c21\">astral-test</a>, next to the suites you already have.",
    },
  },
  layout: {
    defaultDescription: "Astral is an agentic browser: AI agents and you work in the same real tabs. Connect Claude Code, Cursor or any MCP client, save reproducible tests, and keep credentials in your keychain.",
    imageAlt: "Astral — The Agentic Browser",
    breadcrumbHome: "Home",
  },
  /** Rows and texts of the downloads UI. The per-item texts are keyed by the ids in `src/data/downloads.ts`. */
  downloads: {
    groups: {
      desktop: "Astral desktop",
      cli: "astral-test · CI runner",
      mcp: "MCP bridge",
      editor: "Editor extension",
      agent: "Agent plugin",
      engine: "Optional engine",
    },
    items: Object.fromEntries(DOWNLOADS.map((d) => [d.id, { label: d.label, note: d.note }])) as Record<string, { label: string; note: string }>,
    officialRepository: "Official repository",
    download: "Download",
    island: {
      copy: "Copy",
      copied: "Copied",
      copyCommand: "Copy command: {command}",
      commandCopied: "Command copied",
      downloadFor: "Download for {label}",
      pickPlatform: "Pick your platform:",
      firstOpenOn: "First open on {label}",
      everyPlatform: "every platform",
      comingSoon: "Coming soon",
      whyUnsigned: "Why it is unsigned, and the notes for every platform\u00a0\u2193",
      released: "Released {date}",
      manifestNotLive: "manifest not live yet",
      notes: {
        macos: {
          headline: "macOS flags every download with com.apple.quarantine, so Gatekeeper will refuse the first open. The build is unsigned, not broken.",
          commandLabel: "Run this before you open the .dmg",
          secondary: "Already moved it to Applications?",
        },
        windows: {
          headline: "SmartScreen will say \u201cWindows protected your PC\u201d. The installer carries no Microsoft signature, so Windows has nothing to check it against.",
          commandLabel: "On that dialog",
          clickPath: "More info \u2192 Run anyway",
        },
        linuxAppimage: {
          headline: "No OS warning on Linux. The AppImage only needs its executable bit.",
          commandLabel: "After downloading",
        },
        linuxDeb: {
          headline: "No OS warning on Linux. Install the package with dpkg.",
          commandLabel: "After downloading",
        },
        unknown: {
          headline: "Pre-alpha builds ship unsigned: macOS Gatekeeper and Windows SmartScreen will warn you the first time you open Astral. Pick a platform below and this note shows the exact command for it.",
        },
      },
    },
  },
};

/** Shape of every catalog: the English one is the reference. */
export type SiteStrings = typeof en;
