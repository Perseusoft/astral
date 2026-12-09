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
            text: "O UADP é um protocolo aberto que permite que agentes de IA acessem dados estruturados de serviços (e-mail, banco, compras, redes sociais) por meio de respostas JSON assinadas, em vez de HTML. Ele substitui o web scraping por uma camada de API nativa para agentes, baseada em consentimento.",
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
      astralIsTheAgenticBrowser: "O Astral é o navegador agêntico para a era agêntica. Agentes de IA e você trabalham nas mesmas abas reais: conecte o Claude Code, o Cursor ou qualquer cliente MCP, acompanhe cada clique, salve testes reproduzíveis e mantenha as credenciais no chaveiro do sistema.",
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
        a: "Um navegador agêntico substitui a interface tradicional de apontar e clicar por um agente de IA que age em seu nome. Em vez de você navegar por sites, o agente busca dados, preenche formulários e orquestra serviços, tudo por meio de uma interface conversacional. O Astral é o primeiro navegador construído em torno desse modelo.",
      },
      {
        q: "Como um navegador agêntico se diferencia de um chatbot de IA comum?",
        a: "Um chatbot de IA responde perguntas com base nos dados de treinamento. Um navegador agêntico se conecta de verdade a serviços ao vivo (seu e-mail, seu banco, sua agenda, seu histórico de compras) usando tokens assinados por passkey e o protocolo UADP. Ele executa ações reais, não apenas fornece informações.",
      },
      {
        q: "Um navegador agêntico é seguro?",
        a: "O modelo de segurança do Astral prioriza o dispositivo: as chaves privadas nunca saem do seu hardware. A autenticação usa passkeys WebAuthn protegidas pelo Secure Enclave ou pelo TPM do seu dispositivo. O agente só age sobre o que você autoriza explicitamente, e todas as chamadas de rede são assinadas.",
      },
      {
        q: "O Astral substitui o meu navegador atual?",
        a: "O Astral é um complemento e, com o tempo, um substituto para tarefas rotineiras de navegação. Para ler dados estruturados dos serviços que você conectou (e-mail, banco, redes sociais), o Astral é mais rápido e mais capaz do que qualquer navegador tradicional.",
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
      anAgenticBrowserReplacesTabs: "Um navegador agêntico substitui abas e formulários por um agente de IA que acessa seus dados por meio de protocolos estruturados. Veja como o Astral e o UADP tornam real a navegação conduzida por agentes.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guia principal &middot; Navegação agêntica",
      whatIsAn: "O que é um",
      agenticBrowser: "navegador agêntico?",
      aNewCategoryOfSoftware: "Uma nova categoria de software em que um agente de IA navega por você: não automatizando cliques, mas falando diretamente com os serviços por meio de um protocolo estruturado. Isso é a navegação conduzida por agentes.",
      theTraditionalBrowserIsDead: "O navegador tradicional é peso morto para a IA",
      theWebBrowserWasDesigned: "O navegador web foi projetado em 1991 para pessoas lerem documentos com hiperlinks. Ele renderiza HTML, executa JavaScript e pinta pixels. Era o projeto certo para 1994. É o errado para 2026.",
      whenAnAiAgentTries: "Quando um agente de IA tenta usar um navegador tradicional, ele faz uma de duas coisas: ou faz scraping do HTML renderizado (frágil, quebra o tempo todo, gera ruído) ou usa um framework de automação como o Playwright (lento, pesado em recursos, quebradiço). Nenhuma das duas abordagens se sustenta em escala.",
      theFundamentalMismatchIsThis: "O descompasso fundamental é este: agentes não precisam de pixels. Precisam de dados estruturados. Um navegador tradicional entrega a eles uma parede de HTML quando tudo de que precisam é um objeto JSON.",
      howAnAgenticBrowserIs: "Como um navegador agêntico é diferente",
      anAiAgentBrowserDoesn: "Um navegador para agentes de IA não renderiza HTML. Ele se comunica com os serviços por meio de um protocolo que devolve dados estruturados (tipados, versionados e prontos para os agentes agirem). O resultado é uma interface em que você fala e o agente cuida do resto.",
      traditionalBrowser: "<span class=\"@c2\"></span> Navegador tradicional",
      youNavigateToEachService: "Você navega até cada serviço manualmente",
      youFillOutFormsClick: "Você preenche formulários e clica em botões",
      dataIsLockedInsideRendered: "Os dados ficam presos dentro do HTML renderizado",
      aiMustScrapeOrAutomate: "A IA precisa fazer scraping ou automatizar cliques",
      dozensOfTabsZeroMemory: "Dezenas de abas, nenhuma memória",
      agenticBrowserAstral: "<span class=\"@c1\"></span> Navegador agêntico (Astral)",
      youTellTheAgentWhat: "Você diz ao agente o que quer",
      agentFetchesFiltersAndActs: "O agente busca, filtra e age entre serviços",
      dataArrivesAsTypedJson: "Os dados chegam como JSON tipado via UADP",
      aiReadsStructuredObjectsNot: "A IA lê objetos estruturados, não ruído de HTML",
      oneInterfaceForEveryService: "Uma única interface para todos os serviços que você usa",
      howAstralWorks: "Como o Astral funciona",
      astralSArchitectureHasFour: "A arquitetura do Astral tem quatro camadas que trabalham juntas para viabilizar a navegação conduzida por agentes:",
      whyUadpMatters: "Por que o UADP importa",
      uadpUniversalAgenticDataProtocol: "O <a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> é o contrato entre serviços e agentes. Sem um protocolo compartilhado, cada navegador agêntico teria que implementar o próprio adaptador de scraping para cada site: um pesadelo de manutenção que torna a navegação conduzida por agentes frágil por definição.",
      uadpDefines52CanonicalSchema: "O UADP define 52 tipos de esquema canônicos em 10 categorias de serviço: posts sociais, transações financeiras, artigos, eventos de agenda, mensagens, produtos e mais. Quando um serviço fala UADP, um agente consegue consultá-lo com confiabilidade, comparar dados entre serviços e executar ações, sem ler uma única linha de HTML.",
      servicesThatDonTYet: "Os serviços que ainda não oferecem suporte ao UADP são atendidos por adaptadores de scraping que normalizam o HTML em tipos de esquema UADP. O agente sempre vê dados estruturados. O protocolo é aberto: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explore no GitHub</a>.",
      agenticBrowserVsAiChatbot: "Navegador agêntico x chatbot de IA",
      thisDistinctionMattersAnAi: "Essa distinção importa. Um chatbot de IA como o ChatGPT ou o Claude.ai gera respostas a partir dos dados de treinamento. Ele não se conecta à sua conta bancária real, à sua caixa de entrada de verdade nem à sua agenda. Não consegue executar ações no mundo.",
      anAiFirstBrowserLike: "Um navegador pensado primeiro para a IA, como o Astral, é diferente. Ele se autentica em serviços reais com suas passkeys, busca dados ao vivo e executa ações (enviar aquele e-mail, pagar aquela conta, fazer aquele pedido) em seu nome. O LLM é a camada de raciocínio, mas o navegador é a camada de execução. As duas são necessárias.",
      theSimplestTestCanIt: "O teste mais simples: ele consegue consultar agora o saldo real do seu banco? Um navegador agêntico consegue. Um chatbot não.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      keepExploring: "Continue explorando",
      seeAgentDrivenBrowsingIn: "Veja a navegação conduzida por agentes em ação",
      downloadAstralAndAskIts: "Baixe o Astral e peça ao agente dele para buscar dados, comparar serviços ou explicar como o UADP funciona.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          title: "Você fala ou digita",
          body: "\"Mostre minhas três últimas transações bancárias acima de US$ 200\" ou \"Responda a todos os e-mails não lidos do meu time.\" Linguagem natural, não URLs.",
        },
        {
          title: "O agente planeja",
          body: "O runtime de agentes do Astral (Claude claude-sonnet-4-6 pela API da Anthropic) classifica a sua intenção, define quais serviços consultar e planeja a sequência de chamadas UADP.",
        },
        {
          title: "O UADP busca dados estruturados",
          body: "O cliente UADP envia solicitações assinadas com o seu token de passkey. Os serviços devolvem JSON tipado, não HTML. O agente lê diretamente tipos de esquema como uadp:transaction ou uadp:email.",
        },
        {
          title: "A interface é renderizada a partir da configuração",
          body: "O ComponentConfig (JSON serializável que você personaliza por voz) diz ao motor de renderização Solid.js como exibir os resultados. Sem layouts fixos, sem CSS por site.",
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
        {
          label: "Caso de uso: e-mail",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Navegar é uma tarefa chata, não um objetivo.",
        body: "Ninguém quer navegar. As pessoas querem saber o saldo, mandar uma mensagem, rastrear uma encomenda, ler as notícias. O navegador é o peso entre a intenção e o resultado. O Astral elimina esse peso.",
      },
      {
        title: "Agentes não deveriam fazer scraping do que pode ser consultado.",
        body: "Fazer scraping de HTML para extrair dados é como ler um jornal em voz alta para quem só queria uma informação. Se um serviço pode expor dados estruturados, deve fazê-lo. O UADP é esse contrato.",
      },
      {
        title: "Centralize a intenção, não os dados.",
        body: "Seus dados continuam onde estão: nos servidores do seu banco, do seu provedor de e-mail, da sua agenda. O que o Astral centraliza é a interface: uma conversa, um agente, todos os serviços. Centralização na camada da experiência, não na do armazenamento.",
      },
      {
        title: "Suas passkeys. Seu dispositivo. Suas chaves.",
        body: "Chaves privadas pertencem ao hardware: o seu Secure Enclave, o seu TPM, o seu StrongBox. Elas nunca trafegam por uma rede, nunca tocam um servidor, nunca ficam em um banco de dados que alguém possa invadir. Autenticar é uma operação local. Todo o resto é só verificação.",
      },
      {
        title: "A interface deveria se renderizar a partir de um protocolo, não ser programada à mão para cada site.",
        body: "O ComponentConfig é JSON serializável. O motor de renderização o lê e produz a sua interface. Você a personaliza por voz. Ela sincroniza entre dispositivos. Não é preciso um designer para cada novo serviço: o protocolo especifica a forma, a configuração especifica a apresentação.",
      },
      {
        title: "Agentes precisam de dicas, não de palpites.",
        body: "ai_hints é um campo de primeira classe do UADP: orientação legível por máquina, escrita pelos desenvolvedores do serviço para os agentes que consomem seus dados. O que está desatualizado? Quais ações são comuns? O que o agente deve priorizar? Isso são questões de protocolo, não um acessório de última hora.",
      },
      {
        title: "Protocolos abertos vencem jardins fechados.",
        body: "A web venceu porque HTTP e HTML eram abertos. O e-mail escalou porque o SMTP era aberto. O UADP é aberto. Qualquer serviço pode implementá-lo, qualquer agente pode consumi-lo, qualquer desenvolvedor pode estendê-lo. Um protocolo fechado para o acesso agêntico a dados repetiria todos os erros que a era das plataformas já cometeu.",
      },
      {
        title: "O navegador de amanhã não mostra páginas: responde perguntas.",
        body: "Uma URL é um lugar. Uma pergunta é uma intenção. O Astral encaminha intenções, não lugares. Quando você pergunta \"quanto eu gastei no mês passado?\", a resposta certa não é uma URL: é um número, com fonte, verificado e executado se você mandar.",
      },
      {
        title: "Uma caixa de entrada para todos os seus serviços.",
        body: "E-mail, mensagens, notificações, transações, menções sociais: tudo disputa a sua atenção em apps separados, com logins separados e sistemas de notificação separados. O Astral reúne tudo isso, via UADP, em um único fluxo que o seu agente pode triar, priorizar e responder em seu nome.",
      },
    ],
    articleJsonLd: {
      headline: "O Manifesto da Web Agêntica",
      description: "Nove teses sobre por que o navegador tradicional é a interface errada para um mundo que prioriza a IA, e como deveria ser a web agêntica.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "O Manifesto da Web Agêntica — Astral",
      nineThesesOnWhyThe: "Nove teses sobre por que o navegador tradicional é a interface errada para um mundo que prioriza a IA, e como deveria ser a web agêntica.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Publicado em 2026-04-17 &middot; PerseuSoft",
      the: "O",
      agenticWebManifesto: "<span class=\"@c6\"> Manifesto da Web </span> <br />Agêntica",
      theWebWasDesignedFor: "A web foi projetada para pessoas lerem HTML. Os agentes merecem coisa melhor.",
      theseArenTPredictionsThey: "Isto não são previsões. São as restrições de projeto em torno das quais construímos o Astral hoje. A web agêntica não é um recurso de algum navegador de um futuro distante: é outro tipo de software, construído sobre outras premissas, com outro protocolo em sua base.",
      ifYouThinkTheseConstraints: "Se você acha que essas restrições estão certas, leia a <a href=\"/uadp\" class=\"@c4\">especificação do protocolo UADP</a>, <a href=\"/#download\" class=\"@c7\">baixe o Astral</a> e construa em cima dele. O protocolo é aberto. O navegador está chegando.",
      perseusoftApril2026: "&mdash; PerseuSoft, abril de 2026",
      readyToBrowseDifferently: "Pronto para navegar de outro jeito?",
      astralIsWhereTheManifesto: "O Astral é onde o manifesto se torna realidade. Converse com um agente. Conecte serviços. Veja o UADP em ação.",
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
        q: "O que acontece se um serviço não oferece suporte ao UADP?",
        a: "O Astral inclui adaptadores de scraping: normalizadores configurados em YAML que analisam o HTML de um serviço e o mapeiam para os tipos de esquema UADP adequados. O agente sempre recebe dados estruturados, mesmo de serviços que não são nativos do UADP. O suporte nativo é sempre preferível; os adaptadores são o plano B.",
      },
      {
        q: "Qualquer pessoa pode implementar o UADP?",
        a: "Sim. A especificação do protocolo e a implementação de referência estão disponíveis no GitHub, em github.com/joseespana/uadp-protocol. Qualquer serviço pode implementar endpoints UADP sem pagar licenças.",
      },
      {
        q: "Como funciona a autenticação no UADP?",
        a: "O UADP usa tokens assinados por passkey. Quando você se autentica, o seu dispositivo assina um desafio com uma chave privada que nunca sai do hardware (Secure Enclave, TPM ou StrongBox). O token resultante é anexado às solicitações UADP. Os serviços validam o token sem nunca ver as suas credenciais.",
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
      uadpIsTheOpenProtocol: "O UADP é o protocolo aberto que permite que agentes de IA acessem os dados de um serviço como JSON estruturado, em vez de HTML. Veja como funcionam a autodescoberta, os tipos de esquema e os tokens de passkey.",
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
      gracefulDegradationScrapingAdapters: "Degradação suave — adaptadores de scraping",
      servicesThatDonTNatively: "Os serviços que não falam UADP nativamente são atendidos por adaptadores de scraping: normalizadores configurados em YAML que extraem dados do HTML e os mapeiam para os tipos de esquema adequados. O agente sempre recebe um objeto UADP tipado. O suporte nativo ao UADP é sempre preferível; os adaptadores são a ponte prática enquanto a adoção cresce.",
      whyAgentsNeedAProtocol: "Por que os agentes precisam de um protocolo",
      theHistoryOfTheWeb: "A história da web é uma história de protocolos: HTTP para o transporte, HTML para os documentos, CSS para o estilo. Cada protocolo resolveu um problema de coordenação: deu a editores e navegadores um contrato comum para que cada lado pudesse evoluir por conta própria.",
      theAgenticWebNeedsThe: "A web agêntica precisa da mesma coisa. Sem o UADP, cada equipe de agentes de IA constrói sua própria camada de scraping para cada serviço, e essas camadas quebram toda vez que um serviço muda o layout. Com o UADP, os serviços expõem uma API estável, os agentes consomem um esquema tipado e os dois lados podem evoluir de forma independente.",
      thisIsTheSameBet: "É a mesma aposta que a web fez em 1994: padronizar o protocolo e deixar o ecossistema crescer por cima. O UADP é essa aposta para os agentes. Explore a especificação e a implementação em <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      relatedPages: "Páginas relacionadas",
      talkToAnAgentThat: "Converse com um agente que fala UADP",
      astralSAgentWorksOn: "O agente do Astral trabalha com dados compatíveis com o UADP. Pergunte a ele o que quiser sobre os seus serviços conectados.",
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
        {
          title: "Tokens assinados",
          body: "As solicitações são assinadas com a sua passkey. O serviço valida a assinatura. Nenhuma senha trafega pela rede. Sua chave privada nunca sai do seu dispositivo.",
        },
      ],
      list2: [
        {
          label: "O que é um navegador agêntico?",
        },
        {
          label: "Caso de uso: e-mail",
        },
        {
          label: "Caso de uso: banco",
        },
        {
          label: "Caso de uso: compras",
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
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "O meu banco é compatível?",
          acceptedAnswer: {
            text: "O Astral é compatível com qualquer banco que exponha um manifesto UADP. Para os bancos que ainda não oferecem suporte nativo ao UADP, o Astral usa adaptadores de scraping que normalizam os dados das contas no mesmo esquema JSON estruturado. Os principais bancos de varejo dos EUA, da UE e do Reino Unido estão cobertos na biblioteca de adaptadores.",
          },
        },
        {
          name: "O Astral guarda as minhas credenciais bancárias?",
          acceptedAnswer: {
            text: "Não. O Astral usa passkeys WebAuthn por serviço: as suas credenciais bancárias nunca são digitadas no Astral nem armazenadas em nenhum servidor. Os tokens de autenticação são limitados a cada ação e expiram depois do uso. A sua chave privada nunca sai do Secure Enclave ou do TPM do seu dispositivo.",
          },
        },
        {
          name: "O agente pode movimentar dinheiro sem a minha aprovação?",
          acceptedAnswer: {
            text: "Nunca. Toda transação de saída exige a sua confirmação explícita com passkey. O agente propõe a transferência, mostra o valor exato, o destino e a finalidade, e você aprova com um gesto biométrico ou uma chave de hardware. Não há como contornar essa etapa.",
          },
        },
        {
          name: "Que regulamentação se aplica ao banco agêntico?",
          acceptedAnswer: {
            text: "O Astral funciona como um cliente de leitura e ação sobre as suas contas bancárias existentes, de forma parecida com os clientes de Open Banking PSD2 na UE. O Astral não custodia fundos, não emite cartões nem presta serviços financeiros. A conformidade regulatória é de responsabilidade do banco de origem. O Astral acrescenta por cima uma camada de agente que preserva a privacidade.",
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: "Banco agêntico: suas finanças a uma conversa de distância | Astral",
      seeBalancesMoveMoneyCategorize: "Veja saldos, movimente dinheiro, categorize transações e pague contas, tudo pelo seu agente do Astral. Protegido por passkey. As chaves nunca saem do seu dispositivo. Unificado em todos os seus bancos.",
      useCaseBanking: "<span class=\"@c8\"></span> Caso de uso &middot; Banco",
      agenticBankingYourFinancesOne2: "Banco agêntico &mdash; <span class=\"@c6\"> Suas finanças, </span> a uma conversa de distância",
      seeBalancesMoveMoneyCategorize2: "Veja saldos, movimente dinheiro, categorize transações, pague contas. Tudo pelo seu agente. Protegido por passkey. As chaves nunca saem do seu dispositivo.",
      downloadAstral: "Baixar o Astral",
      whyAstral: "Por que o Astral",
      whyBankingNeedsAnAgentic: "Por que o banco precisa de uma camada agêntica",
      theAverageHouseholdHasAccounts: "Uma família média tem contas em 3 a 5 instituições financeiras: conta corrente em um banco, poupança em outro, cartão de crédito de um terceiro, uma corretora de investimentos e uma previdência. Saber o seu patrimônio significa abrir seis apps diferentes, fazer login seis vezes e calcular de cabeça entre seis interfaces distintas.",
      thatSBeforeYouTry: "E isso antes de tentar agir sobre qualquer coisa. Transferir dinheiro entre contas exige lidar com números de agência, códigos de confirmação e assistentes de 3 etapas. Identificar uma cobrança suspeita significa rolar centenas de transações em cada instituição. Um agente que conversa com todos os seus bancos por meio do UADP elimina todo esse atrito.",
      whatYourAgentCanDo: "O que o seu agente pode fazer",
      securityModel: "Modelo de segurança",
      exampleConversations: "Exemplos de conversas",
      whatDidISpendOn: "\"Quanto gastei com comida este mês?\"",
      youVeSpent487On: "Você gastou US$ 487 com comida até agora em abril: US$ 210 em restaurantes, US$ 195 em supermercados e US$ 82 em apps de entrega. Isso é 18% acima da sua média de abril, de US$ 413. Quer um detalhamento por estabelecimento?",
      move500ToMySavings: "\"Passe US$ 500 para a minha poupança.\"",
      transfer500FromChaseChecking: "Transferir US$ 500 da Chase Checking (...4821) para a Marcus Savings (...7703). Saldo da sua conta corrente após a transferência: US$ 2.143. Confirme com a sua passkey para continuar.",
      showMeAnythingSuspiciousFrom: "\"Mostre qualquer coisa suspeita da semana passada.\"",
      t2ItemsFlagged134: "2 itens sinalizados: (1) cobrança de US$ 34,99 de \"CLDSTRG-PRO\" em 14 abr; você não tem nenhuma assinatura correspondente nos seus registros. (2) Uma cobrança duplicada de US$ 12,00 do Spotify em 15 abr; você já tinha sido cobrado em 1º abr. Quer que eu conteste as duas?",
      frequentlyAskedQuestions: "Perguntas frequentes",
      exploreAstral: "Explore o Astral",
    },
    data: {
      list1: [
        {
          title: "Visão unificada de saldos",
          body: "Pergunte \"qual é o meu patrimônio agora?\" e receba uma única resposta somando conta corrente, poupança, cartões de crédito e investimentos.",
        },
        {
          title: "Detecte cobranças recorrentes",
          body: "O agente identifica assinaturas que você esqueceu, cobranças duplicadas e aumentos de preço em contas recorrentes.",
        },
        {
          title: "Defina regras de poupança",
          body: "\"Passe automaticamente 10% de cada salário que entrar para a poupança.\" As regras são guardadas como ações UADP: auditáveis e revogáveis.",
        },
        {
          title: "Compare taxas",
          body: "\"A taxa da minha poupança é competitiva?\" O agente consulta as taxas atuais em várias instituições e diz se vale a pena trocar.",
        },
        {
          title: "Pague contas sob comando",
          body: "\"Pague a minha conta de luz\": o agente localiza o beneficiário correto, propõe o valor da fatura mais recente e aguarda a sua confirmação com passkey.",
        },
        {
          title: "Passkey a cada transação",
          body: "Todo pagamento de saída exige um gesto biométrico ou de chave de hardware explícito. Não há como movimentar dinheiro sem a sua aprovação ativa.",
        },
      ],
      list2: [
        {
          title: "Passkey WebAuthn a cada transação",
          body: "Toda ação que movimenta dinheiro dispara uma cerimônia WebAuthn. A sua biometria (Face ID, impressão digital) ou chave de hardware gera uma assinatura criptográfica que autoriza o valor e o destinatário específicos da transação.",
        },
        {
          title: "Confirmação criptográfica",
          body: "O runtime do agente assina as propostas de transação antes de exibi-las. Você sempre aprova um conteúdo à prova de adulteração: o que você vê é exatamente o que será executado.",
        },
        {
          title: "Tokens limitados a cada ação",
          body: "Os tokens de autenticação do UADP são limitados a uma única ação e expiram logo após o uso. Um token comprometido não pode ser reaproveitado nem usado para autorizar outra transação.",
        },
        {
          title: "Sem frases-semente em prompts",
          body: "As chaves privadas vivem exclusivamente no Secure Enclave, no TPM ou no StrongBox do seu dispositivo. Elas nunca são extraídas, nunca são coladas em um chat e nunca são transmitidas por nenhuma rede.",
        },
      ],
      list3: [
        {
          q: "O meu banco é compatível?",
          a: "O Astral é compatível com qualquer banco que exponha um manifesto UADP. Para os bancos que ainda não oferecem suporte nativo ao UADP, o Astral usa adaptadores de scraping que normalizam os dados das contas no mesmo esquema JSON estruturado. Os principais bancos de varejo dos EUA, da UE e do Reino Unido estão cobertos na biblioteca de adaptadores.",
        },
        {
          q: "O Astral guarda as minhas credenciais bancárias?",
          a: "Não. O Astral usa passkeys WebAuthn por serviço: as suas credenciais bancárias nunca são digitadas no Astral nem armazenadas em nenhum servidor. Os tokens de autenticação são limitados a cada ação e expiram depois do uso. A sua chave privada nunca sai do Secure Enclave ou do TPM do seu dispositivo.",
        },
        {
          q: "O agente pode movimentar dinheiro sem a minha aprovação?",
          a: "Nunca. Toda transação de saída exige a sua confirmação explícita com passkey. O agente propõe a transferência, mostra o valor exato, o destino e a finalidade, e você aprova com um gesto biométrico ou uma chave de hardware. Não há como contornar essa etapa.",
        },
        {
          q: "Que regulamentação se aplica ao banco agêntico?",
          a: "O Astral funciona como um cliente de leitura e ação sobre as suas contas bancárias existentes, de forma parecida com os clientes de Open Banking PSD2 na UE. O Astral não custodia fundos, não emite cartões nem presta serviços financeiros. A conformidade regulatória é de responsabilidade do banco de origem. O Astral acrescenta por cima uma camada de agente que preserva a privacidade.",
        },
      ],
      list4: [
        {
          label: "Por que o Astral",
        },
        {
          label: "Protocolo UADP",
        },
        {
          label: "Caso de uso: e-mail",
        },
        {
          label: "Caso de uso: compras",
        },
      ],
    },
  },
  useCaseEmail: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Funciona com o Gmail?",
          acceptedAnswer: {
            text: "Sim. Hoje o Astral se conecta ao Gmail, ao Outlook e ao Fastmail. Qualquer provedor que exponha um manifesto UADP é compatível nativamente. Os provedores sem UADP são acessados pelos adaptadores de scraping do Astral, que normalizam a sua caixa de entrada em dados estruturados sobre os quais o agente pode agir.",
          },
        },
        {
          name: "O meu e-mail é lido pelo provedor de IA?",
          acceptedAnswer: {
            text: "Apenas o conteúdo sobre o qual você pergunta explicitamente é enviado ao LLM. A sua chave privada nunca sai do seu dispositivo, e o Astral nunca envia a sua caixa de entrada inteira a nenhum servidor. Os prompts são limitados ao contexto mínimo necessário para responder ao seu pedido.",
          },
        },
        {
          name: "Ele pode enviar e-mails em meu nome?",
          acceptedAnswer: {
            text: "Sim, com a sua confirmação. O agente redige a resposta e a mostra a você antes de enviar. Você aprova com um gesto de passkey: nenhum e-mail sai da sua conta sem uma etapa de confirmação explícita.",
          },
        },
        {
          name: "E se um provedor não oferecer suporte ao UADP?",
          acceptedAnswer: {
            text: "O Astral recorre à sua camada de adaptadores de scraping. As definições de adaptadores em YAML normalizam os clientes de e-mail baseados em HTML no mesmo esquema JSON estruturado que o agente usa com os provedores nativos do UADP. Para o agente, a experiência é idêntica.",
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: "Agente de IA para e-mail: pare de gerenciar a sua caixa de entrada | Astral",
      astralSAiAgentReads: "O agente de IA do Astral lê, tria, redige e responde o seu e-mail no Gmail, no Outlook e no Fastmail, tudo em uma só conversa. Protegido por passkey. Local primeiro.",
      useCaseEmail: "<span class=\"@c1\"></span> Caso de uso &middot; E-mail",
      aiAgentForEmailStop2: "Agente de IA para e-mail &mdash; <span class=\"@c6\"> Pare de gerenciar a sua caixa de entrada, </span> deixe o seu agente fazer isso",
      astralSAgentReadsTriages: "O agente do Astral lê, tria, redige e responde o seu e-mail no Gmail, no Outlook e no Fastmail &mdash; tudo em uma só conversa.",
      downloadAstral: "Baixar o Astral",
      whyAstral: "Por que o Astral",
      theInboxIsABroken: "A caixa de entrada é uma interface quebrada",
      emailWasDesignedForHumans: "O e-mail foi projetado para pessoas ordenarem, lerem e responderem manualmente, uma mensagem por vez. Hoje o profissional médio recebe mais de 120 e-mails por dia. A caixa de entrada virou um segundo emprego &mdash; triar, cancelar inscrição, adiar, etiquetar, arquivar, repetir.",
      noAmountOfFiltersOr: "Nenhuma quantidade de filtros ou pastas inteligentes conserta uma interface operada fundamentalmente por humanos. O problema não é o cliente de e-mail. O problema é que uma pessoa faz um trabalho que um agente bem informado deveria cuidar. O Astral troca a caixa de entrada por uma conversa.",
      whatYourAgentCanDo: "O que o seu agente pode fazer",
      howItWorks: "Como funciona",
      exampleConversations: "Exemplos de conversas",
      catchMeUpOnWhat: "\"Me atualize sobre o que perdi enquanto estive fora.\"",
      youGot47Emails3: "Você recebeu 47 e-mails. 3 precisam da sua atenção: uma revisão de contrato do Jurídico (para sexta-feira), uma pergunta do Marco sobre o orçamento do T3 e um conflito de agenda que o seu assistente sinalizou. O resto são newsletters, recibos e alertas automáticos. Quer que eu arquive?",
      declineThe3pmMeetingWith: "\"Recuse a reunião das 15h com o Jensen, com educação.\"",
      draftReadyHiJensenThanks: "Rascunho pronto: \"Oi, Jensen, obrigado pelo convite. Não consigo na quinta às 15h. Fico feliz em encontrar outro horário na semana que vem, se for bom para você.\" Posso enviar?",
      unsubscribeFromAnythingIHaven: "\"Cancele a inscrição de tudo que não abri nos últimos 3 meses.\"",
      found14SendersMatchingThat: "Encontrei 14 remetentes que atendem a esse critério: Morning Brew, o resumo do ProductHunt, 3 newsletters de teste de SaaS e mais 9. Vou enviar pedidos de cancelamento para os 14. Confirma?",
      privacyByDesign: "Privacidade desde o projeto",
      keysStayOnYourDevice: "As chaves ficam no seu dispositivo",
      webauthnPasskeysAreStoredIn: "As passkeys WebAuthn ficam no Secure Enclave ou no TPM do seu dispositivo. O servidor do Astral nunca guarda as suas credenciais de autenticação &mdash; nem mesmo temporariamente.",
      minimalContextToLlm: "Contexto mínimo para o LLM",
      onlyTheEmailContentRequired: "Apenas o conteúdo do e-mail necessário para responder ao seu pedido específico é enviado ao modelo de linguagem. A sua caixa de entrada inteira nunca sai do seu dispositivo em lote.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      exploreAstral: "Explore o Astral",
    },
    data: {
      list1: [
        {
          title: "Resuma o e-mail da noite",
          body: "Acorde com um resumo de duas frases: o que importa, o que pode esperar e o que você pode ignorar por completo.",
        },
        {
          title: "Redija respostas com a sua voz",
          body: "Treinado com as suas respostas anteriores, o agente escreve mensagens que soam como você. Você revisa, ajusta e confirma.",
        },
        {
          title: "Mostre só o que importa",
          body: "Recibos, newsletters e alertas automáticos são filtrados. Só as conversas entre pessoas chegam até você.",
        },
        {
          title: "Agende a partir das conversas",
          body: "\"Marque uma call de 30 min com a Sarah\" lê a conversa, encontra um horário em comum e redige o convite, sem copiar e colar.",
        },
        {
          title: "Cancele inscrições em massa",
          body: "\"Me tire de tudo que não abri nos últimos 3 meses\": o agente identifica, cancela e confirma a lista antes de agir.",
        },
        {
          title: "Acompanhe os itens de ação",
          body: "Compromissos enterrados em conversas de e-mail são extraídos e exibidos como tarefas. Nada fica para trás.",
        },
      ],
      list2: [
        {
          title: "Conecte com passkey",
          body: "A sua conta de e-mail é vinculada com uma passkey WebAuthn. A sua chave privada fica no seu dispositivo: o Astral nunca vê a sua senha.",
        },
        {
          title: "O UADP busca o e-mail estruturado",
          body: "Em vez de HTML, o Astral recebe o seu e-mail como JSON tipado com campos ai_hints: metadados que o agente usa para priorizar e agir.",
        },
        {
          title: "O agente age em seu nome",
          body: "Você dá uma instrução em linguagem natural. O agente planeja as etapas, mostra o que vai fazer e executa com a sua aprovação.",
        },
      ],
      list3: [
        {
          q: "Funciona com o Gmail?",
          a: "Sim. Hoje o Astral se conecta ao Gmail, ao Outlook e ao Fastmail. Qualquer provedor que exponha um manifesto UADP é compatível nativamente. Os provedores sem UADP são acessados pelos adaptadores de scraping do Astral, que normalizam a sua caixa de entrada em dados estruturados sobre os quais o agente pode agir.",
        },
        {
          q: "O meu e-mail é lido pelo provedor de IA?",
          a: "Apenas o conteúdo sobre o qual você pergunta explicitamente é enviado ao LLM. A sua chave privada nunca sai do seu dispositivo, e o Astral nunca envia a sua caixa de entrada inteira a nenhum servidor. Os prompts são limitados ao contexto mínimo necessário para responder ao seu pedido.",
        },
        {
          q: "Ele pode enviar e-mails em meu nome?",
          a: "Sim, com a sua confirmação. O agente redige a resposta e a mostra a você antes de enviar. Você aprova com um gesto de passkey: nenhum e-mail sai da sua conta sem uma etapa de confirmação explícita.",
        },
        {
          q: "E se um provedor não oferecer suporte ao UADP?",
          a: "O Astral recorre à sua camada de adaptadores de scraping. As definições de adaptadores em YAML normalizam os clientes de e-mail baseados em HTML no mesmo esquema JSON estruturado que o agente usa com os provedores nativos do UADP. Para o agente, a experiência é idêntica.",
        },
      ],
      list4: [
        {
          label: "Por que o Astral",
        },
        {
          label: "Protocolo UADP",
        },
        {
          label: "Caso de uso: banco",
        },
        {
          label: "Caso de uso: compras",
        },
      ],
    },
  },
  useCaseShopping: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Quais lojas são compatíveis?",
          acceptedAnswer: {
            text: "O Astral é compatível com qualquer varejista que exponha um manifesto UADP. Amazon, eBay e as principais lojas independentes estão cobertos hoje por adaptadores UADP. Para as lojas sem suporte ao UADP, os adaptadores de scraping do Astral normalizam as listagens de produtos no mesmo JSON estruturado que o agente usa para comparações e ações do carrinho.",
          },
        },
        {
          name: "O agente compra sem perguntar?",
          acceptedAnswer: {
            text: "Não. Toda compra exige a sua confirmação explícita com passkey. O agente propõe um carrinho, mostrando exatamente o que vai pedir, de qual loja e a que preço, e você aprova com um gesto biométrico ou uma chave de hardware. A compra automática não é um recurso que o Astral oferece.",
          },
        },
        {
          name: "Como funciona o acompanhamento de preços?",
          acceptedAnswer: {
            text: "Você passa ao agente um produto e um preço-alvo. O Astral consulta o endpoint UADP do produto periodicamente e avisa quando o preço cai abaixo do seu limite. Você pode configurar só para avisar ou para propor uma compra automaticamente quando a condição for atendida, sempre exigindo a sua passkey para confirmar.",
          },
        },
        {
          name: "E as devoluções?",
          acceptedAnswer: {
            text: "O agente pode iniciar o processo de devolução pela mesma interface de ações UADP usada nas compras. Ele localiza o seu pedido, confere o prazo de devolução e gera a etiqueta ou inicia a solicitação de reembolso, de novo com a sua confirmação explícita antes de enviar qualquer coisa.",
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: "Agente de compras com IA: descreva e o seu agente compra | Astral",
      tellYourAstralAgentWhat: "Diga ao seu agente do Astral o que você precisa. Ele compara a Amazon, o eBay e lojas independentes, acompanha preços e confirma antes de comprar. Protegido por passkey. Local primeiro.",
      useCaseShopping: "<span class=\"@c1\"></span> Caso de uso &middot; Compras",
      aiShoppingAgentDescribeIt2: "Agente de compras com IA &mdash; <span class=\"@c6\"> Descreva, </span> o seu agente compra",
      tellYourAgentWhatYou: "Diga ao seu agente o que você precisa. Ele compara a Amazon, o eBay e lojas independentes &mdash; e depois confirma antes de comprar.",
      downloadAstral: "Baixar o Astral",
      whyAstral: "Por que o Astral",
      theShoppingTabHell: "O inferno das abas de compras",
      buyingSomethingOnlineIsSupposed: "Comprar algo on-line deveria ser conveniente. Na prática, significa abrir 12 abas: Amazon, eBay, três sites de marcas, duas ferramentas de comparação de preços, um agregador de avaliações e um tópico do Reddit de 2022. Você cruza especificações, desconfia de notas infladas por avaliações pagas e, no fim, chuta qual é a melhor oferta.",
      priceComparisonSitesAreCrawlers: "Os comparadores de preços são crawlers que mostram dados desatualizados. Os sites de avaliação são manipulados. E depois de toda essa pesquisa, você ainda precisa adicionar ao carrinho manualmente, digitar o endereço e escolher o frete, em várias lojas se estiver comprando itens diferentes. Um agente que lê dados de produto UADP estruturados elimina cada uma dessas etapas.",
      whatYourAgentCanDo: "O que o seu agente pode fazer",
      exampleConversations: "Exemplos de conversas",
      findMeAUsbC: "\"Ache um hub USB-C por menos de US$ 40 que funcione com Mac.\"",
      found3StrongOptionsUnder: "Encontrei 3 boas opções por menos de US$ 40: Anker 5-in-1 (US$ 34, 4,6 estrelas, 12 mil avaliações), CalDigit Soho (US$ 38, 4,8 estrelas, 3 mil avaliações) e um Satechi 6-in-1 (US$ 39, 4,5 estrelas, 8 mil avaliações). Todas confirmadas como compatíveis com macOS. Quer a comparação completa das especificações?",
      trackTheSonyWh1000xm5: "\"Acompanhe o Sony WH-1000XM5 e compre quando ele ficar abaixo de US$ 250.\"",
      priceAlertSetCurrentPrice: "Alerta de preço criado. Preço atual: US$ 279 na Amazon. Vou monitorar todo dia e avisar quando cair abaixo de US$ 250. Quando cair, vou propor uma compra para a sua confirmação: não vou comprar sem perguntar antes.",
      reOrderTheCoffeeI: "\"Peça de novo o café que comprei mês passado.\"",
      foundItIntelligentsiaBlackCat: "Achei: Intelligentsia Black Cat Espresso, 12 oz, pedido em 19 mar na Amazon por US$ 17,95. O preço atual é US$ 18,49. Adiciono ao carrinho e você confirma com a sua passkey?",
      howPurchasesHappen: "Como as compras acontecem",
      frequentlyAskedQuestions: "Perguntas frequentes",
      exploreAstral: "Explore o Astral",
    },
    data: {
      list1: [
        {
          title: "Busque em várias lojas via UADP",
          body: "Uma única solicitação se espalha ao mesmo tempo pela Amazon, pelo eBay e por qualquer varejista compatível com UADP. Os resultados voltam como JSON tipado: comparáveis, ordenáveis, filtráveis.",
        },
        {
          title: "Acompanhe o preço de qualquer produto",
          body: "Defina um preço-alvo. O agente monitora periodicamente e avisa assim que o preço cair. Não precisa de extensão de navegador: roda nativamente dentro do Astral.",
        },
        {
          title: "Reúna ações do carrinho",
          body: "Comprando em várias lojas? O agente monta uma visão unificada do carrinho, deixa você revisar tudo em um só lugar e faz cada pedido com um único fluxo de confirmação.",
        },
        {
          title: "Verifique as avaliações",
          body: "O agente cruza as notas com dados de compras verificadas e análises de avaliações de terceiros, sinalizando os produtos cuja qualidade de avaliações parece manipulada.",
        },
        {
          title: "Confirme com passkey",
          body: "Cada compra dispara uma cerimônia WebAuthn. Você vê exatamente o que está comprando, de onde e por quanto, e aprova com biometria ou uma chave de hardware.",
        },
        {
          title: "Repita pedidos do histórico",
          body: "\"Peça de novo o café que comprei mês passado\": o agente localiza o produto exato no seu histórico de pedidos e propõe recomprá-lo pelo preço atual.",
        },
      ],
      list2: [
        {
          title: "O agente propõe",
          body: "O agente pesquisa, compara e monta um carrinho. Ele apresenta exatamente o que pretende comprar: produto, loja, preço e frete.",
        },
        {
          title: "Você revisa",
          body: "Você vê o carrinho completo antes de qualquer coisa acontecer. Edite quantidades, troque de loja ou recuse itens por completo.",
        },
        {
          title: "A passkey confirma",
          body: "Uma cerimônia WebAuthn vincula a sua biometria ou chave de hardware ao conteúdo exato do carrinho. A assinatura não pode ser reutilizada em outro pedido.",
        },
        {
          title: "Pedido feito via UADP",
          body: "O Astral envia o pedido pelo endpoint de ações UADP do varejista. Você recebe o comprovante de confirmação na conversa.",
        },
      ],
      list3: [
        {
          q: "Quais lojas são compatíveis?",
          a: "O Astral é compatível com qualquer varejista que exponha um manifesto UADP. Amazon, eBay e as principais lojas independentes estão cobertos hoje por adaptadores UADP. Para as lojas sem suporte ao UADP, os adaptadores de scraping do Astral normalizam as listagens de produtos no mesmo JSON estruturado que o agente usa para comparações e ações do carrinho.",
        },
        {
          q: "O agente compra sem perguntar?",
          a: "Não. Toda compra exige a sua confirmação explícita com passkey. O agente propõe um carrinho, mostrando exatamente o que vai pedir, de qual loja e a que preço, e você aprova com um gesto biométrico ou uma chave de hardware. A compra automática não é um recurso que o Astral oferece.",
        },
        {
          q: "Como funciona o acompanhamento de preços?",
          a: "Você passa ao agente um produto e um preço-alvo. O Astral consulta o endpoint UADP do produto periodicamente e avisa quando o preço cai abaixo do seu limite. Você pode configurar só para avisar ou para propor uma compra automaticamente quando a condição for atendida, sempre exigindo a sua passkey para confirmar.",
        },
        {
          q: "E as devoluções?",
          a: "O agente pode iniciar o processo de devolução pela mesma interface de ações UADP usada nas compras. Ele localiza o seu pedido, confere o prazo de devolução e gera a etiqueta ou inicia a solicitação de reembolso, de novo com a sua confirmação explícita antes de enviar qualquer coisa.",
        },
      ],
      list4: [
        {
          label: "Por que o Astral",
        },
        {
          label: "Protocolo UADP",
        },
        {
          label: "Caso de uso: e-mail",
        },
        {
          label: "Caso de uso: banco",
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "O Astral é um substituto do Arc?",
          acceptedAnswer: {
            text: "O Astral não é um substituto direto do Arc: é o próximo passo além da visão do Arc. O Arc reimaginou como as pessoas navegam. O Astral elimina por completo a camada de navegação: um agente de IA busca, filtra e apresenta os seus dados via UADP, de modo que você nem precisa abrir uma aba. Se você amou a filosofia do Arc, o Astral é para onde ela leva.",
          },
        },
        {
          name: "Posso usar o Astral junto com o Arc?",
          acceptedAnswer: {
            text: "Sim. O Astral é um aplicativo de desktop nativo feito com Tauri 2 e convive tranquilamente com o Arc, o Chrome ou qualquer outro navegador. Use o Arc para páginas web interativas e espaços lindamente organizados; use o Astral quando quiser que o seu agente cuide de uma tarefa sem você abrir um navegador.",
          },
        },
        {
          name: "O Astral tem uma interface visual de navegação como o Arc?",
          acceptedAnswer: {
            text: "O Astral tem interface (um shell conversacional e painéis de dados estruturados renderizados pelo ComponentConfig), mas não renderiza páginas web arbitrárias. A interface foi feita para ler as respostas do agente e gerenciar serviços, não para a navegação tradicional baseada em abas.",
          },
        },
        {
          name: "O que acontece com os Spaces e os Easels do Arc em um fluxo agêntico?",
          acceptedAnswer: {
            text: "Os Spaces do Arc são uma ótima forma de organizar as abas abertas. No Astral, você organiza serviços e fluxos de agentes em vez de abas. O ComponentConfig permite que o seu agente disponha painéis, cards e feeds, tudo por comandos de voz ou texto, salvo no seu perfil local e sincronizado entre dispositivos.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral x Arc: a alternativa agêntica ao navegador Arc",
      arcReimaginedBrowsingForHumans: "O Arc reimaginou a navegação para as pessoas. O Astral elimina o navegador por completo: agentes cuidam dos seus dados via UADP. Conheça a alternativa agêntica ao Arc.",
      breadcrumb: "Trilha de navegação",
      astral: "Astral",
      vsArc: "x Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparação &middot; Navegador agêntico x Arc",
      astralVsArcTheAgentic2: "Astral x Arc:<br /> <span class=\"@c6\"> a alternativa agêntica ao navegador Arc </span>",
      arcIsGenuinelyBeautifulThe: "O Arc é realmente lindo. A The Browser Company criou um novo padrão de como um navegador pode parecer e funcionar: Spaces, Easels, Little Arc, a barra de comandos. É a UX de navegador mais cuidadosa em anos, e dizemos isso com sinceridade.",
      astralIsTheNextStep: "O Astral é o próximo passo para o qual a filosofia do Arc aponta: e se você nem precisasse navegar? Um agente de IA acessa os seus dados como JSON estruturado pelo <a href=\"/uadp\" class=\"@c3\">protocolo aberto UADP</a>, assina as solicitações com a sua passkey e apresenta os resultados em uma <a href=\"/agentic-browser\" class=\"@c3\">interface conversacional</a> que você configura por voz. Sem abas. Sem URLs. Sem navegar.",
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
      downloadAstralAndSeeWhat: "Baixe o Astral e veja como é navegar com um agente. Sem abas. Basta dizer ao agente o que você precisa.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          feature: "Filosofia",
          astral: "Sem navegar: os agentes buscam, filtram e apresentam dados em seu nome",
          arc: "Navegação linda: abas, espaços e barra de comandos reimaginados",
        },
        {
          feature: "Entrada principal",
          astral: "Comando de voz ou texto para o seu agente de IA",
          arc: "Navegação pensada para o teclado, com uma barra de comandos refinada",
        },
        {
          feature: "Abas",
          astral: "Nenhuma: serviços e fluxos de agentes substituem as abas",
          arc: "Spaces, abas fixadas e arquivamento automático",
        },
        {
          feature: "Integração de IA",
          astral: "Nativo de agentes: a IA é o motor principal, não um recurso de barra lateral",
          arc: "Recursos de IA do Arc Max (resumos, respostas a perguntas) como complementos",
        },
        {
          feature: "Privacidade",
          astral: "Local primeiro, tokens assinados por passkey, zero senhas, as chaves nunca saem do dispositivo",
          arc: "Sincronização na nuvem pelos servidores da The Browser Company",
        },
        {
          feature: "Modelo de acesso a dados",
          astral: "JSON estruturado pelo protocolo aberto UADP, com scraping como alternativa",
          arc: "HTTP / HTML padrão renderizado com execução de JS",
        },
        {
          feature: "Fluxos entre serviços",
          astral: "Nativos: o agente orquestra e-mail, banco e compras em uma única solicitação",
          arc: "Manuais: o usuário abre abas em cada serviço",
        },
        {
          feature: "Protocolo aberto",
          astral: "Sim: o UADP é uma especificação aberta que qualquer um pode implementar",
          arc: "Sem protocolo aberto; sincronização e camada de IA proprietárias",
        },
      ],
      list2: [
        {
          title: "Você odeia gerenciar abas",
          body: "O arquivamento automático do Arc foi um passo na direção certa. O Astral elimina por completo o paradigma das abas: o seu agente leva a informação até você.",
        },
        {
          title: "Você quer que a IA faça mais",
          body: "O Arc Max coloca IA em um navegador. O Astral faz da IA o navegador. A diferença não é cosmética: é arquitetural.",
        },
        {
          title: "Você se importa com privacidade",
          body: "Se a sincronização na nuvem do Arc já pareceu uma concessão, o design local primeiro do Astral e as passkeys protegidas pelo Secure Enclave vão parecer um retorno para casa.",
        },
      ],
      list3: [
        {
          q: "O Astral é um substituto do Arc?",
          a: "O Astral não é um substituto direto do Arc: é o próximo passo além da visão do Arc. O Arc reimaginou como as pessoas navegam. O Astral elimina por completo a camada de navegação: um agente de IA busca, filtra e apresenta os seus dados via UADP, de modo que você nem precisa abrir uma aba. Se você amou a filosofia do Arc, o Astral é para onde ela leva.",
        },
        {
          q: "Posso usar o Astral junto com o Arc?",
          a: "Sim. O Astral é um aplicativo de desktop nativo feito com Tauri 2 e convive tranquilamente com o Arc, o Chrome ou qualquer outro navegador. Use o Arc para páginas web interativas e espaços lindamente organizados; use o Astral quando quiser que o seu agente cuide de uma tarefa sem você abrir um navegador.",
        },
        {
          q: "O Astral tem uma interface visual de navegação como o Arc?",
          a: "O Astral tem interface (um shell conversacional e painéis de dados estruturados renderizados pelo ComponentConfig), mas não renderiza páginas web arbitrárias. A interface foi feita para ler as respostas do agente e gerenciar serviços, não para a navegação tradicional baseada em abas.",
        },
        {
          q: "O que acontece com os Spaces e os Easels do Arc em um fluxo agêntico?",
          a: "Os Spaces do Arc são uma ótima forma de organizar as abas abertas. No Astral, você organiza serviços e fluxos de agentes em vez de abas. O ComponentConfig permite que o seu agente disponha painéis, cards e feeds, tudo por comandos de voz ou texto, salvo no seu perfil local e sincronizado entre dispositivos.",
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
            text: "Não totalmente, pelo menos por enquanto. O Chrome é excelente para renderizar páginas web arbitrárias, executar aplicativos web e dar suporte a sites legados. O Astral substitui o Chrome nos fluxos agênticos que você faz todo dia: triagem de e-mail, consulta ao banco, compras, leitura de feeds. Pense nele como o Chrome do seu agente de IA, cuidando das tarefas repetitivas com dados para você passar menos tempo em abas.",
          },
        },
        {
          name: "Posso usar o Astral e o Chrome ao mesmo tempo?",
          acceptedAnswer: {
            text: "Com certeza. O Astral roda como um app de desktop nativo (Tauri 2) junto com qualquer navegador que você já tenha. Use o Chrome para aplicativos web interativos e sites legados; use o Astral quando quiser pedir a um agente de IA que confira a sua caixa de entrada, rastreie uma encomenda ou resuma o seu extrato bancário.",
          },
        },
        {
          name: "O Astral oferece suporte a extensões do Chrome?",
          acceptedAnswer: {
            text: "Não: o Astral não renderiza páginas web, então não há onde as extensões se conectarem. Em vez disso, as capacidades são adicionadas por meio de adaptadores de serviços UADP e layouts do ComponentConfig. Se você depende de uma extensão específica, por ora é melhor manter esse caso de uso no Chrome.",
          },
        },
        {
          name: "O Astral está disponível para Windows, Mac e Linux?",
          acceptedAnswer: {
            text: "Sim. O Astral é feito com Tauri 2 e tem como alvo macOS, Windows e Linux a partir de uma única base de código. Os apps móveis (Android e iOS) estão no roteiro. Os instaladores de desktop estão atualmente em pré-alfa; cadastre-se para ser avisado quando forem lançados.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral x Chrome: por que um navegador agêntico supera um tradicional",
      chromeRendersPagesForHumans: "O Chrome renderiza páginas para as pessoas. O Astral dá aos agentes de IA acesso estruturado aos seus dados. Compare o navegador agêntico com o Chrome e veja quando cada um vence.",
      breadcrumb: "Trilha de navegação",
      astral: "Astral",
      vsChrome: "x Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparação &middot; Navegador agêntico x Chrome",
      astralVsChromeWhyAn2: "Astral x Chrome:<br /> <span class=\"@c6\"> por que um navegador agêntico supera um tradicional </span>",
      chromeIsAMasterpieceOf: "O Chrome é uma obra-prima da engenharia de motores de renderização: transforma HTML bruto em pixels para olhos humanos. O Astral é algo diferente: uma interface para agentes de IA que acessam os seus dados como JSON estruturado pelo <a href=\"/uadp\" class=\"@c3\">protocolo aberto UADP</a>. Sem renderização. Sem abas. Sem formulários. Basta dizer ao seu agente o que você precisa e ele cuida do resto, assinado pela sua passkey, com as chaves privadas nunca saindo do seu dispositivo.",
      theAgenticBrowserVsChrome: "O debate entre o navegador agêntico e o Chrome não é sobre qual renderiza uma página mais rápido. É sobre se o futuro da computação precisa de um navegador ou de um agente que já sabe do que você precisa.",
      sideBySideAgenticBrowser: "Lado a lado: navegador agêntico x Chrome",
      feature: "Recurso",
      agenticBrowser: "(navegador agêntico)",
      chrome: "Chrome",
      whenChromeStillWins: "Quando o Chrome ainda vence",
      astralIsComplementaryToChrome: "O Astral complementa o Chrome, não o substitui por completo. Vamos ser honestos sobre os limites.",
      whenAstralWins: "Quando o Astral vence",
      agenticWorkflowsWhereYouWant: "Fluxos agênticos em que você quer resultados, não uma sessão de navegador.",
      frequentlyAskedQuestions: "Perguntas frequentes",
      whatIsAnAgenticBrowser: "O que é um navegador agêntico?",
      aboutUadp: "Sobre o UADP",
      astralVsArc: "Astral x Arc",
      astralVsDia: "Astral x Dia",
      readyToBrowseWithAn: "Pronto para navegar com um agente?",
      downloadAstralTalkToAn: "Baixe o Astral, converse com um agente de IA e veja por conta própria a diferença entre o navegador agêntico e o Chrome.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          feature: "Interface principal",
          astral: "Conversacional: você fala ou digita para o seu agente de IA",
          chrome: "Visual: clique, role e digite em páginas web",
        },
        {
          feature: "Acesso a dados",
          astral: "JSON estruturado via UADP, sem necessidade de analisar HTML",
          chrome: "Renderiza HTML; sem camada de dados estruturados",
        },
        {
          feature: "Modelo de privacidade",
          astral: "Local primeiro, tokens assinados por passkey, as chaves nunca saem do dispositivo",
          chrome: "Perfil sincronizado na nuvem, cookies, rastreamento de terceiros",
        },
        {
          feature: "Extensões",
          astral: "Adaptadores de serviços UADP (no nível do protocolo)",
          chrome: "Rico ecossistema de extensões (Manifest V3)",
        },
        {
          feature: "Integração de IA",
          astral: "Nativo de agentes: a IA é o motor principal",
          chrome: "IA acoplada (Gemini Nano, opcional)",
        },
        {
          feature: "Autenticação",
          astral: "Passkeys WebAuthn protegidas por Secure Enclave / TPM",
          chrome: "Senhas, com suporte opcional a passkeys",
        },
        {
          feature: "Funciona com o seu agente",
          astral: "Sim: feito de ponta a ponta para fluxos conduzidos por agentes",
          chrome: "Parcial: agentes podem controlá-lo via CDP, não de forma nativa",
        },
        {
          feature: "Centraliza serviços",
          astral: "Sim: e-mail, banco, compras e redes sociais em uma única interface de agente",
          chrome: "Não: exige abas separadas para cada serviço",
        },
      ],
      list2: [
        {
          title: "Páginas web arbitrárias",
          body: "Se um serviço não tem manifesto UADP nem adaptador de scraping, o Chrome renderiza; o Astral não consegue. SPAs complexas, painéis interativos e apps legados de intranet ficam no Chrome.",
        },
        {
          title: "Jogos no navegador e WebGL",
          body: "O Astral não tem motor de renderização. Jogos, experiências WebGL e aplicativos web interativos e ricos são território firme do Chrome.",
        },
        {
          title: "DevTools e desenvolvimento web",
          body: "As DevTools do Chrome continuam sendo o padrão-ouro para depurar o frontend. Se você está construindo ou inspecionando uma página web, o Chrome é a ferramenta certa.",
        },
      ],
      list3: [
        {
          title: "Triagem de e-mail",
          body: "\"Resuma os meus e-mails não lidos e sinalize tudo que vier do meu banco.\" Uma frase substitui vinte minutos de gerenciamento de abas.",
        },
        {
          title: "Banco e finanças",
          body: "Confira saldos, identifique transações incomuns e receba um resumo semanal de gastos, sem fazer login no site de nenhum banco.",
        },
        {
          title: "Compras e acompanhamento de preços",
          body: "\"Ache a melhor oferta de tênis de corrida por menos de US$ 120.\" O agente pesquisa, compara e informa; você só aprova.",
        },
        {
          title: "Tarefas agendadas",
          body: "Deixe o seu agente marcar compromissos, acompanhar entregas e monitorar menções nas redes no ritmo que você definir, sem precisar supervisionar.",
        },
      ],
      list4: [
        {
          q: "O Astral substitui o Chrome?",
          a: "Não totalmente, pelo menos por enquanto. O Chrome é excelente para renderizar páginas web arbitrárias, executar aplicativos web e dar suporte a sites legados. O Astral substitui o Chrome nos fluxos agênticos que você faz todo dia: triagem de e-mail, consulta ao banco, compras, leitura de feeds. Pense nele como a interface dedicada do seu agente de IA, cuidando das tarefas repetitivas com dados para você passar menos tempo em abas.",
        },
        {
          q: "Posso usar o Astral e o Chrome ao mesmo tempo?",
          a: "Com certeza. O Astral roda como um app de desktop nativo (Tauri 2) junto com qualquer navegador que você já tenha. Use o Chrome para aplicativos web interativos e sites legados; use o Astral quando quiser pedir a um agente de IA que confira a sua caixa de entrada, rastreie uma encomenda ou resuma o seu extrato bancário.",
        },
        {
          q: "O Astral oferece suporte a extensões do Chrome?",
          a: "Não: o Astral não renderiza páginas web, então não há onde as extensões se conectarem. Em vez disso, as capacidades são adicionadas por meio de adaptadores de serviços UADP e layouts do ComponentConfig. Se você depende de uma extensão específica, por ora é melhor manter esse caso de uso no Chrome.",
        },
        {
          q: "O Astral está disponível para Windows, Mac e Linux?",
          a: "Sim. O Astral é feito com Tauri 2 e tem como alvo macOS, Windows e Linux a partir de uma única base de código. Os apps móveis (Android e iOS) estão no roteiro. Os instaladores de desktop estão atualmente em pré-alfa.",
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
            text: "Tanto o Dia quanto o Astral colocam a IA no centro da experiência de navegador. A diferença principal é o protocolo e a privacidade. O Astral é construído sobre o UADP, um protocolo aberto de dados estruturados em que o seu agente acessa serviços por meio de JSON assinado em vez de fazer scraping de HTML. As suas chaves privadas nunca saem do seu dispositivo (Secure Enclave / TPM). O Dia envolve um motor de navegador convencional com uma camada de IA, com uma abordagem proprietária.",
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
            text: "Local primeiro significa que as suas chaves privadas, a configuração do seu agente e o cache dos seus dados ficam no seu dispositivo. O Astral usa passkeys WebAuthn protegidas pelo Secure Enclave (macOS/iOS), pelo TPM (Windows) ou pelo StrongBox (Android). Nenhum serviço de nuvem jamais vê a sua chave privada. A sincronização entre dispositivos usa conteúdo criptografado e assinado pela sua passkey.",
          },
        },
        {
          name: "O Astral consegue acessar serviços que não oferecem suporte ao UADP?",
          acceptedAnswer: {
            text: "Sim. O Astral inclui uma camada de adaptadores de scraping: adaptadores definidos em YAML que normalizam respostas HTML em tipos de esquema UADP. Assim, até serviços sem manifesto UADP podem ser acessados pela mesma interface de agente estruturada. Os serviços nativos do UADP simplesmente entregam dados mais ricos e confiáveis.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral x Dia: uma alternativa de navegador agêntico de protocolo aberto",
      diaIsTheBrowserCompany: "O Dia é o navegador de IA da The Browser Company. O Astral é um navegador agêntico de protocolo aberto e local primeiro, baseado no UADP. Compare privacidade, protocolo e filosofia.",
      breadcrumb: "Trilha de navegação",
      astral: "Astral",
      vsDia: "x Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparação &middot; Astral x navegador Dia",
      astralVsDiaAnOpen2: "Astral x Dia:<br /> <span class=\"@c6\"> uma alternativa de navegador agêntico de protocolo aberto </span>",
      diaIsTheBrowserCompany2: "O Dia é a resposta da The Browser Company ao momento dos navegadores de IA, e é interessante. Aproveitar a herança do Arc e colocar uma experiência nativa de IA sobre um motor de navegador é uma abordagem razoável. Respeitamos a ambição.",
      astralStartsFromADifferent: "O Astral parte de uma premissa diferente: um protocolo aberto chamado <a href=\"/uadp\" class=\"@c3\">UADP</a> que dá aos agentes de IA acesso estruturado aos seus dados, sem renderizar HTML, sem motor de navegador e sem que as suas chaves privadas toquem um servidor. Local primeiro, assinado por passkey e feito para a <a href=\"/agentic-browser\" class=\"@c3\">web agêntica</a>.",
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
      experienceWhatLocalFirstOpen: "Veja como é navegar com uma abordagem local primeiro, de protocolo aberto e nativa de agentes. Download gratuito, sem precisar de conta.",
      downloadAstral: "Baixar o Astral",
    },
    data: {
      list1: [
        {
          feature: "Modelo",
          astral: "Nativo de agentes: sem motor de navegador; a IA é toda a interface",
          dia: "Navegador aumentado por IA: motor de navegador com uma camada de IA por cima",
        },
        {
          feature: "Protocolo",
          astral: "UADP aberto: JSON estruturado, autodescoberta via /.well-known/uadp.json",
          dia: "Camada de IA proprietária sobre HTTP / HTML padrão",
        },
        {
          feature: "Privacidade / local primeiro",
          astral: "As chaves privadas nunca saem do dispositivo; armazenamento SQLite local; sincronização criptografada",
          dia: "Recursos de IA apoiados na nuvem; dados processados no servidor",
        },
        {
          feature: "Autenticação com passkey",
          astral: "WebAuthn protegido por Secure Enclave, TPM ou StrongBox: zero senhas",
          dia: "Tratamento padrão de credenciais do navegador",
        },
        {
          feature: "Alternativa de scraping",
          astral: "Adaptadores YAML normalizam o HTML em esquemas UADP para serviços não nativos",
          dia: "O navegador renderiza HTML nativamente; sem camada de normalização",
        },
        {
          feature: "Interface personalizável",
          astral: "ComponentConfig: layout em JSON serializável, editável por voz e sincronizado",
          dia: "Interface padrão de navegador; barra lateral de IA",
        },
        {
          feature: "Sincronização entre dispositivos",
          astral: "Conteúdo criptografado assinado por passkey; sem depender de nuvem de terceiros",
          dia: "Sincronização na nuvem pela infraestrutura da The Browser Company",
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
          title: "Tokens assinados por passkey",
          body: "Toda solicitação UADP que o Astral faz é assinada por uma passkey protegida pelo hardware seguro do seu dispositivo (Secure Enclave no Apple Silicon, TPM no Windows). O serviço verifica a assinatura sem nunca ver a sua chave privada. Zero senhas. Zero vetores de phishing.",
        },
        {
          title: "Interface orientada pelo ComponentConfig",
          body: "A sua interface é JSON serializável, não layouts fixos. Diga ao seu agente 'mostre o meu e-mail em modo compacto à esquerda e os cards do banco à direita' e o ComponentConfig é atualizado na hora. Ele fica no seu perfil local e sincroniza entre dispositivos por conteúdo criptografado.",
        },
      ],
      list3: [
        {
          q: "Como o Astral se diferencia do Dia?",
          a: "Tanto o Dia quanto o Astral colocam a IA no centro da experiência de navegador. A diferença principal é o protocolo e a privacidade. O Astral é construído sobre o UADP, um protocolo aberto de dados estruturados em que o seu agente acessa serviços por meio de JSON assinado em vez de fazer scraping de HTML. As suas chaves privadas nunca saem do seu dispositivo (Secure Enclave / TPM). O Dia envolve um motor de navegador convencional com uma camada de IA, com uma abordagem proprietária.",
        },
        {
          q: "Dá para ver o código do Astral?",
          a: "Não. O Astral é um download gratuito, mas o código-fonte dele não é público. O que é aberto é o protocolo: a especificação do UADP está publicada no GitHub com a licença MIT, de modo que qualquer serviço pode implementá-la e qualquer agente pode consumi-la. Acreditamos que protocolos abertos são essenciais para uma web agêntica.",
        },
        {
          q: "O que local primeiro significa para o Astral?",
          a: "Local primeiro significa que as suas chaves privadas, a configuração do seu agente e o cache dos seus dados ficam no seu dispositivo. O Astral usa passkeys WebAuthn protegidas pelo Secure Enclave (macOS/iOS), pelo TPM (Windows) ou pelo StrongBox (Android). Nenhum serviço de nuvem jamais vê a sua chave privada. A sincronização entre dispositivos usa conteúdo criptografado e assinado pela sua passkey.",
        },
        {
          q: "O Astral consegue acessar serviços que não oferecem suporte ao UADP?",
          a: "Sim. O Astral inclui uma camada de adaptadores de scraping: adaptadores definidos em YAML que normalizam respostas HTML em tipos de esquema UADP. Assim, até serviços sem manifesto UADP podem ser acessados pela mesma interface de agente estruturada. Os serviços nativos do UADP simplesmente entregam dados mais ricos e confiáveis.",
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
      useCases: "Casos de uso",
      email: "E-mail",
      banking: "Banco",
      shopping: "Compras",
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
    defaultDescription: "O Astral é um navegador agêntico movido pelo UADP (Universal Agentic Data Protocol). Um navegador pensado primeiro para a IA que centraliza todos os serviços que o seu agente toca: e-mail, banco, compras e mais. Sem abas, sem formulários: basta dizer ao seu agente o que você precisa.",
    imageAlt: "Astral — O navegador agêntico",
    keywords: "navegador agêntico, navegador com agente de IA, navegador pensado para IA, Universal Agentic Data Protocol, UADP, alternativa ao Arc, alternativa ao Dia, alternativa ao Perplexity Comet, navegador agêntico para banco, navegador agêntico para e-mail, navegador agêntico para compras, navegador de IA, navegador sem abas, navegador conduzido por agentes, PerseuSoft Astral",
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
