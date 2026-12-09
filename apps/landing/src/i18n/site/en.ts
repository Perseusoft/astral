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
            text: "UADP is an open protocol that lets AI agents access structured data from services — email, banking, shopping, social media — via signed JSON responses instead of HTML. It replaces web scraping with a consent-based, agent-native API layer.",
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
      astralIsTheAgenticBrowser: "Astral is the agentic browser for the agentic era. AI agents and you work in the same real browser tabs: connect Claude Code, Cursor or any MCP client, watch every click, save reproducible tests, and keep credentials in the OS keychain.",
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
        a: "An agentic browser replaces the traditional point-and-click interface with an AI agent that acts on your behalf. Instead of you navigating websites, the agent fetches data, fills forms, and orchestrates services — all through a conversational interface. Astral is the first browser built around this model.",
      },
      {
        q: "How is an agentic browser different from a regular AI chatbot?",
        a: "An AI chatbot answers questions using its training data. An agentic browser actually connects to live services — your email, bank, calendar, shopping history — using signed passkey tokens and the UADP protocol. It takes real actions, not just provides information.",
      },
      {
        q: "Is an agentic browser safe?",
        a: "Astral's security model is device-first: private keys never leave your hardware. Authentication uses WebAuthn passkeys backed by your device's Secure Enclave or TPM. The agent only acts on what you explicitly authorize, and all network calls are signed.",
      },
      {
        q: "Does Astral replace my current browser?",
        a: "Astral is a complement and eventual replacement for routine browsing tasks. For reading structured data from services you've connected — email, banking, social feeds — Astral is faster and more capable than any traditional browser.",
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
      anAgenticBrowserReplacesTabs: "An agentic browser replaces tabs and forms with an AI agent that accesses your data through structured protocols. Learn how Astral and UADP make agent-driven browsing real.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Pillar Guide &middot; Agentic Browsing",
      whatIsAn: "What is an",
      agenticBrowser: "Agentic Browser?",
      aNewCategoryOfSoftware: "A new category of software where an AI agent does the browsing for you — not by automating clicks, but by speaking directly to services through a structured protocol. This is agent-driven browsing.",
      theTraditionalBrowserIsDead: "The traditional browser is dead weight for AI",
      theWebBrowserWasDesigned: "The web browser was designed in 1991 for humans reading hyperlinked documents. It renders HTML, runs JavaScript, and paints pixels. That was the right design for 1994. It is the wrong design for 2026.",
      whenAnAiAgentTries: "When an AI agent tries to use a traditional browser, it's doing one of two things: either scraping the rendered HTML (fragile, breaks constantly, produces noise) or using a browser automation framework like Playwright (slow, resource-intensive, brittle). Neither approach is sustainable at scale.",
      theFundamentalMismatchIsThis: "The fundamental mismatch is this: agents don't need pixels. They need structured data. A traditional browser gives them a wall of HTML when all they need is a JSON object.",
      howAnAgenticBrowserIs: "How an agentic browser is different",
      anAiAgentBrowserDoesn: "An AI agent browser doesn't render HTML at all. It communicates with services through a protocol that returns structured data — typed, versioned, and ready for agents to act on. The result is an interface where you talk, and the agent handles everything else.",
      traditionalBrowser: "<span class=\"@c2\"></span> Traditional browser",
      youNavigateToEachService: "You navigate to each service manually",
      youFillOutFormsClick: "You fill out forms, click buttons",
      dataIsLockedInsideRendered: "Data is locked inside rendered HTML",
      aiMustScrapeOrAutomate: "AI must scrape or automate clicks",
      dozensOfTabsZeroMemory: "Dozens of tabs, zero memory",
      agenticBrowserAstral: "<span class=\"@c1\"></span> Agentic browser (Astral)",
      youTellTheAgentWhat: "You tell the agent what you want",
      agentFetchesFiltersAndActs: "Agent fetches, filters, and acts across services",
      dataArrivesAsTypedJson: "Data arrives as typed JSON via UADP",
      aiReadsStructuredObjectsNot: "AI reads structured objects, not HTML noise",
      oneInterfaceForEveryService: "One interface for every service you use",
      howAstralWorks: "How Astral works",
      astralSArchitectureHasFour: "Astral's architecture has four layers that work together to make agent-driven browsing possible:",
      whyUadpMatters: "Why UADP matters",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> is the contract between services and agents. Without a shared protocol, every agentic browser would implement its own scraping adapter for every website — a maintenance nightmare that makes agent-driven browsing fragile by definition.",
      uadpDefines52CanonicalSchema: "UADP defines 52 canonical schema types across 10 service categories: social posts, financial transactions, articles, calendar events, messages, products, and more. When a service speaks UADP, an agent can query it reliably, compare data across services, and take actions — all without reading a single line of HTML.",
      servicesThatDonTYet: "Services that don't yet support UADP are handled by scraping adapters that normalize HTML into UADP schema types. The agent always sees structured data. The protocol is open — <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explore it on GitHub</a>.",
      agenticBrowserVsAiChatbot: "Agentic browser vs AI chatbot",
      thisDistinctionMattersAnAi: "This distinction matters. An AI chatbot like ChatGPT or Claude.ai generates answers from its training data. It doesn't connect to your live bank account, your actual inbox, or your real calendar. It can't take actions in the world.",
      anAiFirstBrowserLike: "An AI-first browser like Astral is different. It authenticates to real services using your passkeys, fetches live data, and executes actions — send that email, pay that bill, place that order — on your behalf. The LLM is the reasoning layer, but the browser is the execution layer. Both are required.",
      theSimplestTestCanIt: "The simplest test: can it check your actual bank balance right now? An agentic browser can. A chatbot cannot.",
      frequentlyAskedQuestions: "Frequently asked questions",
      keepExploring: "Keep exploring",
      seeAgentDrivenBrowsingIn: "See agent-driven browsing in action",
      downloadAstralAndAskIts: "Download Astral and ask its agent to fetch data, compare services, or explain how UADP works.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          title: "You speak or type",
          body: "\"Show me my last three bank transactions over $200\" or \"Reply to all unread emails from my team.\" Natural language, not URLs.",
        },
        {
          title: "The agent plans",
          body: "Astral's agent runtime (Claude claude-sonnet-4-6 via Anthropic API) classifies your intent, determines which services to query, and plans the sequence of UADP calls.",
        },
        {
          title: "UADP fetches structured data",
          body: "The UADP client issues signed requests using your passkey token. Services return typed JSON — not HTML. The agent reads schema types like uadp:transaction or uadp:email directly.",
        },
        {
          title: "The UI renders from config",
          body: "ComponentConfig — serializable JSON you can customize by voice — tells the Solid.js render engine how to display the results. No hardcoded layouts, no per-site CSS.",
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
        {
          label: "Use case: Email",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Browsing is a chore, not a goal.",
        body: "Nobody wants to browse. People want to know their balance, send a message, track a package, read the news. The browser is the overhead between intention and result. Astral eliminates the overhead.",
      },
      {
        title: "Agents should not scrape what could be queried.",
        body: "Scraping HTML to extract data is the equivalent of reading a newspaper aloud to someone who wanted a single fact. If a service can expose structured data, it must. UADP is that contract.",
      },
      {
        title: "Centralize intent, not data.",
        body: "Your data stays where it is — on your bank's servers, your email provider, your calendar. What Astral centralizes is the interface: one conversation, one agent, every service. Centralization at the experience layer, not the storage layer.",
      },
      {
        title: "Your passkeys. Your device. Your keys.",
        body: "Private keys belong in hardware — your Secure Enclave, your TPM, your StrongBox. They never transit a network, never touch a server, never live in a database someone can breach. Authentication is a local operation. Everything else is just verification.",
      },
      {
        title: "The UI should render itself from a protocol, not be hand-coded per site.",
        body: "ComponentConfig is serializable JSON. The render engine reads it and produces your interface. You customize it by voice. It syncs across devices. No designer needed for every new service — the protocol specifies the shape, the config specifies the presentation.",
      },
      {
        title: "Agents need hints, not guesses.",
        body: "ai_hints is a first-class UADP field — machine-readable guidance written by service developers for the agents that consume their data. What's stale? What actions are common? What should the agent prioritize? These are protocol-level concerns, not afterthoughts.",
      },
      {
        title: "Open protocols beat closed gardens.",
        body: "The web won because HTTP and HTML were open. Email scaled because SMTP was open. UADP is open. Any service can implement it, any agent can consume it, any developer can extend it. A closed protocol for agentic data access would repeat every mistake the platform era already made.",
      },
      {
        title: "The browser of tomorrow doesn't show pages — it answers questions.",
        body: "A URL is a location. A question is an intent. Astral routes intents, not locations. When you ask \"what did I spend last month?\", the right answer is not a URL — it's a number, sourced, verified, and acted on if you say so.",
      },
      {
        title: "One inbox for all your services.",
        body: "Email, messages, notifications, transactions, social mentions — they all compete for your attention in separate apps with separate logins and separate notification systems. Astral aggregates them through UADP into a single stream your agent can triage, prioritize, and respond to on your behalf.",
      },
    ],
    articleJsonLd: {
      headline: "The Agentic Web Manifesto",
      description: "Nine theses on why the traditional browser is the wrong interface for an AI-first world, and what the agentic web should look like instead.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "The Agentic Web Manifesto — Astral",
      nineThesesOnWhyThe: "Nine theses on why the traditional browser is the wrong interface for an AI-first world, and what the agentic web should look like instead.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Published 2026-04-17 &middot; PerseuSoft",
      the: "The",
      agenticWebManifesto: "<span class=\"@c6\"> Agentic Web </span> <br />Manifesto",
      theWebWasDesignedFor: "The web was designed for humans reading HTML. Agents deserve better.",
      theseArenTPredictionsThey: "These aren't predictions. They're the design constraints we're building Astral around today. The agentic web isn't a feature of some distant future browser — it's a different kind of software, built on different assumptions, with a different protocol at its foundation.",
      ifYouThinkTheseConstraints: "If you think these constraints are right, read the <a href=\"/uadp\" class=\"@c4\">UADP protocol spec</a>, <a href=\"/#download\" class=\"@c7\">download Astral</a>, and build on top of it. The protocol is open. The browser is coming.",
      perseusoftApril2026: "&mdash; PerseuSoft, April 2026",
      readyToBrowseDifferently: "Ready to browse differently?",
      astralIsWhereTheManifesto: "Astral is where the manifesto becomes real. Talk to an agent. Connect services. See UADP in action.",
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
        q: "What happens if a service doesn't support UADP?",
        a: "Astral includes scraping adapters — YAML-configured normalizers that parse a service's HTML and map it to the appropriate UADP schema types. The agent always receives structured data, even from non-native UADP services. Native support is always preferable; adapters are the fallback.",
      },
      {
        q: "Is UADP open source?",
        a: "Yes. The protocol specification and reference implementation are available on GitHub at github.com/joseespana/uadp-protocol. Any service can implement UADP endpoints without licensing fees.",
      },
      {
        q: "How does authentication work with UADP?",
        a: "UADP uses passkey-signed tokens. When you authenticate, your device signs a challenge using a private key that never leaves the hardware (Secure Enclave, TPM, or StrongBox). The resulting token is attached to UADP requests. Services validate the token without ever seeing your credentials.",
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
      uadpIsTheOpenProtocol: "UADP is the open protocol that lets AI agents access service data as structured JSON instead of HTML. Learn how autodiscovery, schema types, and passkey tokens work.",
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
      gracefulDegradationScrapingAdapters: "Graceful degradation — scraping adapters",
      servicesThatDonTNatively: "Services that don't natively speak UADP are handled by scraping adapters: YAML-configured normalizers that extract data from HTML and map it to the appropriate schema types. The agent always receives a typed UADP object. Native UADP support is always preferred; adapters are the practical bridge while adoption grows.",
      whyAgentsNeedAProtocol: "Why agents need a protocol",
      theHistoryOfTheWeb: "The history of the web is a history of protocols: HTTP for transport, HTML for documents, CSS for style. Each protocol solved a coordination problem — it gave publishers and browsers a shared contract so either side could evolve independently.",
      theAgenticWebNeedsThe: "The agentic web needs the same thing. Without UADP, every AI agent team builds its own scraping layer for every service, and those layers break every time a service updates its layout. With UADP, services expose a stable API, agents consume a typed schema, and both sides can evolve independently.",
      thisIsTheSameBet: "This is the same bet the web made in 1994: standardize the protocol, let the ecosystem grow on top. UADP is that bet for agents. Explore the spec and implementation at <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Frequently asked questions",
      relatedPages: "Related pages",
      talkToAnAgentThat: "Talk to an agent that speaks UADP",
      astralSAgentWorksOn: "Astral's agent works on UADP-enabled data. Ask it anything about your connected services.",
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
        {
          title: "Signed tokens",
          body: "Requests are signed with your passkey. The service validates the signature. No passwords transit the network. Your private key never leaves your device.",
        },
      ],
      list2: [
        {
          label: "What is an agentic browser?",
        },
        {
          label: "Use case: Email",
        },
        {
          label: "Use case: Banking",
        },
        {
          label: "Use case: Shopping",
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
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Is my bank supported?",
          acceptedAnswer: {
            text: "Astral supports any bank that exposes a UADP manifest. For banks that don't yet support UADP natively, Astral uses scraping adapters that normalize account data into the same structured JSON schema. Major US, EU, and UK retail banks are covered in the adapter library.",
          },
        },
        {
          name: "Does Astral store my banking credentials?",
          acceptedAnswer: {
            text: "No. Astral uses WebAuthn passkeys per service — your banking credentials are never typed into Astral or stored on any server. Authentication tokens are scoped per action and expire after use. Your private key never leaves your device's Secure Enclave or TPM.",
          },
        },
        {
          name: "Can the agent move money without my approval?",
          acceptedAnswer: {
            text: "Never. Every outgoing transaction requires an explicit passkey confirmation from you. The agent proposes the transfer, shows you the exact amount, destination, and purpose — you approve with a biometric gesture or hardware key. There is no way to bypass this step.",
          },
        },
        {
          name: "What regulations apply to agentic banking?",
          acceptedAnswer: {
            text: "Astral operates as a read-and-act client on top of your existing bank accounts — similar to how Open Banking PSD2 clients work in the EU. Astral does not hold funds, issue cards, or provide financial services. Regulatory compliance is the responsibility of the underlying bank. Astral adds a privacy-preserving agent layer on top.",
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: "Agentic Banking — Your Finances, One Conversation Away | Astral",
      seeBalancesMoveMoneyCategorize: "See balances, move money, categorize transactions, pay bills — all through your Astral agent. Passkey-protected. Keys never leave your device. Unified across all your banks.",
      useCaseBanking: "<span class=\"@c8\"></span> Use Case &middot; Banking",
      agenticBankingYourFinancesOne2: "Agentic Banking &mdash; <span class=\"@c6\"> Your Finances, </span> One Conversation Away",
      seeBalancesMoveMoneyCategorize2: "See balances, move money, categorize transactions, pay bills. All through your agent. Passkey-protected. Keys never leave your device.",
      downloadAstral: "Download Astral",
      whyAstral: "Why Astral",
      whyBankingNeedsAnAgentic: "Why banking needs an agentic layer",
      theAverageHouseholdHasAccounts: "The average household has accounts at 3–5 financial institutions: a checking account at one bank, savings at another, a credit card from a third, an investment brokerage, and a pension provider. Checking your net worth means opening six different apps, logging in six times, and doing mental arithmetic across six different interfaces.",
      thatSBeforeYouTry: "That's before you try to act on any of it. Moving money between accounts requires navigating routing numbers, confirmation codes, and 3-step wizards. Spotting a suspicious charge means scrolling through hundreds of transactions across every institution. An agent that speaks to all your banks through UADP eliminates all of that friction.",
      whatYourAgentCanDo: "What your agent can do",
      securityModel: "Security model",
      exampleConversations: "Example conversations",
      whatDidISpendOn: "\"What did I spend on food this month?\"",
      youVeSpent487On: "You've spent $487 on food so far in April: $210 at restaurants, $195 at grocery stores, and $82 on delivery apps. That's 18% above your April average of $413. Want a breakdown by merchant?",
      move500ToMySavings: "\"Move $500 to my savings account.\"",
      transfer500FromChaseChecking: "Transfer $500 from Chase Checking (...4821) to Marcus Savings (...7703). Your checking balance after transfer: $2,143. Confirm with your passkey to proceed.",
      showMeAnythingSuspiciousFrom: "\"Show me anything suspicious from last week.\"",
      t2ItemsFlagged134: "2 items flagged: (1) $34.99 charge from \"CLDSTRG-PRO\" on Apr 14 — you have no matching subscription in your records. (2) A duplicate $12.00 charge from Spotify on Apr 15 — you were already billed on Apr 1. Want me to dispute both?",
      frequentlyAskedQuestions: "Frequently asked questions",
      exploreAstral: "Explore Astral",
    },
    data: {
      list1: [
        {
          title: "Unified balance view",
          body: "Ask \"what's my net worth right now?\" and get a single answer aggregated across checking, savings, credit cards, and investments.",
        },
        {
          title: "Detect recurring charges",
          body: "The agent identifies subscriptions you've forgotten about, duplicate charges, and price increases on recurring bills.",
        },
        {
          title: "Set savings rules",
          body: "\"Move 10% of every incoming paycheck to savings automatically.\" Rules are stored as UADP actions — auditable and revocable.",
        },
        {
          title: "Compare rates",
          body: "\"Is my savings account rate competitive?\" The agent pulls current rates across institutions and tells you if switching makes sense.",
        },
        {
          title: "Pay bills on instruction",
          body: "\"Pay my electricity bill\" — the agent locates the correct payee, proposes the amount from the latest invoice, and waits for your passkey confirmation.",
        },
        {
          title: "Passkey per transaction",
          body: "Every outgoing payment requires an explicit biometric or hardware key gesture. There is no way to move money without your active approval.",
        },
      ],
      list2: [
        {
          title: "WebAuthn passkey per transaction",
          body: "Every action that moves money triggers a WebAuthn ceremony. Your biometric (Face ID, fingerprint) or hardware key produces a cryptographic signature that authorizes the specific transaction amount and recipient.",
        },
        {
          title: "Cryptographic confirmation",
          body: "Transaction proposals are signed by the agent runtime before display. You are always approving a tamper-evident payload — what you see is exactly what gets executed.",
        },
        {
          title: "Tokens scoped per action",
          body: "UADP authentication tokens are scoped to a single action and expire immediately after use. A compromised token cannot be replayed or used to authorize a different transaction.",
        },
        {
          title: "No seed phrases in prompts",
          body: "Private keys live exclusively in your device's Secure Enclave, TPM, or StrongBox. They are never extracted, never pasted into a chat, and never transmitted across any network.",
        },
      ],
      list3: [
        {
          q: "Is my bank supported?",
          a: "Astral supports any bank that exposes a UADP manifest. For banks that don't yet support UADP natively, Astral uses scraping adapters that normalize account data into the same structured JSON schema. Major US, EU, and UK retail banks are covered in the adapter library.",
        },
        {
          q: "Does Astral store my banking credentials?",
          a: "No. Astral uses WebAuthn passkeys per service — your banking credentials are never typed into Astral or stored on any server. Authentication tokens are scoped per action and expire after use. Your private key never leaves your device's Secure Enclave or TPM.",
        },
        {
          q: "Can the agent move money without my approval?",
          a: "Never. Every outgoing transaction requires an explicit passkey confirmation from you. The agent proposes the transfer, shows you the exact amount, destination, and purpose — you approve with a biometric gesture or hardware key. There is no way to bypass this step.",
        },
        {
          q: "What regulations apply to agentic banking?",
          a: "Astral operates as a read-and-act client on top of your existing bank accounts — similar to how Open Banking PSD2 clients work in the EU. Astral does not hold funds, issue cards, or provide financial services. Regulatory compliance is the responsibility of the underlying bank. Astral adds a privacy-preserving agent layer on top.",
        },
      ],
      list4: [
        {
          label: "Why Astral",
        },
        {
          label: "UADP Protocol",
        },
        {
          label: "Email use case",
        },
        {
          label: "Shopping use case",
        },
      ],
    },
  },
  useCaseEmail: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Does it work with Gmail?",
          acceptedAnswer: {
            text: "Yes. Astral connects to Gmail, Outlook, and Fastmail today. Any provider that exposes a UADP manifest is supported natively. Non-UADP providers are accessed via Astral's scraping adapters, which normalize your inbox into structured data the agent can act on.",
          },
        },
        {
          name: "Is my email read by the AI provider?",
          acceptedAnswer: {
            text: "Only the content you explicitly ask about is sent to the LLM. Your private key never leaves your device, and Astral never sends your full inbox to any server. Prompts are scoped to the minimum context required to answer your request.",
          },
        },
        {
          name: "Can it send email on my behalf?",
          acceptedAnswer: {
            text: "Yes, with your confirmation. The agent drafts the reply and shows it to you before sending. You approve with a passkey gesture — no email leaves your account without an explicit confirmation step.",
          },
        },
        {
          name: "What if a provider doesn't support UADP?",
          acceptedAnswer: {
            text: "Astral falls back to its scraping adapter layer. YAML adapter definitions normalize HTML-based email clients into the same structured JSON schema the agent uses for UADP-native providers. The experience is identical from the agent's perspective.",
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: "AI Agent for Email — Stop Managing Your Inbox | Astral",
      astralSAiAgentReads: "Astral's AI agent reads, triages, drafts, and replies to your email across Gmail, Outlook, and Fastmail — all through one conversation. Passkey-protected. Local-first.",
      useCaseEmail: "<span class=\"@c1\"></span> Use Case &middot; Email",
      aiAgentForEmailStop2: "AI Agent for Email &mdash; <span class=\"@c6\"> Stop Managing Your Inbox, </span> Let Your Agent Do It",
      astralSAgentReadsTriages: "Astral's agent reads, triages, drafts, and replies to your email across Gmail, Outlook, Fastmail &mdash; all through one conversation.",
      downloadAstral: "Download Astral",
      whyAstral: "Why Astral",
      theInboxIsABroken: "The inbox is a broken interface",
      emailWasDesignedForHumans: "Email was designed for humans to manually sort, read, and respond one message at a time. Today the average professional receives 120+ emails a day. The inbox became a second job &mdash; triage, unsubscribe, snooze, label, archive, repeat.",
      noAmountOfFiltersOr: "No amount of filters or smart folders fixes a fundamentally human-operated interface. The problem is not the email client. The problem is that a human is doing work a well-informed agent should handle. Astral replaces the inbox with a conversation.",
      whatYourAgentCanDo: "What your agent can do",
      howItWorks: "How it works",
      exampleConversations: "Example conversations",
      catchMeUpOnWhat: "\"Catch me up on what I missed while I was out.\"",
      youGot47Emails3: "You got 47 emails. 3 need your attention: a contract revision from Legal (due Friday), a question from Marco about the Q3 budget, and a calendar conflict your assistant flagged. The rest are newsletters, receipts, and automated alerts — want me to archive them?",
      declineThe3pmMeetingWith: "\"Decline the 3pm meeting with Jensen, politely.\"",
      draftReadyHiJensenThanks: "Draft ready: \"Hi Jensen, thanks for the invite — I'm not able to make Thursday at 3pm. Happy to find another time next week if it works for you.\" Should I send this?",
      unsubscribeFromAnythingIHaven: "\"Unsubscribe from anything I haven't opened in 3 months.\"",
      found14SendersMatchingThat: "Found 14 senders matching that criteria: Morning Brew, ProductHunt digest, 3 SaaS trial newsletters, and 9 others. I'll send unsubscribe requests to all 14. Confirm?",
      privacyByDesign: "Privacy by design",
      keysStayOnYourDevice: "Keys stay on your device",
      webauthnPasskeysAreStoredIn: "WebAuthn passkeys are stored in your device's Secure Enclave or TPM. Astral's server never holds your authentication credentials &mdash; not even temporarily.",
      minimalContextToLlm: "Minimal context to LLM",
      onlyTheEmailContentRequired: "Only the email content required to answer your specific request is sent to the language model. Your full inbox never leaves your device as a batch.",
      frequentlyAskedQuestions: "Frequently asked questions",
      exploreAstral: "Explore Astral",
    },
    data: {
      list1: [
        {
          title: "Summarize overnight mail",
          body: "Wake up to a two-sentence brief — what matters, what can wait, what you can ignore entirely.",
        },
        {
          title: "Draft replies in your voice",
          body: "Trained on your past replies, the agent writes responses that sound like you. You review, tweak, confirm.",
        },
        {
          title: "Surface only what matters",
          body: "Receipts, newsletters, and automated alerts are filtered out. Only human-to-human threads reach you.",
        },
        {
          title: "Schedule from threads",
          body: "\"Set up a 30-min call with Sarah\" reads the thread, finds a mutual slot, and drafts the invite — no copy-paste.",
        },
        {
          title: "Unsubscribe at scale",
          body: "\"Remove me from anything I haven't opened in 3 months\" — the agent identifies, unsubscribes, and confirms the list before acting.",
        },
        {
          title: "Track action items",
          body: "Commitments buried in email threads are extracted and surfaced as tasks. Nothing falls through the cracks.",
        },
      ],
      list2: [
        {
          title: "Connect via passkey",
          body: "Your email account is linked with a WebAuthn passkey. Your private key stays on your device — Astral never sees your password.",
        },
        {
          title: "UADP fetches structured mail",
          body: "Instead of HTML, Astral receives your email as typed JSON with ai_hints fields — metadata the agent uses to prioritize and act.",
        },
        {
          title: "Agent acts on your behalf",
          body: "You give a natural-language instruction. The agent plans the steps, shows you what it will do, and executes with your approval.",
        },
      ],
      list3: [
        {
          q: "Does it work with Gmail?",
          a: "Yes. Astral connects to Gmail, Outlook, and Fastmail today. Any provider that exposes a UADP manifest is supported natively. Non-UADP providers are accessed via Astral's scraping adapters, which normalize your inbox into structured data the agent can act on.",
        },
        {
          q: "Is my email read by the AI provider?",
          a: "Only the content you explicitly ask about is sent to the LLM. Your private key never leaves your device, and Astral never sends your full inbox to any server. Prompts are scoped to the minimum context required to answer your request.",
        },
        {
          q: "Can it send email on my behalf?",
          a: "Yes, with your confirmation. The agent drafts the reply and shows it to you before sending. You approve with a passkey gesture — no email leaves your account without an explicit confirmation step.",
        },
        {
          q: "What if a provider doesn't support UADP?",
          a: "Astral falls back to its scraping adapter layer. YAML adapter definitions normalize HTML-based email clients into the same structured JSON schema the agent uses for UADP-native providers. The experience is identical from the agent's perspective.",
        },
      ],
      list4: [
        {
          label: "Why Astral",
        },
        {
          label: "UADP Protocol",
        },
        {
          label: "Banking use case",
        },
        {
          label: "Shopping use case",
        },
      ],
    },
  },
  useCaseShopping: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Which stores are supported?",
          acceptedAnswer: {
            text: "Astral supports any retailer that exposes a UADP manifest. Amazon, eBay, and major independent stores are covered via UADP adapters today. For stores without UADP support, Astral's scraping adapters normalize product listings into the same structured JSON the agent uses for comparisons and cart actions.",
          },
        },
        {
          name: "Does the agent buy without asking?",
          acceptedAnswer: {
            text: "No. Every purchase requires your explicit passkey confirmation. The agent proposes a cart — showing you exactly what it will order, from which store, at what price — and you approve with a biometric gesture or hardware key. Auto-buy is not a feature Astral offers.",
          },
        },
        {
          name: "How does price tracking work?",
          acceptedAnswer: {
            text: "You give the agent a product and a target price. Astral polls the product's UADP endpoint on a schedule and notifies you when the price drops below your threshold. You can set it to notify only, or to propose a purchase automatically when the condition is met — still requiring your passkey to confirm.",
          },
        },
        {
          name: "What about returns?",
          acceptedAnswer: {
            text: "The agent can initiate return flows through the same UADP action interface used for purchases. It locates your order, checks the return window, and generates the return label or initiates the refund request — again with your explicit confirmation before anything is submitted.",
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: "AI Shopping Agent — Describe It, Your Agent Buys It | Astral",
      tellYourAstralAgentWhat: "Tell your Astral agent what you need. It compares across Amazon, eBay, and independent stores, tracks prices, and confirms before purchase. Passkey-protected. Local-first.",
      useCaseShopping: "<span class=\"@c1\"></span> Use Case &middot; Shopping",
      aiShoppingAgentDescribeIt2: "AI Shopping Agent &mdash; <span class=\"@c6\"> Describe It, </span> Your Agent Buys It",
      tellYourAgentWhatYou: "Tell your agent what you need. It compares across Amazon, eBay, independent stores &mdash; then confirms before purchase.",
      downloadAstral: "Download Astral",
      whyAstral: "Why Astral",
      theShoppingTabHell: "The shopping tab hell",
      buyingSomethingOnlineIsSupposed: "Buying something online is supposed to be convenient. In practice it means opening 12 tabs: Amazon, eBay, three brand sites, two price comparison tools, a review aggregator, and a Reddit thread from 2022. You cross-reference specs, squint at star ratings inflated by paid reviews, and ultimately guess at the best deal.",
      priceComparisonSitesAreCrawlers: "Price comparison sites are crawlers showing you stale data. Review sites are gamed. And after all that research, you still have to manually add to cart, enter your address, and pick a shipping option — across multiple storefronts if you're buying different items. An agent that reads structured UADP product data removes every one of these steps.",
      whatYourAgentCanDo: "What your agent can do",
      exampleConversations: "Example conversations",
      findMeAUsbC: "\"Find me a USB-C hub under $40 that works with Mac.\"",
      found3StrongOptionsUnder: "Found 3 strong options under $40: Anker 5-in-1 ($34, 4.6 stars, 12k reviews), CalDigit Soho ($38, 4.8 stars, 3k reviews), and a Satechi 6-in-1 ($39, 4.5 stars, 8k reviews). All confirmed macOS-compatible. Want the full spec comparison?",
      trackTheSonyWh1000xm5: "\"Track the Sony WH-1000XM5 and buy it when it goes under $250.\"",
      priceAlertSetCurrentPrice: "Price alert set. Current price: $279 on Amazon. I'll monitor it daily and notify you when it drops below $250. When it does, I'll propose a purchase for your confirmation — I won't buy without asking first.",
      reOrderTheCoffeeI: "\"Re-order the coffee I got last month.\"",
      foundItIntelligentsiaBlackCat: "Found it — Intelligentsia Black Cat Espresso, 12oz, ordered Mar 19 from Amazon for $17.95. Current price is $18.49. Add to cart and confirm with your passkey?",
      howPurchasesHappen: "How purchases happen",
      frequentlyAskedQuestions: "Frequently asked questions",
      exploreAstral: "Explore Astral",
    },
    data: {
      list1: [
        {
          title: "Search across stores via UADP",
          body: "One request fans out across Amazon, eBay, and any UADP-enabled retailer simultaneously. Results come back as typed JSON — comparable, sortable, filterable.",
        },
        {
          title: "Price-track any product",
          body: "Set a target price. The agent monitors it on a schedule and alerts you the moment it drops. No browser extension required — it runs natively inside Astral.",
        },
        {
          title: "Bundle cart actions",
          body: "Buying from multiple stores? The agent assembles a unified cart view, lets you review everything in one place, and places each order with a single confirmation flow.",
        },
        {
          title: "Verify reviews",
          body: "The agent cross-references ratings against verified purchase data and third-party review analysis, flagging products where review quality looks manipulated.",
        },
        {
          title: "Confirm with passkey",
          body: "Every purchase triggers a WebAuthn ceremony. You see exactly what you're buying, from where, at what price — and approve with biometrics or a hardware key.",
        },
        {
          title: "Re-order from history",
          body: "\"Re-order the coffee I got last month\" — the agent locates the exact product from your order history and proposes a re-purchase at the current price.",
        },
      ],
      list2: [
        {
          title: "Agent proposes",
          body: "The agent searches, compares, and assembles a cart. It presents you with exactly what it intends to purchase — product, store, price, shipping.",
        },
        {
          title: "You review",
          body: "You see the full cart before anything happens. Edit quantities, swap stores, or reject items entirely.",
        },
        {
          title: "Passkey confirms",
          body: "A WebAuthn ceremony binds your biometric or hardware key to the exact cart payload. The signature cannot be reused for a different order.",
        },
        {
          title: "Order placed via UADP",
          body: "Astral submits the order through the retailer's UADP action endpoint. You get a confirmation receipt in the conversation.",
        },
      ],
      list3: [
        {
          q: "Which stores are supported?",
          a: "Astral supports any retailer that exposes a UADP manifest. Amazon, eBay, and major independent stores are covered via UADP adapters today. For stores without UADP support, Astral's scraping adapters normalize product listings into the same structured JSON the agent uses for comparisons and cart actions.",
        },
        {
          q: "Does the agent buy without asking?",
          a: "No. Every purchase requires your explicit passkey confirmation. The agent proposes a cart — showing you exactly what it will order, from which store, at what price — and you approve with a biometric gesture or hardware key. Auto-buy is not a feature Astral offers.",
        },
        {
          q: "How does price tracking work?",
          a: "You give the agent a product and a target price. Astral polls the product's UADP endpoint on a schedule and notifies you when the price drops below your threshold. You can set it to notify only, or to propose a purchase automatically when the condition is met — still requiring your passkey to confirm.",
        },
        {
          q: "What about returns?",
          a: "The agent can initiate return flows through the same UADP action interface used for purchases. It locates your order, checks the return window, and generates the return label or initiates the refund request — again with your explicit confirmation before anything is submitted.",
        },
      ],
      list4: [
        {
          label: "Why Astral",
        },
        {
          label: "UADP Protocol",
        },
        {
          label: "Email use case",
        },
        {
          label: "Banking use case",
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Is Astral a replacement for Arc?",
          acceptedAnswer: {
            text: "Astral is not a direct replacement for Arc — it is the next step beyond Arc's vision. Arc reimagined how humans browse. Astral removes the browsing layer entirely: an AI agent fetches, filters, and presents your data through UADP so you never open a tab in the first place. If you loved Arc's philosophy, Astral is where that philosophy leads.",
          },
        },
        {
          name: "Can I run Astral alongside Arc?",
          acceptedAnswer: {
            text: "Yes. Astral is a native Tauri 2 desktop application and runs happily alongside Arc, Chrome, or any other browser. Use Arc for interactive web pages and beautifully organised spaces; use Astral when you want your agent to handle a task without you opening a browser at all.",
          },
        },
        {
          name: "Does Astral have a visual browsing interface like Arc?",
          acceptedAnswer: {
            text: "Astral has a UI — a conversational shell and structured data panels rendered by ComponentConfig — but it does not render arbitrary web pages. The interface is built for reading agent responses and managing services, not for traditional tab-based navigation.",
          },
        },
        {
          name: "What happens to Arc's Spaces and Easels in an agentic workflow?",
          acceptedAnswer: {
            text: "Arc Spaces are a great way to organise open tabs. In Astral, you organise services and agent workflows instead of tabs. ComponentConfig lets your agent arrange panels, cards, and feeds — all driven by voice or text commands, persisted to your local profile, and synced across devices.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral vs Arc: The Agentic Alternative to the Arc Browser",
      arcReimaginedBrowsingForHumans: "Arc reimagined browsing for humans. Astral removes the browser entirely — agents handle your data via UADP. Discover the agentic alternative to Arc.",
      breadcrumb: "Breadcrumb",
      astral: "Astral",
      vsArc: "vs Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparison &middot; Agentic Browser vs Arc",
      astralVsArcTheAgentic2: "Astral vs Arc:<br /> <span class=\"@c6\"> The Agentic Alternative to the Arc Browser </span>",
      arcIsGenuinelyBeautifulThe: "Arc is genuinely beautiful. The Browser Company set a new standard for what a browser could look and feel like — Spaces, Easels, Little Arc, command bar. It is the most thoughtful browser UX in years, and we mean that sincerely.",
      astralIsTheNextStep: "Astral is the next step that Arc's philosophy points toward: what if you did not need to browse at all? An AI agent accesses your data as structured JSON through the open <a href=\"/uadp\" class=\"@c3\">UADP protocol</a>, signs requests with your passkey, and presents results in a <a href=\"/agentic-browser\" class=\"@c3\">conversational interface</a> you configure by voice. No tabs. No URLs. No browsing.",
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
      downloadAstralAndSeeWhat: "Download Astral and see what agent-native browsing feels like. No tabs. Just tell the agent what you need.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          feature: "Philosophy",
          astral: "No browsing — agents fetch, filter, and present data on your behalf",
          arc: "Beautiful browsing — reimagined tabs, spaces, and command bar",
        },
        {
          feature: "Primary input",
          astral: "Voice or text command to your AI agent",
          arc: "Keyboard-first browsing with a polished command bar",
        },
        {
          feature: "Tabs",
          astral: "None — services and agent workflows replace tabs",
          arc: "Spaces, pinned tabs, and auto-archive",
        },
        {
          feature: "AI integration",
          astral: "Agent-native — AI is the primary driver, not a sidebar feature",
          arc: "Arc Max AI features (summaries, question-answering) as add-ons",
        },
        {
          feature: "Privacy",
          astral: "Local-first, passkey-signed tokens, zero passwords, keys never leave device",
          arc: "Cloud-synced via The Browser Company servers",
        },
        {
          feature: "Data access model",
          astral: "Structured JSON via open UADP protocol with scraping fallback",
          arc: "Standard HTTP / HTML rendering with JS execution",
        },
        {
          feature: "Cross-service workflows",
          astral: "Native — agent orchestrates email, banking, shopping in one request",
          arc: "Manual — user opens tabs across services",
        },
        {
          feature: "Open protocol",
          astral: "Yes — UADP is an open spec anyone can implement",
          arc: "No open protocol; proprietary sync and AI layer",
        },
      ],
      list2: [
        {
          title: "You hate managing tabs",
          body: "Arc's auto-archive was a step in the right direction. Astral removes the tab paradigm entirely — your agent brings the information to you.",
        },
        {
          title: "You want AI to do more",
          body: "Arc Max adds AI to a browser. Astral makes AI the browser. The difference is not cosmetic — it is architectural.",
        },
        {
          title: "You care about privacy",
          body: "If Arc's cloud sync ever felt like a compromise, Astral's local-first design and Secure Enclave-backed passkeys will feel like coming home.",
        },
      ],
      list3: [
        {
          q: "Is Astral a replacement for Arc?",
          a: "Astral is not a direct replacement for Arc — it is the next step beyond Arc's vision. Arc reimagined how humans browse. Astral removes the browsing layer entirely: an AI agent fetches, filters, and presents your data through UADP so you never open a tab in the first place. If you loved Arc's philosophy, Astral is where that philosophy leads.",
        },
        {
          q: "Can I run Astral alongside Arc?",
          a: "Yes. Astral is a native Tauri 2 desktop application and runs happily alongside Arc, Chrome, or any other browser. Use Arc for interactive web pages and beautifully organised spaces; use Astral when you want your agent to handle a task without you opening a browser at all.",
        },
        {
          q: "Does Astral have a visual browsing interface like Arc?",
          a: "Astral has a UI — a conversational shell and structured data panels rendered by ComponentConfig — but it does not render arbitrary web pages. The interface is built for reading agent responses and managing services, not for traditional tab-based navigation.",
        },
        {
          q: "What happens to Arc's Spaces and Easels in an agentic workflow?",
          a: "Arc Spaces are a great way to organise open tabs. In Astral, you organise services and agent workflows instead of tabs. ComponentConfig lets your agent arrange panels, cards, and feeds — all driven by voice or text commands, persisted to your local profile, and synced across devices.",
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
            text: "Not entirely — at least not yet. Chrome is excellent at rendering arbitrary web pages, running web apps, and supporting legacy sites. Astral replaces Chrome for the agentic workflows you do every day: email triage, banking checks, shopping, reading feeds. Think of it as Chrome for your AI agent, handling the repetitive data tasks so you spend less time in tabs.",
          },
        },
        {
          name: "Can I use both Astral and Chrome at the same time?",
          acceptedAnswer: {
            text: "Absolutely. Astral runs as a native desktop app (Tauri 2) alongside any browser you already have. Use Chrome for interactive web apps and legacy sites; use Astral when you want to tell an AI agent to check your inbox, track a package, or summarise your bank statement.",
          },
        },
        {
          name: "Does Astral support Chrome extensions?",
          acceptedAnswer: {
            text: "No — Astral does not render web pages so there is nothing for extensions to hook into. Instead, capabilities are added through UADP service adapters and ComponentConfig layouts. If you rely on a specific extension, that use case is best kept in Chrome for now.",
          },
        },
        {
          name: "Is Astral available on Windows, Mac, and Linux?",
          acceptedAnswer: {
            text: "Yes. Astral is built with Tauri 2 and targets macOS, Windows, and Linux from a single codebase. Mobile apps (Android and iOS) are on the roadmap. Desktop installers are currently in pre-alpha; sign up to be notified when they ship.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral vs Chrome: Why an Agentic Browser Beats a Traditional One",
      chromeRendersPagesForHumans: "Chrome renders pages for humans. Astral gives AI agents structured access to your data. Compare the agentic browser vs Chrome and see when each wins.",
      breadcrumb: "Breadcrumb",
      astral: "Astral",
      vsChrome: "vs Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparison &middot; Agentic Browser vs Chrome",
      astralVsChromeWhyAn2: "Astral vs Chrome:<br /> <span class=\"@c6\"> Why an Agentic Browser Beats a Traditional One </span>",
      chromeIsAMasterpieceOf: "Chrome is a masterpiece of rendering-engine engineering — it turns raw HTML into pixels for human eyes. Astral is something different: an interface for AI agents that access your data as structured JSON through the open <a href=\"/uadp\" class=\"@c3\">UADP protocol</a>. No rendering. No tabs. No forms. Just tell your agent what you need, and it handles the rest — signed by your passkey, private keys never leaving your device.",
      theAgenticBrowserVsChrome: "The agentic browser vs Chrome debate is not about which renders a webpage faster. It is about whether the future of computing requires a browser at all — or an agent that already knows what you need.",
      sideBySideAgenticBrowser: "Side-by-side: Agentic browser vs Chrome",
      feature: "Feature",
      agenticBrowser: "(agentic browser)",
      chrome: "Chrome",
      whenChromeStillWins: "When Chrome still wins",
      astralIsComplementaryToChrome: "Astral is complementary to Chrome, not a drop-in replacement. Be honest about the limits.",
      whenAstralWins: "When Astral wins",
      agenticWorkflowsWhereYouWant: "Agentic workflows where you want results, not a browser session.",
      frequentlyAskedQuestions: "Frequently asked questions",
      whatIsAnAgenticBrowser: "What is an agentic browser?",
      aboutUadp: "About UADP",
      astralVsArc: "Astral vs Arc",
      astralVsDia: "Astral vs Dia",
      readyToBrowseWithAn: "Ready to browse with an agent?",
      downloadAstralTalkToAn: "Download Astral, talk to an AI agent and see the agentic browser vs Chrome difference for yourself.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          feature: "Primary interface",
          astral: "Conversational — talk or type to your AI agent",
          chrome: "Visual — click, scroll, type in web pages",
        },
        {
          feature: "Data access",
          astral: "Structured JSON via UADP — no HTML parsing needed",
          chrome: "Renders HTML; no structured data layer",
        },
        {
          feature: "Privacy model",
          astral: "Local-first, passkey-signed tokens, keys never leave device",
          chrome: "Cloud-synced profile, cookies, third-party tracking",
        },
        {
          feature: "Extensions",
          astral: "UADP service adapters (protocol-level)",
          chrome: "Rich extension ecosystem (Manifest V3)",
        },
        {
          feature: "AI integration",
          astral: "Agent-native — AI is the primary driver",
          chrome: "AI bolt-on (Gemini Nano, optional)",
        },
        {
          feature: "Authentication",
          astral: "WebAuthn passkeys backed by Secure Enclave / TPM",
          chrome: "Passwords + optional passkey support",
        },
        {
          feature: "Works with your agent",
          astral: "Yes — built for agent-driven workflows end-to-end",
          chrome: "Partial — agents can drive via CDP, not native",
        },
        {
          feature: "Centralizes services",
          astral: "Yes — email, banking, shopping, social in one agent interface",
          chrome: "No — requires separate tabs per service",
        },
      ],
      list2: [
        {
          title: "Arbitrary web pages",
          body: "If a service has no UADP manifest and no scraping adapter, Chrome renders it; Astral cannot. Complex SPAs, interactive dashboards, and legacy intranet apps stay in Chrome.",
        },
        {
          title: "Browser gaming & WebGL",
          body: "Astral has no rendering engine. Games, WebGL experiences, and rich interactive web applications are firmly Chrome territory.",
        },
        {
          title: "DevTools & web development",
          body: "Chrome DevTools remain the gold standard for frontend debugging. If you are building or inspecting a web page, Chrome is the right tool.",
        },
      ],
      list3: [
        {
          title: "Email triage",
          body: "\"Summarise my unread emails and flag anything from my bank.\" One sentence replaces twenty minutes of tab management.",
        },
        {
          title: "Banking & finance",
          body: "Check balances, spot unusual transactions, and get a weekly spend summary — without logging into a bank's website.",
        },
        {
          title: "Shopping & price tracking",
          body: "\"Find the best deal on running shoes under $120.\" The agent searches, compares, and reports — you just approve.",
        },
        {
          title: "Scheduled tasks",
          body: "Let your agent book appointments, track deliveries, and monitor social mentions on a schedule you define — no babysitting required.",
        },
      ],
      list4: [
        {
          q: "Does Astral replace Chrome?",
          a: "Not entirely — at least not yet. Chrome is excellent at rendering arbitrary web pages, running web apps, and supporting legacy sites. Astral replaces Chrome for the agentic workflows you do every day: email triage, banking checks, shopping, reading feeds. Think of it as your AI agent's dedicated interface, handling the repetitive data tasks so you spend less time in tabs.",
        },
        {
          q: "Can I use both Astral and Chrome at the same time?",
          a: "Absolutely. Astral runs as a native desktop app (Tauri 2) alongside any browser you already have. Use Chrome for interactive web apps and legacy sites; use Astral when you want to tell an AI agent to check your inbox, track a package, or summarise your bank statement.",
        },
        {
          q: "Does Astral support Chrome extensions?",
          a: "No — Astral does not render web pages so there is nothing for extensions to hook into. Instead, capabilities are added through UADP service adapters and ComponentConfig layouts. If you rely on a specific extension, that use case is best kept in Chrome for now.",
        },
        {
          q: "Is Astral available on Windows, Mac, and Linux?",
          a: "Yes. Astral is built with Tauri 2 and targets macOS, Windows, and Linux from a single codebase. Mobile apps (Android and iOS) are on the roadmap. Desktop installers are currently in pre-alpha.",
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
            text: "Both Dia and Astral put AI at the centre of the browser experience. The key difference is protocol and privacy. Astral is built on UADP — an open, structured-data protocol where your agent accesses services via signed JSON instead of scraping HTML. Your private keys never leave your device (Secure Enclave / TPM). Dia wraps an AI layer around a conventional browser engine with a proprietary approach.",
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
            text: "Local-first means your private keys, your agent configuration, and your data cache all live on your device. Astral uses WebAuthn passkeys backed by Secure Enclave (macOS/iOS), TPM (Windows), or StrongBox (Android). No cloud service ever sees your private key. Sync across devices uses encrypted payloads signed by your passkey.",
          },
        },
        {
          name: "Can Astral access services that don't support UADP?",
          acceptedAnswer: {
            text: "Yes. Astral includes a scraping adapter layer — YAML-defined adapters that normalise HTML responses into UADP schema types. So even services without a UADP manifest can be accessed through the same structured agent interface. UADP-native services just get richer, more reliable data.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral vs Dia: An Open-Protocol Agentic Browser Alternative",
      diaIsTheBrowserCompany: "Dia is The Browser Company's AI browser. Astral is an open-protocol, local-first agentic browser built on UADP. Compare privacy, protocol, and philosophy.",
      breadcrumb: "Breadcrumb",
      astral: "Astral",
      vsDia: "vs Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparison &middot; Astral vs Dia Browser",
      astralVsDiaAnOpen2: "Astral vs Dia:<br /> <span class=\"@c6\"> An Open-Protocol Agentic Browser Alternative </span>",
      diaIsTheBrowserCompany2: "Dia is The Browser Company's answer to the AI browser moment — and it is an interesting one. Taking the heritage of Arc and layering an AI-native experience on top of a browser engine is a reasonable approach. We respect the ambition.",
      astralStartsFromADifferent: "Astral starts from a different premise: an open protocol called <a href=\"/uadp\" class=\"@c3\">UADP</a> that gives AI agents structured access to your data — without rendering HTML, without a browser engine, and without your private keys ever touching a server. Local-first, passkey-signed, and built for the <a href=\"/agentic-browser\" class=\"@c3\">agentic web</a>.",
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
      experienceWhatLocalFirstOpen: "Experience what local-first, open-protocol, agent-native browsing feels like. Free download, no account needed.",
      downloadAstral: "Download Astral",
    },
    data: {
      list1: [
        {
          feature: "Model",
          astral: "Agent-native — no browser engine; AI is the full interface",
          dia: "AI-augmented browser — browser engine with an AI layer on top",
        },
        {
          feature: "Protocol",
          astral: "Open UADP — structured JSON, autodiscovery via /.well-known/uadp.json",
          dia: "Proprietary AI layer over standard HTTP / HTML",
        },
        {
          feature: "Privacy / local-first",
          astral: "Private keys never leave device; local SQLite store; encrypted sync",
          dia: "Cloud-backed AI features; data processed server-side",
        },
        {
          feature: "Passkey auth",
          astral: "WebAuthn backed by Secure Enclave, TPM, or StrongBox — zero passwords",
          dia: "Standard browser credential handling",
        },
        {
          feature: "Scraping fallback",
          astral: "YAML adapters normalise HTML into UADP schema for non-native services",
          dia: "Browser renders HTML natively; no normalisation layer",
        },
        {
          feature: "Customizable UI",
          astral: "ComponentConfig — serializable JSON layout, editable by voice, synced",
          dia: "Standard browser chrome; AI sidebar",
        },
        {
          feature: "Cross-device sync",
          astral: "Passkey-signed encrypted payload; no third-party cloud dependency",
          dia: "Cloud sync via The Browser Company infrastructure",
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
          title: "Passkey-signed tokens",
          body: "Every UADP request Astral makes is signed by a passkey backed by your device's secure hardware (Secure Enclave on Apple Silicon, TPM on Windows). The service verifies the signature without ever seeing your private key. Zero passwords. Zero phishing vectors.",
        },
        {
          title: "ComponentConfig-driven UI",
          body: "Your UI is serializable JSON — not hardcoded layouts. Tell your agent 'show my email in compact mode on the left, banking cards on the right' and ComponentConfig updates instantly. It persists to your local profile and syncs across devices via encrypted payload.",
        },
      ],
      list3: [
        {
          q: "How is Astral different from Dia?",
          a: "Both Dia and Astral put AI at the centre of the browser experience. The key difference is protocol and privacy. Astral is built on UADP — an open, structured-data protocol where your agent accesses services via signed JSON instead of scraping HTML. Your private keys never leave your device (Secure Enclave / TPM). Dia wraps an AI layer around a conventional browser engine with a proprietary approach.",
        },
        {
          q: "Is Astral open source?",
          a: "No. Astral is a free download, but its source code is not public. What is open is the protocol: the UADP specification is published on GitHub under the MIT license, so any service can implement it and any agent can consume it. We believe open protocols are essential for an agentic web.",
        },
        {
          q: "What does local-first mean for Astral?",
          a: "Local-first means your private keys, your agent configuration, and your data cache all live on your device. Astral uses WebAuthn passkeys backed by Secure Enclave (macOS/iOS), TPM (Windows), or StrongBox (Android). No cloud service ever sees your private key. Sync across devices uses encrypted payloads signed by your passkey.",
        },
        {
          q: "Can Astral access services that don't support UADP?",
          a: "Yes. Astral includes a scraping adapter layer — YAML-defined adapters that normalise HTML responses into UADP schema types. So even services without a UADP manifest can be accessed through the same structured agent interface. UADP-native services just get richer, more reliable data.",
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
      useCases: "Use Cases",
      email: "Email",
      banking: "Banking",
      shopping: "Shopping",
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
    defaultDescription: "Astral is an agentic browser powered by UADP (Universal Agentic Data Protocol). One AI-first browser that centralizes every service your agent touches — email, banking, shopping, and more. No tabs, no forms — just tell your agent what you need.",
    imageAlt: "Astral — The Agentic Browser",
    /** Comma-separated; the meta keywords tag. Brand and product names stay as they are. */
    keywords: "agentic browser, AI agent browser, AI-first browser, Universal Agentic Data Protocol, UADP, Arc browser alternative, Dia browser alternative, Perplexity Comet alternative, agentic banking browser, agentic email browser, agentic shopping browser, AI browser, no-tab browser, agent-driven browser, PerseuSoft Astral",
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
