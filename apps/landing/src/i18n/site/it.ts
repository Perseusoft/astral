import type { SiteOverride } from "./types";

/** Site texts for locale `it`. Rules in `./README.md`. */
export const it: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Cos’è Astral e in cosa si differenzia da Chrome o Arc?",
          acceptedAnswer: {
            text: "Astral è il browser agentico per l’era agentica: gli agenti IA e tu lavorate nelle stesse schede reali del browser. Gli agenti di programmazione si collegano via MCP per pilotare e testare le pagine che costruisci mentre guardi, e gli agenti di Astral usano UADP (Universal Agentic Data Protocol) per raggiungere i servizi tramite dati strutturati invece che HTML.",
          },
        },
        {
          name: "Cos’è UADP (Universal Agentic Data Protocol)?",
          acceptedAnswer: {
            text: "UADP è una specifica di protocollo che permette ai servizi di descrivere ed esporre dati strutturati agli agenti IA come JSON anziché HTML, individuata tramite /.well-known/uadp.json. Offre agli agenti un’alternativa tipizzata al web scraping.",
          },
        },
        {
          name: "Claude Code, Cursor o altri client MCP possono usare Astral?",
          acceptedAnswer: {
            text: "Sì, verificato su macOS e Linux (implementato ma non ancora verificato su Windows). Astral è un server MCP: collega Claude Code, Cursor, VS Code o qualsiasi client MCP con la configurazione in un clic in Impostazioni > Sviluppatore. Gli agenti pilotano schede reali, eseguono test con report per passaggio, screenshot e, su macOS, video, salvano test riproducibili in .astral/tests collegati ai ticket e leggono rete, console, errori e prestazioni. Le credenziali arrivano dal portachiavi del sistema e non vengono mai mostrate all’agente.",
          },
        },
        {
          name: "Astral è gratuito?",
          acceptedAnswer: {
            text: "Sì. Astral si scarica gratuitamente. Funziona in locale su Windows, macOS e Linux grazie a Tauri. Le credenziali restano nel portachiavi del sistema. I servizi collegati e i provider di IA elaborano le richieste che invii loro.",
          },
        },
        {
          name: "Come si confronta Astral con Perplexity Comet o con il browser Dia?",
          acceptedAnswer: {
            text: "Comet e Dia aggiungono un assistente IA a un browser tradizionale. Astral è costruito attorno agli agenti: gli agenti di programmazione esterni si collegano via MCP e lavorano nelle stesse schede che vedi tu, con permessi, consenso e un registro di controllo, e i servizi che parlano UADP restituiscono dati strutturati che Astral mostra come componenti di interfaccia adattivi invece che HTML.",
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: "Astral — Il tuo agente IA, nelle tue schede reali",
      astralIsTheAgenticBrowser: "Astral è il browser agentico: tu e gli agenti IA lavorate nelle stesse schede reali. Collega Claude Code, Cursor o qualsiasi client MCP.",
      skipToContent: "Vai al contenuto",
      yourDevelopmentLoop: "IL TUO CICLO DI SVILUPPO",
      connectBuildVerifyRepeat: "Collega. Costruisci. Verifica. Ripeti.",
      startWithTheWorkflowYou: "Parti dal flusso che ti serve. Apri i dettagli quando sei pronto.",
      connectYourCodingAgent: "Collega il tuo agente di programmazione",
      realTabsSharedDevtoolsAnd: "Schede reali, DevTools condivisi e accesso controllato",
      turnAWorkingFlowInto: "Trasforma un flusso che funziona in un test riutilizzabile",
      stepReportsScreenshotsAndTests: "Report per passaggio, screenshot e test salvati nel tuo repository",
      takeTheSameTestsInto: "Porta gli stessi test in CI",
      exploreTheRunnerAndIts: "Scopri il runner e la sua disponibilità attuale",
      beyondTheDevelopmentLoop: "OLTRE IL CICLO DI SVILUPPO",
      stillYourEverydayBrowser: "Sempre il tuo browser di tutti i giorni.",
      chatWithPagesKeepYour: "Chatta con le pagine, tieni i segnalibri a portata di mano e porta le app locali nel tuo spazio di lavoro.",
      browseChatAndInspect: "Naviga, chatta e ispeziona",
      pageContextAndDevtoolsFor: "Contesto della pagina e DevTools per te e il tuo agente",
      makeTheWorkspaceYours: "Rendi tuo lo spazio di lavoro",
      bookmarksAndLocalAppPlugins: "Segnalibri e plugin per app locali",
      meetUadpAstralSStructured: "<strong>Scopri UADP, il protocollo di dati strutturati di Astral.</strong><br />Guarda come gli agenti lavorano con i servizi collegati.",
      aFewMoreThings: "ALTRE COSE DA SAPERE",
      beforeYouGetStarted: "Prima di iniziare.",
      exploreTheUadpPlayground: "Esplora l’UADP Playground ↗",
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: "Cos’è un browser agentico?",
        a: "Un browser agentico è un browser in cui un agente IA lavora accanto a te nelle stesse schede reali, invece che in una sessione nascosta. Astral è costruito attorno a questo modello: gli agenti di programmazione si collegano via MCP e tu vedi ogni azione.",
      },
      {
        q: "In cosa un browser agentico è diverso da un normale chatbot IA?",
        a: "Un chatbot risponde dai suoi dati di addestramento. Un browser agentico dà all’agente schede da aprire, leggere e percorrere con i clic, così può verificare un flusso o cercare qualcosa su un sito reale mentre tu guardi.",
      },
      {
        q: "Un browser agentico è sicuro?",
        a: "Astral è local-first: segnalibri e password restano sul tuo dispositivo, e le credenziali e le tue chiavi del modello stanno nel portachiavi del sistema, mai mostrate all’agente. Scegli tu quali schede e strumenti può usare un agente, e ogni chiamata viene registrata.",
      },
      {
        q: "Astral sostituisce il mio browser attuale?",
        a: "No. Astral è un browser complementare per lavorare con gli agenti IA, per esempio per costruire e testare app web con un agente di programmazione. Mostra normali pagine web, quindi puoi usarlo anche per la navigazione di tutti i giorni, e tenere accanto il tuo browser attuale.",
      },
      {
        q: "Cos’è UADP e perché un browser agentico ne ha bisogno?",
        a: "UADP (Universal Agentic Data Protocol) è il protocollo JSON strutturato che permette ai servizi di esporre i dati in un formato che gli agenti leggono direttamente. Senza un protocollo come UADP, gli agenti devono fare scraping dell’HTML: fragile, lento e facile da rompere. UADP offre agli agenti un’interfaccia affidabile e tipizzata.",
      },
      {
        q: "Quando sarà disponibile Astral?",
        a: "Astral è attualmente in pre-alpha. Il lavoro sull’architettura e sul protocollo di base è in corso. Le versioni desktop per macOS, Windows e Linux sono disponibili nella sezione download.",
      },
    ],
    t: {
      whatIsAnAgenticBrowser: "Cos’è un browser agentico? — Astral",
      anAgenticBrowserReplacesTabs: "Un browser agentico è un browser in cui gli agenti IA lavorano nelle stesse schede reali che usi tu. Scopri come lo fa Astral con MCP e UADP.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guida principale &middot; Navigazione agentica",
      whatIsAn: "Cos’è un",
      agenticBrowser: "browser agentico?",
      aNewCategoryOfSoftware: "Un browser in cui gli agenti IA lavorano nelle stesse schede reali che usi tu, entro i permessi che imposti, con ogni azione visibile a te.",
      howAstralWorks: "Come funziona Astral",
      astralSArchitectureHasFour: "Tre cose definiscono come funziona Astral:",
      whyUadpMatters: "Perché UADP conta",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> è una specifica di come i servizi descrivono i propri dati agli agenti. Senza un contratto condiviso, ogni agente deve imparare ogni sito a modo suo.",
      uadpDefines52CanonicalSchema: "UADP definisce 52 tipi di schema canonici in 10 categorie di servizi: post social, transazioni finanziarie, articoli, eventi di calendario, messaggi, prodotti e altro. Quando un servizio parla UADP, un agente può interrogarlo in modo affidabile, confrontare i dati tra servizi e compiere azioni, senza leggere una sola riga di HTML.",
      servicesThatDonTYet: "UADP è pubblicato come specifica aperta: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">scoprila su GitHub</a>.",
      agenticBrowserVsAiChatbot: "Browser agentico e chatbot IA",
      thisDistinctionMattersAnAi: "Un chatbot risponde dai suoi dati di addestramento dentro una finestra di chat. Un browser agentico dà all’agente un vero browser in cui lavorare.",
      anAiFirstBrowserLike: "In Astral, un agente legge e clicca in schede reali che puoi vedere, entro i permessi che imposti, e puoi fermarlo in qualsiasi momento. Il modello ragiona; il browser è il luogo in cui avviene il lavoro.",
      frequentlyAskedQuestions: "Domande frequenti",
      keepExploring: "Continua a esplorare",
      seeAgentDrivenBrowsingIn: "Guarda la navigazione guidata dagli agenti in azione",
      downloadAstralAndAskIts: "Scarica Astral, collega il tuo agente di programmazione e guardalo lavorare nelle tue schede.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          title: "Schede reali",
          body: "Astral è un browser desktop costruito con Tauri e Solid.js. Le pagine si caricano in schede reali, e ciò che un agente fa lì è ciò che vedi.",
        },
        {
          title: "Il tuo agente si collega via MCP",
          body: "Claude Code, Cursor, VS Code o qualsiasi client MCP pilota le schede che condividi con lui, entro i permessi che scegli, e ogni chiamata finisce in un registro di audit.",
        },
        {
          title: "Modalità Browse nella chat",
          body: "Con Browse attivo, la chat di Astral può aprire, leggere e cliccare in una scheda con la tua chiave del modello. Chiede conferma prima di inviare, pagare o eliminare qualcosa.",
        },
      ],
      list2: [
        {
          label: "Cos’è UADP?",
        },
        {
          label: "Astral contro Chrome",
        },
        {
          label: "Astral contro Arc",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Gli agenti devono lavorare dove puoi vederli.",
        body: "Una sessione di automazione nascosta è difficile da fidarsi. Un agente deve agire in una scheda reale, con i passaggi visibili, i permessi decisi da te e un pulsante di arresto a portata di mano.",
      },
      {
        title: "Gli agenti non dovrebbero fare scraping di ciò che si può interrogare.",
        body: "Fare scraping dell’HTML per estrarre dati equivale a leggere un giornale ad alta voce a chi voleva una sola informazione. Se un servizio può esporre dati strutturati, deve farlo. UADP è quel contratto.",
      },
      {
        title: "I segreti restano fuori dal modello.",
        body: "Le credenziali appartengono al portachiavi del sistema. Astral digita da sé una credenziale salvata e la maschera in ogni risultato, così l’agente può usare un accesso senza mai leggerlo.",
      },
      {
        title: "Gli agenti hanno bisogno di indizi, non di congetture.",
        body: "ai_hints è un campo UADP di prima classe: indicazioni leggibili dalle macchine, scritte dagli sviluppatori del servizio per gli agenti che ne consumano i dati. Cosa è obsoleto? Quali azioni sono comuni? Cosa dovrebbe privilegiare l’agente? Sono questioni di protocollo, non ripensamenti.",
      },
      {
        title: "I protocolli aperti battono i giardini recintati.",
        body: "Il web ha vinto perché HTTP e HTML erano aperti. La posta ha scalato perché SMTP era aperto. UADP è aperto. Qualsiasi servizio può implementarlo, qualsiasi agente può consumarlo, qualsiasi sviluppatore può estenderlo. Un protocollo chiuso per l’accesso agentico ai dati ripeterebbe tutti gli errori che l’era delle piattaforme ha già fatto.",
      },
    ],
    articleJsonLd: {
      headline: "Il Manifesto del web agentico",
      description: "Cinque tesi su come gli agenti IA dovrebbero lavorare con il web: in schede visibili, su dati strutturati, con i segreti fuori dal modello.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "Il Manifesto del web agentico — Astral",
      nineThesesOnWhyThe: "Cinque tesi su come gli agenti IA dovrebbero lavorare con il web: in schede visibili, su dati strutturati, con i segreti fuori dal modello.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Pubblicato il 2026-04-17 &middot; PerseuSoft",
      the: "Il",
      agenticWebManifesto: "<span class=\"@c6\"> Manifesto del web </span> <br />agentico",
      theWebWasDesignedFor: "Il web è stato progettato perché le persone leggessero HTML. Gli agenti meritano di meglio.",
      theseArenTPredictionsThey: "Queste non sono previsioni. Sono i vincoli di progetto attorno ai quali costruiamo Astral oggi. Il web agentico non è una funzione di qualche browser di un futuro lontano: è un altro tipo di software, costruito su altre premesse, con un altro protocollo alla base.",
      ifYouThinkTheseConstraints: "Se pensi che questi vincoli siano giusti, leggi la <a href=\"/uadp\" class=\"@c4\">specifica del protocollo UADP</a>, <a href=\"/#download\" class=\"@c7\">scarica Astral</a> e costruisci sopra di esso. Il protocollo è aperto.",
      perseusoftApril2026: "&mdash; PerseuSoft, aprile 2026",
      readyToBrowseDifferently: "Pronto a navigare in modo diverso?",
      astralIsWhereTheManifesto: "In Astral il manifesto comincia a prendere forma: gli agenti lavorano nelle tue schede reali e tu mantieni il controllo.",
      downloadAstral: "Scarica Astral",
      readTheUadpSpec: "Leggi la specifica UADP",
    },
  },
  uadp: {
    faqItems: [
      {
        q: "Cos’è UADP?",
        a: "UADP (Universal Agentic Data Protocol) è un protocollo aperto che permette ai servizi di esporre i propri dati come JSON strutturato invece che HTML. Gli agenti IA interrogano direttamente gli endpoint UADP e ricevono oggetti tipizzati su cui possono ragionare e agire, senza alcuna analisi dell’HTML.",
      },
      {
        q: "Come funziona l’autoscoperta di UADP?",
        a: "Un servizio pubblica un manifesto in /.well-known/uadp.json che descrive i suoi endpoint, i tipi di schema supportati e i requisiti di autenticazione. Il client UADP di Astral recupera il manifesto al primo contatto e lo memorizza nella cache. Da quel momento l’agente sa esattamente quali dati può fornire il servizio.",
      },
      {
        q: "La specifica UADP è pubblica?",
        a: "Sì. La specifica UADP è pubblicata su GitHub con licenza MIT, quindi qualsiasi servizio può implementarla senza costi di licenza. Astral in sé è un download gratuito e il suo codice sorgente non è pubblico.",
      },
    ],
    serviceCategories: [
      {
        name: "Social",
      },
      {
        name: "Finanza",
      },
      {
        name: "Commercio",
      },
      {
        name: "Calendario",
      },
      {
        name: "Messaggistica",
      },
      {
        name: "Contenuti",
      },
      {
        name: "Musica",
      },
      {
        name: "Mappe",
      },
      {
        name: "Cibo",
      },
      {
        name: "Email",
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: "UADP — Universal Agentic Data Protocol",
      uadpIsTheOpenProtocol: "UADP è il protocollo aperto che permette agli agenti IA di leggere i dati dei servizi come JSON strutturato anziché HTML: autodiscovery e un registro di schemi.",
      openProtocolAgentReadableWeb: "<span class=\"@c8\"></span> Protocollo aperto &middot; Web leggibile dagli agenti",
      uadp: "UADP",
      universalAgenticDataProtocol: "Universal Agentic Data Protocol",
      aProtocolThatGivesAi: "Un protocollo che dà agli agenti IA un accesso diretto e strutturato ai dati di un servizio: niente scraping dell’HTML, niente automazione del browser, niente congetture. Solo JSON tipizzato su cui gli agenti possono ragionare.",
      viewOnGithub: "Vedi su GitHub",
      whatIsAnAgenticBrowser: "Cos’è un browser agentico? &rarr;",
      theProblemWithHtmlFor: "Il problema dell’HTML per gli agenti",
      everyWebsiteOnTheInternet: "Ogni sito web di internet è stato costruito per occhi umani. I dati che ti interessano davvero — il tuo saldo, la tua casella di posta, lo stato del tuo ordine — sono sepolti in template HTML, componenti React e JavaScript che gira solo in un runtime di browser. Gli agenti non possono sfruttare niente di tutto questo in modo efficiente.",
      theCurrentStateOfThe: "Lo stato dell’arte attuale è l’automazione del browser: gli agenti avviano un’istanza di Chromium, vanno a un URL, aspettano che JavaScript renderizzi, analizzano il DOM e sperano che il layout non sia cambiato dall’ultima volta che qualcuno ha aggiornato l’adattatore. È lento, è fragile e fallisce in silenzio.",
      uadpSolvesThisAtThe: "UADP risolve il problema a livello di protocollo. Invece di far leggere pagine agli agenti, i servizi espongono dati. Invece di fare scraping, gli agenti interrogano. Invece di un’analisi che dipende dal layout, gli agenti ricevono oggetti di schema tipizzati.",
      uadpIn60Seconds: "UADP in 60 secondi",
      whatTheProtocolDefines: "Cosa definisce il protocollo",
      autodiscoveryWellKnownUadpJson: "Autoscoperta — <code class=\"@c9\">/.well-known/uadp.json</code>",
      anyServiceThatSupportsUadp: "Ogni servizio che supporta UADP pubblica un manifesto in un percorso noto. Astral lo recupera al primo contatto. Non serve alcuna configurazione manuale.",
      schemaRegistry10Categories52: "Registro degli schemi — 10 categorie, 52 tipi",
      everyUadpObjectCarriesGuaranteed: "Ogni oggetto UADP porta campi di base garantiti: <code class=\"@c10\">uadp_type</code>, <code class=\"@c10\">id</code>, <code class=\"@c10\">ts</code>, <code class=\"@c10\">label</code>, <code class=\"@c10\">ext</code>. I campi specifici di ogni servizio stanno negli spazi dei nomi <code class=\"@c10\">ext.*</code>.",
      aiHintsContextForAgents: "ai_hints — contesto per gli agenti, non per gli utenti",
      uadpManifestsAndResponsesInclude: "I manifesti e le risposte UADP includono un campo <code class=\"@c10\">ai_hints</code>: indicazioni libere scritte per l’agente e non mostrate all’utente. Gli indizi descrivono come paginare, quali azioni sono comuni, quali dati sono obsoleti e cosa dovrebbe privilegiare l’agente.",
      whyAgentsNeedAProtocol: "Perché gli agenti hanno bisogno di un protocollo",
      theHistoryOfTheWeb: "La storia del web è una storia di protocolli: HTTP per il trasporto, HTML per i documenti, CSS per lo stile. Ogni protocollo ha risolto un problema di coordinamento: ha dato a editori e browser un contratto comune, così ciascuno poteva evolvere in modo indipendente.",
      theAgenticWebNeedsThe: "Il web agentico ha bisogno della stessa cosa. Senza UADP, ogni team di agenti IA costruisce il proprio livello di scraping per ogni servizio, e quei livelli si rompono ogni volta che un servizio cambia layout. Con UADP, i servizi espongono un’API stabile, gli agenti consumano uno schema tipizzato ed entrambe le parti possono evolvere in modo indipendente.",
      thisIsTheSameBet: "È la stessa scommessa fatta dal web nel 1994: standardizzare il protocollo e lasciare che l’ecosistema cresca sopra. UADP è quella scommessa per gli agenti. Esplora la specifica e l’implementazione su <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Domande frequenti",
      relatedPages: "Pagine correlate",
      talkToAnAgentThat: "Leggi la specifica, poi prova Astral",
      astralSAgentWorksOn: "Astral include un client UADP che scopre i manifesti dei servizi e ne legge i tipi di schema. Leggi la specifica, poi scarica il browser.",
      downloadAstral: "Scarica Astral",
      readTheSpec: "Leggi la specifica",
    },
    data: {
      list1: [
        {
          title: "Autoscoperta",
          body: "Un servizio pubblica /.well-known/uadp.json. Astral lo trova, analizza il manifesto e sa quali dati sono disponibili, prima ancora che l’agente chieda qualcosa.",
        },
        {
          title: "Schema tipizzato",
          body: "52 tipi canonici in 10 categorie. Ogni uadp:transaction ha gli stessi campi garantiti. Gli agenti non si adattano a ogni servizio: leggono lo schema.",
        },
      ],
      list2: [
        {
          label: "Cos’è un browser agentico?",
        },
        {
          label: "Il Manifesto del web agentico",
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: "Pagina non trovata | Astral",
      thisPageDoesNotExist: "Questa pagina non esiste.",
      nothingHere: "Qui non c’è niente.",
      thePageYouAskedFor: "La pagina che cerchi non esiste o è stata spostata.",
      backToTheHomePage: "Torna alla home page",
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral sostituisce Arc?",
          acceptedAnswer: {
            text: "Non direttamente. Arc ha riprogettato il modo in cui le persone navigano; Astral è fatto perché gli agenti IA e tu lavoriate nelle stesse schede reali. Puoi usarli entrambi affiancati.",
          },
        },
        {
          name: "Posso usare Astral insieme ad Arc?",
          acceptedAnswer: {
            text: "Sì. Astral è un’applicazione desktop nativa Tauri 2 e funziona accanto ad Arc, Chrome o qualsiasi altro browser. Usa Arc per i suoi Spaces e la barra dei comandi; usa Astral quando vuoi che un agente IA lavori nelle tue schede.",
          },
        },
        {
          name: "Astral ha un’interfaccia di navigazione visiva come Arc?",
          acceptedAnswer: {
            text: "Sì. Astral ha schede reali e mostra normali pagine web, con un pannello chat, segnalibri e un cassetto DevTools. Non ha gli Spaces né gli Easels di Arc.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral contro Arc: l’alternativa agentica al browser Arc",
      arcReimaginedBrowsingForHumans: "Arc ha reinventato la navigazione per le persone. Astral è un browser in cui gli agenti IA lavorano nelle stesse schede che usi tu. Confrontali.",
      breadcrumb: "Percorso di navigazione",
      astral: "Astral",
      vsArc: "contro Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Confronto &middot; Browser agentico contro Arc",
      astralVsArcTheAgentic2: "Astral contro Arc:<br /> <span class=\"@c6\"> l’alternativa agentica al browser Arc </span>",
      arcIsGenuinelyBeautifulThe: "Arc è davvero bello. The Browser Company ha fissato un nuovo standard su come un browser può apparire e sentirsi: Spaces, Easels, Little Arc, la barra dei comandi. È l’UX di browser più curata degli ultimi anni, e lo diciamo con sincerità.",
      astralIsTheNextStep: "Astral pone un’altra domanda: e se il tuo agente IA lavorasse nelle stesse schede reali che usi tu? Gli agenti di programmazione si collegano via MCP e vedi ogni azione, e i servizi possono descrivere i propri dati agli agenti tramite il <a href=\"/uadp\" class=\"@c3\">protocollo UADP</a> aperto. Scopri cos’è un <a href=\"/agentic-browser\" class=\"@c3\">browser agentico</a>.",
      sideBySideAgenticAlternative: "Faccia a faccia: l’alternativa agentica e il browser Arc",
      dimension: "Dimensione",
      agentic: "(agentico)",
      arc: "Arc",
      ifYouLovedArcYou: "Se amavi Arc, amerai Astral",
      arcUsersTendToShare: "Gli utenti di Arc tendono a condividere una certa attitudine: vogliono che il computer lavori in modo intelligente, non che si limiti a mostrare pagine. Astral porta quell’istinto alla sua conclusione logica.",
      frequentlyAskedQuestions: "Domande frequenti",
      whatIsAnAgenticBrowser: "Cos’è un browser agentico?",
      aboutUadp: "Informazioni su UADP",
      astralVsChrome: "Astral contro Chrome",
      astralVsDia: "Astral contro Dia",
      takeTheNextStepBeyond: "Fai il passo successivo oltre Arc",
      downloadAstralAndSeeWhat: "Scarica Astral e scopri com’è condividere le tue schede con un agente IA.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          feature: "Filosofia",
          astral: "Un browser che condividi con gli agenti IA: schede reali, con un agente che lavora accanto a te",
          arc: "Navigazione curata — schede, spazi e barra dei comandi reinventati",
        },
        {
          feature: "Schede",
          astral: "Schede reali; il tuo agente lavora nelle schede che condividi con lui",
          arc: "Spaces, schede fissate e archiviazione automatica",
        },
        {
          feature: "Integrazione dell’IA",
          astral: "Gli agenti si collegano via MCP e lavorano in schede reali; la modalità Browse della chat usa la tua chiave del modello",
          arc: "Funzioni IA di Arc Max (riassunti, risposte alle domande) come componenti aggiuntivi",
        },
        {
          feature: "Privacy",
          astral: "Local-first: segnalibri e password sul tuo dispositivo, segreti nel portachiavi del sistema",
          arc: "Sincronizzazione cloud tramite i server di The Browser Company",
        },
        {
          feature: "Protocollo aperto",
          astral: "Sì — UADP è una specifica aperta che chiunque può implementare",
          arc: "Nessun protocollo aperto; sincronizzazione e livello IA proprietari",
        },
      ],
      list2: [
        {
          title: "Vuoi che l’IA faccia di più",
          body: "Arc Max aggiunge funzioni di IA a un browser. In Astral, il tuo agente di programmazione si collega al browser e lavora nelle stesse schede che vedi.",
        },
        {
          title: "Ti importa della privacy",
          body: "Se la sincronizzazione cloud di Arc ti è mai sembrata un compromesso, Astral tiene segnalibri e password sul tuo dispositivo e i segreti nel portachiavi del sistema.",
        },
      ],
      list3: [
        {
          q: "Astral sostituisce Arc?",
          a: "Non direttamente. Arc ha riprogettato il modo in cui le persone navigano; Astral è fatto perché gli agenti IA e tu lavoriate nelle stesse schede reali. Puoi usarli entrambi affiancati.",
        },
        {
          q: "Posso usare Astral insieme ad Arc?",
          a: "Sì. Astral è un’applicazione desktop nativa Tauri 2 e funziona accanto ad Arc, Chrome o qualsiasi altro browser. Usa Arc per i suoi Spaces e la barra dei comandi; usa Astral quando vuoi che un agente IA lavori nelle tue schede.",
        },
        {
          q: "Astral ha un’interfaccia di navigazione visiva come Arc?",
          a: "Sì. Astral ha schede reali e mostra normali pagine web, con un pannello chat, segnalibri e un cassetto DevTools. Non ha gli Spaces né gli Easels di Arc.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral sostituisce Chrome?",
          acceptedAnswer: {
            text: "Non del tutto, almeno non ancora. Chrome ha un ricco ecosistema di estensioni ed è il browser su cui vengono testati la maggior parte dei siti. Astral è un browser complementare per lavorare con gli agenti IA: costruire e testare app web con un agente di programmazione e chattare con la pagina in cui ti trovi.",
          },
        },
        {
          name: "Posso usare Astral e Chrome contemporaneamente?",
          acceptedAnswer: {
            text: "Assolutamente. Astral funziona come app desktop nativa (Tauri 2) accanto a qualsiasi browser tu abbia già. Usa Chrome per le estensioni e i tuoi account di tutti i giorni; usa Astral quando vuoi che un agente di programmazione guidi e testi la tua app in una scheda che puoi osservare.",
          },
        },
        {
          name: "Astral supporta le estensioni di Chrome?",
          acceptedAnswer: {
            text: "No — Astral non esegue le estensioni di Chrome. Le funzionalità si aggiungono tramite plugin per app locali. Se dipendi da una specifica estensione, continua a usare Chrome per quella.",
          },
        },
        {
          name: "Astral è disponibile su Windows, Mac e Linux?",
          acceptedAnswer: {
            text: "Sì. Astral è costruito con Tauri 2 e punta a macOS, Windows e Linux da un’unica base di codice. Gli installer desktop sono in pre-alpha, e Windows non è ancora stato verificato su una macchina reale.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral vs Chrome: browser agentico o tradizionale",
      chromeRendersPagesForHumans: "Chrome mostra le pagine per le persone. Astral lascia che gli agenti IA lavorino nelle stesse schede reali che usi tu. Scopri quando vince ciascuno.",
      breadcrumb: "Percorso di navigazione",
      astral: "Astral",
      vsChrome: "contro Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Confronto &middot; Browser agentico contro Chrome",
      astralVsChromeWhyAn2: "Astral contro Chrome:<br /> <span class=\"@c6\"> perché un browser agentico batte uno tradizionale </span>",
      chromeIsAMasterpieceOf: "Chrome è un capolavoro di ingegneria dei motori di rendering: trasforma l’HTML grezzo in pixel per occhi umani. Astral è un altro tipo di browser: schede reali che condividi con i tuoi agenti IA. Gli agenti di programmazione si collegano via MCP e lavorano nelle schede che vedi, e i servizi possono descrivere i propri dati agli agenti tramite il <a href=\"/uadp\" class=\"@c3\">protocollo UADP</a> aperto.",
      theAgenticBrowserVsChrome: "Il dibattito browser agentico contro Chrome non riguarda chi mostra una pagina più in fretta. Riguarda se il tuo agente lavora in una sessione di automazione nascosta o nelle stesse schede che vedi.",
      sideBySideAgenticBrowser: "Faccia a faccia: browser agentico contro Chrome",
      feature: "Funzionalità",
      agenticBrowser: "(browser agentico)",
      chrome: "Chrome",
      whenChromeStillWins: "Quando Chrome vince ancora",
      astralIsComplementaryToChrome: "Astral è complementare a Chrome, non un sostituto pronto all’uso. Siamo onesti sui limiti.",
      whenAstralWins: "Quando vince Astral",
      agenticWorkflowsWhereYouWant: "Costruire e verificare app web insieme a un agente di programmazione.",
      frequentlyAskedQuestions: "Domande frequenti",
      whatIsAnAgenticBrowser: "Cos’è un browser agentico?",
      aboutUadp: "Informazioni su UADP",
      astralVsArc: "Astral contro Arc",
      astralVsDia: "Astral contro Dia",
      readyToBrowseWithAn: "Pronto a navigare con un agente?",
      downloadAstralTalkToAn: "Scarica Astral, collega il tuo agente di programmazione e vedi la differenza di persona.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          feature: "Interfaccia principale",
          astral: "Schede reali, più una chat che può navigare per te e un server MCP per il tuo agente di programmazione",
          chrome: "Visiva — fai clic, scorri, digiti nelle pagine web",
        },
        {
          feature: "Accesso ai dati",
          astral: "Mostra normali pagine web; i servizi che pubblicano UADP possono restituire anche JSON strutturato",
          chrome: "Renderizza HTML; nessun livello di dati strutturati",
        },
        {
          feature: "Modello di privacy",
          astral: "Local-first: segnalibri e password sul tuo dispositivo, segreti nel portachiavi del sistema",
          chrome: "Profilo sincronizzato nel cloud, cookie, tracciamento di terze parti",
        },
        {
          feature: "Estensioni",
          astral: "Plugin per app locali; le estensioni di Chrome non sono supportate",
          chrome: "Ricco ecosistema di estensioni (Manifest V3)",
        },
        {
          feature: "Integrazione dell’IA",
          astral: "Pronto per gli agenti: un server MCP e una modalità Browse nella chat",
          chrome: "IA aggiunta in seguito (Gemini Nano, opzionale)",
        },
        {
          feature: "Funziona con il tuo agente",
          astral: "Sì — progettato da cima a fondo per flussi guidati dagli agenti",
          chrome: "In parte — gli agenti possono pilotarlo via CDP, non in modo nativo",
        },
      ],
      list2: [
        {
          title: "Estensioni di Chrome",
          body: "Astral non esegue le estensioni di Chrome. Se ne usi una, continua a usare Chrome per quello.",
        },
        {
          title: "Streaming con DRM",
          body: "I servizi che richiedono Widevine DRM non possono essere riprodotti dentro Astral. Per quelli usa Chrome.",
        },
        {
          title: "DevTools e sviluppo web",
          body: "I DevTools di Chrome restano il riferimento per il debug del frontend. Se stai costruendo o ispezionando una pagina web, Chrome è lo strumento giusto.",
        },
      ],
      list3: [
        {
          title: "Costruire con un agente di programmazione",
          body: "Collega Claude Code, Cursor o VS Code via MCP. L’agente pilota la scheda davanti a te mentre guardi.",
        },
        {
          title: "Conservare il test",
          body: "Trasforma un flusso funzionante in un test salvato con report per passaggio e screenshot, e rieseguilo in CI con astral-test.",
        },
        {
          title: "Fare debug insieme",
          body: "Rete, console, una Error Inbox e le prestazioni della pagina, condivise con il tuo agente.",
        },
      ],
      list4: [
        {
          q: "Astral sostituisce Chrome?",
          a: "Non del tutto, almeno non ancora. Chrome ha un ricco ecosistema di estensioni ed è il browser su cui vengono testati la maggior parte dei siti. Astral è un browser complementare per lavorare con gli agenti IA: costruire e testare app web con un agente di programmazione e chattare con la pagina in cui ti trovi.",
        },
        {
          q: "Posso usare Astral e Chrome contemporaneamente?",
          a: "Assolutamente. Astral funziona come app desktop nativa (Tauri 2) accanto a qualsiasi browser tu abbia già. Usa Chrome per le estensioni e i tuoi account di tutti i giorni; usa Astral quando vuoi che un agente di programmazione guidi e testi la tua app in una scheda che puoi osservare.",
        },
        {
          q: "Astral supporta le estensioni di Chrome?",
          a: "No — Astral non esegue le estensioni di Chrome. Le funzionalità si aggiungono tramite plugin per app locali. Se dipendi da una specifica estensione, continua a usare Chrome per quella.",
        },
        {
          q: "Astral è disponibile su Windows, Mac e Linux?",
          a: "Sì. Astral è costruito con Tauri 2 e punta a macOS, Windows e Linux da un’unica base di codice. Gli installer desktop sono in pre-alpha, e Windows non è ancora stato verificato su una macchina reale.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "In cosa Astral è diverso da Dia?",
          acceptedAnswer: {
            text: "Entrambi mettono l’IA al centro dell’esperienza di navigazione. Astral lascia che agenti esterni come Claude Code si colleghino via MCP e lavorino nelle stesse schede che vedi, e segue UADP, un protocollo aperto per i dati strutturati. Le credenziali restano nel portachiavi del sistema. Dia avvolge un browser convenzionale con un livello di IA dall’approccio proprietario.",
          },
        },
        {
          name: "Si può consultare il codice di Astral?",
          acceptedAnswer: {
            text: "No. Astral si scarica gratuitamente, ma il suo codice sorgente non è pubblico. Ciò che è aperto è il protocollo: la specifica UADP è pubblicata su GitHub con licenza MIT, così qualsiasi servizio può implementarla e qualsiasi agente può consumarla. Crediamo che i protocolli aperti siano essenziali per un web agentico.",
          },
        },
        {
          name: "Cosa significa local-first per Astral?",
          acceptedAnswer: {
            text: "Local-first significa che i tuoi segnalibri, le password e i test salvati vivono sul tuo dispositivo, e i segreti come le credenziali e le tue chiavi del modello restano nel portachiavi del sistema. Astral non sincronizza ancora tra dispositivi.",
          },
        },
        {
          name: "Astral può accedere a servizi che non supportano UADP?",
          acceptedAnswer: {
            text: "Sì. Astral mostra normali pagine web in schede reali, quindi puoi visitare qualsiasi sito. I servizi che parlano UADP restituiscono in più dati strutturati che gli agenti leggono direttamente.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral vs Dia: browser agentico a protocollo aperto",
      diaIsTheBrowserCompany: "Dia è il browser IA di The Browser Company. Astral è un browser agentico local-first in cui gli agenti IA lavorano nelle tue schede. Confronta gli approcci.",
      breadcrumb: "Percorso di navigazione",
      astral: "Astral",
      vsDia: "contro Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Confronto &middot; Astral contro il browser Dia",
      astralVsDiaAnOpen2: "Astral contro Dia:<br /> <span class=\"@c6\"> un’alternativa di browser agentico a protocollo aperto </span>",
      diaIsTheBrowserCompany2: "Dia è la risposta di The Browser Company al momento dei browser IA — ed è interessante. Prendere l’eredità di Arc e sovrapporre un’esperienza nativa IA a un motore di browser è un approccio ragionevole. Rispettiamo l’ambizione.",
      astralStartsFromADifferent: "Astral parte da un’altra premessa: il tuo agente IA deve lavorare nelle stesse schede reali che usi tu, con te che guardi. Gli agenti di programmazione si collegano via MCP, e i servizi possono descrivere i propri dati agli agenti tramite un protocollo aperto chiamato <a href=\"/uadp\" class=\"@c3\">UADP</a>. Local-first e pensato per il <a href=\"/agentic-browser\" class=\"@c3\">web agentico</a>.",
      astralVsDiaOpenProtocol: "Astral contro Dia: il protocollo aperto incontra il browser IA",
      dimension: "Dimensione",
      openProtocolLocalFirst: "(protocollo aperto, local-first)",
      dia: "Dia",
      whatMakesAstralDifferent: "Cosa rende Astral diverso",
      threeArchitecturalDecisionsSetAstral: "Tre decisioni architetturali distinguono Astral da qualsiasi approccio di browser IA.",
      frequentlyAskedQuestions: "Domande frequenti",
      whatIsAnAgenticBrowser: "Cos’è un browser agentico?",
      aboutUadp: "Informazioni su UADP",
      astralVsChrome: "Astral contro Chrome",
      astralVsArc: "Astral contro Arc",
      tryTheOpenProtocolAgentic: "Prova l’alternativa agentica a protocollo aperto",
      experienceWhatLocalFirstOpen: "Prova la navigazione local-first in cui il tuo agente IA lavora nelle stesse schede che usi tu. Download gratuito, nessun account.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          feature: "Modello",
          astral: "Schede reali del browser condivise con gli agenti IA via MCP",
          dia: "Browser potenziato dall’IA — motore di browser con un livello di IA sopra",
        },
        {
          feature: "Protocollo",
          astral: "UADP aperto — JSON strutturato, autoscoperta tramite /.well-known/uadp.json",
          dia: "Livello di IA proprietario su HTTP / HTML standard",
        },
        {
          feature: "Privacy / local-first",
          astral: "Local-first: segnalibri e password in un database locale, segreti nel portachiavi del sistema",
          dia: "Funzioni di IA basate sul cloud; dati elaborati lato server",
        },
        {
          feature: "Accesso degli agenti",
          astral: "Un server MCP: Claude Code, Cursor, VS Code o qualsiasi client MCP pilota le schede ed esegue test",
          dia: "Una barra laterale IA nel browser",
        },
        {
          feature: "Protocollo aperto",
          astral: "Specifica UADP pubblicata su GitHub (MIT); l’app Astral si scarica gratuitamente",
          dia: "Prodotto proprietario; nessuna specifica di protocollo pubblicata",
        },
      ],
      list2: [
        {
          title: "Protocollo UADP aperto",
          body: "UADP non è un prodotto — è una specifica. I servizi pubblicano un manifesto /.well-known/uadp.json, gli agenti lo scoprono automaticamente e i dati tornano come tipi di schema JSON strutturati. Niente analisi dell’HTML, niente scraping fragile. Qualsiasi sviluppatore può implementare UADP.",
          link: {
            label: "Leggi la specifica",
          },
        },
        {
          title: "Agenti nelle tue schede reali",
          body: "Collega Claude Code, Cursor, VS Code o qualsiasi client MCP. L’agente pilota la scheda che stai guardando, entro i permessi che imposti, e ogni chiamata viene registrata.",
        },
        {
          title: "I segreti restano in locale",
          body: "Le credenziali e le tue chiavi del modello stanno nel portachiavi del sistema. I test indicano una credenziale per nome e Astral la digita, quindi l’agente non la vede mai.",
        },
      ],
      list3: [
        {
          q: "In cosa Astral è diverso da Dia?",
          a: "Entrambi mettono l’IA al centro dell’esperienza di navigazione. Astral lascia che agenti esterni come Claude Code si colleghino via MCP e lavorino nelle stesse schede che vedi, e segue UADP, un protocollo aperto per i dati strutturati. Le credenziali restano nel portachiavi del sistema. Dia avvolge un browser convenzionale con un livello di IA dall’approccio proprietario.",
        },
        {
          q: "Si può consultare il codice di Astral?",
          a: "No. Astral si scarica gratuitamente, ma il suo codice sorgente non è pubblico. Ciò che è aperto è il protocollo: la specifica UADP è pubblicata su GitHub con licenza MIT, così qualsiasi servizio può implementarla e qualsiasi agente può consumarla. Crediamo che i protocolli aperti siano essenziali per un web agentico.",
        },
        {
          q: "Cosa significa local-first per Astral?",
          a: "Local-first significa che i tuoi segnalibri, le password e i test salvati vivono sul tuo dispositivo, e i segreti come le credenziali e le tue chiavi del modello restano nel portachiavi del sistema. Astral non sincronizza ancora tra dispositivi.",
        },
        {
          q: "Astral può accedere a servizi che non supportano UADP?",
          a: "Sì. Astral mostra normali pagine web in schede reali, quindi puoi visitare qualsiasi sito. I servizi che parlano UADP restituiscono in più dati strutturati che gli agenti leggono direttamente.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: "Il tuo agente, le tue schede",
        body: "Collega Claude Code, Cursor, VS Code o qualsiasi client MCP con un clic. Gli agenti leggono snapshot compatti della pagina e fanno clic, digitano e navigano nelle schede reali che vedi, come input nativo attendibile.",
      },
      {
        title: "Esecuzioni di test con prove",
        body: "astral.test, step ed expect producono un report per passaggio: screenshot con il clic disegnato sopra, prove di rete e console, prestazioni della pagina e un video facoltativo dell’esecuzione.",
      },
      {
        title: "Test salvati e riproducibili",
        body: "I test vivono in .astral/tests nel tuo repository, collegati al ticket che verificano. L’agente ne apre uno in Astral; tu premi ▶ Play e lo guardi al rallentatore, in pausa o passo passo.",
      },
      {
        title: "Le credenziali restano nel portachiavi",
        body: "Gli script indicano una credenziale per nome. Astral digita da solo il segreto, solo sulle origini del progetto, e lo maschera in ogni risultato, report e log. L’agente non lo vede mai.",
      },
      {
        title: "DevTools condivisi con il tuo agente",
        body: "Rete, console, una Error Inbox che raggruppa i fallimenti e li collega al clic che li ha causati, e prestazioni della pagina con i web vitals. Persistono tra i ricaricamenti, e gli agenti leggono gli stessi dati.",
      },
      {
        title: "Resti tu al comando",
        body: "Scegli quali pannelli può vedere un agente, attiva e disattiva i gruppi di strumenti e segui ogni chiamata in un feed di attività dal vivo e in un registro di controllo.",
      },
    ],
    t: {
      mcpServerMacosAndLinux: "Server MCP · macOS e Linux",
      builtForAgenticDevelopment: "Pensato per lo sviluppo agentico",
      astralIsAnMcpServer: "Astral è un server MCP per testare le pagine che costruisci. Il tuo agente di programmazione pilota la scheda che hai davanti e tu vedi esattamente cosa fa.",
      connectInOneLine: "Collega con una riga",
      turnOnDeveloperModeThen: "Attiva la modalità sviluppatore, poi usa la configurazione in un clic in Impostazioni &rarr; Sviluppatore, oppure incolla nel terminale il comando che mostra.",
      terminal: "Terminale",
      commandThatAddsAstralAs: "Comando che aggiunge Astral come server MCP a Claude Code su macOS",
      thePathIsWhereMacos: "Il percorso è quello in cui macOS installa Astral; le Impostazioni mostrano il comando esatto per la tua installazione. La modalità sviluppatore è verificata su macOS e Linux, e implementata ma non ancora verificata su Windows. Cursor, VS Code, Claude Desktop e Windsurf hanno la stessa configurazione in un clic.",
      aTestYourAgentCan: "Un test che il tuo agente può scrivere — e che puoi rieseguire",
      checkoutAstralJs: "checkout.astral.js",
      credentialShopDemoIsA: "<code class=\"@c11\">credential: 'shop.demo'</code> è un nome preso da <code class=\"@c11\">.astral/config.json</code>; la password stessa arriva dal portachiavi del sistema e appare come ••••••.",
    },
  },
  bookmarks: {
    points: [
      "☆ nella barra degli indirizzi, oppure ⌘D / Ctrl+D, salva la pagina; ★ ti permette di rinominarla o spostarla in una cartella.",
      "Una sezione Segnalibri nella barra laterale dello spazio di lavoro, con cartelle e una ricerca che ignora maiuscole e accenti.",
      "Le importazioni mantengono la struttura delle cartelle, saltano ciò che hai già e non scrivono mai nei file dell’altro browser.",
      "Esporta tutto come file HTML standard di segnalibri quando vuoi.",
    ],
    t: {
      localNoAccount: "Locale · senza account",
      bookmarksThatStayOnYour: "Segnalibri che restano sul tuo dispositivo",
      bringYourBookmarksWithYou: "Porta con te i tuoi segnalibri in un clic. Sono archiviati in un database locale sul tuo computer: nessun account, nessun server, niente lascia il dispositivo.",
      importFrom: "Importa da",
      completeOnMacosWhereSome: "Completo su macOS, dove i dati di alcuni browser richiedono l’Accesso completo al disco (o un’esportazione HTML); al meglio su Windows e Linux.",
      htmlFile: "File HTML",
    },
  },
  chatBrowse: {
    points: [
      "Attiva Naviga nel campo di scrittura della chat e la chat può aprire, leggere e fare clic in una scheda.",
      "Ogni passaggio compare dal vivo nella conversazione, e Ferma è sempre a un clic di distanza.",
      "Chiede prima di inviare, pagare o eliminare qualsiasi cosa. Le password salvate non raggiungono mai il modello.",
      "Funziona con la tua chiave del modello: il contenuto della pagina va solo al provider che scegli.",
    ],
    t: {
      previewBringYourOwnKey: "Anteprima · porta la tua chiave",
      aChatThatCanUse: "Una chat che sa usare il browser",
      noCodingAgentNeededAsk: "Non serve un agente di programmazione. Chiedi alla chat di Astral di cercare qualcosa o di provare un flusso su un sito, e lavora in una scheda reale mentre guardi.",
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
        title: "Misurato dove la pagina non può toccarlo",
        body: "Il collettore gira in un mondo isolato, quindi la pagina non può né vederlo né falsificarlo. Fasi di caricamento, FCP, LCP e il suo elemento, INP e risorse per tipo e peso, per ogni documento che una scheda mostra.",
      },
      {
        title: "Lacune oneste",
        body: "Ciò che il motore non può misurare dice non disponibile, e ciò che non è ancora accaduto dice in attesa. Mai uno 0.",
      },
      {
        title: "È diventata più lenta?",
        body: "Gli ultimi caricamenti di ogni pagina vengono conservati finché Astral è aperto, con ogni metrica confrontata con la loro mediana: meglio, uguale o peggio.",
      },
      {
        title: "Gli stessi numeri per l’agente e per il report",
        body: "Gli agenti chiamano page_performance; i report dei test includono una tabella delle prestazioni per ogni navigazione dell’esecuzione.",
      },
      {
        title: "L’agente può mostrartelo",
        body: "Con devtools_show, un agente apre il pannello DevTools su Problemi, Rete, Console o Prestazioni, oppure sui tempi di una richiesta, mentre spiega cosa ha trovato.",
      },
    ],
    t: {
      devtoolsPerformance: "DevTools · prestazioni",
      webVitalsYouAndYour: "Web Vitals che leggete sia tu sia il tuo agente",
      thePerformanceTabOfThe: "La scheda Prestazioni del pannello DevTools valuta ogni caricamento in verde, ambra o rosso, spiega in una frase la parte lenta e disegna la timeline del caricamento.",
      ratingThresholdsForEachMetric: "Soglie di valutazione per ogni metrica",
      metric: "Metrica",
      good: "Buono",
      poor: "Scarso",
      theWebVitalsThresholdsOn: "Le soglie dei web-vitals. Su macOS e Linux i motori WebKit non riportano CLS, attività lunghe né memoria JavaScript, quindi questi valori risultano \"non disponibile\".",
    },
  },
  docsSection: {
    topics: [
      {
        title: "Per iniziare",
        text: "Installa Astral, attiva la modalità sviluppatore e fai la tua prima chiamata da un agente.",
      },
      {
        title: "Collega il tuo agente",
        text: "Un comando per Claude Code, Codex, VS Code, Cursor, Windsurf e altri, oppure una configurazione manuale.",
      },
      {
        title: "Riferimento degli strumenti",
        text: "Ogni strumento MCP, per gruppo di permessi, con il tipo di ciascun parametro. Generato dal server stesso.",
      },
      {
        title: "Test salvati",
        text: "Conserva un flusso testato nel tuo repository, con ambienti e credenziali nel portachiavi del sistema.",
      },
      {
        title: "Eseguire in CI",
        text: "Riesegui i test salvati con astral-test, con codici di uscita e output JUnit e NDJSON.",
      },
    ],
    t: {
      documentation: "Documentazione",
      docs: "Docs",
      fromTheFirstInstallTo: "Dalla prima installazione a un test eseguito in CI: come collegare il tuo agente, cosa può chiamare e come conservare ciò che testa.",
      readTheDocs: "Leggi la documentazione",
      alsoIn: "Anche in",
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: "<span class=\"@c12\"></span> Pre-alpha · v0.2",
      downloadAstral: "Scarica Astral",
      nativeDesktopBuildsForMacos: "Versioni desktop native per macOS, Windows e Linux. Download gratuito, esecuzione in locale — le credenziali restano nel portachiavi del tuo sistema.",
      astralDesktop: "Astral per desktop",
      unsignedBuildInstallAtYour: "Versione non firmata · installa a tua discrezione",
      astralIsInPreAlpha: "Astral è in pre-alpha e viene distribuito <strong class=\"@c13\">senza certificati di firma del codice</strong> di Apple o Microsoft. Gatekeeper di macOS e SmartScreen di Windows <strong class=\"@c13\">ti avviseranno</strong> quando proverai ad aprire l’installer. Scaricandolo, accetti di installare un software che non è stato notarizzato dal fornitore di un sistema operativo. Introdurremo la firma quando il progetto uscirà dalla pre-alpha.",
      howToBypassTheOs: "Come aggirare l’avviso del sistema operativo",
      macos: "macOS",
      macosAttachesAComApple: "macOS applica un flag <code class=\"@c14\">com.apple.quarantine</code> a ogni file scaricato dal browser. Gatekeeper blocca l’app finché il flag non viene rimosso — anche se hai consentito le app da qualsiasi origine in Impostazioni di Sistema.",
      ifYouAlreadyMovedAstral: "<strong class=\"@c13\">Se hai già spostato Astral in Applicazioni</strong> e si rifiuta di aprirsi (\"danneggiato\" / \"impossibile verificare\"), esegui:",
      thenDoubleClickAstralAlternative: "Poi fai doppio clic su Astral. In alternativa: ripulisci il <code class=\"@c14\">.dmg</code> <em>prima</em> di montarlo:",
      windows: "Windows",
      whenSmartscreenSaysWindowsProtected: "Quando SmartScreen dice <em>\"Windows ha protetto il PC\"</em>, fai clic su <strong class=\"@c13\">Ulteriori informazioni</strong> → <strong class=\"@c13\">Esegui comunque</strong>.",
      linux: "Linux",
      makeTheAppimageExecutableAnd: "Rendi eseguibile l’AppImage e avviala:",
      orInstallTheDebOn: "Oppure installa il <code class=\"@c14\">.deb</code> su Debian/Ubuntu:",
      developerToolsAvailability: "Strumenti per sviluppatori e disponibilità",
      developerTools: "Strumenti per sviluppatori",
      theCiRunnerIsPublished: "Il runner per la CI è pubblicato. Il bridge MCP non ha un download proprio: è incluso in ogni installer desktop. L’estensione per l’editor e il plugin di Claude Code non sono ancora pubblicati e sono elencati perché tu sappia cosa sta arrivando; nessun link qui sotto è morto.",
      onceItIsPublished: "Una volta pubblicato",
      opensInANewTab: "(si apre in una nuova scheda)",
      comingSoon: "Presto disponibile",
    },
  },
  editorIntegrations: {
    setupFacts: [
      "Si fonde nel file esistente e conserva tutti gli altri server e chiavi",
      "Fa una copia di sicurezza del file prima di modificarlo; eseguirlo due volte non cambia nulla",
      "Scrive solo il percorso del binario: niente token, niente segreti",
      "--dry-run mostra il diff, --instructions aggiunge la sezione di Astral ad AGENTS.md",
    ],
    extensionPoints: [
      "Test salvati e raccolte nel Test Explorer, eseguiti con astral-test",
      "I fallimenti cadono sulla riga del passaggio fallito, con atteso e ottenuto come diff",
      "▶ Run e ▶ Open in Astral sopra ogni file di test",
      "Non invia mai un test non readOnly a un ambiente protetto",
    ],
    t: {
      mcpExtensionsPlugins: "MCP · estensioni · plugin",
      worksWithYourEditorAnd: "Funziona con il tuo editor e il tuo agente",
      oneCommandRegistersAstralS: "Un solo comando registra il server MCP di Astral nel client che usi già, e il tuo agente riceve una breve guida su come testare con esso.",
      astralMcpSetupClientX: "astral-mcp setup --client &lt;x&gt;",
      astralMcpSetupListShows: "<code class=\"@c11\">astral-mcp setup --list</code> mostra ogni client e se è installato; <code class=\"@c11\">--client all-detected</code> li configura tutti.",
      vsCodeExtension: "Estensione per VS Code",
      comingSoon: "Presto disponibile",
      visualStudioMarketplaceAndOpen: "Visual Studio Marketplace e Open VSX: Cursor, Windsurf, Antigravity, VSCodium",
      inVsCode1101: "In VS Code 1.101 e successivi registra anche il server MCP di Astral al posto tuo.",
      claudeCodePlugin: "Plugin per Claude Code",
      theAstralTestingSkill: "La skill astral-testing",
      whenToReachForAstral: "Quando ricorrere ad Astral, come salvare, eseguire e leggere i test, e le regole sulle credenziali: non chiedere né stampare mai un segreto.",
      notPublishedYetOnceIt: "Non ancora pubblicato. Quando lo sarà, bastano due comandi per installarlo:",
      thePluginBringsTheSkill: "Il plugin porta la skill; <code class=\"@c11\">astral-mcp setup --client claude-code</code> collega il server.",
      anyAgentThatReadsAgents: "Qualsiasi agente che legga AGENTS.md",
      codexCursorAntigravityGeminiMd: "Codex, Cursor, Antigravity · GEMINI.md per Gemini CLI",
      instructionsAddsTheSameGuide: "<code class=\"@c13\">--instructions</code> aggiunge la stessa guida, più breve, tra i marcatori <code class=\"@c13\">astral:begin</code> e <code class=\"@c13\">astral:end</code>. Eseguirlo di nuovo sostituisce il blocco invece di duplicarlo.",
      jetbrainsPluginComing: "JetBrains <span class=\"@c15\">plugin in arrivo</span>",
      todayClientJetbrainsPrintGives: "Oggi: <code class=\"@c11\">--client jetbrains --print</code> ti dà il JSON per le impostazioni MCP di AI Assistant.",
    },
  },
  footer: {
    t: {
      astral: "Astral",
      astral2: "ASTRAL",
      theAgenticBrowserForThe: "Il browser agentico per l’era agentica.",
      by: "di",
      perseusoftPerseusoftTech: "PerseuSoft — perseusoft.tech",
      visitPerseusoftTech: "Visita perseusoft.tech",
      perseusoft: "PerseuSoft",
      product: "Prodotto",
      forDevelopers: "Per sviluppatori",
      docs: "Docs",
      savedTests: "Test salvati",
      runInCi: "Eseguire in CI",
      editorsAndAgents: "Editor e agenti",
      plugins: "Plugin",
      features: "Funzionalità",
      downloads: "Download",
      whyAstral: "Perché Astral",
      protocol: "Protocollo",
      uadp: "UADP",
      githubRepo: "Repository GitHub",
      manifesto: "Manifesto",
      compare: "Confronta",
      vsChrome: "contro Chrome",
      vsArc: "contro Arc",
      vsDia: "contro Dia",
      perseusoftAllRightsReserved: "PerseuSoft. Tutti i diritti riservati.",
      builtWithTauriSolidJs: "Costruito con Tauri · Solid.js · UADP",
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: "ASTRAL / IL BROWSER AGENTICO",
      yourAgentYourBrowserThe: "Il tuo agente.<br />Il tuo browser.<br /><span>Le stesse schede.</span>",
      buildDebugAndTestAlongside: "Costruisci, fai debug e testa insieme al tuo agente IA. Collega i tuoi strumenti di programmazione ad Astral, guarda ogni azione e tieni i test che vale la pena rieseguire.",
      downloadAstral: "Scarica Astral <span aria-hidden=\"true\">↓</span>",
      seeHowItWorks: "Scopri come funziona <span aria-hidden=\"true\">↗</span>",
      freePreAlphaMacosWindows: "Gratis · Pre-alpha · macOS, Windows e Linux<br />Gli strumenti per sviluppatori sono verificati su macOS e Linux; Windows non è ancora verificato.",
      illustrativeWorkflowAnAgentChecks: "Flusso illustrativo: un agente controlla una pagina di checkout locale e salva un test riutilizzabile",
      astral: "Astral",
      sharedWorkspace: "Spazio di lavoro condiviso",
      localhost3000Checkout: "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      yourLocalApp: "LA TUA APP LOCALE",
      almostYours: "Quasi tuo.",
      a: "A",
      studioEssentials: "Studio essentials",
      sampleCheckout: "Checkout di esempio",
      subtotal: "Subtotale",
      shipping: "Spedizione",
      free: "Gratuita",
      placeOrder: "Effettua l’ordine <span aria-hidden=\"true\">↗</span>",
      agentChecksThisStep: "↖ L’agente controlla questo passaggio",
      agentActivity: "ATTIVITÀ DELL’AGENTE",
      checkTheCheckoutFlowAnd: "“Controlla il flusso di checkout e salva un test.”",
      openYourLocalApp: "Apri la tua app locale",
      inspectTheCheckout: "Ispeziona il checkout",
      verifyTheConfirmation: "Verifica la conferma",
      reusableTest: "✓ Test riutilizzabile",
      checkoutTestTs: "checkout.test.ts",
      youSeeThePageYour: "<span class=\"@c16\" aria-hidden=\"true\"></span> Tu vedi la pagina. Il tuo agente vede il contesto.<span>Flusso illustrativo</span>",
      mcpClientCompatibility: "Compatibilità con i client MCP",
      bringYourCodingAgent: "PORTA IL TUO AGENTE DI PROGRAMMAZIONE",
      claudeCode: "Claude Code",
      cursor: "Cursor",
      vsCode: "VS Code",
      anyMcpClient: "Qualsiasi client MCP",
      connectionDetails: "Dettagli di connessione ↗",
    },
  },
  howDifferent: {
    others: [
      {
        name: "Playwright MCP",
        body: "Un modo collaudato per lasciare che un agente piloti Chromium, Firefox o WebKit tramite Playwright. Può salvare trace e video e generare codice Playwright, e Playwright scala fino a grandi suite in parallelo.",
      },
      {
        name: "Un’estensione del browser",
        body: "Mette un agente dentro il browser che usi già, con il tuo profilo di tutti i giorni e i siti a cui hai effettuato l’accesso. Niente di nuovo da installare oltre all’estensione.",
      },
    ],
    adds: [
      {
        title: "Report con prove",
        body: "Il report di ogni esecuzione ha uno screenshot per passaggio con il clic evidenziato, più le richieste, gli errori di console e le prestazioni di quel passaggio.",
      },
      {
        title: "Riesecuzione senza token",
        body: "I test salvati si rieseguono dallo script nel tuo repository, con ▶ Play nell’app o astral-test in CI. Nessuna chiamata al modello a ogni esecuzione.",
      },
      {
        title: "Ambienti protetti",
        body: "La produzione può essere contrassegnata come protetta e allora vi possono girare solo i test salvati come readOnly.",
      },
      {
        title: "Gli stessi DevTools",
        body: "Per le schede che gli lasci raggiungere, l’agente legge gli stessi dati di rete, console, Error Inbox e prestazioni che vedi nel pannello DevTools.",
      },
      {
        title: "Credenziali nel portachiavi",
        body: "I test nominano una credenziale; Astral la digita sulle origini del progetto. L’agente non riceve mai il segreto.",
      },
    ],
    t: {
      howIsAstralDifferentFrom: "In cosa Astral è diverso da Playwright MCP o da un’estensione del browser?",
      bothAreGoodToolsAnd: "Sono entrambi buoni strumenti e puoi usarli insieme ad Astral. Ecco attorno a cosa è costruito ciascuno.",
      whatAstralAdds: "Cosa aggiunge Astral",
    },
  },
  navigation: {
    t: {
      mainNavigation: "Navigazione principale",
      astral: "ASTRAL",
      developers: "Sviluppatori",
      features: "Funzionalità",
      whyAstral: "Perché Astral",
      uadp: "UADP",
      docs: "Docs",
      downloads: "Download",
      openMenu: "Apri il menu",
      closeMenu: "Chiudi il menu",
      language: "Lingua",
      theme: "Tema",
      themeSystem: "Sistema",
      themeLight: "Chiaro",
      themeDark: "Scuro",
    },
  },
  plugins: {
    types: [
      {
        name: "musica",
      },
      {
        name: "video",
      },
      {
        name: "attività",
      },
      {
        name: "note",
      },
      {
        name: "messaggistica",
      },
      {
        name: "generico",
      },
    ],
    facts: [
      {
        title: "Scegli un tipo, ottieni l’interfaccia",
        body: "Un plugin dichiara cosa è. Un lettore musicale ottiene una pillola di riproduzione in corso e un pannello lettore con la sua coda e la sua libreria; gli altri tipi funzionano già oggi tramite pannelli di azioni generici.",
      },
      {
        title: "Controllalo senza cambiare app",
        body: "Riproduci, metti in pausa, salta o scegli dalla coda in Astral mentre l’audio continua a suonare nella tua app. Ogni plugin riceve solo gli ambiti che hai approvato durante l’abbinamento.",
      },
      {
        title: "Abbinato, locale, con ambiti limitati",
        body: "I plugin parlano con Astral solo su 127.0.0.1. Abbini ogni app con un codice di 6 cifre, il suo token vive nel portachiavi del sistema e ogni azione finisce in un registro di controllo.",
      },
      {
        title: "Nessun SDK da installare",
        body: "Il contratto è HTTP, JSON ed eventi inviati dal server. La guida all’SDK dei plugin lo illustra, con un plugin di prova e una suite di conformità con cui testare.",
      },
    ],
    t: {
      yourLocalAppsInsideAstral: "Le tue app locali, dentro Astral",
      pluginsLetTheAppsAlready: "I plugin permettono alle app già in esecuzione sul tuo computer — un lettore musicale, una lista di attività, le tue note — di comparire in Astral finché sono aperte.",
      pluginTypes: "Tipi di plugin",
    },
  },
  productOverview: {
    benefits: [
      {
        title: "Vedi ciò che vede il tuo agente.",
        body: "Lavora in schede reali del browser. Ispeziona la stessa pagina, le stesse richieste e gli stessi errori di console mentre il tuo agente lavora.",
        label: "Scopri il flusso per sviluppatori",
      },
      {
        title: "Tieni il test. Non solo la chat.",
        body: "Salva test riproducibili nel tuo repository, con screenshot e report per passaggio. Rieseguili senza una chiamata al modello a ogni esecuzione.",
        label: "Scopri i test salvati",
      },
      {
        title: "Tieni le credenziali nel portachiavi.",
        body: "I test indicano una credenziale per nome. Astral la digita sulle origini del progetto senza passare il segreto al tuo agente.",
        label: "Scopri cosa rende Astral diverso",
      },
    ],
    t: {
      lessHandoffMoreBuilding: "MENO PASSAGGI DI CONSEGNE. PIÙ COSTRUZIONE.",
      fromItShouldWorkTo: "Da “dovrebbe funzionare”<br />a vederlo funzionare.",
      aBrowserBuiltForThe: "Un browser costruito per il ciclo tra te, la tua app e il tuo agente di programmazione.",
    },
  },
  provenTests: {
    points: [
      {
        title: "Un report, non un’affermazione",
        body: "Ogni esecuzione scrive report.html e report.json: uno screenshot per passaggio con il clic disegnato sopra, le richieste di rete, gli errori di console e i gruppi dell’Error Inbox di quel passaggio, le prestazioni per navigazione e un video facoltativo.",
      },
      {
        title: "▶ Play riesegue senza token",
        body: "Un test salvato è uno script in .astral/tests, versionato con il tuo repository e collegato al suo ticket. ▶ Play, test_run e il runner per la CI eseguono quello script, non il modello, quindi una riesecuzione non consuma token e ripete gli stessi passaggi ogni volta.",
      },
      {
        title: "Raccolte e ambienti",
        body: "Raggruppa i test in raccolte ordinate ed eseguili su local, staging o prod da .astral/config.json. Le raccolte girano in ordine, in una scheda visibile, e scrivono un report riepilogativo con un link a ogni test.",
      },
      {
        title: "La produzione resta protetta",
        body: "Contrassegna un ambiente come protetto e vi potranno girare solo i test salvati come readOnly. Gli agenti ricevono un rifiuto chiaro, le raccolte saltano il resto indicandone il motivo e l’app chiede prima di eseguire qualsiasi cosa al suo interno.",
      },
      {
        title: "Cronologia a colpo d’occhio",
        body: "Ogni riesecuzione viene aggiunta a una cronologia locale delle esecuzioni, conservata su questa macchina e mai nel repository. Il pannello Tests mostra le ultime esecuzioni per ambiente come puntini verdi e rossi; gli agenti leggono la stessa cronologia con test_history.",
      },
      {
        title: "Guardalo, oppure lascia che sia l’agente a premere Play",
        body: "Per impostazione predefinita l’agente apre il test in pausa e tu premi ▶ Play: rallentatore, pausa, passo passo. Per le demo può avviare Play da solo e aprire i DevTools sulla vista che vuole mostrarti. L’esecuzione riporta il nome dell’agente e tu mantieni Pause, Step e Stop.",
      },
    ],
    t: {
      savedTestsMacosAndLinux: "Test salvati · macOS e Linux",
      testsYourAgentsCanProve: "Test che i tuoi agenti possono dimostrare",
      whenAnAgentSaysA: "Quando un agente dice che un flusso funziona, ti consegna l’esecuzione: cosa ha fatto a ogni passaggio, cosa ha risposto la pagina e un test che puoi rieseguire tu stesso.",
      oneFileDescribesWhereTests: "Un file descrive dove possono girare i test",
      environmentsCollectionsAndCredentialsLive: "Ambienti, raccolte e credenziali vivono in <code class=\"@c14\">.astral/config.json</code>. Un segreto non vi viene mai scritto: è un riferimento al portachiavi del sistema, a una variabile <code class=\"@c13\">ASTRAL_TEST_*</code> o a un file locale ignorato da git, e Astral rifiuta una password in chiaro.",
      astralConfigJson: ".astral/config.json",
      exampleProjectConfigurationWithA: "Esempio di configurazione di progetto con un ambiente prod protetto e una raccolta smoke",
    },
  },
  runInCi: {
    stats: [
      {
        label: "un solo binario, nessun browser incluso",
      },
      {
        label: "avvio del motore",
      },
      {
        label: "per test",
      },
      {
        label: "memoria del runner, più il browser",
      },
    ],
    exitCodes: [
      {
        text: "tutti i test selezionati sono passati",
      },
      {
        text: "un test è fallito: l’app non ha fatto ciò che il test si aspetta",
      },
      {
        text: "uso o configurazione: test, ambiente o credenziale sconosciuti",
      },
      {
        text: "motore: nessun browser trovato, oppure non si è avviato",
      },
    ],
    t: {
      astralTestHeadlessRunner: "astral-test · runner headless",
      runThemInCi: "Eseguili in CI",
      astralTestRunsTheSame: "<code class=\"@c17\">astral-test</code> esegue gli stessi test salvati senza aprire Astral: in GitHub Actions, in GitLab o dentro il ciclo del tuo agente. Stesse raccolte, stesse regole sugli ambienti protetti.",
      measuredOnMacosWithChrome: "Misurato su macOS con Chrome contro un’app dimostrativa. La memoria del browser stesso non è inclusa.",
      dropItIntoAWorkflow: "Inseriscilo in un workflow",
      githubWorkflowsE2eYml: ".github/workflows/e2e.yml",
      junitForYourCiS: "JUnit per la vista dei test della tua CI e un <code class=\"@c11\">report.html</code> per test come artefatto. In CI le credenziali arrivano da secret <code class=\"@c11\">ASTRAL_TEST_*</code>; il portachiavi resta nell’app e ogni segreto risolto viene mascherato nell’output.",
      outputAnAgentCanAct: "Un output su cui un agente può agire",
      withReporterJsonOneJson: "Con <code class=\"@c17\">--reporter json</code>, un evento JSON per riga: quale passaggio è fallito, cosa ci si aspettava, cosa mostrava la pagina, l’URL, un estratto dell’albero della pagina attorno al bersaglio, le richieste fallite e gli errori di console.",
      stdoutNdjson: "stdout · NDJSON",
      trimmedFromARealRun: "Estratto da un’esecuzione reale (campi omessi). Ogni riga porta <code class=\"@c11\">type</code> e <code class=\"@c11\">schemaVersion</code>; <code class=\"@c11\">run_end</code> è sempre l’ultima.",
      exitCodes: "Codici di uscita",
      engineCdp: "--engine cdp",
      googleChromeChromiumOrMicrosoft: "Google Chrome, Chromium o Microsoft Edge già presenti sulla macchina, o qualsiasi browser che hai avviato con DevTools (<code class=\"@c13\">--cdp-url</code>). Rendering completo, screenshot e video. Non viene scaricato nulla.",
      engineLiteExperimental: "--engine lite <span class=\"@c18\">sperimentale</span>",
      lightpandaOpensInANew: "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\"> (si apre in una nuova scheda)</span></a>, se lo hai installato: DOM e JavaScript senza rendering, alberi di pagina al posto degli screenshot. Non ancora verificato né misurato. Lightpanda è AGPL-3.0; astral-test si limita ad avviarlo come processo separato.",
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: "Dove gira",
        astral: "Nella scheda che stai guardando, con un profilo separato per progetto",
        classic: "In un browser separato, di solito headless, avviato a ogni esecuzione",
      },
      {
        aspect: "Vedere cosa è successo",
        astral: "Guardalo dal vivo, oppure premi ▶ Play per riesaminarlo al rallentatore, passo passo",
        classic: "Trace, log e video che apri dopo l’esecuzione",
      },
      {
        aspect: "Credenziali",
        astral: "Portachiavi del sistema; Astral le digita e l’agente non le vede mai",
        classic: "Spesso variabili d’ambiente o file .env che il processo di test può leggere",
      },
      {
        aspect: "Contesto di debug",
        astral: "Rete, console, Error Inbox e prestazioni, condivisi con l’agente",
        classic: "Ciò che il test raccoglie, letto a posteriori",
      },
      {
        aspect: "Il meglio per",
        astral: "Il ciclo quotidiano: tu e il tuo agente che costruite e verificate un flusso insieme",
        classic: "Grandi suite in CI, eseguite in parallelo su più motori di browser",
      },
    ],
    t: {
      theSameTabNotA: "La stessa scheda, non una nascosta",
      howAstralComparesWithClassic: "Come si confronta Astral con la classica automazione headless.",
      astralComparedWithClassicHeadless: "Astral a confronto con la classica automazione headless del browser",
      aspect: "Aspetto",
      astral: "Astral",
      classicHeadlessAutomation: "Automazione headless classica",
      astralDoesnTReplaceYour: "Astral non sostituisce la tua suite di CI. Usalo dove costruisci e rivedi flussi con il tuo agente; gli stessi test salvati possono poi girare in headless in CI con <a href=\"#ci\" class=\"@c21\">astral-test</a>, accanto alle suite che hai già.",
    },
  },
  layout: {
    defaultDescription: "Astral è un browser agentico: gli agenti IA e tu lavorate nelle stesse schede reali. Collega Claude Code, Cursor o qualsiasi client MCP, salva test riproducibili e tieni le credenziali nel portachiavi.",
    imageAlt: "Astral — Il browser agentico",
    breadcrumbHome: "Home",
  },
  downloads: {
    groups: {
      desktop: "Astral per desktop",
      cli: "astral-test · runner per la CI",
      mcp: "Bridge MCP",
      editor: "Estensione per l’editor",
      agent: "Plugin per agenti",
      engine: "Motore opzionale",
    },
    items: {
      "desktop-macos-arm64": { label: "macOS · Apple Silicon", note: "Versione pre-alpha non firmata." },
      "desktop-macos-x64": { label: "macOS · Intel", note: "Versione pre-alpha non firmata." },
      "desktop-windows-x64": { label: "Windows 10/11", note: "Gli strumenti per sviluppatori sono implementati su Windows (WebView2) ma non ancora verificati su una macchina reale." },
      "desktop-linux-appimage": { label: "Linux · AppImage", note: "Gli strumenti per sviluppatori richiedono WebKitGTK 2.40 o successivo; verificato su X11, Wayland non verificato." },
      "desktop-linux-deb": { label: "Linux · Debian/Ubuntu", note: "Gli strumenti per sviluppatori richiedono WebKitGTK 2.40 o successivo; verificato su X11, Wayland non verificato." },
      "astral-test-macos-arm64": { label: "astral-test · macOS Apple Silicon", note: "Un solo binario. Usa un Chrome, Chromium o Edge che hai già." },
      "astral-test-macos-x64": { label: "astral-test · macOS Intel", note: "Un solo binario. Usa un Chrome, Chromium o Edge che hai già." },
      "astral-test-linux-x64": { label: "astral-test · Linux x64", note: "Per runner di CI come l’ubuntu-latest di GitHub Actions, che includono Chrome." },
      "astral-test-windows-x64": { label: "astral-test · Windows x64", note: "Un solo binario. Usa un Chrome, Chromium o Edge che hai già." },
      "astral-mcp": { label: "astral-mcp", note: "Nessun download separato: è incluso in ogni installer desktop di Astral." },
      "vscode-marketplace": { label: "Estensione per VS Code · Visual Studio Marketplace", note: "Astral Tests (perseusoft.astral-tests) per VS Code." },
      "vscode-open-vsx": { label: "Estensione per VS Code · Open VSX", note: "La stessa estensione per Cursor, Windsurf, Antigravity e VSCodium." },
      "claude-code-plugin": { label: "Plugin per Claude Code", note: "La skill astral-testing: quando usare Astral e come salvare, eseguire e leggere i test." },
      lightpanda: { label: "Lightpanda (motore opzionale)", note: "Motore lite sperimentale per astral-test: DOM e JavaScript senza rendering. AGPL-3.0, lo installi tu; Astral non lo include né lo scarica mai." },
    },
    officialRepository: "Repository ufficiale",
    download: "Scarica",
    island: {
      copy: "Copia",
      copied: "Copiato",
      copyCommand: "Copia comando: {command}",
      commandCopied: "Comando copiato",
      downloadFor: "Scarica per {label}",
      pickPlatform: "Scegli la tua piattaforma:",
      firstOpenOn: "Prima apertura su {label}",
      everyPlatform: "tutte le piattaforme",
      comingSoon: "Presto disponibile",
      whyUnsigned: "Perché non è firmato, e le note per ogni piattaforma ↓",
      released: "Rilasciato il {date}",
      manifestNotLive: "il manifesto non è ancora online",
      notes: {
        macos: {
          headline: "macOS contrassegna ogni download con com.apple.quarantine, quindi Gatekeeper rifiuterà la prima apertura. La versione è non firmata, non rotta.",
          commandLabel: "Esegui questo prima di aprire il .dmg",
          secondary: "L’hai già spostato in Applicazioni?",
        },
        windows: {
          headline: "SmartScreen dirà “Windows ha protetto il PC”. L’installer non ha una firma Microsoft, quindi Windows non ha nulla con cui verificarlo.",
          commandLabel: "In quella finestra",
          clickPath: "Ulteriori informazioni → Esegui comunque",
        },
        linuxAppimage: {
          headline: "Nessun avviso del sistema su Linux. L’AppImage ha solo bisogno del bit eseguibile.",
          commandLabel: "Dopo il download",
        },
        linuxDeb: {
          headline: "Nessun avviso del sistema su Linux. Installa il pacchetto con dpkg.",
          commandLabel: "Dopo il download",
        },
        unknown: {
          headline: "Le versioni pre-alpha sono distribuite non firmate: Gatekeeper di macOS e SmartScreen di Windows ti avviseranno la prima volta che apri Astral. Scegli una piattaforma qui sotto e questa nota mostrerà il comando esatto.",
        },
      },
    },
  },
};
