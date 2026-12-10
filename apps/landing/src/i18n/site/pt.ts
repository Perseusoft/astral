import type { SiteOverride } from "./types";

/** Site texts for locale `pt`. Rules in `./README.md`. */
export const pt: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "O que é o Astral e como ele se diferencia do Chrome ou do Arc?",
          acceptedAnswer: {
            text: "O Astral é o navegador agêntico para a era agêntica: agentes de IA e você trabalham nas mesmas abas reais do navegador. Agentes de programação se conectam via MCP para controlar e testar as páginas que você constrói enquanto você acompanha, e os agentes do próprio Astral usam o UADP (Universal Agentic Data Protocol) para acessar serviços por meio de dados estruturados, em vez de HTML.",
          },
        },
        {
          name: "O que é o UADP (Universal Agentic Data Protocol)?",
          acceptedAnswer: {
            text: "UADP é uma especificação de protocolo que permite aos serviços descrever e expor dados estruturados a agentes de IA como JSON em vez de HTML, localizada em /.well-known/uadp.json. Ela dá aos agentes uma alternativa tipada ao scraping da web.",
          },
        },
        {
          name: "Claude Code, Cursor ou outros clientes MCP podem usar o Astral?",
          acceptedAnswer: {
            text: "Sim, verificado no macOS e no Linux (implementado, mas ainda não verificado no Windows). O Astral é um servidor MCP: conecte o Claude Code, o Cursor, o VS Code ou qualquer cliente MCP com a configuração de um clique em Ajustes > Desenvolvedor. Os agentes controlam abas reais, executam testes com relatórios por passo, capturas de tela e, no macOS, vídeo, salvam testes reproduzíveis em .astral/tests vinculados a tickets e leem rede, console, erros e desempenho. As credenciais vêm do chaveiro do sistema e nunca são mostradas ao agente.",
          },
        },
        {
          name: "O Astral é gratuito?",
          acceptedAnswer: {
            text: "Sim. O Astral é um download gratuito. Ele roda localmente no Windows, no macOS e no Linux usando o Tauri. As credenciais ficam no chaveiro do sistema. Os serviços conectados e os provedores de IA processam as solicitações que você envia a eles.",
          },
        },
        {
          name: "Como o Astral se compara ao Perplexity Comet ou ao navegador Dia?",
          acceptedAnswer: {
            text: "O Comet e o Dia adicionam um assistente de IA a um navegador tradicional. O Astral é construído em torno de agentes: agentes de programação externos se conectam via MCP e trabalham nas mesmas abas que você vê, com permissões, consentimento e um registro de auditoria, e os serviços que falam UADP devolvem dados estruturados que o Astral exibe como componentes de interface adaptativos, em vez de HTML.",
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: "Astral: seu agente de IA, nas suas abas reais",
      astralIsTheAgenticBrowser: "O Astral é o navegador agêntico: você e agentes de IA trabalham nas mesmas abas reais. Conecte o Claude Code, o Cursor ou qualquer cliente MCP.",
      skipToContent: "Pular para o conteúdo",
      yourDevelopmentLoop: "SEU CICLO DE DESENVOLVIMENTO",
      connectBuildVerifyRepeat: "Conecte. Construa. Verifique. Repita.",
      startWithTheWorkflowYou: "Comece pelo fluxo de que você precisa. Abra os detalhes quando estiver pronto.",
      connectYourCodingAgent: "Conecte seu agente de programação",
      realTabsSharedDevtoolsAnd: "Abas reais, DevTools compartilhadas e acesso controlado",
      turnAWorkingFlowInto: "Transforme um fluxo que funciona em um teste reutilizável",
      stepReportsScreenshotsAndTests: "Relatórios por passo, capturas de tela e testes salvos no seu repositório",
      takeTheSameTestsInto: "Leve os mesmos testes para o CI",
      exploreTheRunnerAndIts: "Conheça o runner e a disponibilidade atual dele",
      beyondTheDevelopmentLoop: "ALÉM DO CICLO DE DESENVOLVIMENTO",
      stillYourEverydayBrowser: "Ainda é o seu navegador do dia a dia.",
      chatWithPagesKeepYour: "Converse com as páginas, mantenha seus favoritos por perto e traga apps locais para o seu espaço de trabalho.",
      browseChatAndInspect: "Navegue, converse e inspecione",
      pageContextAndDevtoolsFor: "Contexto da página e DevTools para você e seu agente",
      makeTheWorkspaceYours: "Deixe o espaço de trabalho com a sua cara",
      bookmarksAndLocalAppPlugins: "Favoritos e plugins de apps locais",
      meetUadpAstralSStructured: "<strong>Conheça o UADP, o protocolo de dados estruturados do Astral.</strong><br />Veja como os agentes trabalham com os serviços conectados.",
      aFewMoreThings: "MAIS ALGUMAS COISAS",
      beforeYouGetStarted: "Antes de começar.",
      exploreTheUadpPlayground: "Explore o UADP Playground ↗",
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: "O que é um navegador agêntico?",
        a: "Um navegador agêntico é um navegador em que um agente de IA trabalha ao seu lado nas mesmas abas reais, em vez de numa sessão oculta. O Astral é construído em torno desse modelo: os agentes de programação se conectam por MCP e você vê cada ação.",
      },
      {
        q: "Como um navegador agêntico se diferencia de um chatbot de IA comum?",
        a: "Um chatbot responde com seus dados de treinamento. Um navegador agêntico dá ao agente abas para abrir, ler e percorrer com cliques, para que ele verifique um fluxo ou consulte algo num site real enquanto você observa.",
      },
      {
        q: "Um navegador agêntico é seguro?",
        a: "O Astral é local primeiro: favoritos e senhas ficam no seu dispositivo, e as credenciais e suas próprias chaves de modelo ficam no chaveiro do sistema, nunca exibidas ao agente. Você escolhe quais abas e ferramentas um agente pode usar, e cada chamada é registrada.",
      },
      {
        q: "O Astral substitui o meu navegador atual?",
        a: "Não. O Astral é um navegador complementar para trabalhar com agentes de IA, como construir e testar aplicativos web com um agente de programação. Ele exibe páginas web comuns, então você também pode usá-lo na navegação do dia a dia e manter seu navegador atual ao lado.",
      },
      {
        q: "O que é o UADP e por que um navegador agêntico precisa dele?",
        a: "O UADP (Universal Agentic Data Protocol) é o protocolo JSON estruturado que permite que os serviços exponham dados em um formato que os agentes leem diretamente. Sem um protocolo como o UADP, os agentes precisam fazer scraping de HTML: frágil, lento e fácil de quebrar. O UADP dá aos agentes uma interface confiável e tipada.",
      },
      {
        q: "Quando o Astral estará disponível?",
        a: "O Astral está atualmente em pré-alfa. O trabalho de arquitetura e do protocolo central está em andamento. Há versões para desktop em macOS, Windows e Linux na seção de downloads.",
      },
    ],
    t: {
      whatIsAnAgenticBrowser: "O que é um navegador agêntico? — Astral",
      anAgenticBrowserReplacesTabs: "Um navegador agêntico é aquele em que os agentes de IA trabalham nas mesmas abas reais que você. Veja como o Astral faz isso com MCP e UADP.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guia principal &middot; Navegação agêntica",
      whatIsAn: "O que é um",
      agenticBrowser: "navegador agêntico?",
      aNewCategoryOfSoftware: "Um navegador em que os agentes de IA trabalham nas mesmas abas reais que você, dentro das permissões que você define, com cada ação visível para você.",
      howAstralWorks: "Como o Astral funciona",
      astralSArchitectureHasFour: "Três coisas definem como o Astral funciona:",
      whyUadpMatters: "Por que o UADP importa",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> é uma especificação de como os serviços descrevem seus dados aos agentes. Sem um contrato compartilhado, cada agente precisa aprender cada site à sua maneira.",
      uadpDefines52CanonicalSchema: "O UADP define 52 tipos de esquema canônicos em 10 categorias de serviço: posts sociais, transações financeiras, artigos, eventos de agenda, mensagens, produtos e mais. Quando um serviço fala UADP, um agente consegue consultá-lo com confiabilidade, comparar dados entre serviços e executar ações, sem ler uma única linha de HTML.",
      servicesThatDonTYet: "O UADP é publicado como especificação aberta: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explore-a no GitHub</a>.",
      agenticBrowserVsAiChatbot: "Navegador agêntico x chatbot de IA",
      thisDistinctionMattersAnAi: "Um chatbot responde com seus dados de treinamento dentro de uma janela de chat. Um navegador agêntico dá ao agente um navegador real para trabalhar.",
      anAiFirstBrowserLike: "No Astral, um agente lê e clica em abas reais que você vê, dentro das permissões que você define, e você pode pará-lo a qualquer momento. O modelo raciocina; o navegador é onde o trabalho acontece.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      keepExploring: "Continue explorando",
      seeAgentDrivenBrowsingIn: "Veja a navegação conduzida por agentes em ação",
      downloadAstralAndAskIts: "Baixe o Astral, conecte seu agente de programação e veja-o trabalhar nas suas abas.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          title: "Abas reais",
          body: "O Astral é um navegador de desktop construído com Tauri e Solid.js. As páginas carregam em abas reais, e o que um agente faz ali é o que você vê.",
        },
        {
          title: "Seu agente se conecta por MCP",
          body: "O Claude Code, o Cursor, o VS Code ou qualquer cliente MCP controla as abas que você compartilha com ele, dentro das permissões que você escolhe, e cada chamada fica num registro de auditoria.",
        },
        {
          title: "Modo Browse no chat",
          body: "Com o Browse ativado, o chat do Astral pode abrir, ler e clicar em uma aba com a sua própria chave de modelo. Ele pergunta antes de enviar, pagar ou apagar qualquer coisa.",
        },
      ],
      list2: [
        {
          label: "O que é o UADP?",
        },
        {
          label: "Astral x Chrome",
        },
        {
          label: "Astral x Arc",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Os agentes devem trabalhar onde você possa vê-los.",
        body: "Uma sessão de automação oculta é difícil de confiar. Um agente deve agir numa aba real, com seus passos visíveis, suas permissões definidas por você e um botão de parar ao alcance.",
      },
      {
        title: "Agentes não deveriam fazer scraping do que pode ser consultado.",
        body: "Fazer scraping de HTML para extrair dados é como ler um jornal em voz alta para quem só queria uma informação. Se um serviço pode expor dados estruturados, deve fazê-lo. O UADP é esse contrato.",
      },
      {
        title: "Os segredos ficam fora do modelo.",
        body: "As credenciais pertencem ao chaveiro do sistema. O Astral digita por conta própria uma credencial salva e a mascara em cada resultado, para que o agente use um login sem nunca lê-lo.",
      },
      {
        title: "Agentes precisam de dicas, não de palpites.",
        body: "ai_hints é um campo de primeira classe do UADP: orientação legível por máquina, escrita pelos desenvolvedores do serviço para os agentes que consomem seus dados. O que está desatualizado? Quais ações são comuns? O que o agente deve priorizar? Isso são questões de protocolo, não um acessório de última hora.",
      },
      {
        title: "Protocolos abertos vencem jardins fechados.",
        body: "A web venceu porque HTTP e HTML eram abertos. O e-mail escalou porque o SMTP era aberto. O UADP é aberto. Qualquer serviço pode implementá-lo, qualquer agente pode consumi-lo, qualquer desenvolvedor pode estendê-lo. Um protocolo fechado para o acesso agêntico a dados repetiria todos os erros que a era das plataformas já cometeu.",
      },
    ],
    articleJsonLd: {
      headline: "O Manifesto da Web Agêntica",
      description: "Cinco teses sobre como os agentes de IA devem trabalhar com a web: em abas que você vê, sobre dados estruturados e com os segredos fora do modelo.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "O Manifesto da Web Agêntica — Astral",
      nineThesesOnWhyThe: "Cinco teses sobre como os agentes de IA devem trabalhar com a web: em abas que você vê, sobre dados estruturados e com os segredos fora do modelo.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Publicado em 2026-04-17 &middot; PerseuSoft",
      the: "O",
      agenticWebManifesto: "<span class=\"@c6\"> Manifesto da Web </span> <br />Agêntica",
      theWebWasDesignedFor: "A web foi projetada para pessoas lerem HTML. Os agentes merecem coisa melhor.",
      theseArenTPredictionsThey: "Isto não são previsões. São as restrições de projeto em torno das quais construímos o Astral hoje. A web agêntica não é um recurso de algum navegador de um futuro distante: é outro tipo de software, construído sobre outras premissas, com outro protocolo em sua base.",
      ifYouThinkTheseConstraints: "Se você acha que essas restrições estão certas, leia a <a href=\"/uadp\" class=\"@c4\">especificação do protocolo UADP</a>, <a href=\"/#download\" class=\"@c7\">baixe o Astral</a> e construa em cima dele. O protocolo é aberto.",
      perseusoftApril2026: "&mdash; PerseuSoft, abril de 2026",
      readyToBrowseDifferently: "Pronto para navegar de outro jeito?",
      astralIsWhereTheManifesto: "O Astral é onde o manifesto começa a ganhar forma: os agentes trabalham nas suas abas reais e você mantém o controle.",
      downloadAstral: "Baixar o Astral",
      readTheUadpSpec: "Ler a especificação do UADP",
    },
  },
  uadp: {
    faqItems: [
      {
        q: "O que é o UADP?",
        a: "O UADP (Universal Agentic Data Protocol) é um protocolo aberto que permite que os serviços exponham seus dados como JSON estruturado, em vez de HTML. Os agentes de IA consultam diretamente os endpoints UADP e recebem objetos tipados sobre os quais podem raciocinar e agir, sem precisar analisar HTML.",
      },
      {
        q: "Como funciona a autodescoberta do UADP?",
        a: "Um serviço publica um manifesto em /.well-known/uadp.json descrevendo seus endpoints, os tipos de esquema compatíveis e os requisitos de autenticação. O cliente UADP do Astral busca esse manifesto no primeiro contato e o guarda em cache. A partir daí o agente sabe exatamente quais dados o serviço pode fornecer.",
      },
      {
        q: "A especificação do UADP é pública?",
        a: "Sim. A especificação do UADP está publicada no GitHub sob a licença MIT, então qualquer serviço pode implementá-la sem taxas de licença. O Astral em si é um download gratuito e seu código-fonte não é público.",
      },
    ],
    serviceCategories: [
      {
        name: "Social",
      },
      {
        name: "Finanças",
      },
      {
        name: "Comércio",
      },
      {
        name: "Agenda",
      },
      {
        name: "Mensagens",
      },
      {
        name: "Conteúdo",
      },
      {
        name: "Música",
      },
      {
        name: "Mapas",
      },
      {
        name: "Comida",
      },
      {
        name: "E-mail",
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: "UADP — Universal Agentic Data Protocol",
      uadpIsTheOpenProtocol: "UADP é o protocolo aberto que permite aos agentes de IA ler dados de serviços como JSON estruturado em vez de HTML: autodescoberta e um registro de esquemas.",
      openProtocolAgentReadableWeb: "<span class=\"@c8\"></span> Protocolo aberto &middot; Web legível por agentes",
      uadp: "UADP",
      universalAgenticDataProtocol: "Universal Agentic Data Protocol",
      aProtocolThatGivesAi: "Um protocolo que dá aos agentes de IA acesso direto e estruturado aos dados de um serviço: sem scraping de HTML, sem automação de navegador, sem adivinhação. Apenas JSON tipado sobre o qual os agentes podem raciocinar.",
      viewOnGithub: "Ver no GitHub",
      whatIsAnAgenticBrowser: "O que é um navegador agêntico? &rarr;",
      theProblemWithHtmlFor: "O problema do HTML para os agentes",
      everyWebsiteOnTheInternet: "Todo site da internet foi construído para olhos humanos. Os dados que realmente importam para você (seu saldo, sua caixa de entrada, o status do seu pedido) estão enterrados em templates HTML, componentes React e JavaScript que só rodam em um runtime de navegador. Os agentes não conseguem aproveitar nada disso com eficiência.",
      theCurrentStateOfThe: "O estado da arte atual é a automação de navegador: os agentes sobem uma instância do Chromium, navegam até uma URL, esperam o JavaScript renderizar, analisam o DOM e torcem para que o layout não tenha mudado desde a última vez que alguém atualizou o adaptador. É lento, é frágil e falha em silêncio.",
      uadpSolvesThisAtThe: "O UADP resolve isso no nível do protocolo. Em vez de os agentes lerem páginas, os serviços expõem dados. Em vez de fazer scraping, os agentes consultam. Em vez de uma análise que depende do layout, os agentes recebem objetos de esquema tipados.",
      uadpIn60Seconds: "UADP em 60 segundos",
      whatTheProtocolDefines: "O que o protocolo define",
      autodiscoveryWellKnownUadpJson: "Autodescoberta — <code class=\"@c9\">/.well-known/uadp.json</code>",
      anyServiceThatSupportsUadp: "Todo serviço compatível com o UADP publica um manifesto em um caminho conhecido. O Astral o busca no primeiro contato. Nenhuma configuração manual é necessária.",
      schemaRegistry10Categories52: "Registro de esquemas — 10 categorias, 52 tipos",
      everyUadpObjectCarriesGuaranteed: "Todo objeto UADP carrega campos base garantidos: <code class=\"@c10\">uadp_type</code>, <code class=\"@c10\">id</code>, <code class=\"@c10\">ts</code>, <code class=\"@c10\">label</code>, <code class=\"@c10\">ext</code>. Os campos específicos de cada serviço ficam nos namespaces <code class=\"@c10\">ext.*</code>.",
      aiHintsContextForAgents: "ai_hints — contexto para agentes, não para usuários",
      uadpManifestsAndResponsesInclude: "Os manifestos e as respostas do UADP incluem um campo <code class=\"@c10\">ai_hints</code>: orientação livre escrita para o agente, não exibida ao usuário. As dicas descrevem como paginar, quais ações são comuns, quais dados estão desatualizados e o que o agente deve priorizar.",
      whyAgentsNeedAProtocol: "Por que os agentes precisam de um protocolo",
      theHistoryOfTheWeb: "A história da web é uma história de protocolos: HTTP para o transporte, HTML para os documentos, CSS para o estilo. Cada protocolo resolveu um problema de coordenação: deu a editores e navegadores um contrato comum para que cada lado pudesse evoluir por conta própria.",
      theAgenticWebNeedsThe: "A web agêntica precisa da mesma coisa. Sem o UADP, cada equipe de agentes de IA constrói sua própria camada de scraping para cada serviço, e essas camadas quebram toda vez que um serviço muda o layout. Com o UADP, os serviços expõem uma API estável, os agentes consomem um esquema tipado e os dois lados podem evoluir de forma independente.",
      thisIsTheSameBet: "É a mesma aposta que a web fez em 1994: padronizar o protocolo e deixar o ecossistema crescer por cima. O UADP é essa aposta para os agentes. Explore a especificação e a implementação em <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      relatedPages: "Páginas relacionadas",
      talkToAnAgentThat: "Leia a especificação e experimente o Astral",
      astralSAgentWorksOn: "O Astral inclui um cliente UADP que descobre os manifestos dos serviços e lê seus tipos de esquema. Leia a especificação e baixe o navegador.",
      downloadAstral: "Baixar o Astral",
      readTheSpec: "Ler a especificação",
    },
    data: {
      list1: [
        {
          title: "Autodescoberta",
          body: "Um serviço publica /.well-known/uadp.json. O Astral o encontra, analisa o manifesto e sabe quais dados estão disponíveis, antes de o agente perguntar qualquer coisa.",
        },
        {
          title: "Esquema tipado",
          body: "52 tipos canônicos em 10 categorias. Todo uadp:transaction tem os mesmos campos garantidos. Os agentes não se adaptam a cada serviço: leem o esquema.",
        },
      ],
      list2: [
        {
          label: "O que é um navegador agêntico?",
        },
        {
          label: "O Manifesto da Web Agêntica",
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: "Página não encontrada | Astral",
      thisPageDoesNotExist: "Esta página não existe.",
      nothingHere: "Não há nada aqui.",
      thePageYouAskedFor: "A página que você procura não existe ou foi movida.",
      backToTheHomePage: "Voltar para a página inicial",
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "O Astral é um substituto do Arc?",
          acceptedAnswer: {
            text: "Não diretamente. O Arc redesenhou como as pessoas navegam; o Astral foi feito para que agentes de IA e você trabalhem nas mesmas abas reais. Você pode usar os dois lado a lado.",
          },
        },
        {
          name: "Posso usar o Astral junto com o Arc?",
          acceptedAnswer: {
            text: "Sim. O Astral é um aplicativo de desktop nativo em Tauri 2 e roda ao lado do Arc, do Chrome ou de qualquer outro navegador. Use o Arc pelos Spaces e pela barra de comandos; use o Astral quando quiser que um agente de IA trabalhe nas suas abas.",
          },
        },
        {
          name: "O Astral tem uma interface visual de navegação como o Arc?",
          acceptedAnswer: {
            text: "Sim. O Astral tem abas reais e exibe páginas web comuns, com um painel de chat, favoritos e uma gaveta de DevTools. Ele não tem os Spaces nem os Easels do Arc.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral x Arc: a alternativa agêntica ao navegador Arc",
      arcReimaginedBrowsingForHumans: "O Arc reinventou a navegação para as pessoas. O Astral é um navegador em que agentes de IA trabalham nas mesmas abas que você. Compare os dois.",
      breadcrumb: "Trilha de navegação",
      astral: "Astral",
      vsArc: "x Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparação &middot; Navegador agêntico x Arc",
      astralVsArcTheAgentic2: "Astral x Arc:<br /> <span class=\"@c6\"> a alternativa agêntica ao navegador Arc </span>",
      arcIsGenuinelyBeautifulThe: "O Arc é realmente lindo. A The Browser Company criou um novo padrão de como um navegador pode parecer e funcionar: Spaces, Easels, Little Arc, a barra de comandos. É a UX de navegador mais cuidadosa em anos, e dizemos isso com sinceridade.",
      astralIsTheNextStep: "O Astral faz outra pergunta: e se o seu agente de IA trabalhasse nas mesmas abas reais que você? Os agentes de programação se conectam por MCP e você vê cada ação, e os serviços podem descrever seus dados aos agentes pelo <a href=\"/uadp\" class=\"@c3\">protocolo UADP</a> aberto. Veja o que é um <a href=\"/agentic-browser\" class=\"@c3\">navegador agêntico</a>.",
      sideBySideAgenticAlternative: "Lado a lado: a alternativa agêntica e o navegador Arc",
      dimension: "Dimensão",
      agentic: "(agêntico)",
      arc: "Arc",
      ifYouLovedArcYou: "Se você amava o Arc, vai amar o Astral",
      arcUsersTendToShare: "Os usuários do Arc costumam ter algo em comum: querem que o computador trabalhe com inteligência, e não apenas renderize páginas. O Astral leva esse instinto à conclusão lógica.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      whatIsAnAgenticBrowser: "O que é um navegador agêntico?",
      aboutUadp: "Sobre o UADP",
      astralVsChrome: "Astral x Chrome",
      astralVsDia: "Astral x Dia",
      takeTheNextStepBeyond: "Dê o próximo passo além do Arc",
      downloadAstralAndSeeWhat: "Baixe o Astral e veja como é compartilhar suas abas com um agente de IA.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          feature: "Filosofia",
          astral: "Um navegador que você compartilha com agentes de IA: abas reais, com um agente trabalhando ao seu lado",
          arc: "Navegação linda: abas, espaços e barra de comandos reimaginados",
        },
        {
          feature: "Abas",
          astral: "Abas reais; seu agente trabalha nas abas que você compartilha com ele",
          arc: "Spaces, abas fixadas e arquivamento automático",
        },
        {
          feature: "Integração de IA",
          astral: "Os agentes se conectam por MCP e trabalham em abas reais; o modo Browse do chat usa a sua própria chave de modelo",
          arc: "Recursos de IA do Arc Max (resumos, respostas a perguntas) como complementos",
        },
        {
          feature: "Privacidade",
          astral: "Local primeiro: favoritos e senhas no seu dispositivo, segredos no chaveiro do sistema",
          arc: "Sincronização na nuvem pelos servidores da The Browser Company",
        },
        {
          feature: "Protocolo aberto",
          astral: "Sim: o UADP é uma especificação aberta que qualquer um pode implementar",
          arc: "Sem protocolo aberto; sincronização e camada de IA proprietárias",
        },
      ],
      list2: [
        {
          title: "Você quer que a IA faça mais",
          body: "O Arc Max adiciona recursos de IA a um navegador. No Astral, o seu próprio agente de programação se conecta ao navegador e trabalha nas mesmas abas que você vê.",
        },
        {
          title: "Você se importa com privacidade",
          body: "Se a sincronização em nuvem do Arc já pareceu um compromisso, o Astral mantém favoritos e senhas no seu dispositivo e os segredos no chaveiro do sistema.",
        },
      ],
      list3: [
        {
          q: "O Astral é um substituto do Arc?",
          a: "Não diretamente. O Arc redesenhou como as pessoas navegam; o Astral foi feito para que agentes de IA e você trabalhem nas mesmas abas reais. Você pode usar os dois lado a lado.",
        },
        {
          q: "Posso usar o Astral junto com o Arc?",
          a: "Sim. O Astral é um aplicativo de desktop nativo em Tauri 2 e roda ao lado do Arc, do Chrome ou de qualquer outro navegador. Use o Arc pelos Spaces e pela barra de comandos; use o Astral quando quiser que um agente de IA trabalhe nas suas abas.",
        },
        {
          q: "O Astral tem uma interface visual de navegação como o Arc?",
          a: "Sim. O Astral tem abas reais e exibe páginas web comuns, com um painel de chat, favoritos e uma gaveta de DevTools. Ele não tem os Spaces nem os Easels do Arc.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "O Astral substitui o Chrome?",
          acceptedAnswer: {
            text: "Não totalmente, pelo menos ainda não. O Chrome tem um rico ecossistema de extensões e é o navegador em que a maioria dos sites é testada. O Astral é um navegador complementar para trabalhar com agentes de IA: construir e testar aplicativos web com um agente de programação e conversar com a página em que você está.",
          },
        },
        {
          name: "Posso usar o Astral e o Chrome ao mesmo tempo?",
          acceptedAnswer: {
            text: "Com certeza. O Astral roda como aplicativo de desktop nativo (Tauri 2) ao lado de qualquer navegador que você já tenha. Use o Chrome para extensões e suas contas do dia a dia; use o Astral quando quiser que um agente de programação controle e teste seu aplicativo numa aba que você possa observar.",
          },
        },
        {
          name: "O Astral oferece suporte a extensões do Chrome?",
          acceptedAnswer: {
            text: "Não: o Astral não executa extensões do Chrome. As capacidades são adicionadas por plugins de aplicativos locais. Se você depende de uma extensão específica, continue usando o Chrome para isso.",
          },
        },
        {
          name: "O Astral está disponível para Windows, Mac e Linux?",
          acceptedAnswer: {
            text: "Sim. O Astral é construído com Tauri 2 e tem como alvo macOS, Windows e Linux a partir de uma única base de código. Os instaladores de desktop estão em pré-alfa, e o Windows ainda não foi verificado em uma máquina real.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral vs Chrome: navegador agêntico ou tradicional",
      chromeRendersPagesForHumans: "O Chrome exibe páginas para pessoas. O Astral deixa agentes de IA trabalharem nas mesmas abas reais que você. Compare os dois e veja quando cada um vence.",
      breadcrumb: "Trilha de navegação",
      astral: "Astral",
      vsChrome: "x Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparação &middot; Navegador agêntico x Chrome",
      astralVsChromeWhyAn2: "Astral x Chrome:<br /> <span class=\"@c6\"> por que um navegador agêntico supera um tradicional </span>",
      chromeIsAMasterpieceOf: "O Chrome é uma obra-prima de engenharia de motores de renderização: transforma HTML bruto em pixels para olhos humanos. O Astral é outro tipo de navegador: abas reais que você e seus agentes de IA compartilham. Os agentes de programação se conectam por MCP e trabalham nas abas que você vê, e os serviços podem descrever seus dados aos agentes pelo <a href=\"/uadp\" class=\"@c3\">protocolo UADP</a> aberto.",
      theAgenticBrowserVsChrome: "O debate entre navegador agêntico e Chrome não é sobre qual exibe uma página mais rápido. É sobre se o seu agente trabalha numa sessão de automação oculta ou nas mesmas abas que você vê.",
      sideBySideAgenticBrowser: "Lado a lado: navegador agêntico x Chrome",
      feature: "Recurso",
      agenticBrowser: "(navegador agêntico)",
      chrome: "Chrome",
      whenChromeStillWins: "Quando o Chrome ainda vence",
      astralIsComplementaryToChrome: "O Astral complementa o Chrome, não o substitui por completo. Vamos ser honestos sobre os limites.",
      whenAstralWins: "Quando o Astral vence",
      agenticWorkflowsWhereYouWant: "Construir e verificar aplicativos web junto com um agente de programação.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      whatIsAnAgenticBrowser: "O que é um navegador agêntico?",
      aboutUadp: "Sobre o UADP",
      astralVsArc: "Astral x Arc",
      astralVsDia: "Astral x Dia",
      readyToBrowseWithAn: "Pronto para navegar com um agente?",
      downloadAstralTalkToAn: "Baixe o Astral, conecte seu agente de programação e veja a diferença você mesmo.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          feature: "Interface principal",
          astral: "Abas reais, mais um chat que pode navegar por você e um servidor MCP para o seu agente de programação",
          chrome: "Visual: clique, role e digite em páginas web",
        },
        {
          feature: "Acesso a dados",
          astral: "Exibe páginas web comuns; serviços que publicam UADP também podem devolver JSON estruturado",
          chrome: "Renderiza HTML; sem camada de dados estruturados",
        },
        {
          feature: "Modelo de privacidade",
          astral: "Local primeiro: favoritos e senhas no seu dispositivo, segredos no chaveiro do sistema",
          chrome: "Perfil sincronizado na nuvem, cookies, rastreamento de terceiros",
        },
        {
          feature: "Extensões",
          astral: "Plugins de aplicativos locais; extensões do Chrome não são compatíveis",
          chrome: "Rico ecossistema de extensões (Manifest V3)",
        },
        {
          feature: "Integração de IA",
          astral: "Pronto para agentes: um servidor MCP e um modo Browse no chat",
          chrome: "IA acoplada (Gemini Nano, opcional)",
        },
        {
          feature: "Funciona com o seu agente",
          astral: "Sim: feito de ponta a ponta para fluxos conduzidos por agentes",
          chrome: "Parcial: agentes podem controlá-lo via CDP, não de forma nativa",
        },
      ],
      list2: [
        {
          title: "Extensões do Chrome",
          body: "O Astral não executa extensões do Chrome. Se você depende de uma, continue usando o Chrome para isso.",
        },
        {
          title: "Streaming com DRM",
          body: "Serviços que exigem o DRM Widevine não tocam dentro do Astral. Use o Chrome para eles.",
        },
        {
          title: "DevTools e desenvolvimento web",
          body: "As DevTools do Chrome continuam sendo o padrão-ouro para depurar o frontend. Se você está construindo ou inspecionando uma página web, o Chrome é a ferramenta certa.",
        },
      ],
      list3: [
        {
          title: "Construir com um agente de programação",
          body: "Conecte o Claude Code, o Cursor ou o VS Code por MCP. O agente controla a aba à sua frente enquanto você observa.",
        },
        {
          title: "Guardar o teste",
          body: "Transforme um fluxo que funciona num teste salvo com relatórios por passo e capturas, e reexecute-o no CI com o astral-test.",
        },
        {
          title: "Depurar juntos",
          body: "Rede, console, uma Error Inbox e o desempenho da página, compartilhados com o seu agente.",
        },
      ],
      list4: [
        {
          q: "O Astral substitui o Chrome?",
          a: "Não totalmente, pelo menos ainda não. O Chrome tem um rico ecossistema de extensões e é o navegador em que a maioria dos sites é testada. O Astral é um navegador complementar para trabalhar com agentes de IA: construir e testar aplicativos web com um agente de programação e conversar com a página em que você está.",
        },
        {
          q: "Posso usar o Astral e o Chrome ao mesmo tempo?",
          a: "Com certeza. O Astral roda como aplicativo de desktop nativo (Tauri 2) ao lado de qualquer navegador que você já tenha. Use o Chrome para extensões e suas contas do dia a dia; use o Astral quando quiser que um agente de programação controle e teste seu aplicativo numa aba que você possa observar.",
        },
        {
          q: "O Astral oferece suporte a extensões do Chrome?",
          a: "Não: o Astral não executa extensões do Chrome. As capacidades são adicionadas por plugins de aplicativos locais. Se você depende de uma extensão específica, continue usando o Chrome para isso.",
        },
        {
          q: "O Astral está disponível para Windows, Mac e Linux?",
          a: "Sim. O Astral é construído com Tauri 2 e tem como alvo macOS, Windows e Linux a partir de uma única base de código. Os instaladores de desktop estão em pré-alfa, e o Windows ainda não foi verificado em uma máquina real.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Como o Astral se diferencia do Dia?",
          acceptedAnswer: {
            text: "Ambos colocam a IA no centro da experiência de navegação. O Astral deixa agentes externos como o Claude Code se conectarem por MCP e trabalharem nas mesmas abas que você vê, e segue o UADP, um protocolo aberto para dados estruturados. As credenciais ficam no chaveiro do sistema. O Dia envolve um navegador convencional numa camada de IA com abordagem proprietária.",
          },
        },
        {
          name: "Dá para ver o código do Astral?",
          acceptedAnswer: {
            text: "Não. O Astral é um download gratuito, mas o código-fonte dele não é público. O que é aberto é o protocolo: a especificação do UADP está publicada no GitHub com a licença MIT, de modo que qualquer serviço pode implementá-la e qualquer agente pode consumi-la. Acreditamos que protocolos abertos são essenciais para uma web agêntica.",
          },
        },
        {
          name: "O que local primeiro significa para o Astral?",
          acceptedAnswer: {
            text: "Local primeiro significa que seus favoritos, senhas e testes salvos ficam no seu dispositivo, e segredos como credenciais e suas próprias chaves de modelo ficam no chaveiro do sistema. O Astral ainda não sincroniza entre dispositivos.",
          },
        },
        {
          name: "O Astral consegue acessar serviços que não oferecem suporte ao UADP?",
          acceptedAnswer: {
            text: "Sim. O Astral exibe páginas web comuns em abas reais, então você pode visitar qualquer site. Os serviços que falam UADP devolvem, além disso, dados estruturados que os agentes leem diretamente.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral vs Dia: navegador agêntico de protocolo aberto",
      diaIsTheBrowserCompany: "O Dia é o navegador de IA da The Browser Company. O Astral é um navegador agêntico local primeiro com agentes de IA nas suas abas. Compare as abordagens.",
      breadcrumb: "Trilha de navegação",
      astral: "Astral",
      vsDia: "x Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparação &middot; Astral x navegador Dia",
      astralVsDiaAnOpen2: "Astral x Dia:<br /> <span class=\"@c6\"> uma alternativa de navegador agêntico de protocolo aberto </span>",
      diaIsTheBrowserCompany2: "O Dia é a resposta da The Browser Company ao momento dos navegadores de IA, e é interessante. Aproveitar a herança do Arc e colocar uma experiência nativa de IA sobre um motor de navegador é uma abordagem razoável. Respeitamos a ambição.",
      astralStartsFromADifferent: "O Astral parte de outra premissa: seu agente de IA deve trabalhar nas mesmas abas reais que você, com você observando. Os agentes de programação se conectam por MCP, e os serviços podem descrever seus dados aos agentes por um protocolo aberto chamado <a href=\"/uadp\" class=\"@c3\">UADP</a>. Local primeiro e feito para a <a href=\"/agentic-browser\" class=\"@c3\">web agêntica</a>.",
      astralVsDiaOpenProtocol: "Astral x Dia: o protocolo aberto encontra o navegador de IA",
      dimension: "Dimensão",
      openProtocolLocalFirst: "(protocolo aberto, local primeiro)",
      dia: "Dia",
      whatMakesAstralDifferent: "O que faz o Astral ser diferente",
      threeArchitecturalDecisionsSetAstral: "Três decisões de arquitetura distinguem o Astral de qualquer outra abordagem de navegador de IA.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      whatIsAnAgenticBrowser: "O que é um navegador agêntico?",
      aboutUadp: "Sobre o UADP",
      astralVsChrome: "Astral x Chrome",
      astralVsArc: "Astral x Arc",
      tryTheOpenProtocolAgentic: "Experimente a alternativa agêntica de protocolo aberto",
      experienceWhatLocalFirstOpen: "Experimente a navegação local primeiro em que seu agente de IA trabalha nas mesmas abas que você. Download gratuito, sem conta.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          feature: "Modelo",
          astral: "Abas reais de navegador compartilhadas com agentes de IA por MCP",
          dia: "Navegador aumentado por IA: motor de navegador com uma camada de IA por cima",
        },
        {
          feature: "Protocolo",
          astral: "UADP aberto: JSON estruturado, autodescoberta via /.well-known/uadp.json",
          dia: "Camada de IA proprietária sobre HTTP / HTML padrão",
        },
        {
          feature: "Privacidade / local primeiro",
          astral: "Local primeiro: favoritos e senhas em um banco de dados local, segredos no chaveiro do sistema",
          dia: "Recursos de IA apoiados na nuvem; dados processados no servidor",
        },
        {
          feature: "Acesso de agentes",
          astral: "Um servidor MCP: Claude Code, Cursor, VS Code ou qualquer cliente MCP controla abas e executa testes",
          dia: "Uma barra lateral de IA dentro do navegador",
        },
        {
          feature: "Protocolo aberto",
          astral: "Especificação do UADP publicada no GitHub (MIT); o app do Astral é um download gratuito",
          dia: "Produto proprietário; sem especificação de protocolo publicada",
        },
      ],
      list2: [
        {
          title: "Protocolo UADP aberto",
          body: "O UADP não é um produto: é uma especificação. Os serviços publicam um manifesto /.well-known/uadp.json, os agentes o descobrem automaticamente e os dados voltam como tipos de esquema JSON estruturados. Sem análise de HTML, sem scraping frágil. Qualquer desenvolvedor pode implementar o UADP.",
          link: {
            label: "Ler a especificação",
          },
        },
        {
          title: "Agentes nas suas abas reais",
          body: "Conecte o Claude Code, o Cursor, o VS Code ou qualquer cliente MCP. O agente controla a aba que você está olhando, dentro das permissões que você define, e cada chamada é registrada.",
        },
        {
          title: "Os segredos ficam locais",
          body: "As credenciais e suas próprias chaves de modelo ficam no chaveiro do sistema. Os testes nomeiam uma credencial e o Astral a digita, então o agente nunca a vê.",
        },
      ],
      list3: [
        {
          q: "Como o Astral se diferencia do Dia?",
          a: "Ambos colocam a IA no centro da experiência de navegação. O Astral deixa agentes externos como o Claude Code se conectarem por MCP e trabalharem nas mesmas abas que você vê, e segue o UADP, um protocolo aberto para dados estruturados. As credenciais ficam no chaveiro do sistema. O Dia envolve um navegador convencional numa camada de IA com abordagem proprietária.",
        },
        {
          q: "Dá para ver o código do Astral?",
          a: "Não. O Astral é um download gratuito, mas o código-fonte dele não é público. O que é aberto é o protocolo: a especificação do UADP está publicada no GitHub com a licença MIT, de modo que qualquer serviço pode implementá-la e qualquer agente pode consumi-la. Acreditamos que protocolos abertos são essenciais para uma web agêntica.",
        },
        {
          q: "O que local primeiro significa para o Astral?",
          a: "Local primeiro significa que seus favoritos, senhas e testes salvos ficam no seu dispositivo, e segredos como credenciais e suas próprias chaves de modelo ficam no chaveiro do sistema. O Astral ainda não sincroniza entre dispositivos.",
        },
        {
          q: "O Astral consegue acessar serviços que não oferecem suporte ao UADP?",
          a: "Sim. O Astral exibe páginas web comuns em abas reais, então você pode visitar qualquer site. Os serviços que falam UADP devolvem, além disso, dados estruturados que os agentes leem diretamente.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: "Seu agente, suas abas",
        body: "Conecte o Claude Code, o Cursor, o VS Code ou qualquer cliente MCP com um clique. Os agentes leem snapshots compactos da página e clicam, digitam e navegam nas abas reais que você vê, como entrada nativa confiável.",
      },
      {
        title: "Execuções de teste com evidências",
        body: "astral.test, step e expect geram um relatório por passo: capturas de tela com o clique desenhado, evidências de rede e console, desempenho da página e um vídeo opcional da execução.",
      },
      {
        title: "Testes salvos e reproduzíveis",
        body: "Os testes ficam em .astral/tests no seu repositório, vinculados ao ticket que verificam. O agente abre um no Astral; você aperta ▶ Play e assiste em câmera lenta, pausa ou passo a passo.",
      },
      {
        title: "As credenciais ficam no chaveiro",
        body: "Os scripts se referem a uma credencial pelo nome. O Astral digita o segredo sozinho, apenas nas origens do próprio projeto, e o mascara em todo resultado, relatório e log. O agente nunca o vê.",
      },
      {
        title: "DevTools compartilhadas com o seu agente",
        body: "Rede, console, uma Error Inbox que agrupa as falhas e as liga ao clique que as causou, e desempenho da página com web vitals. Persiste entre recarregamentos, e os agentes leem os mesmos dados.",
      },
      {
        title: "Você mantém o controle",
        body: "Escolha quais painéis um agente pode ver, ative e desative grupos de ferramentas e acompanhe cada chamada em um feed de atividade ao vivo e em um registro de auditoria.",
      },
    ],
    t: {
      mcpServerMacosAndLinux: "Servidor MCP · macOS e Linux",
      builtForAgenticDevelopment: "Feito para o desenvolvimento agêntico",
      astralIsAnMcpServer: "O Astral é um servidor MCP para testar as páginas que você constrói. O seu agente de programação controla a aba à sua frente e você vê exatamente o que ele faz.",
      connectInOneLine: "Conecte com uma linha",
      turnOnDeveloperModeThen: "Ative o modo desenvolvedor e use a configuração de um clique em Ajustes &rarr; Desenvolvedor, ou cole no terminal o comando que ele mostra.",
      terminal: "Terminal",
      commandThatAddsAstralAs: "Comando que adiciona o Astral como servidor MCP ao Claude Code no macOS",
      thePathIsWhereMacos: "O caminho é onde o macOS instala o Astral; os Ajustes mostram o comando exato para a sua instalação. O modo desenvolvedor está verificado no macOS e no Linux, e implementado, mas ainda não verificado no Windows. Cursor, VS Code, Claude Desktop e Windsurf têm a mesma configuração de um clique.",
      aTestYourAgentCan: "Um teste que o seu agente pode escrever e você pode repetir",
      checkoutAstralJs: "checkout.astral.js",
      credentialShopDemoIsA: "<code class=\"@c11\">credential: 'shop.demo'</code> é um nome de <code class=\"@c11\">.astral/config.json</code>; a senha em si vem do chaveiro do sistema e aparece como ••••••.",
    },
  },
  bookmarks: {
    points: [
      "☆ na barra de endereços, ou ⌘D / Ctrl+D, salva a página; ★ permite renomeá-la ou movê-la para uma pasta.",
      "Uma seção Favoritos na barra lateral do espaço de trabalho, com pastas e uma busca que ignora maiúsculas e acentos.",
      "As importações preservam a estrutura de pastas, ignoram o que você já tem e nunca gravam nos arquivos do outro navegador.",
      "Exporte tudo como um arquivo HTML padrão de favoritos quando quiser.",
    ],
    t: {
      localNoAccount: "Local · sem conta",
      bookmarksThatStayOnYour: "Favoritos que ficam no seu dispositivo",
      bringYourBookmarksWithYou: "Leve os seus favoritos com você com um clique. Eles ficam em um banco de dados local na sua máquina: sem conta, sem servidor, nada sai do dispositivo.",
      importFrom: "Importar de",
      completeOnMacosWhereSome: "Completo no macOS, onde os dados de alguns navegadores exigem Acesso Total ao Disco (ou uma exportação HTML); melhor esforço no Windows e no Linux.",
      htmlFile: "Arquivo HTML",
    },
  },
  chatBrowse: {
    points: [
      "Ative Navegar no campo de mensagem do chat e o chat pode abrir, ler e clicar em uma aba.",
      "Cada passo aparece ao vivo na conversa e o botão Parar está sempre a um clique.",
      "Ele pergunta antes de enviar, pagar ou apagar qualquer coisa. As senhas salvas nunca chegam ao modelo.",
      "Roda com a sua própria chave de modelo: o conteúdo da página vai apenas para o provedor que você escolher.",
    ],
    t: {
      previewBringYourOwnKey: "Prévia · traga a sua própria chave",
      aChatThatCanUse: "Um chat que sabe usar o navegador",
      noCodingAgentNeededAsk: "Não precisa de um agente de programação. Peça ao chat do Astral para pesquisar algo ou testar um fluxo em um site, e ele trabalha em uma aba real enquanto você acompanha.",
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
        title: "Medido onde a página não pode mexer",
        body: "O coletor roda em um mundo isolado, então a página não consegue vê-lo nem forjá-lo. Fases de carregamento, FCP, LCP e o seu elemento, INP e recursos por tipo e peso, de cada documento que uma aba exibe.",
      },
      {
        title: "Lacunas honestas",
        body: "O que o motor não consegue medir diz indisponível, e o que ainda não aconteceu diz aguardando. Nunca um 0.",
      },
      {
        title: "Ficou mais lento?",
        body: "Os últimos carregamentos de cada página são guardados enquanto o Astral está aberto, com cada métrica comparada à sua mediana: melhor, igual ou pior.",
      },
      {
        title: "Os mesmos números para o agente e o relatório",
        body: "Os agentes chamam page_performance; os relatórios de teste incluem uma tabela de desempenho para cada navegação da execução.",
      },
      {
        title: "O agente pode mostrar para você",
        body: "Com devtools_show, um agente abre o painel de DevTools em Problemas, Rede, Console ou Desempenho, ou nos tempos de uma requisição, enquanto explica o que encontrou.",
      },
    ],
    t: {
      devtoolsPerformance: "DevTools · desempenho",
      webVitalsYouAndYour: "Web Vitals que você e o seu agente leem",
      thePerformanceTabOfThe: "A aba Desempenho do painel de DevTools classifica cada carregamento em verde, âmbar ou vermelho, explica em uma frase a parte lenta e desenha a linha do tempo do carregamento.",
      ratingThresholdsForEachMetric: "Limites de classificação de cada métrica",
      metric: "Métrica",
      good: "Boa",
      poor: "Ruim",
      theWebVitalsThresholdsOn: "Os limites do web-vitals. No macOS e no Linux, os motores WebKit não informam CLS, tarefas longas nem memória de JavaScript, então esses itens aparecem como \"indisponível\".",
    },
  },
  docsSection: {
    topics: [
      {
        title: "Primeiros passos",
        text: "Instale o Astral, ative o modo desenvolvedor e faça a sua primeira chamada a partir de um agente.",
      },
      {
        title: "Conecte seu agente",
        text: "Um comando para Claude Code, Codex, VS Code, Cursor, Windsurf e mais, ou uma configuração manual.",
      },
      {
        title: "Referência de ferramentas",
        text: "Todas as ferramentas MCP, por grupo de permissões, com o tipo de cada parâmetro. Gerada a partir do próprio servidor.",
      },
      {
        title: "Testes salvos",
        text: "Guarde um fluxo testado no seu repositório, com ambientes e credenciais no chaveiro do sistema.",
      },
      {
        title: "Executar no CI",
        text: "Reproduza os testes salvos com o astral-test, com códigos de saída e saída JUnit e NDJSON.",
      },
    ],
    t: {
      documentation: "Documentação",
      docs: "Docs",
      fromTheFirstInstallTo: "Da primeira instalação a um teste rodando no CI: como conectar o seu agente, o que ele pode chamar e como guardar o que ele testa.",
      readTheDocs: "Ler a documentação",
      alsoIn: "Também em",
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: "<span class=\"@c12\"></span> Pré-alfa · v0.2",
      downloadAstral: "Baixar o Astral",
      nativeDesktopBuildsForMacos: "Versões nativas para desktop em macOS, Windows e Linux. Download gratuito, roda localmente: as credenciais ficam no chaveiro do seu sistema.",
      astralDesktop: "Astral para desktop",
      unsignedBuildInstallAtYour: "Versão sem assinatura · instale por sua conta e decisão",
      astralIsInPreAlpha: "O Astral está em pré-alfa e é distribuído <strong class=\"@c13\">sem certificados de assinatura de código</strong> da Apple ou da Microsoft. O Gatekeeper do macOS e o SmartScreen do Windows <strong class=\"@c13\">vão avisar você</strong> ao tentar abrir o instalador. Ao baixar, você aceita que está instalando um software que não foi notarizado pelo fornecedor de um sistema operacional. Vamos introduzir a assinatura quando o projeto sair da pré-alfa.",
      howToBypassTheOs: "Como contornar o aviso do sistema operacional",
      macos: "macOS",
      macosAttachesAComApple: "O macOS anexa uma marca <code class=\"@c14\">com.apple.quarantine</code> a todo arquivo que o seu navegador baixa. O Gatekeeper bloqueia o app até que a marca seja removida, mesmo que você tenha permitido apps de qualquer origem em Ajustes do Sistema.",
      ifYouAlreadyMovedAstral: "<strong class=\"@c13\">Se você já moveu o Astral para Aplicativos</strong> e ele se recusa a abrir (\"danificado\" / \"não pode ser verificado\"), execute:",
      thenDoubleClickAstralAlternative: "Depois dê dois cliques no Astral. Alternativa: limpe o <code class=\"@c14\">.dmg</code> <em>antes</em> de montá-lo:",
      windows: "Windows",
      whenSmartscreenSaysWindowsProtected: "Quando o SmartScreen disser <em>\"O Windows protegeu o seu computador\"</em>, clique em <strong class=\"@c13\">Mais informações</strong> → <strong class=\"@c13\">Executar assim mesmo</strong>.",
      linux: "Linux",
      makeTheAppimageExecutableAnd: "Torne o AppImage executável e rode-o:",
      orInstallTheDebOn: "Ou instale o <code class=\"@c14\">.deb</code> no Debian/Ubuntu:",
      developerToolsAvailability: "Ferramentas para desenvolvedores e disponibilidade",
      developerTools: "Ferramentas para desenvolvedores",
      theCiRunnerIsPublished: "O runner de CI está publicado. A ponte MCP não tem download próprio: ela vem dentro de cada instalador de desktop. A extensão do editor e o plugin do Claude Code ainda não foram publicados e estão listados para você saber o que vem por aí; nenhum link abaixo está quebrado.",
      onceItIsPublished: "Quando for publicado",
      opensInANewTab: "(abre em uma nova aba)",
      comingSoon: "Em breve",
    },
  },
  editorIntegrations: {
    setupFacts: [
      "Mescla no arquivo existente e preserva todos os outros servidores e chaves",
      "Faz backup do arquivo antes de alterá-lo; rodar duas vezes não muda nada",
      "Grava apenas o caminho do binário: sem tokens, sem segredos",
      "--dry-run mostra o diff, --instructions adiciona a seção do Astral ao AGENTS.md",
    ],
    extensionPoints: [
      "Testes salvos e coleções no Test Explorer, executados pelo astral-test",
      "As falhas caem na linha do passo que falhou, com o esperado e o obtido como diff",
      "▶ Run e ▶ Open in Astral acima de cada arquivo de teste",
      "Nunca envia um teste que não seja readOnly a um ambiente protegido",
    ],
    t: {
      mcpExtensionsPlugins: "MCP · extensões · plugins",
      worksWithYourEditorAnd: "Funciona com o seu editor e o seu agente",
      oneCommandRegistersAstralS: "Um comando registra o servidor MCP do Astral no cliente que você já usa, e o seu agente recebe um guia curto de como testar com ele.",
      astralMcpSetupClientX: "astral-mcp setup --client &lt;x&gt;",
      astralMcpSetupListShows: "<code class=\"@c11\">astral-mcp setup --list</code> mostra todos os clientes e se estão instalados; <code class=\"@c11\">--client all-detected</code> configura todos eles.",
      vsCodeExtension: "Extensão do VS Code",
      comingSoon: "Em breve",
      visualStudioMarketplaceAndOpen: "Visual Studio Marketplace e Open VSX: Cursor, Windsurf, Antigravity, VSCodium",
      inVsCode1101: "No VS Code 1.101 e posteriores, ela também registra o servidor MCP do Astral para você.",
      claudeCodePlugin: "Plugin do Claude Code",
      theAstralTestingSkill: "A skill astral-testing",
      whenToReachForAstral: "Quando recorrer ao Astral, como salvar, executar e ler testes, e as regras de credenciais: nunca pedir nem imprimir um segredo.",
      notPublishedYetOnceIt: "Ainda não foi publicado. Quando for, dois comandos o instalam:",
      thePluginBringsTheSkill: "O plugin traz a skill; <code class=\"@c11\">astral-mcp setup --client claude-code</code> conecta o servidor.",
      anyAgentThatReadsAgents: "Qualquer agente que leia o AGENTS.md",
      codexCursorAntigravityGeminiMd: "Codex, Cursor, Antigravity · GEMINI.md para o Gemini CLI",
      instructionsAddsTheSameGuide: "<code class=\"@c13\">--instructions</code> adiciona o mesmo guia, mais curto, entre os marcadores <code class=\"@c13\">astral:begin</code> e <code class=\"@c13\">astral:end</code>. Rodar de novo substitui o bloco em vez de duplicá-lo.",
      jetbrainsPluginComing: "JetBrains <span class=\"@c15\">plugin em breve</span>",
      todayClientJetbrainsPrintGives: "Hoje: <code class=\"@c11\">--client jetbrains --print</code> entrega o JSON das configurações MCP do AI Assistant.",
    },
  },
  footer: {
    t: {
      astral: "Astral",
      astral2: "ASTRAL",
      theAgenticBrowserForThe: "O navegador agêntico para a era agêntica.",
      by: "por",
      perseusoftPerseusoftTech: "PerseuSoft — perseusoft.tech",
      visitPerseusoftTech: "Visite perseusoft.tech",
      perseusoft: "PerseuSoft",
      product: "Produto",
      forDevelopers: "Para desenvolvedores",
      docs: "Docs",
      savedTests: "Testes salvos",
      runInCi: "Executar no CI",
      editorsAndAgents: "Editores e agentes",
      plugins: "Plugins",
      features: "Recursos",
      downloads: "Downloads",
      whyAstral: "Por que o Astral",
      protocol: "Protocolo",
      uadp: "UADP",
      githubRepo: "Repositório no GitHub",
      manifesto: "Manifesto",
      compare: "Comparar",
      vsChrome: "x Chrome",
      vsArc: "x Arc",
      vsDia: "x Dia",
      perseusoftAllRightsReserved: "PerseuSoft. Todos os direitos reservados.",
      builtWithTauriSolidJs: "Feito com Tauri · Solid.js · UADP",
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: "ASTRAL / O NAVEGADOR AGÊNTICO",
      yourAgentYourBrowserThe: "Seu agente.<br />Seu navegador.<br /><span>As mesmas abas.</span>",
      buildDebugAndTestAlongside: "Construa, depure e teste junto com o seu agente de IA. Conecte as suas ferramentas de programação ao Astral, acompanhe cada ação e guarde os testes que valem a pena repetir.",
      downloadAstral: "Baixar o Astral <span aria-hidden=\"true\">↓</span>",
      seeHowItWorks: "Veja como funciona <span aria-hidden=\"true\">↗</span>",
      freePreAlphaMacosWindows: "Grátis · Pré-alfa · macOS, Windows e Linux<br />As ferramentas para desenvolvedores estão verificadas no macOS e no Linux; o Windows ainda não foi verificado.",
      illustrativeWorkflowAnAgentChecks: "Fluxo ilustrativo: um agente confere uma página de checkout local e salva um teste reutilizável",
      astral: "Astral",
      sharedWorkspace: "Espaço de trabalho compartilhado",
      localhost3000Checkout: "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      yourLocalApp: "SEU APP LOCAL",
      almostYours: "Quase seu.",
      a: "A",
      studioEssentials: "Studio essentials",
      sampleCheckout: "Checkout de exemplo",
      subtotal: "Subtotal",
      shipping: "Frete",
      free: "Grátis",
      placeOrder: "Finalizar pedido <span aria-hidden=\"true\">↗</span>",
      agentChecksThisStep: "↖ O agente confere este passo",
      agentActivity: "ATIVIDADE DO AGENTE",
      checkTheCheckoutFlowAnd: "“Confira o fluxo de checkout e salve um teste.”",
      openYourLocalApp: "Abrir o seu app local",
      inspectTheCheckout: "Inspecionar o checkout",
      verifyTheConfirmation: "Verificar a confirmação",
      reusableTest: "✓ Teste reutilizável",
      checkoutTestTs: "checkout.test.ts",
      youSeeThePageYour: "<span class=\"@c16\" aria-hidden=\"true\"></span> Você vê a página. O seu agente vê o contexto.<span>Fluxo ilustrativo</span>",
      mcpClientCompatibility: "Compatibilidade com clientes MCP",
      bringYourCodingAgent: "TRAGA O SEU AGENTE DE PROGRAMAÇÃO",
      claudeCode: "Claude Code",
      cursor: "Cursor",
      vsCode: "VS Code",
      anyMcpClient: "Qualquer cliente MCP",
      connectionDetails: "Detalhes da conexão ↗",
    },
  },
  howDifferent: {
    others: [
      {
        name: "Playwright MCP",
        body: "Uma forma madura de deixar um agente controlar o Chromium, o Firefox ou o WebKit por meio do Playwright. Ele pode salvar traces e vídeo e gerar código Playwright, e o Playwright escala para grandes suítes em paralelo.",
      },
      {
        name: "Uma extensão de navegador",
        body: "Coloca um agente dentro do navegador que você já usa, com o seu perfil do dia a dia e os sites em que você está logado. Nada de novo para instalar além da extensão.",
      },
    ],
    adds: [
      {
        title: "Relatórios com evidências",
        body: "O relatório de cada execução tem uma captura de tela por passo com o clique marcado, além das requisições, dos erros de console e do desempenho daquele passo.",
      },
      {
        title: "Replay sem tokens",
        body: "Os testes salvos são reproduzidos a partir do script no seu repositório, com ▶ Play no app ou astral-test no CI. Sem chamada ao modelo a cada execução.",
      },
      {
        title: "Ambientes protegidos",
        body: "A produção pode ser marcada como protegida e, então, só os testes salvos como readOnly podem rodar lá.",
      },
      {
        title: "As mesmas DevTools",
        body: "Nas abas que você deixa o agente alcançar, ele lê os mesmos dados de rede, console, Error Inbox e desempenho que você vê no painel de DevTools.",
      },
      {
        title: "Credenciais do chaveiro",
        body: "Os testes citam uma credencial; o Astral a digita nas origens do projeto. O agente nunca recebe o segredo.",
      },
    ],
    t: {
      howIsAstralDifferentFrom: "Como o Astral se diferencia do Playwright MCP ou de uma extensão de navegador?",
      bothAreGoodToolsAnd: "As duas são boas ferramentas e você pode usá-las junto com o Astral. Veja em torno de que cada uma é construída.",
      whatAstralAdds: "O que o Astral acrescenta",
    },
  },
  navigation: {
    t: {
      mainNavigation: "Navegação principal",
      astral: "ASTRAL",
      developers: "Desenvolvedores",
      features: "Recursos",
      whyAstral: "Por que o Astral",
      uadp: "UADP",
      docs: "Docs",
      downloads: "Downloads",
      openMenu: "Abrir menu",
      closeMenu: "Fechar menu",
      language: "Idioma",
      theme: "Tema",
      themeSystem: "Sistema",
      themeLight: "Claro",
      themeDark: "Escuro",
    },
  },
  plugins: {
    types: [
      {
        name: "música",
      },
      {
        name: "vídeo",
      },
      {
        name: "tarefas",
      },
      {
        name: "notas",
      },
      {
        name: "mensagens",
      },
      {
        name: "genérico",
      },
    ],
    facts: [
      {
        title: "Escolha um tipo, ganhe a interface",
        body: "Um plugin declara o que é. Um player de música ganha uma pílula de reprodução atual e um painel de player com fila e biblioteca; os outros tipos funcionam hoje por painéis de ações genéricos.",
      },
      {
        title: "Controle sem trocar de app",
        body: "Dê play, pause, pule ou escolha na fila no Astral enquanto o áudio continua tocando no seu app. Cada plugin só recebe os escopos que você aprovou ao fazer o pareamento.",
      },
      {
        title: "Pareado, local, com escopo limitado",
        body: "Os plugins falam com o Astral apenas em 127.0.0.1. Você pareia cada app com um código de 6 dígitos, o token dele fica no chaveiro do sistema e cada ação vai para um registro de auditoria.",
      },
      {
        title: "Sem SDK para instalar",
        body: "O contrato é HTTP, JSON e eventos enviados pelo servidor. O guia do SDK de plugins explica tudo, com um plugin de exemplo e uma suíte de conformidade para testar.",
      },
    ],
    t: {
      yourLocalAppsInsideAstral: "Seus apps locais, dentro do Astral",
      pluginsLetTheAppsAlready: "Os plugins deixam os apps que já estão rodando no seu computador (um player de música, uma lista de tarefas, as suas notas) aparecerem no Astral enquanto estão abertos.",
      pluginTypes: "Tipos de plugin",
    },
  },
  productOverview: {
    benefits: [
      {
        title: "Veja o que o seu agente vê.",
        body: "Trabalhe em abas reais do navegador. Inspecione a mesma página, as mesmas requisições e os mesmos erros de console enquanto o seu agente trabalha.",
        label: "Conheça o fluxo para desenvolvedores",
      },
      {
        title: "Fique com o teste. Não só com o chat.",
        body: "Salve testes reproduzíveis no seu repositório, com capturas de tela e relatórios por passo. Reproduza-os sem uma chamada ao modelo a cada execução.",
        label: "Conheça os testes salvos",
      },
      {
        title: "Mantenha as credenciais no chaveiro.",
        body: "Os testes citam uma credencial pelo nome. O Astral a digita nas origens do projeto sem passar o segredo ao seu agente.",
        label: "Veja o que torna o Astral diferente",
      },
    ],
    t: {
      lessHandoffMoreBuilding: "MENOS REPASSE. MAIS CONSTRUÇÃO.",
      fromItShouldWorkTo: "De “deveria funcionar”<br />a ver funcionando.",
      aBrowserBuiltForThe: "Um navegador feito para o ciclo entre você, o seu app e o seu agente de programação.",
    },
  },
  provenTests: {
    points: [
      {
        title: "Um relatório, não uma promessa",
        body: "Toda execução grava report.html e report.json: uma captura de tela por passo com o clique desenhado, as requisições de rede, os erros de console e os grupos da Error Inbox daquele passo, o desempenho por navegação e um vídeo opcional.",
      },
      {
        title: "▶ Play reproduz sem tokens",
        body: "Um teste salvo é um script em .astral/tests, versionado com o seu repositório e vinculado ao seu ticket. ▶ Play, test_run e o runner de CI executam esse script, não o modelo, então uma reprodução não gasta tokens e roda os mesmos passos sempre.",
      },
      {
        title: "Coleções e ambientes",
        body: "Agrupe testes em coleções ordenadas e execute-as em local, staging ou prod a partir do .astral/config.json. As coleções rodam em ordem, em uma aba visível, e gravam um relatório-resumo com um link para cada teste.",
      },
      {
        title: "A produção continua protegida",
        body: "Marque um ambiente como protegido e só os testes salvos como readOnly poderão rodar nele. Os agentes recebem uma recusa clara, as coleções pulam o restante informando o motivo e o app pergunta antes de executar qualquer coisa nele.",
      },
      {
        title: "Histórico num relance",
        body: "Cada reprodução é adicionada a um histórico local de execuções, que fica nesta máquina e nunca no repositório. O painel Testes mostra as últimas execuções por ambiente como pontos verdes e vermelhos; os agentes leem o mesmo histórico com test_history.",
      },
      {
        title: "Assista, ou deixe o agente apertar Play",
        body: "Por padrão, o agente abre o teste em pausa e você aperta ▶ Play: câmera lenta, pausa, passo a passo. Em demos, ele pode iniciar o Play sozinho e abrir as DevTools na visão que quer mostrar. A execução leva o nome do agente e você mantém Pause, Step e Stop.",
      },
    ],
    t: {
      savedTestsMacosAndLinux: "Testes salvos · macOS e Linux",
      testsYourAgentsCanProve: "Testes que os seus agentes conseguem provar",
      whenAnAgentSaysA: "Quando um agente diz que um fluxo funciona, ele entrega a execução: o que fez em cada passo, o que a página respondeu e um teste que você mesmo pode reproduzir.",
      oneFileDescribesWhereTests: "Um arquivo descreve onde os testes podem rodar",
      environmentsCollectionsAndCredentialsLive: "Ambientes, coleções e credenciais ficam em <code class=\"@c14\">.astral/config.json</code>. Um segredo nunca é gravado ali: é uma referência ao chaveiro do sistema, a uma variável <code class=\"@c13\">ASTRAL_TEST_*</code> ou a um arquivo local ignorado pelo git, e o Astral recusa uma senha em texto puro.",
      astralConfigJson: ".astral/config.json",
      exampleProjectConfigurationWithA: "Exemplo de configuração de projeto com um ambiente prod protegido e uma coleção smoke",
    },
  },
  runInCi: {
    stats: [
      {
        label: "um único binário, sem navegador embutido",
      },
      {
        label: "inicialização do motor",
      },
      {
        label: "por teste",
      },
      {
        label: "memória do runner, mais o navegador",
      },
    ],
    exitCodes: [
      {
        text: "todos os testes selecionados passaram",
      },
      {
        text: "um teste falhou: o app não fez o que o teste espera",
      },
      {
        text: "uso ou configuração: teste, ambiente ou credencial desconhecidos",
      },
      {
        text: "motor: nenhum navegador encontrado, ou ele não iniciou",
      },
    ],
    t: {
      astralTestHeadlessRunner: "astral-test · runner sem interface",
      runThemInCi: "Execute-os no CI",
      astralTestRunsTheSame: "O <code class=\"@c17\">astral-test</code> executa os mesmos testes salvos sem abrir o Astral: no GitHub Actions, no GitLab ou dentro do ciclo do seu agente. As mesmas coleções, as mesmas regras de ambiente protegido.",
      measuredOnMacosWithChrome: "Medido no macOS com Chrome contra um app de demonstração. A memória do próprio navegador não está incluída.",
      dropItIntoAWorkflow: "Coloque em um workflow",
      githubWorkflowsE2eYml: ".github/workflows/e2e.yml",
      junitForYourCiS: "JUnit para a visão de testes do seu CI e um <code class=\"@c11\">report.html</code> por teste como artefato. No CI, as credenciais vêm de secrets <code class=\"@c11\">ASTRAL_TEST_*</code>; o chaveiro fica no app e todo segredo resolvido é mascarado na saída.",
      outputAnAgentCanAct: "Uma saída sobre a qual um agente pode agir",
      withReporterJsonOneJson: "Com <code class=\"@c17\">--reporter json</code>, um evento JSON por linha: qual passo falhou, o que era esperado, o que a página mostrou, a URL, um trecho da árvore da página ao redor do alvo, as requisições com falha e os erros de console.",
      stdoutNdjson: "stdout · NDJSON",
      trimmedFromARealRun: "Resumido de uma execução real (campos omitidos). Cada linha traz <code class=\"@c11\">type</code> e <code class=\"@c11\">schemaVersion</code>; <code class=\"@c11\">run_end</code> é sempre a última.",
      exitCodes: "Códigos de saída",
      engineCdp: "--engine cdp",
      googleChromeChromiumOrMicrosoft: "Google Chrome, Chromium ou Microsoft Edge já instalados na máquina, ou qualquer navegador que você iniciou com DevTools (<code class=\"@c13\">--cdp-url</code>). Renderização completa, capturas de tela e vídeo. Nada é baixado.",
      engineLiteExperimental: "--engine lite <span class=\"@c18\">experimental</span>",
      lightpandaOpensInANew: "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\"> (abre em uma nova aba)</span></a>, se você o instalou: DOM e JavaScript sem renderização, árvores de página em vez de capturas de tela. Ainda não verificado nem medido. O Lightpanda é AGPL-3.0; o astral-test só o inicia como um processo separado.",
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: "Onde roda",
        astral: "Na aba que você está olhando, com um perfil separado por projeto",
        classic: "Em um navegador separado, geralmente sem interface, iniciado a cada execução",
      },
      {
        aspect: "Ver o que aconteceu",
        astral: "Assista ao vivo, ou aperte ▶ Play para reproduzir em câmera lenta, passo a passo",
        classic: "Traces, logs e vídeos que você abre depois da execução",
      },
      {
        aspect: "Credenciais",
        astral: "Chaveiro do sistema; o Astral as digita e o agente nunca as vê",
        classic: "Muitas vezes variáveis de ambiente ou arquivos .env que o processo de teste consegue ler",
      },
      {
        aspect: "Contexto de depuração",
        astral: "Rede, console, Error Inbox e desempenho, compartilhados com o agente",
        classic: "O que o teste coletar, lido depois do fato",
      },
      {
        aspect: "Melhor em",
        astral: "O ciclo diário: você e o seu agente construindo e conferindo um fluxo juntos",
        classic: "Grandes suítes no CI, executadas em paralelo em vários motores de navegador",
      },
    ],
    t: {
      theSameTabNotA: "A mesma aba, não uma escondida",
      howAstralComparesWithClassic: "Como o Astral se compara à automação clássica sem interface.",
      astralComparedWithClassicHeadless: "Astral comparado à automação clássica de navegador sem interface",
      aspect: "Aspecto",
      astral: "Astral",
      classicHeadlessAutomation: "Automação clássica sem interface",
      astralDoesnTReplaceYour: "O Astral não substitui a sua suíte de CI. Use-o onde você constrói e revisa fluxos com o seu agente; os mesmos testes salvos podem rodar depois sem interface no CI com o <a href=\"#ci\" class=\"@c21\">astral-test</a>, ao lado das suítes que você já tem.",
    },
  },
  layout: {
    defaultDescription: "O Astral é um navegador agêntico: os agentes de IA e você trabalham nas mesmas abas reais. Conecte o Claude Code, o Cursor ou qualquer cliente MCP, salve testes reproduzíveis e mantenha as credenciais no seu chaveiro.",
    imageAlt: "Astral — O navegador agêntico",
    breadcrumbHome: "Início",
  },
  downloads: {
    groups: {
      desktop: "Astral para desktop",
      cli: "astral-test · runner de CI",
      mcp: "Ponte MCP",
      editor: "Extensão do editor",
      agent: "Plugin de agente",
      engine: "Motor opcional",
    },
    items: {
      "desktop-macos-arm64": { label: "macOS · Apple Silicon", note: "Versão pré-alfa sem assinatura." },
      "desktop-macos-x64": { label: "macOS · Intel", note: "Versão pré-alfa sem assinatura." },
      "desktop-windows-x64": { label: "Windows 10/11", note: "As ferramentas para desenvolvedores estão implementadas no Windows (WebView2), mas ainda não foram verificadas em uma máquina real." },
      "desktop-linux-appimage": { label: "Linux · AppImage", note: "As ferramentas para desenvolvedores exigem WebKitGTK 2.40 ou posterior; verificado em X11, Wayland não verificado." },
      "desktop-linux-deb": { label: "Linux · Debian/Ubuntu", note: "As ferramentas para desenvolvedores exigem WebKitGTK 2.40 ou posterior; verificado em X11, Wayland não verificado." },
      "astral-test-macos-arm64": { label: "astral-test · macOS Apple Silicon", note: "Binário único. Usa um Chrome, Chromium ou Edge que você já tem." },
      "astral-test-macos-x64": { label: "astral-test · macOS Intel", note: "Binário único. Usa um Chrome, Chromium ou Edge que você já tem." },
      "astral-test-linux-x64": { label: "astral-test · Linux x64", note: "Para runners de CI como o ubuntu-latest do GitHub Actions, que já vêm com Chrome." },
      "astral-test-windows-x64": { label: "astral-test · Windows x64", note: "Binário único. Usa um Chrome, Chromium ou Edge que você já tem." },
      "astral-mcp": { label: "astral-mcp", note: "Sem download separado: vem dentro de cada instalador de desktop do Astral." },
      "vscode-marketplace": { label: "Extensão do VS Code · Visual Studio Marketplace", note: "Astral Tests (perseusoft.astral-tests) para o VS Code." },
      "vscode-open-vsx": { label: "Extensão do VS Code · Open VSX", note: "A mesma extensão para Cursor, Windsurf, Antigravity e VSCodium." },
      "claude-code-plugin": { label: "Plugin do Claude Code", note: "A skill astral-testing: quando usar o Astral e como salvar, executar e ler testes." },
      lightpanda: { label: "Lightpanda (motor opcional)", note: "Motor lite experimental para o astral-test: DOM e JavaScript sem renderização. AGPL-3.0, instalado por você; o Astral nunca o inclui nem o baixa." },
    },
    officialRepository: "Repositório oficial",
    download: "Baixar",
    island: {
      copy: "Copiar",
      copied: "Copiado",
      copyCommand: "Copiar comando: {command}",
      commandCopied: "Comando copiado",
      downloadFor: "Baixar para {label}",
      pickPlatform: "Escolha a sua plataforma:",
      firstOpenOn: "Primeira abertura no {label}",
      everyPlatform: "todas as plataformas",
      comingSoon: "Em breve",
      whyUnsigned: "Por que não é assinado, e as notas de cada plataforma ↓",
      released: "Lançado em {date}",
      manifestNotLive: "o manifesto ainda não está no ar",
      notes: {
        macos: {
          headline: "O macOS marca todo download com com.apple.quarantine, então o Gatekeeper vai recusar a primeira abertura. A versão está sem assinatura, não quebrada.",
          commandLabel: "Execute isto antes de abrir o .dmg",
          secondary: "Já moveu para Aplicativos?",
        },
        windows: {
          headline: "O SmartScreen vai dizer “O Windows protegeu o seu computador”. O instalador não tem assinatura da Microsoft, então o Windows não tem com o que compará-lo.",
          commandLabel: "Nessa janela",
          clickPath: "Mais informações → Executar assim mesmo",
        },
        linuxAppimage: {
          headline: "Sem aviso do sistema no Linux. O AppImage só precisa do bit de execução.",
          commandLabel: "Depois de baixar",
        },
        linuxDeb: {
          headline: "Sem aviso do sistema no Linux. Instale o pacote com o dpkg.",
          commandLabel: "Depois de baixar",
        },
        unknown: {
          headline: "As versões pré-alfa são distribuídas sem assinatura: o Gatekeeper do macOS e o SmartScreen do Windows vão avisar você na primeira vez que abrir o Astral. Escolha uma plataforma abaixo e esta nota mostrará o comando exato.",
        },
      },
    },
  },
};
