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
            text: "UADP è un protocollo aperto che permette agli agenti IA di accedere ai dati strutturati dei servizi — email, banca, acquisti, social — tramite risposte JSON firmate invece che HTML. Sostituisce lo scraping web con un livello di API nativo per gli agenti, basato sul consenso.",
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
      astralIsTheAgenticBrowser: "Astral è il browser agentico per l’era agentica. Gli agenti IA e tu lavorate nelle stesse schede reali: collega Claude Code, Cursor o qualsiasi client MCP, guarda ogni clic, salva test riproducibili e tieni le credenziali nel portachiavi del sistema.",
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
        a: "Un browser agentico sostituisce la classica interfaccia punta-e-clicca con un agente IA che agisce per tuo conto. Invece di navigare tu da un sito all’altro, l’agente recupera i dati, compila i moduli e orchestra i servizi, tutto tramite un’interfaccia conversazionale. Astral è il primo browser costruito attorno a questo modello.",
      },
      {
        q: "In cosa un browser agentico è diverso da un normale chatbot IA?",
        a: "Un chatbot IA risponde alle domande usando i suoi dati di addestramento. Un browser agentico si collega davvero a servizi in tempo reale — la tua email, la tua banca, il tuo calendario, la cronologia dei tuoi acquisti — usando token firmati con passkey e il protocollo UADP. Compie azioni reali, non si limita a fornire informazioni.",
      },
      {
        q: "Un browser agentico è sicuro?",
        a: "Il modello di sicurezza di Astral mette al primo posto il dispositivo: le chiavi private non lasciano mai il tuo hardware. L’autenticazione usa passkey WebAuthn protette dal Secure Enclave o dal TPM del tuo dispositivo. L’agente agisce solo su ciò che autorizzi esplicitamente, e tutte le chiamate di rete sono firmate.",
      },
      {
        q: "Astral sostituisce il mio browser attuale?",
        a: "Astral è un complemento e, col tempo, un sostituto per le attività di navigazione di routine. Per leggere dati strutturati dai servizi che hai collegato — email, banca, feed social — Astral è più veloce e più capace di qualsiasi browser tradizionale.",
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
      anAgenticBrowserReplacesTabs: "Un browser agentico sostituisce schede e moduli con un agente IA che accede ai tuoi dati tramite protocolli strutturati. Scopri come Astral e UADP rendono reale la navigazione guidata dagli agenti.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guida principale &middot; Navigazione agentica",
      whatIsAn: "Cos’è un",
      agenticBrowser: "browser agentico?",
      aNewCategoryOfSoftware: "Una nuova categoria di software in cui un agente IA naviga al posto tuo: non automatizzando i clic, ma parlando direttamente con i servizi tramite un protocollo strutturato. Questa è la navigazione guidata dagli agenti.",
      theTraditionalBrowserIsDead: "Il browser tradizionale è zavorra per l’IA",
      theWebBrowserWasDesigned: "Il browser web è stato progettato nel 1991 perché le persone leggessero documenti con collegamenti ipertestuali. Rende HTML, esegue JavaScript e disegna pixel. Era il progetto giusto per il 1994. È quello sbagliato per il 2026.",
      whenAnAiAgentTries: "Quando un agente IA prova a usare un browser tradizionale, fa una di due cose: o fa scraping dell’HTML renderizzato (fragile, si rompe di continuo, produce rumore) oppure usa un framework di automazione come Playwright (lento, pesante sulle risorse, instabile). Nessuno dei due approcci regge su larga scala.",
      theFundamentalMismatchIsThis: "Il disallineamento di fondo è questo: gli agenti non hanno bisogno di pixel. Hanno bisogno di dati strutturati. Un browser tradizionale dà loro un muro di HTML quando basterebbe un oggetto JSON.",
      howAnAgenticBrowserIs: "In cosa un browser agentico è diverso",
      anAiAgentBrowserDoesn: "Un browser per agenti IA non rende affatto l’HTML. Comunica con i servizi tramite un protocollo che restituisce dati strutturati — tipizzati, versionati e pronti perché gli agenti agiscano. Il risultato è un’interfaccia in cui parli tu e all’agente spetta tutto il resto.",
      traditionalBrowser: "<span class=\"@c2\"></span> Browser tradizionale",
      youNavigateToEachService: "Vai tu, a mano, su ogni servizio",
      youFillOutFormsClick: "Compili tu i moduli e fai clic sui pulsanti",
      dataIsLockedInsideRendered: "I dati sono chiusi dentro l’HTML renderizzato",
      aiMustScrapeOrAutomate: "L’IA deve fare scraping o automatizzare i clic",
      dozensOfTabsZeroMemory: "Decine di schede, zero memoria",
      agenticBrowserAstral: "<span class=\"@c1\"></span> Browser agentico (Astral)",
      youTellTheAgentWhat: "Dici all’agente cosa vuoi",
      agentFetchesFiltersAndActs: "L’agente recupera, filtra e agisce su più servizi",
      dataArrivesAsTypedJson: "I dati arrivano come JSON tipizzato via UADP",
      aiReadsStructuredObjectsNot: "L’IA legge oggetti strutturati, non rumore HTML",
      oneInterfaceForEveryService: "Un’unica interfaccia per ogni servizio che usi",
      howAstralWorks: "Come funziona Astral",
      astralSArchitectureHasFour: "L’architettura di Astral ha quattro livelli che lavorano insieme per rendere possibile la navigazione guidata dagli agenti:",
      whyUadpMatters: "Perché UADP conta",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> è il contratto tra servizi e agenti. Senza un protocollo condiviso, ogni browser agentico dovrebbe implementare il proprio adattatore di scraping per ogni sito web: un incubo di manutenzione che rende fragile, per definizione, la navigazione guidata dagli agenti.",
      uadpDefines52CanonicalSchema: "UADP definisce 52 tipi di schema canonici in 10 categorie di servizi: post social, transazioni finanziarie, articoli, eventi di calendario, messaggi, prodotti e altro. Quando un servizio parla UADP, un agente può interrogarlo in modo affidabile, confrontare i dati tra servizi e compiere azioni, senza leggere una sola riga di HTML.",
      servicesThatDonTYet: "I servizi che non supportano ancora UADP sono gestiti da adattatori di scraping che normalizzano l’HTML in tipi di schema UADP. L’agente vede sempre dati strutturati. Il protocollo è aperto: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">esploralo su GitHub</a>.",
      agenticBrowserVsAiChatbot: "Browser agentico e chatbot IA",
      thisDistinctionMattersAnAi: "Questa distinzione è importante. Un chatbot IA come ChatGPT o Claude.ai genera risposte a partire dai suoi dati di addestramento. Non si collega al tuo vero conto in banca, alla tua vera casella di posta o al tuo vero calendario. Non può compiere azioni nel mondo.",
      anAiFirstBrowserLike: "Un browser pensato prima di tutto per l’IA, come Astral, è diverso. Si autentica ai servizi reali con le tue passkey, recupera dati in tempo reale ed esegue azioni — inviare quell’email, pagare quella bolletta, fare quell’ordine — per tuo conto. L’LLM è il livello del ragionamento, ma il browser è il livello dell’esecuzione. Servono entrambi.",
      theSimplestTestCanIt: "Il test più semplice: può controllare adesso il saldo reale del tuo conto? Un browser agentico può. Un chatbot no.",
      frequentlyAskedQuestions: "Domande frequenti",
      keepExploring: "Continua a esplorare",
      seeAgentDrivenBrowsingIn: "Guarda la navigazione guidata dagli agenti in azione",
      downloadAstralAndAskIts: "Scarica Astral e chiedi al suo agente di recuperare dati, confrontare servizi o spiegarti come funziona UADP.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          title: "Parli o scrivi",
          body: "\"Mostrami le ultime tre transazioni bancarie sopra i 200 $\" o \"Rispondi a tutte le email non lette del mio team.\" Linguaggio naturale, non URL.",
        },
        {
          title: "L’agente pianifica",
          body: "Il runtime degli agenti di Astral (Claude claude-sonnet-4-6 tramite l’API di Anthropic) classifica la tua intenzione, stabilisce quali servizi interrogare e pianifica la sequenza di chiamate UADP.",
        },
        {
          title: "UADP recupera dati strutturati",
          body: "Il client UADP invia richieste firmate con il tuo token di passkey. I servizi restituiscono JSON tipizzato, non HTML. L’agente legge direttamente tipi di schema come uadp:transaction o uadp:email.",
        },
        {
          title: "L’interfaccia si genera dalla configurazione",
          body: "ComponentConfig — JSON serializzabile che puoi personalizzare a voce — dice al motore di rendering Solid.js come mostrare i risultati. Nessun layout fisso, nessun CSS per sito.",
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
        {
          label: "Caso d’uso: email",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Navigare è una seccatura, non un obiettivo.",
        body: "Nessuno vuole navigare. Le persone vogliono sapere il proprio saldo, mandare un messaggio, seguire un pacco, leggere le notizie. Il browser è l’attrito tra l’intenzione e il risultato. Astral elimina quell’attrito.",
      },
      {
        title: "Gli agenti non dovrebbero fare scraping di ciò che si può interrogare.",
        body: "Fare scraping dell’HTML per estrarre dati equivale a leggere un giornale ad alta voce a chi voleva una sola informazione. Se un servizio può esporre dati strutturati, deve farlo. UADP è quel contratto.",
      },
      {
        title: "Centralizza l’intenzione, non i dati.",
        body: "I tuoi dati restano dove sono: sui server della tua banca, del tuo provider di posta, del tuo calendario. Ciò che Astral centralizza è l’interfaccia: una conversazione, un agente, tutti i servizi. Centralizzazione a livello di esperienza, non di archiviazione.",
      },
      {
        title: "Le tue passkey. Il tuo dispositivo. Le tue chiavi.",
        body: "Le chiavi private appartengono all’hardware: il tuo Secure Enclave, il tuo TPM, il tuo StrongBox. Non transitano mai su una rete, non toccano mai un server, non vivono mai in un database che qualcuno può violare. L’autenticazione è un’operazione locale. Tutto il resto è solo verifica.",
      },
      {
        title: "L’interfaccia dovrebbe generarsi da sola a partire da un protocollo, non essere scritta a mano per ogni sito.",
        body: "ComponentConfig è JSON serializzabile. Il motore di rendering lo legge e produce la tua interfaccia. La personalizzi a voce. Si sincronizza tra i dispositivi. Non serve un designer per ogni nuovo servizio: il protocollo specifica la forma, la configurazione specifica la presentazione.",
      },
      {
        title: "Gli agenti hanno bisogno di indizi, non di congetture.",
        body: "ai_hints è un campo UADP di prima classe: indicazioni leggibili dalle macchine, scritte dagli sviluppatori del servizio per gli agenti che ne consumano i dati. Cosa è obsoleto? Quali azioni sono comuni? Cosa dovrebbe privilegiare l’agente? Sono questioni di protocollo, non ripensamenti.",
      },
      {
        title: "I protocolli aperti battono i giardini recintati.",
        body: "Il web ha vinto perché HTTP e HTML erano aperti. La posta ha scalato perché SMTP era aperto. UADP è aperto. Qualsiasi servizio può implementarlo, qualsiasi agente può consumarlo, qualsiasi sviluppatore può estenderlo. Un protocollo chiuso per l’accesso agentico ai dati ripeterebbe tutti gli errori che l’era delle piattaforme ha già fatto.",
      },
      {
        title: "Il browser di domani non mostra pagine: risponde a domande.",
        body: "Un URL è un luogo. Una domanda è un’intenzione. Astral instrada intenzioni, non luoghi. Quando chiedi \"quanto ho speso il mese scorso?\", la risposta giusta non è un URL: è un numero, con la sua fonte, verificato e seguito da un’azione se lo dici tu.",
      },
      {
        title: "Un’unica casella per tutti i tuoi servizi.",
        body: "Email, messaggi, notifiche, transazioni, menzioni social: tutto si contende la tua attenzione in app separate, con accessi separati e sistemi di notifica separati. Astral li aggrega tramite UADP in un unico flusso che il tuo agente può smistare, mettere in ordine di priorità e gestire per tuo conto.",
      },
    ],
    articleJsonLd: {
      headline: "Il Manifesto del web agentico",
      description: "Nove tesi sul perché il browser tradizionale è l’interfaccia sbagliata per un mondo che mette l’IA al primo posto, e su come dovrebbe essere invece il web agentico.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "Il Manifesto del web agentico — Astral",
      nineThesesOnWhyThe: "Nove tesi sul perché il browser tradizionale è l’interfaccia sbagliata per un mondo che mette l’IA al primo posto, e su come dovrebbe essere invece il web agentico.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Pubblicato il 2026-04-17 &middot; PerseuSoft",
      the: "Il",
      agenticWebManifesto: "<span class=\"@c6\"> Manifesto del web </span> <br />agentico",
      theWebWasDesignedFor: "Il web è stato progettato perché le persone leggessero HTML. Gli agenti meritano di meglio.",
      theseArenTPredictionsThey: "Queste non sono previsioni. Sono i vincoli di progetto attorno ai quali costruiamo Astral oggi. Il web agentico non è una funzione di qualche browser di un futuro lontano: è un altro tipo di software, costruito su altre premesse, con un altro protocollo alla base.",
      ifYouThinkTheseConstraints: "Se pensi che questi vincoli siano giusti, leggi la <a href=\"/uadp\" class=\"@c4\">specifica del protocollo UADP</a>, <a href=\"/#download\" class=\"@c7\">scarica Astral</a> e costruisci sopra di esso. Il protocollo è aperto. Il browser sta arrivando.",
      perseusoftApril2026: "&mdash; PerseuSoft, aprile 2026",
      readyToBrowseDifferently: "Pronto a navigare in modo diverso?",
      astralIsWhereTheManifesto: "Astral è il luogo in cui il manifesto diventa realtà. Parla con un agente. Collega i servizi. Guarda UADP in azione.",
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
        q: "Cosa succede se un servizio non supporta UADP?",
        a: "Astral include adattatori di scraping: normalizzatori configurati in YAML che analizzano l’HTML di un servizio e lo mappano sui tipi di schema UADP appropriati. L’agente riceve sempre dati strutturati, anche da servizi non nativi UADP. Il supporto nativo è sempre preferibile; gli adattatori sono il ripiego.",
      },
      {
        q: "Chiunque può implementare UADP?",
        a: "Sì. La specifica del protocollo e l’implementazione di riferimento sono disponibili su GitHub, su github.com/joseespana/uadp-protocol. Qualsiasi servizio può implementare endpoint UADP senza costi di licenza.",
      },
      {
        q: "Come funziona l’autenticazione con UADP?",
        a: "UADP usa token firmati con passkey. Quando ti autentichi, il tuo dispositivo firma una sfida con una chiave privata che non lascia mai l’hardware (Secure Enclave, TPM o StrongBox). Il token risultante viene allegato alle richieste UADP. I servizi convalidano il token senza mai vedere le tue credenziali.",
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
      uadpIsTheOpenProtocol: "UADP è il protocollo aperto che permette agli agenti IA di accedere ai dati di un servizio come JSON strutturato invece che HTML. Scopri come funzionano l’autoscoperta, i tipi di schema e i token di passkey.",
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
      gracefulDegradationScrapingAdapters: "Degradazione graduale — adattatori di scraping",
      servicesThatDonTNatively: "I servizi che non parlano UADP in modo nativo sono gestiti da adattatori di scraping: normalizzatori configurati in YAML che estraggono i dati dall’HTML e li mappano sui tipi di schema appropriati. L’agente riceve sempre un oggetto UADP tipizzato. Il supporto UADP nativo è sempre preferibile; gli adattatori sono il ponte pratico mentre l’adozione cresce.",
      whyAgentsNeedAProtocol: "Perché gli agenti hanno bisogno di un protocollo",
      theHistoryOfTheWeb: "La storia del web è una storia di protocolli: HTTP per il trasporto, HTML per i documenti, CSS per lo stile. Ogni protocollo ha risolto un problema di coordinamento: ha dato a editori e browser un contratto comune, così ciascuno poteva evolvere in modo indipendente.",
      theAgenticWebNeedsThe: "Il web agentico ha bisogno della stessa cosa. Senza UADP, ogni team di agenti IA costruisce il proprio livello di scraping per ogni servizio, e quei livelli si rompono ogni volta che un servizio cambia layout. Con UADP, i servizi espongono un’API stabile, gli agenti consumano uno schema tipizzato ed entrambe le parti possono evolvere in modo indipendente.",
      thisIsTheSameBet: "È la stessa scommessa fatta dal web nel 1994: standardizzare il protocollo e lasciare che l’ecosistema cresca sopra. UADP è quella scommessa per gli agenti. Esplora la specifica e l’implementazione su <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Domande frequenti",
      relatedPages: "Pagine correlate",
      talkToAnAgentThat: "Parla con un agente che parla UADP",
      astralSAgentWorksOn: "L’agente di Astral lavora su dati compatibili con UADP. Chiedigli qualsiasi cosa sui tuoi servizi collegati.",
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
        {
          title: "Token firmati",
          body: "Le richieste sono firmate con la tua passkey. Il servizio convalida la firma. Nessuna password transita sulla rete. La tua chiave privata non lascia mai il tuo dispositivo.",
        },
      ],
      list2: [
        {
          label: "Cos’è un browser agentico?",
        },
        {
          label: "Caso d’uso: email",
        },
        {
          label: "Caso d’uso: banca",
        },
        {
          label: "Caso d’uso: acquisti",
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
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "La mia banca è supportata?",
          acceptedAnswer: {
            text: "Astral supporta qualsiasi banca che esponga un manifesto UADP. Per le banche che non supportano ancora UADP in modo nativo, Astral usa adattatori di scraping che normalizzano i dati dei conti nello stesso schema JSON strutturato. Le principali banche retail di USA, UE e Regno Unito sono coperte dalla libreria di adattatori.",
          },
        },
        {
          name: "Astral conserva le mie credenziali bancarie?",
          acceptedAnswer: {
            text: "No. Astral usa passkey WebAuthn per servizio: le tue credenziali bancarie non vengono mai digitate in Astral né archiviate su alcun server. I token di autenticazione sono limitati a ogni azione e scadono dopo l’uso. La tua chiave privata non lascia mai il Secure Enclave o il TPM del tuo dispositivo.",
          },
        },
        {
          name: "L’agente può spostare denaro senza la mia approvazione?",
          acceptedAnswer: {
            text: "Mai. Ogni transazione in uscita richiede la tua conferma esplicita con passkey. L’agente propone il bonifico, ti mostra importo esatto, destinazione e causale, e tu approvi con un gesto biometrico o una chiave hardware. Non c’è modo di aggirare questo passaggio.",
          },
        },
        {
          name: "Quali normative si applicano al banking agentico?",
          acceptedAnswer: {
            text: "Astral opera come client di lettura e azione sopra i tuoi conti bancari esistenti, in modo simile ai client Open Banking PSD2 nell’UE. Astral non detiene fondi, non emette carte e non fornisce servizi finanziari. La conformità normativa è responsabilità della banca sottostante. Astral aggiunge sopra un livello di agente che tutela la privacy.",
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: "Banking agentico — Le tue finanze a una conversazione di distanza | Astral",
      seeBalancesMoveMoneyCategorize: "Controlla i saldi, sposta denaro, classifica le transazioni, paga le bollette — il tutto con il tuo agente Astral. Protetto da passkey. Le chiavi non lasciano mai il tuo dispositivo. Unificato su tutte le tue banche.",
      useCaseBanking: "<span class=\"@c8\"></span> Caso d’uso &middot; Banca",
      agenticBankingYourFinancesOne2: "Banking agentico &mdash; <span class=\"@c6\"> Le tue finanze, </span> a una conversazione di distanza",
      seeBalancesMoveMoneyCategorize2: "Controlla i saldi, sposta denaro, classifica le transazioni, paga le bollette. Il tutto con il tuo agente. Protetto da passkey. Le chiavi non lasciano mai il tuo dispositivo.",
      downloadAstral: "Scarica Astral",
      whyAstral: "Perché Astral",
      whyBankingNeedsAnAgentic: "Perché la banca ha bisogno di un livello agentico",
      theAverageHouseholdHasAccounts: "Una famiglia media ha conti presso 3–5 istituti finanziari: un conto corrente in una banca, i risparmi in un’altra, una carta di credito da una terza, un broker per gli investimenti e un fondo pensione. Sapere quanto vali significa aprire sei app diverse, accedere sei volte e fare calcoli a mente tra sei interfacce diverse.",
      thatSBeforeYouTry: "E questo prima ancora di provare ad agire su qualcosa. Spostare denaro tra conti richiede di districarsi tra coordinate bancarie, codici di conferma e procedure guidate in 3 passaggi. Individuare un addebito sospetto significa scorrere centinaia di transazioni in ogni istituto. Un agente che parla con tutte le tue banche tramite UADP elimina ogni attrito.",
      whatYourAgentCanDo: "Cosa può fare il tuo agente",
      securityModel: "Modello di sicurezza",
      exampleConversations: "Conversazioni di esempio",
      whatDidISpendOn: "\"Quanto ho speso in cibo questo mese?\"",
      youVeSpent487On: "Finora ad aprile hai speso 487 $ in cibo: 210 $ al ristorante, 195 $ al supermercato e 82 $ sulle app di consegna. È il 18% in più della tua media di aprile, che è 413 $. Vuoi il dettaglio per esercente?",
      move500ToMySavings: "\"Sposta 500 $ sul mio conto di risparmio.\"",
      transfer500FromChaseChecking: "Trasferire 500 $ da Chase Checking (...4821) a Marcus Savings (...7703). Saldo del tuo conto corrente dopo il trasferimento: 2.143 $. Conferma con la tua passkey per procedere.",
      showMeAnythingSuspiciousFrom: "\"Mostrami tutto ciò che è sospetto della settimana scorsa.\"",
      t2ItemsFlagged134: "2 voci segnalate: (1) un addebito di 34,99 $ da \"CLDSTRG-PRO\" il 14 apr; nei tuoi registri non risulta nessun abbonamento corrispondente. (2) Un addebito doppio di 12,00 $ da Spotify il 15 apr; ti era già stato addebitato il 1° apr. Vuoi che li contesti entrambi?",
      frequentlyAskedQuestions: "Domande frequenti",
      exploreAstral: "Scopri Astral",
    },
    data: {
      list1: [
        {
          title: "Vista unificata dei saldi",
          body: "Chiedi \"qual è il mio patrimonio netto adesso?\" e ottieni una risposta unica che somma conti correnti, risparmi, carte di credito e investimenti.",
        },
        {
          title: "Rileva gli addebiti ricorrenti",
          body: "L’agente individua gli abbonamenti che avevi dimenticato, gli addebiti doppi e gli aumenti di prezzo sulle spese ricorrenti.",
        },
        {
          title: "Imposta regole di risparmio",
          body: "\"Sposta automaticamente il 10% di ogni stipendio in arrivo sul risparmio.\" Le regole sono salvate come azioni UADP — verificabili e revocabili.",
        },
        {
          title: "Confronta i tassi",
          body: "\"Il tasso del mio conto di risparmio è competitivo?\" L’agente recupera i tassi attuali di vari istituti e ti dice se conviene cambiare.",
        },
        {
          title: "Paga le bollette su richiesta",
          body: "\"Paga la mia bolletta della luce\" — l’agente individua il beneficiario giusto, propone l’importo dell’ultima fattura e attende la tua conferma con passkey.",
        },
        {
          title: "Una passkey a ogni transazione",
          body: "Ogni pagamento in uscita richiede un gesto biometrico o con chiave hardware esplicito. Non c’è modo di spostare denaro senza la tua approvazione attiva.",
        },
      ],
      list2: [
        {
          title: "Passkey WebAuthn a ogni transazione",
          body: "Ogni azione che sposta denaro avvia una cerimonia WebAuthn. La tua biometria (Face ID, impronta) o la tua chiave hardware produce una firma crittografica che autorizza importo e destinatario di quella specifica transazione.",
        },
        {
          title: "Conferma crittografica",
          body: "Le proposte di transazione sono firmate dal runtime dell’agente prima di essere mostrate. Approvi sempre un contenuto a prova di manomissione: ciò che vedi è esattamente ciò che viene eseguito.",
        },
        {
          title: "Token limitati a ogni azione",
          body: "I token di autenticazione UADP sono limitati a una singola azione e scadono subito dopo l’uso. Un token compromesso non può essere riutilizzato né servire ad autorizzare un’altra transazione.",
        },
        {
          title: "Nessuna frase di recupero nei prompt",
          body: "Le chiavi private vivono esclusivamente nel Secure Enclave, nel TPM o nello StrongBox del tuo dispositivo. Non vengono mai estratte, mai incollate in una chat e mai trasmesse su alcuna rete.",
        },
      ],
      list3: [
        {
          q: "La mia banca è supportata?",
          a: "Astral supporta qualsiasi banca che esponga un manifesto UADP. Per le banche che non supportano ancora UADP in modo nativo, Astral usa adattatori di scraping che normalizzano i dati dei conti nello stesso schema JSON strutturato. Le principali banche retail di USA, UE e Regno Unito sono coperte dalla libreria di adattatori.",
        },
        {
          q: "Astral conserva le mie credenziali bancarie?",
          a: "No. Astral usa passkey WebAuthn per servizio: le tue credenziali bancarie non vengono mai digitate in Astral né archiviate su alcun server. I token di autenticazione sono limitati a ogni azione e scadono dopo l’uso. La tua chiave privata non lascia mai il Secure Enclave o il TPM del tuo dispositivo.",
        },
        {
          q: "L’agente può spostare denaro senza la mia approvazione?",
          a: "Mai. Ogni transazione in uscita richiede la tua conferma esplicita con passkey. L’agente propone il bonifico, ti mostra importo esatto, destinazione e causale, e tu approvi con un gesto biometrico o una chiave hardware. Non c’è modo di aggirare questo passaggio.",
        },
        {
          q: "Quali normative si applicano al banking agentico?",
          a: "Astral opera come client di lettura e azione sopra i tuoi conti bancari esistenti, in modo simile ai client Open Banking PSD2 nell’UE. Astral non detiene fondi, non emette carte e non fornisce servizi finanziari. La conformità normativa è responsabilità della banca sottostante. Astral aggiunge sopra un livello di agente che tutela la privacy.",
        },
      ],
      list4: [
        {
          label: "Perché Astral",
        },
        {
          label: "Protocollo UADP",
        },
        {
          label: "Caso d’uso: email",
        },
        {
          label: "Caso d’uso: acquisti",
        },
      ],
    },
  },
  useCaseEmail: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Funziona con Gmail?",
          acceptedAnswer: {
            text: "Sì. Oggi Astral si collega a Gmail, Outlook e Fastmail. Qualsiasi provider che esponga un manifesto UADP è supportato in modo nativo. I provider senza UADP sono raggiunti tramite gli adattatori di scraping di Astral, che normalizzano la tua casella in dati strutturati su cui l’agente può agire.",
          },
        },
        {
          name: "La mia email viene letta dal provider di IA?",
          acceptedAnswer: {
            text: "All’LLM viene inviato solo il contenuto su cui fai esplicitamente una domanda. La tua chiave privata non lascia mai il tuo dispositivo, e Astral non invia mai l’intera casella di posta a nessun server. I prompt sono limitati al contesto minimo necessario per rispondere alla tua richiesta.",
          },
        },
        {
          name: "Può inviare email per mio conto?",
          acceptedAnswer: {
            text: "Sì, con la tua conferma. L’agente scrive la risposta e te la mostra prima di inviarla. Approvi con un gesto di passkey: nessuna email lascia il tuo account senza un passaggio di conferma esplicito.",
          },
        },
        {
          name: "E se un provider non supporta UADP?",
          acceptedAnswer: {
            text: "Astral ripiega sul suo livello di adattatori di scraping. Le definizioni degli adattatori in YAML normalizzano i client di posta basati su HTML nello stesso schema JSON strutturato che l’agente usa con i provider nativi UADP. Dal punto di vista dell’agente, l’esperienza è identica.",
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: "Agente IA per l’email — Smetti di gestire la tua casella di posta | Astral",
      astralSAiAgentReads: "L’agente IA di Astral legge, smista, scrive bozze e risponde alla tua email su Gmail, Outlook e Fastmail — il tutto in un’unica conversazione. Protetto da passkey. Local-first.",
      useCaseEmail: "<span class=\"@c1\"></span> Caso d’uso &middot; Email",
      aiAgentForEmailStop2: "Agente IA per l’email &mdash; <span class=\"@c6\"> Smetti di gestire la tua casella di posta, </span> lascia fare al tuo agente",
      astralSAgentReadsTriages: "L’agente di Astral legge, smista, scrive bozze e risponde alla tua email su Gmail, Outlook e Fastmail &mdash; il tutto in un’unica conversazione.",
      downloadAstral: "Scarica Astral",
      whyAstral: "Perché Astral",
      theInboxIsABroken: "La casella di posta è un’interfaccia rotta",
      emailWasDesignedForHumans: "L’email è stata progettata perché le persone smistino, leggano e rispondano a mano, un messaggio alla volta. Oggi il professionista medio riceve più di 120 email al giorno. La casella di posta è diventata un secondo lavoro &mdash; smistare, annullare l’iscrizione, posticipare, etichettare, archiviare, ripetere.",
      noAmountOfFiltersOr: "Nessuna quantità di filtri o cartelle intelligenti risolve un’interfaccia gestita fondamentalmente da esseri umani. Il problema non è il client di posta. Il problema è che una persona fa un lavoro che dovrebbe gestire un agente ben informato. Astral sostituisce la casella di posta con una conversazione.",
      whatYourAgentCanDo: "Cosa può fare il tuo agente",
      howItWorks: "Come funziona",
      exampleConversations: "Conversazioni di esempio",
      catchMeUpOnWhat: "\"Aggiornami su cosa mi sono perso mentre ero fuori.\"",
      youGot47Emails3: "Hai ricevuto 47 email. 3 richiedono la tua attenzione: una revisione del contratto dall’ufficio legale (da consegnare venerdì), una domanda di Marco sul budget del T3 e un conflitto di calendario segnalato dal tuo assistente. Il resto sono newsletter, ricevute e avvisi automatici — vuoi che le archivi?",
      declineThe3pmMeetingWith: "\"Declina con gentilezza la riunione delle 15 con Jensen.\"",
      draftReadyHiJensenThanks: "Bozza pronta: \"Ciao Jensen, grazie per l’invito — giovedì alle 15 non riesco. Volentieri troviamo un altro momento la prossima settimana, se ti va bene.\" La invio?",
      unsubscribeFromAnythingIHaven: "\"Annulla l’iscrizione a tutto ciò che non apro da 3 mesi.\"",
      found14SendersMatchingThat: "Ho trovato 14 mittenti che corrispondono a quel criterio: Morning Brew, il digest di ProductHunt, 3 newsletter di prove di SaaS e altri 9. Invierò richieste di cancellazione a tutti e 14. Confermi?",
      privacyByDesign: "Privacy fin dalla progettazione",
      keysStayOnYourDevice: "Le chiavi restano sul tuo dispositivo",
      webauthnPasskeysAreStoredIn: "Le passkey WebAuthn sono conservate nel Secure Enclave o nel TPM del tuo dispositivo. Il server di Astral non detiene mai le tue credenziali di autenticazione &mdash; nemmeno temporaneamente.",
      minimalContextToLlm: "Contesto minimo all’LLM",
      onlyTheEmailContentRequired: "Al modello linguistico viene inviato solo il contenuto dell’email necessario per rispondere alla tua richiesta specifica. L’intera casella di posta non lascia mai il tuo dispositivo in blocco.",
      frequentlyAskedQuestions: "Domande frequenti",
      exploreAstral: "Scopri Astral",
    },
    data: {
      list1: [
        {
          title: "Riassumi la posta della notte",
          body: "Svegliati con un riepilogo di due frasi: cosa conta, cosa può aspettare, cosa puoi ignorare del tutto.",
        },
        {
          title: "Bozze di risposta con la tua voce",
          body: "Addestrato sulle tue risposte passate, l’agente scrive messaggi che suonano come te. Tu rivedi, ritocchi, confermi.",
        },
        {
          title: "Mostra solo ciò che conta",
          body: "Ricevute, newsletter e avvisi automatici vengono filtrati. Ti arrivano solo le conversazioni tra persone.",
        },
        {
          title: "Pianifica a partire dai thread",
          body: "\"Organizza una call di 30 min con Sarah\" legge il thread, trova uno spazio in comune e prepara l’invito — senza copia e incolla.",
        },
        {
          title: "Annulla le iscrizioni su larga scala",
          body: "\"Cancellami da tutto ciò che non apro da 3 mesi\" — l’agente individua, annulla le iscrizioni e conferma l’elenco prima di agire.",
        },
        {
          title: "Tieni traccia delle azioni da fare",
          body: "Gli impegni sepolti nei thread di posta vengono estratti e mostrati come attività. Niente si perde per strada.",
        },
      ],
      list2: [
        {
          title: "Collegati con la passkey",
          body: "Il tuo account di posta è collegato con una passkey WebAuthn. La tua chiave privata resta sul tuo dispositivo — Astral non vede mai la tua password.",
        },
        {
          title: "UADP recupera la posta strutturata",
          body: "Invece dell’HTML, Astral riceve la tua posta come JSON tipizzato con campi ai_hints — metadati che l’agente usa per dare priorità e agire.",
        },
        {
          title: "L’agente agisce per tuo conto",
          body: "Dai un’istruzione in linguaggio naturale. L’agente pianifica i passaggi, ti mostra cosa farà ed esegue con la tua approvazione.",
        },
      ],
      list3: [
        {
          q: "Funziona con Gmail?",
          a: "Sì. Oggi Astral si collega a Gmail, Outlook e Fastmail. Qualsiasi provider che esponga un manifesto UADP è supportato in modo nativo. I provider senza UADP sono raggiunti tramite gli adattatori di scraping di Astral, che normalizzano la tua casella in dati strutturati su cui l’agente può agire.",
        },
        {
          q: "La mia email viene letta dal provider di IA?",
          a: "All’LLM viene inviato solo il contenuto su cui fai esplicitamente una domanda. La tua chiave privata non lascia mai il tuo dispositivo, e Astral non invia mai l’intera casella di posta a nessun server. I prompt sono limitati al contesto minimo necessario per rispondere alla tua richiesta.",
        },
        {
          q: "Può inviare email per mio conto?",
          a: "Sì, con la tua conferma. L’agente scrive la risposta e te la mostra prima di inviarla. Approvi con un gesto di passkey: nessuna email lascia il tuo account senza un passaggio di conferma esplicito.",
        },
        {
          q: "E se un provider non supporta UADP?",
          a: "Astral ripiega sul suo livello di adattatori di scraping. Le definizioni degli adattatori in YAML normalizzano i client di posta basati su HTML nello stesso schema JSON strutturato che l’agente usa con i provider nativi UADP. Dal punto di vista dell’agente, l’esperienza è identica.",
        },
      ],
      list4: [
        {
          label: "Perché Astral",
        },
        {
          label: "Protocollo UADP",
        },
        {
          label: "Caso d’uso: banca",
        },
        {
          label: "Caso d’uso: acquisti",
        },
      ],
    },
  },
  useCaseShopping: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Quali negozi sono supportati?",
          acceptedAnswer: {
            text: "Astral supporta qualsiasi rivenditore che esponga un manifesto UADP. Amazon, eBay e i principali negozi indipendenti sono coperti oggi da adattatori UADP. Per i negozi senza supporto UADP, gli adattatori di scraping di Astral normalizzano le schede prodotto nello stesso JSON strutturato che l’agente usa per i confronti e le azioni sul carrello.",
          },
        },
        {
          name: "L’agente compra senza chiedere?",
          acceptedAnswer: {
            text: "No. Ogni acquisto richiede la tua conferma esplicita con passkey. L’agente propone un carrello — mostrandoti esattamente cosa ordinerà, da quale negozio e a che prezzo — e tu approvi con un gesto biometrico o una chiave hardware. L’acquisto automatico non è una funzione che Astral offre.",
          },
        },
        {
          name: "Come funziona il monitoraggio dei prezzi?",
          acceptedAnswer: {
            text: "Dai all’agente un prodotto e un prezzo obiettivo. Astral interroga a intervalli regolari l’endpoint UADP del prodotto e ti avvisa quando il prezzo scende sotto la tua soglia. Puoi impostarlo per avvisarti soltanto, oppure per proporre un acquisto in automatico quando la condizione si verifica — richiedendo comunque la tua passkey per confermare.",
          },
        },
        {
          name: "E i resi?",
          acceptedAnswer: {
            text: "L’agente può avviare le procedure di reso attraverso la stessa interfaccia di azioni UADP usata per gli acquisti. Individua il tuo ordine, controlla il termine per il reso e genera l’etichetta di reso o avvia la richiesta di rimborso — sempre con la tua conferma esplicita prima di inviare qualsiasi cosa.",
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: "Agente IA per gli acquisti — Descrivilo, il tuo agente lo compra | Astral",
      tellYourAstralAgentWhat: "Di’ al tuo agente Astral cosa ti serve. Confronta Amazon, eBay e negozi indipendenti, monitora i prezzi e chiede conferma prima dell’acquisto. Protetto da passkey. Local-first.",
      useCaseShopping: "<span class=\"@c1\"></span> Caso d’uso &middot; Acquisti",
      aiShoppingAgentDescribeIt2: "Agente IA per gli acquisti &mdash; <span class=\"@c6\"> Descrivilo, </span> il tuo agente lo compra",
      tellYourAgentWhatYou: "Di’ al tuo agente cosa ti serve. Confronta Amazon, eBay e negozi indipendenti &mdash; poi chiede conferma prima dell’acquisto.",
      downloadAstral: "Scarica Astral",
      whyAstral: "Perché Astral",
      theShoppingTabHell: "L’inferno delle schede per lo shopping",
      buyingSomethingOnlineIsSupposed: "Comprare online dovrebbe essere comodo. In pratica significa aprire 12 schede: Amazon, eBay, tre siti di marchi, due strumenti di confronto prezzi, un aggregatore di recensioni e un thread di Reddit del 2022. Incroci le specifiche, strizzi gli occhi davanti a valutazioni gonfiate da recensioni a pagamento e alla fine tiri a indovinare l’offerta migliore.",
      priceComparisonSitesAreCrawlers: "I siti di confronto prezzi sono crawler che ti mostrano dati vecchi. I siti di recensioni sono pilotati. E dopo tutta questa ricerca devi ancora aggiungere al carrello a mano, inserire il tuo indirizzo e scegliere una spedizione — su più negozi se compri articoli diversi. Un agente che legge dati di prodotto UADP strutturati elimina ognuno di questi passaggi.",
      whatYourAgentCanDo: "Cosa può fare il tuo agente",
      exampleConversations: "Conversazioni di esempio",
      findMeAUsbC: "\"Trovami un hub USB-C sotto i 40 $ che funzioni con Mac.\"",
      found3StrongOptionsUnder: "Ho trovato 3 ottime opzioni sotto i 40 $: Anker 5-in-1 (34 $, 4,6 stelle, 12k recensioni), CalDigit Soho (38 $, 4,8 stelle, 3k recensioni) e un Satechi 6-in-1 (39 $, 4,5 stelle, 8k recensioni). Tutte confermate compatibili con macOS. Vuoi il confronto completo delle specifiche?",
      trackTheSonyWh1000xm5: "\"Monitora le Sony WH-1000XM5 e comprale quando scendono sotto i 250 $.\"",
      priceAlertSetCurrentPrice: "Avviso di prezzo impostato. Prezzo attuale: 279 $ su Amazon. Lo controllo ogni giorno e ti avviso quando scende sotto i 250 $. Quando succede, ti propongo un acquisto da confermare — non compro senza chiedere prima.",
      reOrderTheCoffeeI: "\"Riordina il caffè che ho preso il mese scorso.\"",
      foundItIntelligentsiaBlackCat: "L’ho trovato — Intelligentsia Black Cat Espresso, 12 oz, ordinato il 19 mar su Amazon per 17,95 $. Il prezzo attuale è 18,49 $. Lo aggiungo al carrello e confermi con la tua passkey?",
      howPurchasesHappen: "Come avviene un acquisto",
      frequentlyAskedQuestions: "Domande frequenti",
      exploreAstral: "Scopri Astral",
    },
    data: {
      list1: [
        {
          title: "Cerca su più negozi via UADP",
          body: "Un’unica richiesta si propaga contemporaneamente su Amazon, eBay e qualsiasi rivenditore abilitato UADP. I risultati tornano come JSON tipizzato — confrontabili, ordinabili, filtrabili.",
        },
        {
          title: "Monitora il prezzo di qualsiasi prodotto",
          body: "Imposta un prezzo obiettivo. L’agente lo controlla a intervalli regolari e ti avvisa appena scende. Nessuna estensione del browser necessaria: funziona in modo nativo dentro Astral.",
        },
        {
          title: "Raggruppa le azioni sul carrello",
          body: "Compri da più negozi? L’agente assembla una vista unificata del carrello, ti fa rivedere tutto in un posto solo ed effettua ogni ordine con un unico flusso di conferma.",
        },
        {
          title: "Verifica le recensioni",
          body: "L’agente incrocia le valutazioni con i dati degli acquisti verificati e con analisi di recensioni di terze parti, segnalando i prodotti la cui qualità delle recensioni sembra manipolata.",
        },
        {
          title: "Conferma con passkey",
          body: "Ogni acquisto avvia una cerimonia WebAuthn. Vedi esattamente cosa stai comprando, da dove e a che prezzo — e approvi con la biometria o una chiave hardware.",
        },
        {
          title: "Riordina dalla cronologia",
          body: "\"Riordina il caffè che ho preso il mese scorso\" — l’agente individua il prodotto esatto nella cronologia dei tuoi ordini e propone un riacquisto al prezzo attuale.",
        },
      ],
      list2: [
        {
          title: "L’agente propone",
          body: "L’agente cerca, confronta e assembla un carrello. Ti presenta esattamente cosa intende acquistare: prodotto, negozio, prezzo, spedizione.",
        },
        {
          title: "Tu rivedi",
          body: "Vedi il carrello completo prima che accada qualsiasi cosa. Modifica le quantità, cambia negozio o rifiuta del tutto gli articoli.",
        },
        {
          title: "La passkey conferma",
          body: "Una cerimonia WebAuthn lega la tua biometria o la tua chiave hardware al contenuto esatto del carrello. La firma non può essere riutilizzata per un altro ordine.",
        },
        {
          title: "Ordine effettuato via UADP",
          body: "Astral invia l’ordine tramite l’endpoint delle azioni UADP del rivenditore. Ricevi una ricevuta di conferma nella conversazione.",
        },
      ],
      list3: [
        {
          q: "Quali negozi sono supportati?",
          a: "Astral supporta qualsiasi rivenditore che esponga un manifesto UADP. Amazon, eBay e i principali negozi indipendenti sono coperti oggi da adattatori UADP. Per i negozi senza supporto UADP, gli adattatori di scraping di Astral normalizzano le schede prodotto nello stesso JSON strutturato che l’agente usa per i confronti e le azioni sul carrello.",
        },
        {
          q: "L’agente compra senza chiedere?",
          a: "No. Ogni acquisto richiede la tua conferma esplicita con passkey. L’agente propone un carrello — mostrandoti esattamente cosa ordinerà, da quale negozio e a che prezzo — e tu approvi con un gesto biometrico o una chiave hardware. L’acquisto automatico non è una funzione che Astral offre.",
        },
        {
          q: "Come funziona il monitoraggio dei prezzi?",
          a: "Dai all’agente un prodotto e un prezzo obiettivo. Astral interroga a intervalli regolari l’endpoint UADP del prodotto e ti avvisa quando il prezzo scende sotto la tua soglia. Puoi impostarlo per avvisarti soltanto, oppure per proporre un acquisto in automatico quando la condizione si verifica — richiedendo comunque la tua passkey per confermare.",
        },
        {
          q: "E i resi?",
          a: "L’agente può avviare le procedure di reso attraverso la stessa interfaccia di azioni UADP usata per gli acquisti. Individua il tuo ordine, controlla il termine per il reso e genera l’etichetta di reso o avvia la richiesta di rimborso — sempre con la tua conferma esplicita prima di inviare qualsiasi cosa.",
        },
      ],
      list4: [
        {
          label: "Perché Astral",
        },
        {
          label: "Protocollo UADP",
        },
        {
          label: "Caso d’uso: email",
        },
        {
          label: "Caso d’uso: banca",
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral sostituisce Arc?",
          acceptedAnswer: {
            text: "Astral non è un sostituto diretto di Arc — è il passo successivo oltre la visione di Arc. Arc ha reinventato il modo in cui le persone navigano. Astral elimina del tutto il livello della navigazione: un agente IA recupera, filtra e presenta i tuoi dati tramite UADP, così non devi nemmeno aprire una scheda. Se amavi la filosofia di Arc, Astral è dove quella filosofia porta.",
          },
        },
        {
          name: "Posso usare Astral insieme ad Arc?",
          acceptedAnswer: {
            text: "Sì. Astral è un’applicazione desktop nativa Tauri 2 e convive tranquillamente con Arc, Chrome o qualsiasi altro browser. Usa Arc per le pagine web interattive e gli spazi organizzati con cura; usa Astral quando vuoi che il tuo agente gestisca un’attività senza che tu apra un browser.",
          },
        },
        {
          name: "Astral ha un’interfaccia di navigazione visiva come Arc?",
          acceptedAnswer: {
            text: "Astral ha un’interfaccia — una shell conversazionale e pannelli di dati strutturati renderizzati da ComponentConfig — ma non renderizza pagine web arbitrarie. L’interfaccia è pensata per leggere le risposte dell’agente e gestire i servizi, non per la navigazione tradizionale a schede.",
          },
        },
        {
          name: "Che fine fanno gli Spaces e gli Easels di Arc in un flusso di lavoro agentico?",
          acceptedAnswer: {
            text: "Gli Spaces di Arc sono un ottimo modo di organizzare le schede aperte. In Astral organizzi servizi e flussi di lavoro degli agenti invece delle schede. ComponentConfig permette al tuo agente di disporre pannelli, schede e feed — tutto guidato da comandi vocali o testuali, salvato nel tuo profilo locale e sincronizzato tra i dispositivi.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral contro Arc: l’alternativa agentica al browser Arc",
      arcReimaginedBrowsingForHumans: "Arc ha reinventato la navigazione per le persone. Astral elimina del tutto il browser: gli agenti gestiscono i tuoi dati tramite UADP. Scopri l’alternativa agentica ad Arc.",
      breadcrumb: "Percorso di navigazione",
      astral: "Astral",
      vsArc: "contro Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Confronto &middot; Browser agentico contro Arc",
      astralVsArcTheAgentic2: "Astral contro Arc:<br /> <span class=\"@c6\"> l’alternativa agentica al browser Arc </span>",
      arcIsGenuinelyBeautifulThe: "Arc è davvero bello. The Browser Company ha fissato un nuovo standard su come un browser può apparire e sentirsi: Spaces, Easels, Little Arc, la barra dei comandi. È l’UX di browser più curata degli ultimi anni, e lo diciamo con sincerità.",
      astralIsTheNextStep: "Astral è il passo successivo verso cui punta la filosofia di Arc: e se non servisse più navigare? Un agente IA accede ai tuoi dati come JSON strutturato tramite il <a href=\"/uadp\" class=\"@c3\">protocollo aperto UADP</a>, firma le richieste con la tua passkey e presenta i risultati in un’<a href=\"/agentic-browser\" class=\"@c3\">interfaccia conversazionale</a> che configuri a voce. Niente schede. Niente URL. Niente navigazione.",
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
      downloadAstralAndSeeWhat: "Scarica Astral e scopri come ci si sente a navigare con un agente. Niente schede. Di’ semplicemente all’agente cosa ti serve.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          feature: "Filosofia",
          astral: "Niente navigazione — gli agenti recuperano, filtrano e presentano i dati per tuo conto",
          arc: "Navigazione curata — schede, spazi e barra dei comandi reinventati",
        },
        {
          feature: "Input principale",
          astral: "Comando vocale o testuale al tuo agente IA",
          arc: "Navigazione pensata per la tastiera, con una barra dei comandi rifinita",
        },
        {
          feature: "Schede",
          astral: "Nessuna — servizi e flussi di lavoro degli agenti sostituiscono le schede",
          arc: "Spaces, schede fissate e archiviazione automatica",
        },
        {
          feature: "Integrazione dell’IA",
          astral: "Nativo per gli agenti — l’IA è il motore principale, non una funzione della barra laterale",
          arc: "Funzioni IA di Arc Max (riassunti, risposte alle domande) come componenti aggiuntivi",
        },
        {
          feature: "Privacy",
          astral: "Local-first, token firmati con passkey, zero password, le chiavi non lasciano mai il dispositivo",
          arc: "Sincronizzazione cloud tramite i server di The Browser Company",
        },
        {
          feature: "Modello di accesso ai dati",
          astral: "JSON strutturato tramite il protocollo aperto UADP, con scraping come ripiego",
          arc: "HTTP / HTML standard renderizzato con esecuzione di JS",
        },
        {
          feature: "Flussi tra servizi",
          astral: "Nativi — l’agente orchestra email, banca e acquisti in un’unica richiesta",
          arc: "Manuali — l’utente apre schede su ogni servizio",
        },
        {
          feature: "Protocollo aperto",
          astral: "Sì — UADP è una specifica aperta che chiunque può implementare",
          arc: "Nessun protocollo aperto; sincronizzazione e livello IA proprietari",
        },
      ],
      list2: [
        {
          title: "Odi gestire le schede",
          body: "L’archiviazione automatica di Arc era un passo nella direzione giusta. Astral elimina del tutto il paradigma delle schede: il tuo agente porta le informazioni a te.",
        },
        {
          title: "Vuoi che l’IA faccia di più",
          body: "Arc Max aggiunge l’IA a un browser. Astral fa dell’IA il browser. La differenza non è estetica: è architetturale.",
        },
        {
          title: "Ti importa della privacy",
          body: "Se la sincronizzazione cloud di Arc ti è mai sembrata un compromesso, il design local-first di Astral e le sue passkey protette dal Secure Enclave ti sembreranno un ritorno a casa.",
        },
      ],
      list3: [
        {
          q: "Astral sostituisce Arc?",
          a: "Astral non è un sostituto diretto di Arc — è il passo successivo oltre la visione di Arc. Arc ha reinventato il modo in cui le persone navigano. Astral elimina del tutto il livello della navigazione: un agente IA recupera, filtra e presenta i tuoi dati tramite UADP, così non devi nemmeno aprire una scheda. Se amavi la filosofia di Arc, Astral è dove quella filosofia porta.",
        },
        {
          q: "Posso usare Astral insieme ad Arc?",
          a: "Sì. Astral è un’applicazione desktop nativa Tauri 2 e convive tranquillamente con Arc, Chrome o qualsiasi altro browser. Usa Arc per le pagine web interattive e gli spazi organizzati con cura; usa Astral quando vuoi che il tuo agente gestisca un’attività senza che tu apra un browser.",
        },
        {
          q: "Astral ha un’interfaccia di navigazione visiva come Arc?",
          a: "Astral ha un’interfaccia — una shell conversazionale e pannelli di dati strutturati renderizzati da ComponentConfig — ma non renderizza pagine web arbitrarie. L’interfaccia è pensata per leggere le risposte dell’agente e gestire i servizi, non per la navigazione tradizionale a schede.",
        },
        {
          q: "Che fine fanno gli Spaces e gli Easels di Arc in un flusso di lavoro agentico?",
          a: "Gli Spaces di Arc sono un ottimo modo di organizzare le schede aperte. In Astral organizzi servizi e flussi di lavoro degli agenti invece delle schede. ComponentConfig permette al tuo agente di disporre pannelli, schede e feed — tutto guidato da comandi vocali o testuali, salvato nel tuo profilo locale e sincronizzato tra i dispositivi.",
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
            text: "Non del tutto, almeno per ora. Chrome è eccellente nel renderizzare pagine web arbitrarie, eseguire applicazioni web e supportare siti datati. Astral sostituisce Chrome per i flussi agentici che fai ogni giorno: smistare la posta, controllare la banca, fare acquisti, leggere i feed. Pensalo come il Chrome del tuo agente IA, che si occupa delle attività ripetitive sui dati così passi meno tempo nelle schede.",
          },
        },
        {
          name: "Posso usare Astral e Chrome contemporaneamente?",
          acceptedAnswer: {
            text: "Assolutamente. Astral gira come app desktop nativa (Tauri 2) accanto a qualsiasi browser che hai già. Usa Chrome per le applicazioni web interattive e i siti datati; usa Astral quando vuoi chiedere a un agente IA di controllare la tua casella di posta, seguire un pacco o riassumere il tuo estratto conto.",
          },
        },
        {
          name: "Astral supporta le estensioni di Chrome?",
          acceptedAnswer: {
            text: "No — Astral non renderizza pagine web, quindi le estensioni non hanno nulla a cui agganciarsi. Le funzionalità si aggiungono invece tramite adattatori di servizi UADP e layout ComponentConfig. Se dipendi da una specifica estensione, per ora conviene tenere quel caso d’uso in Chrome.",
          },
        },
        {
          name: "Astral è disponibile su Windows, Mac e Linux?",
          acceptedAnswer: {
            text: "Sì. Astral è costruito con Tauri 2 e punta a macOS, Windows e Linux da un’unica base di codice. Le app mobile (Android e iOS) sono nella roadmap. Gli installer desktop sono attualmente in pre-alpha; iscriviti per essere avvisato quando usciranno.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral contro Chrome: perché un browser agentico batte uno tradizionale",
      chromeRendersPagesForHumans: "Chrome renderizza pagine per le persone. Astral dà agli agenti IA un accesso strutturato ai tuoi dati. Confronta il browser agentico con Chrome e scopri quando vince ciascuno.",
      breadcrumb: "Percorso di navigazione",
      astral: "Astral",
      vsChrome: "contro Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Confronto &middot; Browser agentico contro Chrome",
      astralVsChromeWhyAn2: "Astral contro Chrome:<br /> <span class=\"@c6\"> perché un browser agentico batte uno tradizionale </span>",
      chromeIsAMasterpieceOf: "Chrome è un capolavoro di ingegneria dei motori di rendering: trasforma HTML grezzo in pixel per occhi umani. Astral è qualcosa di diverso: un’interfaccia per agenti IA che accedono ai tuoi dati come JSON strutturato tramite il <a href=\"/uadp\" class=\"@c3\">protocollo aperto UADP</a>. Niente rendering. Niente schede. Niente moduli. Di’ al tuo agente cosa ti serve e al resto pensa lui — firmato dalla tua passkey, con le chiavi private che non lasciano mai il tuo dispositivo.",
      theAgenticBrowserVsChrome: "Il dibattito tra browser agentico e Chrome non riguarda quale renderizzi più in fretta una pagina web. Riguarda se il futuro dell’informatica richieda ancora un browser — o un agente che sa già di cosa hai bisogno.",
      sideBySideAgenticBrowser: "Faccia a faccia: browser agentico contro Chrome",
      feature: "Funzionalità",
      agenticBrowser: "(browser agentico)",
      chrome: "Chrome",
      whenChromeStillWins: "Quando Chrome vince ancora",
      astralIsComplementaryToChrome: "Astral è complementare a Chrome, non un sostituto pronto all’uso. Siamo onesti sui limiti.",
      whenAstralWins: "Quando vince Astral",
      agenticWorkflowsWhereYouWant: "Flussi agentici in cui vuoi risultati, non una sessione di browser.",
      frequentlyAskedQuestions: "Domande frequenti",
      whatIsAnAgenticBrowser: "Cos’è un browser agentico?",
      aboutUadp: "Informazioni su UADP",
      astralVsArc: "Astral contro Arc",
      astralVsDia: "Astral contro Dia",
      readyToBrowseWithAn: "Pronto a navigare con un agente?",
      downloadAstralTalkToAn: "Scarica Astral, parla con un agente IA e scopri di persona la differenza tra il browser agentico e Chrome.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          feature: "Interfaccia principale",
          astral: "Conversazionale — parli o scrivi al tuo agente IA",
          chrome: "Visiva — fai clic, scorri, digiti nelle pagine web",
        },
        {
          feature: "Accesso ai dati",
          astral: "JSON strutturato tramite UADP — nessuna analisi dell’HTML necessaria",
          chrome: "Renderizza HTML; nessun livello di dati strutturati",
        },
        {
          feature: "Modello di privacy",
          astral: "Local-first, token firmati con passkey, le chiavi non lasciano mai il dispositivo",
          chrome: "Profilo sincronizzato nel cloud, cookie, tracciamento di terze parti",
        },
        {
          feature: "Estensioni",
          astral: "Adattatori di servizi UADP (a livello di protocollo)",
          chrome: "Ricco ecosistema di estensioni (Manifest V3)",
        },
        {
          feature: "Integrazione dell’IA",
          astral: "Nativo per gli agenti — l’IA è il motore principale",
          chrome: "IA aggiunta in seguito (Gemini Nano, opzionale)",
        },
        {
          feature: "Autenticazione",
          astral: "Passkey WebAuthn protette da Secure Enclave / TPM",
          chrome: "Password + supporto opzionale alle passkey",
        },
        {
          feature: "Funziona con il tuo agente",
          astral: "Sì — progettato da cima a fondo per flussi guidati dagli agenti",
          chrome: "In parte — gli agenti possono pilotarlo via CDP, non in modo nativo",
        },
        {
          feature: "Centralizza i servizi",
          astral: "Sì — email, banca, acquisti e social in un’unica interfaccia di agente",
          chrome: "No — richiede schede separate per ogni servizio",
        },
      ],
      list2: [
        {
          title: "Pagine web arbitrarie",
          body: "Se un servizio non ha un manifesto UADP né un adattatore di scraping, Chrome lo renderizza; Astral no. SPA complesse, dashboard interattive e app di intranet datate restano su Chrome.",
        },
        {
          title: "Giochi nel browser e WebGL",
          body: "Astral non ha un motore di rendering. Giochi, esperienze WebGL e applicazioni web interattive e ricche sono saldamente territorio di Chrome.",
        },
        {
          title: "DevTools e sviluppo web",
          body: "I DevTools di Chrome restano il riferimento per il debug del frontend. Se stai costruendo o ispezionando una pagina web, Chrome è lo strumento giusto.",
        },
      ],
      list3: [
        {
          title: "Smistamento della posta",
          body: "\"Riassumi le mie email non lette e segnala tutto ciò che arriva dalla mia banca.\" Una frase sostituisce venti minuti di gestione delle schede.",
        },
        {
          title: "Banca e finanza",
          body: "Controlla i saldi, individua le transazioni insolite e ricevi un riepilogo settimanale delle spese — senza accedere al sito di una banca.",
        },
        {
          title: "Acquisti e monitoraggio dei prezzi",
          body: "\"Trova l’offerta migliore sulle scarpe da corsa sotto i 120 $.\" L’agente cerca, confronta e riferisce — tu devi solo approvare.",
        },
        {
          title: "Attività pianificate",
          body: "Lascia che il tuo agente prenda appuntamenti, segua le consegne e monitori le menzioni sui social secondo la pianificazione che definisci — senza bisogno di sorveglianza.",
        },
      ],
      list4: [
        {
          q: "Astral sostituisce Chrome?",
          a: "Non del tutto, almeno per ora. Chrome è eccellente nel renderizzare pagine web arbitrarie, eseguire applicazioni web e supportare siti datati. Astral sostituisce Chrome per i flussi agentici che fai ogni giorno: smistare la posta, controllare la banca, fare acquisti, leggere i feed. Pensalo come l’interfaccia dedicata del tuo agente IA, che si occupa delle attività ripetitive sui dati così passi meno tempo nelle schede.",
        },
        {
          q: "Posso usare Astral e Chrome contemporaneamente?",
          a: "Assolutamente. Astral gira come app desktop nativa (Tauri 2) accanto a qualsiasi browser che hai già. Usa Chrome per le applicazioni web interattive e i siti datati; usa Astral quando vuoi chiedere a un agente IA di controllare la tua casella di posta, seguire un pacco o riassumere il tuo estratto conto.",
        },
        {
          q: "Astral supporta le estensioni di Chrome?",
          a: "No — Astral non renderizza pagine web, quindi le estensioni non hanno nulla a cui agganciarsi. Le funzionalità si aggiungono invece tramite adattatori di servizi UADP e layout ComponentConfig. Se dipendi da una specifica estensione, per ora conviene tenere quel caso d’uso in Chrome.",
        },
        {
          q: "Astral è disponibile su Windows, Mac e Linux?",
          a: "Sì. Astral è costruito con Tauri 2 e punta a macOS, Windows e Linux da un’unica base di codice. Le app mobile (Android e iOS) sono nella roadmap. Gli installer desktop sono attualmente in pre-alpha.",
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
            text: "Sia Dia che Astral mettono l’IA al centro dell’esperienza di navigazione. La differenza chiave sta nel protocollo e nella privacy. Astral è costruito su UADP — un protocollo aperto di dati strutturati in cui il tuo agente accede ai servizi tramite JSON firmato invece di fare scraping dell’HTML. Le tue chiavi private non lasciano mai il tuo dispositivo (Secure Enclave / TPM). Dia avvolge un motore di browser convenzionale con un livello di IA, con un approccio proprietario.",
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
            text: "Local-first significa che le tue chiavi private, la configurazione del tuo agente e la cache dei tuoi dati vivono sul tuo dispositivo. Astral usa passkey WebAuthn protette dal Secure Enclave (macOS/iOS), dal TPM (Windows) o dallo StrongBox (Android). Nessun servizio cloud vede mai la tua chiave privata. La sincronizzazione tra dispositivi usa contenuti cifrati firmati dalla tua passkey.",
          },
        },
        {
          name: "Astral può accedere a servizi che non supportano UADP?",
          acceptedAnswer: {
            text: "Sì. Astral include un livello di adattatori di scraping — adattatori definiti in YAML che normalizzano le risposte HTML in tipi di schema UADP. Così anche i servizi senza manifesto UADP sono raggiungibili tramite la stessa interfaccia di agente strutturata. I servizi nativi UADP ottengono semplicemente dati più ricchi e affidabili.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral contro Dia: un’alternativa di browser agentico a protocollo aperto",
      diaIsTheBrowserCompany: "Dia è il browser IA di The Browser Company. Astral è un browser agentico local-first a protocollo aperto, costruito su UADP. Confronta privacy, protocollo e filosofia.",
      breadcrumb: "Percorso di navigazione",
      astral: "Astral",
      vsDia: "contro Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Confronto &middot; Astral contro il browser Dia",
      astralVsDiaAnOpen2: "Astral contro Dia:<br /> <span class=\"@c6\"> un’alternativa di browser agentico a protocollo aperto </span>",
      diaIsTheBrowserCompany2: "Dia è la risposta di The Browser Company al momento dei browser IA — ed è interessante. Prendere l’eredità di Arc e sovrapporre un’esperienza nativa IA a un motore di browser è un approccio ragionevole. Rispettiamo l’ambizione.",
      astralStartsFromADifferent: "Astral parte da una premessa diversa: un protocollo aperto chiamato <a href=\"/uadp\" class=\"@c3\">UADP</a> che dà agli agenti IA un accesso strutturato ai tuoi dati — senza renderizzare HTML, senza un motore di browser e senza che le tue chiavi private tocchino mai un server. Local-first, firmato con passkey e costruito per il <a href=\"/agentic-browser\" class=\"@c3\">web agentico</a>.",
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
      experienceWhatLocalFirstOpen: "Scopri cosa significa navigare in modo local-first, a protocollo aperto e nativo per gli agenti. Download gratuito, nessun account necessario.",
      downloadAstral: "Scarica Astral",
    },
    data: {
      list1: [
        {
          feature: "Modello",
          astral: "Nativo per gli agenti — nessun motore di browser; l’IA è l’intera interfaccia",
          dia: "Browser potenziato dall’IA — motore di browser con un livello di IA sopra",
        },
        {
          feature: "Protocollo",
          astral: "UADP aperto — JSON strutturato, autoscoperta tramite /.well-known/uadp.json",
          dia: "Livello di IA proprietario su HTTP / HTML standard",
        },
        {
          feature: "Privacy / local-first",
          astral: "Le chiavi private non lasciano mai il dispositivo; archivio SQLite locale; sincronizzazione cifrata",
          dia: "Funzioni di IA basate sul cloud; dati elaborati lato server",
        },
        {
          feature: "Autenticazione con passkey",
          astral: "WebAuthn protetto da Secure Enclave, TPM o StrongBox — zero password",
          dia: "Gestione standard delle credenziali del browser",
        },
        {
          feature: "Ripiego con scraping",
          astral: "Gli adattatori YAML normalizzano l’HTML in schemi UADP per i servizi non nativi",
          dia: "Il browser renderizza l’HTML in modo nativo; nessun livello di normalizzazione",
        },
        {
          feature: "Interfaccia personalizzabile",
          astral: "ComponentConfig — layout in JSON serializzabile, modificabile a voce, sincronizzato",
          dia: "Interfaccia standard del browser; barra laterale di IA",
        },
        {
          feature: "Sincronizzazione tra dispositivi",
          astral: "Contenuto cifrato firmato con passkey; nessuna dipendenza da un cloud di terze parti",
          dia: "Sincronizzazione cloud tramite l’infrastruttura di The Browser Company",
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
          title: "Token firmati con passkey",
          body: "Ogni richiesta UADP che Astral effettua è firmata da una passkey protetta dall’hardware sicuro del tuo dispositivo (Secure Enclave su Apple Silicon, TPM su Windows). Il servizio verifica la firma senza mai vedere la tua chiave privata. Zero password. Zero vettori di phishing.",
        },
        {
          title: "Interfaccia guidata da ComponentConfig",
          body: "La tua interfaccia è JSON serializzabile — non layout fissi. Di’ al tuo agente 'mostra la mia posta in modalità compatta a sinistra e le carte della banca a destra' e ComponentConfig si aggiorna all’istante. Viene salvata nel tuo profilo locale e sincronizzata tra i dispositivi tramite contenuto cifrato.",
        },
      ],
      list3: [
        {
          q: "In cosa Astral è diverso da Dia?",
          a: "Sia Dia che Astral mettono l’IA al centro dell’esperienza di navigazione. La differenza chiave sta nel protocollo e nella privacy. Astral è costruito su UADP — un protocollo aperto di dati strutturati in cui il tuo agente accede ai servizi tramite JSON firmato invece di fare scraping dell’HTML. Le tue chiavi private non lasciano mai il tuo dispositivo (Secure Enclave / TPM). Dia avvolge un motore di browser convenzionale con un livello di IA, con un approccio proprietario.",
        },
        {
          q: "Si può consultare il codice di Astral?",
          a: "No. Astral si scarica gratuitamente, ma il suo codice sorgente non è pubblico. Ciò che è aperto è il protocollo: la specifica UADP è pubblicata su GitHub con licenza MIT, così qualsiasi servizio può implementarla e qualsiasi agente può consumarla. Crediamo che i protocolli aperti siano essenziali per un web agentico.",
        },
        {
          q: "Cosa significa local-first per Astral?",
          a: "Local-first significa che le tue chiavi private, la configurazione del tuo agente e la cache dei tuoi dati vivono sul tuo dispositivo. Astral usa passkey WebAuthn protette dal Secure Enclave (macOS/iOS), dal TPM (Windows) o dallo StrongBox (Android). Nessun servizio cloud vede mai la tua chiave privata. La sincronizzazione tra dispositivi usa contenuti cifrati firmati dalla tua passkey.",
        },
        {
          q: "Astral può accedere a servizi che non supportano UADP?",
          a: "Sì. Astral include un livello di adattatori di scraping — adattatori definiti in YAML che normalizzano le risposte HTML in tipi di schema UADP. Così anche i servizi senza manifesto UADP sono raggiungibili tramite la stessa interfaccia di agente strutturata. I servizi nativi UADP ottengono semplicemente dati più ricchi e affidabili.",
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
      useCases: "Casi d’uso",
      email: "Email",
      banking: "Banca",
      shopping: "Acquisti",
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
    defaultDescription: "Astral è un browser agentico alimentato da UADP (Universal Agentic Data Protocol). Un browser pensato prima di tutto per l’IA che centralizza ogni servizio che il tuo agente tocca — email, banca, acquisti e altro. Niente schede, niente moduli: di’ semplicemente al tuo agente cosa ti serve.",
    imageAlt: "Astral — Il browser agentico",
    keywords: "browser agentico, browser con agente IA, browser pensato per l’IA, Universal Agentic Data Protocol, UADP, alternativa ad Arc, alternativa a Dia, alternativa a Perplexity Comet, browser agentico per la banca, browser agentico per l’email, browser agentico per gli acquisti, browser IA, browser senza schede, browser guidato da agenti, PerseuSoft Astral",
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
