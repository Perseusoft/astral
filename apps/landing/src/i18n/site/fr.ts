import type { SiteOverride } from "./types";

/** Site texts for locale `fr`. Rules in `./README.md`. */
export const fr: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Qu’est-ce qu’Astral et en quoi diffère-t-il de Chrome ou d’Arc ?",
          acceptedAnswer: {
            text: "Astral est le navigateur agentique de l’ère agentique : les agents IA et vous travaillez dans les mêmes onglets réels du navigateur. Les agents de code se connectent via MCP pour piloter et tester les pages que vous créez sous vos yeux, et les agents d’Astral utilisent UADP (Universal Agentic Data Protocol) pour joindre les services par des données structurées plutôt que par du HTML.",
          },
        },
        {
          name: "Qu’est-ce qu’UADP (Universal Agentic Data Protocol) ?",
          acceptedAnswer: {
            text: "UADP est un protocole ouvert qui permet aux agents IA d’accéder aux données structurées des services — e-mail, banque, achats, réseaux sociaux — via des réponses JSON signées plutôt que du HTML. Il remplace le scraping web par une couche d’API native pour les agents, fondée sur le consentement.",
          },
        },
        {
          name: "Claude Code, Cursor ou d’autres clients MCP peuvent-ils utiliser Astral ?",
          acceptedAnswer: {
            text: "Oui, vérifié sur macOS et Linux (implémenté mais pas encore vérifié sur Windows). Astral est un serveur MCP : connectez Claude Code, Cursor, VS Code ou tout client MCP grâce à la configuration en un clic dans Réglages > Développeur. Les agents pilotent de vrais onglets, exécutent des tests avec rapports par étape, captures d’écran et, sur macOS, vidéo, enregistrent des tests reproductibles dans .astral/tests liés à des tickets, et lisent le réseau, la console, les erreurs et les performances. Les identifiants viennent du trousseau du système et ne sont jamais montrés à l’agent.",
          },
        },
        {
          name: "Astral est-il gratuit ?",
          acceptedAnswer: {
            text: "Oui. Astral se télécharge gratuitement. Il s’exécute en local sous Windows, macOS et Linux grâce à Tauri. Les identifiants restent dans le trousseau du système. Les services connectés et les fournisseurs d’IA traitent les requêtes que vous leur envoyez.",
          },
        },
        {
          name: "Comment Astral se compare-t-il à Perplexity Comet ou au navigateur Dia ?",
          acceptedAnswer: {
            text: "Comet et Dia ajoutent un assistant IA à un navigateur traditionnel. Astral est construit autour des agents : des agents de code externes se connectent via MCP et travaillent dans les mêmes onglets que vous, avec permissions, consentement et journal d’audit, et les services qui parlent UADP renvoient des données structurées qu’Astral affiche sous forme de composants d’interface adaptatifs plutôt que du HTML.",
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: "Astral — Votre agent IA, dans vos vrais onglets",
      astralIsTheAgenticBrowser: "Astral est le navigateur agentique de l’ère agentique. Les agents IA et vous travaillez dans les mêmes onglets réels : connectez Claude Code, Cursor ou n’importe quel client MCP, suivez chaque clic, enregistrez des tests reproductibles et gardez vos identifiants dans le trousseau du système.",
      skipToContent: "Aller au contenu",
      yourDevelopmentLoop: "VOTRE BOUCLE DE DÉVELOPPEMENT",
      connectBuildVerifyRepeat: "Connectez. Construisez. Vérifiez. Recommencez.",
      startWithTheWorkflowYou: "Commencez par le parcours qu’il vous faut. Ouvrez les détails quand vous êtes prêt.",
      connectYourCodingAgent: "Connectez votre agent de code",
      realTabsSharedDevtoolsAnd: "Vrais onglets, DevTools partagés et accès contrôlé",
      turnAWorkingFlowInto: "Transformez un parcours qui fonctionne en test réutilisable",
      stepReportsScreenshotsAndTests: "Rapports par étape, captures d’écran et tests enregistrés dans votre dépôt",
      takeTheSameTestsInto: "Emmenez les mêmes tests en CI",
      exploreTheRunnerAndIts: "Découvrez le runner et sa disponibilité actuelle",
      beyondTheDevelopmentLoop: "AU-DELÀ DE LA BOUCLE DE DÉVELOPPEMENT",
      stillYourEverydayBrowser: "Toujours votre navigateur de tous les jours.",
      chatWithPagesKeepYour: "Discutez avec les pages, gardez vos favoris à portée de main et intégrez vos applications locales à votre espace de travail.",
      browseChatAndInspect: "Naviguer, discuter et inspecter",
      pageContextAndDevtoolsFor: "Contexte de la page et DevTools pour vous et votre agent",
      makeTheWorkspaceYours: "Faites de l’espace de travail le vôtre",
      bookmarksAndLocalAppPlugins: "Favoris et plugins d’applications locales",
      meetUadpAstralSStructured: "<strong>Découvrez UADP, le protocole de données structurées d’Astral.</strong><br />Voyez comment les agents travaillent avec les services connectés.",
      aFewMoreThings: "QUELQUES AUTRES POINTS",
      beforeYouGetStarted: "Avant de commencer.",
      exploreTheUadpPlayground: "Explorer l’UADP Playground ↗",
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: "Qu’est-ce qu’un navigateur agentique ?",
        a: "Un navigateur agentique remplace l’interface classique du pointer-cliquer par un agent IA qui agit en votre nom. Au lieu de naviguer vous-même de site en site, l’agent récupère les données, remplit les formulaires et orchestre les services, le tout par une interface conversationnelle. Astral est le premier navigateur conçu autour de ce modèle.",
      },
      {
        q: "En quoi un navigateur agentique diffère-t-il d’un chatbot IA ordinaire ?",
        a: "Un chatbot IA répond aux questions à partir de ses données d’entraînement. Un navigateur agentique se connecte réellement à des services en direct — votre messagerie, votre banque, votre agenda, votre historique d’achats — grâce à des jetons signés par passkey et au protocole UADP. Il effectue de vraies actions, il ne se contente pas de donner des informations.",
      },
      {
        q: "Un navigateur agentique est-il sûr ?",
        a: "Le modèle de sécurité d’Astral place l’appareil au premier plan : les clés privées ne quittent jamais votre matériel. L’authentification repose sur des passkeys WebAuthn adossées au Secure Enclave ou au TPM de votre appareil. L’agent n’agit que sur ce que vous autorisez explicitement, et tous les appels réseau sont signés.",
      },
      {
        q: "Astral remplace-t-il mon navigateur actuel ?",
        a: "Astral est un complément, et à terme un remplaçant pour les tâches de navigation courantes. Pour lire les données structurées des services que vous avez connectés — messagerie, banque, fils sociaux —, Astral est plus rapide et plus capable que n’importe quel navigateur traditionnel.",
      },
      {
        q: "Qu’est-ce qu’UADP et pourquoi un navigateur agentique en a-t-il besoin ?",
        a: "UADP (Universal Agentic Data Protocol) est le protocole JSON structuré qui permet aux services d’exposer leurs données dans un format que les agents lisent directement. Sans protocole comme UADP, les agents doivent scraper du HTML — fragile, lent et facile à casser. UADP offre aux agents une interface fiable et typée.",
      },
      {
        q: "Quand Astral sera-t-il disponible ?",
        a: "Astral est actuellement en pré-alpha. Le travail sur l’architecture et le protocole central est en cours. Des versions de bureau pour macOS, Windows et Linux sont disponibles dans la section des téléchargements.",
      },
    ],
    t: {
      whatIsAnAgenticBrowser: "Qu’est-ce qu’un navigateur agentique ? — Astral",
      anAgenticBrowserReplacesTabs: "Un navigateur agentique remplace les onglets et les formulaires par un agent IA qui accède à vos données via des protocoles structurés. Découvrez comment Astral et UADP rendent la navigation pilotée par des agents réelle.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guide de référence &middot; Navigation agentique",
      whatIsAn: "Qu’est-ce qu’un",
      agenticBrowser: "navigateur agentique ?",
      aNewCategoryOfSoftware: "Une nouvelle catégorie de logiciel où un agent IA navigue à votre place — non pas en automatisant des clics, mais en parlant directement aux services via un protocole structuré. C’est la navigation pilotée par des agents.",
      theTraditionalBrowserIsDead: "Le navigateur traditionnel est un poids mort pour l’IA",
      theWebBrowserWasDesigned: "Le navigateur web a été conçu en 1991 pour que des humains lisent des documents hypertextes. Il affiche du HTML, exécute du JavaScript et peint des pixels. C’était la bonne conception pour 1994. C’est la mauvaise pour 2026.",
      whenAnAiAgentTries: "Quand un agent IA essaie d’utiliser un navigateur traditionnel, il fait l’une de ces deux choses : soit il scrape le HTML affiché (fragile, casse constamment, produit du bruit), soit il utilise un framework d’automatisation comme Playwright (lent, gourmand en ressources, fragile). Aucune des deux approches ne tient à grande échelle.",
      theFundamentalMismatchIsThis: "Le décalage fondamental est le suivant : les agents n’ont pas besoin de pixels. Ils ont besoin de données structurées. Un navigateur traditionnel leur sert un mur de HTML alors qu’il leur suffit d’un objet JSON.",
      howAnAgenticBrowserIs: "En quoi un navigateur agentique est différent",
      anAiAgentBrowserDoesn: "Un navigateur pour agents IA n’affiche pas du tout de HTML. Il communique avec les services via un protocole qui renvoie des données structurées — typées, versionnées et prêtes à être exploitées par les agents. Résultat : une interface où vous parlez, et l’agent s’occupe de tout le reste.",
      traditionalBrowser: "<span class=\"@c2\"></span> Navigateur traditionnel",
      youNavigateToEachService: "Vous allez à la main sur chaque service",
      youFillOutFormsClick: "Vous remplissez des formulaires et cliquez sur des boutons",
      dataIsLockedInsideRendered: "Les données sont enfermées dans le HTML affiché",
      aiMustScrapeOrAutomate: "L’IA doit scraper ou automatiser des clics",
      dozensOfTabsZeroMemory: "Des dizaines d’onglets, aucune mémoire",
      agenticBrowserAstral: "<span class=\"@c1\"></span> Navigateur agentique (Astral)",
      youTellTheAgentWhat: "Vous dites à l’agent ce que vous voulez",
      agentFetchesFiltersAndActs: "L’agent récupère, filtre et agit sur plusieurs services",
      dataArrivesAsTypedJson: "Les données arrivent en JSON typé via UADP",
      aiReadsStructuredObjectsNot: "L’IA lit des objets structurés, pas du bruit HTML",
      oneInterfaceForEveryService: "Une seule interface pour tous les services que vous utilisez",
      howAstralWorks: "Comment fonctionne Astral",
      astralSArchitectureHasFour: "L’architecture d’Astral comporte quatre couches qui travaillent ensemble pour rendre possible la navigation pilotée par des agents :",
      whyUadpMatters: "Pourquoi UADP compte",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> est le contrat entre les services et les agents. Sans protocole partagé, chaque navigateur agentique devrait implémenter son propre adaptateur de scraping pour chaque site web — un cauchemar de maintenance qui rend la navigation pilotée par des agents fragile par définition.",
      uadpDefines52CanonicalSchema: "UADP définit 52 types de schéma canoniques répartis en 10 catégories de services : publications sociales, transactions financières, articles, événements d’agenda, messages, produits, et plus encore. Quand un service parle UADP, un agent peut l’interroger de façon fiable, comparer des données entre services et agir, sans lire une seule ligne de HTML.",
      servicesThatDonTYet: "Les services qui ne prennent pas encore en charge UADP sont gérés par des adaptateurs de scraping qui normalisent le HTML en types de schéma UADP. L’agent voit toujours des données structurées. Le protocole est ouvert : <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">explorez-le sur GitHub</a>.",
      agenticBrowserVsAiChatbot: "Navigateur agentique et chatbot IA",
      thisDistinctionMattersAnAi: "Cette distinction compte. Un chatbot IA comme ChatGPT ou Claude.ai génère des réponses à partir de ses données d’entraînement. Il ne se connecte ni à votre vrai compte bancaire, ni à votre vraie boîte de réception, ni à votre vrai agenda. Il ne peut pas agir dans le monde.",
      anAiFirstBrowserLike: "Un navigateur pensé d’abord pour l’IA, comme Astral, est différent. Il s’authentifie auprès de vrais services avec vos passkeys, récupère des données en direct et exécute des actions — envoyer cet e-mail, payer cette facture, passer cette commande — en votre nom. Le LLM est la couche de raisonnement, mais le navigateur est la couche d’exécution. Il faut les deux.",
      theSimplestTestCanIt: "Le test le plus simple : peut-il consulter le solde réel de votre compte bancaire, là, maintenant ? Un navigateur agentique le peut. Un chatbot, non.",
      frequentlyAskedQuestions: "Questions fréquentes",
      keepExploring: "Continuez à explorer",
      seeAgentDrivenBrowsingIn: "Voyez la navigation pilotée par des agents en action",
      downloadAstralAndAskIts: "Téléchargez Astral et demandez à son agent de récupérer des données, de comparer des services ou d’expliquer le fonctionnement d’UADP.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          title: "Vous parlez ou vous écrivez",
          body: "« Montre-moi mes trois dernières transactions bancaires de plus de 200 $ » ou « Réponds à tous les e-mails non lus de mon équipe. » Du langage naturel, pas des URL.",
        },
        {
          title: "L’agent planifie",
          body: "Le runtime d’agents d’Astral (Claude claude-sonnet-4-6 via l’API Anthropic) classe votre intention, détermine les services à interroger et planifie la séquence d’appels UADP.",
        },
        {
          title: "UADP récupère des données structurées",
          body: "Le client UADP envoie des requêtes signées avec votre jeton de passkey. Les services renvoient du JSON typé, pas du HTML. L’agent lit directement des types de schéma comme uadp:transaction ou uadp:email.",
        },
        {
          title: "L’interface se construit à partir de la configuration",
          body: "ComponentConfig — du JSON sérialisable que vous personnalisez à la voix — indique au moteur de rendu Solid.js comment afficher les résultats. Pas de mises en page figées, pas de CSS par site.",
        },
      ],
      list2: [
        {
          label: "Qu’est-ce qu’UADP ?",
        },
        {
          label: "Astral contre Chrome",
        },
        {
          label: "Astral contre Arc",
        },
        {
          label: "Cas d’usage : e-mail",
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Naviguer est une corvée, pas un but.",
        body: "Personne ne veut naviguer. Les gens veulent connaître leur solde, envoyer un message, suivre un colis, lire les nouvelles. Le navigateur est le surcoût entre l’intention et le résultat. Astral supprime ce surcoût.",
      },
      {
        title: "Les agents ne devraient pas scraper ce qui peut être interrogé.",
        body: "Scraper du HTML pour en extraire des données, c’est lire un journal à voix haute à quelqu’un qui ne voulait qu’une seule information. Si un service peut exposer des données structurées, il le doit. UADP est ce contrat.",
      },
      {
        title: "Centralisez l’intention, pas les données.",
        body: "Vos données restent où elles sont : sur les serveurs de votre banque, de votre fournisseur de messagerie, de votre agenda. Ce qu’Astral centralise, c’est l’interface : une conversation, un agent, tous les services. Une centralisation au niveau de l’expérience, pas du stockage.",
      },
      {
        title: "Vos passkeys. Votre appareil. Vos clés.",
        body: "Les clés privées appartiennent au matériel : votre Secure Enclave, votre TPM, votre StrongBox. Elles ne transitent jamais par un réseau, ne touchent jamais un serveur, ne vivent jamais dans une base de données que quelqu’un pourrait pirater. S’authentifier est une opération locale. Tout le reste n’est que vérification.",
      },
      {
        title: "L’interface devrait se construire seule à partir d’un protocole, pas être codée à la main pour chaque site.",
        body: "ComponentConfig est du JSON sérialisable. Le moteur de rendu le lit et produit votre interface. Vous la personnalisez à la voix. Elle se synchronise entre vos appareils. Pas besoin d’un designer pour chaque nouveau service : le protocole définit la forme, la configuration définit la présentation.",
      },
      {
        title: "Les agents ont besoin d’indices, pas de devinettes.",
        body: "ai_hints est un champ UADP à part entière : des consignes lisibles par une machine, écrites par les développeurs du service pour les agents qui consomment leurs données. Qu’est-ce qui est périmé ? Quelles actions sont courantes ? Que doit privilégier l’agent ? Ce sont des questions de protocole, pas des détails ajoutés après coup.",
      },
      {
        title: "Les protocoles ouverts battent les jardins clos.",
        body: "Le web a gagné parce que HTTP et HTML étaient ouverts. L’e-mail a passé l’échelle parce que SMTP était ouvert. UADP est ouvert. N’importe quel service peut l’implémenter, n’importe quel agent peut le consommer, n’importe quel développeur peut l’étendre. Un protocole fermé pour l’accès agentique aux données répéterait toutes les erreurs de l’ère des plateformes.",
      },
      {
        title: "Le navigateur de demain n’affiche pas des pages : il répond à des questions.",
        body: "Une URL est un emplacement. Une question est une intention. Astral route des intentions, pas des emplacements. Quand vous demandez « combien ai-je dépensé le mois dernier ? », la bonne réponse n’est pas une URL : c’est un chiffre, sourcé, vérifié, et suivi d’une action si vous le dites.",
      },
      {
        title: "Une seule boîte de réception pour tous vos services.",
        body: "E-mails, messages, notifications, transactions, mentions sur les réseaux : tout se dispute votre attention dans des applications séparées, avec des connexions séparées et des systèmes de notification séparés. Astral les agrège via UADP en un seul flux que votre agent peut trier, prioriser et traiter en votre nom.",
      },
    ],
    articleJsonLd: {
      headline: "Le Manifeste du web agentique",
      description: "Neuf thèses expliquant pourquoi le navigateur traditionnel est la mauvaise interface pour un monde pensé d’abord pour l’IA, et à quoi devrait ressembler à la place le web agentique.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "Le Manifeste du web agentique — Astral",
      nineThesesOnWhyThe: "Neuf thèses expliquant pourquoi le navigateur traditionnel est la mauvaise interface pour un monde pensé d’abord pour l’IA, et à quoi devrait ressembler à la place le web agentique.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Publié le 2026-04-17 &middot; PerseuSoft",
      the: "Le",
      agenticWebManifesto: "<span class=\"@c6\"> Manifeste du web </span> <br />agentique",
      theWebWasDesignedFor: "Le web a été conçu pour des humains qui lisent du HTML. Les agents méritent mieux.",
      theseArenTPredictionsThey: "Ce ne sont pas des prédictions. Ce sont les contraintes de conception autour desquelles nous construisons Astral aujourd’hui. Le web agentique n’est pas une fonctionnalité d’un navigateur du futur lointain : c’est un autre type de logiciel, bâti sur d’autres hypothèses, avec un autre protocole à sa base.",
      ifYouThinkTheseConstraints: "Si vous pensez que ces contraintes sont les bonnes, lisez la <a href=\"/uadp\" class=\"@c4\">spécification du protocole UADP</a>, <a href=\"/#download\" class=\"@c7\">téléchargez Astral</a> et construisez par-dessus. Le protocole est ouvert. Le navigateur arrive.",
      perseusoftApril2026: "&mdash; PerseuSoft, avril 2026",
      readyToBrowseDifferently: "Prêt à naviguer autrement ?",
      astralIsWhereTheManifesto: "Astral est l’endroit où le manifeste devient réalité. Parlez à un agent. Connectez des services. Voyez UADP en action.",
      downloadAstral: "Télécharger Astral",
      readTheUadpSpec: "Lire la spécification UADP",
    },
  },
  uadp: {
    faqItems: [
      {
        q: "Qu’est-ce qu’UADP ?",
        a: "UADP (Universal Agentic Data Protocol) est un protocole ouvert qui permet aux services d’exposer leurs données en JSON structuré plutôt qu’en HTML. Les agents IA interrogent directement les endpoints UADP et reçoivent des objets typés sur lesquels ils peuvent raisonner et agir, sans aucune analyse de HTML.",
      },
      {
        q: "Comment fonctionne l’autodécouverte UADP ?",
        a: "Un service publie un manifeste à l’adresse /.well-known/uadp.json qui décrit ses endpoints, les types de schéma pris en charge et les exigences d’authentification. Le client UADP d’Astral récupère ce manifeste au premier contact et le met en cache. L’agent sait alors exactement quelles données le service peut fournir.",
      },
      {
        q: "Que se passe-t-il si un service ne prend pas en charge UADP ?",
        a: "Astral inclut des adaptateurs de scraping : des normaliseurs configurés en YAML qui analysent le HTML d’un service et le font correspondre aux types de schéma UADP adéquats. L’agent reçoit toujours des données structurées, même de services non natifs UADP. Le support natif est toujours préférable ; les adaptateurs sont la solution de repli.",
      },
      {
        q: "N’importe qui peut-il implémenter UADP ?",
        a: "Oui. La spécification du protocole et l’implémentation de référence sont disponibles sur GitHub, à l’adresse github.com/joseespana/uadp-protocol. Tout service peut implémenter des endpoints UADP sans frais de licence.",
      },
      {
        q: "Comment fonctionne l’authentification avec UADP ?",
        a: "UADP utilise des jetons signés par passkey. Quand vous vous authentifiez, votre appareil signe un défi avec une clé privée qui ne quitte jamais le matériel (Secure Enclave, TPM ou StrongBox). Le jeton obtenu est joint aux requêtes UADP. Les services valident le jeton sans jamais voir vos identifiants.",
      },
    ],
    serviceCategories: [
      {
        name: "Réseaux sociaux",
      },
      {
        name: "Finance",
      },
      {
        name: "Commerce",
      },
      {
        name: "Agenda",
      },
      {
        name: "Messagerie",
      },
      {
        name: "Contenu",
      },
      {
        name: "Musique",
      },
      {
        name: "Cartes",
      },
      {
        name: "Restauration",
      },
      {
        name: "E-mail",
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: "UADP — Universal Agentic Data Protocol",
      uadpIsTheOpenProtocol: "UADP est le protocole ouvert qui permet aux agents IA d’accéder aux données d’un service en JSON structuré plutôt qu’en HTML. Découvrez comment fonctionnent l’autodécouverte, les types de schéma et les jetons de passkey.",
      openProtocolAgentReadableWeb: "<span class=\"@c8\"></span> Protocole ouvert &middot; Web lisible par les agents",
      uadp: "UADP",
      universalAgenticDataProtocol: "Universal Agentic Data Protocol",
      aProtocolThatGivesAi: "Un protocole qui donne aux agents IA un accès direct et structuré aux données d’un service : pas de scraping HTML, pas d’automatisation de navigateur, pas de devinettes. Seulement du JSON typé sur lequel les agents peuvent raisonner.",
      viewOnGithub: "Voir sur GitHub",
      whatIsAnAgenticBrowser: "Qu’est-ce qu’un navigateur agentique ? &rarr;",
      theProblemWithHtmlFor: "Le problème du HTML pour les agents",
      everyWebsiteOnTheInternet: "Tous les sites web d’internet ont été conçus pour des yeux humains. Les données qui vous importent vraiment — votre solde, votre boîte de réception, l’état de votre commande — sont enfouies dans des modèles HTML, des composants React et du JavaScript qui ne s’exécute que dans un navigateur. Les agents ne peuvent rien en tirer efficacement.",
      theCurrentStateOfThe: "L’état de l’art actuel, c’est l’automatisation de navigateur : les agents lancent une instance de Chromium, vont à une URL, attendent que JavaScript s’affiche, analysent le DOM et espèrent que la mise en page n’a pas changé depuis la dernière mise à jour de l’adaptateur. C’est lent, c’est fragile et ça échoue en silence.",
      uadpSolvesThisAtThe: "UADP résout cela au niveau du protocole. Au lieu que les agents lisent des pages, les services exposent des données. Au lieu de scraper, les agents interrogent. Au lieu d’une analyse dépendante de la mise en page, les agents reçoivent des objets de schéma typés.",
      uadpIn60Seconds: "UADP en 60 secondes",
      whatTheProtocolDefines: "Ce que définit le protocole",
      autodiscoveryWellKnownUadpJson: "Autodécouverte — <code class=\"@c9\">/.well-known/uadp.json</code>",
      anyServiceThatSupportsUadp: "Tout service compatible UADP publie un manifeste à un emplacement bien connu. Astral le récupère au premier contact. Aucune configuration manuelle n’est requise.",
      schemaRegistry10Categories52: "Registre de schémas — 10 catégories, 52 types",
      everyUadpObjectCarriesGuaranteed: "Tout objet UADP porte des champs de base garantis : <code class=\"@c10\">uadp_type</code>, <code class=\"@c10\">id</code>, <code class=\"@c10\">ts</code>, <code class=\"@c10\">label</code>, <code class=\"@c10\">ext</code>. Les champs propres à chaque service vivent dans les espaces de noms <code class=\"@c10\">ext.*</code>.",
      aiHintsContextForAgents: "ai_hints — du contexte pour les agents, pas pour les utilisateurs",
      uadpManifestsAndResponsesInclude: "Les manifestes et les réponses UADP comportent un champ <code class=\"@c10\">ai_hints</code> : des consignes libres écrites pour l’agent, non affichées à l’utilisateur. Les indices décrivent comment paginer, quelles actions sont courantes, quelles données sont périmées et ce que l’agent doit privilégier.",
      gracefulDegradationScrapingAdapters: "Dégradation élégante — adaptateurs de scraping",
      servicesThatDonTNatively: "Les services qui ne parlent pas UADP nativement sont pris en charge par des adaptateurs de scraping : des normaliseurs configurés en YAML qui extraient les données du HTML et les font correspondre aux types de schéma adéquats. L’agent reçoit toujours un objet UADP typé. Le support natif d’UADP reste préférable ; les adaptateurs sont le pont pratique le temps que l’adoption progresse.",
      whyAgentsNeedAProtocol: "Pourquoi les agents ont besoin d’un protocole",
      theHistoryOfTheWeb: "L’histoire du web est une histoire de protocoles : HTTP pour le transport, HTML pour les documents, CSS pour le style. Chaque protocole a résolu un problème de coordination : il a donné aux éditeurs et aux navigateurs un contrat commun pour que chaque côté puisse évoluer indépendamment.",
      theAgenticWebNeedsThe: "Le web agentique a besoin de la même chose. Sans UADP, chaque équipe d’agents IA construit sa propre couche de scraping pour chaque service, et ces couches cassent à chaque changement de mise en page. Avec UADP, les services exposent une API stable, les agents consomment un schéma typé, et les deux côtés peuvent évoluer indépendamment.",
      thisIsTheSameBet: "C’est le même pari que celui du web en 1994 : standardiser le protocole et laisser l’écosystème se développer par-dessus. UADP est ce pari pour les agents. Explorez la spécification et l’implémentation sur <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Questions fréquentes",
      relatedPages: "Pages associées",
      talkToAnAgentThat: "Parlez à un agent qui parle UADP",
      astralSAgentWorksOn: "L’agent d’Astral travaille sur des données compatibles UADP. Posez-lui toutes vos questions sur vos services connectés.",
      downloadAstral: "Télécharger Astral",
      readTheSpec: "Lire la spécification",
    },
    data: {
      list1: [
        {
          title: "Autodécouverte",
          body: "Un service publie /.well-known/uadp.json. Astral le trouve, analyse le manifeste et sait quelles données sont disponibles, avant même que l’agent demande quoi que ce soit.",
        },
        {
          title: "Schéma typé",
          body: "52 types canoniques répartis en 10 catégories. Chaque uadp:transaction a les mêmes champs garantis. Les agents ne s’adaptent pas à chaque service : ils lisent le schéma.",
        },
        {
          title: "Jetons signés",
          body: "Les requêtes sont signées avec votre passkey. Le service valide la signature. Aucun mot de passe ne transite sur le réseau. Votre clé privée ne quitte jamais votre appareil.",
        },
      ],
      list2: [
        {
          label: "Qu’est-ce qu’un navigateur agentique ?",
        },
        {
          label: "Cas d’usage : e-mail",
        },
        {
          label: "Cas d’usage : banque",
        },
        {
          label: "Cas d’usage : achats",
        },
        {
          label: "Le Manifeste du web agentique",
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: "Page introuvable | Astral",
      thisPageDoesNotExist: "Cette page n’existe pas.",
      nothingHere: "Rien ici.",
      thePageYouAskedFor: "La page demandée n’existe pas, ou elle a été déplacée.",
      backToTheHomePage: "Retour à la page d’accueil",
    },
  },
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Ma banque est-elle prise en charge ?",
          acceptedAnswer: {
            text: "Astral prend en charge toute banque qui expose un manifeste UADP. Pour les banques qui ne gèrent pas encore UADP nativement, Astral utilise des adaptateurs de scraping qui normalisent les données de compte dans le même schéma JSON structuré. Les principales banques de détail des États-Unis, de l’UE et du Royaume-Uni sont couvertes par la bibliothèque d’adaptateurs.",
          },
        },
        {
          name: "Astral conserve-t-il mes identifiants bancaires ?",
          acceptedAnswer: {
            text: "Non. Astral utilise des passkeys WebAuthn par service : vos identifiants bancaires ne sont jamais saisis dans Astral ni stockés sur un serveur. Les jetons d’authentification sont limités à chaque action et expirent après usage. Votre clé privée ne quitte jamais le Secure Enclave ou le TPM de votre appareil.",
          },
        },
        {
          name: "L’agent peut-il déplacer de l’argent sans mon accord ?",
          acceptedAnswer: {
            text: "Jamais. Toute transaction sortante exige votre confirmation explicite par passkey. L’agent propose le virement, vous montre le montant exact, la destination et le motif, et vous approuvez par un geste biométrique ou une clé matérielle. Il n’existe aucun moyen de contourner cette étape.",
          },
        },
        {
          name: "Quelles réglementations s’appliquent à la banque agentique ?",
          acceptedAnswer: {
            text: "Astral fonctionne comme un client de lecture et d’action au-dessus de vos comptes bancaires existants, à la manière des clients Open Banking PSD2 dans l’UE. Astral ne détient pas de fonds, n’émet pas de cartes et ne fournit pas de services financiers. La conformité réglementaire relève de la banque sous-jacente. Astral ajoute par-dessus une couche d’agent respectueuse de la vie privée.",
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: "Banque agentique — Vos finances à une conversation près | Astral",
      seeBalancesMoveMoneyCategorize: "Consultez vos soldes, déplacez de l’argent, classez vos transactions, payez vos factures — le tout avec votre agent Astral. Protégé par passkey. Les clés ne quittent jamais votre appareil. Unifié sur toutes vos banques.",
      useCaseBanking: "<span class=\"@c8\"></span> Cas d’usage &middot; Banque",
      agenticBankingYourFinancesOne2: "Banque agentique &mdash; <span class=\"@c6\"> Vos finances, </span> à une conversation près",
      seeBalancesMoveMoneyCategorize2: "Consultez vos soldes, déplacez de l’argent, classez vos transactions, payez vos factures. Le tout avec votre agent. Protégé par passkey. Les clés ne quittent jamais votre appareil.",
      downloadAstral: "Télécharger Astral",
      whyAstral: "Pourquoi Astral",
      whyBankingNeedsAnAgentic: "Pourquoi la banque a besoin d’une couche agentique",
      theAverageHouseholdHasAccounts: "Un foyer moyen a des comptes dans 3 à 5 établissements financiers : un compte courant dans une banque, une épargne dans une autre, une carte de crédit chez une troisième, un courtier en placements et un organisme de retraite. Connaître votre patrimoine net, c’est ouvrir six applications différentes, vous connecter six fois et faire du calcul mental entre six interfaces.",
      thatSBeforeYouTry: "Et c’est avant même d’essayer d’agir sur quoi que ce soit. Déplacer de l’argent entre comptes implique de manipuler des numéros d’acheminement, des codes de confirmation et des assistants en 3 étapes. Repérer un prélèvement suspect, c’est faire défiler des centaines de transactions dans chaque établissement. Un agent qui parle à toutes vos banques via UADP supprime toute cette friction.",
      whatYourAgentCanDo: "Ce que votre agent peut faire",
      securityModel: "Modèle de sécurité",
      exampleConversations: "Exemples de conversations",
      whatDidISpendOn: "« Combien ai-je dépensé en nourriture ce mois-ci ? »",
      youVeSpent487On: "Vous avez dépensé 487 $ en nourriture depuis le début d’avril : 210 $ au restaurant, 195 $ en supermarché et 82 $ sur des applis de livraison. C’est 18 % de plus que votre moyenne d’avril de 413 $. Voulez-vous le détail par commerçant ?",
      move500ToMySavings: "« Vire 500 $ sur mon compte d’épargne. »",
      transfer500FromChaseChecking: "Virer 500 $ de Chase Checking (...4821) vers Marcus Savings (...7703). Solde de votre compte courant après le virement : 2 143 $. Confirmez avec votre passkey pour continuer.",
      showMeAnythingSuspiciousFrom: "« Montre-moi tout ce qui est suspect la semaine dernière. »",
      t2ItemsFlagged134: "2 éléments signalés : (1) un prélèvement de 34,99 $ de « CLDSTRG-PRO » le 14 avr. ; vous n’avez aucun abonnement correspondant dans vos registres. (2) Un prélèvement en double de 12,00 $ de Spotify le 15 avr. ; vous aviez déjà été facturé le 1er avr. Voulez-vous que je conteste les deux ?",
      frequentlyAskedQuestions: "Questions fréquentes",
      exploreAstral: "Découvrir Astral",
    },
    data: {
      list1: [
        {
          title: "Vue unifiée des soldes",
          body: "Demandez « quel est mon patrimoine net en ce moment ? » et obtenez une seule réponse agrégeant comptes courants, épargne, cartes de crédit et placements.",
        },
        {
          title: "Détection des prélèvements récurrents",
          body: "L’agent repère les abonnements que vous aviez oubliés, les prélèvements en double et les hausses de prix sur les factures récurrentes.",
        },
        {
          title: "Règles d’épargne",
          body: "« Verse automatiquement 10 % de chaque salaire reçu sur l’épargne. » Les règles sont stockées sous forme d’actions UADP — auditables et révocables.",
        },
        {
          title: "Comparaison des taux",
          body: "« Le taux de mon épargne est-il compétitif ? » L’agent relève les taux actuels de plusieurs établissements et vous dit s’il vaut la peine de changer.",
        },
        {
          title: "Paiement de factures sur demande",
          body: "« Paie ma facture d’électricité » — l’agent localise le bon bénéficiaire, propose le montant de la dernière facture et attend votre confirmation par passkey.",
        },
        {
          title: "Une passkey par transaction",
          body: "Chaque paiement sortant exige un geste biométrique ou de clé matérielle explicite. Il est impossible de déplacer de l’argent sans votre approbation active.",
        },
      ],
      list2: [
        {
          title: "Passkey WebAuthn par transaction",
          body: "Chaque action qui déplace de l’argent déclenche une cérémonie WebAuthn. Votre biométrie (Face ID, empreinte) ou votre clé matérielle produit une signature cryptographique qui autorise le montant et le bénéficiaire précis de la transaction.",
        },
        {
          title: "Confirmation cryptographique",
          body: "Les propositions de transaction sont signées par le runtime de l’agent avant l’affichage. Vous approuvez toujours un contenu inviolable : ce que vous voyez est exactement ce qui est exécuté.",
        },
        {
          title: "Jetons limités à chaque action",
          body: "Les jetons d’authentification UADP sont limités à une seule action et expirent immédiatement après usage. Un jeton compromis ne peut pas être rejoué ni servir à autoriser une autre transaction.",
        },
        {
          title: "Aucune phrase secrète dans les prompts",
          body: "Les clés privées vivent exclusivement dans le Secure Enclave, le TPM ou le StrongBox de votre appareil. Elles ne sont jamais extraites, jamais collées dans un chat et jamais transmises sur un réseau.",
        },
      ],
      list3: [
        {
          q: "Ma banque est-elle prise en charge ?",
          a: "Astral prend en charge toute banque qui expose un manifeste UADP. Pour les banques qui ne gèrent pas encore UADP nativement, Astral utilise des adaptateurs de scraping qui normalisent les données de compte dans le même schéma JSON structuré. Les principales banques de détail des États-Unis, de l’UE et du Royaume-Uni sont couvertes par la bibliothèque d’adaptateurs.",
        },
        {
          q: "Astral conserve-t-il mes identifiants bancaires ?",
          a: "Non. Astral utilise des passkeys WebAuthn par service : vos identifiants bancaires ne sont jamais saisis dans Astral ni stockés sur un serveur. Les jetons d’authentification sont limités à chaque action et expirent après usage. Votre clé privée ne quitte jamais le Secure Enclave ou le TPM de votre appareil.",
        },
        {
          q: "L’agent peut-il déplacer de l’argent sans mon accord ?",
          a: "Jamais. Toute transaction sortante exige votre confirmation explicite par passkey. L’agent propose le virement, vous montre le montant exact, la destination et le motif, et vous approuvez par un geste biométrique ou une clé matérielle. Il n’existe aucun moyen de contourner cette étape.",
        },
        {
          q: "Quelles réglementations s’appliquent à la banque agentique ?",
          a: "Astral fonctionne comme un client de lecture et d’action au-dessus de vos comptes bancaires existants, à la manière des clients Open Banking PSD2 dans l’UE. Astral ne détient pas de fonds, n’émet pas de cartes et ne fournit pas de services financiers. La conformité réglementaire relève de la banque sous-jacente. Astral ajoute par-dessus une couche d’agent respectueuse de la vie privée.",
        },
      ],
      list4: [
        {
          label: "Pourquoi Astral",
        },
        {
          label: "Protocole UADP",
        },
        {
          label: "Cas d’usage : e-mail",
        },
        {
          label: "Cas d’usage : achats",
        },
      ],
    },
  },
  useCaseEmail: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Cela fonctionne-t-il avec Gmail ?",
          acceptedAnswer: {
            text: "Oui. Astral se connecte aujourd’hui à Gmail, Outlook et Fastmail. Tout fournisseur qui expose un manifeste UADP est pris en charge nativement. Les fournisseurs sans UADP sont accessibles via les adaptateurs de scraping d’Astral, qui normalisent votre boîte de réception en données structurées sur lesquelles l’agent peut agir.",
          },
        },
        {
          name: "Mes e-mails sont-ils lus par le fournisseur d’IA ?",
          acceptedAnswer: {
            text: "Seul le contenu sur lequel vous posez explicitement une question est envoyé au LLM. Votre clé privée ne quitte jamais votre appareil, et Astral n’envoie jamais l’intégralité de votre boîte de réception à un serveur. Les prompts sont limités au contexte minimal nécessaire pour répondre à votre demande.",
          },
        },
        {
          name: "Peut-il envoyer des e-mails en mon nom ?",
          acceptedAnswer: {
            text: "Oui, avec votre confirmation. L’agent rédige la réponse et vous la montre avant l’envoi. Vous approuvez d’un geste de passkey : aucun e-mail ne quitte votre compte sans une étape de confirmation explicite.",
          },
        },
        {
          name: "Et si un fournisseur ne prend pas en charge UADP ?",
          acceptedAnswer: {
            text: "Astral se rabat sur sa couche d’adaptateurs de scraping. Les définitions d’adaptateurs en YAML normalisent les clients de messagerie basés sur HTML dans le même schéma JSON structuré que celui que l’agent utilise avec les fournisseurs natifs UADP. Du point de vue de l’agent, l’expérience est identique.",
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: "Agent IA pour l’e-mail — Arrêtez de gérer votre boîte de réception | Astral",
      astralSAiAgentReads: "L’agent IA d’Astral lit, trie, rédige et répond à vos e-mails sur Gmail, Outlook et Fastmail — le tout dans une seule conversation. Protégé par passkey. Local d’abord.",
      useCaseEmail: "<span class=\"@c1\"></span> Cas d’usage &middot; E-mail",
      aiAgentForEmailStop2: "Agent IA pour l’e-mail &mdash; <span class=\"@c6\"> Arrêtez de gérer votre boîte de réception, </span> laissez votre agent s’en charger",
      astralSAgentReadsTriages: "L’agent d’Astral lit, trie, rédige et répond à vos e-mails sur Gmail, Outlook et Fastmail &mdash; le tout dans une seule conversation.",
      downloadAstral: "Télécharger Astral",
      whyAstral: "Pourquoi Astral",
      theInboxIsABroken: "La boîte de réception est une interface cassée",
      emailWasDesignedForHumans: "L’e-mail a été conçu pour que des humains trient, lisent et répondent à la main, un message à la fois. Aujourd’hui, un professionnel moyen reçoit plus de 120 e-mails par jour. La boîte de réception est devenue un deuxième métier &mdash; trier, se désabonner, reporter, étiqueter, archiver, recommencer.",
      noAmountOfFiltersOr: "Aucun filtre ni dossier intelligent ne répare une interface fondamentalement manipulée par des humains. Le problème n’est pas le client de messagerie. Le problème, c’est qu’un humain fait un travail qu’un agent bien informé devrait prendre en charge. Astral remplace la boîte de réception par une conversation.",
      whatYourAgentCanDo: "Ce que votre agent peut faire",
      howItWorks: "Comment ça marche",
      exampleConversations: "Exemples de conversations",
      catchMeUpOnWhat: "« Mets-moi à jour sur ce que j’ai manqué pendant mon absence. »",
      youGot47Emails3: "Vous avez reçu 47 e-mails. 3 demandent votre attention : une révision de contrat du service juridique (à rendre vendredi), une question de Marco sur le budget du T3 et un conflit d’agenda signalé par votre assistant. Le reste, ce sont des newsletters, des reçus et des alertes automatiques — voulez-vous que je les archive ?",
      declineThe3pmMeetingWith: "« Décline poliment la réunion de 15 h avec Jensen. »",
      draftReadyHiJensenThanks: "Brouillon prêt : « Bonjour Jensen, merci pour l’invitation — je ne peux pas être disponible jeudi à 15 h. Je me ferai un plaisir de trouver un autre créneau la semaine prochaine si cela vous convient. » Dois-je l’envoyer ?",
      unsubscribeFromAnythingIHaven: "« Désabonne-moi de tout ce que je n’ai pas ouvert depuis 3 mois. »",
      found14SendersMatchingThat: "J’ai trouvé 14 expéditeurs correspondant à ce critère : Morning Brew, le digest ProductHunt, 3 newsletters d’essais SaaS et 9 autres. J’envoie les demandes de désabonnement aux 14. Vous confirmez ?",
      privacyByDesign: "Confidentialité dès la conception",
      keysStayOnYourDevice: "Les clés restent sur votre appareil",
      webauthnPasskeysAreStoredIn: "Les passkeys WebAuthn sont stockées dans le Secure Enclave ou le TPM de votre appareil. Le serveur d’Astral ne détient jamais vos identifiants d’authentification &mdash; pas même temporairement.",
      minimalContextToLlm: "Contexte minimal envoyé au LLM",
      onlyTheEmailContentRequired: "Seul le contenu de l’e-mail nécessaire pour répondre à votre demande précise est envoyé au modèle de langage. Votre boîte de réception complète ne quitte jamais votre appareil en bloc.",
      frequentlyAskedQuestions: "Questions fréquentes",
      exploreAstral: "Découvrir Astral",
    },
    data: {
      list1: [
        {
          title: "Résumé du courrier de la nuit",
          body: "Réveillez-vous avec un résumé en deux phrases : ce qui compte, ce qui peut attendre, ce que vous pouvez ignorer complètement.",
        },
        {
          title: "Réponses rédigées avec votre voix",
          body: "Entraîné sur vos réponses passées, l’agent écrit des messages qui vous ressemblent. Vous relisez, ajustez et confirmez.",
        },
        {
          title: "Seulement ce qui compte",
          body: "Les reçus, les newsletters et les alertes automatiques sont filtrés. Seules les conversations entre humains vous parviennent.",
        },
        {
          title: "Planification à partir des fils",
          body: "« Organise un appel de 30 min avec Sarah » lit le fil, trouve un créneau commun et rédige l’invitation — sans copier-coller.",
        },
        {
          title: "Désabonnement à grande échelle",
          body: "« Retire-moi de tout ce que je n’ai pas ouvert depuis 3 mois » — l’agent identifie, se désabonne et confirme la liste avant d’agir.",
        },
        {
          title: "Suivi des actions à mener",
          body: "Les engagements enfouis dans les fils d’e-mails sont extraits et présentés comme des tâches. Rien ne passe entre les mailles du filet.",
        },
      ],
      list2: [
        {
          title: "Connexion par passkey",
          body: "Votre compte de messagerie est lié par une passkey WebAuthn. Votre clé privée reste sur votre appareil — Astral ne voit jamais votre mot de passe.",
        },
        {
          title: "UADP récupère le courrier structuré",
          body: "Au lieu du HTML, Astral reçoit vos e-mails en JSON typé avec des champs ai_hints — des métadonnées que l’agent utilise pour prioriser et agir.",
        },
        {
          title: "L’agent agit en votre nom",
          body: "Vous donnez une instruction en langage naturel. L’agent planifie les étapes, vous montre ce qu’il va faire et l’exécute avec votre approbation.",
        },
      ],
      list3: [
        {
          q: "Cela fonctionne-t-il avec Gmail ?",
          a: "Oui. Astral se connecte aujourd’hui à Gmail, Outlook et Fastmail. Tout fournisseur qui expose un manifeste UADP est pris en charge nativement. Les fournisseurs sans UADP sont accessibles via les adaptateurs de scraping d’Astral, qui normalisent votre boîte de réception en données structurées sur lesquelles l’agent peut agir.",
        },
        {
          q: "Mes e-mails sont-ils lus par le fournisseur d’IA ?",
          a: "Seul le contenu sur lequel vous posez explicitement une question est envoyé au LLM. Votre clé privée ne quitte jamais votre appareil, et Astral n’envoie jamais l’intégralité de votre boîte de réception à un serveur. Les prompts sont limités au contexte minimal nécessaire pour répondre à votre demande.",
        },
        {
          q: "Peut-il envoyer des e-mails en mon nom ?",
          a: "Oui, avec votre confirmation. L’agent rédige la réponse et vous la montre avant l’envoi. Vous approuvez d’un geste de passkey : aucun e-mail ne quitte votre compte sans une étape de confirmation explicite.",
        },
        {
          q: "Et si un fournisseur ne prend pas en charge UADP ?",
          a: "Astral se rabat sur sa couche d’adaptateurs de scraping. Les définitions d’adaptateurs en YAML normalisent les clients de messagerie basés sur HTML dans le même schéma JSON structuré que celui que l’agent utilise avec les fournisseurs natifs UADP. Du point de vue de l’agent, l’expérience est identique.",
        },
      ],
      list4: [
        {
          label: "Pourquoi Astral",
        },
        {
          label: "Protocole UADP",
        },
        {
          label: "Cas d’usage : banque",
        },
        {
          label: "Cas d’usage : achats",
        },
      ],
    },
  },
  useCaseShopping: {
    faqStructuredData: {
      mainEntity: [
        {
          name: "Quelles boutiques sont prises en charge ?",
          acceptedAnswer: {
            text: "Astral prend en charge tout commerçant qui expose un manifeste UADP. Amazon, eBay et les principales boutiques indépendantes sont couverts aujourd’hui par des adaptateurs UADP. Pour les boutiques sans UADP, les adaptateurs de scraping d’Astral normalisent les fiches produits dans le même JSON structuré que l’agent utilise pour les comparaisons et les actions de panier.",
          },
        },
        {
          name: "L’agent achète-t-il sans demander ?",
          acceptedAnswer: {
            text: "Non. Chaque achat exige votre confirmation explicite par passkey. L’agent propose un panier — en vous montrant exactement ce qu’il va commander, dans quelle boutique et à quel prix — et vous approuvez par un geste biométrique ou une clé matérielle. L’achat automatique n’est pas une fonctionnalité qu’Astral propose.",
          },
        },
        {
          name: "Comment fonctionne le suivi des prix ?",
          acceptedAnswer: {
            text: "Vous donnez à l’agent un produit et un prix cible. Astral interroge régulièrement l’endpoint UADP du produit et vous prévient quand le prix passe sous votre seuil. Vous pouvez choisir d’être simplement notifié, ou de faire proposer un achat automatiquement quand la condition est remplie — votre passkey reste nécessaire pour confirmer.",
          },
        },
        {
          name: "Et les retours ?",
          acceptedAnswer: {
            text: "L’agent peut lancer les démarches de retour via la même interface d’actions UADP que pour les achats. Il retrouve votre commande, vérifie le délai de retour et génère l’étiquette de retour ou lance la demande de remboursement — là encore avec votre confirmation explicite avant d’envoyer quoi que ce soit.",
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: "Agent d’achat IA — Décrivez, votre agent achète | Astral",
      tellYourAstralAgentWhat: "Dites à votre agent Astral ce dont vous avez besoin. Il compare Amazon, eBay et les boutiques indépendantes, suit les prix et demande confirmation avant l’achat. Protégé par passkey. Local d’abord.",
      useCaseShopping: "<span class=\"@c1\"></span> Cas d’usage &middot; Achats",
      aiShoppingAgentDescribeIt2: "Agent d’achat IA &mdash; <span class=\"@c6\"> Décrivez, </span> votre agent achète",
      tellYourAgentWhatYou: "Dites à votre agent ce dont vous avez besoin. Il compare Amazon, eBay et les boutiques indépendantes &mdash; puis demande confirmation avant l’achat.",
      downloadAstral: "Télécharger Astral",
      whyAstral: "Pourquoi Astral",
      theShoppingTabHell: "L’enfer des onglets d’achat",
      buyingSomethingOnlineIsSupposed: "Acheter en ligne est censé être pratique. En réalité, cela revient à ouvrir 12 onglets : Amazon, eBay, trois sites de marques, deux comparateurs de prix, un agrégateur d’avis et un fil Reddit de 2022. Vous recoupez les caractéristiques, vous plissez les yeux devant des notes gonflées par des avis rémunérés, et vous finissez par deviner la meilleure affaire.",
      priceComparisonSitesAreCrawlers: "Les comparateurs de prix sont des robots d’exploration qui vous montrent des données périmées. Les sites d’avis sont truqués. Et après toute cette recherche, il faut encore ajouter au panier à la main, saisir votre adresse et choisir une livraison — dans plusieurs boutiques si vous achetez des articles différents. Un agent qui lit des données produit UADP structurées supprime chacune de ces étapes.",
      whatYourAgentCanDo: "Ce que votre agent peut faire",
      exampleConversations: "Exemples de conversations",
      findMeAUsbC: "« Trouve-moi un hub USB-C à moins de 40 $ qui fonctionne avec Mac. »",
      found3StrongOptionsUnder: "J’ai trouvé 3 bonnes options à moins de 40 $ : Anker 5-in-1 (34 $, 4,6 étoiles, 12 k avis), CalDigit Soho (38 $, 4,8 étoiles, 3 k avis) et un Satechi 6-in-1 (39 $, 4,5 étoiles, 8 k avis). Toutes confirmées compatibles macOS. Voulez-vous la comparaison complète des caractéristiques ?",
      trackTheSonyWh1000xm5: "« Surveille le Sony WH-1000XM5 et achète-le quand il passe sous 250 $. »",
      priceAlertSetCurrentPrice: "Alerte de prix créée. Prix actuel : 279 $ sur Amazon. Je le surveille chaque jour et je vous préviens quand il passe sous 250 $. À ce moment-là, je vous proposerai un achat à confirmer — je n’achèterai pas sans demander avant.",
      reOrderTheCoffeeI: "« Recommande le café que j’ai pris le mois dernier. »",
      foundItIntelligentsiaBlackCat: "Je l’ai trouvé — Intelligentsia Black Cat Espresso, 12 oz, commandé le 19 mars sur Amazon pour 17,95 $. Le prix actuel est de 18,49 $. Je l’ajoute au panier et vous confirmez avec votre passkey ?",
      howPurchasesHappen: "Comment se déroule un achat",
      frequentlyAskedQuestions: "Questions fréquentes",
      exploreAstral: "Découvrir Astral",
    },
    data: {
      list1: [
        {
          title: "Recherche multi-boutiques via UADP",
          body: "Une seule requête se propage simultanément sur Amazon, eBay et tout commerçant compatible UADP. Les résultats reviennent en JSON typé — comparables, triables, filtrables.",
        },
        {
          title: "Suivi des prix de n’importe quel produit",
          body: "Fixez un prix cible. L’agent le surveille régulièrement et vous alerte dès qu’il baisse. Aucune extension de navigateur nécessaire : tout fonctionne nativement dans Astral.",
        },
        {
          title: "Actions de panier groupées",
          body: "Vous achetez dans plusieurs boutiques ? L’agent assemble une vue de panier unifiée, vous laisse tout relire au même endroit et passe chaque commande avec un seul parcours de confirmation.",
        },
        {
          title: "Vérification des avis",
          body: "L’agent recoupe les notes avec des données d’achats vérifiés et des analyses d’avis tierces, et signale les produits dont la qualité d’avis semble manipulée.",
        },
        {
          title: "Confirmation par passkey",
          body: "Chaque achat déclenche une cérémonie WebAuthn. Vous voyez exactement ce que vous achetez, où et à quel prix — et vous approuvez par biométrie ou clé matérielle.",
        },
        {
          title: "Recommander depuis l’historique",
          body: "« Recommande le café que j’ai pris le mois dernier » — l’agent retrouve le produit exact dans votre historique de commandes et propose un rachat au prix actuel.",
        },
      ],
      list2: [
        {
          title: "L’agent propose",
          body: "L’agent cherche, compare et assemble un panier. Il vous présente exactement ce qu’il compte acheter : produit, boutique, prix, livraison.",
        },
        {
          title: "Vous relisez",
          body: "Vous voyez le panier complet avant que quoi que ce soit n’arrive. Modifiez les quantités, changez de boutique ou refusez des articles.",
        },
        {
          title: "La passkey confirme",
          body: "Une cérémonie WebAuthn lie votre biométrie ou votre clé matérielle au contenu exact du panier. La signature ne peut pas être réutilisée pour une autre commande.",
        },
        {
          title: "Commande passée via UADP",
          body: "Astral envoie la commande par l’endpoint d’actions UADP du commerçant. Vous recevez un reçu de confirmation dans la conversation.",
        },
      ],
      list3: [
        {
          q: "Quelles boutiques sont prises en charge ?",
          a: "Astral prend en charge tout commerçant qui expose un manifeste UADP. Amazon, eBay et les principales boutiques indépendantes sont couverts aujourd’hui par des adaptateurs UADP. Pour les boutiques sans UADP, les adaptateurs de scraping d’Astral normalisent les fiches produits dans le même JSON structuré que l’agent utilise pour les comparaisons et les actions de panier.",
        },
        {
          q: "L’agent achète-t-il sans demander ?",
          a: "Non. Chaque achat exige votre confirmation explicite par passkey. L’agent propose un panier — en vous montrant exactement ce qu’il va commander, dans quelle boutique et à quel prix — et vous approuvez par un geste biométrique ou une clé matérielle. L’achat automatique n’est pas une fonctionnalité qu’Astral propose.",
        },
        {
          q: "Comment fonctionne le suivi des prix ?",
          a: "Vous donnez à l’agent un produit et un prix cible. Astral interroge régulièrement l’endpoint UADP du produit et vous prévient quand le prix passe sous votre seuil. Vous pouvez choisir d’être simplement notifié, ou de faire proposer un achat automatiquement quand la condition est remplie — votre passkey reste nécessaire pour confirmer.",
        },
        {
          q: "Et les retours ?",
          a: "L’agent peut lancer les démarches de retour via la même interface d’actions UADP que pour les achats. Il retrouve votre commande, vérifie le délai de retour et génère l’étiquette de retour ou lance la demande de remboursement — là encore avec votre confirmation explicite avant d’envoyer quoi que ce soit.",
        },
      ],
      list4: [
        {
          label: "Pourquoi Astral",
        },
        {
          label: "Protocole UADP",
        },
        {
          label: "Cas d’usage : e-mail",
        },
        {
          label: "Cas d’usage : banque",
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral remplace-t-il Arc ?",
          acceptedAnswer: {
            text: "Astral n’est pas un remplaçant direct d’Arc — c’est l’étape suivante au-delà de la vision d’Arc. Arc a réinventé la façon dont les humains naviguent. Astral supprime entièrement la couche de navigation : un agent IA récupère, filtre et présente vos données via UADP, si bien que vous n’ouvrez même plus d’onglet. Si vous aimiez la philosophie d’Arc, Astral est là où elle mène.",
          },
        },
        {
          name: "Puis-je utiliser Astral à côté d’Arc ?",
          acceptedAnswer: {
            text: "Oui. Astral est une application de bureau native Tauri 2 qui cohabite sans problème avec Arc, Chrome ou n’importe quel autre navigateur. Utilisez Arc pour les pages web interactives et des espaces joliment organisés ; utilisez Astral quand vous voulez que votre agent s’occupe d’une tâche sans que vous ouvriez un navigateur.",
          },
        },
        {
          name: "Astral a-t-il une interface de navigation visuelle comme Arc ?",
          acceptedAnswer: {
            text: "Astral a une interface — un shell conversationnel et des panneaux de données structurées rendus par ComponentConfig — mais il n’affiche pas de pages web arbitraires. L’interface est conçue pour lire les réponses de l’agent et gérer les services, pas pour la navigation traditionnelle par onglets.",
          },
        },
        {
          name: "Que deviennent les Spaces et les Easels d’Arc dans un flux de travail agentique ?",
          acceptedAnswer: {
            text: "Les Spaces d’Arc sont une excellente façon d’organiser les onglets ouverts. Dans Astral, vous organisez des services et des flux de travail d’agents au lieu d’onglets. ComponentConfig permet à votre agent d’agencer panneaux, cartes et flux — le tout piloté par des commandes vocales ou textuelles, enregistré dans votre profil local et synchronisé entre vos appareils.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral contre Arc : l’alternative agentique au navigateur Arc",
      arcReimaginedBrowsingForHumans: "Arc a réinventé la navigation pour les humains. Astral supprime entièrement le navigateur : des agents gèrent vos données via UADP. Découvrez l’alternative agentique à Arc.",
      breadcrumb: "Fil d’Ariane",
      astral: "Astral",
      vsArc: "contre Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparatif &middot; Navigateur agentique contre Arc",
      astralVsArcTheAgentic2: "Astral contre Arc :<br /> <span class=\"@c6\"> l’alternative agentique au navigateur Arc </span>",
      arcIsGenuinelyBeautifulThe: "Arc est vraiment beau. The Browser Company a fixé une nouvelle norme sur ce à quoi un navigateur peut ressembler et ce qu’il peut faire ressentir : Spaces, Easels, Little Arc, barre de commandes. C’est l’UX de navigateur la plus soignée depuis des années, et nous le pensons sincèrement.",
      astralIsTheNextStep: "Astral est l’étape suivante vers laquelle pointe la philosophie d’Arc : et si l’on n’avait plus besoin de naviguer du tout ? Un agent IA accède à vos données en JSON structuré via le <a href=\"/uadp\" class=\"@c3\">protocole ouvert UADP</a>, signe les requêtes avec votre passkey et présente les résultats dans une <a href=\"/agentic-browser\" class=\"@c3\">interface conversationnelle</a> que vous configurez à la voix. Pas d’onglets. Pas d’URL. Pas de navigation.",
      sideBySideAgenticAlternative: "Face à face : l’alternative agentique et le navigateur Arc",
      dimension: "Dimension",
      agentic: "(agentique)",
      arc: "Arc",
      ifYouLovedArcYou: "Si vous aimiez Arc, vous aimerez Astral",
      arcUsersTendToShare: "Les utilisateurs d’Arc partagent souvent une certaine disposition : ils veulent que leur ordinateur travaille intelligemment, pas seulement qu’il affiche des pages. Astral pousse cet instinct jusqu’à sa conclusion logique.",
      frequentlyAskedQuestions: "Questions fréquentes",
      whatIsAnAgenticBrowser: "Qu’est-ce qu’un navigateur agentique ?",
      aboutUadp: "À propos d’UADP",
      astralVsChrome: "Astral contre Chrome",
      astralVsDia: "Astral contre Dia",
      takeTheNextStepBeyond: "Franchissez l’étape suivante au-delà d’Arc",
      downloadAstralAndSeeWhat: "Téléchargez Astral et découvrez ce que donne une navigation pensée pour les agents. Pas d’onglets. Dites simplement à l’agent ce dont vous avez besoin.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          feature: "Philosophie",
          astral: "Pas de navigation — les agents récupèrent, filtrent et présentent les données à votre place",
          arc: "Une belle navigation — onglets, espaces et barre de commandes réinventés",
        },
        {
          feature: "Entrée principale",
          astral: "Commande vocale ou texte adressée à votre agent IA",
          arc: "Navigation pensée pour le clavier, avec une barre de commandes soignée",
        },
        {
          feature: "Onglets",
          astral: "Aucun — les services et les flux d’agents remplacent les onglets",
          arc: "Spaces, onglets épinglés et archivage automatique",
        },
        {
          feature: "Intégration de l’IA",
          astral: "Natif pour les agents — l’IA est le moteur principal, pas une fonction de barre latérale",
          arc: "Fonctions IA d’Arc Max (résumés, réponses aux questions) en complément",
        },
        {
          feature: "Confidentialité",
          astral: "Local d’abord, jetons signés par passkey, zéro mot de passe, les clés ne quittent jamais l’appareil",
          arc: "Synchronisation cloud via les serveurs de The Browser Company",
        },
        {
          feature: "Modèle d’accès aux données",
          astral: "JSON structuré via le protocole ouvert UADP, avec scraping en repli",
          arc: "HTTP / HTML standard affiché avec exécution de JS",
        },
        {
          feature: "Flux entre services",
          astral: "Natifs — l’agent orchestre e-mail, banque et achats en une seule requête",
          arc: "Manuels — l’utilisateur ouvre des onglets sur chaque service",
        },
        {
          feature: "Protocole ouvert",
          astral: "Oui — UADP est une spécification ouverte que chacun peut implémenter",
          arc: "Pas de protocole ouvert ; synchronisation et couche IA propriétaires",
        },
      ],
      list2: [
        {
          title: "Vous détestez gérer des onglets",
          body: "L’archivage automatique d’Arc allait dans le bon sens. Astral supprime entièrement le paradigme des onglets : votre agent vous apporte l’information.",
        },
        {
          title: "Vous voulez que l’IA en fasse plus",
          body: "Arc Max ajoute de l’IA à un navigateur. Astral fait de l’IA le navigateur. La différence n’est pas cosmétique : elle est architecturale.",
        },
        {
          title: "La confidentialité compte pour vous",
          body: "Si la synchronisation cloud d’Arc vous a déjà semblé un compromis, la conception locale d’abord d’Astral et ses passkeys adossées au Secure Enclave vous donneront l’impression de rentrer à la maison.",
        },
      ],
      list3: [
        {
          q: "Astral remplace-t-il Arc ?",
          a: "Astral n’est pas un remplaçant direct d’Arc — c’est l’étape suivante au-delà de la vision d’Arc. Arc a réinventé la façon dont les humains naviguent. Astral supprime entièrement la couche de navigation : un agent IA récupère, filtre et présente vos données via UADP, si bien que vous n’ouvrez même plus d’onglet. Si vous aimiez la philosophie d’Arc, Astral est là où elle mène.",
        },
        {
          q: "Puis-je utiliser Astral à côté d’Arc ?",
          a: "Oui. Astral est une application de bureau native Tauri 2 qui cohabite sans problème avec Arc, Chrome ou n’importe quel autre navigateur. Utilisez Arc pour les pages web interactives et des espaces joliment organisés ; utilisez Astral quand vous voulez que votre agent s’occupe d’une tâche sans que vous ouvriez un navigateur.",
        },
        {
          q: "Astral a-t-il une interface de navigation visuelle comme Arc ?",
          a: "Astral a une interface — un shell conversationnel et des panneaux de données structurées rendus par ComponentConfig — mais il n’affiche pas de pages web arbitraires. L’interface est conçue pour lire les réponses de l’agent et gérer les services, pas pour la navigation traditionnelle par onglets.",
        },
        {
          q: "Que deviennent les Spaces et les Easels d’Arc dans un flux de travail agentique ?",
          a: "Les Spaces d’Arc sont une excellente façon d’organiser les onglets ouverts. Dans Astral, vous organisez des services et des flux de travail d’agents au lieu d’onglets. ComponentConfig permet à votre agent d’agencer panneaux, cartes et flux — le tout piloté par des commandes vocales ou textuelles, enregistré dans votre profil local et synchronisé entre vos appareils.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral remplace-t-il Chrome ?",
          acceptedAnswer: {
            text: "Pas entièrement — pas encore, en tout cas. Chrome excelle pour afficher des pages web quelconques, exécuter des applications web et prendre en charge les sites anciens. Astral remplace Chrome pour les parcours agentiques que vous faites tous les jours : tri des e-mails, consultation bancaire, achats, lecture de flux. Voyez-le comme le Chrome de votre agent IA, qui s’occupe des tâches répétitives sur les données pour que vous passiez moins de temps dans les onglets.",
          },
        },
        {
          name: "Puis-je utiliser Astral et Chrome en même temps ?",
          acceptedAnswer: {
            text: "Absolument. Astral fonctionne comme une application de bureau native (Tauri 2) à côté de n’importe quel navigateur que vous avez déjà. Utilisez Chrome pour les applications web interactives et les sites anciens ; utilisez Astral quand vous voulez demander à un agent IA de consulter votre boîte de réception, de suivre un colis ou de résumer votre relevé bancaire.",
          },
        },
        {
          name: "Astral prend-il en charge les extensions Chrome ?",
          acceptedAnswer: {
            text: "Non — Astral n’affiche pas de pages web, il n’y a donc rien où les extensions puissent s’accrocher. À la place, les capacités s’ajoutent via des adaptateurs de services UADP et des mises en page ComponentConfig. Si vous dépendez d’une extension précise, mieux vaut garder ce cas d’usage dans Chrome pour l’instant.",
          },
        },
        {
          name: "Astral est-il disponible sous Windows, Mac et Linux ?",
          acceptedAnswer: {
            text: "Oui. Astral est construit avec Tauri 2 et cible macOS, Windows et Linux à partir d’une seule base de code. Les applications mobiles (Android et iOS) figurent sur la feuille de route. Les installateurs de bureau sont actuellement en pré-alpha ; inscrivez-vous pour être prévenu de leur sortie.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral contre Chrome : pourquoi un navigateur agentique surclasse un navigateur traditionnel",
      chromeRendersPagesForHumans: "Chrome affiche des pages pour des humains. Astral donne aux agents IA un accès structuré à vos données. Comparez le navigateur agentique à Chrome et voyez quand chacun l’emporte.",
      breadcrumb: "Fil d’Ariane",
      astral: "Astral",
      vsChrome: "contre Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparatif &middot; Navigateur agentique contre Chrome",
      astralVsChromeWhyAn2: "Astral contre Chrome :<br /> <span class=\"@c6\"> pourquoi un navigateur agentique surclasse un navigateur traditionnel </span>",
      chromeIsAMasterpieceOf: "Chrome est un chef-d’œuvre d’ingénierie de moteur de rendu : il transforme du HTML brut en pixels pour des yeux humains. Astral est autre chose : une interface pour des agents IA qui accèdent à vos données en JSON structuré via le <a href=\"/uadp\" class=\"@c3\">protocole ouvert UADP</a>. Pas de rendu. Pas d’onglets. Pas de formulaires. Dites simplement à votre agent ce dont vous avez besoin, et il s’occupe du reste — signé par votre passkey, sans que vos clés privées quittent jamais votre appareil.",
      theAgenticBrowserVsChrome: "Le débat entre le navigateur agentique et Chrome ne porte pas sur celui qui affiche une page web le plus vite. Il porte sur la question de savoir si l’avenir de l’informatique a encore besoin d’un navigateur — ou d’un agent qui sait déjà ce qu’il vous faut.",
      sideBySideAgenticBrowser: "Face à face : navigateur agentique contre Chrome",
      feature: "Fonctionnalité",
      agenticBrowser: "(navigateur agentique)",
      chrome: "Chrome",
      whenChromeStillWins: "Quand Chrome l’emporte encore",
      astralIsComplementaryToChrome: "Astral est complémentaire de Chrome, pas un remplaçant clé en main. Soyons honnêtes sur les limites.",
      whenAstralWins: "Quand Astral l’emporte",
      agenticWorkflowsWhereYouWant: "Les parcours agentiques où vous voulez des résultats, pas une session de navigateur.",
      frequentlyAskedQuestions: "Questions fréquentes",
      whatIsAnAgenticBrowser: "Qu’est-ce qu’un navigateur agentique ?",
      aboutUadp: "À propos d’UADP",
      astralVsArc: "Astral contre Arc",
      astralVsDia: "Astral contre Dia",
      readyToBrowseWithAn: "Prêt à naviguer avec un agent ?",
      downloadAstralTalkToAn: "Téléchargez Astral, parlez à un agent IA et constatez par vous-même la différence entre le navigateur agentique et Chrome.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          feature: "Interface principale",
          astral: "Conversationnelle — vous parlez ou écrivez à votre agent IA",
          chrome: "Visuelle — cliquer, défiler, saisir dans des pages web",
        },
        {
          feature: "Accès aux données",
          astral: "JSON structuré via UADP — aucune analyse de HTML nécessaire",
          chrome: "Affiche du HTML ; aucune couche de données structurées",
        },
        {
          feature: "Modèle de confidentialité",
          astral: "Local d’abord, jetons signés par passkey, les clés ne quittent jamais l’appareil",
          chrome: "Profil synchronisé dans le cloud, cookies, suivi par des tiers",
        },
        {
          feature: "Extensions",
          astral: "Adaptateurs de services UADP (au niveau du protocole)",
          chrome: "Riche écosystème d’extensions (Manifest V3)",
        },
        {
          feature: "Intégration de l’IA",
          astral: "Natif pour les agents — l’IA est le moteur principal",
          chrome: "IA ajoutée après coup (Gemini Nano, facultatif)",
        },
        {
          feature: "Authentification",
          astral: "Passkeys WebAuthn adossées au Secure Enclave / TPM",
          chrome: "Mots de passe + prise en charge facultative des passkeys",
        },
        {
          feature: "Fonctionne avec votre agent",
          astral: "Oui — conçu de bout en bout pour des parcours pilotés par des agents",
          chrome: "Partiellement — les agents peuvent le piloter via CDP, pas nativement",
        },
        {
          feature: "Centralise les services",
          astral: "Oui — e-mail, banque, achats et réseaux sociaux dans une seule interface d’agent",
          chrome: "Non — nécessite des onglets séparés pour chaque service",
        },
      ],
      list2: [
        {
          title: "Pages web quelconques",
          body: "Si un service n’a ni manifeste UADP ni adaptateur de scraping, Chrome l’affiche ; Astral ne le peut pas. Les SPA complexes, les tableaux de bord interactifs et les applications d’intranet anciennes restent dans Chrome.",
        },
        {
          title: "Jeux dans le navigateur et WebGL",
          body: "Astral n’a pas de moteur de rendu. Les jeux, les expériences WebGL et les applications web interactives riches sont résolument le territoire de Chrome.",
        },
        {
          title: "DevTools et développement web",
          body: "Les DevTools de Chrome restent la référence pour déboguer le frontend. Si vous construisez ou inspectez une page web, Chrome est le bon outil.",
        },
      ],
      list3: [
        {
          title: "Tri des e-mails",
          body: "« Résume mes e-mails non lus et signale tout ce qui vient de ma banque. » Une phrase remplace vingt minutes de gestion d’onglets.",
        },
        {
          title: "Banque et finance",
          body: "Consultez vos soldes, repérez les transactions inhabituelles et recevez un récapitulatif hebdomadaire de vos dépenses — sans vous connecter au site d’une banque.",
        },
        {
          title: "Achats et suivi des prix",
          body: "« Trouve la meilleure offre sur des chaussures de course à moins de 120 $. » L’agent cherche, compare et rend compte — vous n’avez qu’à approuver.",
        },
        {
          title: "Tâches planifiées",
          body: "Laissez votre agent prendre des rendez-vous, suivre des livraisons et surveiller des mentions sur les réseaux selon le calendrier que vous définissez — sans surveillance de votre part.",
        },
      ],
      list4: [
        {
          q: "Astral remplace-t-il Chrome ?",
          a: "Pas entièrement — pas encore, en tout cas. Chrome excelle pour afficher des pages web quelconques, exécuter des applications web et prendre en charge les sites anciens. Astral remplace Chrome pour les parcours agentiques que vous faites tous les jours : tri des e-mails, consultation bancaire, achats, lecture de flux. Voyez-le comme l’interface dédiée de votre agent IA, qui s’occupe des tâches répétitives sur les données pour que vous passiez moins de temps dans les onglets.",
        },
        {
          q: "Puis-je utiliser Astral et Chrome en même temps ?",
          a: "Absolument. Astral fonctionne comme une application de bureau native (Tauri 2) à côté de n’importe quel navigateur que vous avez déjà. Utilisez Chrome pour les applications web interactives et les sites anciens ; utilisez Astral quand vous voulez demander à un agent IA de consulter votre boîte de réception, de suivre un colis ou de résumer votre relevé bancaire.",
        },
        {
          q: "Astral prend-il en charge les extensions Chrome ?",
          a: "Non — Astral n’affiche pas de pages web, il n’y a donc rien où les extensions puissent s’accrocher. À la place, les capacités s’ajoutent via des adaptateurs de services UADP et des mises en page ComponentConfig. Si vous dépendez d’une extension précise, mieux vaut garder ce cas d’usage dans Chrome pour l’instant.",
        },
        {
          q: "Astral est-il disponible sous Windows, Mac et Linux ?",
          a: "Oui. Astral est construit avec Tauri 2 et cible macOS, Windows et Linux à partir d’une seule base de code. Les applications mobiles (Android et iOS) figurent sur la feuille de route. Les installateurs de bureau sont actuellement en pré-alpha.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "En quoi Astral diffère-t-il de Dia ?",
          acceptedAnswer: {
            text: "Dia comme Astral placent l’IA au cœur de l’expérience de navigation. La différence clé tient au protocole et à la confidentialité. Astral repose sur UADP — un protocole ouvert de données structurées où votre agent accède aux services via du JSON signé au lieu de scraper du HTML. Vos clés privées ne quittent jamais votre appareil (Secure Enclave / TPM). Dia enveloppe un moteur de navigateur classique d’une couche d’IA, avec une approche propriétaire.",
          },
        },
        {
          name: "Peut-on consulter le code d’Astral ?",
          acceptedAnswer: {
            text: "Non. Astral se télécharge gratuitement, mais son code source n’est pas public. Ce qui est ouvert, c’est le protocole : la spécification UADP est publiée sur GitHub sous licence MIT, si bien que n’importe quel service peut l’implémenter et n’importe quel agent la consommer. Nous croyons que les protocoles ouverts sont essentiels pour un web agentique.",
          },
        },
        {
          name: "Que signifie « local d’abord » pour Astral ?",
          acceptedAnswer: {
            text: "« Local d’abord » signifie que vos clés privées, la configuration de votre agent et le cache de vos données vivent sur votre appareil. Astral utilise des passkeys WebAuthn adossées au Secure Enclave (macOS/iOS), au TPM (Windows) ou au StrongBox (Android). Aucun service cloud ne voit jamais votre clé privée. La synchronisation entre appareils utilise des contenus chiffrés signés par votre passkey.",
          },
        },
        {
          name: "Astral peut-il accéder à des services qui ne prennent pas en charge UADP ?",
          acceptedAnswer: {
            text: "Oui. Astral inclut une couche d’adaptateurs de scraping — des adaptateurs définis en YAML qui normalisent les réponses HTML en types de schéma UADP. Ainsi, même les services sans manifeste UADP sont accessibles via la même interface d’agent structurée. Les services natifs UADP obtiennent simplement des données plus riches et plus fiables.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral contre Dia : une alternative de navigateur agentique à protocole ouvert",
      diaIsTheBrowserCompany: "Dia est le navigateur IA de The Browser Company. Astral est un navigateur agentique à protocole ouvert et local d’abord, bâti sur UADP. Comparez confidentialité, protocole et philosophie.",
      breadcrumb: "Fil d’Ariane",
      astral: "Astral",
      vsDia: "contre Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparatif &middot; Astral contre le navigateur Dia",
      astralVsDiaAnOpen2: "Astral contre Dia :<br /> <span class=\"@c6\"> une alternative de navigateur agentique à protocole ouvert </span>",
      diaIsTheBrowserCompany2: "Dia est la réponse de The Browser Company au moment des navigateurs IA — et elle est intéressante. Reprendre l’héritage d’Arc et superposer une expérience native IA à un moteur de navigateur est une approche raisonnable. Nous respectons l’ambition.",
      astralStartsFromADifferent: "Astral part d’une autre prémisse : un protocole ouvert appelé <a href=\"/uadp\" class=\"@c3\">UADP</a> qui donne aux agents IA un accès structuré à vos données — sans afficher de HTML, sans moteur de navigateur, et sans que vos clés privées ne touchent jamais un serveur. Local d’abord, signé par passkey et conçu pour le <a href=\"/agentic-browser\" class=\"@c3\">web agentique</a>.",
      astralVsDiaOpenProtocol: "Astral contre Dia : le protocole ouvert rencontre le navigateur IA",
      dimension: "Dimension",
      openProtocolLocalFirst: "(protocole ouvert, local d’abord)",
      dia: "Dia",
      whatMakesAstralDifferent: "Ce qui rend Astral différent",
      threeArchitecturalDecisionsSetAstral: "Trois décisions d’architecture distinguent Astral de toute approche de navigateur IA.",
      frequentlyAskedQuestions: "Questions fréquentes",
      whatIsAnAgenticBrowser: "Qu’est-ce qu’un navigateur agentique ?",
      aboutUadp: "À propos d’UADP",
      astralVsChrome: "Astral contre Chrome",
      astralVsArc: "Astral contre Arc",
      tryTheOpenProtocolAgentic: "Essayez l’alternative agentique à protocole ouvert",
      experienceWhatLocalFirstOpen: "Découvrez ce que donne une navigation locale d’abord, à protocole ouvert et native pour les agents. Téléchargement gratuit, aucun compte requis.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          feature: "Modèle",
          astral: "Natif pour les agents — pas de moteur de navigateur ; l’IA est toute l’interface",
          dia: "Navigateur augmenté par l’IA — moteur de navigateur avec une couche d’IA par-dessus",
        },
        {
          feature: "Protocole",
          astral: "UADP ouvert — JSON structuré, autodécouverte via /.well-known/uadp.json",
          dia: "Couche d’IA propriétaire sur du HTTP / HTML standard",
        },
        {
          feature: "Confidentialité / local d’abord",
          astral: "Les clés privées ne quittent jamais l’appareil ; stockage SQLite local ; synchronisation chiffrée",
          dia: "Fonctions d’IA adossées au cloud ; données traitées côté serveur",
        },
        {
          feature: "Authentification par passkey",
          astral: "WebAuthn adossé au Secure Enclave, au TPM ou au StrongBox — zéro mot de passe",
          dia: "Gestion standard des identifiants du navigateur",
        },
        {
          feature: "Repli par scraping",
          astral: "Des adaptateurs YAML normalisent le HTML en schémas UADP pour les services non natifs",
          dia: "Le navigateur affiche le HTML nativement ; pas de couche de normalisation",
        },
        {
          feature: "Interface personnalisable",
          astral: "ComponentConfig — mise en page en JSON sérialisable, modifiable à la voix, synchronisée",
          dia: "Interface de navigateur standard ; barre latérale d’IA",
        },
        {
          feature: "Synchronisation entre appareils",
          astral: "Contenu chiffré signé par passkey ; aucune dépendance à un cloud tiers",
          dia: "Synchronisation cloud via l’infrastructure de The Browser Company",
        },
        {
          feature: "Protocole ouvert",
          astral: "Spécification UADP publiée sur GitHub (MIT) ; l’application Astral se télécharge gratuitement",
          dia: "Produit propriétaire ; aucune spécification de protocole publiée",
        },
      ],
      list2: [
        {
          title: "Protocole UADP ouvert",
          body: "UADP n’est pas un produit — c’est une spécification. Les services publient un manifeste /.well-known/uadp.json, les agents le découvrent automatiquement, et les données reviennent sous forme de types de schéma JSON structurés. Pas d’analyse de HTML, pas de scraping fragile. N’importe quel développeur peut implémenter UADP.",
          link: {
            label: "Lire la spécification",
          },
        },
        {
          title: "Jetons signés par passkey",
          body: "Chaque requête UADP qu’Astral émet est signée par une passkey adossée au matériel sécurisé de votre appareil (Secure Enclave sur Apple Silicon, TPM sous Windows). Le service vérifie la signature sans jamais voir votre clé privée. Zéro mot de passe. Zéro vecteur d’hameçonnage.",
        },
        {
          title: "Interface pilotée par ComponentConfig",
          body: "Votre interface est du JSON sérialisable — pas des mises en page figées. Dites à votre agent « affiche ma messagerie en mode compact à gauche et les cartes bancaires à droite » et ComponentConfig se met à jour instantanément. Elle est conservée dans votre profil local et synchronisée entre vos appareils via un contenu chiffré.",
        },
      ],
      list3: [
        {
          q: "En quoi Astral diffère-t-il de Dia ?",
          a: "Dia comme Astral placent l’IA au cœur de l’expérience de navigation. La différence clé tient au protocole et à la confidentialité. Astral repose sur UADP — un protocole ouvert de données structurées où votre agent accède aux services via du JSON signé au lieu de scraper du HTML. Vos clés privées ne quittent jamais votre appareil (Secure Enclave / TPM). Dia enveloppe un moteur de navigateur classique d’une couche d’IA, avec une approche propriétaire.",
        },
        {
          q: "Peut-on consulter le code d’Astral ?",
          a: "Non. Astral se télécharge gratuitement, mais son code source n’est pas public. Ce qui est ouvert, c’est le protocole : la spécification UADP est publiée sur GitHub sous licence MIT, si bien que n’importe quel service peut l’implémenter et n’importe quel agent la consommer. Nous croyons que les protocoles ouverts sont essentiels pour un web agentique.",
        },
        {
          q: "Que signifie « local d’abord » pour Astral ?",
          a: "« Local d’abord » signifie que vos clés privées, la configuration de votre agent et le cache de vos données vivent sur votre appareil. Astral utilise des passkeys WebAuthn adossées au Secure Enclave (macOS/iOS), au TPM (Windows) ou au StrongBox (Android). Aucun service cloud ne voit jamais votre clé privée. La synchronisation entre appareils utilise des contenus chiffrés signés par votre passkey.",
        },
        {
          q: "Astral peut-il accéder à des services qui ne prennent pas en charge UADP ?",
          a: "Oui. Astral inclut une couche d’adaptateurs de scraping — des adaptateurs définis en YAML qui normalisent les réponses HTML en types de schéma UADP. Ainsi, même les services sans manifeste UADP sont accessibles via la même interface d’agent structurée. Les services natifs UADP obtiennent simplement des données plus riches et plus fiables.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: "Votre agent, vos onglets",
        body: "Connectez Claude Code, Cursor, VS Code ou n’importe quel client MCP en un clic. Les agents lisent des instantanés compacts de la page, puis cliquent, saisissent et naviguent dans les vrais onglets que vous voyez, comme une saisie native de confiance.",
      },
      {
        title: "Exécutions de test avec preuves",
        body: "astral.test, step et expect produisent un rapport par étape : captures d’écran avec le clic dessiné dessus, preuves réseau et console, performances de la page et vidéo facultative de l’exécution.",
      },
      {
        title: "Tests enregistrés et reproductibles",
        body: "Les tests vivent dans .astral/tests de votre dépôt, liés au ticket qu’ils vérifient. L’agent en ouvre un dans Astral ; vous appuyez sur ▶ Play et vous le regardez au ralenti, en pause ou pas à pas.",
      },
      {
        title: "Les identifiants restent dans le trousseau",
        body: "Les scripts désignent un identifiant par son nom. Astral saisit lui-même le secret, uniquement sur les origines du projet, et le masque dans chaque résultat, rapport et journal. L’agent ne le voit jamais.",
      },
      {
        title: "DevTools partagés avec votre agent",
        body: "Réseau, console, une Error Inbox qui regroupe les échecs et les relie au clic qui les a causés, et performances de la page avec les web vitals. Tout persiste d’un rechargement à l’autre, et les agents lisent les mêmes données.",
      },
      {
        title: "Vous gardez le contrôle",
        body: "Choisissez quels panneaux un agent peut voir, activez et désactivez des groupes d’outils, et suivez chaque appel dans un flux d’activité en direct et un journal d’audit.",
      },
    ],
    t: {
      mcpServerMacosAndLinux: "Serveur MCP · macOS et Linux",
      builtForAgenticDevelopment: "Conçu pour le développement agentique",
      astralIsAnMcpServer: "Astral est un serveur MCP pour tester les pages que vous créez. Votre agent de code pilote l’onglet qui se trouve devant vous, et vous voyez exactement ce qu’il fait.",
      connectInOneLine: "Connectez-vous en une ligne",
      turnOnDeveloperModeThen: "Activez le mode développeur, puis utilisez la configuration en un clic dans Réglages &rarr; Développeur, ou collez dans votre terminal la commande qu’il affiche.",
      terminal: "Terminal",
      commandThatAddsAstralAs: "Commande qui ajoute Astral comme serveur MCP à Claude Code sous macOS",
      thePathIsWhereMacos: "Le chemin est celui où macOS installe Astral ; les Réglages affichent la commande exacte pour votre installation. Le mode développeur est vérifié sur macOS et Linux, et implémenté mais pas encore vérifié sur Windows. Cursor, VS Code, Claude Desktop et Windsurf bénéficient de la même configuration en un clic.",
      aTestYourAgentCan: "Un test que votre agent peut écrire — et que vous pouvez rejouer",
      checkoutAstralJs: "checkout.astral.js",
      credentialShopDemoIsA: "<code class=\"@c11\">credential: 'shop.demo'</code> est un nom issu de <code class=\"@c11\">.astral/config.json</code> ; le mot de passe lui-même vient du trousseau du système et s’affiche sous la forme ••••••.",
    },
  },
  bookmarks: {
    points: [
      "☆ dans la barre d’adresse, ou ⌘D / Ctrl+D, enregistre la page ; ★ permet de la renommer ou de la déplacer dans un dossier.",
      "Une section Favoris dans la barre latérale de l’espace de travail, avec des dossiers et une recherche qui ignore la casse et les accents.",
      "Les imports conservent l’arborescence des dossiers, ignorent ce que vous avez déjà et n’écrivent jamais dans les fichiers de l’autre navigateur.",
      "Exportez tout sous forme de fichier HTML de favoris standard quand vous voulez.",
    ],
    t: {
      localNoAccount: "Local · sans compte",
      bookmarksThatStayOnYour: "Des favoris qui restent sur votre appareil",
      bringYourBookmarksWithYou: "Emportez vos favoris en un clic. Ils sont stockés dans une base de données locale sur votre machine : pas de compte, pas de serveur, rien ne quitte l’appareil.",
      importFrom: "Importer depuis",
      completeOnMacosWhereSome: "Complet sur macOS, où les données de certains navigateurs nécessitent l’accès complet au disque (ou un export HTML) ; au mieux sous Windows et Linux.",
      htmlFile: "Fichier HTML",
    },
  },
  chatBrowse: {
    points: [
      "Activez Naviguer dans la zone de saisie du chat et le chat peut ouvrir, lire et cliquer dans un onglet.",
      "Chaque étape s’affiche en direct dans la conversation, et Arrêter est toujours à un clic.",
      "Il demande avant d’envoyer, de payer ou de supprimer quoi que ce soit. Les mots de passe enregistrés n’atteignent jamais le modèle.",
      "Fonctionne avec votre propre clé de modèle : le contenu de la page ne va qu’au fournisseur que vous choisissez.",
    ],
    t: {
      previewBringYourOwnKey: "Aperçu · apportez votre propre clé",
      aChatThatCanUse: "Un chat qui sait utiliser le navigateur",
      noCodingAgentNeededAsk: "Pas besoin d’agent de code. Demandez au chat d’Astral de chercher quelque chose ou d’essayer un parcours sur un site, et il travaille dans un vrai onglet pendant que vous regardez.",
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
        title: "Mesuré là où la page ne peut pas y toucher",
        body: "Le collecteur s’exécute dans un monde isolé : la page ne peut ni le voir ni le falsifier. Phases de chargement, FCP, LCP et son élément, INP, et ressources par type et par poids, pour chaque document qu’un onglet affiche.",
      },
      {
        title: "Des lacunes honnêtes",
        body: "Ce que le moteur ne peut pas mesurer affiche non disponible, et ce qui ne s’est pas encore produit affiche en attente. Jamais un 0.",
      },
      {
        title: "Est-ce devenu plus lent ?",
        body: "Les derniers chargements de chaque page sont conservés tant qu’Astral est ouvert, chaque métrique étant comparée à leur médiane : mieux, pareil ou pire.",
      },
      {
        title: "Les mêmes chiffres pour l’agent et le rapport",
        body: "Les agents appellent page_performance ; les rapports de test incluent un tableau de performances pour chaque navigation de l’exécution.",
      },
      {
        title: "L’agent peut vous le montrer",
        body: "Avec devtools_show, un agent ouvre le panneau DevTools sur Problèmes, Réseau, Console ou Performances, ou sur les temps d’une requête, tout en expliquant ce qu’il a trouvé.",
      },
    ],
    t: {
      devtoolsPerformance: "DevTools · performances",
      webVitalsYouAndYour: "Des Web Vitals que vous et votre agent lisez tous les deux",
      thePerformanceTabOfThe: "L’onglet Performances du panneau DevTools note chaque chargement en vert, orange ou rouge, explique en une phrase la partie lente et trace la chronologie du chargement.",
      ratingThresholdsForEachMetric: "Seuils de notation de chaque métrique",
      metric: "Métrique",
      good: "Bon",
      poor: "Mauvais",
      theWebVitalsThresholdsOn: "Les seuils des web-vitals. Sur macOS et Linux, les moteurs WebKit ne rapportent ni le CLS, ni les tâches longues, ni la mémoire JavaScript : ces valeurs affichent donc « non disponible ».",
    },
  },
  docsSection: {
    topics: [
      {
        title: "Premiers pas",
        text: "Installez Astral, activez le mode développeur et faites votre premier appel depuis un agent.",
      },
      {
        title: "Connecter votre agent",
        text: "Une commande pour Claude Code, Codex, VS Code, Cursor, Windsurf et d’autres, ou une configuration manuelle.",
      },
      {
        title: "Référence des outils",
        text: "Chaque outil MCP, par groupe de permissions, avec le type de chaque paramètre. Généré à partir du serveur lui-même.",
      },
      {
        title: "Tests enregistrés",
        text: "Conservez un parcours testé dans votre dépôt, avec les environnements et les identifiants dans le trousseau du système.",
      },
      {
        title: "Exécuter en CI",
        text: "Rejouez les tests enregistrés avec astral-test, avec codes de sortie et sorties JUnit et NDJSON.",
      },
    ],
    t: {
      documentation: "Documentation",
      docs: "Docs",
      fromTheFirstInstallTo: "De la première installation à un test qui tourne en CI : comment connecter votre agent, ce qu’il peut appeler et comment conserver ce qu’il teste.",
      readTheDocs: "Lire la documentation",
      alsoIn: "Aussi en",
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: "<span class=\"@c12\"></span> Pré-alpha · v0.2",
      downloadAstral: "Télécharger Astral",
      nativeDesktopBuildsForMacos: "Versions de bureau natives pour macOS, Windows et Linux. Téléchargement gratuit, exécution en local — vos identifiants restent dans le trousseau de votre système.",
      astralDesktop: "Astral pour ordinateur",
      unsignedBuildInstallAtYour: "Version non signée · à installer sous votre propre responsabilité",
      astralIsInPreAlpha: "Astral est en pré-alpha et est distribué <strong class=\"@c13\">sans certificats de signature de code</strong> d’Apple ou de Microsoft. Gatekeeper sur macOS et SmartScreen sur Windows <strong class=\"@c13\">vous avertiront</strong> quand vous essaierez d’ouvrir l’installateur. En le téléchargeant, vous acceptez d’installer un logiciel qui n’a pas été notarisé par l’éditeur d’un système d’exploitation. Nous mettrons en place la signature quand le projet sortira de la pré-alpha.",
      howToBypassTheOs: "Comment contourner l’avertissement du système",
      macos: "macOS",
      macosAttachesAComApple: "macOS associe un indicateur <code class=\"@c14\">com.apple.quarantine</code> à chaque fichier téléchargé par votre navigateur. Gatekeeper bloque l’application tant que l’indicateur n’est pas retiré — même si vous avez autorisé les apps de n’importe quelle origine dans Réglages Système.",
      ifYouAlreadyMovedAstral: "<strong class=\"@c13\">Si vous avez déjà déplacé Astral dans Applications</strong> et qu’il refuse de s’ouvrir (« endommagé » / « ne peut pas être vérifié »), exécutez :",
      thenDoubleClickAstralAlternative: "Puis double-cliquez sur Astral. Autre option : nettoyez le <code class=\"@c14\">.dmg</code> <em>avant</em> de le monter :",
      windows: "Windows",
      whenSmartscreenSaysWindowsProtected: "Quand SmartScreen affiche <em>« Windows a protégé votre ordinateur »</em>, cliquez sur <strong class=\"@c13\">Informations complémentaires</strong> → <strong class=\"@c13\">Exécuter quand même</strong>.",
      linux: "Linux",
      makeTheAppimageExecutableAnd: "Rendez l’AppImage exécutable et lancez-la :",
      orInstallTheDebOn: "Ou installez le <code class=\"@c14\">.deb</code> sur Debian/Ubuntu :",
      developerToolsAvailability: "Outils pour développeurs et disponibilité",
      developerTools: "Outils pour développeurs",
      theCiRunnerIsPublished: "Le runner de CI est publié. Le pont MCP n’a pas de téléchargement propre : il est livré dans chaque installateur de bureau. L’extension d’éditeur et le plugin Claude Code ne sont pas encore publiés et sont listés pour que vous sachiez ce qui arrive ; aucun lien ci-dessous n’est mort.",
      onceItIsPublished: "Une fois publié",
      opensInANewTab: "(s’ouvre dans un nouvel onglet)",
      comingSoon: "Bientôt disponible",
    },
  },
  editorIntegrations: {
    setupFacts: [
      "Fusionne dans le fichier existant et conserve tous les autres serveurs et clés",
      "Sauvegarde le fichier avant de le modifier ; l’exécuter deux fois ne change rien",
      "N’écrit que le chemin du binaire : aucun jeton, aucun secret",
      "--dry-run affiche le diff, --instructions ajoute la section d’Astral à AGENTS.md",
    ],
    extensionPoints: [
      "Tests enregistrés et collections dans le Test Explorer, exécutés via astral-test",
      "Les échecs s’affichent sur la ligne de l’étape qui a échoué, avec l’attendu et l’obtenu sous forme de diff",
      "▶ Run et ▶ Open in Astral au-dessus de chaque fichier de test",
      "N’envoie jamais un test qui n’est pas readOnly vers un environnement protégé",
    ],
    t: {
      mcpExtensionsPlugins: "MCP · extensions · plugins",
      worksWithYourEditorAnd: "Fonctionne avec votre éditeur et votre agent",
      oneCommandRegistersAstralS: "Une seule commande enregistre le serveur MCP d’Astral auprès du client que vous utilisez déjà, et votre agent reçoit un court guide pour tester avec lui.",
      astralMcpSetupClientX: "astral-mcp setup --client &lt;x&gt;",
      astralMcpSetupListShows: "<code class=\"@c11\">astral-mcp setup --list</code> affiche tous les clients et indique s’ils sont installés ; <code class=\"@c11\">--client all-detected</code> les configure tous.",
      vsCodeExtension: "Extension VS Code",
      comingSoon: "Bientôt disponible",
      visualStudioMarketplaceAndOpen: "Visual Studio Marketplace et Open VSX : Cursor, Windsurf, Antigravity, VSCodium",
      inVsCode1101: "Dans VS Code 1.101 et versions ultérieures, elle enregistre aussi le serveur MCP d’Astral pour vous.",
      claudeCodePlugin: "Plugin Claude Code",
      theAstralTestingSkill: "La skill astral-testing",
      whenToReachForAstral: "Quand recourir à Astral, comment enregistrer, exécuter et lire des tests, et les règles sur les identifiants : ne jamais demander ni afficher un secret.",
      notPublishedYetOnceIt: "Pas encore publié. Une fois qu’il le sera, deux commandes l’installent :",
      thePluginBringsTheSkill: "Le plugin apporte la skill ; <code class=\"@c11\">astral-mcp setup --client claude-code</code> connecte le serveur.",
      anyAgentThatReadsAgents: "Tout agent qui lit AGENTS.md",
      codexCursorAntigravityGeminiMd: "Codex, Cursor, Antigravity · GEMINI.md pour Gemini CLI",
      instructionsAddsTheSameGuide: "<code class=\"@c13\">--instructions</code> ajoute le même guide, en plus court, entre les marqueurs <code class=\"@c13\">astral:begin</code> et <code class=\"@c13\">astral:end</code>. Le relancer remplace le bloc au lieu de le dupliquer.",
      jetbrainsPluginComing: "JetBrains <span class=\"@c15\">plugin bientôt disponible</span>",
      todayClientJetbrainsPrintGives: "Aujourd’hui : <code class=\"@c11\">--client jetbrains --print</code> vous donne le JSON pour les réglages MCP d’AI Assistant.",
    },
  },
  footer: {
    t: {
      astral: "Astral",
      astral2: "ASTRAL",
      theAgenticBrowserForThe: "Le navigateur agentique de l’ère agentique.",
      by: "par",
      perseusoftPerseusoftTech: "PerseuSoft — perseusoft.tech",
      visitPerseusoftTech: "Visiter perseusoft.tech",
      perseusoft: "PerseuSoft",
      product: "Produit",
      forDevelopers: "Pour les développeurs",
      docs: "Docs",
      savedTests: "Tests enregistrés",
      runInCi: "Exécuter en CI",
      editorsAndAgents: "Éditeurs et agents",
      plugins: "Plugins",
      features: "Fonctionnalités",
      downloads: "Téléchargements",
      whyAstral: "Pourquoi Astral",
      protocol: "Protocole",
      uadp: "UADP",
      githubRepo: "Dépôt GitHub",
      manifesto: "Manifeste",
      compare: "Comparer",
      vsChrome: "contre Chrome",
      vsArc: "contre Arc",
      vsDia: "contre Dia",
      useCases: "Cas d’usage",
      email: "E-mail",
      banking: "Banque",
      shopping: "Achats",
      perseusoftAllRightsReserved: "PerseuSoft. Tous droits réservés.",
      builtWithTauriSolidJs: "Construit avec Tauri · Solid.js · UADP",
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: "ASTRAL / LE NAVIGATEUR AGENTIQUE",
      yourAgentYourBrowserThe: "Votre agent.<br />Votre navigateur.<br /><span>Les mêmes onglets.</span>",
      buildDebugAndTestAlongside: "Construisez, déboguez et testez aux côtés de votre agent IA. Connectez vos outils de code à Astral, suivez chaque action et gardez les tests qui valent la peine d’être rejoués.",
      downloadAstral: "Télécharger Astral <span aria-hidden=\"true\">↓</span>",
      seeHowItWorks: "Voir comment ça marche <span aria-hidden=\"true\">↗</span>",
      freePreAlphaMacosWindows: "Gratuit · Pré-alpha · macOS, Windows et Linux<br />Les outils pour développeurs sont vérifiés sur macOS et Linux ; Windows n’est pas encore vérifié.",
      illustrativeWorkflowAnAgentChecks: "Parcours illustratif : un agent vérifie une page de paiement locale et enregistre un test réutilisable",
      astral: "Astral",
      sharedWorkspace: "Espace de travail partagé",
      localhost3000Checkout: "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      yourLocalApp: "VOTRE APPLICATION LOCALE",
      almostYours: "Presque à vous.",
      a: "A",
      studioEssentials: "Studio essentials",
      sampleCheckout: "Paiement d’exemple",
      subtotal: "Sous-total",
      shipping: "Livraison",
      free: "Gratuite",
      placeOrder: "Passer la commande <span aria-hidden=\"true\">↗</span>",
      agentChecksThisStep: "↖ L’agent vérifie cette étape",
      agentActivity: "ACTIVITÉ DE L’AGENT",
      checkTheCheckoutFlowAnd: "« Vérifie le parcours de paiement et enregistre un test. »",
      openYourLocalApp: "Ouvrir votre application locale",
      inspectTheCheckout: "Inspecter le paiement",
      verifyTheConfirmation: "Vérifier la confirmation",
      reusableTest: "✓ Test réutilisable",
      checkoutTestTs: "checkout.test.ts",
      youSeeThePageYour: "<span class=\"@c16\" aria-hidden=\"true\"></span> Vous voyez la page. Votre agent voit le contexte.<span>Parcours illustratif</span>",
      mcpClientCompatibility: "Compatibilité avec les clients MCP",
      bringYourCodingAgent: "APPORTEZ VOTRE AGENT DE CODE",
      claudeCode: "Claude Code",
      cursor: "Cursor",
      vsCode: "VS Code",
      anyMcpClient: "N’importe quel client MCP",
      connectionDetails: "Détails de connexion ↗",
    },
  },
  howDifferent: {
    others: [
      {
        name: "Playwright MCP",
        body: "Une façon éprouvée de laisser un agent piloter Chromium, Firefox ou WebKit via Playwright. Il peut enregistrer des traces et des vidéos et générer du code Playwright, et Playwright passe à l’échelle pour de grandes suites en parallèle.",
      },
      {
        name: "Une extension de navigateur",
        body: "Place un agent dans le navigateur que vous utilisez déjà, avec votre profil de tous les jours et les sites où vous êtes connecté. Rien de nouveau à installer à part l’extension.",
      },
    ],
    adds: [
      {
        title: "Rapports avec preuves",
        body: "Le rapport de chaque exécution contient une capture d’écran par étape avec le clic marqué, ainsi que les requêtes, les erreurs de console et les performances de cette étape.",
      },
      {
        title: "Rejeu sans jetons",
        body: "Les tests enregistrés se rejouent à partir du script de votre dépôt, avec ▶ Play dans l’application ou astral-test en CI. Aucun appel au modèle à chaque exécution.",
      },
      {
        title: "Environnements protégés",
        body: "La production peut être marquée comme protégée ; seuls les tests enregistrés en readOnly peuvent alors y être exécutés.",
      },
      {
        title: "Les mêmes DevTools",
        body: "Sur les onglets que vous lui laissez atteindre, l’agent lit les mêmes données de réseau, de console, d’Error Inbox et de performances que celles que vous voyez dans le panneau DevTools.",
      },
      {
        title: "Identifiants du trousseau",
        body: "Les tests nomment un identifiant ; Astral le saisit sur les origines du projet. L’agent ne reçoit jamais le secret.",
      },
    ],
    t: {
      howIsAstralDifferentFrom: "En quoi Astral diffère-t-il de Playwright MCP ou d’une extension de navigateur ?",
      bothAreGoodToolsAnd: "Ce sont deux bons outils, et vous pouvez les utiliser avec Astral. Voici autour de quoi chacun est construit.",
      whatAstralAdds: "Ce qu’apporte Astral",
    },
  },
  navigation: {
    t: {
      mainNavigation: "Navigation principale",
      astral: "ASTRAL",
      developers: "Développeurs",
      features: "Fonctionnalités",
      whyAstral: "Pourquoi Astral",
      uadp: "UADP",
      docs: "Docs",
      downloads: "Téléchargements",
      openMenu: "Ouvrir le menu",
      closeMenu: "Fermer le menu",
      language: "Langue",
      theme: "Thème",
      themeSystem: "Système",
      themeLight: "Clair",
      themeDark: "Sombre",
    },
  },
  plugins: {
    types: [
      {
        name: "musique",
      },
      {
        name: "vidéo",
      },
      {
        name: "tâches",
      },
      {
        name: "notes",
      },
      {
        name: "messagerie",
      },
      {
        name: "générique",
      },
    ],
    facts: [
      {
        title: "Choisissez un type, obtenez l’interface",
        body: "Un plugin déclare ce qu’il est. Un lecteur de musique obtient une pastille de lecture en cours et un panneau de lecteur avec sa file d’attente et sa bibliothèque ; les autres types fonctionnent dès aujourd’hui via des panneaux d’actions génériques.",
      },
      {
        title: "Pilotez-le sans changer d’application",
        body: "Lecture, pause, saut ou choix dans la file d’attente depuis Astral pendant que le son continue dans votre application. Chaque plugin ne reçoit que les périmètres que vous avez approuvés lors de l’appairage.",
      },
      {
        title: "Appairé, local, à périmètre limité",
        body: "Les plugins ne parlent à Astral que sur 127.0.0.1. Vous appairez chaque application avec un code à 6 chiffres, son jeton vit dans le trousseau du système et chaque action est consignée dans un journal d’audit.",
      },
      {
        title: "Aucun SDK à installer",
        body: "Le contrat repose sur HTTP, JSON et les événements envoyés par le serveur. Le guide du SDK de plugins le détaille, avec un plugin factice et une suite de conformité pour tester.",
      },
    ],
    t: {
      yourLocalAppsInsideAstral: "Vos applications locales, dans Astral",
      pluginsLetTheAppsAlready: "Les plugins permettent aux applications déjà lancées sur votre ordinateur — un lecteur de musique, une liste de tâches, vos notes — d’apparaître dans Astral tant qu’elles sont ouvertes.",
      pluginTypes: "Types de plugin",
    },
  },
  productOverview: {
    benefits: [
      {
        title: "Voyez ce que voit votre agent.",
        body: "Travaillez dans de vrais onglets de navigateur. Inspectez la même page, les mêmes requêtes et les mêmes erreurs de console pendant que votre agent travaille.",
        label: "Découvrir le parcours développeur",
      },
      {
        title: "Gardez le test. Pas seulement le chat.",
        body: "Enregistrez des tests reproductibles dans votre dépôt, avec captures d’écran et rapports par étape. Rejouez-les sans appel au modèle à chaque exécution.",
        label: "Découvrir les tests enregistrés",
      },
      {
        title: "Gardez vos identifiants dans le trousseau.",
        body: "Les tests désignent un identifiant par son nom. Astral le saisit sur les origines du projet sans transmettre le secret à votre agent.",
        label: "Voir ce qui rend Astral différent",
      },
    ],
    t: {
      lessHandoffMoreBuilding: "MOINS DE PASSATION. PLUS DE CRÉATION.",
      fromItShouldWorkTo: "De « ça devrait marcher »<br />à voir que ça marche.",
      aBrowserBuiltForThe: "Un navigateur conçu pour la boucle entre vous, votre application et votre agent de code.",
    },
  },
  provenTests: {
    points: [
      {
        title: "Un rapport, pas une affirmation",
        body: "Chaque exécution écrit report.html et report.json : une capture d’écran par étape avec le clic dessiné dessus, les requêtes réseau, les erreurs de console et les groupes de l’Error Inbox de cette étape, les performances par navigation et une vidéo facultative.",
      },
      {
        title: "▶ Play rejoue sans jetons",
        body: "Un test enregistré est un script dans .astral/tests, versionné avec votre dépôt et lié à son ticket. ▶ Play, test_run et le runner de CI exécutent ce script, pas le modèle : un rejeu ne consomme aucun jeton et exécute les mêmes étapes à chaque fois.",
      },
      {
        title: "Collections et environnements",
        body: "Regroupez les tests en collections ordonnées et exécutez-les sur local, staging ou prod depuis .astral/config.json. Les collections s’exécutent dans l’ordre, dans un onglet visible, et écrivent un rapport de synthèse avec un lien vers chaque test.",
      },
      {
        title: "La production reste protégée",
        body: "Marquez un environnement comme protégé et seuls les tests enregistrés en readOnly pourront y être exécutés. Les agents reçoivent un refus clair, les collections ignorent le reste en indiquant le motif, et l’application demande avant d’y exécuter quoi que ce soit.",
      },
      {
        title: "L’historique en un coup d’œil",
        body: "Chaque rejeu s’ajoute à un historique local des exécutions, conservé sur cette machine et jamais dans le dépôt. Le panneau Tests affiche les dernières exécutions par environnement sous forme de points verts et rouges ; les agents lisent le même historique avec test_history.",
      },
      {
        title: "Regardez, ou laissez l’agent appuyer sur Play",
        body: "Par défaut, l’agent ouvre le test en pause et vous appuyez sur ▶ Play : ralenti, pause, pas à pas. Pour les démos, il peut lancer Play lui-même et ouvrir les DevTools sur la vue qu’il veut vous montrer. L’exécution porte le nom de l’agent et vous gardez Pause, Step et Stop.",
      },
    ],
    t: {
      savedTestsMacosAndLinux: "Tests enregistrés · macOS et Linux",
      testsYourAgentsCanProve: "Des tests que vos agents peuvent prouver",
      whenAnAgentSaysA: "Quand un agent dit qu’un parcours fonctionne, il vous remet l’exécution : ce qu’il a fait à chaque étape, ce que la page a répondu et un test que vous pouvez rejouer vous-même.",
      oneFileDescribesWhereTests: "Un fichier décrit où les tests peuvent s’exécuter",
      environmentsCollectionsAndCredentialsLive: "Les environnements, les collections et les identifiants vivent dans <code class=\"@c14\">.astral/config.json</code>. Un secret n’y est jamais écrit : c’est une référence au trousseau du système, à une variable <code class=\"@c13\">ASTRAL_TEST_*</code> ou à un fichier local ignoré par git, et Astral refuse un mot de passe en clair.",
      astralConfigJson: ".astral/config.json",
      exampleProjectConfigurationWithA: "Exemple de configuration de projet avec un environnement prod protégé et une collection smoke",
    },
  },
  runInCi: {
    stats: [
      {
        label: "un seul binaire, sans navigateur embarqué",
      },
      {
        label: "démarrage du moteur",
      },
      {
        label: "par test",
      },
      {
        label: "mémoire du runner, hors navigateur",
      },
    ],
    exitCodes: [
      {
        text: "tous les tests sélectionnés ont réussi",
      },
      {
        text: "un test a échoué : l’application n’a pas fait ce que le test attend",
      },
      {
        text: "usage ou configuration : test, environnement ou identifiant inconnu",
      },
      {
        text: "moteur : aucun navigateur trouvé, ou il n’a pas démarré",
      },
    ],
    t: {
      astralTestHeadlessRunner: "astral-test · runner sans interface",
      runThemInCi: "Exécutez-les en CI",
      astralTestRunsTheSame: "<code class=\"@c17\">astral-test</code> exécute les mêmes tests enregistrés sans ouvrir Astral : dans GitHub Actions, dans GitLab, ou dans la boucle de votre agent. Mêmes collections, mêmes règles d’environnement protégé.",
      measuredOnMacosWithChrome: "Mesuré sur macOS avec Chrome face à une application de démonstration. La mémoire du navigateur lui-même n’est pas incluse.",
      dropItIntoAWorkflow: "Intégrez-le à un workflow",
      githubWorkflowsE2eYml: ".github/workflows/e2e.yml",
      junitForYourCiS: "JUnit pour la vue des tests de votre CI, et un <code class=\"@c11\">report.html</code> par test en artefact. En CI, les identifiants viennent de secrets <code class=\"@c11\">ASTRAL_TEST_*</code> ; le trousseau reste dans l’application, et chaque secret résolu est masqué dans la sortie.",
      outputAnAgentCanAct: "Une sortie sur laquelle un agent peut agir",
      withReporterJsonOneJson: "Avec <code class=\"@c17\">--reporter json</code>, un événement JSON par ligne : quelle étape a échoué, ce qui était attendu, ce que la page affichait, l’URL, un extrait de l’arbre de la page autour de la cible, les requêtes en échec et les erreurs de console.",
      stdoutNdjson: "stdout · NDJSON",
      trimmedFromARealRun: "Extrait d’une exécution réelle (champs omis). Chaque ligne porte <code class=\"@c11\">type</code> et <code class=\"@c11\">schemaVersion</code> ; <code class=\"@c11\">run_end</code> est toujours la dernière.",
      exitCodes: "Codes de sortie",
      engineCdp: "--engine cdp",
      googleChromeChromiumOrMicrosoft: "Google Chrome, Chromium ou Microsoft Edge déjà présent sur la machine, ou n’importe quel navigateur lancé avec DevTools (<code class=\"@c13\">--cdp-url</code>). Rendu complet, captures d’écran et vidéo. Rien n’est téléchargé.",
      engineLiteExperimental: "--engine lite <span class=\"@c18\">expérimental</span>",
      lightpandaOpensInANew: "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\"> (s’ouvre dans un nouvel onglet)</span></a>, si vous l’avez installé : DOM et JavaScript sans rendu, arbres de page au lieu de captures d’écran. Pas encore vérifié ni mesuré. Lightpanda est sous AGPL-3.0 ; astral-test ne fait que le lancer comme processus séparé.",
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: "Où ça s’exécute",
        astral: "Dans l’onglet que vous regardez, avec un profil distinct par projet",
        classic: "Dans un navigateur séparé, généralement sans interface, lancé à chaque exécution",
      },
      {
        aspect: "Voir ce qui s’est passé",
        astral: "Regardez en direct, ou appuyez sur ▶ Play pour rejouer au ralenti, pas à pas",
        classic: "Des traces, des journaux et des vidéos que vous ouvrez après l’exécution",
      },
      {
        aspect: "Identifiants",
        astral: "Trousseau du système ; Astral les saisit et l’agent ne les voit jamais",
        classic: "Souvent des variables d’environnement ou des fichiers .env que le processus de test peut lire",
      },
      {
        aspect: "Contexte de débogage",
        astral: "Réseau, console, Error Inbox et performances, partagés avec l’agent",
        classic: "Ce que le test collecte, lu après coup",
      },
      {
        aspect: "Idéal pour",
        astral: "La boucle quotidienne : vous et votre agent construisez et vérifiez un parcours ensemble",
        classic: "De grandes suites en CI, exécutées en parallèle sur plusieurs moteurs de navigateur",
      },
    ],
    t: {
      theSameTabNotA: "Le même onglet, pas un onglet caché",
      howAstralComparesWithClassic: "Comment Astral se compare à l’automatisation classique sans interface.",
      astralComparedWithClassicHeadless: "Astral comparé à l’automatisation classique de navigateur sans interface",
      aspect: "Aspect",
      astral: "Astral",
      classicHeadlessAutomation: "Automatisation classique sans interface",
      astralDoesnTReplaceYour: "Astral ne remplace pas votre suite de CI. Utilisez-le là où vous construisez et relisez des parcours avec votre agent ; les mêmes tests enregistrés peuvent ensuite s’exécuter sans interface en CI avec <a href=\"#ci\" class=\"@c21\">astral-test</a>, à côté des suites que vous avez déjà.",
    },
  },
  layout: {
    defaultDescription: "Astral est un navigateur agentique propulsé par UADP (Universal Agentic Data Protocol). Un navigateur pensé d’abord pour l’IA qui centralise tous les services que touche votre agent — e-mail, banque, achats, et plus encore. Pas d’onglets, pas de formulaires : dites simplement à votre agent ce dont vous avez besoin.",
    imageAlt: "Astral — Le navigateur agentique",
    keywords: "navigateur agentique, navigateur avec agent IA, navigateur pensé pour l’IA, Universal Agentic Data Protocol, UADP, alternative à Arc, alternative à Dia, alternative à Perplexity Comet, navigateur agentique pour la banque, navigateur agentique pour l’e-mail, navigateur agentique pour les achats, navigateur IA, navigateur sans onglets, navigateur piloté par des agents, PerseuSoft Astral",
  },
  downloads: {
    groups: {
      desktop: "Astral pour ordinateur",
      cli: "astral-test · runner de CI",
      mcp: "Pont MCP",
      editor: "Extension d’éditeur",
      agent: "Plugin d’agent",
      engine: "Moteur facultatif",
    },
    items: {
      "desktop-macos-arm64": { label: "macOS · Apple Silicon", note: "Version pré-alpha non signée." },
      "desktop-macos-x64": { label: "macOS · Intel", note: "Version pré-alpha non signée." },
      "desktop-windows-x64": { label: "Windows 10/11", note: "Les outils pour développeurs sont implémentés sous Windows (WebView2) mais pas encore vérifiés sur une vraie machine." },
      "desktop-linux-appimage": { label: "Linux · AppImage", note: "Les outils pour développeurs nécessitent WebKitGTK 2.40 ou ultérieur ; vérifié sur X11, Wayland non vérifié." },
      "desktop-linux-deb": { label: "Linux · Debian/Ubuntu", note: "Les outils pour développeurs nécessitent WebKitGTK 2.40 ou ultérieur ; vérifié sur X11, Wayland non vérifié." },
      "astral-test-macos-arm64": { label: "astral-test · macOS Apple Silicon", note: "Un seul binaire. Utilise un Chrome, Chromium ou Edge que vous avez déjà." },
      "astral-test-macos-x64": { label: "astral-test · macOS Intel", note: "Un seul binaire. Utilise un Chrome, Chromium ou Edge que vous avez déjà." },
      "astral-test-linux-x64": { label: "astral-test · Linux x64", note: "Pour les runners de CI comme l’ubuntu-latest de GitHub Actions, qui incluent Chrome." },
      "astral-test-windows-x64": { label: "astral-test · Windows x64", note: "Un seul binaire. Utilise un Chrome, Chromium ou Edge que vous avez déjà." },
      "astral-mcp": { label: "astral-mcp", note: "Pas de téléchargement séparé : il est livré dans chaque installateur de bureau d’Astral." },
      "vscode-marketplace": { label: "Extension VS Code · Visual Studio Marketplace", note: "Astral Tests (perseusoft.astral-tests) pour VS Code." },
      "vscode-open-vsx": { label: "Extension VS Code · Open VSX", note: "La même extension pour Cursor, Windsurf, Antigravity et VSCodium." },
      "claude-code-plugin": { label: "Plugin Claude Code", note: "La skill astral-testing : quand utiliser Astral et comment enregistrer, exécuter et lire des tests." },
      lightpanda: { label: "Lightpanda (moteur facultatif)", note: "Moteur lite expérimental pour astral-test : DOM et JavaScript sans rendu. AGPL-3.0, installé par vos soins ; Astral ne l’embarque ni ne le télécharge jamais." },
    },
    officialRepository: "Dépôt officiel",
    download: "Télécharger",
    island: {
      copy: "Copier",
      copied: "Copié",
      copyCommand: "Copier la commande : {command}",
      commandCopied: "Commande copiée",
      downloadFor: "Télécharger pour {label}",
      pickPlatform: "Choisissez votre plateforme :",
      firstOpenOn: "Première ouverture sur {label}",
      everyPlatform: "toutes les plateformes",
      comingSoon: "Bientôt disponible",
      whyUnsigned: "Pourquoi il n’est pas signé, et les notes pour chaque plateforme ↓",
      released: "Publié le {date}",
      manifestNotLive: "le manifeste n’est pas encore en ligne",
      notes: {
        macos: {
          headline: "macOS marque chaque téléchargement avec com.apple.quarantine, donc Gatekeeper refusera la première ouverture. La version est non signée, pas cassée.",
          commandLabel: "Exécutez ceci avant d’ouvrir le .dmg",
          secondary: "Déjà déplacé dans Applications ?",
        },
        windows: {
          headline: "SmartScreen affichera « Windows a protégé votre ordinateur ». L’installateur ne porte aucune signature Microsoft, donc Windows n’a rien à quoi le comparer.",
          commandLabel: "Dans cette boîte de dialogue",
          clickPath: "Informations complémentaires → Exécuter quand même",
        },
        linuxAppimage: {
          headline: "Aucun avertissement du système sous Linux. L’AppImage a seulement besoin de son bit exécutable.",
          commandLabel: "Après le téléchargement",
        },
        linuxDeb: {
          headline: "Aucun avertissement du système sous Linux. Installez le paquet avec dpkg.",
          commandLabel: "Après le téléchargement",
        },
        unknown: {
          headline: "Les versions pré-alpha sont distribuées non signées : Gatekeeper sur macOS et SmartScreen sur Windows vous avertiront à la première ouverture d’Astral. Choisissez une plateforme ci-dessous et cette note affichera la commande exacte.",
        },
      },
    },
  },
};
