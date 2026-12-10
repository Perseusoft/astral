import type { SiteOverride } from "./types";

/** Site texts for locale `zh`. Rules in `./README.md`. */
export const zh: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral 是什么？它与 Chrome 或 Arc 有何不同？",
          acceptedAnswer: {
            text: "Astral 是面向智能体时代的智能体浏览器：AI 智能体与你在同一批真实的浏览器标签页中协同工作。编程智能体通过 MCP 连接，在你的注视下驱动并测试你构建的页面；Astral 自带的智能体则借助 UADP（通用智能体数据协议），以结构化数据而非 HTML 访问各类服务。",
          },
        },
        {
          name: "什么是 UADP（通用智能体数据协议）？",
          acceptedAnswer: {
            text: "UADP 是一项协议规范，让服务能以 JSON 而非 HTML 的形式向 AI 智能体描述并提供结构化数据，通过 /.well-known/uadp.json 发现。它为智能体提供了一种有类型的网页抓取替代方案。",
          },
        },
        {
          name: "Claude Code、Cursor 或其他 MCP 客户端可以使用 Astral 吗？",
          acceptedAnswer: {
            text: "可以，已在 macOS 和 Linux 上验证（Windows 上已实现，但尚未验证）。Astral 本身就是一个 MCP 服务器：在“设置 > 开发者”中一键配置，即可连接 Claude Code、Cursor、VS Code 或任何 MCP 客户端。智能体可以操控真实标签页，运行测试并生成带步骤的报告、截图（在 macOS 上还有视频），将可复现的测试保存到 .astral/tests 并关联工单，还能读取网络请求、控制台、错误和性能数据。凭据来自系统钥匙串，绝不会展示给智能体。",
          },
        },
        {
          name: "Astral 可以免费使用吗？",
          acceptedAnswer: {
            text: "可以。Astral 免费下载，基于 Tauri 在 Windows、macOS 和 Linux 上本地运行。凭据保存在系统钥匙串中。你发送的请求由所连接的服务和 AI 提供商处理。",
          },
        },
        {
          name: "Astral 与 Perplexity Comet 或 Dia 浏览器相比如何？",
          acceptedAnswer: {
            text: "Comet 和 Dia 是在传统浏览器上增加一个 AI 助手。Astral 则围绕智能体而构建：外部编程智能体通过 MCP 连接，在你看得见的同一批标签页中工作，并受权限、授权确认和审计日志约束；支持 UADP 的服务返回结构化数据，由 Astral 渲染为自适应的 UI 组件，而不是 HTML。",
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: "Astral — 你的 AI 智能体，就在你的真实浏览器标签页里",
      astralIsTheAgenticBrowser: "Astral 是智能体浏览器：AI 智能体和你在同样的真实标签页中协作。连接 Claude Code、Cursor 或任何 MCP 客户端，保存可复现的测试。",
      skipToContent: "跳到正文",
      yourDevelopmentLoop: "你的开发循环",
      connectBuildVerifyRepeat: "连接。构建。验证。重复。",
      startWithTheWorkflowYou: "从你需要的工作流开始，准备好后再展开细节。",
      connectYourCodingAgent: "连接你的编程智能体",
      realTabsSharedDevtoolsAnd: "真实标签页、共享的 DevTools 和受控的访问权限",
      turnAWorkingFlowInto: "把跑通的流程变成可复用的测试",
      stepReportsScreenshotsAndTests: "步骤报告、截图和测试，都保存在你的仓库里",
      takeTheSameTestsInto: "把同样的测试带进 CI",
      exploreTheRunnerAndIts: "了解运行器及其当前的可用情况",
      beyondTheDevelopmentLoop: "开发循环之外",
      stillYourEverydayBrowser: "依然是你日常使用的浏览器。",
      chatWithPagesKeepYour: "与页面对话，把书签放在手边，并把本地应用带进你的工作区。",
      browseChatAndInspect: "浏览、对话与检查",
      pageContextAndDevtoolsFor: "为你和你的智能体提供页面上下文与 DevTools",
      makeTheWorkspaceYours: "打造属于你的工作区",
      bookmarksAndLocalAppPlugins: "书签与本地应用插件",
      meetUadpAstralSStructured: "<strong>认识 UADP，Astral 的结构化数据协议。</strong><br />了解智能体如何与已连接的服务协同工作。",
      aFewMoreThings: "更多内容",
      beforeYouGetStarted: "开始之前。",
      exploreTheUadpPlayground: "探索 UADP Playground ↗",
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: "什么是智能体浏览器？",
        a: "智能体浏览器是让 AI 智能体与你在同样的真实标签页中并肩工作、而不是藏在后台会话里的浏览器。Astral 就是围绕这一模式构建的：编程智能体通过 MCP 连接，你可以看到每一个动作。",
      },
      {
        q: "智能体浏览器与普通 AI 聊天机器人有何不同？",
        a: "聊天机器人根据训练数据作答。智能体浏览器则让智能体可以打开、阅读并点击标签页，因此它能在你的注视下检查一个流程，或在真实网站上查找信息。",
      },
      {
        q: "智能体浏览器安全吗？",
        a: "Astral 以本地为先：书签和密码留在你的设备上，凭据和你自己的模型密钥保存在系统钥匙串中，绝不会展示给智能体。智能体可以使用哪些标签页和工具由你决定，每次调用都有记录。",
      },
      {
        q: "Astral 会取代我现在用的浏览器吗？",
        a: "不会。Astral 是用于与 AI 智能体协作的补充型浏览器，比如与编程智能体一起构建和测试 Web 应用。它能渲染普通网页，因此也可以用于日常浏览，你也可以继续保留现有的浏览器。",
      },
      {
        q: "什么是 UADP？智能体浏览器为什么需要它？",
        a: "UADP（通用智能体数据协议）是一种结构化 JSON 协议，让服务以智能体可直接读取的格式开放数据。没有 UADP 这样的协议，智能体只能抓取 HTML，既脆弱又缓慢，还很容易失效。UADP 为智能体提供可靠、类型安全的接口。",
      },
      {
        q: "Astral 什么时候可以使用？",
        a: "Astral 目前处于 pre-alpha 阶段，架构和核心协议的工作仍在进行中。macOS、Windows 和 Linux 的桌面版本可在下载区获取。",
      },
    ],
    t: {
      whatIsAnAgenticBrowser: "什么是智能体浏览器？— Astral",
      anAgenticBrowserReplacesTabs: "智能体浏览器是让 AI 智能体与你在同样的真实标签页中工作的浏览器。看看 Astral 如何借助 MCP 和 UADP 做到这一点。",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> 核心指南 &middot; 智能体浏览",
      whatIsAn: "什么是",
      agenticBrowser: "智能体浏览器？",
      aNewCategoryOfSoftware: "一种浏览器：AI 智能体与你在同样的真实标签页中工作，权限由你设定，每个动作你都看得见。",
      howAstralWorks: "Astral 如何运作",
      astralSArchitectureHasFour: "三点决定了 Astral 的工作方式：",
      whyUadpMatters: "为什么 UADP 很重要",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP（Universal Agentic Data Protocol）</a>是一项规范，说明服务如何向智能体描述自己的数据。没有共同的约定，每个智能体都得用自己的方式去适应每个网站。",
      uadpDefines52CanonicalSchema: "UADP 定义了 10 个服务类别下的 52 种标准 Schema 类型：社交帖子、金融交易、文章、日历事件、消息、商品等。当服务支持 UADP 时，智能体就能可靠地查询它、跨服务比对数据并执行操作，全程无需读取一行 HTML。",
      servicesThatDonTYet: "UADP 以公开规范的形式发布：<a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">在 GitHub 上查看</a>。",
      agenticBrowserVsAiChatbot: "智能体浏览器与 AI 聊天机器人",
      thisDistinctionMattersAnAi: "聊天机器人在对话窗口里根据训练数据作答。智能体浏览器则给智能体一个可以工作的真实浏览器。",
      anAiFirstBrowserLike: "在 Astral 中，智能体在你看得见的真实标签页里阅读和点击，权限由你设定，你可以随时叫停。模型负责推理，浏览器是工作发生的地方。",
      frequentlyAskedQuestions: "常见问题",
      keepExploring: "继续探索",
      seeAgentDrivenBrowsingIn: "看看智能体驱动的浏览如何运作",
      downloadAstralAndAskIts: "下载 Astral，连接你的编程智能体，看它在你的标签页里工作。",
      downloadAstral: "下载 Astral",
    },
    data: {
      list1: [
        {
          title: "真实标签页",
          body: "Astral 是基于 Tauri 和 Solid.js 构建的桌面浏览器。页面在真实标签页中加载，智能体在其中做的事就是你所看到的。",
        },
        {
          title: "你的智能体通过 MCP 连接",
          body: "Claude Code、Cursor、VS Code 或任何 MCP 客户端会操作你与它共享的标签页，权限由你选择，每次调用都会记入审计日志。",
        },
        {
          title: "聊天中的 Browse 模式",
          body: "开启 Browse 后，Astral 的聊天可以使用你自己的模型密钥打开、阅读并点击标签页。提交、付款或删除任何内容之前，它都会先询问你。",
        },
      ],
      list2: [
        {
          label: "什么是 UADP？",
        },
        {
          label: "Astral 与 Chrome",
        },
        {
          label: "Astral 与 Arc",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "智能体应当在你看得见的地方工作。",
        body: "藏在后台的自动化会话很难让人信任。智能体应当在真实标签页里行动：步骤可见，权限由你设定，停止按钮触手可及。",
      },
      {
        title: "能查询的，智能体就不该去抓取。",
        body: "抓取 HTML 来提取数据，就像为了回答一个事实而把整份报纸念给对方听。服务如果能开放结构化数据，就应当开放。UADP 就是这份契约。",
      },
      {
        title: "机密不进入模型。",
        body: "凭据应当存放在系统钥匙串中。Astral 会自己输入已保存的凭据，并在每个结果中将其遮蔽，这样智能体无需读取就能完成登录。",
      },
      {
        title: "智能体需要提示，而不是猜测。",
        body: "ai_hints 是 UADP 的一等字段，是服务开发者写给使用其数据的智能体的机器可读指引：什么数据已过期？哪些操作很常见？智能体应优先处理什么？这些都是协议层面的关切，而非事后补充。",
      },
      {
        title: "开放协议胜过封闭花园。",
        body: "Web 之所以成功，是因为 HTTP 和 HTML 是开放的；电子邮件之所以得以规模化，是因为 SMTP 是开放的。UADP 同样是开放的：任何服务都可以实现它，任何智能体都可以使用它，任何开发者都可以扩展它。为智能体访问数据而设的封闭协议，只会重蹈平台时代的所有覆辙。",
      },
    ],
    articleJsonLd: {
      headline: "智能体网络宣言",
      description: "关于 AI 智能体应如何使用网络的五条主张：在你看得见的标签页中，基于结构化数据，并让机密远离模型。",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "智能体网络宣言 — Astral",
      nineThesesOnWhyThe: "关于 AI 智能体应如何使用网络的五条主张：在你看得见的标签页中，基于结构化数据，并让机密远离模型。",
      published20260417Perseusoft: "<span class=\"@c5\"></span> 发布于 2026-04-17 &middot; PerseuSoft",
      the: "&#8203;",
      agenticWebManifesto: "<span class=\"@c6\"> 智能体网络 </span> <br />宣言",
      theWebWasDesignedFor: "网络是为阅读 HTML 的人类而设计的。智能体值得更好的。",
      theseArenTPredictionsThey: "这些不是预测，而是我们今天构建 Astral 所围绕的设计约束。智能体网络不是某个遥远未来浏览器的一项功能，而是一种不同的软件，建立在不同的假设之上，以一种不同的协议为根基。",
      ifYouThinkTheseConstraints: "如果你认同这些约束，请阅读 <a href=\"/uadp\" class=\"@c4\">UADP 协议规范</a>，<a href=\"/#download\" class=\"@c7\">下载 Astral</a>，并在其上继续构建。协议是开放的。",
      perseusoftApril2026: "&mdash; PerseuSoft，2026 年 4 月",
      readyToBrowseDifferently: "准备好换一种方式浏览了吗？",
      astralIsWhereTheManifesto: "Astral 是宣言开始成形的地方：智能体在你的真实标签页中工作，而你始终掌控全局。",
      downloadAstral: "下载 Astral",
      readTheUadpSpec: "阅读 UADP 规范",
    },
  },
  uadp: {
    faqItems: [
      {
        q: "什么是 UADP？",
        a: "UADP（通用智能体数据协议）是一种开放协议，让服务以结构化 JSON（而非 HTML）开放其数据。AI 智能体直接查询 UADP 端点，获得可供推理和操作的带类型对象，无需解析 HTML。",
      },
      {
        q: "UADP 的自动发现是如何工作的？",
        a: "服务在 /.well-known/uadp.json 发布一份清单，描述其端点、支持的 Schema 类型和认证要求。Astral 的 UADP 客户端在首次接触时获取并缓存该清单，之后智能体便清楚地知道这项服务能提供哪些数据。",
      },
      {
        q: "UADP 规范是公开的吗？",
        a: "是的。UADP 规范以 MIT 许可证发布在 GitHub 上，任何服务都可以免费实现它。Astral 本身可免费下载，但其源代码并不公开。",
      },
    ],
    serviceCategories: [
      {
        name: "社交",
      },
      {
        name: "金融",
      },
      {
        name: "电商",
      },
      {
        name: "日历",
      },
      {
        name: "消息",
      },
      {
        name: "内容",
      },
      {
        name: "音乐",
      },
      {
        name: "地图",
      },
      {
        name: "餐饮",
      },
      {
        name: "邮件",
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: "UADP — 通用智能体数据协议",
      uadpIsTheOpenProtocol: "UADP 是开放协议，让 AI 智能体以结构化 JSON 而非 HTML 读取服务数据：自动发现与模式注册表。",
      openProtocolAgentReadableWeb: "<span class=\"@c8\"></span> 开放协议 &middot; 智能体可读的网络",
      uadp: "UADP",
      universalAgenticDataProtocol: "通用智能体数据协议",
      aProtocolThatGivesAi: "这是一种让 AI 智能体直接、结构化地访问服务数据的协议：无需抓取 HTML，无需浏览器自动化，无需猜测，只有智能体可以据此推理的带类型 JSON。",
      viewOnGithub: "在 GitHub 上查看",
      whatIsAnAgenticBrowser: "什么是智能体浏览器？&rarr;",
      theProblemWithHtmlFor: "HTML 对智能体来说的问题",
      everyWebsiteOnTheInternet: "互联网上的每个网站都是为人眼而建的。你真正关心的数据，比如余额、收件箱、订单状态，都埋在 HTML 模板、React 组件和只能在浏览器运行时中执行的 JavaScript 里。智能体无法高效地利用其中任何一样。",
      theCurrentStateOfThe: "目前最先进的做法是浏览器自动化：智能体启动一个 Chromium 实例，打开某个网址，等待 JavaScript 渲染，解析 DOM，并祈祷自上次有人更新适配器以来页面布局没有变化。它慢、脆弱，而且悄无声息地失败。",
      uadpSolvesThisAtThe: "UADP 在协议层解决了这个问题：不再是智能体读取页面，而是服务开放数据；不再是抓取，而是智能体查询；不再依赖布局解析，而是智能体接收带类型的 Schema 对象。",
      uadpIn60Seconds: "60 秒了解 UADP",
      whatTheProtocolDefines: "协议定义了什么",
      autodiscoveryWellKnownUadpJson: "自动发现 — <code class=\"@c9\">/.well-known/uadp.json</code>",
      anyServiceThatSupportsUadp: "任何支持 UADP 的服务都会在约定路径发布一份清单。Astral 在首次接触时获取它，无需任何手动配置。",
      schemaRegistry10Categories52: "Schema 注册表 — 10 个类别，52 种类型",
      everyUadpObjectCarriesGuaranteed: "每个 UADP 对象都带有保证存在的基础字段：<code class=\"@c10\">uadp_type</code>、<code class=\"@c10\">id</code>、<code class=\"@c10\">ts</code>、<code class=\"@c10\">label</code>、<code class=\"@c10\">ext</code>。服务特有的字段位于 <code class=\"@c10\">ext.*</code> 命名空间中。",
      aiHintsContextForAgents: "ai_hints — 写给智能体的上下文，而不是给用户看的",
      uadpManifestsAndResponsesInclude: "UADP 清单和响应中包含一个 <code class=\"@c10\">ai_hints</code> 字段，这是写给智能体的自由格式指引，不会展示给用户。提示会说明如何分页、哪些操作很常见、哪些数据已过期，以及智能体应当优先处理什么。",
      whyAgentsNeedAProtocol: "为什么智能体需要协议",
      theHistoryOfTheWeb: "Web 的历史就是协议的历史：HTTP 负责传输，HTML 负责文档，CSS 负责样式。每一种协议都解决了一个协作问题：它为发布者和浏览器提供了共同的契约，让双方可以各自独立演进。",
      theAgenticWebNeedsThe: "智能体网络需要同样的东西。没有 UADP，每个 AI 智能体团队都要为每项服务自建一层抓取逻辑，而服务一旦更新布局，这些逻辑就会失效。有了 UADP，服务开放稳定的 API，智能体使用带类型的 Schema，双方都能独立演进。",
      thisIsTheSameBet: "这与 1994 年 Web 下的赌注如出一辙：标准化协议，让生态在其上生长。UADP 就是为智能体下的这一注。规范与实现请见 <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>。",
      frequentlyAskedQuestions: "常见问题",
      relatedPages: "相关页面",
      talkToAnAgentThat: "阅读规范，然后试用 Astral",
      astralSAgentWorksOn: "Astral 内置 UADP 客户端，可发现服务清单并读取其模式类型。阅读规范，然后下载浏览器。",
      downloadAstral: "下载 Astral",
      readTheSpec: "阅读规范",
    },
    data: {
      list1: [
        {
          title: "自动发现",
          body: "服务发布 /.well-known/uadp.json。Astral 找到它、解析清单，在智能体开口之前就已知道有哪些数据可用。",
        },
        {
          title: "带类型的 Schema",
          body: "10 个类别共 52 种标准类型。每个 uadp:transaction 都有相同的保证字段。智能体无需逐个服务去适配，直接读取 Schema 即可。",
        },
      ],
      list2: [
        {
          label: "什么是智能体浏览器？",
        },
        {
          label: "智能体网络宣言",
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: "页面未找到 | Astral",
      thisPageDoesNotExist: "这个页面不存在。",
      nothingHere: "这里什么都没有。",
      thePageYouAskedFor: "你访问的页面不存在，或已被移动。",
      backToTheHomePage: "返回首页",
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral 是 Arc 的替代品吗？",
          acceptedAnswer: {
            text: "不是直接替代。Arc 重新设计了人们浏览网页的方式；Astral 则让 AI 智能体与你在同样的真实标签页中工作。两者可以并行使用。",
          },
        },
        {
          name: "我可以同时运行 Astral 和 Arc 吗？",
          acceptedAnswer: {
            text: "可以。Astral 是基于 Tauri 2 的原生桌面应用，可与 Arc、Chrome 或其他任何浏览器并行运行。想用 Spaces 和命令栏时用 Arc；想让 AI 智能体在你的标签页中工作时用 Astral。",
          },
        },
        {
          name: "Astral 有像 Arc 那样的可视化浏览界面吗？",
          acceptedAnswer: {
            text: "有。Astral 有真实标签页，能渲染普通网页，并带有聊天面板、书签和 DevTools 抽屉。它没有 Arc 的 Spaces 或 Easels。",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral 与 Arc：Arc 浏览器的智能体替代方案",
      arcReimaginedBrowsingForHumans: "Arc 为人重新设计了浏览。Astral 则让 AI 智能体与你在同样的标签页里工作。看看两者的对比。",
      breadcrumb: "面包屑导航",
      astral: "Astral",
      vsArc: "对比 Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> 对比 &middot; 智能体浏览器与 Arc",
      astralVsArcTheAgentic2: "Astral 与 Arc：<br /> <span class=\"@c6\"> Arc 浏览器的智能体替代方案 </span>",
      arcIsGenuinelyBeautifulThe: "Arc 确实很美。The Browser Company 为浏览器应有的外观与手感树立了新标准：Spaces、Easels、Little Arc、命令栏。它是近年来最用心的浏览器体验，我们对此由衷认可。",
      astralIsTheNextStep: "Astral 提出了另一个问题：如果你的 AI 智能体和你在同样的真实标签页里工作会怎样？编程智能体通过 MCP 连接，你能看到每一个动作；服务也可以通过开放的 <a href=\"/uadp\" class=\"@c3\">UADP 协议</a>向智能体描述自己的数据。了解什么是<a href=\"/agentic-browser\" class=\"@c3\">智能体浏览器</a>。",
      sideBySideAgenticAlternative: "并排对比：智能体方案与 Arc 浏览器",
      dimension: "维度",
      agentic: "（智能体）",
      arc: "Arc",
      ifYouLovedArcYou: "如果你喜欢 Arc，你也会喜欢 Astral",
      arcUsersTendToShare: "Arc 用户往往有一种共同的气质：他们希望电脑聪明地工作，而不只是渲染网页。Astral 把这种直觉推向了它的逻辑终点。",
      frequentlyAskedQuestions: "常见问题",
      whatIsAnAgenticBrowser: "什么是智能体浏览器？",
      aboutUadp: "关于 UADP",
      astralVsChrome: "Astral 与 Chrome",
      astralVsDia: "Astral 与 Dia",
      takeTheNextStepBeyond: "迈出超越 Arc 的下一步",
      downloadAstralAndSeeWhat: "下载 Astral，体验与 AI 智能体共用标签页是什么感觉。",
      downloadAstral: "下载 Astral",
    },
    data: {
      list1: [
        {
          feature: "理念",
          astral: "与 AI 智能体共用的浏览器：真实标签页，智能体与你并肩工作",
          arc: "精美的浏览：重新设计的标签页、空间和命令栏",
        },
        {
          feature: "标签页",
          astral: "真实标签页；智能体只在你与它共享的标签页中工作",
          arc: "空间、固定标签页和自动归档",
        },
        {
          feature: "AI 集成",
          astral: "智能体通过 MCP 连接并在真实标签页中工作；聊天的 Browse 模式使用你自己的模型密钥",
          arc: "Arc Max 的 AI 功能（摘要、问答）作为附加功能",
        },
        {
          feature: "隐私",
          astral: "本地优先：书签和密码留在你的设备上，机密保存在系统钥匙串中",
          arc: "通过 The Browser Company 的服务器进行云同步",
        },
        {
          feature: "开放协议",
          astral: "是：UADP 是任何人都可以实现的开放规范",
          arc: "没有开放协议；同步和 AI 层均为专有",
        },
      ],
      list2: [
        {
          title: "你希望 AI 做得更多",
          body: "Arc Max 为浏览器添加 AI 功能。在 Astral 中，你自己的编程智能体会连接到浏览器，并在你看得见的同样的标签页中工作。",
        },
        {
          title: "你在意隐私",
          body: "如果 Arc 的云同步曾让你觉得是一种妥协，Astral 会把书签和密码留在你的设备上，把机密保存在系统钥匙串中。",
        },
      ],
      list3: [
        {
          q: "Astral 是 Arc 的替代品吗？",
          a: "不是直接替代。Arc 重新设计了人们浏览网页的方式；Astral 则让 AI 智能体与你在同样的真实标签页中工作。两者可以并行使用。",
        },
        {
          q: "我可以同时运行 Astral 和 Arc 吗？",
          a: "可以。Astral 是基于 Tauri 2 的原生桌面应用，可与 Arc、Chrome 或其他任何浏览器并行运行。想用 Spaces 和命令栏时用 Arc；想让 AI 智能体在你的标签页中工作时用 Astral。",
        },
        {
          q: "Astral 有像 Arc 那样的可视化浏览界面吗？",
          a: "有。Astral 有真实标签页，能渲染普通网页，并带有聊天面板、书签和 DevTools 抽屉。它没有 Arc 的 Spaces 或 Easels。",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral 会取代 Chrome 吗？",
          acceptedAnswer: {
            text: "不完全是，至少目前还不是。Chrome 拥有丰富的扩展生态，也是大多数网站所针对测试的浏览器。Astral 是用于与 AI 智能体协作的补充型浏览器：与编程智能体一起构建和测试 Web 应用，并与当前页面对话。",
          },
        },
        {
          name: "我可以同时使用 Astral 和 Chrome 吗？",
          acceptedAnswer: {
            text: "当然可以。Astral 作为原生桌面应用（Tauri 2）运行，可与你已有的任何浏览器并存。扩展和日常账户用 Chrome；想让编程智能体在你看得见的标签页中操作并测试你的应用时用 Astral。",
          },
        },
        {
          name: "Astral 支持 Chrome 扩展吗？",
          acceptedAnswer: {
            text: "不支持——Astral 不运行 Chrome 扩展，功能通过本地应用插件来扩展。如果你依赖某个特定扩展，这部分请继续使用 Chrome。",
          },
        },
        {
          name: "Astral 支持 Windows、Mac 和 Linux 吗？",
          acceptedAnswer: {
            text: "有。Astral 基于 Tauri 2 构建，用同一套代码面向 macOS、Windows 和 Linux。桌面安装包处于 pre-alpha 阶段，Windows 版尚未在真机上验证。",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral 与 Chrome：为什么智能体浏览器胜过传统浏览器",
      chromeRendersPagesForHumans: "Chrome 为人渲染网页。Astral 让 AI 智能体与你在同样的真实标签页中工作。对比两者，看看各自何时更胜一筹。",
      breadcrumb: "面包屑导航",
      astral: "Astral",
      vsChrome: "对比 Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> 对比 &middot; 智能体浏览器与 Chrome",
      astralVsChromeWhyAn2: "Astral 与 Chrome：<br /> <span class=\"@c6\"> 为什么智能体浏览器胜过传统浏览器 </span>",
      chromeIsAMasterpieceOf: "Chrome 是渲染引擎工程的杰作——它把原始 HTML 变成供人眼阅读的像素。Astral 是另一种浏览器：你和 AI 智能体共用的真实标签页。编程智能体通过 MCP 连接，在你看得见的标签页中工作；服务也可以通过开放的 <a href=\"/uadp\" class=\"@c3\">UADP 协议</a>向智能体描述自己的数据。",
      theAgenticBrowserVsChrome: "智能体浏览器与 Chrome 之争，不在于谁渲染页面更快，而在于你的智能体是在隐藏的自动化会话中工作，还是在你看得见的同样的标签页中工作。",
      sideBySideAgenticBrowser: "并排对比：智能体浏览器与 Chrome",
      feature: "功能",
      agenticBrowser: "（智能体浏览器）",
      chrome: "Chrome",
      whenChromeStillWins: "Chrome 仍然更胜一筹的时候",
      astralIsComplementaryToChrome: "Astral 是 Chrome 的补充，而不是可直接替换的产品。我们坦诚说明它的局限。",
      whenAstralWins: "Astral 更胜一筹的时候",
      agenticWorkflowsWhereYouWant: "与编程智能体一起构建并检验 Web 应用。",
      frequentlyAskedQuestions: "常见问题",
      whatIsAnAgenticBrowser: "什么是智能体浏览器？",
      aboutUadp: "关于 UADP",
      astralVsArc: "Astral 与 Arc",
      astralVsDia: "Astral 与 Dia",
      readyToBrowseWithAn: "准备好和智能体一起浏览了吗？",
      downloadAstralTalkToAn: "下载 Astral，连接你的编程智能体，亲自感受其中的差别。",
      downloadAstral: "下载 Astral",
    },
    data: {
      list1: [
        {
          feature: "主要界面",
          astral: "真实标签页，外加可替你浏览的聊天，以及供编程智能体使用的 MCP 服务器",
          chrome: "可视化：在网页中点击、滚动、输入",
        },
        {
          feature: "数据访问",
          astral: "渲染普通网页；发布 UADP 的服务还可以返回结构化 JSON",
          chrome: "渲染 HTML，没有结构化数据层",
        },
        {
          feature: "隐私模型",
          astral: "本地优先：书签和密码留在你的设备上，机密保存在系统钥匙串中",
          chrome: "云同步的配置文件、Cookie 和第三方跟踪",
        },
        {
          feature: "扩展",
          astral: "本地应用插件；不支持 Chrome 扩展",
          chrome: "丰富的扩展生态（Manifest V3）",
        },
        {
          feature: "AI 集成",
          astral: "为智能体而备：MCP 服务器和聊天的 Browse 模式",
          chrome: "AI 外挂（Gemini Nano，可选）",
        },
        {
          feature: "与你的智能体协作",
          astral: "支持：从头到尾为智能体驱动的工作流而构建",
          chrome: "部分支持：智能体可通过 CDP 驱动，并非原生",
        },
      ],
      list2: [
        {
          title: "Chrome 扩展",
          body: "Astral 不运行 Chrome 扩展。如果你依赖某个扩展，这部分请继续使用 Chrome。",
        },
        {
          title: "DRM 流媒体",
          body: "需要 Widevine DRM 的服务无法在 Astral 内播放，这类内容请使用 Chrome。",
        },
        {
          title: "DevTools 与 Web 开发",
          body: "Chrome DevTools 依然是前端调试的黄金标准。如果你在构建或检查网页，Chrome 才是合适的工具。",
        },
      ],
      list3: [
        {
          title: "与编程智能体一起构建",
          body: "通过 MCP 连接 Claude Code、Cursor 或 VS Code。智能体在你面前的标签页中操作，而你看着它。",
        },
        {
          title: "留住测试",
          body: "把跑通的流程变成带步骤报告和截图的已保存测试，并用 astral-test 在 CI 中重放。",
        },
        {
          title: "一起调试",
          body: "网络、控制台、Error Inbox 和页面性能，与你的智能体共享。",
        },
      ],
      list4: [
        {
          q: "Astral 会取代 Chrome 吗？",
          a: "不完全是，至少目前还不是。Chrome 拥有丰富的扩展生态，也是大多数网站所针对测试的浏览器。Astral 是用于与 AI 智能体协作的补充型浏览器：与编程智能体一起构建和测试 Web 应用，并与当前页面对话。",
        },
        {
          q: "我可以同时使用 Astral 和 Chrome 吗？",
          a: "当然可以。Astral 作为原生桌面应用（Tauri 2）运行，可与你已有的任何浏览器并存。扩展和日常账户用 Chrome；想让编程智能体在你看得见的标签页中操作并测试你的应用时用 Astral。",
        },
        {
          q: "Astral 支持 Chrome 扩展吗？",
          a: "不支持——Astral 不运行 Chrome 扩展，功能通过本地应用插件来扩展。如果你依赖某个特定扩展，这部分请继续使用 Chrome。",
        },
        {
          q: "Astral 支持 Windows、Mac 和 Linux 吗？",
          a: "有。Astral 基于 Tauri 2 构建，用同一套代码面向 macOS、Windows 和 Linux。桌面安装包处于 pre-alpha 阶段，Windows 版尚未在真机上验证。",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral 与 Dia 有何不同？",
          acceptedAnswer: {
            text: "两者都把 AI 放在浏览体验的中心。Astral 让 Claude Code 等外部智能体通过 MCP 连接，并在你看得见的同样的标签页中工作，同时遵循 UADP 这一面向结构化数据的开放协议；凭据留在系统钥匙串中。Dia 则是在传统浏览器外包了一层 AI，采用专有方案。",
          },
        },
        {
          name: "Astral 是开源的吗？",
          acceptedAnswer: {
            text: "不是。Astral 可以免费下载，但源代码并未公开。公开的是协议：UADP 规范已以 MIT 许可证发布在 GitHub 上，任何服务都可以实现它，任何智能体都可以使用它。我们相信，开放协议对智能体网络至关重要。",
          },
        },
        {
          name: "Astral 的“本地优先”是什么意思？",
          acceptedAnswer: {
            text: "本地优先意味着你的书签、密码和已保存的测试都在你的设备上，凭据和你自己的模型密钥等机密保存在系统钥匙串中。Astral 目前还不支持跨设备同步。",
          },
        },
        {
          name: "Astral 能访问不支持 UADP 的服务吗？",
          acceptedAnswer: {
            text: "可以。Astral 在真实标签页中渲染普通网页，因此你可以访问任何网站。支持 UADP 的服务还会返回结构化数据，供智能体直接读取。",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral 与 Dia：基于开放协议的智能体浏览器替代方案",
      diaIsTheBrowserCompany: "Dia 是 The Browser Company 的 AI 浏览器。Astral 是本地优先的智能体浏览器，AI 智能体在你的真实标签页中工作。对比思路、隐私与协议。",
      breadcrumb: "面包屑导航",
      astral: "Astral",
      vsDia: "对比 Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> 对比 &middot; Astral 与 Dia 浏览器",
      astralVsDiaAnOpen2: "Astral 与 Dia：<br /> <span class=\"@c6\"> 基于开放协议的智能体浏览器替代方案 </span>",
      diaIsTheBrowserCompany2: "Dia 是 The Browser Company 对 AI 浏览器浪潮的回应，而且是一个有意思的回应。继承 Arc 的传统，并在浏览器引擎之上叠加原生 AI 体验，是一条合理的路线。我们尊重这份雄心。",
      astralStartsFromADifferent: "Astral 从另一个前提出发：你的 AI 智能体应该与你在同样的真实标签页中工作，并让你全程看着。编程智能体通过 MCP 连接，服务也可以通过名为 <a href=\"/uadp\" class=\"@c3\">UADP</a> 的开放协议向智能体描述自己的数据。本地优先，为<a href=\"/agentic-browser\" class=\"@c3\">智能体网络</a>而建。",
      astralVsDiaOpenProtocol: "Astral 与 Dia：开放协议遇上 AI 浏览器",
      dimension: "维度",
      openProtocolLocalFirst: "（开放协议，本地优先）",
      dia: "Dia",
      whatMakesAstralDifferent: "Astral 的与众不同之处",
      threeArchitecturalDecisionsSetAstral: "三项架构决策，让 Astral 与任何 AI 浏览器方案都不同。",
      frequentlyAskedQuestions: "常见问题",
      whatIsAnAgenticBrowser: "什么是智能体浏览器？",
      aboutUadp: "关于 UADP",
      astralVsChrome: "Astral 与 Chrome",
      astralVsArc: "Astral 与 Arc",
      tryTheOpenProtocolAgentic: "尝试基于开放协议的智能体替代方案",
      experienceWhatLocalFirstOpen: "体验本地优先的浏览：你的 AI 智能体与你在同样的标签页中工作。免费下载，无需账户。",
      downloadAstral: "下载 Astral",
    },
    data: {
      list1: [
        {
          feature: "模型",
          astral: "与 AI 智能体通过 MCP 共用的真实浏览器标签页",
          dia: "AI 增强的浏览器：浏览器引擎之上叠加一层 AI",
        },
        {
          feature: "协议",
          astral: "开放的 UADP：结构化 JSON，通过 /.well-known/uadp.json 自动发现",
          dia: "基于标准 HTTP / HTML 的专有 AI 层",
        },
        {
          feature: "隐私 / 本地优先",
          astral: "本地优先：书签和密码存于本地数据库，机密保存在系统钥匙串中",
          dia: "云端支持的 AI 功能；数据在服务器端处理",
        },
        {
          feature: "智能体接入",
          astral: "MCP 服务器：Claude Code、Cursor、VS Code 或任何 MCP 客户端都能操作标签页并运行测试",
          dia: "浏览器内的 AI 侧边栏",
        },
        {
          feature: "开放协议",
          astral: "UADP 规范已发布在 GitHub 上（MIT）；Astral 应用可免费下载",
          dia: "专有产品；没有公开的协议规范",
        },
      ],
      list2: [
        {
          title: "开放的 UADP 协议",
          body: "UADP 不是产品，而是一份规范。服务发布 /.well-known/uadp.json 清单，智能体自动发现它，数据以结构化 JSON Schema 类型返回。无需解析 HTML，没有脆弱的抓取。任何开发者都可以实现 UADP。",
          link: {
            label: "阅读规范",
          },
        },
        {
          title: "智能体在你的真实标签页中",
          body: "连接 Claude Code、Cursor、VS Code 或任何 MCP 客户端。智能体操作你正在看的标签页，权限由你设定，每次调用都有记录。",
        },
        {
          title: "机密留在本地",
          body: "凭据和你自己的模型密钥保存在系统钥匙串中。测试只引用凭据的名称，由 Astral 输入，所以智能体永远看不到它。",
        },
      ],
      list3: [
        {
          q: "Astral 与 Dia 有何不同？",
          a: "两者都把 AI 放在浏览体验的中心。Astral 让 Claude Code 等外部智能体通过 MCP 连接，并在你看得见的同样的标签页中工作，同时遵循 UADP 这一面向结构化数据的开放协议；凭据留在系统钥匙串中。Dia 则是在传统浏览器外包了一层 AI，采用专有方案。",
        },
        {
          q: "Astral 是开源的吗？",
          a: "不是。Astral 可以免费下载，但源代码并未公开。公开的是协议：UADP 规范已以 MIT 许可证发布在 GitHub 上，任何服务都可以实现它，任何智能体都可以使用它。我们相信，开放协议对智能体网络至关重要。",
        },
        {
          q: "Astral 的“本地优先”是什么意思？",
          a: "本地优先意味着你的书签、密码和已保存的测试都在你的设备上，凭据和你自己的模型密钥等机密保存在系统钥匙串中。Astral 目前还不支持跨设备同步。",
        },
        {
          q: "Astral 能访问不支持 UADP 的服务吗？",
          a: "可以。Astral 在真实标签页中渲染普通网页，因此你可以访问任何网站。支持 UADP 的服务还会返回结构化数据，供智能体直接读取。",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: "你的智能体，你的标签页",
        body: "一键连接 Claude Code、Cursor、VS Code 或任何 MCP 客户端。智能体读取精简的页面快照，并在你看得见的真实标签页中点击、输入和导航，使用的是受信任的原生输入。",
      },
      {
        title: "带证据的测试运行",
        body: "astral.test、step 和 expect 会为每一步生成报告：标出点击位置的截图、网络与控制台证据、页面性能，以及可选的运行录像。",
      },
      {
        title: "可保存、可复现的测试",
        body: "测试存放在你仓库的 .astral/tests 中，并关联它所验证的工单。智能体在 Astral 中打开测试，由你按下 ▶ 播放，以慢动作观看、暂停或逐步执行。",
      },
      {
        title: "凭据留在钥匙串中",
        body: "脚本按名称引用凭据。Astral 自己输入机密，且仅限于项目自己的源，并在每个结果、报告和日志中将其屏蔽。智能体从不会看到它。",
      },
      {
        title: "与智能体共享的 DevTools",
        body: "网络、控制台、把失败分组并关联到引发它们的那次点击的 Error Inbox，以及带 Web Vitals 的页面性能。数据在刷新后依然保留，智能体读取的是同一份数据。",
      },
      {
        title: "一切由你掌控",
        body: "选择智能体可以看到哪些面板，开启或关闭工具组，并通过实时活动流和审计日志跟踪每一次调用。",
      },
    ],
    t: {
      mcpServerMacosAndLinux: "MCP 服务器 · macOS 和 Linux",
      builtForAgenticDevelopment: "为智能体开发而生",
      astralIsAnMcpServer: "Astral 是一个用于测试你所构建页面的 MCP 服务器。你的编程智能体驱动你眼前的标签页，你能清楚看到它做的每一件事。",
      connectInOneLine: "一行命令完成连接",
      turnOnDeveloperModeThen: "开启开发者模式，然后使用“设置 &rarr; 开发者”中的一键配置，或把它显示的命令粘贴到终端中。",
      terminal: "终端",
      commandThatAddsAstralAs: "在 macOS 上将 Astral 作为 MCP 服务器添加到 Claude Code 的命令",
      thePathIsWhereMacos: "该路径是 macOS 安装 Astral 的位置；设置中会显示适用于你的安装的确切命令。开发者模式已在 macOS 和 Linux 上验证，在 Windows 上已实现，但尚未验证。Cursor、VS Code、Claude Desktop 和 Windsurf 同样支持一键配置。",
      aTestYourAgentCan: "智能体能写、你也能回放的测试",
      checkoutAstralJs: "checkout.astral.js",
      credentialShopDemoIsA: "<code class=\"@c11\">credential: 'shop.demo'</code> 是 <code class=\"@c11\">.astral/config.json</code> 中的一个名称；密码本身来自系统钥匙串，显示为 ••••••。",
    },
  },
  bookmarks: {
    points: [
      "地址栏中的 ☆，或 ⌘D / Ctrl+D，可保存页面；★ 可让你重命名或将其移入文件夹。",
      "工作区侧边栏中的“书签”区域，带文件夹和不区分大小写与重音的搜索。",
      "导入时保留文件夹结构，跳过你已有的内容，并且绝不会写入另一个浏览器的文件。",
      "随时可将全部内容导出为标准的书签 HTML 文件。",
    ],
    t: {
      localNoAccount: "本地 · 无需账户",
      bookmarksThatStayOnYour: "书签留在你的设备上",
      bringYourBookmarksWithYou: "一键带上你的书签。它们存放在你机器上的本地数据库中：无需账户，没有服务器，没有任何内容离开设备。",
      importFrom: "导入自",
      completeOnMacosWhereSome: "在 macOS 上可完整导入，其中部分浏览器的数据需要“完全磁盘访问权限”（或 HTML 导出文件）；在 Windows 和 Linux 上则尽力而为。",
      htmlFile: "HTML 文件",
    },
  },
  chatBrowse: {
    points: [
      "在聊天输入框中开启“浏览”，聊天就能打开、读取并点击浏览一个标签页。",
      "每一步都会在对话中实时显示，随时一键即可停止。",
      "在提交、付款或删除任何内容之前，它都会先询问。已保存的密码绝不会传给模型。",
      "使用你自己的模型密钥运行：页面内容只会发送给你所选择的提供商。",
    ],
    t: {
      previewBringYourOwnKey: "预览 · 自带密钥",
      aChatThatCanUse: "能使用浏览器的聊天",
      noCodingAgentNeededAsk: "无需编程智能体。让 Astral 的聊天去查点东西，或在某个网站上试走一遍流程，它会在真实标签页中工作，而你可以全程观看。",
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
        title: "在页面无法触及之处测量",
        body: "采集器运行在隔离的环境中，页面既看不到也无法伪造它。涵盖标签页展示的每个文档：加载阶段、FCP、LCP 及其元素、INP，以及按类型和体积划分的资源。",
      },
      {
        title: "坦诚呈现缺口",
        body: "引擎无法测量的内容显示“不可用”，尚未发生的内容显示“等待中”，绝不会显示为 0。",
      },
      {
        title: "变慢了吗？",
        body: "Astral 运行期间会保留每个页面最近几次的加载记录，并将每项指标与其中位数比较：更好、持平或更差。",
      },
      {
        title: "智能体与报告使用同样的数字",
        body: "智能体调用 page_performance；测试报告包含本次运行中每次导航的性能表。",
      },
      {
        title: "智能体可以演示给你看",
        body: "通过 devtools_show，智能体会在讲解发现的同时，把 DevTools 抽屉打开到“问题”“网络”“控制台”或“性能”，或某个请求的耗时详情。",
      },
    ],
    t: {
      devtoolsPerformance: "DevTools · 性能",
      webVitalsYouAndYour: "你和智能体都能读懂的 Web Vitals",
      thePerformanceTabOfThe: "DevTools 抽屉的“性能”标签页会用绿、黄、红为每次加载评级，用一句话解释慢在哪里，并绘制加载时间线。",
      ratingThresholdsForEachMetric: "各项指标的评级阈值",
      metric: "指标",
      good: "良好",
      poor: "较差",
      theWebVitalsThresholdsOn: "Web Vitals 的阈值。在 macOS 和 Linux 上，WebKit 引擎不报告 CLS、长任务或 JavaScript 内存，因此这些项显示为“不可用”。",
    },
  },
  docsSection: {
    topics: [
      {
        title: "快速上手",
        text: "安装 Astral，开启开发者模式，并从智能体发出你的第一次调用。",
      },
      {
        title: "连接你的智能体",
        text: "为 Claude Code、Codex、VS Code、Cursor、Windsurf 等提供一条命令，或手动配置。",
      },
      {
        title: "工具参考",
        text: "按权限组列出的每一个 MCP 工具及每个参数的类型，由服务器自身生成。",
      },
      {
        title: "已保存的测试",
        text: "把测试过的流程保存在你的仓库中，环境和凭据存放在系统钥匙串里。",
      },
      {
        title: "在 CI 中运行",
        text: "用 astral-test 回放已保存的测试，支持退出码、JUnit 和 NDJSON 输出。",
      },
    ],
    t: {
      documentation: "文档",
      docs: "文档",
      fromTheFirstInstallTo: "从第一次安装到在 CI 中运行测试：如何连接你的智能体、它能调用什么，以及如何保留它测试过的内容。",
      readTheDocs: "阅读文档",
      alsoIn: "另见",
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: "<span class=\"@c12\"></span> Pre-alpha · v0.2",
      downloadAstral: "下载 Astral",
      nativeDesktopBuildsForMacos: "适用于 macOS、Windows 和 Linux 的原生桌面版本。免费下载，本地运行，凭据保存在你的系统钥匙串中。",
      astralDesktop: "Astral 桌面版",
      unsignedBuildInstallAtYour: "未签名的构建 · 是否安装由你自行决定",
      astralIsInPreAlpha: "Astral 处于 pre-alpha 阶段，发布时<strong class=\"@c13\">没有 Apple 或 Microsoft 的代码签名证书</strong>。当你尝试打开安装包时，macOS Gatekeeper 和 Windows SmartScreen<strong class=\"@c13\">会发出警告</strong>。下载即表示你接受自己安装的软件尚未经过操作系统厂商的公证。待项目脱离 pre-alpha 后，我们会引入签名。",
      howToBypassTheOs: "如何绕过系统警告",
      macos: "macOS",
      macosAttachesAComApple: "macOS 会给浏览器下载的每个文件加上 <code class=\"@c14\">com.apple.quarantine</code> 标记。在该标记被移除之前，Gatekeeper 会阻止应用运行，即使你已在“系统设置”中允许来自任何来源的应用。",
      ifYouAlreadyMovedAstral: "<strong class=\"@c13\">如果你已经把 Astral 移到了“应用程序”</strong>，但它拒绝打开（提示“已损坏”或“无法验证”），请运行：",
      thenDoubleClickAstralAlternative: "然后双击 Astral。另一种做法：在挂载<em>之前</em>先清理 <code class=\"@c14\">.dmg</code>：",
      windows: "Windows",
      whenSmartscreenSaysWindowsProtected: "当 SmartScreen 提示<em>“Windows 已保护你的电脑”</em>时，点击<strong class=\"@c13\">更多信息</strong> → <strong class=\"@c13\">仍要运行</strong>。",
      linux: "Linux",
      makeTheAppimageExecutableAnd: "让 AppImage 可执行并运行：",
      orInstallTheDebOn: "或者在 Debian/Ubuntu 上安装 <code class=\"@c14\">.deb</code>：",
      developerToolsAvailability: "开发者工具与可用性",
      developerTools: "开发者工具",
      theCiRunnerIsPublished: "CI 运行器已发布。MCP 桥接器没有单独的下载：它随每个桌面安装包一起提供。编辑器扩展和 Claude Code 插件尚未发布，列出它们是为了让你知道接下来会有什么；下方没有任何死链。",
      onceItIsPublished: "发布后",
      opensInANewTab: "（在新标签页中打开）",
      comingSoon: "即将推出",
    },
  },
  editorIntegrations: {
    setupFacts: [
      "合并到现有文件中，并保留其他所有服务器和键",
      "修改前会先备份该文件；运行两次不会产生任何变化",
      "只写入二进制文件的路径：不含令牌，不含机密",
      "--dry-run 显示差异，--instructions 把 Astral 的部分添加到 AGENTS.md 中",
    ],
    extensionPoints: [
      "在 Test Explorer 中的已保存测试和集合，通过 astral-test 运行",
      "失败会落在出错步骤所在的那一行，并以差异形式显示期望值与实际值",
      "每个测试文件上方都有 ▶ 运行 和 ▶ 在 Astral 中打开",
      "绝不会把非 readOnly 的测试发送到受保护的环境",
    ],
    t: {
      mcpExtensionsPlugins: "MCP · 扩展 · 插件",
      worksWithYourEditorAnd: "适用于你的编辑器和智能体",
      oneCommandRegistersAstralS: "一条命令即可把 Astral 的 MCP 服务器注册到你已在使用的客户端，并给你的智能体一份简短的测试指南。",
      astralMcpSetupClientX: "astral-mcp setup --client &lt;x&gt;",
      astralMcpSetupListShows: "<code class=\"@c11\">astral-mcp setup --list</code> 会列出每个客户端及其是否已安装；<code class=\"@c11\">--client all-detected</code> 会为它们全部配置。",
      vsCodeExtension: "VS Code 扩展",
      comingSoon: "即将推出",
      visualStudioMarketplaceAndOpen: "Visual Studio Marketplace 和 Open VSX：Cursor、Windsurf、Antigravity、VSCodium",
      inVsCode1101: "在 VS Code 1.101 及更高版本中，它还会为你注册 Astral MCP 服务器。",
      claudeCodePlugin: "Claude Code 插件",
      theAstralTestingSkill: "The astral-testing skill",
      whenToReachForAstral: "何时该用 Astral，如何保存、运行和阅读测试，以及凭据规则：绝不索要或打印机密。",
      notPublishedYetOnceIt: "尚未发布。发布后，只需两条命令即可安装：",
      thePluginBringsTheSkill: "插件提供该技能；<code class=\"@c11\">astral-mcp setup --client claude-code</code> 负责连接服务器。",
      anyAgentThatReadsAgents: "任何读取 AGENTS.md 的智能体",
      codexCursorAntigravityGeminiMd: "Codex、Cursor、Antigravity · Gemini CLI 使用 GEMINI.md",
      instructionsAddsTheSameGuide: "<code class=\"@c13\">--instructions</code> 会把同样的指南（更简短）添加到 <code class=\"@c13\">astral:begin</code> 与 <code class=\"@c13\">astral:end</code> 标记之间。再次运行会替换该块，而不是重复添加。",
      jetbrainsPluginComing: "JetBrains <span class=\"@c15\">插件即将推出</span>",
      todayClientJetbrainsPrintGives: "目前：<code class=\"@c11\">--client jetbrains --print</code> 会给出用于 AI Assistant 的 MCP 设置的 JSON。",
    },
  },
  footer: {
    t: {
      astral: "Astral",
      astral2: "ASTRAL",
      theAgenticBrowserForThe: "面向智能体时代的智能体浏览器。",
      by: "由",
      perseusoftPerseusoftTech: "PerseuSoft 出品 — perseusoft.tech",
      visitPerseusoftTech: "访问 perseusoft.tech",
      perseusoft: "PerseuSoft",
      product: "产品",
      forDevelopers: "面向开发者",
      docs: "文档",
      savedTests: "已保存的测试",
      runInCi: "在 CI 中运行",
      editorsAndAgents: "编辑器与智能体",
      plugins: "插件",
      features: "功能",
      downloads: "下载",
      whyAstral: "为什么选择 Astral",
      protocol: "协议",
      uadp: "UADP",
      githubRepo: "GitHub 仓库",
      manifesto: "宣言",
      compare: "对比",
      vsChrome: "对比 Chrome",
      vsArc: "对比 Arc",
      vsDia: "对比 Dia",
      perseusoftAllRightsReserved: "PerseuSoft。保留所有权利。",
      builtWithTauriSolidJs: "基于 Tauri · Solid.js · UADP 构建",
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: "ASTRAL / 智能体浏览器",
      yourAgentYourBrowserThe: "你的智能体。<br />你的浏览器。<br /><span>同样的标签页。</span>",
      buildDebugAndTestAlongside: "与你的 AI 智能体一起构建、调试和测试。把你的编程工具连接到 Astral，看着每一个动作，并留下值得反复运行的测试。",
      downloadAstral: "下载 Astral <span aria-hidden=\"true\">↓</span>",
      seeHowItWorks: "了解其工作方式 <span aria-hidden=\"true\">↗</span>",
      freePreAlphaMacosWindows: "免费 · Pre-alpha · macOS、Windows 和 Linux<br />开发者工具已在 macOS 和 Linux 上验证；Windows 尚未验证。",
      illustrativeWorkflowAnAgentChecks: "示意工作流：智能体检查本地结账页面并保存一个可复用的测试",
      astral: "Astral",
      sharedWorkspace: "共享工作区",
      localhost3000Checkout: "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      yourLocalApp: "你的本地应用",
      almostYours: "几乎属于你了。",
      a: "A",
      studioEssentials: "Studio 必备",
      sampleCheckout: "示例结账",
      subtotal: "小计",
      shipping: "运费",
      free: "免费",
      placeOrder: "提交订单 <span aria-hidden=\"true\">↗</span>",
      agentChecksThisStep: "↖ 智能体检查这一步",
      agentActivity: "智能体活动",
      checkTheCheckoutFlowAnd: "“检查结账流程并保存一个测试。”",
      openYourLocalApp: "打开你的本地应用",
      inspectTheCheckout: "检查结账页面",
      verifyTheConfirmation: "验证确认页",
      reusableTest: "✓ 可复用的测试",
      checkoutTestTs: "checkout.test.ts",
      youSeeThePageYour: "<span class=\"@c16\" aria-hidden=\"true\"></span> 你看到页面，你的智能体看到上下文。<span>示意工作流</span>",
      mcpClientCompatibility: "MCP 客户端兼容性",
      bringYourCodingAgent: "带上你的编程智能体",
      claudeCode: "Claude Code",
      cursor: "Cursor",
      vsCode: "VS Code",
      anyMcpClient: "任何 MCP 客户端",
      connectionDetails: "连接详情 ↗",
    },
  },
  howDifferent: {
    others: [
      {
        name: "Playwright MCP",
        body: "让智能体通过 Playwright 驱动 Chromium、Firefox 或 WebKit 的成熟方式。它可以保存 trace 和视频并生成 Playwright 代码，而且 Playwright 能扩展到大规模并行测试套件。",
      },
      {
        name: "浏览器扩展",
        body: "把智能体放进你已在使用的浏览器，带着你日常的配置文件和已登录的网站。除了扩展本身，无需安装任何新东西。",
      },
    ],
    adds: [
      {
        title: "证据报告",
        body: "每次运行的报告中，每一步都有一张标出点击位置的截图，以及该步骤的请求、控制台错误和性能数据。",
      },
      {
        title: "无需令牌的回放",
        body: "已保存的测试通过你仓库中的脚本回放，可在应用内用 ▶ 播放，或在 CI 中用 astral-test。每次运行都不需要调用模型。",
      },
      {
        title: "受保护的环境",
        body: "生产环境可以标记为受保护，此后只有保存为 readOnly 的测试才能在那里运行。",
      },
      {
        title: "同样的 DevTools",
        body: "对于你允许它访问的标签页，智能体读取的网络、控制台、Error Inbox 和性能数据，与你在 DevTools 抽屉中看到的完全一致。",
      },
      {
        title: "钥匙串凭据",
        body: "测试只写凭据的名称；Astral 在项目的源上输入它。智能体永远不会收到机密。",
      },
    ],
    t: {
      howIsAstralDifferentFrom: "Astral 与 Playwright MCP 或浏览器扩展有何不同？",
      bothAreGoodToolsAnd: "二者都是好工具，你可以与 Astral 搭配使用。下面是它们各自围绕的核心。",
      whatAstralAdds: "Astral 的补充之处",
    },
  },
  navigation: {
    t: {
      mainNavigation: "主导航",
      astral: "ASTRAL",
      developers: "开发者",
      features: "功能",
      whyAstral: "为什么选择 Astral",
      uadp: "UADP",
      docs: "文档",
      downloads: "下载",
      openMenu: "打开菜单",
      closeMenu: "关闭菜单",
      language: "语言",
      theme: "主题",
      themeSystem: "跟随系统",
      themeLight: "浅色",
      themeDark: "深色",
    },
  },
  plugins: {
    types: [
      {
        name: "音乐",
      },
      {
        name: "视频",
      },
      {
        name: "任务",
      },
      {
        name: "笔记",
      },
      {
        name: "消息",
      },
      {
        name: "通用",
      },
    ],
    facts: [
      {
        title: "选择类型，得到界面",
        body: "插件声明自己是什么。音乐播放器会得到“正在播放”胶囊和带有队列与曲库的播放器面板；其他类型目前通过通用操作面板使用。",
      },
      {
        title: "无需切换应用即可控制",
        body: "在 Astral 中播放、暂停、跳过或从队列中挑选，而音频继续在你的应用中播放。每个插件只获得你在配对时批准的权限范围。",
      },
      {
        title: "已配对、本地、限定范围",
        body: "插件只通过 127.0.0.1 与 Astral 通信。你用 6 位数字码配对每个应用，其令牌存放在系统钥匙串中，每个操作都会记入审计日志。",
      },
      {
        title: "无需安装 SDK",
        body: "契约是 HTTP、JSON 和服务器发送事件。插件 SDK 指南会逐步讲解，并提供模拟插件和一致性测试套件供你测试。",
      },
    ],
    t: {
      yourLocalAppsInsideAstral: "你的本地应用，就在 Astral 里",
      pluginsLetTheAppsAlready: "插件让你电脑上已在运行的应用（音乐播放器、任务列表、你的笔记）在打开期间出现在 Astral 中。",
      pluginTypes: "插件类型",
    },
  },
  productOverview: {
    benefits: [
      {
        title: "看见你的智能体所见。",
        body: "在真实的浏览器标签页中工作。在智能体工作的同时，检查同一个页面、请求和控制台错误。",
        label: "探索开发者工作流",
      },
      {
        title: "留下测试，而不只是聊天记录。",
        body: "把可复现的测试连同截图和步骤报告保存在你的仓库中。回放时，每次运行都无需调用模型。",
        label: "探索已保存的测试",
      },
      {
        title: "把凭据留在钥匙串里。",
        body: "测试按名称引用凭据。Astral 在项目的源上输入它，而不会把机密传给你的智能体。",
        label: "看看 Astral 有何不同",
      },
    ],
    t: {
      lessHandoffMoreBuilding: "更少交接。更多构建。",
      fromItShouldWorkTo: "从“应该能用”<br />到亲眼看到它能用。",
      aBrowserBuiltForThe: "专为你、你的应用和你的编程智能体之间的循环而打造的浏览器。",
    },
  },
  provenTests: {
    points: [
      {
        title: "是报告，而不是口头保证",
        body: "每次运行都会写出 report.html 和 report.json：每一步一张标出点击位置的截图、该步骤的网络请求、控制台错误和 Error Inbox 分组、每次导航的性能，以及可选的录像。",
      },
      {
        title: "▶ 播放，无需令牌即可回放",
        body: "已保存的测试是 .astral/tests 中的一个脚本，随你的仓库做版本管理并关联其工单。▶ 播放、test_run 和 CI 运行器执行的是该脚本，而不是模型，因此回放不消耗令牌，每次运行的步骤也完全一致。",
      },
      {
        title: "集合与环境",
        body: "把测试编入有序的集合，并按 .astral/config.json 在本地、预发布或生产环境运行。集合按顺序在同一个可见标签页中运行，并写出一份附有每个测试链接的汇总报告。",
      },
      {
        title: "生产环境保持受保护",
        body: "把某个环境标记为受保护后，只有保存为 readOnly 的测试才能在其上运行。智能体会得到明确的拒绝，集合会连同原因跳过其余测试，并且应用会在运行任何内容之前先询问。",
      },
      {
        title: "历史一目了然",
        body: "每次回放都会加入本地运行历史，保存在这台机器上，绝不会进入仓库。“测试”面板按环境以绿点和红点显示最近的运行；智能体通过 test_history 读取同样的历史。",
      },
      {
        title: "亲自观看，或让智能体按下播放",
        body: "默认情况下，智能体会以暂停状态打开测试，由你按下 ▶ 播放：慢动作、暂停、逐步执行。进行演示时，它可以自己开始播放，并把 DevTools 打开到它想展示给你的视图。运行会标注智能体的名称，你始终保有暂停、单步和停止的控制权。",
      },
    ],
    t: {
      savedTestsMacosAndLinux: "已保存的测试 · macOS 和 Linux",
      testsYourAgentsCanProve: "智能体可以自证的测试",
      whenAnAgentSaysA: "当智能体说某个流程可以运行时，它会把这次运行交给你：每一步做了什么、页面作何回应，以及一个你可以自己回放的测试。",
      oneFileDescribesWhereTests: "一个文件说明测试可以在哪里运行",
      environmentsCollectionsAndCredentialsLive: "环境、集合和凭据都在 <code class=\"@c14\">.astral/config.json</code> 中。机密绝不会写在那里：它只是对系统钥匙串、<code class=\"@c13\">ASTRAL_TEST_*</code> 变量或被 git 忽略的本地文件的引用，Astral 会拒绝明文密码。",
      astralConfigJson: ".astral/config.json",
      exampleProjectConfigurationWithA: "示例项目配置，包含一个受保护的 prod 环境和一个 smoke 集合",
    },
  },
  runInCi: {
    stats: [
      {
        label: "一个二进制文件，无需捆绑浏览器",
      },
      {
        label: "引擎启动",
      },
      {
        label: "每个测试",
      },
      {
        label: "运行器内存，外加浏览器",
      },
    ],
    exitCodes: [
      {
        text: "所选测试全部通过",
      },
      {
        text: "有测试失败：应用没有按测试预期运行",
      },
      {
        text: "用法或配置错误：未知的测试、环境或凭据",
      },
      {
        text: "引擎：未找到浏览器，或浏览器未能启动",
      },
    ],
    t: {
      astralTestHeadlessRunner: "astral-test · 无头运行器",
      runThemInCi: "在 CI 中运行",
      astralTestRunsTheSame: "<code class=\"@c17\">astral-test</code> 无需打开 Astral 即可运行同样的已保存测试：可在 GitHub Actions、GitLab 中，或在你的智能体循环里运行。同样的集合，同样的受保护环境规则。",
      measuredOnMacosWithChrome: "在 macOS 上用 Chrome 对一个演示应用测得。不包含浏览器自身的内存。",
      dropItIntoAWorkflow: "放进工作流",
      githubWorkflowsE2eYml: ".github/workflows/e2e.yml",
      junitForYourCiS: "为 CI 的测试视图提供 JUnit，并为每个测试附上一份 <code class=\"@c11\">report.html</code> 作为构建产物。在 CI 中，凭据来自 <code class=\"@c11\">ASTRAL_TEST_*</code> 机密；钥匙串留在应用中，每个已解析的机密在输出中都会被屏蔽。",
      outputAnAgentCanAct: "智能体可以据此行动的输出",
      withReporterJsonOneJson: "使用 <code class=\"@c17\">--reporter json</code> 时，每行一个 JSON 事件：哪一步失败、期望是什么、页面显示了什么、URL、目标周围页面树的摘录、失败的请求和控制台错误。",
      stdoutNdjson: "stdout · NDJSON",
      trimmedFromARealRun: "截取自一次真实运行（字段已省略）。每一行都带有 <code class=\"@c11\">type</code> 和 <code class=\"@c11\">schemaVersion</code>；<code class=\"@c11\">run_end</code> 始终排在最后。",
      exitCodes: "退出码",
      engineCdp: "--engine cdp",
      googleChromeChromiumOrMicrosoft: "机器上已有的 Google Chrome、Chromium 或 Microsoft Edge，或你以 DevTools 启动的任意浏览器（<code class=\"@c13\">--cdp-url</code>）。完整渲染、截图和视频，不下载任何东西。",
      engineLiteExperimental: "--engine lite <span class=\"@c18\">实验性</span>",
      lightpandaOpensInANew: "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\">（在新标签页中打开）</span></a>（如果你已安装）：支持 DOM 和 JavaScript 但不渲染，用页面树取代截图。尚未验证或测量。Lightpanda 采用 AGPL-3.0；astral-test 仅将其作为独立进程启动。",
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: "运行位置",
        astral: "在你正在查看的标签页中，每个项目使用独立的配置文件",
        classic: "在单独的浏览器中，通常为无头模式，每次运行时启动",
      },
      {
        aspect: "查看发生了什么",
        astral: "实时观看，或按下 ▶ 播放，以慢动作逐步回放",
        classic: "运行结束后再打开的 trace、日志和视频",
      },
      {
        aspect: "凭据",
        astral: "系统钥匙串；由 Astral 输入，智能体永远看不到",
        classic: "通常是测试进程可以读取的环境变量或 .env 文件",
      },
      {
        aspect: "调试上下文",
        astral: "网络、控制台、Error Inbox 和性能，与智能体共享",
        classic: "测试收集到什么就是什么，事后再读",
      },
      {
        aspect: "最擅长",
        astral: "日常循环：你和智能体一起构建并检查某个流程",
        classic: "CI 中的大型测试套件，跨多个浏览器引擎并行运行",
      },
    ],
    t: {
      theSameTabNotA: "是同一个标签页，而不是隐藏的标签页",
      howAstralComparesWithClassic: "Astral 与传统无头自动化的对比。",
      astralComparedWithClassicHeadless: "Astral 与传统无头浏览器自动化的对比",
      aspect: "方面",
      astral: "Astral",
      classicHeadlessAutomation: "传统无头自动化",
      astralDoesnTReplaceYour: "Astral 不会取代你的 CI 测试套件。在你与智能体一起构建和审阅流程的地方使用它；同样的已保存测试随后可通过 <a href=\"#ci\" class=\"@c21\">astral-test</a> 在 CI 中以无头方式运行，与你已有的测试套件并存。",
    },
  },
  layout: {
    defaultDescription: "Astral 是智能体浏览器：AI 智能体与你在同样的真实标签页里工作。连接 Claude Code、Cursor 或任何 MCP 客户端，保存可复现的测试，并把凭据留在系统钥匙串中。",
    imageAlt: "Astral — 智能体浏览器",
    breadcrumbHome: "首页",
  },
  downloads: {
    groups: {
      desktop: "Astral 桌面版",
      cli: "astral-test · CI 运行器",
      mcp: "MCP 桥接器",
      editor: "编辑器扩展",
      agent: "智能体插件",
      engine: "可选引擎",
    },
    items: {
      "desktop-macos-arm64": {
        label: "macOS · Apple Silicon",
        note: "未签名的 pre-alpha 构建。",
      },
      "desktop-macos-x64": {
        label: "macOS · Intel",
        note: "未签名的 pre-alpha 构建。",
      },
      "desktop-windows-x64": {
        label: "Windows 10/11",
        note: "开发者工具已在 Windows（WebView2）上实现，但尚未在真实机器上验证。",
      },
      "desktop-linux-appimage": {
        label: "Linux · AppImage",
        note: "开发者工具需要 WebKitGTK 2.40 或更高版本；已在 X11 上验证，Wayland 尚未验证。",
      },
      "desktop-linux-deb": {
        label: "Linux · Debian/Ubuntu",
        note: "开发者工具需要 WebKitGTK 2.40 或更高版本；已在 X11 上验证，Wayland 尚未验证。",
      },
      "astral-test-macos-arm64": {
        label: "astral-test · macOS Apple Silicon",
        note: "单个二进制文件。使用你已有的 Chrome、Chromium 或 Edge。",
      },
      "astral-test-macos-x64": {
        label: "astral-test · macOS Intel",
        note: "单个二进制文件。使用你已有的 Chrome、Chromium 或 Edge。",
      },
      "astral-test-linux-x64": {
        label: "astral-test · Linux x64",
        note: "适用于 GitHub Actions ubuntu-latest 等自带 Chrome 的 CI 运行器。",
      },
      "astral-test-windows-x64": {
        label: "astral-test · Windows x64",
        note: "单个二进制文件。使用你已有的 Chrome、Chromium 或 Edge。",
      },
      "astral-mcp": {
        label: "astral-mcp",
        note: "没有单独的下载：它随每个 Astral 桌面安装包一起提供。",
      },
      "vscode-marketplace": {
        label: "VS Code 扩展 · Visual Studio Marketplace",
        note: "适用于 VS Code 的 Astral Tests（perseusoft.astral-tests）。",
      },
      "vscode-open-vsx": {
        label: "VS Code 扩展 · Open VSX",
        note: "适用于 Cursor、Windsurf、Antigravity 和 VSCodium 的同一扩展。",
      },
      "claude-code-plugin": {
        label: "Claude Code 插件",
        note: "astral-testing 技能：何时使用 Astral，以及如何保存、运行和阅读测试。",
      },
      lightpanda: {
        label: "Lightpanda（可选引擎）",
        note: "astral-test 的实验性轻量引擎：支持 DOM 和 JavaScript 但不渲染。AGPL-3.0，由你自行安装；Astral 从不捆绑或下载它。",
      },
    },
    officialRepository: "官方仓库",
    download: "下载",
    island: {
      copy: "复制",
      copied: "已复制",
      copyCommand: "复制命令：{command}",
      commandCopied: "命令已复制",
      downloadFor: "下载 {label} 版",
      pickPlatform: "选择你的平台：",
      firstOpenOn: "在 {label} 上首次打开",
      everyPlatform: "所有平台",
      comingSoon: "即将推出",
      whyUnsigned: "为什么未签名，以及各平台的说明 ↓",
      released: "发布于 {date}",
      manifestNotLive: "清单尚未上线",
      notes: {
        macos: {
          headline: "macOS 会给每个下载文件加上 com.apple.quarantine 标记，因此 Gatekeeper 会拒绝首次打开。这个构建是未签名的，而不是损坏的。",
          commandLabel: "在打开 .dmg 之前运行这条命令",
          secondary: "已经移到“应用程序”了吗？",
        },
        windows: {
          headline: "SmartScreen 会提示“Windows 已保护你的电脑”。该安装包没有 Microsoft 签名，因此 Windows 没有可供核对的依据。",
          commandLabel: "在该对话框中",
          clickPath: "更多信息 → 仍要运行",
        },
        linuxAppimage: {
          headline: "Linux 上没有系统警告。AppImage 只需要可执行权限位。",
          commandLabel: "下载之后",
        },
        linuxDeb: {
          headline: "Linux 上没有系统警告。使用 dpkg 安装该软件包。",
          commandLabel: "下载之后",
        },
        unknown: {
          headline: "预发布构建未经签名：首次打开 Astral 时，macOS Gatekeeper 和 Windows SmartScreen 会发出警告。在下方选择一个平台，此说明会显示对应的确切命令。",
        },
      },
    },
  },
};
