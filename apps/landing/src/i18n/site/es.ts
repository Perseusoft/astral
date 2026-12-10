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
            text: "UADP es una especificación de protocolo que permite a los servicios describir y exponer datos estructurados a los agentes de IA como JSON en lugar de HTML, y se localiza en /.well-known/uadp.json. Ofrece a los agentes una alternativa tipada al scraping web.",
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
      astralIsTheAgenticBrowser: "Astral es el navegador agéntico: tú y tus agentes de IA trabajáis en las mismas pestañas reales. Conecta Claude Code, Cursor o cualquier cliente MCP.",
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
        a: "Un navegador agéntico es un navegador donde un agente de IA trabaja a tu lado en las mismas pestañas reales, en lugar de en una sesión oculta. Astral está construido en torno a este modelo: los agentes de programación se conectan por MCP y tú ves cada acción.",
      },
      {
        q: "¿En qué se diferencia un navegador agéntico de un chatbot de IA normal?",
        a: "Un chatbot responde con sus datos de entrenamiento. Un navegador agéntico le da al agente pestañas que abrir, leer y recorrer con clics, de modo que pueda comprobar un flujo o consultar algo en un sitio real mientras tú miras.",
      },
      {
        q: "¿Es seguro un navegador agéntico?",
        a: "Astral es local-first: los marcadores y las contraseñas se quedan en tu dispositivo, y las credenciales y tus propias claves de modelo viven en el llavero del sistema, sin mostrarse nunca al agente. Tú eliges qué pestañas y herramientas puede usar un agente, y cada llamada queda registrada.",
      },
      {
        q: "¿Astral sustituye a mi navegador actual?",
        a: "No. Astral es un navegador complementario para trabajar con agentes de IA, por ejemplo para construir y probar aplicaciones web con un agente de programación. Muestra páginas web normales, así que también puedes usarlo para navegar a diario, y puedes mantener tu navegador actual a su lado.",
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
      anAgenticBrowserReplacesTabs: "Un navegador agéntico es aquel donde los agentes de IA trabajan en las mismas pestañas reales que tú. Mira cómo lo hace Astral con MCP y UADP.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guía principal &middot; Navegación agéntica",
      whatIsAn: "¿Qué es un",
      agenticBrowser: "navegador agéntico?",
      aNewCategoryOfSoftware: "Un navegador donde los agentes de IA trabajan en las mismas pestañas reales que tú, dentro de los permisos que defines y con cada acción visible para ti.",
      howAstralWorks: "Cómo funciona Astral",
      astralSArchitectureHasFour: "Tres cosas definen cómo funciona Astral:",
      whyUadpMatters: "Por qué importa UADP",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> es una especificación de cómo los servicios describen sus datos a los agentes. Sin un contrato compartido, cada agente tiene que aprender cada sitio a su manera.",
      uadpDefines52CanonicalSchema: "UADP define 52 tipos de esquema canónicos en 10 categorías de servicio: publicaciones sociales, transacciones financieras, artículos, eventos de calendario, mensajes, productos y más. Cuando un servicio habla UADP, un agente puede consultarlo con fiabilidad, comparar datos entre servicios y realizar acciones, sin leer una sola línea de HTML.",
      servicesThatDonTYet: "UADP se publica como especificación abierta: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explórala en GitHub</a>.",
      agenticBrowserVsAiChatbot: "Navegador agéntico frente a chatbot de IA",
      thisDistinctionMattersAnAi: "Un chatbot responde con sus datos de entrenamiento dentro de una ventana de chat. Un navegador agéntico le da al agente un navegador real en el que trabajar.",
      anAiFirstBrowserLike: "En Astral, un agente lee y hace clic en pestañas reales que puedes ver, dentro de los permisos que defines, y puedes detenerlo en cualquier momento. El modelo razona; el navegador es donde ocurre el trabajo.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      keepExploring: "Sigue explorando",
      seeAgentDrivenBrowsingIn: "Mira la navegación dirigida por agentes en acción",
      downloadAstralAndAskIts: "Descarga Astral, conecta tu agente de programación y míralo trabajar en tus pestañas.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          title: "Pestañas reales",
          body: "Astral es un navegador de escritorio construido con Tauri y Solid.js. Las páginas se cargan en pestañas reales, y lo que hace un agente ahí es lo que ves.",
        },
        {
          title: "Tu agente se conecta por MCP",
          body: "Claude Code, Cursor, VS Code o cualquier cliente MCP maneja las pestañas que compartes con él, dentro de los permisos que eliges, y cada llamada queda en un registro de auditoría.",
        },
        {
          title: "Modo Browse en el chat",
          body: "Con Browse activado, el chat de Astral puede abrir, leer y hacer clic en una pestaña con tu propia clave de modelo. Pregunta antes de enviar, pagar o borrar nada.",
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
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Los agentes deben trabajar donde puedas verlos.",
        body: "Una sesión de automatización oculta es difícil de creer. Un agente debe actuar en una pestaña real, con sus pasos a la vista, sus permisos fijados por ti y un botón de parada al alcance.",
      },
      {
        title: "Los agentes no deberían hacer scraping de lo que se puede consultar.",
        body: "Hacer scraping de HTML para extraer datos equivale a leer un periódico en voz alta a quien solo quería un dato. Si un servicio puede exponer datos estructurados, debe hacerlo. UADP es ese contrato.",
      },
      {
        title: "Los secretos se quedan fuera del modelo.",
        body: "Las credenciales pertenecen al llavero del sistema. Astral escribe por sí mismo una credencial guardada y la oculta en cada resultado, de modo que el agente puede usar un inicio de sesión sin leerlo nunca.",
      },
      {
        title: "Los agentes necesitan pistas, no suposiciones.",
        body: "ai_hints es un campo de primera clase de UADP: orientación legible por máquina, escrita por los desarrolladores del servicio para los agentes que consumen sus datos. ¿Qué está desactualizado? ¿Qué acciones son habituales? ¿Qué debería priorizar el agente? Son asuntos del protocolo, no un añadido de última hora.",
      },
      {
        title: "Los protocolos abiertos ganan a los jardines cerrados.",
        body: "La web triunfó porque HTTP y HTML eran abiertos. El correo escaló porque SMTP era abierto. UADP es abierto. Cualquier servicio puede implementarlo, cualquier agente puede consumirlo, cualquier desarrollador puede extenderlo. Un protocolo cerrado para el acceso agéntico a los datos repetiría todos los errores que ya cometió la era de las plataformas.",
      },
    ],
    articleJsonLd: {
      headline: "El Manifiesto de la Web Agéntica",
      description: "Cinco tesis sobre cómo deben trabajar los agentes de IA con la web: en pestañas que puedas ver, sobre datos estructurados y con los secretos fuera del modelo.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "El Manifiesto de la Web Agéntica — Astral",
      nineThesesOnWhyThe: "Cinco tesis sobre cómo deben trabajar los agentes de IA con la web: en pestañas que puedas ver, sobre datos estructurados y con los secretos fuera del modelo.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Publicado el 2026-04-17 &middot; PerseuSoft",
      the: "El",
      agenticWebManifesto: "<span class=\"@c6\"> Manifiesto de la Web </span> <br />Agéntica",
      theWebWasDesignedFor: "La web se diseñó para que las personas leyeran HTML. Los agentes merecen algo mejor.",
      theseArenTPredictionsThey: "Esto no son predicciones. Son las restricciones de diseño en torno a las que construimos Astral hoy. La web agéntica no es una función de algún navegador del futuro lejano: es otro tipo de software, construido sobre otras premisas, con otro protocolo en su base.",
      ifYouThinkTheseConstraints: "Si crees que estas restricciones son acertadas, lee la <a href=\"/uadp\" class=\"@c4\">especificación del protocolo UADP</a>, <a href=\"/#download\" class=\"@c7\">descarga Astral</a> y construye sobre él. El protocolo es abierto.",
      perseusoftApril2026: "&mdash; PerseuSoft, abril de 2026",
      readyToBrowseDifferently: "¿Listo para navegar de otra manera?",
      astralIsWhereTheManifesto: "Astral es donde el manifiesto empieza a tomar forma: los agentes trabajan en tus pestañas reales y tú mantienes el control.",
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
        q: "¿Es pública la especificación de UADP?",
        a: "Sí. La especificación de UADP está publicada en GitHub con licencia MIT, así que cualquier servicio puede implementarla sin pagar licencias. Astral en sí es una descarga gratuita y su código fuente no es público.",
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
      uadpIsTheOpenProtocol: "UADP es el protocolo abierto para que los agentes de IA lean datos de servicios como JSON estructurado, no HTML: autodescubrimiento y registro de esquemas.",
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
      whyAgentsNeedAProtocol: "Por qué los agentes necesitan un protocolo",
      theHistoryOfTheWeb: "La historia de la web es una historia de protocolos: HTTP para el transporte, HTML para los documentos, CSS para el estilo. Cada protocolo resolvió un problema de coordinación: dio a editores y navegadores un contrato común para que cada parte pudiera evolucionar por su cuenta.",
      theAgenticWebNeedsThe: "La web agéntica necesita lo mismo. Sin UADP, cada equipo de agentes de IA construye su propia capa de scraping para cada servicio, y esas capas se rompen cada vez que un servicio cambia su diseño. Con UADP, los servicios exponen una API estable, los agentes consumen un esquema con tipos y ambas partes pueden evolucionar por separado.",
      thisIsTheSameBet: "Es la misma apuesta que hizo la web en 1994: estandarizar el protocolo y dejar que el ecosistema crezca encima. UADP es esa apuesta para los agentes. Explora la especificación y la implementación en <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      relatedPages: "Páginas relacionadas",
      talkToAnAgentThat: "Lee la especificación y prueba Astral",
      astralSAgentWorksOn: "Astral incluye un cliente UADP que descubre los manifiestos de los servicios y lee sus tipos de esquema. Lee la especificación y descarga el navegador.",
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
      ],
      list2: [
        {
          label: "¿Qué es un navegador agéntico?",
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
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "¿Astral sustituye a Arc?",
          acceptedAnswer: {
            text: "No directamente. Arc rediseñó cómo navegan las personas; Astral está hecho para que los agentes de IA y tú trabajéis en las mismas pestañas reales. Puedes usar ambos a la vez.",
          },
        },
        {
          name: "¿Puedo usar Astral junto con Arc?",
          acceptedAnswer: {
            text: "Sí. Astral es una aplicación de escritorio nativa con Tauri 2 y se ejecuta junto a Arc, Chrome o cualquier otro navegador. Usa Arc por sus Spaces y su barra de comandos; usa Astral cuando quieras que un agente de IA trabaje en tus pestañas.",
          },
        },
        {
          name: "¿Tiene Astral una interfaz de navegación visual como Arc?",
          acceptedAnswer: {
            text: "Sí. Astral tiene pestañas reales y muestra páginas web normales, con un panel de chat, marcadores y un cajón de DevTools. No tiene los Spaces ni los Easels de Arc.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral frente a Arc: la alternativa agéntica a Arc",
      arcReimaginedBrowsingForHumans: "Arc reinventó la navegación para las personas. Astral es un navegador donde los agentes de IA trabajan en las mismas pestañas que tú. Compáralos.",
      breadcrumb: "Ruta de navegación",
      astral: "Astral",
      vsArc: "frente a Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparativa &middot; Navegador agéntico frente a Arc",
      astralVsArcTheAgentic2: "Astral frente a Arc:<br /> <span class=\"@c6\"> la alternativa agéntica al navegador Arc </span>",
      arcIsGenuinelyBeautifulThe: "Arc es de verdad precioso. The Browser Company fijó un nuevo estándar de cómo puede verse y sentirse un navegador: Spaces, Easels, Little Arc, la barra de comandos. Es la UX de navegador más cuidada en años, y lo decimos sinceramente.",
      astralIsTheNextStep: "Astral plantea otra pregunta: ¿y si tu agente de IA trabajara en las mismas pestañas reales que tú? Los agentes de programación se conectan por MCP y tú ves cada acción, y los servicios pueden describir sus datos a los agentes mediante el <a href=\"/uadp\" class=\"@c3\">protocolo UADP</a> abierto. Descubre qué es un <a href=\"/agentic-browser\" class=\"@c3\">navegador agéntico</a>.",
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
      downloadAstralAndSeeWhat: "Descarga Astral y comprueba cómo es compartir tus pestañas con un agente de IA.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          feature: "Filosofía",
          astral: "Un navegador que compartes con agentes de IA: pestañas reales, con un agente trabajando a tu lado",
          arc: "Navegación preciosa: pestañas, espacios y barra de comandos reinventados",
        },
        {
          feature: "Pestañas",
          astral: "Pestañas reales; tu agente trabaja en las pestañas que compartes con él",
          arc: "Spaces, pestañas fijadas y archivado automático",
        },
        {
          feature: "Integración de IA",
          astral: "Los agentes se conectan por MCP y trabajan en pestañas reales; el modo Browse del chat usa tu propia clave de modelo",
          arc: "Funciones de IA de Arc Max (resúmenes, respuestas a preguntas) como complementos",
        },
        {
          feature: "Privacidad",
          astral: "Local-first: marcadores y contraseñas en tu dispositivo, secretos en el llavero del sistema",
          arc: "Sincronización en la nube a través de los servidores de The Browser Company",
        },
        {
          feature: "Protocolo abierto",
          astral: "Sí: UADP es una especificación abierta que cualquiera puede implementar",
          arc: "Sin protocolo abierto; sincronización y capa de IA propietarias",
        },
      ],
      list2: [
        {
          title: "Quieres que la IA haga más",
          body: "Arc Max añade funciones de IA a un navegador. En Astral, tu propio agente de programación se conecta al navegador y trabaja en las mismas pestañas que ves.",
        },
        {
          title: "Te importa la privacidad",
          body: "Si la sincronización en la nube de Arc alguna vez te pareció una concesión, Astral guarda marcadores y contraseñas en tu dispositivo y los secretos en el llavero del sistema.",
        },
      ],
      list3: [
        {
          q: "¿Astral sustituye a Arc?",
          a: "No directamente. Arc rediseñó cómo navegan las personas; Astral está hecho para que los agentes de IA y tú trabajéis en las mismas pestañas reales. Puedes usar ambos a la vez.",
        },
        {
          q: "¿Puedo usar Astral junto con Arc?",
          a: "Sí. Astral es una aplicación de escritorio nativa con Tauri 2 y se ejecuta junto a Arc, Chrome o cualquier otro navegador. Usa Arc por sus Spaces y su barra de comandos; usa Astral cuando quieras que un agente de IA trabaje en tus pestañas.",
        },
        {
          q: "¿Tiene Astral una interfaz de navegación visual como Arc?",
          a: "Sí. Astral tiene pestañas reales y muestra páginas web normales, con un panel de chat, marcadores y un cajón de DevTools. No tiene los Spaces ni los Easels de Arc.",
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
            text: "No del todo, al menos todavía. Chrome tiene un rico ecosistema de extensiones y es el navegador contra el que se prueban la mayoría de los sitios. Astral es un navegador complementario para trabajar con agentes de IA: construir y probar aplicaciones web con un agente de programación y charlar con la página en la que estás.",
          },
        },
        {
          name: "¿Puedo usar Astral y Chrome a la vez?",
          acceptedAnswer: {
            text: "Por supuesto. Astral se ejecuta como aplicación de escritorio nativa (Tauri 2) junto a cualquier navegador que ya tengas. Usa Chrome para las extensiones y tus cuentas de todos los días; usa Astral cuando quieras que un agente de programación maneje y pruebe tu aplicación en una pestaña que puedas ver.",
          },
        },
        {
          name: "¿Astral admite extensiones de Chrome?",
          acceptedAnswer: {
            text: "No: Astral no ejecuta extensiones de Chrome. Las capacidades se añaden mediante plugins de aplicaciones locales. Si dependes de una extensión concreta, sigue usando Chrome para eso.",
          },
        },
        {
          name: "¿Está Astral disponible en Windows, Mac y Linux?",
          acceptedAnswer: {
            text: "Sí. Astral está construido con Tauri 2 y apunta a macOS, Windows y Linux desde una sola base de código. Los instaladores de escritorio están en pre-alfa, y Windows aún no se ha verificado en una máquina real.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral frente a Chrome: navegador agéntico o tradicional",
      chromeRendersPagesForHumans: "Chrome muestra páginas para personas. Astral deja que los agentes de IA trabajen en las mismas pestañas reales que tú. Compáralos y mira cuándo gana cada uno.",
      breadcrumb: "Ruta de navegación",
      astral: "Astral",
      vsChrome: "frente a Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparativa &middot; Navegador agéntico frente a Chrome",
      astralVsChromeWhyAn2: "Astral frente a Chrome:<br /> <span class=\"@c6\"> por qué un navegador agéntico supera a uno tradicional </span>",
      chromeIsAMasterpieceOf: "Chrome es una obra maestra de ingeniería de motores de renderizado: convierte HTML en bruto en píxeles para ojos humanos. Astral es otro tipo de navegador: pestañas reales que compartes con tus agentes de IA. Los agentes de programación se conectan por MCP y trabajan en las pestañas que ves, y los servicios pueden describir sus datos a los agentes mediante el <a href=\"/uadp\" class=\"@c3\">protocolo UADP</a> abierto.",
      theAgenticBrowserVsChrome: "El debate entre navegador agéntico y Chrome no trata de cuál muestra una página más rápido. Trata de si tu agente trabaja en una sesión de automatización oculta o en las mismas pestañas que ves.",
      sideBySideAgenticBrowser: "Cara a cara: navegador agéntico frente a Chrome",
      feature: "Característica",
      agenticBrowser: "(navegador agéntico)",
      chrome: "Chrome",
      whenChromeStillWins: "Cuándo Chrome sigue ganando",
      astralIsComplementaryToChrome: "Astral complementa a Chrome, no lo sustituye sin más. Seamos sinceros con los límites.",
      whenAstralWins: "Cuándo gana Astral",
      agenticWorkflowsWhereYouWant: "Construir y comprobar aplicaciones web junto con un agente de programación.",
      frequentlyAskedQuestions: "Preguntas frecuentes",
      whatIsAnAgenticBrowser: "¿Qué es un navegador agéntico?",
      aboutUadp: "Sobre UADP",
      astralVsArc: "Astral frente a Arc",
      astralVsDia: "Astral frente a Dia",
      readyToBrowseWithAn: "¿Listo para navegar con un agente?",
      downloadAstralTalkToAn: "Descarga Astral, conecta tu agente de programación y comprueba la diferencia por ti mismo.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          feature: "Interfaz principal",
          astral: "Pestañas reales, más un chat que puede navegar por ti y un servidor MCP para tu agente de programación",
          chrome: "Visual: haces clic, te desplazas y escribes en páginas web",
        },
        {
          feature: "Acceso a datos",
          astral: "Muestra páginas web normales; los servicios que publican UADP también pueden devolver JSON estructurado",
          chrome: "Renderiza HTML; sin capa de datos estructurados",
        },
        {
          feature: "Modelo de privacidad",
          astral: "Local-first: marcadores y contraseñas en tu dispositivo, secretos en el llavero del sistema",
          chrome: "Perfil sincronizado en la nube, cookies, rastreo de terceros",
        },
        {
          feature: "Extensiones",
          astral: "Plugins de aplicaciones locales; no admite extensiones de Chrome",
          chrome: "Rico ecosistema de extensiones (Manifest V3)",
        },
        {
          feature: "Integración de IA",
          astral: "Listo para agentes: un servidor MCP y un modo Browse en el chat",
          chrome: "IA añadida (Gemini Nano, opcional)",
        },
        {
          feature: "Funciona con tu agente",
          astral: "Sí: pensado de extremo a extremo para flujos dirigidos por agentes",
          chrome: "Parcial: los agentes pueden manejarlo por CDP, no de forma nativa",
        },
      ],
      list2: [
        {
          title: "Extensiones de Chrome",
          body: "Astral no ejecuta extensiones de Chrome. Si dependes de una, sigue usando Chrome para eso.",
        },
        {
          title: "Streaming con DRM",
          body: "Los servicios que necesitan DRM Widevine no se reproducen dentro de Astral. Usa Chrome para ellos.",
        },
        {
          title: "DevTools y desarrollo web",
          body: "Las DevTools de Chrome siguen siendo la referencia para depurar el frontend. Si estás construyendo o inspeccionando una página web, Chrome es la herramienta adecuada.",
        },
      ],
      list3: [
        {
          title: "Construir con un agente de programación",
          body: "Conecta Claude Code, Cursor o VS Code por MCP. El agente maneja la pestaña que tienes delante mientras tú miras.",
        },
        {
          title: "Conservar la prueba",
          body: "Convierte un flujo que funciona en una prueba guardada con informes por paso y capturas, y repítela en CI con astral-test.",
        },
        {
          title: "Depurar juntos",
          body: "Red, consola, una Error Inbox y el rendimiento de la página, compartidos con tu agente.",
        },
      ],
      list4: [
        {
          q: "¿Astral sustituye a Chrome?",
          a: "No del todo, al menos todavía. Chrome tiene un rico ecosistema de extensiones y es el navegador contra el que se prueban la mayoría de los sitios. Astral es un navegador complementario para trabajar con agentes de IA: construir y probar aplicaciones web con un agente de programación y charlar con la página en la que estás.",
        },
        {
          q: "¿Puedo usar Astral y Chrome a la vez?",
          a: "Por supuesto. Astral se ejecuta como aplicación de escritorio nativa (Tauri 2) junto a cualquier navegador que ya tengas. Usa Chrome para las extensiones y tus cuentas de todos los días; usa Astral cuando quieras que un agente de programación maneje y pruebe tu aplicación en una pestaña que puedas ver.",
        },
        {
          q: "¿Astral admite extensiones de Chrome?",
          a: "No: Astral no ejecuta extensiones de Chrome. Las capacidades se añaden mediante plugins de aplicaciones locales. Si dependes de una extensión concreta, sigue usando Chrome para eso.",
        },
        {
          q: "¿Está Astral disponible en Windows, Mac y Linux?",
          a: "Sí. Astral está construido con Tauri 2 y apunta a macOS, Windows y Linux desde una sola base de código. Los instaladores de escritorio están en pre-alfa, y Windows aún no se ha verificado en una máquina real.",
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
            text: "Ambos ponen la IA en el centro de la experiencia de navegación. Astral deja que agentes externos como Claude Code se conecten por MCP y trabajen en las mismas pestañas que ves, y sigue UADP, un protocolo abierto para datos estructurados. Las credenciales se quedan en el llavero del sistema. Dia envuelve un navegador convencional en una capa de IA con un enfoque propietario.",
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
            text: "Local-first significa que tus marcadores, contraseñas y pruebas guardadas viven en tu dispositivo, y los secretos, como las credenciales y tus propias claves de modelo, se quedan en el llavero del sistema. Astral todavía no sincroniza entre dispositivos.",
          },
        },
        {
          name: "¿Puede Astral acceder a servicios que no admiten UADP?",
          acceptedAnswer: {
            text: "Sí. Astral muestra páginas web normales en pestañas reales, así que puedes visitar cualquier sitio. Los servicios que hablan UADP además devuelven datos estructurados que los agentes leen directamente.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral frente a Dia: navegador agéntico de protocolo abierto",
      diaIsTheBrowserCompany: "Dia es el navegador con IA de The Browser Company. Astral es un navegador agéntico local-first con agentes de IA en tus pestañas. Compara enfoques.",
      breadcrumb: "Ruta de navegación",
      astral: "Astral",
      vsDia: "frente a Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparativa &middot; Astral frente al navegador Dia",
      astralVsDiaAnOpen2: "Astral frente a Dia:<br /> <span class=\"@c6\"> una alternativa de navegador agéntico con protocolo abierto </span>",
      diaIsTheBrowserCompany2: "Dia es la respuesta de The Browser Company al momento de los navegadores con IA, y es interesante. Tomar la herencia de Arc y añadir una experiencia nativa de IA sobre un motor de navegador es un enfoque razonable. Respetamos la ambición.",
      astralStartsFromADifferent: "Astral parte de otra premisa: tu agente de IA debe trabajar en las mismas pestañas reales que tú, con tu mirada encima. Los agentes de programación se conectan por MCP, y los servicios pueden describir sus datos a los agentes mediante un protocolo abierto llamado <a href=\"/uadp\" class=\"@c3\">UADP</a>. Local-first y hecho para la <a href=\"/agentic-browser\" class=\"@c3\">web agéntica</a>.",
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
      experienceWhatLocalFirstOpen: "Prueba una navegación local-first donde tu agente de IA trabaja en las mismas pestañas que tú. Descarga gratuita, sin cuenta.",
      downloadAstral: "Descargar Astral",
    },
    data: {
      list1: [
        {
          feature: "Modelo",
          astral: "Pestañas de navegador reales compartidas con agentes de IA por MCP",
          dia: "Navegador aumentado con IA: motor de navegador con una capa de IA encima",
        },
        {
          feature: "Protocolo",
          astral: "UADP abierto: JSON estructurado, autodetección mediante /.well-known/uadp.json",
          dia: "Capa de IA propietaria sobre HTTP / HTML estándar",
        },
        {
          feature: "Privacidad / local primero",
          astral: "Local-first: marcadores y contraseñas en una base de datos local, secretos en el llavero del sistema",
          dia: "Funciones de IA respaldadas por la nube; datos procesados en el servidor",
        },
        {
          feature: "Acceso de agentes",
          astral: "Un servidor MCP: Claude Code, Cursor, VS Code o cualquier cliente MCP maneja pestañas y ejecuta pruebas",
          dia: "Una barra lateral de IA dentro del navegador",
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
          title: "Agentes en tus pestañas reales",
          body: "Conecta Claude Code, Cursor, VS Code o cualquier cliente MCP. El agente maneja la pestaña que estás mirando, dentro de los permisos que defines, y cada llamada queda registrada.",
        },
        {
          title: "Los secretos se quedan en local",
          body: "Las credenciales y tus propias claves de modelo viven en el llavero del sistema. Las pruebas nombran una credencial y Astral la escribe, así que el agente nunca la ve.",
        },
      ],
      list3: [
        {
          q: "¿En qué se diferencia Astral de Dia?",
          a: "Ambos ponen la IA en el centro de la experiencia de navegación. Astral deja que agentes externos como Claude Code se conecten por MCP y trabajen en las mismas pestañas que ves, y sigue UADP, un protocolo abierto para datos estructurados. Las credenciales se quedan en el llavero del sistema. Dia envuelve un navegador convencional en una capa de IA con un enfoque propietario.",
        },
        {
          q: "¿Se puede ver el código de Astral?",
          a: "No. Astral es una descarga gratuita, pero su código fuente no es público. Lo abierto es el protocolo: la especificación de UADP está publicada en GitHub con la licencia MIT, de modo que cualquier servicio puede implementarla y cualquier agente puede consumirla. Creemos que los protocolos abiertos son esenciales para una web agéntica.",
        },
        {
          q: "¿Qué significa local primero para Astral?",
          a: "Local-first significa que tus marcadores, contraseñas y pruebas guardadas viven en tu dispositivo, y los secretos, como las credenciales y tus propias claves de modelo, se quedan en el llavero del sistema. Astral todavía no sincroniza entre dispositivos.",
        },
        {
          q: "¿Puede Astral acceder a servicios que no admiten UADP?",
          a: "Sí. Astral muestra páginas web normales en pestañas reales, así que puedes visitar cualquier sitio. Los servicios que hablan UADP además devuelven datos estructurados que los agentes leen directamente.",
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
    defaultDescription: "Astral es un navegador agéntico: los agentes de IA y tú trabajáis en las mismas pestañas reales. Conecta Claude Code, Cursor o cualquier cliente MCP, guarda pruebas reproducibles y mantén las credenciales en tu llavero.",
    imageAlt: "Astral — El navegador agéntico",
    breadcrumbHome: "Inicio",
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
