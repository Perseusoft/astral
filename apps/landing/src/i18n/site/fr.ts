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
            text: "UADP est une spécification de protocole qui permet aux services de décrire et d’exposer des données structurées aux agents IA sous forme de JSON plutôt que de HTML, découvertes via /.well-known/uadp.json. Elle offre aux agents une alternative typée au scraping web.",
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
      astralIsTheAgenticBrowser: "Astral est le navigateur agentique : vous et les agents IA travaillez dans les mêmes vrais onglets. Connectez Claude Code, Cursor ou tout client MCP.",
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
        a: "Un navigateur agentique est un navigateur où un agent IA travaille à vos côtés dans les mêmes vrais onglets, plutôt que dans une session cachée. Astral est construit autour de ce modèle : les agents de programmation se connectent par MCP et vous voyez chaque action.",
      },
      {
        q: "En quoi un navigateur agentique diffère-t-il d’un chatbot IA ordinaire ?",
        a: "Un chatbot répond à partir de ses données d’entraînement. Un navigateur agentique donne à l’agent des onglets à ouvrir, lire et parcourir, pour qu’il puisse vérifier un parcours ou chercher une information sur un site réel pendant que vous regardez.",
      },
      {
        q: "Un navigateur agentique est-il sûr ?",
        a: "Astral est local d’abord : les marque-pages et les mots de passe restent sur votre appareil, et les identifiants et vos propres clés de modèle vivent dans le trousseau du système, jamais montrés à l’agent. Vous choisissez les onglets et les outils qu’un agent peut utiliser, et chaque appel est journalisé.",
      },
      {
        q: "Astral remplace-t-il mon navigateur actuel ?",
        a: "Non. Astral est un navigateur complémentaire pour travailler avec des agents IA, par exemple pour construire et tester des applications web avec un agent de programmation. Il affiche les pages web ordinaires, vous pouvez donc aussi l’utiliser pour naviguer au quotidien, et garder votre navigateur actuel à côté.",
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
      anAgenticBrowserReplacesTabs: "Un navigateur agentique est un navigateur où les agents IA travaillent dans les mêmes vrais onglets que vous. Voyez comment Astral y parvient avec MCP et UADP.",
      pillarGuideAgenticBrowsing: "<span class=\"@c1\"></span> Guide de référence &middot; Navigation agentique",
      whatIsAn: "Qu’est-ce qu’un",
      agenticBrowser: "navigateur agentique ?",
      aNewCategoryOfSoftware: "Un navigateur où les agents IA travaillent dans les mêmes vrais onglets que vous, dans les limites de permissions que vous fixez, chaque action restant visible pour vous.",
      howAstralWorks: "Comment fonctionne Astral",
      astralSArchitectureHasFour: "Trois choses définissent le fonctionnement d’Astral :",
      whyUadpMatters: "Pourquoi UADP compte",
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> est une spécification de la façon dont les services décrivent leurs données aux agents. Sans contrat partagé, chaque agent doit apprendre chaque site à sa manière.",
      uadpDefines52CanonicalSchema: "UADP définit 52 types de schéma canoniques répartis en 10 catégories de services : publications sociales, transactions financières, articles, événements d’agenda, messages, produits, et plus encore. Quand un service parle UADP, un agent peut l’interroger de façon fiable, comparer des données entre services et agir, sans lire une seule ligne de HTML.",
      servicesThatDonTYet: "UADP est publié comme spécification ouverte : <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">découvrez-la sur GitHub</a>.",
      agenticBrowserVsAiChatbot: "Navigateur agentique et chatbot IA",
      thisDistinctionMattersAnAi: "Un chatbot répond à partir de ses données d’entraînement dans une fenêtre de discussion. Un navigateur agentique donne à l’agent un vrai navigateur pour travailler.",
      anAiFirstBrowserLike: "Dans Astral, un agent lit et clique dans de vrais onglets que vous voyez, dans les permissions que vous fixez, et vous pouvez l’arrêter à tout moment. Le modèle raisonne ; le navigateur est l’endroit où le travail se fait.",
      frequentlyAskedQuestions: "Questions fréquentes",
      keepExploring: "Continuez à explorer",
      seeAgentDrivenBrowsingIn: "Voyez la navigation pilotée par des agents en action",
      downloadAstralAndAskIts: "Téléchargez Astral, connectez votre agent de programmation et regardez-le travailler dans vos onglets.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          title: "De vrais onglets",
          body: "Astral est un navigateur de bureau construit avec Tauri et Solid.js. Les pages se chargent dans de vrais onglets, et ce qu’un agent y fait est ce que vous voyez.",
        },
        {
          title: "Votre agent se connecte par MCP",
          body: "Claude Code, Cursor, VS Code ou tout client MCP pilote les onglets que vous partagez avec lui, dans les permissions que vous choisissez, et chaque appel est consigné dans un journal d’audit.",
        },
        {
          title: "Le mode Browse du chat",
          body: "Avec Browse activé, le chat d’Astral peut ouvrir, lire et cliquer dans un onglet avec votre propre clé de modèle. Il demande avant d’envoyer, de payer ou de supprimer quoi que ce soit.",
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
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Les agents doivent travailler là où vous pouvez les voir.",
        body: "Une session d’automatisation cachée inspire peu confiance. Un agent doit agir dans un vrai onglet, avec ses étapes visibles, ses permissions fixées par vous et un bouton d’arrêt à portée de main.",
      },
      {
        title: "Les agents ne devraient pas scraper ce qui peut être interrogé.",
        body: "Scraper du HTML pour en extraire des données, c’est lire un journal à voix haute à quelqu’un qui ne voulait qu’une seule information. Si un service peut exposer des données structurées, il le doit. UADP est ce contrat.",
      },
      {
        title: "Les secrets restent hors du modèle.",
        body: "Les identifiants ont leur place dans le trousseau du système. Astral saisit lui-même un identifiant enregistré et le masque dans chaque résultat : l’agent peut utiliser une connexion sans jamais la lire.",
      },
      {
        title: "Les agents ont besoin d’indices, pas de devinettes.",
        body: "ai_hints est un champ UADP à part entière : des consignes lisibles par une machine, écrites par les développeurs du service pour les agents qui consomment leurs données. Qu’est-ce qui est périmé ? Quelles actions sont courantes ? Que doit privilégier l’agent ? Ce sont des questions de protocole, pas des détails ajoutés après coup.",
      },
      {
        title: "Les protocoles ouverts battent les jardins clos.",
        body: "Le web a gagné parce que HTTP et HTML étaient ouverts. L’e-mail a passé l’échelle parce que SMTP était ouvert. UADP est ouvert. N’importe quel service peut l’implémenter, n’importe quel agent peut le consommer, n’importe quel développeur peut l’étendre. Un protocole fermé pour l’accès agentique aux données répéterait toutes les erreurs de l’ère des plateformes.",
      },
    ],
    articleJsonLd: {
      headline: "Le Manifeste du web agentique",
      description: "Cinq thèses sur la façon dont les agents IA devraient travailler avec le web : onglets visibles, données structurées, secrets hors du modèle.",
      author: {
        name: "PerseuSoft",
      },
      publisher: {
        name: "PerseuSoft",
      },
    },
    t: {
      theAgenticWebManifestoAstral: "Le Manifeste du web agentique — Astral",
      nineThesesOnWhyThe: "Cinq thèses sur la façon dont les agents IA devraient travailler avec le web : onglets visibles, données structurées, secrets hors du modèle.",
      published20260417Perseusoft: "<span class=\"@c5\"></span> Publié le 2026-04-17 &middot; PerseuSoft",
      the: "Le",
      agenticWebManifesto: "<span class=\"@c6\"> Manifeste du web </span> <br />agentique",
      theWebWasDesignedFor: "Le web a été conçu pour des humains qui lisent du HTML. Les agents méritent mieux.",
      theseArenTPredictionsThey: "Ce ne sont pas des prédictions. Ce sont les contraintes de conception autour desquelles nous construisons Astral aujourd’hui. Le web agentique n’est pas une fonctionnalité d’un navigateur du futur lointain : c’est un autre type de logiciel, bâti sur d’autres hypothèses, avec un autre protocole à sa base.",
      ifYouThinkTheseConstraints: "Si vous pensez que ces contraintes sont les bonnes, lisez la <a href=\"/uadp\" class=\"@c4\">spécification du protocole UADP</a>, <a href=\"/#download\" class=\"@c7\">téléchargez Astral</a> et construisez par-dessus. Le protocole est ouvert.",
      perseusoftApril2026: "&mdash; PerseuSoft, avril 2026",
      readyToBrowseDifferently: "Prêt à naviguer autrement ?",
      astralIsWhereTheManifesto: "Astral est l’endroit où le manifeste commence à prendre forme : les agents travaillent dans vos vrais onglets et vous gardez le contrôle.",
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
        q: "La spécification UADP est-elle publique ?",
        a: "Oui. La spécification UADP est publiée sur GitHub sous licence MIT : n’importe quel service peut l’implémenter sans frais de licence. Astral lui-même est un téléchargement gratuit et son code source n’est pas public.",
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
      uadpIsTheOpenProtocol: "UADP est le protocole ouvert qui permet aux agents IA de lire les données des services en JSON structuré, pas en HTML : autodécouverte et schémas.",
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
      whyAgentsNeedAProtocol: "Pourquoi les agents ont besoin d’un protocole",
      theHistoryOfTheWeb: "L’histoire du web est une histoire de protocoles : HTTP pour le transport, HTML pour les documents, CSS pour le style. Chaque protocole a résolu un problème de coordination : il a donné aux éditeurs et aux navigateurs un contrat commun pour que chaque côté puisse évoluer indépendamment.",
      theAgenticWebNeedsThe: "Le web agentique a besoin de la même chose. Sans UADP, chaque équipe d’agents IA construit sa propre couche de scraping pour chaque service, et ces couches cassent à chaque changement de mise en page. Avec UADP, les services exposent une API stable, les agents consomment un schéma typé, et les deux côtés peuvent évoluer indépendamment.",
      thisIsTheSameBet: "C’est le même pari que celui du web en 1994 : standardiser le protocole et laisser l’écosystème se développer par-dessus. UADP est ce pari pour les agents. Explorez la spécification et l’implémentation sur <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a>.",
      frequentlyAskedQuestions: "Questions fréquentes",
      relatedPages: "Pages associées",
      talkToAnAgentThat: "Lisez la spécification, puis essayez Astral",
      astralSAgentWorksOn: "Astral inclut un client UADP qui découvre les manifestes des services et lit leurs types de schéma. Lisez la spécification, puis téléchargez le navigateur.",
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
      ],
      list2: [
        {
          label: "Qu’est-ce qu’un navigateur agentique ?",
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
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: "Astral remplace-t-il Arc ?",
          acceptedAnswer: {
            text: "Pas directement. Arc a repensé la façon dont les gens naviguent ; Astral est conçu pour que les agents IA et vous travailliez dans les mêmes vrais onglets. Vous pouvez utiliser les deux côte à côte.",
          },
        },
        {
          name: "Puis-je utiliser Astral à côté d’Arc ?",
          acceptedAnswer: {
            text: "Oui. Astral est une application de bureau native Tauri 2 qui fonctionne à côté d’Arc, de Chrome ou de tout autre navigateur. Utilisez Arc pour ses Spaces et sa barre de commandes ; utilisez Astral quand vous voulez qu’un agent IA travaille dans vos onglets.",
          },
        },
        {
          name: "Astral a-t-il une interface de navigation visuelle comme Arc ?",
          acceptedAnswer: {
            text: "Oui. Astral a de vrais onglets et affiche les pages web ordinaires, avec un panneau de chat, des marque-pages et un tiroir DevTools. Il n’a pas les Spaces ni les Easels d’Arc.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: "Astral contre Arc : l’alternative agentique à Arc",
      arcReimaginedBrowsingForHumans: "Arc a réinventé la navigation pour les humains. Astral est un navigateur où les agents IA travaillent dans les mêmes onglets que vous. Comparez les deux.",
      breadcrumb: "Fil d’Ariane",
      astral: "Astral",
      vsArc: "contre Arc",
      comparisonAgenticBrowserVsArc: "<span class=\"@c8\"></span> Comparatif &middot; Navigateur agentique contre Arc",
      astralVsArcTheAgentic2: "Astral contre Arc :<br /> <span class=\"@c6\"> l’alternative agentique au navigateur Arc </span>",
      arcIsGenuinelyBeautifulThe: "Arc est vraiment beau. The Browser Company a fixé une nouvelle norme sur ce à quoi un navigateur peut ressembler et ce qu’il peut faire ressentir : Spaces, Easels, Little Arc, barre de commandes. C’est l’UX de navigateur la plus soignée depuis des années, et nous le pensons sincèrement.",
      astralIsTheNextStep: "Astral pose une autre question : et si votre agent IA travaillait dans les mêmes vrais onglets que vous ? Les agents de programmation se connectent par MCP et vous voyez chaque action, et les services peuvent décrire leurs données aux agents grâce au <a href=\"/uadp\" class=\"@c3\">protocole UADP</a> ouvert. Découvrez ce qu’est un <a href=\"/agentic-browser\" class=\"@c3\">navigateur agentique</a>.",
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
      downloadAstralAndSeeWhat: "Téléchargez Astral et voyez ce que ça fait de partager vos onglets avec un agent IA.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          feature: "Philosophie",
          astral: "Un navigateur que vous partagez avec des agents IA : de vrais onglets, avec un agent qui travaille à vos côtés",
          arc: "Une belle navigation — onglets, espaces et barre de commandes réinventés",
        },
        {
          feature: "Onglets",
          astral: "De vrais onglets ; votre agent travaille dans les onglets que vous partagez avec lui",
          arc: "Spaces, onglets épinglés et archivage automatique",
        },
        {
          feature: "Intégration de l’IA",
          astral: "Les agents se connectent par MCP et travaillent dans de vrais onglets ; le mode Browse du chat utilise votre propre clé de modèle",
          arc: "Fonctions IA d’Arc Max (résumés, réponses aux questions) en complément",
        },
        {
          feature: "Confidentialité",
          astral: "Local d’abord : marque-pages et mots de passe sur votre appareil, secrets dans le trousseau du système",
          arc: "Synchronisation cloud via les serveurs de The Browser Company",
        },
        {
          feature: "Protocole ouvert",
          astral: "Oui — UADP est une spécification ouverte que chacun peut implémenter",
          arc: "Pas de protocole ouvert ; synchronisation et couche IA propriétaires",
        },
      ],
      list2: [
        {
          title: "Vous voulez que l’IA en fasse plus",
          body: "Arc Max ajoute des fonctions d’IA à un navigateur. Dans Astral, votre propre agent de programmation se connecte au navigateur et travaille dans les mêmes onglets que vous voyez.",
        },
        {
          title: "La confidentialité compte pour vous",
          body: "Si la synchronisation cloud d’Arc vous a un jour paru un compromis, Astral garde marque-pages et mots de passe sur votre appareil et les secrets dans le trousseau du système.",
        },
      ],
      list3: [
        {
          q: "Astral remplace-t-il Arc ?",
          a: "Pas directement. Arc a repensé la façon dont les gens naviguent ; Astral est conçu pour que les agents IA et vous travailliez dans les mêmes vrais onglets. Vous pouvez utiliser les deux côte à côte.",
        },
        {
          q: "Puis-je utiliser Astral à côté d’Arc ?",
          a: "Oui. Astral est une application de bureau native Tauri 2 qui fonctionne à côté d’Arc, de Chrome ou de tout autre navigateur. Utilisez Arc pour ses Spaces et sa barre de commandes ; utilisez Astral quand vous voulez qu’un agent IA travaille dans vos onglets.",
        },
        {
          q: "Astral a-t-il une interface de navigation visuelle comme Arc ?",
          a: "Oui. Astral a de vrais onglets et affiche les pages web ordinaires, avec un panneau de chat, des marque-pages et un tiroir DevTools. Il n’a pas les Spaces ni les Easels d’Arc.",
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
            text: "Pas entièrement, du moins pas encore. Chrome possède un riche écosystème d’extensions et c’est le navigateur sur lequel la plupart des sites sont testés. Astral est un navigateur complémentaire pour travailler avec des agents IA : construire et tester des applications web avec un agent de programmation, et discuter avec la page où vous êtes.",
          },
        },
        {
          name: "Puis-je utiliser Astral et Chrome en même temps ?",
          acceptedAnswer: {
            text: "Absolument. Astral fonctionne comme une application de bureau native (Tauri 2) à côté de n’importe quel navigateur que vous avez déjà. Utilisez Chrome pour les extensions et vos comptes de tous les jours ; utilisez Astral quand vous voulez qu’un agent de programmation pilote et teste votre application dans un onglet que vous pouvez regarder.",
          },
        },
        {
          name: "Astral prend-il en charge les extensions Chrome ?",
          acceptedAnswer: {
            text: "Non : Astral n’exécute pas les extensions Chrome. Les capacités s’ajoutent plutôt par des plugins d’applications locales. Si vous dépendez d’une extension précise, continuez à utiliser Chrome pour cela.",
          },
        },
        {
          name: "Astral est-il disponible sous Windows, Mac et Linux ?",
          acceptedAnswer: {
            text: "Oui. Astral est construit avec Tauri 2 et cible macOS, Windows et Linux à partir d’une seule base de code. Les installateurs de bureau sont en pré-alpha, et Windows n’a pas encore été vérifié sur une vraie machine.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral contre Chrome : navigateur agentique ou classique",
      chromeRendersPagesForHumans: "Chrome affiche les pages pour les humains. Astral laisse les agents IA travailler dans les mêmes vrais onglets que vous. Voyez quand chacun l’emporte.",
      breadcrumb: "Fil d’Ariane",
      astral: "Astral",
      vsChrome: "contre Chrome",
      comparisonAgenticBrowserVsChrome: "<span class=\"@c1\"></span> Comparatif &middot; Navigateur agentique contre Chrome",
      astralVsChromeWhyAn2: "Astral contre Chrome :<br /> <span class=\"@c6\"> pourquoi un navigateur agentique surclasse un navigateur traditionnel </span>",
      chromeIsAMasterpieceOf: "Chrome est un chef-d’œuvre d’ingénierie des moteurs de rendu : il transforme du HTML brut en pixels pour des yeux humains. Astral est un autre type de navigateur : de vrais onglets que vous partagez avec vos agents IA. Les agents de programmation se connectent par MCP et travaillent dans les onglets que vous voyez, et les services peuvent décrire leurs données aux agents grâce au <a href=\"/uadp\" class=\"@c3\">protocole UADP</a> ouvert.",
      theAgenticBrowserVsChrome: "Le débat navigateur agentique contre Chrome ne porte pas sur le plus rapide à afficher une page. Il porte sur la question de savoir si votre agent travaille dans une session d’automatisation cachée ou dans les mêmes onglets que vous voyez.",
      sideBySideAgenticBrowser: "Face à face : navigateur agentique contre Chrome",
      feature: "Fonctionnalité",
      agenticBrowser: "(navigateur agentique)",
      chrome: "Chrome",
      whenChromeStillWins: "Quand Chrome l’emporte encore",
      astralIsComplementaryToChrome: "Astral est complémentaire de Chrome, pas un remplaçant clé en main. Soyons honnêtes sur les limites.",
      whenAstralWins: "Quand Astral l’emporte",
      agenticWorkflowsWhereYouWant: "Construire et vérifier des applications web avec un agent de programmation.",
      frequentlyAskedQuestions: "Questions fréquentes",
      whatIsAnAgenticBrowser: "Qu’est-ce qu’un navigateur agentique ?",
      aboutUadp: "À propos d’UADP",
      astralVsArc: "Astral contre Arc",
      astralVsDia: "Astral contre Dia",
      readyToBrowseWithAn: "Prêt à naviguer avec un agent ?",
      downloadAstralTalkToAn: "Téléchargez Astral, connectez votre agent de programmation et constatez la différence par vous-même.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          feature: "Interface principale",
          astral: "De vrais onglets, plus un chat qui peut naviguer pour vous et un serveur MCP pour votre agent de programmation",
          chrome: "Visuelle — cliquer, défiler, saisir dans des pages web",
        },
        {
          feature: "Accès aux données",
          astral: "Affiche les pages web ordinaires ; les services qui publient UADP peuvent aussi renvoyer du JSON structuré",
          chrome: "Affiche du HTML ; aucune couche de données structurées",
        },
        {
          feature: "Modèle de confidentialité",
          astral: "Local d’abord : marque-pages et mots de passe sur votre appareil, secrets dans le trousseau du système",
          chrome: "Profil synchronisé dans le cloud, cookies, suivi par des tiers",
        },
        {
          feature: "Extensions",
          astral: "Plugins d’applications locales ; les extensions Chrome ne sont pas prises en charge",
          chrome: "Riche écosystème d’extensions (Manifest V3)",
        },
        {
          feature: "Intégration de l’IA",
          astral: "Prêt pour les agents : un serveur MCP et un mode Browse dans le chat",
          chrome: "IA ajoutée après coup (Gemini Nano, facultatif)",
        },
        {
          feature: "Fonctionne avec votre agent",
          astral: "Oui — conçu de bout en bout pour des parcours pilotés par des agents",
          chrome: "Partiellement — les agents peuvent le piloter via CDP, pas nativement",
        },
      ],
      list2: [
        {
          title: "Extensions Chrome",
          body: "Astral n’exécute pas les extensions Chrome. Si vous en dépendez, continuez à utiliser Chrome pour cela.",
        },
        {
          title: "Streaming avec DRM",
          body: "Les services qui exigent le DRM Widevine ne peuvent pas être lus dans Astral. Utilisez Chrome pour ceux-là.",
        },
        {
          title: "DevTools et développement web",
          body: "Les DevTools de Chrome restent la référence pour déboguer le frontend. Si vous construisez ou inspectez une page web, Chrome est le bon outil.",
        },
      ],
      list3: [
        {
          title: "Construire avec un agent de programmation",
          body: "Connectez Claude Code, Cursor ou VS Code par MCP. L’agent pilote l’onglet devant vous pendant que vous regardez.",
        },
        {
          title: "Garder le test",
          body: "Transformez un parcours qui marche en test enregistré avec rapports par étape et captures, et rejouez-le en CI avec astral-test.",
        },
        {
          title: "Déboguer ensemble",
          body: "Réseau, console, une Error Inbox et les performances de la page, partagés avec votre agent.",
        },
      ],
      list4: [
        {
          q: "Astral remplace-t-il Chrome ?",
          a: "Pas entièrement, du moins pas encore. Chrome possède un riche écosystème d’extensions et c’est le navigateur sur lequel la plupart des sites sont testés. Astral est un navigateur complémentaire pour travailler avec des agents IA : construire et tester des applications web avec un agent de programmation, et discuter avec la page où vous êtes.",
        },
        {
          q: "Puis-je utiliser Astral et Chrome en même temps ?",
          a: "Absolument. Astral fonctionne comme une application de bureau native (Tauri 2) à côté de n’importe quel navigateur que vous avez déjà. Utilisez Chrome pour les extensions et vos comptes de tous les jours ; utilisez Astral quand vous voulez qu’un agent de programmation pilote et teste votre application dans un onglet que vous pouvez regarder.",
        },
        {
          q: "Astral prend-il en charge les extensions Chrome ?",
          a: "Non : Astral n’exécute pas les extensions Chrome. Les capacités s’ajoutent plutôt par des plugins d’applications locales. Si vous dépendez d’une extension précise, continuez à utiliser Chrome pour cela.",
        },
        {
          q: "Astral est-il disponible sous Windows, Mac et Linux ?",
          a: "Oui. Astral est construit avec Tauri 2 et cible macOS, Windows et Linux à partir d’une seule base de code. Les installateurs de bureau sont en pré-alpha, et Windows n’a pas encore été vérifié sur une vraie machine.",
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
            text: "Les deux placent l’IA au centre de l’expérience de navigation. Astral laisse des agents externes comme Claude Code se connecter par MCP et travailler dans les mêmes onglets que vous voyez, et suit UADP, un protocole ouvert pour les données structurées. Les identifiants restent dans le trousseau du système. Dia enveloppe un navigateur classique d’une couche d’IA avec une approche propriétaire.",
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
            text: "Local d’abord signifie que vos marque-pages, mots de passe et tests enregistrés vivent sur votre appareil, et que les secrets comme les identifiants et vos propres clés de modèle restent dans le trousseau du système. Astral ne synchronise pas encore entre appareils.",
          },
        },
        {
          name: "Astral peut-il accéder à des services qui ne prennent pas en charge UADP ?",
          acceptedAnswer: {
            text: "Oui. Astral affiche les pages web ordinaires dans de vrais onglets, vous pouvez donc visiter n’importe quel site. Les services qui parlent UADP renvoient en plus des données structurées que les agents lisent directement.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral contre Dia : navigateur agentique à protocole ouvert",
      diaIsTheBrowserCompany: "Dia est le navigateur IA de The Browser Company. Astral est un navigateur agentique local d’abord avec des agents IA dans vos onglets. Comparez les approches.",
      breadcrumb: "Fil d’Ariane",
      astral: "Astral",
      vsDia: "contre Dia",
      comparisonAstralVsDiaBrowser: "<span class=\"@c1\"></span> Comparatif &middot; Astral contre le navigateur Dia",
      astralVsDiaAnOpen2: "Astral contre Dia :<br /> <span class=\"@c6\"> une alternative de navigateur agentique à protocole ouvert </span>",
      diaIsTheBrowserCompany2: "Dia est la réponse de The Browser Company au moment des navigateurs IA — et elle est intéressante. Reprendre l’héritage d’Arc et superposer une expérience native IA à un moteur de navigateur est une approche raisonnable. Nous respectons l’ambition.",
      astralStartsFromADifferent: "Astral part d’une autre prémisse : votre agent IA doit travailler dans les mêmes vrais onglets que vous, sous vos yeux. Les agents de programmation se connectent par MCP, et les services peuvent décrire leurs données aux agents grâce à un protocole ouvert appelé <a href=\"/uadp\" class=\"@c3\">UADP</a>. Local d’abord, et conçu pour le <a href=\"/agentic-browser\" class=\"@c3\">web agentique</a>.",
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
      experienceWhatLocalFirstOpen: "Essayez une navigation local d’abord où votre agent IA travaille dans les mêmes onglets que vous. Téléchargement gratuit, sans compte.",
      downloadAstral: "Télécharger Astral",
    },
    data: {
      list1: [
        {
          feature: "Modèle",
          astral: "De vrais onglets partagés avec des agents IA par MCP",
          dia: "Navigateur augmenté par l’IA — moteur de navigateur avec une couche d’IA par-dessus",
        },
        {
          feature: "Protocole",
          astral: "UADP ouvert — JSON structuré, autodécouverte via /.well-known/uadp.json",
          dia: "Couche d’IA propriétaire sur du HTTP / HTML standard",
        },
        {
          feature: "Confidentialité / local d’abord",
          astral: "Local d’abord : marque-pages et mots de passe dans une base locale, secrets dans le trousseau du système",
          dia: "Fonctions d’IA adossées au cloud ; données traitées côté serveur",
        },
        {
          feature: "Accès des agents",
          astral: "Un serveur MCP : Claude Code, Cursor, VS Code ou tout client MCP pilote les onglets et exécute des tests",
          dia: "Une barre latérale IA dans le navigateur",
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
          title: "Des agents dans vos vrais onglets",
          body: "Connectez Claude Code, Cursor, VS Code ou tout client MCP. L’agent pilote l’onglet que vous regardez, dans les permissions que vous fixez, et chaque appel est journalisé.",
        },
        {
          title: "Les secrets restent en local",
          body: "Les identifiants et vos propres clés de modèle vivent dans le trousseau du système. Les tests nomment un identifiant et Astral le saisit : l’agent ne le voit jamais.",
        },
      ],
      list3: [
        {
          q: "En quoi Astral diffère-t-il de Dia ?",
          a: "Les deux placent l’IA au centre de l’expérience de navigation. Astral laisse des agents externes comme Claude Code se connecter par MCP et travailler dans les mêmes onglets que vous voyez, et suit UADP, un protocole ouvert pour les données structurées. Les identifiants restent dans le trousseau du système. Dia enveloppe un navigateur classique d’une couche d’IA avec une approche propriétaire.",
        },
        {
          q: "Peut-on consulter le code d’Astral ?",
          a: "Non. Astral se télécharge gratuitement, mais son code source n’est pas public. Ce qui est ouvert, c’est le protocole : la spécification UADP est publiée sur GitHub sous licence MIT, si bien que n’importe quel service peut l’implémenter et n’importe quel agent la consommer. Nous croyons que les protocoles ouverts sont essentiels pour un web agentique.",
        },
        {
          q: "Que signifie « local d’abord » pour Astral ?",
          a: "Local d’abord signifie que vos marque-pages, mots de passe et tests enregistrés vivent sur votre appareil, et que les secrets comme les identifiants et vos propres clés de modèle restent dans le trousseau du système. Astral ne synchronise pas encore entre appareils.",
        },
        {
          q: "Astral peut-il accéder à des services qui ne prennent pas en charge UADP ?",
          a: "Oui. Astral affiche les pages web ordinaires dans de vrais onglets, vous pouvez donc visiter n’importe quel site. Les services qui parlent UADP renvoient en plus des données structurées que les agents lisent directement.",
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
    defaultDescription: "Astral est un navigateur agentique : les agents IA et vous travaillez dans les mêmes vrais onglets. Connectez Claude Code, Cursor ou tout client MCP, enregistrez des tests reproductibles et gardez vos identifiants dans votre trousseau.",
    imageAlt: "Astral — Le navigateur agentique",
    breadcrumbHome: "Accueil",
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
