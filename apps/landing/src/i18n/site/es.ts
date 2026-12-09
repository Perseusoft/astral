import type { SiteOverride } from "./types";

/** Site texts for locale `es`. Rules in `./README.md`. */
export const es: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "¿Qué es Astral y en qué se diferencia de Chrome o Arc?",
          acceptedAnswer: {
            text: "Astral es el navegador agéntico para la era agéntica: los agentes de IA y tú trabajáis en las mismas pestañas reales del navegador. Los agentes de programación se conectan por MCP para manejar y probar las páginas que construyes mientras tú miras, y los agentes propios de Astral usan UADP (Universal Agentic Data Protocol) para llegar a los servicios mediante datos estructurados en lugar de HTML.",
          },
        },
        {
          name: "¿Qué es UADP (Universal Agentic Data Protocol)?",
          acceptedAnswer: {
            text: "UADP es un protocolo abierto que permite a los agentes de IA acceder a datos estructurados de servicios (correo, banca, compras, redes sociales) mediante respuestas JSON firmadas en lugar de HTML. Sustituye el scraping web por una capa de API nativa para agentes, basada en el consentimiento.",
          },
        },
        {
          name: "¿Pueden Claude Code, Cursor u otros clientes MCP usar Astral?",
          acceptedAnswer: {
            text: "Sí, verificado en macOS y Linux (implementado pero aún no verificado en Windows). Astral es un servidor MCP: conecta Claude Code, Cursor, VS Code o cualquier cliente MCP con la configuración de un clic en Ajustes > Desarrollador. Los agentes manejan pestañas reales, ejecutan pruebas con informes por paso, capturas de pantalla y, en macOS, vídeo, guardan pruebas reproducibles en .astral/tests vinculadas a tickets y leen red, consola, errores y rendimiento. Las credenciales salen del llavero del sistema y nunca se muestran al agente.",
          },
        },
        {
          name: "¿Astral es gratis?",
          acceptedAnswer: {
            text: "Sí. Astral es una descarga gratuita. Se ejecuta en local en Windows, macOS y Linux con Tauri. Las credenciales se quedan en el llavero del sistema. Los servicios conectados y los proveedores de IA procesan las solicitudes que les envías.",
          },
        },
        {
          name: "¿Cómo se compara Astral con Perplexity Comet o el navegador Dia?",
          acceptedAnswer: {
            text: "Comet y Dia añaden un asistente de IA a un navegador tradicional. Astral está construido en torno a los agentes: los agentes de programación externos se conectan por MCP y trabajan en las mismas pestañas que ves, con permisos, consentimiento y un registro de auditoría, y los servicios que hablan UADP devuelven datos estructurados que Astral muestra como componentes de interfaz adaptativos en lugar de HTML.",
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: "Astral: tu agente de IA, en tus pestañas reales",
      astralIsTheAgenticBrowser: "Astral es el navegador agéntico para la era agéntica. Los agentes de IA y tú trabajáis en las mismas pestañas reales: conecta Claude Code, Cursor o cualquier cliente MCP, mira cada clic, guarda pruebas reproducibles y deja las credenciales en el llavero del sistema.",
      skipToContent: "Saltar al contenido",
      yourDevelopmentLoop: "TU CICLO DE DESARROLLO",
      connectBuildVerifyRepeat: "Conecta. Construye. Verifica. Repite.",
      startWithTheWorkflowYou: "Empieza por el flujo que necesites. Abre los detalles cuando estés listo.",
      connectYourCodingAgent: "Conecta tu agente de programación",
      realTabsSharedDevtoolsAnd: "Pestañas reales, DevTools compartidas y acceso controlado",
      turnAWorkingFlowInto: "Convierte un flujo que funciona en una prueba reutilizable",
      stepReportsScreenshotsAndTests: "Informes por paso, capturas y pruebas guardadas en tu repositorio",
      takeTheSameTestsInto: "Lleva las mismas pruebas a CI",
      exploreTheRunnerAndIts: "Descubre el runner y su disponibilidad actual",
      beyondTheDevelopmentLoop: "MÁS ALLÁ DEL CICLO DE DESARROLLO",
      stillYourEverydayBrowser: "Sigue siendo tu navegador de todos los días.",
      chatWithPagesKeepYour: "Chatea con las páginas, ten tus marcadores a mano y trae las apps locales a tu espacio de trabajo.",
      browseChatAndInspect: "Navega, chatea e inspecciona",
      pageContextAndDevtoolsFor: "Contexto de la página y DevTools para ti y tu agente",
      makeTheWorkspaceYours: "Haz tuyo el espacio de trabajo",
      bookmarksAndLocalAppPlugins: "Marcadores y plugins de apps locales",
      meetUadpAstralSStructured: "<strong>Conoce UADP, el protocolo de datos estructurados de Astral.</strong><br />Descubre cómo trabajan los agentes con los servicios conectados.",
      aFewMoreThings: "ALGUNAS COSAS MÁS",
      beforeYouGetStarted: "Antes de empezar.",
      exploreTheUadpPlayground: "Explora el UADP Playground ↗",
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: "¿Qué es un navegador agéntico?",
        a: "Un navegador agéntico sustituye la interfaz tradicional de apuntar y hacer clic por un agente de IA que actúa en tu nombre. En lugar de que tú navegues por sitios web, el agente obtiene datos, rellena formularios y orquesta servicios, todo a través de una interfaz conversacional. Astral es el primer navegador construido en torno a este modelo.",
      },
      {
        q: "¿En qué se diferencia un navegador agéntico de un chatbot de IA normal?",
        a: "Un chatbot de IA responde preguntas con sus datos de entrenamiento. Un navegador agéntico se conecta de verdad a servicios en vivo (tu correo, tu banco, tu calendario, tu historial de compras) con tokens firmados por passkey y el protocolo UADP. Realiza acciones reales, no solo da información.",
      },
      {
        q: "¿Es seguro un navegador agéntico?",
        a: "El modelo de seguridad de Astral prioriza el dispositivo: las claves privadas nunca salen de tu hardware. La autenticación usa passkeys WebAuthn respaldadas por el Secure Enclave o el TPM de tu dispositivo. El agente solo actúa sobre lo que autorizas de forma explícita, y todas las llamadas de red van firmadas.",
      },
      {
        q: "¿Astral sustituye a mi navegador actual?",
        a: "Astral es un complemento y, con el tiempo, un reemplazo para las tareas rutinarias de navegación. Para leer datos estructurados de los servicios que has conectado (correo, banca, redes sociales), Astral es más rápido y más capaz que cualquier navegador tradicional.",
      },
      {
        q: "¿Qué es UADP y por qué lo necesita un navegador agéntico?",
        a: "UADP (Universal Agentic Data Protocol) es el protocolo JSON estructurado que permite a los servicios exponer datos en un formato que los agentes leen directamente. Sin un protocolo como UADP, los agentes tienen que hacer scraping de HTML: frágil, lento y fácil de romper. UADP da a los agentes una interfaz fiable y con tipos.",
      },
      {
        q: "¿Cuándo estará disponible Astral?",
        a: "Astral está ahora en pre-alfa. El trabajo de arquitectura y del protocolo central está en curso. Hay compilaciones de escritorio para macOS, Windows y Linux en la sección de descargas.",
      },
    ],
    t: {
      whatIsAnAgenticBrowser: "¿Qué es un navegador agéntico? — Astral",
      anAgenticBrowserReplacesTabs: "Un navegador agéntico sustituye pestañas y formularios por un agente de IA que accede a tus datos mediante protocolos estructurados. Descubre cómo Astral y UADP hacen realidad la navegación dirigida por agentes.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guía principal &middot; Navegación agéntica",
      whatIsAn: "¿Qué es un",
      agenticBrowser: "navegador agéntico?",
      aNewCategoryOfSoftware: "Una nueva categoría de software en la que un agente de IA navega por ti: no automatizando clics, sino hablando directamente con los servicios mediante un protocolo estructurado. Esto es la navegación dirigida por agentes.",
      theTraditionalBrowserIsDead: "El navegador tradicional es un lastre para la IA",
      theWebBrowserWasDesigned: "El navegador web se diseñó en 1991 para que las personas leyeran documentos con hipervínculos. Renderiza HTML, ejecuta JavaScript y pinta píxeles. Fue el diseño correcto para 1994. Es el equivocado para 2026.",
      whenAnAiAgentTries: "Cuando un agente de IA intenta usar un navegador tradicional, hace una de dos cosas: o hace scraping del HTML renderizado (frágil, se rompe constantemente, genera ruido) o usa un framework de automatización como Playwright (lento, con mucho consumo de recursos, quebradizo). Ninguna de las dos opciones es sostenible a escala.",
      theFundamentalMismatchIsThis: "El desajuste de fondo es este: los agentes no necesitan píxeles. Necesitan datos estructurados. Un navegador tradicional les da un muro de HTML cuando lo único que necesitan es un objeto JSON.",
      howAnAgenticBrowserIs: "En qué se diferencia un navegador agéntico",
      anAiAgentBrowserDoesn: "Un navegador para agentes de IA no renderiza HTML en absoluto. Se comunica con los servicios mediante un protocolo que devuelve datos estructurados (con tipos, versionados y listos para que los agentes actúen). El resultado es una interfaz donde tú hablas y el agente se encarga de todo lo demás.",
      traditionalBrowser: "<span class=\"@c2\"></span> Navegador tradicional",
      youNavigateToEachService: "Tú navegas a cada servicio a mano",
      youFillOutFormsClick: "Tú rellenas formularios y pulsas botones",
      dataIsLockedInsideRendered: "Los datos están encerrados dentro del HTML renderizado",
      aiMustScrapeOrAutomate: "La IA tiene que hacer scraping o automatizar clics",
      dozensOfTabsZeroMemory: "Decenas de pestañas, cero memoria",
      agenticBrowserAstral: "<span class=\"@c1\"></span> Navegador agéntico (Astral)",
      youTellTheAgentWhat: "Tú le dices al agente lo que quieres",
      agentFetchesFiltersAndActs: "El agente obtiene, filtra y actúa entre servicios",
      dataArrivesAsTypedJson: "Los datos llegan como JSON con tipos mediante UADP",
      aiReadsStructuredObjectsNot: "La IA lee objetos estructurados, no ruido de HTML",
      oneInterfaceForEveryService: "Una sola interfaz para todos los servicios que usas",
      howAstralWorks: "Cómo funciona Astral",
      astralSArchitectureHasFour: "La arquitectura de Astral tiene cuatro capas que trabajan juntas para hacer posible la navegación dirigida por agentes:",
      whyUadpMatters: "Por qué importa UADP",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> es el contrato entre servicios y agentes. Sin un protocolo compartido, cada navegador agéntico tendría que implementar su propio adaptador de scraping para cada sitio web: una pesadilla de mantenimiento que hace que la navegación dirigida por agentes sea frágil por definición.",
      uadpDefines52CanonicalSchema: "UADP define 52 tipos de esquema canónicos en 10 categorías de servicio: publicaciones sociales, transacciones financieras, artículos, eventos de calendario, mensajes, productos y más. Cuando un servicio habla UADP, un agente puede consultarlo con fiabilidad, comparar datos entre servicios y realizar acciones, sin leer una sola línea de HTML.",
      servicesThatDonTYet: "Los servicios que aún no admiten UADP se gestionan con adaptadores de scraping que normalizan el HTML en tipos de esquema UADP. El agente siempre ve datos estructurados. El protocolo es abierto: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explóralo en GitHub</a>.",
      agenticBrowserVsAiChatbot: "Navegador agéntico frente a chatbot de IA",
      thisDistinctionMattersAnAi: "Esta distinción importa. Un chatbot de IA como ChatGPT o Claude.ai genera respuestas a partir de sus datos de entrenamiento. No se conecta a tu cuenta bancaria real, a tu bandeja de entrada de verdad ni a tu calendario. No puede realizar acciones en el mundo.",
      anAiFirstBrowserLike: "Un navegador pensado primero para la IA, como Astral, es distinto. Se autentica en servicios reales con tus passkeys, obtiene datos en vivo y ejecuta acciones (enviar ese correo, pagar esa factura, hacer ese pedido) en tu nombre. El LLM es la capa de razonamiento, pero el navegador es la capa de ejecución. Hacen falta las dos.",
      theSimplestTestCanIt: "La prueba más sencilla: ¿puede consultar ahora mismo el saldo real de tu banco? Un navegador agéntico puede. Un chatbot no.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      keepExploring: "Sigue explorando",
      seeAgentDrivenBrowsingIn: "Mira la navegación dirigida por agentes en acción",
      downloadAstralAndAskIts: "Descarga Astral y pídele a su agente que obtenga datos, compare servicios o te explique cómo funciona UADP.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          title: "Hablas o escribes",
          body: "\"Muéstrame mis tres últimas transacciones bancarias de más de 200 $\" o \"Responde a todos los correos sin leer de mi equipo.\" Lenguaje natural, no URLs.",
        },
        {
          title: "El agente planifica",
          body: "El runtime de agentes de Astral (Claude claude-sonnet-4-6 mediante la API de Anthropic) clasifica tu intención, decide qué servicios consultar y planifica la secuencia de llamadas UADP.",
        },
        {
          title: "UADP obtiene datos estructurados",
          body: "El cliente UADP envía solicitudes firmadas con tu token de passkey. Los servicios devuelven JSON con tipos, no HTML. El agente lee directamente tipos de esquema como uadp:transaction o uadp:email.",
        },
        {
          title: "La interfaz se dibuja desde la configuración",
          body: "ComponentConfig (JSON serializable que puedes personalizar por voz) le indica al motor de renderizado Solid.js cómo mostrar los resultados. Sin diseños fijos, sin CSS por sitio.",
        },
      ],
      list2: [
        {
          label: "¿Qué es UADP?",
        },
        {
          label: "Astral frente a Chrome",
        },
        {
          label: "Astral frente a Arc",
        },
        {
          label: "Caso de uso: correo",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Navegar es una tarea pesada, no un objetivo.",
        body: "Nadie quiere navegar. La gente quiere saber su saldo, enviar un mensaje, seguir un paquete, leer las noticias. El navegador es el estorbo entre la intención y el resultado. Astral elimina ese estorbo.",
      },
      {
        title: "Los agentes no deberían hacer scraping de lo que se puede consultar.",
        body: "Hacer scraping de HTML para extraer datos equivale a leer un periódico en voz alta a quien solo quería un dato. Si un servicio puede exponer datos estructurados, debe hacerlo. UADP es ese contrato.",
      },
      {
        title: "Centraliza la intención, no los datos.",
        body: "Tus datos se quedan donde están: en los servidores de tu banco, de tu proveedor de correo, de tu calendario. Lo que Astral centraliza es la interfaz: una conversación, un agente, todos los servicios. Centralización en la capa de la experiencia, no en la del almacenamiento.",
      },
      {
        title: "Tus passkeys. Tu dispositivo. Tus claves.",
        body: "Las claves privadas pertenecen al hardware: tu Secure Enclave, tu TPM, tu StrongBox. Nunca viajan por una red, nunca tocan un servidor, nunca viven en una base de datos que alguien pueda vulnerar. Autenticarse es una operación local. Todo lo demás es solo verificación.",
      },
      {
        title: "La interfaz debería dibujarse a sí misma a partir de un protocolo, no programarse a mano para cada sitio.",
        body: "ComponentConfig es JSON serializable. El motor de renderizado lo lee y produce tu interfaz. La personalizas por voz. Se sincroniza entre dispositivos. No hace falta un diseñador para cada servicio nuevo: el protocolo especifica la forma, la configuración especifica la presentación.",
      },
      {
        title: "Los agentes necesitan pistas, no suposiciones.",
        body: "ai_hints es un campo de primera clase de UADP: orientación legible por máquina, escrita por los desarrolladores del servicio para los agentes que consumen sus datos. ¿Qué está desactualizado? ¿Qué acciones son habituales? ¿Qué debería priorizar el agente? Son asuntos del protocolo, no un añadido de última hora.",
      },
      {
        title: "Los protocolos abiertos ganan a los jardines cerrados.",
        body: "La web triunfó porque HTTP y HTML eran abiertos. El correo escaló porque SMTP era abierto. UADP es abierto. Cualquier servicio puede implementarlo, cualquier agente puede consumirlo, cualquier desarrollador puede extenderlo. Un protocolo cerrado para el acceso agéntico a los datos repetiría todos los errores que ya cometió la era de las plataformas.",
      },
      {
        title: "El navegador del mañana no muestra páginas: responde preguntas.",
        body: "Una URL es un lugar. Una pregunta es una intención. Astral enruta intenciones, no lugares. Cuando preguntas \"¿cuánto gasté el mes pasado?\", la respuesta correcta no es una URL: es una cifra, con su fuente, verificada y ejecutada si tú lo dices.",
      },
      {
        title: "Una sola bandeja de entrada para todos tus servicios.",
        body: "Correo, mensajes, notificaciones, transacciones, menciones sociales: todos compiten por tu atención en apps distintas, con inicios de sesión distintos y sistemas de notificación distintos. Astral los agrega mediante UADP en un único flujo que tu agente puede clasificar, priorizar y responder en tu nombre.",
      },
    ],
    articleJsonLd: {
      headline: "El Manifiesto de la Web Agéntica",
      description: "Nueve tesis sobre por qué el navegador tradicional es la interfaz equivocada para un mundo que prioriza la IA, y cómo debería ser en cambio la web agéntica.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "El Manifiesto de la Web Agéntica — Astral",
      nineThesesOnWhyThe: "Nueve tesis sobre por qué el navegador tradicional es la interfaz equivocada para un mundo que prioriza la IA, y cómo debería ser en cambio la web agéntica.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Publicado el 2026-04-17 &middot; PerseuSoft",
      the: "El",
      agenticWebManifesto: "<span class=\"@c6\"> Manifiesto de la Web </span> <br />Agéntica",
      theWebWasDesignedFor: "La web se diseñó para que las personas leyeran HTML. Los agentes merecen algo mejor.",
      theseArenTPredictionsThey: "Esto no son predicciones. Son las restricciones de diseño en torno a las que construimos Astral hoy. La web agéntica no es una función de algún navegador del futuro lejano: es otro tipo de software, construido sobre otras premisas, con otro protocolo en su base.",
      ifYouThinkTheseConstraints: "Si crees que estas restricciones son acertadas, lee la <a href=\"/uadp\" class=\"@c4\">especificación del protocolo UADP</a>, <a href=\"/#download\" class=\"@c7\">descarga Astral</a> y construye sobre él. El protocolo es abierto. El navegador está en camino.",
      perseusoftApril2026: "&mdash; PerseuSoft, abril de 2026",
      readyToBrowseDifferently: "¿Listo para navegar de otra manera?",
      astralIsWhereTheManifesto: "Astral es donde el manifiesto se hace realidad. Habla con un agente. Conecta servicios. Mira UADP en acción.",
      downloadAstral: "Descargar Astral",
      readTheUadpSpec: "Leer la especificación de UADP",
    },
  },
  uadp: {
    faqItems: [
      {
        q: "¿Qué es UADP?",
        a: "UADP (Universal Agentic Data Protocol) es un protocolo abierto que permite a los servicios exponer sus datos como JSON estructurado en lugar de HTML. Los agentes de IA consultan directamente los endpoints UADP y reciben objetos con tipos sobre los que pueden razonar y actuar, sin necesidad de analizar HTML.",
      },
      {
        q: "¿Cómo funciona la autodetección de UADP?",
        a: "Un servicio publica un manifiesto en /.well-known/uadp.json que describe sus endpoints, los tipos de esquema que admite y sus requisitos de autenticación. El cliente UADP de Astral obtiene ese manifiesto en el primer contacto y lo guarda en caché. A partir de ahí el agente sabe exactamente qué datos puede ofrecer el servicio.",
      },
      {
        q: "¿Qué pasa si un servicio no admite UADP?",
        a: "Astral incluye adaptadores de scraping: normalizadores configurados en YAML que analizan el HTML de un servicio y lo asignan a los tipos de esquema UADP adecuados. El agente siempre recibe datos estructurados, incluso de servicios que no son nativos de UADP. El soporte nativo siempre es preferible; los adaptadores son el plan B.",
      },
      {
        q: "¿Puede cualquiera implementar UADP?",
        a: "Sí. La especificación del protocolo y la implementación de referencia están disponibles en GitHub, en github.com/joseespana/uadp-protocol. Cualquier servicio puede implementar endpoints UADP sin pagar licencias.",
      },
      {
        q: "¿Cómo funciona la autenticación con UADP?",
        a: "UADP usa tokens firmados con passkey. Cuando te autenticas, tu dispositivo firma un desafío con una clave privada que nunca sale del hardware (Secure Enclave, TPM o StrongBox). El token resultante se adjunta a las solicitudes UADP. Los servicios validan el token sin ver nunca tus credenciales.",
      },
    ],
    serviceCategories: [
      {
        name: "Social",
      },
      {
        name: "Finanzas",
      },
      {
        name: "Comercio",
      },
      {
        name: "Calendario",
      },
      {
        name: "Mensajería",
      },
      {
        name: "Contenido",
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
        name: "Correo",
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: "UADP — Universal Agentic Data Protocol",
      uadpIsTheOpenProtocol: "UADP es el protocolo abierto que permite a los agentes de IA acceder a los datos de un servicio como JSON estructurado en lugar de HTML. Descubre cómo funcionan la autodetección, los tipos de esquema y los tokens de passkey.",
      openProtocolAgentReadableWeb: "<span class=\"@c8\"></span> Protocolo abierto &middot; Web legible por agentes",
      uadp: "UADP",
      universalAgenticDataProtocol: "Universal Agentic Data Protocol",
      aProtocolThatGivesAi: "Un protocolo que da a los agentes de IA acceso directo y estructurado a los datos de un servicio: sin scraping de HTML, sin automatización del navegador, sin adivinar. Solo JSON con tipos sobre el que los agentes pueden razonar.",
      viewOnGithub: "Ver en GitHub",
      whatIsAnAgenticBrowser: "¿Qué es un navegador agéntico? &rarr;",
      theProblemWithHtmlFor: "El problema del HTML para los agentes",
      everyWebsiteOnTheInternet: "Todos los sitios web de internet se construyeron para ojos humanos. Los datos que de verdad te importan (tu saldo, tu bandeja de entrada, el estado de tu pedido) están enterrados en plantillas HTML, componentes de React y JavaScript que solo se ejecuta en el runtime de un navegador. Los agentes no pueden aprovechar nada de eso con eficiencia.",
      theCurrentStateOfThe: "El estado del arte actual es la automatización del navegador: los agentes levantan una instancia de Chromium, navegan a una URL, esperan a que JavaScript renderice, analizan el DOM y confían en que el diseño no haya cambiado desde la última vez que alguien actualizó el adaptador. Es lento, es frágil y falla en silencio.",
      uadpSolvesThisAtThe: "UADP resuelve esto a nivel de protocolo. En lugar de que los agentes lean páginas, los servicios exponen datos. En lugar de hacer scraping, los agentes consultan. En lugar de un análisis que depende del diseño, los agentes reciben objetos de esquema con tipos.",
      uadpIn60Seconds: "UADP en 60 segundos",
      whatTheProtocolDefines: "Qué define el protocolo",
      autodiscoveryWellKnownUadpJson: "Autodetección — <code class=\"@c9\">/.well-known/uadp.json</code>",
      anyServiceThatSupportsUadp: "Todo servicio que admite UADP publica un manifiesto en una ruta conocida. Astral lo obtiene en el primer contacto. No hace falta configuración manual.",
      schemaRegistry10Categories52: "Registro de esquemas — 10 categorías, 52 tipos",
      everyUadpObjectCarriesGuaranteed: "Todo objeto UADP lleva campos base garantizados: <code class=\"@c10\">uadp_type</code>, <code class=\"@c10\">id</code>, <code class=\"@c10\">ts</code>, <code class=\"@c10\">label</code>, <code class=\"@c10\">ext</code>. Los campos propios de cada servicio viven en los espacios de nombres <code class=\"@c10\">ext.*</code>.",
      aiHintsContextForAgents: "ai_hints — contexto para agentes, no para usuarios",
      uadpManifestsAndResponsesInclude: "Los manifiestos y las respuestas de UADP incluyen un campo <code class=\"@c10\">ai_hints</code>: orientación libre escrita para el agente, que no se muestra al usuario. Las pistas describen cómo paginar, qué acciones son habituales, qué datos están desactualizados y qué debería priorizar el agente.",
      gracefulDegradationScrapingAdapters: "Degradación elegante — adaptadores de scraping",
      servicesThatDonTNatively: "Los servicios que no hablan UADP de forma nativa se gestionan con adaptadores de scraping: normalizadores configurados en YAML que extraen datos del HTML y los asignan a los tipos de esquema adecuados. El agente siempre recibe un objeto UADP con tipos. El soporte nativo de UADP siempre es preferible; los adaptadores son el puente práctico mientras crece la adopción.",
      whyAgentsNeedAProtocol: "Por qué los agentes necesitan un protocolo",
      theHistoryOfTheWeb: "La historia de la web es una historia de protocolos: HTTP para el transporte, HTML para los documentos, CSS para el estilo. Cada protocolo resolvió un problema de coordinación: dio a editores y navegadores un contrato común para que cada parte pudiera evolucionar por su cuenta.",
      theAgenticWebNeedsThe: "La web agéntica necesita lo mismo. Sin UADP, cada equipo de agentes de IA construye su propia capa de scraping para cada servicio, y esas capas se rompen cada vez que un servicio cambia su diseño. Con UADP, los servicios exponen una API estable, los agentes consumen un esquema con tipos y ambas partes pueden evolucionar por separado.",
      thisIsTheSameBet: "Es la misma apuesta que hizo la web en 1994: estandarizar el protocolo y dejar que el ecosistema crezca encima. UADP es esa apuesta para los agentes. Explora la especificación y la implementación en <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      relatedPages: "Páginas relacionadas",
      talkToAnAgentThat: "Habla con un agente que habla UADP",
      astralSAgentWorksOn: "El agente de Astral trabaja con datos compatibles con UADP. Pregúntale lo que quieras sobre tus servicios conectados.",
      downloadAstral: "Descargar Astral",
      readTheSpec: "Leer la especificación",
    },
    data: {
      list1: [
        {
          title: "Autodetección",
          body: "Un servicio publica /.well-known/uadp.json. Astral lo encuentra, analiza el manifiesto y sabe qué datos hay disponibles, antes de que el agente pregunte nada.",
        },
        {
          title: "Esquema con tipos",
          body: "52 tipos canónicos en 10 categorías. Todo uadp:transaction tiene los mismos campos garantizados. Los agentes no se adaptan a cada servicio: leen el esquema.",
        },
        {
          title: "Tokens firmados",
          body: "Las solicitudes se firman con tu passkey. El servicio valida la firma. Ninguna contraseña viaja por la red. Tu clave privada nunca sale de tu dispositivo.",
        },
      ],
      list2: [
        {
          label: "¿Qué es un navegador agéntico?",
        },
        {
          label: "Caso de uso: correo",
        },
        {
          label: "Caso de uso: banca",
        },
        {
          label: "Caso de uso: compras",
        },
        {
          label: "El Manifiesto de la Web Agéntica",
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: "Página no encontrada | Astral",
      thisPageDoesNotExist: "Esta página no existe.",
      nothingHere: "Aquí no hay nada.",
      thePageYouAskedFor: "La página que buscas no existe o se ha movido.",
      backToTheHomePage: "Volver a la página de inicio",
    },
  },
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "¿Es compatible mi banco?",
          acceptedAnswer: {
            text: "Astral es compatible con cualquier banco que exponga un manifiesto UADP. Para los bancos que aún no admiten UADP de forma nativa, Astral usa adaptadores de scraping que normalizan los datos de las cuentas en el mismo esquema JSON estructurado. La biblioteca de adaptadores cubre los principales bancos minoristas de EE. UU., la UE y el Reino Unido.",
          },
        },
        {
          name: "¿Astral guarda mis credenciales bancarias?",
          acceptedAnswer: {
            text: "No. Astral usa passkeys WebAuthn por servicio: tus credenciales bancarias nunca se escriben en Astral ni se guardan en ningún servidor. Los tokens de autenticación se limitan a cada acción y caducan tras usarse. Tu clave privada nunca sale del Secure Enclave o del TPM de tu dispositivo.",
          },
        },
        {
          name: "¿Puede el agente mover dinero sin mi aprobación?",
          acceptedAnswer: {
            text: "Nunca. Toda transacción saliente requiere tu confirmación explícita con passkey. El agente propone la transferencia, te muestra el importe exacto, el destino y el motivo, y tú la apruebas con un gesto biométrico o una llave de hardware. No hay forma de saltarse este paso.",
          },
        },
        {
          name: "¿Qué normativa se aplica a la banca agéntica?",
          acceptedAnswer: {
            text: "Astral funciona como un cliente de lectura y acción sobre tus cuentas bancarias existentes, de forma similar a los clientes de Open Banking PSD2 en la UE. Astral no custodia fondos, no emite tarjetas ni presta servicios financieros. El cumplimiento normativo es responsabilidad del banco de origen. Astral añade por encima una capa de agente que protege la privacidad.",
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: "Banca agéntica: tus finanzas a una conversación de distancia | Astral",
      seeBalancesMoveMoneyCategorize: "Consulta saldos, mueve dinero, clasifica transacciones y paga facturas, todo con tu agente de Astral. Protegido con passkey. Las claves nunca salen de tu dispositivo. Unificado en todos tus bancos.",
      useCaseBanking: "<span class=\"@c8\"></span> Caso de uso &middot; Banca",
      agenticBankingYourFinancesOne2: "Banca agéntica &mdash; <span class=\"@c6\"> Tus finanzas, </span> a una conversación de distancia",
      seeBalancesMoveMoneyCategorize2: "Consulta saldos, mueve dinero, clasifica transacciones, paga facturas. Todo con tu agente. Protegido con passkey. Las claves nunca salen de tu dispositivo.",
      downloadAstral: "Descargar Astral",
      whyAstral: "Por qué Astral",
      whyBankingNeedsAnAgentic: "Por qué la banca necesita una capa agéntica",
      theAverageHouseholdHasAccounts: "Un hogar medio tiene cuentas en 3–5 entidades financieras: una cuenta corriente en un banco, ahorros en otro, una tarjeta de crédito de un tercero, una cuenta de inversión y un plan de pensiones. Saber cuánto patrimonio tienes significa abrir seis apps distintas, iniciar sesión seis veces y hacer cálculo mental entre seis interfaces diferentes.",
      thatSBeforeYouTry: "Y eso es antes de intentar actuar sobre nada. Mover dinero entre cuentas exige lidiar con números de ruta, códigos de confirmación y asistentes de 3 pasos. Detectar un cargo sospechoso supone recorrer cientos de transacciones en cada entidad. Un agente que habla con todos tus bancos mediante UADP elimina toda esa fricción.",
      whatYourAgentCanDo: "Qué puede hacer tu agente",
      securityModel: "Modelo de seguridad",
      exampleConversations: "Conversaciones de ejemplo",
      whatDidISpendOn: "\"¿Cuánto he gastado en comida este mes?\"",
      youVeSpent487On: "Llevas gastados 487 $ en comida en abril: 210 $ en restaurantes, 195 $ en supermercados y 82 $ en apps de reparto. Es un 18 % más que tu media de abril, que es de 413 $. ¿Quieres el desglose por comercio?",
      move500ToMySavings: "\"Pasa 500 $ a mi cuenta de ahorros.\"",
      transfer500FromChaseChecking: "Transferir 500 $ de Chase Checking (...4821) a Marcus Savings (...7703). Saldo de tu cuenta corriente tras la transferencia: 2143 $. Confirma con tu passkey para continuar.",
      showMeAnythingSuspiciousFrom: "\"Enséñame cualquier cosa sospechosa de la semana pasada.\"",
      t2ItemsFlagged134: "2 movimientos marcados: (1) un cargo de 34,99 $ de \"CLDSTRG-PRO\" el 14 abr; no tienes ninguna suscripción que coincida en tus registros. (2) Un cargo duplicado de 12,00 $ de Spotify el 15 abr; ya te lo habían cobrado el 1 abr. ¿Quieres que dispute los dos?",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      exploreAstral: "Explora Astral",
    },
    data: {
      list1: [
        {
          title: "Vista unificada de saldos",
          body: "Pregunta \"¿cuánto patrimonio tengo ahora mismo?\" y recibe una única respuesta que suma cuentas corrientes, ahorros, tarjetas de crédito e inversiones.",
        },
        {
          title: "Detecta cargos recurrentes",
          body: "El agente identifica suscripciones que habías olvidado, cargos duplicados y subidas de precio en facturas recurrentes.",
        },
        {
          title: "Define reglas de ahorro",
          body: "\"Pasa automáticamente el 10 % de cada nómina a ahorros.\" Las reglas se guardan como acciones UADP: auditables y revocables.",
        },
        {
          title: "Compara tasas",
          body: "\"¿Es competitiva la tasa de mi cuenta de ahorros?\" El agente consulta las tasas vigentes en distintas entidades y te dice si compensa cambiar.",
        },
        {
          title: "Paga facturas cuando se lo pides",
          body: "\"Paga mi factura de la luz\": el agente localiza al beneficiario correcto, propone el importe de la última factura y espera tu confirmación con passkey.",
        },
        {
          title: "Passkey en cada transacción",
          body: "Todo pago saliente exige un gesto biométrico o de llave de hardware explícito. No hay forma de mover dinero sin tu aprobación activa.",
        },
      ],
      list2: [
        {
          title: "Passkey WebAuthn en cada transacción",
          body: "Cada acción que mueve dinero activa una ceremonia WebAuthn. Tu dato biométrico (Face ID, huella) o tu llave de hardware genera una firma criptográfica que autoriza el importe y el destinatario concretos de la transacción.",
        },
        {
          title: "Confirmación criptográfica",
          body: "El runtime del agente firma las propuestas de transacción antes de mostrarlas. Siempre apruebas un contenido a prueba de manipulaciones: lo que ves es exactamente lo que se ejecuta.",
        },
        {
          title: "Tokens limitados a cada acción",
          body: "Los tokens de autenticación UADP se limitan a una sola acción y caducan en cuanto se usan. Un token comprometido no puede reutilizarse ni servir para autorizar otra transacción.",
        },
        {
          title: "Sin frases semilla en los prompts",
          body: "Las claves privadas viven exclusivamente en el Secure Enclave, el TPM o el StrongBox de tu dispositivo. Nunca se extraen, nunca se pegan en un chat y nunca se transmiten por ninguna red.",
        },
      ],
      list3: [
        {
          q: "¿Es compatible mi banco?",
          a: "Astral es compatible con cualquier banco que exponga un manifiesto UADP. Para los bancos que aún no admiten UADP de forma nativa, Astral usa adaptadores de scraping que normalizan los datos de las cuentas en el mismo esquema JSON estructurado. La biblioteca de adaptadores cubre los principales bancos minoristas de EE. UU., la UE y el Reino Unido.",
        },
        {
          q: "¿Astral guarda mis credenciales bancarias?",
          a: "No. Astral usa passkeys WebAuthn por servicio: tus credenciales bancarias nunca se escriben en Astral ni se guardan en ningún servidor. Los tokens de autenticación se limitan a cada acción y caducan tras usarse. Tu clave privada nunca sale del Secure Enclave o del TPM de tu dispositivo.",
        },
        {
          q: "¿Puede el agente mover dinero sin mi aprobación?",
          a: "Nunca. Toda transacción saliente requiere tu confirmación explícita con passkey. El agente propone la transferencia, te muestra el importe exacto, el destino y el motivo, y tú la apruebas con un gesto biométrico o una llave de hardware. No hay forma de saltarse este paso.",
        },
        {
          q: "¿Qué normativa se aplica a la banca agéntica?",
          a: "Astral funciona como un cliente de lectura y acción sobre tus cuentas bancarias existentes, de forma similar a los clientes de Open Banking PSD2 en la UE. Astral no custodia fondos, no emite tarjetas ni presta servicios financieros. El cumplimiento normativo es responsabilidad del banco de origen. Astral añade por encima una capa de agente que protege la privacidad.",
        },
      ],
      list4: [
        {
          label: "Por qué Astral",
        },
        {
          label: "Protocolo UADP",
        },
        {
          label: "Caso de uso: correo",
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
          name: "¿Funciona con Gmail?",
          acceptedAnswer: {
            text: "Sí. Hoy Astral se conecta a Gmail, Outlook y Fastmail. Cualquier proveedor que exponga un manifiesto UADP es compatible de forma nativa. A los proveedores sin UADP se accede con los adaptadores de scraping de Astral, que normalizan tu bandeja de entrada en datos estructurados sobre los que el agente puede actuar.",
          },
        },
        {
          name: "¿Lee mi correo el proveedor de IA?",
          acceptedAnswer: {
            text: "Al LLM solo se envía el contenido sobre el que preguntas de forma explícita. Tu clave privada nunca sale de tu dispositivo, y Astral nunca envía tu bandeja de entrada completa a ningún servidor. Los prompts se limitan al contexto mínimo necesario para responder a tu petición.",
          },
        },
        {
          name: "¿Puede enviar correos en mi nombre?",
          acceptedAnswer: {
            text: "Sí, con tu confirmación. El agente redacta la respuesta y te la muestra antes de enviarla. La apruebas con un gesto de passkey: ningún correo sale de tu cuenta sin un paso de confirmación explícito.",
          },
        },
        {
          name: "¿Y si un proveedor no admite UADP?",
          acceptedAnswer: {
            text: "Astral recurre a su capa de adaptadores de scraping. Las definiciones de adaptadores en YAML normalizan los clientes de correo basados en HTML en el mismo esquema JSON estructurado que el agente usa con los proveedores nativos de UADP. Para el agente, la experiencia es idéntica.",
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: "Agente de IA para el correo: deja de gestionar tu bandeja de entrada | Astral",
      astralSAiAgentReads: "El agente de IA de Astral lee, clasifica, redacta y responde tu correo en Gmail, Outlook y Fastmail, todo en una sola conversación. Protegido con passkey. Local primero.",
      useCaseEmail: "<span class=\"@c1\"></span> Caso de uso &middot; Correo",
      aiAgentForEmailStop2: "Agente de IA para el correo &mdash; <span class=\"@c6\"> Deja de gestionar tu bandeja de entrada, </span> que lo haga tu agente",
      astralSAgentReadsTriages: "El agente de Astral lee, clasifica, redacta y responde tu correo en Gmail, Outlook y Fastmail &mdash; todo en una sola conversación.",
      downloadAstral: "Descargar Astral",
      whyAstral: "Por qué Astral",
      theInboxIsABroken: "La bandeja de entrada es una interfaz rota",
      emailWasDesignedForHumans: "El correo se diseñó para que las personas clasifiquen, lean y respondan a mano, un mensaje cada vez. Hoy un profesional medio recibe más de 120 correos al día. La bandeja de entrada se convirtió en un segundo trabajo &mdash; clasificar, darse de baja, posponer, etiquetar, archivar, repetir.",
      noAmountOfFiltersOr: "Ningún filtro ni carpeta inteligente arregla una interfaz que depende por completo de una persona. El problema no es el cliente de correo. El problema es que una persona hace un trabajo que debería encargarse un agente bien informado. Astral sustituye la bandeja de entrada por una conversación.",
      whatYourAgentCanDo: "Qué puede hacer tu agente",
      howItWorks: "Cómo funciona",
      exampleConversations: "Conversaciones de ejemplo",
      catchMeUpOnWhat: "\"Ponme al día de lo que me perdí mientras estaba fuera.\"",
      youGot47Emails3: "Tienes 47 correos. 3 requieren tu atención: una revisión de contrato de Legal (vence el viernes), una pregunta de Marco sobre el presupuesto del T3 y un conflicto de calendario que ha señalado tu asistente. El resto son boletines, recibos y alertas automáticas. ¿Quieres que los archive?",
      declineThe3pmMeetingWith: "\"Rechaza con educación la reunión de las 3 con Jensen.\"",
      draftReadyHiJensenThanks: "Borrador listo: \"Hola, Jensen, gracias por la invitación. No puedo el jueves a las 3 de la tarde. Encantado de buscar otro momento la semana que viene si te va bien.\" ¿Lo envío?",
      unsubscribeFromAnythingIHaven: "\"Date de baja de todo lo que no haya abierto en 3 meses.\"",
      found14SendersMatchingThat: "He encontrado 14 remitentes que cumplen ese criterio: Morning Brew, el resumen de ProductHunt, 3 boletines de pruebas de SaaS y 9 más. Enviaré solicitudes de baja a los 14. ¿Confirmas?",
      privacyByDesign: "Privacidad desde el diseño",
      keysStayOnYourDevice: "Las claves se quedan en tu dispositivo",
      webauthnPasskeysAreStoredIn: "Las passkeys WebAuthn se guardan en el Secure Enclave o el TPM de tu dispositivo. El servidor de Astral nunca tiene tus credenciales de autenticación &mdash; ni siquiera de forma temporal.",
      minimalContextToLlm: "Contexto mínimo para el LLM",
      onlyTheEmailContentRequired: "Al modelo de lenguaje solo se envía el contenido del correo necesario para responder a tu petición concreta. Tu bandeja de entrada completa nunca sale de tu dispositivo en bloque.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      exploreAstral: "Explora Astral",
    },
    data: {
      list1: [
        {
          title: "Resume el correo de la noche",
          body: "Despierta con un resumen de dos frases: qué importa, qué puede esperar y qué puedes ignorar por completo.",
        },
        {
          title: "Redacta respuestas con tu voz",
          body: "Entrenado con tus respuestas anteriores, el agente escribe mensajes que suenan a ti. Tú revisas, retocas y confirmas.",
        },
        {
          title: "Muestra solo lo que importa",
          body: "Los recibos, los boletines y las alertas automáticas se filtran. A ti solo llegan los hilos entre personas.",
        },
        {
          title: "Agenda a partir de los hilos",
          body: "\"Organiza una llamada de 30 min con Sarah\" lee el hilo, encuentra un hueco común y redacta la invitación, sin copiar y pegar.",
        },
        {
          title: "Date de baja a gran escala",
          body: "\"Quítame de todo lo que no haya abierto en 3 meses\": el agente lo identifica, da de baja y te confirma la lista antes de actuar.",
        },
        {
          title: "Sigue las tareas pendientes",
          body: "Los compromisos enterrados en hilos de correo se extraen y se muestran como tareas. Nada se queda por el camino.",
        },
      ],
      list2: [
        {
          title: "Conecta con passkey",
          body: "Tu cuenta de correo se vincula con una passkey WebAuthn. Tu clave privada se queda en tu dispositivo: Astral nunca ve tu contraseña.",
        },
        {
          title: "UADP obtiene el correo estructurado",
          body: "En lugar de HTML, Astral recibe tu correo como JSON con tipos y campos ai_hints: metadatos que el agente usa para priorizar y actuar.",
        },
        {
          title: "El agente actúa en tu nombre",
          body: "Das una instrucción en lenguaje natural. El agente planifica los pasos, te muestra lo que va a hacer y lo ejecuta con tu aprobación.",
        },
      ],
      list3: [
        {
          q: "¿Funciona con Gmail?",
          a: "Sí. Hoy Astral se conecta a Gmail, Outlook y Fastmail. Cualquier proveedor que exponga un manifiesto UADP es compatible de forma nativa. A los proveedores sin UADP se accede con los adaptadores de scraping de Astral, que normalizan tu bandeja de entrada en datos estructurados sobre los que el agente puede actuar.",
        },
        {
          q: "¿Lee mi correo el proveedor de IA?",
          a: "Al LLM solo se envía el contenido sobre el que preguntas de forma explícita. Tu clave privada nunca sale de tu dispositivo, y Astral nunca envía tu bandeja de entrada completa a ningún servidor. Los prompts se limitan al contexto mínimo necesario para responder a tu petición.",
        },
        {
          q: "¿Puede enviar correos en mi nombre?",
          a: "Sí, con tu confirmación. El agente redacta la respuesta y te la muestra antes de enviarla. La apruebas con un gesto de passkey: ningún correo sale de tu cuenta sin un paso de confirmación explícito.",
        },
        {
          q: "¿Y si un proveedor no admite UADP?",
          a: "Astral recurre a su capa de adaptadores de scraping. Las definiciones de adaptadores en YAML normalizan los clientes de correo basados en HTML en el mismo esquema JSON estructurado que el agente usa con los proveedores nativos de UADP. Para el agente, la experiencia es idéntica.",
        },
      ],
      list4: [
        {
          label: "Por qué Astral",
        },
        {
          label: "Protocolo UADP",
        },
        {
          label: "Caso de uso: banca",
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
          name: "¿Qué tiendas son compatibles?",
          acceptedAnswer: {
            text: "Astral es compatible con cualquier comercio que exponga un manifiesto UADP. Amazon, eBay y las principales tiendas independientes están cubiertas hoy mediante adaptadores UADP. Para las tiendas sin soporte de UADP, los adaptadores de scraping de Astral normalizan los listados de productos en el mismo JSON estructurado que el agente usa para comparar y para las acciones del carrito.",
          },
        },
        {
          name: "¿Compra el agente sin preguntarme?",
          acceptedAnswer: {
            text: "No. Toda compra requiere tu confirmación explícita con passkey. El agente propone un carrito, te muestra exactamente qué pedirá, de qué tienda y a qué precio, y tú lo apruebas con un gesto biométrico o una llave de hardware. La compra automática no es una función que ofrezca Astral.",
          },
        },
        {
          name: "¿Cómo funciona el seguimiento de precios?",
          acceptedAnswer: {
            text: "Le das al agente un producto y un precio objetivo. Astral consulta el endpoint UADP del producto de forma periódica y te avisa cuando el precio baja de tu umbral. Puedes configurarlo para que solo avise o para que proponga una compra automáticamente cuando se cumpla la condición, siempre con tu passkey para confirmar.",
          },
        },
        {
          name: "¿Y las devoluciones?",
          acceptedAnswer: {
            text: "El agente puede iniciar el proceso de devolución mediante la misma interfaz de acciones UADP que se usa para las compras. Localiza tu pedido, comprueba el plazo de devolución y genera la etiqueta o inicia la solicitud de reembolso, de nuevo con tu confirmación explícita antes de enviar nada.",
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: "Agente de compras con IA: descríbelo y tu agente lo compra | Astral",
      tellYourAstralAgentWhat: "Dile a tu agente de Astral lo que necesitas. Compara entre Amazon, eBay y tiendas independientes, sigue los precios y confirma antes de comprar. Protegido con passkey. Local primero.",
      useCaseShopping: "<span class=\"@c1\"></span> Caso de uso &middot; Compras",
      aiShoppingAgentDescribeIt2: "Agente de compras con IA &mdash; <span class=\"@c6\"> Descríbelo, </span> tu agente lo compra",
      tellYourAgentWhatYou: "Dile a tu agente lo que necesitas. Compara entre Amazon, eBay y tiendas independientes &mdash; y luego confirma antes de comprar.",
      downloadAstral: "Descargar Astral",
      whyAstral: "Por qué Astral",
      theShoppingTabHell: "El infierno de las pestañas de compras",
      buyingSomethingOnlineIsSupposed: "Comprar algo en línea debería ser cómodo. En la práctica significa abrir 12 pestañas: Amazon, eBay, tres sitios de marca, dos comparadores de precios, un agregador de reseñas y un hilo de Reddit de 2022. Cruzas especificaciones, entrecierras los ojos ante valoraciones infladas con reseñas pagadas y al final adivinas cuál es la mejor oferta.",
      priceComparisonSitesAreCrawlers: "Los comparadores de precios son rastreadores que te enseñan datos desactualizados. Las webs de reseñas están manipuladas. Y después de toda esa investigación, aún tienes que añadir al carrito a mano, escribir tu dirección y elegir un envío, en varias tiendas si compras artículos distintos. Un agente que lee datos de producto UADP estructurados elimina cada uno de esos pasos.",
      whatYourAgentCanDo: "Qué puede hacer tu agente",
      exampleConversations: "Conversaciones de ejemplo",
      findMeAUsbC: "\"Búscame un hub USB-C de menos de 40 $ que funcione con Mac.\"",
      found3StrongOptionsUnder: "He encontrado 3 buenas opciones por menos de 40 $: Anker 5-in-1 (34 $, 4,6 estrellas, 12 000 reseñas), CalDigit Soho (38 $, 4,8 estrellas, 3000 reseñas) y un Satechi 6-in-1 (39 $, 4,5 estrellas, 8000 reseñas). Todas confirmadas como compatibles con macOS. ¿Quieres la comparación completa de especificaciones?",
      trackTheSonyWh1000xm5: "\"Sigue los Sony WH-1000XM5 y cómpralos cuando bajen de 250 $.\"",
      priceAlertSetCurrentPrice: "Alerta de precio creada. Precio actual: 279 $ en Amazon. Lo vigilaré a diario y te avisaré cuando baje de 250 $. Cuando lo haga, te propondré una compra para que la confirmes: no compraré sin preguntarte antes.",
      reOrderTheCoffeeI: "\"Vuelve a pedir el café que compré el mes pasado.\"",
      foundItIntelligentsiaBlackCat: "Lo encontré: Intelligentsia Black Cat Espresso, 12 oz, pedido el 19 mar en Amazon por 17,95 $. El precio actual es 18,49 $. ¿Lo añado al carrito y confirmas con tu passkey?",
      howPurchasesHappen: "Cómo se hacen las compras",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      exploreAstral: "Explora Astral",
    },
    data: {
      list1: [
        {
          title: "Busca en varias tiendas con UADP",
          body: "Una sola petición se reparte a la vez entre Amazon, eBay y cualquier comercio compatible con UADP. Los resultados vuelven como JSON con tipos: comparables, ordenables, filtrables.",
        },
        {
          title: "Sigue el precio de cualquier producto",
          body: "Fija un precio objetivo. El agente lo vigila de forma periódica y te avisa en cuanto baja. No hace falta ninguna extensión del navegador: funciona de forma nativa dentro de Astral.",
        },
        {
          title: "Agrupa acciones del carrito",
          body: "¿Compras en varias tiendas? El agente arma una vista de carrito unificada, te deja revisarlo todo en un solo lugar y realiza cada pedido con un único flujo de confirmación.",
        },
        {
          title: "Verifica las reseñas",
          body: "El agente cruza las valoraciones con datos de compras verificadas y análisis de reseñas de terceros, y marca los productos cuya calidad de reseñas parece manipulada.",
        },
        {
          title: "Confirma con passkey",
          body: "Cada compra activa una ceremonia WebAuthn. Ves exactamente qué compras, dónde y a qué precio, y apruebas con biometría o una llave de hardware.",
        },
        {
          title: "Repite pedidos desde el historial",
          body: "\"Vuelve a pedir el café que compré el mes pasado\": el agente localiza el producto exacto en tu historial de pedidos y propone recomprarlo al precio actual.",
        },
      ],
      list2: [
        {
          title: "El agente propone",
          body: "El agente busca, compara y arma un carrito. Te presenta exactamente lo que piensa comprar: producto, tienda, precio y envío.",
        },
        {
          title: "Tú revisas",
          body: "Ves el carrito completo antes de que pase nada. Edita cantidades, cambia de tienda o rechaza artículos por completo.",
        },
        {
          title: "La passkey confirma",
          body: "Una ceremonia WebAuthn vincula tu dato biométrico o tu llave de hardware al contenido exacto del carrito. La firma no se puede reutilizar para otro pedido.",
        },
        {
          title: "El pedido se hace por UADP",
          body: "Astral envía el pedido a través del endpoint de acciones UADP del comercio. Recibes el comprobante de confirmación en la conversación.",
        },
      ],
      list3: [
        {
          q: "¿Qué tiendas son compatibles?",
          a: "Astral es compatible con cualquier comercio que exponga un manifiesto UADP. Amazon, eBay y las principales tiendas independientes están cubiertas hoy mediante adaptadores UADP. Para las tiendas sin soporte de UADP, los adaptadores de scraping de Astral normalizan los listados de productos en el mismo JSON estructurado que el agente usa para comparar y para las acciones del carrito.",
        },
        {
          q: "¿Compra el agente sin preguntarme?",
          a: "No. Toda compra requiere tu confirmación explícita con passkey. El agente propone un carrito, te muestra exactamente qué pedirá, de qué tienda y a qué precio, y tú lo apruebas con un gesto biométrico o una llave de hardware. La compra automática no es una función que ofrezca Astral.",
        },
        {
          q: "¿Cómo funciona el seguimiento de precios?",
          a: "Le das al agente un producto y un precio objetivo. Astral consulta el endpoint UADP del producto de forma periódica y te avisa cuando el precio baja de tu umbral. Puedes configurarlo para que solo avise o para que proponga una compra automáticamente cuando se cumpla la condición, siempre con tu passkey para confirmar.",
        },
        {
          q: "¿Y las devoluciones?",
          a: "El agente puede iniciar el proceso de devolución mediante la misma interfaz de acciones UADP que se usa para las compras. Localiza tu pedido, comprueba el plazo de devolución y genera la etiqueta o inicia la solicitud de reembolso, de nuevo con tu confirmación explícita antes de enviar nada.",
        },
      ],
      list4: [
        {
          label: "Por qué Astral",
        },
        {
          label: "Protocolo UADP",
        },
        {
          label: "Caso de uso: correo",
        },
        {
          label: "Caso de uso: banca",
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "¿Astral sustituye a Arc?",
          acceptedAnswer: {
            text: "Astral no es un reemplazo directo de Arc: es el siguiente paso más allá de la visión de Arc. Arc reinventó cómo navegan las personas. Astral elimina por completo la capa de navegación: un agente de IA obtiene, filtra y presenta tus datos mediante UADP, de modo que ni siquiera tienes que abrir una pestaña. Si te encantó la filosofía de Arc, Astral es adonde lleva esa filosofía.",
          },
        },
        {
          name: "¿Puedo usar Astral junto con Arc?",
          acceptedAnswer: {
            text: "Sí. Astral es una aplicación de escritorio nativa hecha con Tauri 2 y convive sin problema con Arc, Chrome o cualquier otro navegador. Usa Arc para páginas web interactivas y espacios muy bien organizados; usa Astral cuando quieras que tu agente se encargue de una tarea sin que tú abras un navegador.",
          },
        },
        {
          name: "¿Tiene Astral una interfaz de navegación visual como Arc?",
          acceptedAnswer: {
            text: "Astral tiene interfaz (un shell conversacional y paneles de datos estructurados renderizados con ComponentConfig), pero no renderiza páginas web arbitrarias. La interfaz está pensada para leer las respuestas del agente y gestionar servicios, no para la navegación tradicional basada en pestañas.",
          },
        },
        {
          name: "¿Qué pasa con los Spaces y los Easels de Arc en un flujo de trabajo agéntico?",
          acceptedAnswer: {
            text: "Los Spaces de Arc son una gran forma de organizar las pestañas abiertas. En Astral organizas servicios y flujos de trabajo de agentes en lugar de pestañas. ComponentConfig permite que tu agente disponga paneles, tarjetas y feeds, todo por comandos de voz o de texto, guardado en tu perfil local y sincronizado entre dispositivos.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral frente a Arc: la alternativa agéntica al navegador Arc",
      arcReimaginedBrowsingForHumans: "Arc reinventó la navegación para las personas. Astral elimina por completo el navegador: los agentes gestionan tus datos con UADP. Descubre la alternativa agéntica a Arc.",
      breadcrumb: "Ruta de navegación",
      astral: "Astral",
      vsArc: "frente a Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparativa &middot; Navegador agéntico frente a Arc",
      astralVsArcTheAgentic2: "Astral frente a Arc:<br /> <span class=\"@c6\"> la alternativa agéntica al navegador Arc </span>",
      arcIsGenuinelyBeautifulThe: "Arc es de verdad precioso. The Browser Company fijó un nuevo estándar de cómo puede verse y sentirse un navegador: Spaces, Easels, Little Arc, la barra de comandos. Es la UX de navegador más cuidada en años, y lo decimos sinceramente.",
      astralIsTheNextStep: "Astral es el siguiente paso al que apunta la filosofía de Arc: ¿y si no hiciera falta navegar? Un agente de IA accede a tus datos como JSON estructurado mediante el <a href=\"/uadp\" class=\"@c3\">protocolo abierto UADP</a>, firma las solicitudes con tu passkey y presenta los resultados en una <a href=\"/agentic-browser\" class=\"@c3\">interfaz conversacional</a> que configuras por voz. Sin pestañas. Sin URLs. Sin navegar.",
      sideBySideAgenticAlternative: "Cara a cara: alternativa agéntica frente al navegador Arc",
      dimension: "Dimensión",
      agentic: "(agéntico)",
      arc: "Arc",
      ifYouLovedArcYou: "Si te gustó Arc, te gustará Astral",
      arcUsersTendToShare: "Los usuarios de Arc suelen compartir una forma de ser: quieren que su ordenador trabaje con inteligencia, no que solo renderice páginas. Astral lleva ese instinto a su conclusión lógica.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      whatIsAnAgenticBrowser: "¿Qué es un navegador agéntico?",
      aboutUadp: "Sobre UADP",
      astralVsChrome: "Astral frente a Chrome",
      astralVsDia: "Astral frente a Dia",
      takeTheNextStepBeyond: "Da el siguiente paso más allá de Arc",
      downloadAstralAndSeeWhat: "Descarga Astral y descubre cómo se siente navegar con un agente. Sin pestañas. Solo dile al agente lo que necesitas.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          feature: "Filosofía",
          astral: "Sin navegar: los agentes obtienen, filtran y presentan los datos en tu nombre",
          arc: "Navegación preciosa: pestañas, espacios y barra de comandos reinventados",
        },
        {
          feature: "Entrada principal",
          astral: "Comando de voz o de texto a tu agente de IA",
          arc: "Navegación pensada para el teclado, con una barra de comandos pulida",
        },
        {
          feature: "Pestañas",
          astral: "Ninguna: los servicios y los flujos de agentes sustituyen a las pestañas",
          arc: "Spaces, pestañas fijadas y archivado automático",
        },
        {
          feature: "Integración de IA",
          astral: "Nativo de agentes: la IA es el motor principal, no una función de barra lateral",
          arc: "Funciones de IA de Arc Max (resúmenes, respuestas a preguntas) como complementos",
        },
        {
          feature: "Privacidad",
          astral: "Local primero, tokens firmados con passkey, cero contraseñas, las claves nunca salen del dispositivo",
          arc: "Sincronización en la nube a través de los servidores de The Browser Company",
        },
        {
          feature: "Modelo de acceso a datos",
          astral: "JSON estructurado mediante el protocolo abierto UADP, con scraping como respaldo",
          arc: "HTTP / HTML estándar renderizado con ejecución de JS",
        },
        {
          feature: "Flujos entre servicios",
          astral: "Nativos: el agente orquesta correo, banca y compras en una sola petición",
          arc: "Manuales: el usuario abre pestañas en cada servicio",
        },
        {
          feature: "Protocolo abierto",
          astral: "Sí: UADP es una especificación abierta que cualquiera puede implementar",
          arc: "Sin protocolo abierto; sincronización y capa de IA propietarias",
        },
      ],
      list2: [
        {
          title: "Odias gestionar pestañas",
          body: "El archivado automático de Arc fue un paso en la buena dirección. Astral elimina por completo el paradigma de las pestañas: tu agente te trae la información.",
        },
        {
          title: "Quieres que la IA haga más",
          body: "Arc Max añade IA a un navegador. Astral hace que la IA sea el navegador. La diferencia no es cosmética: es arquitectónica.",
        },
        {
          title: "Te importa la privacidad",
          body: "Si alguna vez la sincronización en la nube de Arc te pareció una concesión, el diseño local primero de Astral y sus passkeys respaldadas por el Secure Enclave te harán sentir como en casa.",
        },
      ],
      list3: [
        {
          q: "¿Astral sustituye a Arc?",
          a: "Astral no es un reemplazo directo de Arc: es el siguiente paso más allá de la visión de Arc. Arc reinventó cómo navegan las personas. Astral elimina por completo la capa de navegación: un agente de IA obtiene, filtra y presenta tus datos mediante UADP, de modo que ni siquiera tienes que abrir una pestaña. Si te encantó la filosofía de Arc, Astral es adonde lleva esa filosofía.",
        },
        {
          q: "¿Puedo usar Astral junto con Arc?",
          a: "Sí. Astral es una aplicación de escritorio nativa hecha con Tauri 2 y convive sin problema con Arc, Chrome o cualquier otro navegador. Usa Arc para páginas web interactivas y espacios muy bien organizados; usa Astral cuando quieras que tu agente se encargue de una tarea sin que tú abras un navegador.",
        },
        {
          q: "¿Tiene Astral una interfaz de navegación visual como Arc?",
          a: "Astral tiene interfaz (un shell conversacional y paneles de datos estructurados renderizados con ComponentConfig), pero no renderiza páginas web arbitrarias. La interfaz está pensada para leer las respuestas del agente y gestionar servicios, no para la navegación tradicional basada en pestañas.",
        },
        {
          q: "¿Qué pasa con los Spaces y los Easels de Arc en un flujo de trabajo agéntico?",
          a: "Los Spaces de Arc son una gran forma de organizar las pestañas abiertas. En Astral organizas servicios y flujos de trabajo de agentes en lugar de pestañas. ComponentConfig permite que tu agente disponga paneles, tarjetas y feeds, todo por comandos de voz o de texto, guardado en tu perfil local y sincronizado entre dispositivos.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "¿Astral sustituye a Chrome?",
          acceptedAnswer: {
            text: "No del todo, al menos todavía. Chrome es excelente renderizando páginas web arbitrarias, ejecutando aplicaciones web y dando soporte a sitios heredados. Astral sustituye a Chrome en los flujos agénticos que haces cada día: clasificar el correo, revisar el banco, comprar, leer feeds. Piensa en él como el Chrome de tu agente de IA, que se encarga de las tareas repetitivas con datos para que pases menos tiempo en pestañas.",
          },
        },
        {
          name: "¿Puedo usar Astral y Chrome a la vez?",
          acceptedAnswer: {
            text: "Por supuesto. Astral funciona como una app de escritorio nativa (Tauri 2) junto a cualquier navegador que ya tengas. Usa Chrome para aplicaciones web interactivas y sitios heredados; usa Astral cuando quieras decirle a un agente de IA que revise tu bandeja de entrada, siga un paquete o resuma tu extracto bancario.",
          },
        },
        {
          name: "¿Astral admite extensiones de Chrome?",
          acceptedAnswer: {
            text: "No: Astral no renderiza páginas web, así que las extensiones no tienen dónde engancharse. En su lugar, las capacidades se añaden mediante adaptadores de servicios UADP y diseños de ComponentConfig. Si dependes de una extensión concreta, de momento lo mejor es mantener ese caso de uso en Chrome.",
          },
        },
        {
          name: "¿Está Astral disponible en Windows, Mac y Linux?",
          acceptedAnswer: {
            text: "Sí. Astral está construido con Tauri 2 y se dirige a macOS, Windows y Linux desde una sola base de código. Las apps móviles (Android e iOS) están en la hoja de ruta. Los instaladores de escritorio están ahora en pre-alfa; regístrate para que te avisemos cuando salgan.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral frente a Chrome: por qué un navegador agéntico supera a uno tradicional",
      chromeRendersPagesForHumans: "Chrome renderiza páginas para las personas. Astral da a los agentes de IA acceso estructurado a tus datos. Compara el navegador agéntico con Chrome y descubre cuándo gana cada uno.",
      breadcrumb: "Ruta de navegación",
      astral: "Astral",
      vsChrome: "frente a Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparativa &middot; Navegador agéntico frente a Chrome",
      astralVsChromeWhyAn2: "Astral frente a Chrome:<br /> <span class=\"@c6\"> por qué un navegador agéntico supera a uno tradicional </span>",
      chromeIsAMasterpieceOf: "Chrome es una obra maestra de la ingeniería de motores de renderizado: convierte HTML en bruto en píxeles para ojos humanos. Astral es algo distinto: una interfaz para agentes de IA que acceden a tus datos como JSON estructurado mediante el <a href=\"/uadp\" class=\"@c3\">protocolo abierto UADP</a>. Sin renderizado. Sin pestañas. Sin formularios. Solo dile a tu agente lo que necesitas y él se encarga del resto, firmado con tu passkey, sin que las claves privadas salgan nunca de tu dispositivo.",
      theAgenticBrowserVsChrome: "El debate entre el navegador agéntico y Chrome no va de cuál renderiza antes una página web. Va de si el futuro de la informática necesita siquiera un navegador, o un agente que ya sepa lo que necesitas.",
      sideBySideAgenticBrowser: "Cara a cara: navegador agéntico frente a Chrome",
      feature: "Característica",
      agenticBrowser: "(navegador agéntico)",
      chrome: "Chrome",
      whenChromeStillWins: "Cuándo Chrome sigue ganando",
      astralIsComplementaryToChrome: "Astral complementa a Chrome, no lo sustituye sin más. Seamos sinceros con los límites.",
      whenAstralWins: "Cuándo gana Astral",
      agenticWorkflowsWhereYouWant: "Flujos agénticos en los que quieres resultados, no una sesión de navegador.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      whatIsAnAgenticBrowser: "¿Qué es un navegador agéntico?",
      aboutUadp: "Sobre UADP",
      astralVsArc: "Astral frente a Arc",
      astralVsDia: "Astral frente a Dia",
      readyToBrowseWithAn: "¿Listo para navegar con un agente?",
      downloadAstralTalkToAn: "Descarga Astral, habla con un agente de IA y comprueba tú mismo la diferencia entre el navegador agéntico y Chrome.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          feature: "Interfaz principal",
          astral: "Conversacional: hablas o escribes a tu agente de IA",
          chrome: "Visual: haces clic, te desplazas y escribes en páginas web",
        },
        {
          feature: "Acceso a datos",
          astral: "JSON estructurado mediante UADP, sin necesidad de analizar HTML",
          chrome: "Renderiza HTML; sin capa de datos estructurados",
        },
        {
          feature: "Modelo de privacidad",
          astral: "Local primero, tokens firmados con passkey, las claves nunca salen del dispositivo",
          chrome: "Perfil sincronizado en la nube, cookies, rastreo de terceros",
        },
        {
          feature: "Extensiones",
          astral: "Adaptadores de servicios UADP (a nivel de protocolo)",
          chrome: "Rico ecosistema de extensiones (Manifest V3)",
        },
        {
          feature: "Integración de IA",
          astral: "Nativo de agentes: la IA es el motor principal",
          chrome: "IA añadida (Gemini Nano, opcional)",
        },
        {
          feature: "Autenticación",
          astral: "Passkeys WebAuthn respaldadas por Secure Enclave / TPM",
          chrome: "Contraseñas, con soporte opcional de passkeys",
        },
        {
          feature: "Funciona con tu agente",
          astral: "Sí: pensado de extremo a extremo para flujos dirigidos por agentes",
          chrome: "Parcial: los agentes pueden manejarlo por CDP, no de forma nativa",
        },
        {
          feature: "Centraliza servicios",
          astral: "Sí: correo, banca, compras y redes sociales en una sola interfaz de agente",
          chrome: "No: requiere pestañas distintas para cada servicio",
        },
      ],
      list2: [
        {
          title: "Páginas web arbitrarias",
          body: "Si un servicio no tiene manifiesto UADP ni adaptador de scraping, Chrome lo renderiza; Astral no puede. Las SPA complejas, los paneles interactivos y las apps heredadas de intranet se quedan en Chrome.",
        },
        {
          title: "Juegos en el navegador y WebGL",
          body: "Astral no tiene motor de renderizado. Los juegos, las experiencias WebGL y las aplicaciones web interactivas y ricas son territorio de Chrome sin discusión.",
        },
        {
          title: "DevTools y desarrollo web",
          body: "Las DevTools de Chrome siguen siendo la referencia para depurar el frontend. Si estás construyendo o inspeccionando una página web, Chrome es la herramienta adecuada.",
        },
      ],
      list3: [
        {
          title: "Clasificación del correo",
          body: "\"Resume mis correos sin leer y marca todo lo que venga de mi banco.\" Una frase sustituye a veinte minutos de gestión de pestañas.",
        },
        {
          title: "Banca y finanzas",
          body: "Consulta saldos, detecta transacciones inusuales y recibe un resumen semanal de gastos, sin iniciar sesión en la web de ningún banco.",
        },
        {
          title: "Compras y seguimiento de precios",
          body: "\"Encuentra la mejor oferta en zapatillas de correr por menos de 120 $.\" El agente busca, compara e informa; tú solo apruebas.",
        },
        {
          title: "Tareas programadas",
          body: "Deja que tu agente reserve citas, siga entregas y vigile menciones en redes con la frecuencia que definas, sin tener que supervisarlo.",
        },
      ],
      list4: [
        {
          q: "¿Astral sustituye a Chrome?",
          a: "No del todo, al menos todavía. Chrome es excelente renderizando páginas web arbitrarias, ejecutando aplicaciones web y dando soporte a sitios heredados. Astral sustituye a Chrome en los flujos agénticos que haces cada día: clasificar el correo, revisar el banco, comprar, leer feeds. Piensa en él como la interfaz dedicada de tu agente de IA, que se encarga de las tareas repetitivas con datos para que pases menos tiempo en pestañas.",
        },
        {
          q: "¿Puedo usar Astral y Chrome a la vez?",
          a: "Por supuesto. Astral funciona como una app de escritorio nativa (Tauri 2) junto a cualquier navegador que ya tengas. Usa Chrome para aplicaciones web interactivas y sitios heredados; usa Astral cuando quieras decirle a un agente de IA que revise tu bandeja de entrada, siga un paquete o resuma tu extracto bancario.",
        },
        {
          q: "¿Astral admite extensiones de Chrome?",
          a: "No: Astral no renderiza páginas web, así que las extensiones no tienen dónde engancharse. En su lugar, las capacidades se añaden mediante adaptadores de servicios UADP y diseños de ComponentConfig. Si dependes de una extensión concreta, de momento lo mejor es mantener ese caso de uso en Chrome.",
        },
        {
          q: "¿Está Astral disponible en Windows, Mac y Linux?",
          a: "Sí. Astral está construido con Tauri 2 y se dirige a macOS, Windows y Linux desde una sola base de código. Las apps móviles (Android e iOS) están en la hoja de ruta. Los instaladores de escritorio están ahora en pre-alfa.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "¿En qué se diferencia Astral de Dia?",
          acceptedAnswer: {
            text: "Tanto Dia como Astral ponen la IA en el centro de la experiencia de navegador. La diferencia clave es el protocolo y la privacidad. Astral se basa en UADP, un protocolo abierto de datos estructurados en el que tu agente accede a los servicios mediante JSON firmado en lugar de hacer scraping de HTML. Tus claves privadas nunca salen de tu dispositivo (Secure Enclave / TPM). Dia envuelve un motor de navegador convencional con una capa de IA, con un enfoque propietario.",
          },
        },
        {
          name: "¿Se puede ver el código de Astral?",
          acceptedAnswer: {
            text: "No. Astral es una descarga gratuita, pero su código fuente no es público. Lo abierto es el protocolo: la especificación de UADP está publicada en GitHub con la licencia MIT, de modo que cualquier servicio puede implementarla y cualquier agente puede consumirla. Creemos que los protocolos abiertos son esenciales para una web agéntica.",
          },
        },
        {
          name: "¿Qué significa local primero para Astral?",
          acceptedAnswer: {
            text: "Local primero significa que tus claves privadas, la configuración de tu agente y la caché de tus datos viven en tu dispositivo. Astral usa passkeys WebAuthn respaldadas por el Secure Enclave (macOS/iOS), el TPM (Windows) o el StrongBox (Android). Ningún servicio en la nube ve jamás tu clave privada. La sincronización entre dispositivos usa contenido cifrado y firmado con tu passkey.",
          },
        },
        {
          name: "¿Puede Astral acceder a servicios que no admiten UADP?",
          acceptedAnswer: {
            text: "Sí. Astral incluye una capa de adaptadores de scraping: adaptadores definidos en YAML que normalizan las respuestas HTML en tipos de esquema UADP. Así, incluso los servicios sin manifiesto UADP son accesibles mediante la misma interfaz de agente estructurada. Los servicios nativos de UADP simplemente ofrecen datos más ricos y fiables.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral frente a Dia: una alternativa de navegador agéntico con protocolo abierto",
      diaIsTheBrowserCompany: "Dia es el navegador de IA de The Browser Company. Astral es un navegador agéntico de protocolo abierto y local primero basado en UADP. Compara privacidad, protocolo y filosofía.",
      breadcrumb: "Ruta de navegación",
      astral: "Astral",
      vsDia: "frente a Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparativa &middot; Astral frente al navegador Dia",
      astralVsDiaAnOpen2: "Astral frente a Dia:<br /> <span class=\"@c6\"> una alternativa de navegador agéntico con protocolo abierto </span>",
      diaIsTheBrowserCompany2: "Dia es la respuesta de The Browser Company al momento de los navegadores con IA, y es interesante. Tomar la herencia de Arc y añadir una experiencia nativa de IA sobre un motor de navegador es un enfoque razonable. Respetamos la ambición.",
      astralStartsFromADifferent: "Astral parte de una premisa distinta: un protocolo abierto llamado <a href=\"/uadp\" class=\"@c3\">UADP</a> que da a los agentes de IA acceso estructurado a tus datos, sin renderizar HTML, sin motor de navegador y sin que tus claves privadas toquen jamás un servidor. Local primero, firmado con passkey y pensado para la <a href=\"/agentic-browser\" class=\"@c3\">web agéntica</a>.",
      astralVsDiaOpenProtocol: "Astral frente a Dia: el protocolo abierto se encuentra con el navegador de IA",
      dimension: "Dimensión",
      openProtocolLocalFirst: "(protocolo abierto, local primero)",
      dia: "Dia",
      whatMakesAstralDifferent: "Qué hace diferente a Astral",
      threeArchitecturalDecisionsSetAstral: "Tres decisiones de arquitectura distinguen a Astral de cualquier otro enfoque de navegador con IA.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      whatIsAnAgenticBrowser: "¿Qué es un navegador agéntico?",
      aboutUadp: "Sobre UADP",
      astralVsChrome: "Astral frente a Chrome",
      astralVsArc: "Astral frente a Arc",
      tryTheOpenProtocolAgentic: "Prueba la alternativa agéntica de protocolo abierto",
      experienceWhatLocalFirstOpen: "Descubre cómo se siente navegar con un enfoque local primero, de protocolo abierto y nativo de agentes. Descarga gratuita, sin necesidad de cuenta.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          feature: "Modelo",
          astral: "Nativo de agentes: sin motor de navegador; la IA es toda la interfaz",
          dia: "Navegador aumentado con IA: motor de navegador con una capa de IA encima",
        },
        {
          feature: "Protocolo",
          astral: "UADP abierto: JSON estructurado, autodetección mediante /.well-known/uadp.json",
          dia: "Capa de IA propietaria sobre HTTP / HTML estándar",
        },
        {
          feature: "Privacidad / local primero",
          astral: "Las claves privadas nunca salen del dispositivo; almacén SQLite local; sincronización cifrada",
          dia: "Funciones de IA respaldadas por la nube; datos procesados en el servidor",
        },
        {
          feature: "Autenticación con passkey",
          astral: "WebAuthn respaldado por Secure Enclave, TPM o StrongBox: cero contraseñas",
          dia: "Gestión de credenciales estándar del navegador",
        },
        {
          feature: "Respaldo de scraping",
          astral: "Adaptadores YAML que normalizan el HTML en esquemas UADP para servicios no nativos",
          dia: "El navegador renderiza HTML de forma nativa; sin capa de normalización",
        },
        {
          feature: "Interfaz personalizable",
          astral: "ComponentConfig: diseño en JSON serializable, editable por voz y sincronizado",
          dia: "Interfaz estándar de navegador; barra lateral de IA",
        },
        {
          feature: "Sincronización entre dispositivos",
          astral: "Contenido cifrado firmado con passkey; sin depender de una nube de terceros",
          dia: "Sincronización en la nube mediante la infraestructura de The Browser Company",
        },
        {
          feature: "Protocolo abierto",
          astral: "Especificación de UADP publicada en GitHub (MIT); la app de Astral es una descarga gratuita",
          dia: "Producto propietario; sin especificación de protocolo publicada",
        },
      ],
      list2: [
        {
          title: "Protocolo UADP abierto",
          body: "UADP no es un producto: es una especificación. Los servicios publican un manifiesto /.well-known/uadp.json, los agentes lo descubren de forma automática y los datos llegan como tipos de esquema JSON estructurados. Sin análisis de HTML, sin scraping frágil. Cualquier desarrollador puede implementar UADP.",
          link: {
            label: "Leer la especificación",
          },
        },
        {
          title: "Tokens firmados con passkey",
          body: "Cada solicitud UADP que hace Astral va firmada por una passkey respaldada por el hardware seguro de tu dispositivo (Secure Enclave en Apple Silicon, TPM en Windows). El servicio verifica la firma sin ver nunca tu clave privada. Cero contraseñas. Cero vectores de phishing.",
        },
        {
          title: "Interfaz dirigida por ComponentConfig",
          body: "Tu interfaz es JSON serializable, no diseños fijos. Dile a tu agente 'muestra mi correo en modo compacto a la izquierda y las tarjetas del banco a la derecha' y ComponentConfig se actualiza al instante. Se guarda en tu perfil local y se sincroniza entre dispositivos mediante contenido cifrado.",
        },
      ],
      list3: [
        {
          q: "¿En qué se diferencia Astral de Dia?",
          a: "Tanto Dia como Astral ponen la IA en el centro de la experiencia de navegador. La diferencia clave es el protocolo y la privacidad. Astral se basa en UADP, un protocolo abierto de datos estructurados en el que tu agente accede a los servicios mediante JSON firmado en lugar de hacer scraping de HTML. Tus claves privadas nunca salen de tu dispositivo (Secure Enclave / TPM). Dia envuelve un motor de navegador convencional con una capa de IA, con un enfoque propietario.",
        },
        {
          q: "¿Se puede ver el código de Astral?",
          a: "No. Astral es una descarga gratuita, pero su código fuente no es público. Lo abierto es el protocolo: la especificación de UADP está publicada en GitHub con la licencia MIT, de modo que cualquier servicio puede implementarla y cualquier agente puede consumirla. Creemos que los protocolos abiertos son esenciales para una web agéntica.",
        },
        {
          q: "¿Qué significa local primero para Astral?",
          a: "Local primero significa que tus claves privadas, la configuración de tu agente y la caché de tus datos viven en tu dispositivo. Astral usa passkeys WebAuthn respaldadas por el Secure Enclave (macOS/iOS), el TPM (Windows) o el StrongBox (Android). Ningún servicio en la nube ve jamás tu clave privada. La sincronización entre dispositivos usa contenido cifrado y firmado con tu passkey.",
        },
        {
          q: "¿Puede Astral acceder a servicios que no admiten UADP?",
          a: "Sí. Astral incluye una capa de adaptadores de scraping: adaptadores definidos en YAML que normalizan las respuestas HTML en tipos de esquema UADP. Así, incluso los servicios sin manifiesto UADP son accesibles mediante la misma interfaz de agente estructurada. Los servicios nativos de UADP simplemente ofrecen datos más ricos y fiables.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: "Tu agente, tus pestañas",
        body: "Conecta Claude Code, Cursor, VS Code o cualquier cliente MCP con un clic. Los agentes leen instantáneas compactas de la página y hacen clic, escriben y navegan en las pestañas reales que ves, como entrada nativa de confianza.",
      },
      {
        title: "Ejecuciones de prueba con evidencias",
        body: "astral.test, step y expect generan un informe por paso: capturas con el clic dibujado encima, evidencias de red y consola, rendimiento de la página y un vídeo opcional de la ejecución.",
      },
      {
        title: "Pruebas guardadas y reproducibles",
        body: "Las pruebas viven en .astral/tests de tu repositorio, vinculadas al ticket que verifican. El agente abre una en Astral; tú pulsas ▶ Reproducir y la ves en cámara lenta, en pausa o paso a paso.",
      },
      {
        title: "Las credenciales se quedan en el llavero",
        body: "Los scripts se refieren a una credencial por su nombre. Astral escribe el secreto por sí mismo, solo en los orígenes del propio proyecto, y lo oculta en cada resultado, informe y registro. El agente nunca lo ve.",
      },
      {
        title: "DevTools compartidas con tu agente",
        body: "Red, consola, una Error Inbox que agrupa los fallos y los vincula con el clic que los causó, y rendimiento de la página con web vitals. Persiste entre recargas, y los agentes leen los mismos datos.",
      },
      {
        title: "Tú tienes el control",
        body: "Elige qué paneles puede ver un agente, activa y desactiva grupos de herramientas y sigue cada llamada en un feed de actividad en vivo y en un registro de auditoría.",
      },
    ],
    t: {
      mcpServerMacosAndLinux: "Servidor MCP · macOS y Linux",
      builtForAgenticDevelopment: "Hecho para el desarrollo agéntico",
      astralIsAnMcpServer: "Astral es un servidor MCP para probar las páginas que construyes. Tu agente de programación maneja la pestaña que tienes delante y tú ves exactamente lo que hace.",
      connectInOneLine: "Conecta con una línea",
      turnOnDeveloperModeThen: "Activa el modo desarrollador y usa la configuración de un clic en Ajustes &rarr; Desarrollador, o pega en tu terminal el comando que muestra.",
      terminal: "Terminal",
      commandThatAddsAstralAs: "Comando que añade Astral como servidor MCP a Claude Code en macOS",
      thePathIsWhereMacos: "La ruta es donde macOS instala Astral; Ajustes muestra el comando exacto para tu instalación. El modo desarrollador está verificado en macOS y Linux, e implementado pero aún no verificado en Windows. Cursor, VS Code, Claude Desktop y Windsurf tienen la misma configuración de un clic.",
      aTestYourAgentCan: "Una prueba que tu agente puede escribir y tú puedes repetir",
      checkoutAstralJs: "checkout.astral.js",
      credentialShopDemoIsA: "<code class=\"@c11\">credential: 'shop.demo'</code> es un nombre de <code class=\"@c11\">.astral/config.json</code>; la contraseña en sí sale del llavero del sistema y se muestra como ••••••.",
    },
  },
  bookmarks: {
    points: [
      "☆ en la barra de direcciones, o ⌘D / Ctrl+D, guarda la página; ★ te deja renombrarla o moverla a una carpeta.",
      "Una sección Marcadores en la barra lateral del espacio de trabajo, con carpetas y una búsqueda que ignora mayúsculas y acentos.",
      "Las importaciones conservan la estructura de carpetas, omiten lo que ya tienes y nunca escriben en los archivos del otro navegador.",
      "Exporta todo como un archivo HTML estándar de marcadores cuando quieras.",
    ],
    t: {
      localNoAccount: "Local · sin cuenta",
      bookmarksThatStayOnYour: "Marcadores que se quedan en tu dispositivo",
      bringYourBookmarksWithYou: "Trae tus marcadores contigo con un clic. Se guardan en una base de datos local de tu equipo: sin cuenta, sin servidor, nada sale del dispositivo.",
      importFrom: "Importar desde",
      completeOnMacosWhereSome: "Completo en macOS, donde los datos de algunos navegadores requieren Acceso total al disco (o una exportación HTML); mejor esfuerzo en Windows y Linux.",
      htmlFile: "Archivo HTML",
    },
  },
  chatBrowse: {
    points: [
      "Activa Navegar en el compositor del chat y el chat puede abrir, leer y hacer clic en una pestaña.",
      "Cada paso se muestra en vivo en la conversación y Detener siempre está a un clic.",
      "Pregunta antes de enviar, pagar o borrar nada. Las contraseñas guardadas nunca llegan al modelo.",
      "Funciona con tu propia clave de modelo: el contenido de la página solo va al proveedor que elijas.",
    ],
    t: {
      previewBringYourOwnKey: "Vista previa · trae tu propia clave",
      aChatThatCanUse: "Un chat que puede usar el navegador",
      noCodingAgentNeededAsk: "No hace falta un agente de programación. Pídele al chat de Astral que busque algo o pruebe un flujo en un sitio, y trabajará en una pestaña real mientras tú miras.",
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
        title: "Medido donde la página no puede tocarlo",
        body: "El colector se ejecuta en un mundo aislado, así que la página no puede verlo ni falsearlo. Fases de carga, FCP, LCP y su elemento, INP y recursos por tipo y peso, de cada documento que muestra una pestaña.",
      },
      {
        title: "Lagunas honestas",
        body: "Lo que el motor no puede medir dice no disponible, y lo que aún no ha ocurrido dice esperando. Nunca un 0.",
      },
      {
        title: "¿Va más lenta?",
        body: "Las últimas cargas de cada página se conservan mientras Astral está abierto, con cada métrica comparada con su mediana: mejor, igual o peor.",
      },
      {
        title: "Los mismos números para el agente y el informe",
        body: "Los agentes llaman a page_performance; los informes de prueba incluyen una tabla de rendimiento por cada navegación de la ejecución.",
      },
      {
        title: "El agente puede enseñártelo",
        body: "Con devtools_show, un agente abre el panel de DevTools en Problemas, Red, Consola o Rendimiento, o en los tiempos de una petición, mientras explica lo que ha encontrado.",
      },
    ],
    t: {
      devtoolsPerformance: "DevTools · rendimiento",
      webVitalsYouAndYour: "Web Vitals que tú y tu agente leéis",
      thePerformanceTabOfThe: "La pestaña Rendimiento del panel de DevTools califica cada carga en verde, ámbar o rojo, explica en una frase qué parte es lenta y dibuja la línea de tiempo de la carga.",
      ratingThresholdsForEachMetric: "Umbrales de calificación de cada métrica",
      metric: "Métrica",
      good: "Buena",
      poor: "Mala",
      theWebVitalsThresholdsOn: "Los umbrales de web-vitals. En macOS y Linux los motores WebKit no informan de CLS, tareas largas ni memoria de JavaScript, así que se muestran como \"no disponible\".",
    },
  },
  docsSection: {
    topics: [
      {
        title: "Primeros pasos",
        text: "Instala Astral, activa el modo desarrollador y haz tu primera llamada desde un agente.",
      },
      {
        title: "Conecta tu agente",
        text: "Un comando para Claude Code, Codex, VS Code, Cursor, Windsurf y más, o una configuración manual.",
      },
      {
        title: "Referencia de herramientas",
        text: "Todas las herramientas MCP, por grupo de permisos, con el tipo de cada parámetro. Generada a partir del propio servidor.",
      },
      {
        title: "Pruebas guardadas",
        text: "Guarda un flujo probado en tu repositorio, con entornos y credenciales en el llavero del sistema.",
      },
      {
        title: "Ejecutar en CI",
        text: "Reproduce las pruebas guardadas con astral-test, con códigos de salida y salida JUnit y NDJSON.",
      },
    ],
    t: {
      documentation: "Documentación",
      docs: "Docs",
      fromTheFirstInstallTo: "De la primera instalación a una prueba que se ejecuta en CI: cómo conectar tu agente, qué puede llamar y cómo conservar lo que prueba.",
      readTheDocs: "Leer la documentación",
      alsoIn: "También en",
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: "<span class=\"@c12\"></span> Pre-alfa · v0.2",
      downloadAstral: "Descargar Astral",
      nativeDesktopBuildsForMacos: "Compilaciones de escritorio nativas para macOS, Windows y Linux. Descarga gratuita, se ejecuta en local: las credenciales se quedan en el llavero de tu sistema.",
      astralDesktop: "Astral para escritorio",
      unsignedBuildInstallAtYour: "Compilación sin firmar · instala bajo tu propia decisión",
      astralIsInPreAlpha: "Astral está en pre-alfa y se distribuye <strong class=\"@c13\">sin certificados de firma de código</strong> de Apple ni de Microsoft. El Gatekeeper de macOS y el SmartScreen de Windows <strong class=\"@c13\">te avisarán</strong> al intentar abrir el instalador. Al descargarlo, aceptas que instalas software que no ha sido notarizado por el fabricante de un sistema operativo. Introduciremos la firma cuando el proyecto salga de la pre-alfa.",
      howToBypassTheOs: "Cómo saltarte el aviso del sistema operativo",
      macos: "macOS",
      macosAttachesAComApple: "macOS añade una marca <code class=\"@c14\">com.apple.quarantine</code> a cada archivo que descarga tu navegador. Gatekeeper bloquea la app hasta que se quita esa marca, incluso si permitiste apps de cualquier origen en Ajustes del Sistema.",
      ifYouAlreadyMovedAstral: "<strong class=\"@c13\">Si ya moviste Astral a Aplicaciones</strong> y se niega a abrirse (\"dañado\" / \"no se puede verificar\"), ejecuta:",
      thenDoubleClickAstralAlternative: "Después haz doble clic en Astral. Alternativa: limpia el <code class=\"@c14\">.dmg</code> <em>antes</em> de montarlo:",
      windows: "Windows",
      whenSmartscreenSaysWindowsProtected: "Cuando SmartScreen diga <em>\"Windows protegió su PC\"</em>, haz clic en <strong class=\"@c13\">Más información</strong> → <strong class=\"@c13\">Ejecutar de todas formas</strong>.",
      linux: "Linux",
      makeTheAppimageExecutableAnd: "Haz ejecutable el AppImage y lánzalo:",
      orInstallTheDebOn: "O instala el <code class=\"@c14\">.deb</code> en Debian/Ubuntu:",
      developerToolsAvailability: "Herramientas para desarrolladores y disponibilidad",
      developerTools: "Herramientas para desarrolladores",
      theCiRunnerIsPublished: "El runner de CI está publicado. El puente MCP no tiene descarga propia: viene dentro de cada instalador de escritorio. La extensión del editor y el plugin de Claude Code aún no están publicados y se listan para que sepas lo que viene; ningún enlace de abajo está roto.",
      onceItIsPublished: "Cuando se publique",
      opensInANewTab: "(se abre en una pestaña nueva)",
      comingSoon: "Próximamente",
    },
  },
  editorIntegrations: {
    setupFacts: [
      "Se fusiona con el archivo existente y conserva todos los demás servidores y claves",
      "Hace una copia de seguridad del archivo antes de cambiarlo; ejecutarlo dos veces no cambia nada",
      "Escribe solo la ruta del binario: sin tokens, sin secretos",
      "--dry-run muestra el diff, --instructions añade la sección de Astral a AGENTS.md",
    ],
    extensionPoints: [
      "Pruebas guardadas y colecciones en el Test Explorer, ejecutadas con astral-test",
      "Los fallos caen en la línea del paso que falló, con lo esperado y lo obtenido como diff",
      "▶ Run y ▶ Open in Astral sobre cada archivo de prueba",
      "Nunca envía una prueba que no sea readOnly a un entorno protegido",
    ],
    t: {
      mcpExtensionsPlugins: "MCP · extensiones · plugins",
      worksWithYourEditorAnd: "Funciona con tu editor y tu agente",
      oneCommandRegistersAstralS: "Un comando registra el servidor MCP de Astral en el cliente que ya usas, y tu agente recibe una guía breve para probar con él.",
      astralMcpSetupClientX: "astral-mcp setup --client &lt;x&gt;",
      astralMcpSetupListShows: "<code class=\"@c11\">astral-mcp setup --list</code> muestra todos los clientes y si están instalados; <code class=\"@c11\">--client all-detected</code> configura todos.",
      vsCodeExtension: "Extensión de VS Code",
      comingSoon: "Próximamente",
      visualStudioMarketplaceAndOpen: "Visual Studio Marketplace y Open VSX: Cursor, Windsurf, Antigravity, VSCodium",
      inVsCode1101: "En VS Code 1.101 y posteriores también registra por ti el servidor MCP de Astral.",
      claudeCodePlugin: "Plugin de Claude Code",
      theAstralTestingSkill: "La skill astral-testing",
      whenToReachForAstral: "Cuándo recurrir a Astral, cómo guardar, ejecutar y leer pruebas, y las reglas de credenciales: nunca pedir ni imprimir un secreto.",
      notPublishedYetOnceIt: "Aún no está publicado. Cuando lo esté, se instala con dos comandos:",
      thePluginBringsTheSkill: "El plugin trae la skill; <code class=\"@c11\">astral-mcp setup --client claude-code</code> conecta el servidor.",
      anyAgentThatReadsAgents: "Cualquier agente que lea AGENTS.md",
      codexCursorAntigravityGeminiMd: "Codex, Cursor, Antigravity · GEMINI.md para Gemini CLI",
      instructionsAddsTheSameGuide: "<code class=\"@c13\">--instructions</code> añade la misma guía, más corta, entre los marcadores <code class=\"@c13\">astral:begin</code> y <code class=\"@c13\">astral:end</code>. Si lo ejecutas de nuevo, sustituye el bloque en lugar de duplicarlo.",
      jetbrainsPluginComing: "JetBrains <span class=\"@c15\">plugin próximamente</span>",
      todayClientJetbrainsPrintGives: "Hoy: <code class=\"@c11\">--client jetbrains --print</code> te da el JSON para los ajustes MCP del AI Assistant.",
    },
  },
  footer: {
    t: {
      astral: "Astral",
      astral2: "ASTRAL",
      theAgenticBrowserForThe: "El navegador agéntico para la era agéntica.",
      by: "por",
      perseusoftPerseusoftTech: "PerseuSoft — perseusoft.tech",
      visitPerseusoftTech: "Visita perseusoft.tech",
      perseusoft: "PerseuSoft",
      product: "Producto",
      forDevelopers: "Para desarrolladores",
      docs: "Docs",
      savedTests: "Pruebas guardadas",
      runInCi: "Ejecutar en CI",
      editorsAndAgents: "Editores y agentes",
      plugins: "Plugins",
      features: "Funciones",
      downloads: "Descargas",
      whyAstral: "Por qué Astral",
      protocol: "Protocolo",
      uadp: "UADP",
      githubRepo: "Repositorio de GitHub",
      manifesto: "Manifiesto",
      compare: "Comparar",
      vsChrome: "frente a Chrome",
      vsArc: "frente a Arc",
      vsDia: "frente a Dia",
      useCases: "Casos de uso",
      email: "Correo",
      banking: "Banca",
      shopping: "Compras",
      perseusoftAllRightsReserved: "PerseuSoft. Todos los derechos reservados.",
      builtWithTauriSolidJs: "Hecho con Tauri · Solid.js · UADP",
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: "ASTRAL / EL NAVEGADOR AGÉNTICO",
      yourAgentYourBrowserThe: "Tu agente.<br />Tu navegador.<br /><span>Las mismas pestañas.</span>",
      buildDebugAndTestAlongside: "Construye, depura y prueba junto a tu agente de IA. Conecta tus herramientas de programación a Astral, mira cada acción y conserva las pruebas que vale la pena repetir.",
      downloadAstral: "Descargar Astral <span aria-hidden=\"true\">↓</span>",
      seeHowItWorks: "Mira cómo funciona <span aria-hidden=\"true\">↗</span>",
      freePreAlphaMacosWindows: "Gratis · Pre-alfa · macOS, Windows y Linux<br />Las herramientas para desarrolladores están verificadas en macOS y Linux; Windows aún no está verificado.",
      illustrativeWorkflowAnAgentChecks: "Flujo ilustrativo: un agente revisa una página de pago local y guarda una prueba reutilizable",
      astral: "Astral",
      sharedWorkspace: "Espacio de trabajo compartido",
      localhost3000Checkout: "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      yourLocalApp: "TU APP LOCAL",
      almostYours: "Casi tuyo.",
      a: "A",
      studioEssentials: "Studio essentials",
      sampleCheckout: "Pago de ejemplo",
      subtotal: "Subtotal",
      shipping: "Envío",
      free: "Gratis",
      placeOrder: "Realizar pedido <span aria-hidden=\"true\">↗</span>",
      agentChecksThisStep: "↖ El agente revisa este paso",
      agentActivity: "ACTIVIDAD DEL AGENTE",
      checkTheCheckoutFlowAnd: "“Revisa el flujo de pago y guarda una prueba.”",
      openYourLocalApp: "Abrir tu app local",
      inspectTheCheckout: "Inspeccionar el pago",
      verifyTheConfirmation: "Verificar la confirmación",
      reusableTest: "✓ Prueba reutilizable",
      checkoutTestTs: "checkout.test.ts",
      youSeeThePageYour: "<span class=\"@c16\" aria-hidden=\"true\"></span> Tú ves la página. Tu agente ve el contexto.<span>Flujo ilustrativo</span>",
      mcpClientCompatibility: "Compatibilidad con clientes MCP",
      bringYourCodingAgent: "TRAE TU AGENTE DE PROGRAMACIÓN",
      claudeCode: "Claude Code",
      cursor: "Cursor",
      vsCode: "VS Code",
      anyMcpClient: "Cualquier cliente MCP",
      connectionDetails: "Detalles de conexión ↗",
    },
  },
  howDifferent: {
    others: [
      {
        name: "Playwright MCP",
        body: "Una forma madura de dejar que un agente maneje Chromium, Firefox o WebKit mediante Playwright. Puede guardar trazas y vídeo y generar código de Playwright, y Playwright escala a grandes suites en paralelo.",
      },
      {
        name: "Una extensión de navegador",
        body: "Mete un agente dentro del navegador que ya usas, con tu perfil de todos los días y los sitios en los que has iniciado sesión. Nada nuevo que instalar aparte de la extensión.",
      },
    ],
    adds: [
      {
        title: "Informes con evidencias",
        body: "El informe de cada ejecución tiene una captura por paso con el clic marcado, además de las peticiones, los errores de consola y el rendimiento de ese paso.",
      },
      {
        title: "Reproducción sin tokens",
        body: "Las pruebas guardadas se reproducen desde el script de tu repositorio, con ▶ Reproducir en la app o astral-test en CI. Sin llamadas al modelo en cada ejecución.",
      },
      {
        title: "Entornos protegidos",
        body: "Producción puede marcarse como protegida y entonces solo se pueden ejecutar allí las pruebas guardadas como readOnly.",
      },
      {
        title: "Las mismas DevTools",
        body: "En las pestañas a las que le dejas llegar, el agente lee los mismos datos de red, consola, Error Inbox y rendimiento que ves tú en el panel de DevTools.",
      },
      {
        title: "Credenciales del llavero",
        body: "Las pruebas nombran una credencial; Astral la escribe en los orígenes del proyecto. El agente nunca recibe el secreto.",
      },
    ],
    t: {
      howIsAstralDifferentFrom: "¿En qué se diferencia Astral de Playwright MCP o de una extensión de navegador?",
      bothAreGoodToolsAnd: "Las dos son buenas herramientas y puedes usarlas junto a Astral. Esto es en torno a lo que se construye cada una.",
      whatAstralAdds: "Lo que añade Astral",
    },
  },
  navigation: {
    t: {
      mainNavigation: "Navegación principal",
      astral: "ASTRAL",
      developers: "Desarrolladores",
      features: "Funciones",
      whyAstral: "Por qué Astral",
      uadp: "UADP",
      docs: "Docs",
      downloads: "Descargas",
      openMenu: "Abrir menú",
      closeMenu: "Cerrar menú",
      language: "Idioma",
      theme: "Tema",
      themeSystem: "Sistema",
      themeLight: "Claro",
      themeDark: "Oscuro",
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
        name: "tareas",
      },
      {
        name: "notas",
      },
      {
        name: "mensajería",
      },
      {
        name: "genérico",
      },
    ],
    facts: [
      {
        title: "Elige un tipo, obtén la interfaz",
        body: "Un plugin declara lo que es. Un reproductor de música recibe una píldora de reproducción actual y un panel de reproductor con su cola y su biblioteca; los demás tipos funcionan hoy con paneles de acciones genéricos.",
      },
      {
        title: "Contrólalo sin cambiar de app",
        body: "Reproduce, pausa, salta o elige de la cola en Astral mientras el audio sigue sonando en tu app. Cada plugin solo recibe los permisos que aprobaste al emparejarlo.",
      },
      {
        title: "Emparejado, local, con permisos limitados",
        body: "Los plugins hablan con Astral solo en 127.0.0.1. Emparejas cada app con un código de 6 dígitos, su token vive en el llavero del sistema y cada acción queda en un registro de auditoría.",
      },
      {
        title: "Sin SDK que instalar",
        body: "El contrato es HTTP, JSON y eventos enviados por el servidor. La guía del SDK de plugins lo recorre, con un plugin de prueba y una suite de conformidad con la que contrastar.",
      },
    ],
    t: {
      yourLocalAppsInsideAstral: "Tus apps locales, dentro de Astral",
      pluginsLetTheAppsAlready: "Los plugins permiten que las apps que ya se ejecutan en tu ordenador (un reproductor de música, una lista de tareas, tus notas) aparezcan en Astral mientras están abiertas.",
      pluginTypes: "Tipos de plugin",
    },
  },
  productOverview: {
    benefits: [
      {
        title: "Mira lo que ve tu agente.",
        body: "Trabaja en pestañas reales del navegador. Inspecciona la misma página, las mismas peticiones y los mismos errores de consola mientras trabaja tu agente.",
        label: "Descubre el flujo para desarrolladores",
      },
      {
        title: "Quédate con la prueba. No solo con el chat.",
        body: "Guarda pruebas reproducibles en tu repositorio, con capturas e informes por paso. Reprodúcelas sin una llamada al modelo en cada ejecución.",
        label: "Descubre las pruebas guardadas",
      },
      {
        title: "Mantén las credenciales en el llavero.",
        body: "Las pruebas citan una credencial por su nombre. Astral la escribe en los orígenes del proyecto sin pasarle el secreto a tu agente.",
        label: "Mira qué hace diferente a Astral",
      },
    ],
    t: {
      lessHandoffMoreBuilding: "MENOS TRASPASOS. MÁS CONSTRUIR.",
      fromItShouldWorkTo: "De “debería funcionar”<br />a verlo funcionar.",
      aBrowserBuiltForThe: "Un navegador hecho para el ciclo entre tú, tu app y tu agente de programación.",
    },
  },
  provenTests: {
    points: [
      {
        title: "Un informe, no una afirmación",
        body: "Cada ejecución escribe report.html y report.json: una captura por paso con el clic dibujado encima, las peticiones de red, los errores de consola y los grupos de Error Inbox de ese paso, el rendimiento por navegación y un vídeo opcional.",
      },
      {
        title: "▶ Reproducir repite sin tokens",
        body: "Una prueba guardada es un script en .astral/tests, versionado con tu repositorio y vinculado a su ticket. ▶ Reproducir, test_run y el runner de CI ejecutan ese script, no el modelo, así que una reproducción no gasta tokens y ejecuta los mismos pasos cada vez.",
      },
      {
        title: "Colecciones y entornos",
        body: "Agrupa pruebas en colecciones ordenadas y ejecútalas contra local, staging o prod desde .astral/config.json. Las colecciones se ejecutan en orden, en una pestaña visible, y escriben un informe resumen con un enlace a cada prueba.",
      },
      {
        title: "Producción sigue protegida",
        body: "Marca un entorno como protegido y solo podrán ejecutarse allí las pruebas guardadas como readOnly. Los agentes reciben un rechazo claro, las colecciones omiten el resto indicando el motivo y la app pregunta antes de ejecutar nada en él.",
      },
      {
        title: "Historial de un vistazo",
        body: "Cada reproducción se añade a un historial local de ejecuciones, que se queda en este equipo y nunca en el repositorio. El panel Pruebas muestra las últimas ejecuciones por entorno como puntos verdes y rojos; los agentes leen el mismo historial con test_history.",
      },
      {
        title: "Míralo, o deja que el agente pulse Reproducir",
        body: "Por defecto el agente abre la prueba en pausa y tú pulsas ▶ Reproducir: cámara lenta, pausa, paso a paso. Para demos puede iniciar la reproducción por sí mismo y abrir las DevTools en la vista que quiere mostrarte. La ejecución lleva el nombre del agente y tú conservas Pausa, Paso y Detener.",
      },
    ],
    t: {
      savedTestsMacosAndLinux: "Pruebas guardadas · macOS y Linux",
      testsYourAgentsCanProve: "Pruebas que tus agentes pueden demostrar",
      whenAnAgentSaysA: "Cuando un agente dice que un flujo funciona, te entrega la ejecución: lo que hizo en cada paso, lo que respondió la página y una prueba que tú mismo puedes reproducir.",
      oneFileDescribesWhereTests: "Un archivo describe dónde pueden ejecutarse las pruebas",
      environmentsCollectionsAndCredentialsLive: "Los entornos, las colecciones y las credenciales viven en <code class=\"@c14\">.astral/config.json</code>. Allí nunca se escribe un secreto: es una referencia al llavero del sistema, a una variable <code class=\"@c13\">ASTRAL_TEST_*</code> o a un archivo local ignorado por git, y Astral rechaza una contraseña en texto plano.",
      astralConfigJson: ".astral/config.json",
      exampleProjectConfigurationWithA: "Ejemplo de configuración de proyecto con un entorno prod protegido y una colección smoke",
    },
  },
  runInCi: {
    stats: [
      {
        label: "un solo binario, sin navegador incluido",
      },
      {
        label: "arranque del motor",
      },
      {
        label: "por prueba",
      },
      {
        label: "memoria del runner, más el navegador",
      },
    ],
    exitCodes: [
      {
        text: "todas las pruebas seleccionadas pasaron",
      },
      {
        text: "una prueba falló: la app no hizo lo que la prueba espera",
      },
      {
        text: "uso o configuración: prueba, entorno o credencial desconocidos",
      },
      {
        text: "motor: no se encontró un navegador, o no arrancó",
      },
    ],
    t: {
      astralTestHeadlessRunner: "astral-test · runner sin interfaz",
      runThemInCi: "Ejecútalas en CI",
      astralTestRunsTheSame: "<code class=\"@c17\">astral-test</code> ejecuta las mismas pruebas guardadas sin abrir Astral: en GitHub Actions, en GitLab o dentro del ciclo de tu agente. Las mismas colecciones, las mismas reglas de entornos protegidos.",
      measuredOnMacosWithChrome: "Medido en macOS con Chrome contra una app de demostración. No incluye la memoria del propio navegador.",
      dropItIntoAWorkflow: "Añádelo a un workflow",
      githubWorkflowsE2eYml: ".github/workflows/e2e.yml",
      junitForYourCiS: "JUnit para la vista de pruebas de tu CI y un <code class=\"@c11\">report.html</code> por prueba como artefacto. En CI las credenciales salen de secretos <code class=\"@c11\">ASTRAL_TEST_*</code>; el llavero se queda en la app y cada secreto resuelto se oculta en la salida.",
      outputAnAgentCanAct: "Una salida sobre la que un agente puede actuar",
      withReporterJsonOneJson: "Con <code class=\"@c17\">--reporter json</code>, un evento JSON por línea: qué paso falló, qué se esperaba, qué mostró la página, la URL, un extracto del árbol de la página alrededor del objetivo, las peticiones fallidas y los errores de consola.",
      stdoutNdjson: "stdout · NDJSON",
      trimmedFromARealRun: "Recortado de una ejecución real (campos omitidos). Cada línea lleva <code class=\"@c11\">type</code> y <code class=\"@c11\">schemaVersion</code>; <code class=\"@c11\">run_end</code> siempre es la última.",
      exitCodes: "Códigos de salida",
      engineCdp: "--engine cdp",
      googleChromeChromiumOrMicrosoft: "Google Chrome, Chromium o Microsoft Edge que ya tengas en el equipo, o cualquier navegador que hayas iniciado con DevTools (<code class=\"@c13\">--cdp-url</code>). Renderizado completo, capturas y vídeo. No se descarga nada.",
      engineLiteExperimental: "--engine lite <span class=\"@c18\">experimental</span>",
      lightpandaOpensInANew: "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\"> (se abre en una pestaña nueva)</span></a>, si lo instalaste: DOM y JavaScript sin renderizado, árboles de página en lugar de capturas. Aún sin verificar ni medir. Lightpanda es AGPL-3.0; astral-test solo lo inicia como un proceso aparte.",
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: "Dónde se ejecuta",
        astral: "En la pestaña que estás mirando, con un perfil aparte por proyecto",
        classic: "En un navegador aparte, normalmente sin interfaz, iniciado en cada ejecución",
      },
      {
        aspect: "Ver lo que pasó",
        astral: "Míralo en vivo, o pulsa ▶ Reproducir para repetirlo en cámara lenta, paso a paso",
        classic: "Trazas, registros y vídeos que abres después de la ejecución",
      },
      {
        aspect: "Credenciales",
        astral: "Llavero del sistema; Astral las escribe y el agente nunca las ve",
        classic: "A menudo variables de entorno o archivos .env que el proceso de prueba puede leer",
      },
      {
        aspect: "Contexto de depuración",
        astral: "Red, consola, Error Inbox y rendimiento, compartidos con el agente",
        classic: "Lo que recoja la prueba, leído a posteriori",
      },
      {
        aspect: "Lo mejor para",
        astral: "El ciclo diario: tú y tu agente construyendo y revisando un flujo juntos",
        classic: "Suites grandes en CI, ejecutadas en paralelo en varios motores de navegador",
      },
    ],
    t: {
      theSameTabNotA: "La misma pestaña, no una oculta",
      howAstralComparesWithClassic: "Cómo se compara Astral con la automatización clásica sin interfaz.",
      astralComparedWithClassicHeadless: "Astral comparado con la automatización clásica de navegador sin interfaz",
      aspect: "Aspecto",
      astral: "Astral",
      classicHeadlessAutomation: "Automatización clásica sin interfaz",
      astralDoesnTReplaceYour: "Astral no sustituye tu suite de CI. Úsalo donde construyes y revisas flujos con tu agente; las mismas pruebas guardadas pueden ejecutarse después sin interfaz en CI con <a href=\"#ci\" class=\"@c21\">astral-test</a>, junto a las suites que ya tienes.",
    },
  },
  layout: {
    defaultDescription: "Astral es un navegador agéntico impulsado por UADP (Universal Agentic Data Protocol). Un navegador pensado primero para la IA que centraliza todos los servicios que toca tu agente: correo, banca, compras y más. Sin pestañas, sin formularios: solo dile a tu agente lo que necesitas.",
    imageAlt: "Astral — El navegador agéntico",
    keywords: "navegador agéntico, navegador con agente de IA, navegador pensado para la IA, Universal Agentic Data Protocol, UADP, alternativa a Arc, alternativa a Dia, alternativa a Perplexity Comet, navegador agéntico para banca, navegador agéntico para correo, navegador agéntico para compras, navegador de IA, navegador sin pestañas, navegador dirigido por agentes, PerseuSoft Astral",
  },
  downloads: {
    groups: {
      desktop: "Astral para escritorio",
      cli: "astral-test · runner de CI",
      mcp: "Puente MCP",
      editor: "Extensión del editor",
      agent: "Plugin de agente",
      engine: "Motor opcional",
    },
    items: {
      "desktop-macos-arm64": { label: "macOS · Apple Silicon", note: "Compilación pre-alfa sin firmar." },
      "desktop-macos-x64": { label: "macOS · Intel", note: "Compilación pre-alfa sin firmar." },
      "desktop-windows-x64": { label: "Windows 10/11", note: "Las herramientas para desarrolladores están implementadas en Windows (WebView2), pero aún no se han verificado en un equipo real." },
      "desktop-linux-appimage": { label: "Linux · AppImage", note: "Las herramientas para desarrolladores requieren WebKitGTK 2.40 o posterior; verificado en X11, Wayland sin verificar." },
      "desktop-linux-deb": { label: "Linux · Debian/Ubuntu", note: "Las herramientas para desarrolladores requieren WebKitGTK 2.40 o posterior; verificado en X11, Wayland sin verificar." },
      "astral-test-macos-arm64": { label: "astral-test · macOS Apple Silicon", note: "Un solo binario. Usa un Chrome, Chromium o Edge que ya tengas." },
      "astral-test-macos-x64": { label: "astral-test · macOS Intel", note: "Un solo binario. Usa un Chrome, Chromium o Edge que ya tengas." },
      "astral-test-linux-x64": { label: "astral-test · Linux x64", note: "Para runners de CI como el ubuntu-latest de GitHub Actions, que incluyen Chrome." },
      "astral-test-windows-x64": { label: "astral-test · Windows x64", note: "Un solo binario. Usa un Chrome, Chromium o Edge que ya tengas." },
      "astral-mcp": { label: "astral-mcp", note: "Sin descarga aparte: viene dentro de cada instalador de escritorio de Astral." },
      "vscode-marketplace": { label: "Extensión de VS Code · Visual Studio Marketplace", note: "Astral Tests (perseusoft.astral-tests) para VS Code." },
      "vscode-open-vsx": { label: "Extensión de VS Code · Open VSX", note: "La misma extensión para Cursor, Windsurf, Antigravity y VSCodium." },
      "claude-code-plugin": { label: "Plugin de Claude Code", note: "La skill astral-testing: cuándo usar Astral y cómo guardar, ejecutar y leer pruebas." },
      lightpanda: { label: "Lightpanda (motor opcional)", note: "Motor lite experimental para astral-test: DOM y JavaScript sin renderizado. AGPL-3.0, lo instalas tú; Astral nunca lo incluye ni lo descarga." },
    },
    officialRepository: "Repositorio oficial",
    download: "Descargar",
    island: {
      copy: "Copiar",
      copied: "Copiado",
      copyCommand: "Copiar comando: {command}",
      commandCopied: "Comando copiado",
      downloadFor: "Descargar para {label}",
      pickPlatform: "Elige tu plataforma:",
      firstOpenOn: "Primera apertura en {label}",
      everyPlatform: "todas las plataformas",
      comingSoon: "Próximamente",
      whyUnsigned: "Por qué no está firmado, y las notas de cada plataforma ↓",
      released: "Publicado el {date}",
      manifestNotLive: "el manifiesto aún no está activo",
      notes: {
        macos: {
          headline: "macOS marca cada descarga con com.apple.quarantine, así que Gatekeeper rechazará la primera apertura. La compilación está sin firmar, no rota.",
          commandLabel: "Ejecuta esto antes de abrir el .dmg",
          secondary: "¿Ya lo moviste a Aplicaciones?",
        },
        windows: {
          headline: "SmartScreen dirá “Windows protegió su PC”. El instalador no lleva firma de Microsoft, así que Windows no tiene nada con lo que comprobarlo.",
          commandLabel: "En ese diálogo",
          clickPath: "Más información → Ejecutar de todas formas",
        },
        linuxAppimage: {
          headline: "Sin aviso del sistema en Linux. El AppImage solo necesita su bit de ejecución.",
          commandLabel: "Tras descargarlo",
        },
        linuxDeb: {
          headline: "Sin aviso del sistema en Linux. Instala el paquete con dpkg.",
          commandLabel: "Tras descargarlo",
        },
        unknown: {
          headline: "Las compilaciones pre-alfa se distribuyen sin firmar: el Gatekeeper de macOS y el SmartScreen de Windows te avisarán la primera vez que abras Astral. Elige una plataforma abajo y esta nota mostrará el comando exacto.",
        },
      },
    },
  },
};
