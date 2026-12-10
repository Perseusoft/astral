import type { SiteOverride } from "./types";

/** Site texts for locale `de` (formal "Sie"). Every key of `./en.ts` is translated; rules in `./README.md`. */
export const de: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Was ist Astral und wie unterscheidet es sich von Chrome oder Arc?`,
          acceptedAnswer: {
            text: `Astral ist der Agenten-Browser für die Agenten-Ära: KI-Agenten und Sie arbeiten in denselben echten Browser-Tabs. Coding-Agenten verbinden sich über MCP, um die Seiten, die Sie bauen, zu steuern und zu testen, während Sie zusehen, und die eigenen Agenten von Astral nutzen UADP (Universal Agentic Data Protocol), um Dienste über strukturierte Daten statt über HTML zu erreichen.`,
          },
        },
        {
          name: `Was ist UADP (Universal Agentic Data Protocol)?`,
          acceptedAnswer: {
            text: "UADP ist eine Protokollspezifikation, mit der Dienste strukturierte Daten als JSON statt HTML für KI-Agenten beschreiben und bereitstellen, auffindbar über /.well-known/uadp.json. Sie gibt Agenten eine typisierte Alternative zum Web-Scraping.",
          },
        },
        {
          name: `Können Claude Code, Cursor oder andere MCP-Clients Astral nutzen?`,
          acceptedAnswer: {
            text: `Ja, verifiziert auf macOS und Linux (implementiert, aber unter Windows noch nicht verifiziert). Astral ist ein MCP-Server: Verbinden Sie Claude Code, Cursor, VS Code oder jeden MCP-Client mit der Ein-Klick-Einrichtung unter Settings > Developer. Agenten steuern echte Tabs, führen Tests mit Schrittberichten, Screenshots und, unter macOS, Video aus, speichern reproduzierbare Tests in .astral/tests, verknüpft mit Tickets, und lesen Netzwerk, Konsole, Fehler und Performance. Zugangsdaten stammen aus dem Schlüsselbund des Betriebssystems und werden dem Agenten nie angezeigt.`,
          },
        },
        {
          name: `Ist Astral kostenlos?`,
          acceptedAnswer: {
            text: `Ja. Astral ist ein kostenloser Download. Es läuft lokal unter Windows, macOS und Linux mit Tauri. Zugangsdaten bleiben im Schlüsselbund des Betriebssystems. Verbundene Dienste und KI-Anbieter verarbeiten die Anfragen, die Sie an sie senden.`,
          },
        },
        {
          name: `Wie schneidet Astral im Vergleich zu Perplexity Comet oder dem Dia-Browser ab?`,
          acceptedAnswer: {
            text: `Comet und Dia ergänzen einen klassischen Browser um einen KI-Assistenten. Astral ist um Agenten herum gebaut: Externe Coding-Agenten verbinden sich über MCP und arbeiten in denselben Tabs, die Sie sehen, mit Berechtigungen, Einwilligung und Audit-Log, und Dienste, die UADP sprechen, liefern strukturierte Daten, die Astral als adaptive UI-Komponenten statt als HTML darstellt.`,
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: `Astral — Ihr KI-Agent in Ihren echten Browser-Tabs`,
      astralIsTheAgenticBrowser: "Astral ist der Agenten-Browser: KI-Agenten und Sie arbeiten in denselben echten Tabs. Verbinden Sie Claude Code, Cursor oder einen MCP-Client.",
      skipToContent: `Zum Inhalt springen`,
      yourDevelopmentLoop: `IHR ENTWICKLUNGSZYKLUS`,
      connectBuildVerifyRepeat: `Verbinden. Bauen. Prüfen. Wiederholen.`,
      startWithTheWorkflowYou: `Beginnen Sie mit dem Ablauf, den Sie brauchen. Öffnen Sie die Details, wenn Sie so weit sind.`,
      connectYourCodingAgent: `Coding-Agent verbinden`,
      realTabsSharedDevtoolsAnd: `Echte Tabs, gemeinsame DevTools und kontrollierter Zugriff`,
      turnAWorkingFlowInto: `Einen funktionierenden Ablauf in einen wiederverwendbaren Test verwandeln`,
      stepReportsScreenshotsAndTests: `Schrittberichte, Screenshots und Tests, gespeichert in Ihrem Repo`,
      takeTheSameTestsInto: `Dieselben Tests in die CI übernehmen`,
      exploreTheRunnerAndIts: `Den Runner und seine aktuelle Verfügbarkeit entdecken`,
      beyondTheDevelopmentLoop: `JENSEITS DES ENTWICKLUNGSZYKLUS`,
      stillYourEverydayBrowser: `Trotzdem Ihr Alltagsbrowser.`,
      chatWithPagesKeepYour: `Chatten Sie mit Seiten, halten Sie Ihre Lesezeichen griffbereit und holen Sie lokale Apps in Ihren Arbeitsbereich.`,
      browseChatAndInspect: `Surfen, chatten und untersuchen`,
      pageContextAndDevtoolsFor: `Seitenkontext und DevTools für Sie und Ihren Agenten`,
      makeTheWorkspaceYours: `Machen Sie den Arbeitsbereich zu Ihrem`,
      bookmarksAndLocalAppPlugins: `Lesezeichen und Plugins für lokale Apps`,
      meetUadpAstralSStructured: `<strong>Lernen Sie UADP kennen, das Protokoll für strukturierte Daten von Astral.</strong><br />Sehen Sie, wie Agenten mit verbundenen Diensten arbeiten.`,
      aFewMoreThings: `NOCH EIN PAAR DINGE`,
      beforeYouGetStarted: `Bevor Sie loslegen.`,
      exploreTheUadpPlayground: `UADP Playground entdecken ↗`,
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: `Was ist ein Agenten-Browser?`,
        a: "Ein Agenten-Browser ist ein Browser, in dem ein KI-Agent nicht in einer versteckten Sitzung, sondern neben Ihnen in denselben echten Tabs arbeitet. Astral ist um dieses Modell gebaut: Coding-Agenten verbinden sich über MCP, und Sie sehen jede Aktion.",
      },
      {
        q: `Wie unterscheidet sich ein Agenten-Browser von einem normalen KI-Chatbot?`,
        a: "Ein Chatbot antwortet aus seinen Trainingsdaten. Ein Agenten-Browser gibt dem Agenten Tabs zum Öffnen, Lesen und Durchklicken, sodass er einen Ablauf prüfen oder auf einer Live-Seite etwas nachschlagen kann, während Sie zusehen.",
      },
      {
        q: `Ist ein Agenten-Browser sicher?`,
        a: "Astral ist Local-first: Lesezeichen und Passwörter bleiben auf Ihrem Gerät, Zugangsdaten und Ihre eigenen Modellschlüssel liegen im Schlüsselbund des Betriebssystems und werden dem Agenten nie angezeigt. Sie wählen, welche Tabs und Werkzeuge ein Agent nutzen darf, und jeder Aufruf wird protokolliert.",
      },
      {
        q: `Ersetzt Astral meinen aktuellen Browser?`,
        a: "Nein. Astral ist ein ergänzender Browser für die Arbeit mit KI-Agenten, etwa um Web-Apps mit einem Coding-Agenten zu bauen und zu testen. Er zeigt gewöhnliche Webseiten an, Sie können ihn also auch zum alltäglichen Surfen nutzen, und Ihren bisherigen Browser behalten Sie daneben.",
      },
      {
        q: `Was ist UADP und warum braucht ein Agenten-Browser es?`,
        a: `UADP (Universal Agentic Data Protocol) ist das strukturierte JSON-Protokoll, mit dem Dienste Daten in einem Format bereitstellen, das Agenten direkt lesen können. Ohne ein Protokoll wie UADP müssen Agenten HTML scrapen, was fehleranfällig, langsam und leicht kaputtzumachen ist. UADP gibt Agenten eine verlässliche, typsichere Schnittstelle.`,
      },
      {
        q: `Wann ist Astral verfügbar?`,
        a: `Astral befindet sich derzeit in der Pre-Alpha-Phase. Die Arbeit an Architektur und Kernprotokoll läuft. Desktop-Builds für macOS, Windows und Linux gibt es im Download-Bereich.`,
      },
    ],
    t: {
      whatIsAnAgenticBrowser: `Was ist ein Agenten-Browser? — Astral`,
      anAgenticBrowserReplacesTabs: "Ein Agenten-Browser ist ein Browser, in dem KI-Agenten in denselben echten Tabs arbeiten wie Sie. So setzt Astral das mit MCP und UADP um.",
      pillarGuideAgenticBrowsing: `<span class="@c1"></span> Grundlagenleitfaden &middot; Agentisches Browsen`,
      whatIsAn: `Was ist ein`,
      agenticBrowser: `Agenten-Browser?`,
      aNewCategoryOfSoftware: "Ein Browser, in dem KI-Agenten in denselben echten Tabs arbeiten wie Sie, innerhalb der von Ihnen gesetzten Berechtigungen, jede Aktion für Sie sichtbar.",
      howAstralWorks: `Wie Astral funktioniert`,
      astralSArchitectureHasFour: "Drei Dinge bestimmen, wie Astral arbeitet:",
      whyUadpMatters: `Warum UADP wichtig ist`,
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> ist eine Spezifikation dafür, wie Dienste ihre Daten gegenüber Agenten beschreiben. Ohne gemeinsamen Vertrag muss jeder Agent jede Seite auf seine eigene Weise erlernen.",
      uadpDefines52CanonicalSchema: `UADP definiert 52 kanonische Schematypen in 10 Dienstkategorien: Social-Posts, Finanztransaktionen, Artikel, Kalendereinträge, Nachrichten, Produkte und mehr. Wenn ein Dienst UADP spricht, kann ein Agent ihn zuverlässig abfragen, Daten dienstübergreifend vergleichen und Aktionen ausführen, ohne eine einzige Zeile HTML zu lesen.`,
      servicesThatDonTYet: "UADP wird als offene Spezifikation veröffentlicht: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">auf GitHub ansehen</a>.",
      agenticBrowserVsAiChatbot: `Agenten-Browser vs. KI-Chatbot`,
      thisDistinctionMattersAnAi: "Ein Chatbot antwortet in einem Chatfenster aus seinen Trainingsdaten. Ein Agenten-Browser gibt dem Agenten einen echten Browser zum Arbeiten.",
      anAiFirstBrowserLike: "In Astral liest und klickt ein Agent in echten Tabs, die Sie sehen, innerhalb der von Ihnen gesetzten Berechtigungen, und Sie können ihn jederzeit stoppen. Das Modell denkt; der Browser ist der Ort, an dem die Arbeit passiert.",
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      keepExploring: `Weiterlesen`,
      seeAgentDrivenBrowsingIn: `Agentengesteuertes Browsen in Aktion erleben`,
      downloadAstralAndAskIts: "Laden Sie Astral herunter, verbinden Sie Ihren Coding-Agenten und sehen Sie ihm in Ihren Tabs bei der Arbeit zu.",
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          title: "Echte Tabs",
          body: "Astral ist ein Desktop-Browser auf Basis von Tauri und Solid.js. Seiten laden in echten Tabs, und was ein Agent dort tut, sehen Sie.",
        },
        {
          title: "Ihr Agent verbindet sich per MCP",
          body: "Claude Code, Cursor, VS Code oder jeder MCP-Client steuert die Tabs, die Sie mit ihm teilen, innerhalb der von Ihnen gewählten Berechtigungen, und jeder Aufruf landet in einem Audit-Log.",
        },
        {
          title: "Browse-Modus im Chat",
          body: "Mit aktiviertem Browse kann der Astral-Chat mit Ihrem eigenen Modellschlüssel einen Tab öffnen, lesen und darin klicken. Vor dem Absenden, Bezahlen oder Löschen fragt er nach.",
        },
      ],
      list2: [
        {
          label: `Was ist UADP?`,
        },
        {
          label: `Astral vs. Chrome`,
        },
        {
          label: `Astral vs. Arc`,
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Agenten sollen dort arbeiten, wo Sie sie sehen können.",
        body: "Einer versteckten Automatisierungssitzung ist schwer zu vertrauen. Ein Agent soll in einem echten Tab handeln, mit sichtbaren Schritten, von Ihnen gesetzten Berechtigungen und einem Stopp-Knopf in Reichweite.",
      },
      {
        title: `Agenten sollten nicht scrapen, was sich abfragen ließe.`,
        body: `HTML zu scrapen, um Daten zu gewinnen, ist, als läse man jemandem die ganze Zeitung vor, der nur eine einzige Tatsache wollte. Wenn ein Dienst strukturierte Daten bereitstellen kann, muss er es tun. UADP ist dieser Vertrag.`,
      },
      {
        title: "Geheimnisse bleiben außerhalb des Modells.",
        body: "Zugangsdaten gehören in den Schlüsselbund des Betriebssystems. Astral tippt eine gespeicherte Zugangsdaten-Angabe selbst ein und maskiert sie in jedem Ergebnis, sodass der Agent einen Login nutzen kann, ohne ihn je zu lesen.",
      },
      {
        title: `Agenten brauchen Hinweise, keine Vermutungen.`,
        body: `ai_hints ist ein erstklassiges UADP-Feld: maschinenlesbare Hinweise, geschrieben von Dienstentwicklern für die Agenten, die ihre Daten nutzen. Was ist veraltet? Welche Aktionen sind üblich? Was soll der Agent priorisieren? Das sind Anliegen auf Protokollebene, keine nachträglichen Einfälle.`,
      },
      {
        title: `Offene Protokolle schlagen geschlossene Gärten.`,
        body: `Das Web hat gewonnen, weil HTTP und HTML offen waren. E-Mail hat sich durchgesetzt, weil SMTP offen war. UADP ist offen. Jeder Dienst kann es implementieren, jeder Agent kann es nutzen, jeder Entwickler kann es erweitern. Ein geschlossenes Protokoll für den agentischen Datenzugriff würde jeden Fehler der Plattform-Ära wiederholen.`,
      },
    ],
    articleJsonLd: {
      headline: `Das Manifest des agentischen Webs`,
      description: "Fünf Thesen dazu, wie KI-Agenten mit dem Web arbeiten sollten: in sichtbaren Tabs, auf strukturierten Daten, mit Geheimnissen außerhalb des Modells.",
      author: {
        name: `PerseuSoft`,
      },
      publisher: {
        name: `PerseuSoft`,
      },
    },
    t: {
      theAgenticWebManifestoAstral: `Das Manifest des agentischen Webs — Astral`,
      nineThesesOnWhyThe: "Fünf Thesen dazu, wie KI-Agenten mit dem Web arbeiten sollten: in sichtbaren Tabs, auf strukturierten Daten, mit Geheimnissen außerhalb des Modells.",
      published20260417Perseusoft: `<span class="@c5"></span> Veröffentlicht am 17.04.2026 &middot; PerseuSoft`,
      the: `Das`,
      agenticWebManifesto: `<span class="@c6"> Manifest des agentischen </span> <br />Webs`,
      theWebWasDesignedFor: `Das Web wurde für Menschen entworfen, die HTML lesen. Agenten verdienen Besseres.`,
      theseArenTPredictionsThey: `Das sind keine Prognosen. Es sind die Designvorgaben, um die herum wir Astral heute bauen. Das agentische Web ist kein Feature eines fernen Zukunftsbrowsers, sondern eine andere Art von Software, auf anderen Annahmen gebaut, mit einem anderen Protokoll als Fundament.`,
      ifYouThinkTheseConstraints: `Wenn Sie diese Vorgaben für richtig halten, lesen Sie die <a href="/uadp" class="@c4">UADP-Protokollspezifikation</a>, <a href="/#download" class="@c7">laden Sie Astral herunter</a> und bauen Sie darauf auf. Das Protokoll ist offen.`,
      perseusoftApril2026: `&mdash; PerseuSoft, April 2026`,
      readyToBrowseDifferently: `Bereit, anders zu browsen?`,
      astralIsWhereTheManifesto: "In Astral nimmt das Manifest Gestalt an: Agenten arbeiten in Ihren echten Tabs, und Sie behalten die Kontrolle.",
      downloadAstral: `Astral herunterladen`,
      readTheUadpSpec: `UADP-Spezifikation lesen`,
    },
  },
  uadp: {
    faqItems: [
      {
        q: `Was ist UADP?`,
        a: `UADP (Universal Agentic Data Protocol) ist ein offenes Protokoll, mit dem Dienste ihre Daten als strukturiertes JSON statt als HTML bereitstellen. KI-Agenten fragen UADP-Endpunkte direkt ab und erhalten getypte Objekte, mit denen sie arbeiten und handeln können, ganz ohne HTML-Parsing.`,
      },
      {
        q: `Wie funktioniert die Autodiscovery von UADP?`,
        a: `Ein Dienst veröffentlicht unter /.well-known/uadp.json ein Manifest, das seine Endpunkte, unterstützten Schematypen und Authentifizierungsanforderungen beschreibt. Der UADP-Client von Astral holt dieses Manifest beim ersten Kontakt und legt es im Cache ab. Der Agent weiß dann genau, welche Daten der Dienst liefern kann.`,
      },
      {
        q: "Ist die UADP-Spezifikation öffentlich?",
        a: "Ja. Die UADP-Spezifikation ist auf GitHub unter der MIT-Lizenz veröffentlicht, sodass jeder Dienst sie ohne Lizenzgebühren umsetzen kann. Astral selbst ist ein kostenloser Download, sein Quellcode ist nicht öffentlich.",
      },
    ],
    serviceCategories: [
      {
        name: `Soziales`,
      },
      {
        name: `Finanzen`,
      },
      {
        name: `Handel`,
      },
      {
        name: `Kalender`,
      },
      {
        name: `Messaging`,
      },
      {
        name: `Inhalte`,
      },
      {
        name: `Musik`,
      },
      {
        name: `Karten`,
      },
      {
        name: `Essen`,
      },
      {
        name: `E-Mail`,
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: `UADP — Universal Agentic Data Protocol`,
      uadpIsTheOpenProtocol: "UADP ist das offene Protokoll, mit dem KI-Agenten Dienstdaten als strukturiertes JSON statt HTML lesen: Autodiscovery und ein Schema-Register.",
      openProtocolAgentReadableWeb: `<span class="@c8"></span> Offenes Protokoll &middot; Für Agenten lesbares Web`,
      uadp: `UADP`,
      universalAgenticDataProtocol: `Universal Agentic Data Protocol`,
      aProtocolThatGivesAi: `Ein Protokoll, das KI-Agenten direkten, strukturierten Zugriff auf Dienstdaten gibt: kein HTML-Scraping, keine Browser-Automatisierung, kein Raten. Nur getyptes JSON, mit dem Agenten arbeiten können.`,
      viewOnGithub: `Auf GitHub ansehen`,
      whatIsAnAgenticBrowser: `Was ist ein Agenten-Browser? &rarr;`,
      theProblemWithHtmlFor: `Das Problem mit HTML für Agenten`,
      everyWebsiteOnTheInternet: `Jede Website im Internet wurde für menschliche Augen gebaut. Die Daten, die Sie wirklich interessieren, etwa Ihr Kontostand, Ihr Posteingang oder der Status Ihrer Bestellung, stecken in HTML-Templates, React-Komponenten und JavaScript, das nur in einer Browser-Laufzeit läuft. Agenten können nichts davon effizient nutzen.`,
      theCurrentStateOfThe: `Der aktuelle Stand der Technik ist Browser-Automatisierung: Agenten starten eine Chromium-Instanz, rufen eine URL auf, warten, bis JavaScript gerendert hat, parsen das DOM und hoffen, dass sich das Layout seit der letzten Aktualisierung des Adapters nicht geändert hat. Das ist langsam, brüchig und scheitert stillschweigend.`,
      uadpSolvesThisAtThe: `UADP löst das auf Protokollebene. Statt dass Agenten Seiten lesen, stellen Dienste Daten bereit. Statt zu scrapen, fragen Agenten ab. Statt layoutabhängigem Parsing erhalten Agenten getypte Schema-Objekte.`,
      uadpIn60Seconds: `UADP in 60 Sekunden`,
      whatTheProtocolDefines: `Was das Protokoll definiert`,
      autodiscoveryWellKnownUadpJson: `Autodiscovery — <code class="@c9">/.well-known/uadp.json</code>`,
      anyServiceThatSupportsUadp: `Jeder Dienst, der UADP unterstützt, veröffentlicht ein Manifest an einem festgelegten Pfad. Astral holt es beim ersten Kontakt. Keine manuelle Konfiguration nötig.`,
      schemaRegistry10Categories52: `Schema-Registry — 10 Kategorien, 52 Typen`,
      everyUadpObjectCarriesGuaranteed: `Jedes UADP-Objekt trägt garantierte Basisfelder: <code class="@c10">uadp_type</code>, <code class="@c10">id</code>, <code class="@c10">ts</code>, <code class="@c10">label</code>, <code class="@c10">ext</code>. Dienstspezifische Felder liegen in <code class="@c10">ext.*</code>-Namensräumen.`,
      aiHintsContextForAgents: `ai_hints — Kontext für Agenten, nicht für Benutzer`,
      uadpManifestsAndResponsesInclude: `UADP-Manifeste und -Antworten enthalten ein Feld <code class="@c10">ai_hints</code>: frei formulierte Hinweise für den Agenten, die dem Benutzer nicht angezeigt werden. Hinweise beschreiben, wie zu paginieren ist, welche Aktionen üblich sind, welche Daten veraltet sind und was der Agent priorisieren soll.`,
      whyAgentsNeedAProtocol: `Warum Agenten ein Protokoll brauchen`,
      theHistoryOfTheWeb: `Die Geschichte des Webs ist eine Geschichte von Protokollen: HTTP für den Transport, HTML für Dokumente, CSS für den Stil. Jedes Protokoll löste ein Koordinationsproblem, indem es Publishern und Browsern einen gemeinsamen Vertrag gab, damit jede Seite sich unabhängig weiterentwickeln konnte.`,
      theAgenticWebNeedsThe: `Das agentische Web braucht dasselbe. Ohne UADP baut jedes KI-Agenten-Team für jeden Dienst eine eigene Scraping-Schicht, und diese Schichten brechen jedes Mal, wenn ein Dienst sein Layout ändert. Mit UADP stellen Dienste eine stabile API bereit, Agenten nutzen ein getyptes Schema, und beide Seiten können sich unabhängig weiterentwickeln.`,
      thisIsTheSameBet: `Das ist dieselbe Wette, die das Web 1994 eingegangen ist: das Protokoll standardisieren und das Ökosystem darauf wachsen lassen. UADP ist diese Wette für Agenten. Entdecken Sie Spezifikation und Implementierung unter <a href="https://github.com/joseespana/uadp-protocol" target="_blank" rel="noopener" class="@c4">github.com/joseespana/uadp-protocol</a>.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      relatedPages: `Verwandte Seiten`,
      talkToAnAgentThat: "Spezifikation lesen, dann Astral ausprobieren",
      astralSAgentWorksOn: "Astral enthält einen UADP-Client, der Dienst-Manifeste entdeckt und deren Schema-Typen liest. Lesen Sie die Spezifikation und laden Sie dann den Browser herunter.",
      downloadAstral: `Astral herunterladen`,
      readTheSpec: `Spezifikation lesen`,
    },
    data: {
      list1: [
        {
          title: `Autodiscovery`,
          body: `Ein Dienst veröffentlicht /.well-known/uadp.json. Astral findet es, parst das Manifest und weiß, welche Daten verfügbar sind, bevor der Agent überhaupt etwas fragt.`,
        },
        {
          title: `Getyptes Schema`,
          body: `52 kanonische Typen in 10 Kategorien. Jede uadp:transaction hat dieselben garantierten Felder. Agenten passen sich nicht pro Dienst an, sondern lesen das Schema.`,
        },
      ],
      list2: [
        {
          label: `Was ist ein Agenten-Browser?`,
        },
        {
          label: `Das Manifest des agentischen Webs`,
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: `Seite nicht gefunden | Astral`,
      thisPageDoesNotExist: `Diese Seite existiert nicht.`,
      nothingHere: `Hier ist nichts.`,
      thePageYouAskedFor: `Die gesuchte Seite existiert nicht oder wurde verschoben.`,
      backToTheHomePage: `Zurück zur Startseite`,
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Ist Astral ein Ersatz für Arc?`,
          acceptedAnswer: {
            text: "Nicht direkt. Arc hat neu gedacht, wie Menschen browsen; Astral ist darauf gebaut, dass KI-Agenten und Sie in denselben echten Tabs arbeiten. Sie können beide nebeneinander nutzen.",
          },
        },
        {
          name: `Kann ich Astral neben Arc nutzen?`,
          acceptedAnswer: {
            text: "Ja. Astral ist eine native Tauri-2-Desktop-Anwendung und läuft neben Arc, Chrome oder jedem anderen Browser. Nutzen Sie Arc für Spaces und die Befehlsleiste; nutzen Sie Astral, wenn ein KI-Agent in Ihren Tabs arbeiten soll.",
          },
        },
        {
          name: `Hat Astral eine visuelle Browsing-Oberfläche wie Arc?`,
          acceptedAnswer: {
            text: "Ja. Astral hat echte Tabs und zeigt gewöhnliche Webseiten an, dazu ein Chat-Panel, Lesezeichen und eine DevTools-Schublade. Arcs Spaces oder Easels gibt es nicht.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: `Astral vs. Arc: Die agentische Alternative zum Arc-Browser`,
      arcReimaginedBrowsingForHumans: "Arc hat das Browsen für Menschen neu gedacht. Astral ist ein Browser, in dem KI-Agenten in denselben Tabs arbeiten wie Sie. Der Vergleich.",
      breadcrumb: `Brotkrumennavigation`,
      astral: `Astral`,
      vsArc: `vs. Arc`,
      comparisonAgenticBrowserVsArc: `<span class="@c8"></span> Vergleich &middot; Agenten-Browser vs. Arc`,
      astralVsArcTheAgentic2: `Astral vs. Arc:<br /> <span class="@c6"> Die agentische Alternative zum Arc-Browser </span>`,
      arcIsGenuinelyBeautifulThe: `Arc ist wirklich schön. The Browser Company hat einen neuen Maßstab dafür gesetzt, wie ein Browser aussehen und sich anfühlen kann: Spaces, Easels, Little Arc, Befehlsleiste. Es ist die durchdachteste Browser-UX seit Jahren, und das meinen wir aufrichtig.`,
      astralIsTheNextStep: "Astral stellt eine andere Frage: Was wäre, wenn Ihr KI-Agent in denselben echten Tabs arbeitet wie Sie? Coding-Agenten verbinden sich über MCP und Sie sehen jede Aktion, und Dienste können ihre Daten über das offene <a href=\"/uadp\" class=\"@c3\">UADP-Protokoll</a> gegenüber Agenten beschreiben. Lesen Sie, was ein <a href=\"/agentic-browser\" class=\"@c3\">Agenten-Browser</a> ist.",
      sideBySideAgenticAlternative: `Im direkten Vergleich: Agentische Alternative vs. Arc-Browser`,
      dimension: `Dimension`,
      agentic: `(agentisch)`,
      arc: `Arc`,
      ifYouLovedArcYou: `Wenn Sie Arc geliebt haben, werden Sie Astral lieben`,
      arcUsersTendToShare: `Arc-Nutzer teilen meist eine bestimmte Einstellung: Sie wollen, dass ihr Computer intelligent arbeitet und nicht nur Seiten darstellt. Astral führt diesen Instinkt konsequent zu Ende.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      whatIsAnAgenticBrowser: `Was ist ein Agenten-Browser?`,
      aboutUadp: `Über UADP`,
      astralVsChrome: `Astral vs. Chrome`,
      astralVsDia: `Astral vs. Dia`,
      takeTheNextStepBeyond: `Gehen Sie den nächsten Schritt über Arc hinaus`,
      downloadAstralAndSeeWhat: "Laden Sie Astral herunter und erleben Sie, wie es ist, Ihre Tabs mit einem KI-Agenten zu teilen.",
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          feature: `Philosophie`,
          astral: "Ein Browser, den Sie mit KI-Agenten teilen: echte Tabs, mit einem Agenten, der neben Ihnen arbeitet",
          arc: `Schönes Browsen: neu gedachte Tabs, Spaces und Befehlsleiste`,
        },
        {
          feature: `Tabs`,
          astral: "Echte Tabs; Ihr Agent arbeitet in den Tabs, die Sie mit ihm teilen",
          arc: `Spaces, angeheftete Tabs und Auto-Archivierung`,
        },
        {
          feature: `KI-Integration`,
          astral: "Agenten verbinden sich über MCP und arbeiten in echten Tabs; der Browse-Modus des Chats nutzt Ihren eigenen Modellschlüssel",
          arc: `KI-Funktionen von Arc Max (Zusammenfassungen, Fragenbeantwortung) als Zusätze`,
        },
        {
          feature: `Datenschutz`,
          astral: "Local-first: Lesezeichen und Passwörter auf Ihrem Gerät, Geheimnisse im Schlüsselbund des Systems",
          arc: `In der Cloud synchronisiert über Server von The Browser Company`,
        },
        {
          feature: `Offenes Protokoll`,
          astral: `Ja: UADP ist eine offene Spezifikation, die jeder implementieren kann`,
          arc: `Kein offenes Protokoll; proprietäre Sync- und KI-Schicht`,
        },
      ],
      list2: [
        {
          title: `Sie wollen, dass KI mehr leistet`,
          body: "Arc Max ergänzt einen Browser um KI-Funktionen. In Astral verbindet sich Ihr eigener Coding-Agent mit dem Browser und arbeitet in denselben Tabs, die Sie sehen.",
        },
        {
          title: `Ihnen ist Datenschutz wichtig`,
          body: "Falls Arcs Cloud-Sync sich je wie ein Kompromiss anfühlte: Astral hält Lesezeichen und Passwörter auf Ihrem Gerät und Geheimnisse im Schlüsselbund des Systems.",
        },
      ],
      list3: [
        {
          q: `Ist Astral ein Ersatz für Arc?`,
          a: "Nicht direkt. Arc hat neu gedacht, wie Menschen browsen; Astral ist darauf gebaut, dass KI-Agenten und Sie in denselben echten Tabs arbeiten. Sie können beide nebeneinander nutzen.",
        },
        {
          q: `Kann ich Astral neben Arc nutzen?`,
          a: "Ja. Astral ist eine native Tauri-2-Desktop-Anwendung und läuft neben Arc, Chrome oder jedem anderen Browser. Nutzen Sie Arc für Spaces und die Befehlsleiste; nutzen Sie Astral, wenn ein KI-Agent in Ihren Tabs arbeiten soll.",
        },
        {
          q: `Hat Astral eine visuelle Browsing-Oberfläche wie Arc?`,
          a: "Ja. Astral hat echte Tabs und zeigt gewöhnliche Webseiten an, dazu ein Chat-Panel, Lesezeichen und eine DevTools-Schublade. Arcs Spaces oder Easels gibt es nicht.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Ersetzt Astral Chrome?`,
          acceptedAnswer: {
            text: "Nicht vollständig, zumindest noch nicht. Chrome hat ein reiches Erweiterungs-Ökosystem und ist der Browser, gegen den die meisten Websites getestet werden. Astral ist ein ergänzender Browser für die Arbeit mit KI-Agenten: Web-Apps mit einem Coding-Agenten bauen und testen und mit der aktuellen Seite chatten.",
          },
        },
        {
          name: `Kann ich Astral und Chrome gleichzeitig nutzen?`,
          acceptedAnswer: {
            text: "Selbstverständlich. Astral läuft als native Desktop-App (Tauri 2) neben jedem Browser, den Sie bereits haben. Nutzen Sie Chrome für Erweiterungen und Ihre Alltagskonten; nutzen Sie Astral, wenn ein Coding-Agent Ihre App in einem Tab steuern und testen soll, den Sie beobachten können.",
          },
        },
        {
          name: `Unterstützt Astral Chrome-Erweiterungen?`,
          acceptedAnswer: {
            text: "Nein — Astral führt keine Chrome-Erweiterungen aus. Funktionen kommen stattdessen über Plugins für lokale Apps hinzu. Wenn Sie auf eine bestimmte Erweiterung angewiesen sind, nutzen Sie dafür weiter Chrome.",
          },
        },
        {
          name: `Ist Astral für Windows, Mac und Linux verfügbar?`,
          acceptedAnswer: {
            text: "Ja. Astral ist mit Tauri 2 gebaut und zielt mit einer einzigen Codebasis auf macOS, Windows und Linux. Die Desktop-Installer sind in der Pre-Alpha, und Windows wurde noch nicht auf einer echten Maschine verifiziert.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral vs. Chrome: Agenten-Browser gegen klassischen Browser",
      chromeRendersPagesForHumans: "Chrome zeigt Seiten für Menschen an. Astral lässt KI-Agenten in denselben echten Tabs arbeiten wie Sie. Der Vergleich: wann gewinnt welcher?",
      breadcrumb: `Brotkrumennavigation`,
      astral: `Astral`,
      vsChrome: `vs. Chrome`,
      comparisonAgenticBrowserVsChrome: `<span class="@c1"></span> Vergleich &middot; Agenten-Browser vs. Chrome`,
      astralVsChromeWhyAn2: `Astral vs. Chrome:<br /> <span class="@c6"> Warum ein Agenten-Browser einen klassischen schlägt </span>`,
      chromeIsAMasterpieceOf: "Chrome ist ein Meisterwerk der Rendering-Engine-Technik: Es verwandelt rohes HTML in Pixel für menschliche Augen. Astral ist ein anderer Browser: echte Tabs, die Sie und Ihre KI-Agenten teilen. Coding-Agenten verbinden sich über MCP und arbeiten in den Tabs, die Sie sehen, und Dienste können ihre Daten über das offene <a href=\"/uadp\" class=\"@c3\">UADP-Protokoll</a> gegenüber Agenten beschreiben.",
      theAgenticBrowserVsChrome: "In der Debatte Agenten-Browser gegen Chrome geht es nicht darum, wer eine Seite schneller rendert, sondern darum, ob Ihr Agent in einer versteckten Automatisierungssitzung arbeitet oder in denselben Tabs, die Sie sehen.",
      sideBySideAgenticBrowser: `Im direkten Vergleich: Agenten-Browser vs. Chrome`,
      feature: `Funktion`,
      agenticBrowser: `(Agenten-Browser)`,
      chrome: `Chrome`,
      whenChromeStillWins: `Wann Chrome weiterhin gewinnt`,
      astralIsComplementaryToChrome: `Astral ergänzt Chrome und ist kein Drop-in-Ersatz. Seien wir ehrlich über die Grenzen.`,
      whenAstralWins: `Wann Astral gewinnt`,
      agenticWorkflowsWhereYouWant: "Web-Apps gemeinsam mit einem Coding-Agenten bauen und prüfen.",
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      whatIsAnAgenticBrowser: `Was ist ein Agenten-Browser?`,
      aboutUadp: `Über UADP`,
      astralVsArc: `Astral vs. Arc`,
      astralVsDia: `Astral vs. Dia`,
      readyToBrowseWithAn: `Bereit, mit einem Agenten zu browsen?`,
      downloadAstralTalkToAn: "Laden Sie Astral herunter, verbinden Sie Ihren Coding-Agenten und überzeugen Sie sich selbst vom Unterschied.",
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          feature: `Hauptoberfläche`,
          astral: "Echte Tabs, dazu ein Chat, der für Sie browsen kann, und ein MCP-Server für Ihren Coding-Agenten",
          chrome: `Visuell: klicken, scrollen, tippen auf Webseiten`,
        },
        {
          feature: `Datenzugriff`,
          astral: "Zeigt gewöhnliche Webseiten an; Dienste, die UADP veröffentlichen, können zusätzlich strukturiertes JSON liefern",
          chrome: `Rendert HTML; keine strukturierte Datenschicht`,
        },
        {
          feature: `Datenschutzmodell`,
          astral: "Local-first: Lesezeichen und Passwörter auf Ihrem Gerät, Geheimnisse im Schlüsselbund des Systems",
          chrome: `Cloud-synchronisiertes Profil, Cookies, Tracking durch Dritte`,
        },
        {
          feature: `Erweiterungen`,
          astral: "Plugins für lokale Apps; Chrome-Erweiterungen werden nicht unterstützt",
          chrome: `Umfangreiches Erweiterungs-Ökosystem (Manifest V3)`,
        },
        {
          feature: `KI-Integration`,
          astral: "Agentenbereit: ein MCP-Server und ein Browse-Modus im Chat",
          chrome: `KI als Zusatz (Gemini Nano, optional)`,
        },
        {
          feature: `Funktioniert mit Ihrem Agenten`,
          astral: `Ja: durchgängig für agentengesteuerte Abläufe gebaut`,
          chrome: `Teilweise: Agenten können über CDP steuern, nicht nativ`,
        },
      ],
      list2: [
        {
          title: "Chrome-Erweiterungen",
          body: "Astral führt keine Chrome-Erweiterungen aus. Wenn Sie auf eine angewiesen sind, nutzen Sie dafür weiter Chrome.",
        },
        {
          title: "Streaming mit DRM",
          body: "Dienste, die Widevine-DRM benötigen, lassen sich in Astral nicht abspielen. Nutzen Sie dafür Chrome.",
        },
        {
          title: `DevTools & Webentwicklung`,
          body: `Die Chrome DevTools bleiben der Goldstandard für Frontend-Debugging. Wenn Sie eine Webseite bauen oder untersuchen, ist Chrome das richtige Werkzeug.`,
        },
      ],
      list3: [
        {
          title: "Mit einem Coding-Agenten bauen",
          body: "Verbinden Sie Claude Code, Cursor oder VS Code über MCP. Der Agent steuert den Tab vor Ihnen, während Sie zusehen.",
        },
        {
          title: "Den Test behalten",
          body: "Machen Sie einen funktionierenden Ablauf zu einem gespeicherten Test mit Schrittberichten und Screenshots und spielen Sie ihn in der CI mit astral-test erneut ab.",
        },
        {
          title: "Gemeinsam debuggen",
          body: "Netzwerk, Konsole, eine Error Inbox und Seitenperformance, geteilt mit Ihrem Agenten.",
        },
      ],
      list4: [
        {
          q: `Ersetzt Astral Chrome?`,
          a: "Nicht vollständig, zumindest noch nicht. Chrome hat ein reiches Erweiterungs-Ökosystem und ist der Browser, gegen den die meisten Websites getestet werden. Astral ist ein ergänzender Browser für die Arbeit mit KI-Agenten: Web-Apps mit einem Coding-Agenten bauen und testen und mit der aktuellen Seite chatten.",
        },
        {
          q: `Kann ich Astral und Chrome gleichzeitig nutzen?`,
          a: "Selbstverständlich. Astral läuft als native Desktop-App (Tauri 2) neben jedem Browser, den Sie bereits haben. Nutzen Sie Chrome für Erweiterungen und Ihre Alltagskonten; nutzen Sie Astral, wenn ein Coding-Agent Ihre App in einem Tab steuern und testen soll, den Sie beobachten können.",
        },
        {
          q: `Unterstützt Astral Chrome-Erweiterungen?`,
          a: "Nein — Astral führt keine Chrome-Erweiterungen aus. Funktionen kommen stattdessen über Plugins für lokale Apps hinzu. Wenn Sie auf eine bestimmte Erweiterung angewiesen sind, nutzen Sie dafür weiter Chrome.",
        },
        {
          q: `Ist Astral für Windows, Mac und Linux verfügbar?`,
          a: "Ja. Astral ist mit Tauri 2 gebaut und zielt mit einer einzigen Codebasis auf macOS, Windows und Linux. Die Desktop-Installer sind in der Pre-Alpha, und Windows wurde noch nicht auf einer echten Maschine verifiziert.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Wie unterscheidet sich Astral von Dia?`,
          acceptedAnswer: {
            text: "Beide stellen KI ins Zentrum des Browsererlebnisses. Astral lässt externe Agenten wie Claude Code sich über MCP verbinden und in denselben Tabs arbeiten, die Sie sehen, und folgt UADP, einem offenen Protokoll für strukturierte Daten. Zugangsdaten bleiben im Schlüsselbund des Systems. Dia legt mit einem proprietären Ansatz eine KI-Schicht um einen herkömmlichen Browser.",
          },
        },
        {
          name: `Ist Astral quelloffen?`,
          acceptedAnswer: {
            text: `Nein. Astral ist ein kostenloser Download, aber der Quellcode ist nicht öffentlich. Offen ist das Protokoll: Die UADP-Spezifikation ist auf GitHub unter der MIT-Lizenz veröffentlicht, sodass jeder Dienst sie implementieren und jeder Agent sie nutzen kann. Wir sind überzeugt, dass offene Protokolle für ein agentisches Web unverzichtbar sind.`,
          },
        },
        {
          name: `Was bedeutet Local-first bei Astral?`,
          acceptedAnswer: {
            text: "Local-first bedeutet: Ihre Lesezeichen, Passwörter und gespeicherten Tests liegen auf Ihrem Gerät, und Geheimnisse wie Zugangsdaten und Ihre eigenen Modellschlüssel bleiben im Schlüsselbund des Betriebssystems. Astral synchronisiert noch nicht zwischen Geräten.",
          },
        },
        {
          name: `Kann Astral auf Dienste zugreifen, die UADP nicht unterstützen?`,
          acceptedAnswer: {
            text: "Ja. Astral zeigt gewöhnliche Webseiten in echten Tabs an, Sie können also jede Seite besuchen. Dienste, die UADP sprechen, liefern zusätzlich strukturierte Daten, die Agenten direkt lesen.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral vs. Dia: Agenten-Browser mit offenem Protokoll",
      diaIsTheBrowserCompany: "Dia ist der KI-Browser von The Browser Company. Astral ist ein Local-first-Browser, in dem KI-Agenten in Ihren echten Tabs arbeiten. Der Vergleich.",
      breadcrumb: `Brotkrumennavigation`,
      astral: `Astral`,
      vsDia: `vs. Dia`,
      comparisonAstralVsDiaBrowser: `<span class="@c1"></span> Vergleich &middot; Astral vs. Dia-Browser`,
      astralVsDiaAnOpen2: `Astral vs. Dia:<br /> <span class="@c6"> Eine Agenten-Browser-Alternative mit offenem Protokoll </span>`,
      diaIsTheBrowserCompany2: `Dia ist die Antwort von The Browser Company auf den KI-Browser-Moment, und eine interessante. Das Erbe von Arc zu nehmen und eine KI-native Erfahrung auf eine Browser-Engine zu setzen, ist ein vernünftiger Ansatz. Wir respektieren den Anspruch.`,
      astralStartsFromADifferent: "Astral geht von einer anderen Prämisse aus: Ihr KI-Agent soll in denselben echten Tabs arbeiten wie Sie, unter Ihren Augen. Coding-Agenten verbinden sich über MCP, und Dienste können ihre Daten über ein offenes Protokoll namens <a href=\"/uadp\" class=\"@c3\">UADP</a> gegenüber Agenten beschreiben. Local-first und gebaut für das <a href=\"/agentic-browser\" class=\"@c3\">agentische Web</a>.",
      astralVsDiaOpenProtocol: `Astral vs. Dia: offenes Protokoll trifft KI-Browser`,
      dimension: `Dimension`,
      openProtocolLocalFirst: `(offenes Protokoll, Local-first)`,
      dia: `Dia`,
      whatMakesAstralDifferent: `Was Astral anders macht`,
      threeArchitecturalDecisionsSetAstral: `Drei Architekturentscheidungen unterscheiden Astral von jedem KI-Browser-Ansatz.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      whatIsAnAgenticBrowser: `Was ist ein Agenten-Browser?`,
      aboutUadp: `Über UADP`,
      astralVsChrome: `Astral vs. Chrome`,
      astralVsArc: `Astral vs. Arc`,
      tryTheOpenProtocolAgentic: `Probieren Sie die agentische Alternative mit offenem Protokoll`,
      experienceWhatLocalFirstOpen: "Probieren Sie Local-first-Browsing, bei dem Ihr KI-Agent in denselben Tabs arbeitet wie Sie. Kostenloser Download, kein Konto nötig.",
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          feature: `Modell`,
          astral: "Echte Browser-Tabs, per MCP mit KI-Agenten geteilt",
          dia: `KI-erweiterter Browser: Browser-Engine mit einer KI-Schicht obendrauf`,
        },
        {
          feature: `Protokoll`,
          astral: `Offenes UADP: strukturiertes JSON, Autodiscovery über /.well-known/uadp.json`,
          dia: `Proprietäre KI-Schicht über Standard-HTTP / HTML`,
        },
        {
          feature: `Datenschutz / Local-first`,
          astral: "Local-first: Lesezeichen und Passwörter in einer lokalen Datenbank, Geheimnisse im Schlüsselbund des Systems",
          dia: `Cloud-gestützte KI-Funktionen; Daten werden serverseitig verarbeitet`,
        },
        {
          feature: "Agentenzugriff",
          astral: "Ein MCP-Server: Claude Code, Cursor, VS Code oder jeder MCP-Client steuert Tabs und führt Tests aus",
          dia: "Eine KI-Seitenleiste im Browser",
        },
        {
          feature: `Offenes Protokoll`,
          astral: `UADP-Spezifikation auf GitHub veröffentlicht (MIT); die Astral-App ist ein kostenloser Download`,
          dia: `Proprietäres Produkt; keine veröffentlichte Protokollspezifikation`,
        },
      ],
      list2: [
        {
          title: `Offenes UADP-Protokoll`,
          body: `UADP ist kein Produkt, sondern eine Spezifikation. Dienste veröffentlichen ein Manifest unter /.well-known/uadp.json, Agenten entdecken es automatisch, und die Daten kommen als strukturierte JSON-Schematypen zurück. Kein HTML-Parsing, kein fragiles Scraping. Jeder Entwickler kann UADP implementieren.`,
          link: {
            label: `Spezifikation lesen`,
          },
        },
        {
          title: "Agenten in Ihren echten Tabs",
          body: "Verbinden Sie Claude Code, Cursor, VS Code oder jeden MCP-Client. Der Agent steuert den Tab, den Sie ansehen, innerhalb Ihrer Berechtigungen, und jeder Aufruf wird protokolliert.",
        },
        {
          title: "Geheimnisse bleiben lokal",
          body: "Zugangsdaten und Ihre eigenen Modellschlüssel liegen im Schlüsselbund des Betriebssystems. Tests nennen nur den Namen einer Zugangsdaten-Angabe und Astral tippt sie ein, der Agent sieht sie also nie.",
        },
      ],
      list3: [
        {
          q: `Wie unterscheidet sich Astral von Dia?`,
          a: "Beide stellen KI ins Zentrum des Browsererlebnisses. Astral lässt externe Agenten wie Claude Code sich über MCP verbinden und in denselben Tabs arbeiten, die Sie sehen, und folgt UADP, einem offenen Protokoll für strukturierte Daten. Zugangsdaten bleiben im Schlüsselbund des Systems. Dia legt mit einem proprietären Ansatz eine KI-Schicht um einen herkömmlichen Browser.",
        },
        {
          q: `Ist Astral quelloffen?`,
          a: `Nein. Astral ist ein kostenloser Download, aber der Quellcode ist nicht öffentlich. Offen ist das Protokoll: Die UADP-Spezifikation ist auf GitHub unter der MIT-Lizenz veröffentlicht, sodass jeder Dienst sie implementieren und jeder Agent sie nutzen kann. Wir sind überzeugt, dass offene Protokolle für ein agentisches Web unverzichtbar sind.`,
        },
        {
          q: `Was bedeutet Local-first bei Astral?`,
          a: "Local-first bedeutet: Ihre Lesezeichen, Passwörter und gespeicherten Tests liegen auf Ihrem Gerät, und Geheimnisse wie Zugangsdaten und Ihre eigenen Modellschlüssel bleiben im Schlüsselbund des Betriebssystems. Astral synchronisiert noch nicht zwischen Geräten.",
        },
        {
          q: `Kann Astral auf Dienste zugreifen, die UADP nicht unterstützen?`,
          a: "Ja. Astral zeigt gewöhnliche Webseiten in echten Tabs an, Sie können also jede Seite besuchen. Dienste, die UADP sprechen, liefern zusätzlich strukturierte Daten, die Agenten direkt lesen.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: `Ihr Agent, Ihre Tabs`,
        body: `Verbinden Sie Claude Code, Cursor, VS Code oder jeden MCP-Client mit einem Klick. Agenten lesen kompakte Seiten-Snapshots und klicken, tippen und navigieren in den echten Tabs, die Sie sehen, als vertrauenswürdige native Eingabe.`,
      },
      {
        title: `Testläufe mit Nachweisen`,
        body: `astral.test, step und expect erzeugen pro Schritt einen Bericht: Screenshots mit eingezeichnetem Klick, Netzwerk- und Konsolennachweise, Seitenperformance und ein optionales Video des Laufs.`,
      },
      {
        title: `Gespeicherte, reproduzierbare Tests`,
        body: `Tests liegen in .astral/tests in Ihrem Repo, verknüpft mit dem Ticket, das sie verifizieren. Der Agent öffnet einen in Astral; Sie drücken ▶ Play und sehen ihm in Zeitlupe zu, pausieren oder gehen Schritt für Schritt vor.`,
      },
      {
        title: `Zugangsdaten bleiben im Schlüsselbund`,
        body: `Skripte verweisen per Namen auf Zugangsdaten. Astral tippt das Geheimnis selbst, nur auf den eigenen Origins des Projekts, und maskiert es in jedem Ergebnis, Bericht und Log. Der Agent sieht es nie.`,
      },
      {
        title: `DevTools gemeinsam mit Ihrem Agenten`,
        body: `Netzwerk, Konsole, eine Error Inbox, die Fehler gruppiert und mit dem Klick verknüpft, der sie ausgelöst hat, und Seitenperformance mit Web Vitals. Sie bleibt über Neuladevorgänge hinweg erhalten, und Agenten lesen dieselben Daten.`,
      },
      {
        title: `Sie behalten die Kontrolle`,
        body: `Legen Sie fest, welche Panels ein Agent sehen darf, schalten Sie Tool-Gruppen ein und aus und verfolgen Sie jeden Aufruf in einem Live-Aktivitäts-Feed und einem Audit-Log.`,
      },
    ],
    t: {
      mcpServerMacosAndLinux: `MCP-Server · macOS und Linux`,
      builtForAgenticDevelopment: `Gebaut für agentische Entwicklung`,
      astralIsAnMcpServer: `Astral ist ein MCP-Server zum Testen der Seiten, die Sie bauen. Ihr Coding-Agent steuert den Tab vor Ihnen, und Sie sehen genau, was er tut.`,
      connectInOneLine: `In einer Zeile verbinden`,
      turnOnDeveloperModeThen: `Aktivieren Sie den Entwicklermodus und nutzen Sie dann die Ein-Klick-Einrichtung unter Settings &rarr; Developer, oder fügen Sie den dort gezeigten Befehl in Ihr Terminal ein.`,
      terminal: `Terminal`,
      commandThatAddsAstralAs: `Befehl, der Astral als MCP-Server zu Claude Code unter macOS hinzufügt`,
      thePathIsWhereMacos: `Der Pfad ist der, unter dem macOS Astral installiert; Settings zeigt den genauen Befehl für Ihre Installation. Der Entwicklermodus ist auf macOS und Linux verifiziert und für Windows implementiert, aber noch nicht verifiziert. Cursor, VS Code, Claude Desktop und Windsurf erhalten dieselbe Ein-Klick-Einrichtung.`,
      aTestYourAgentCan: `Ein Test, den Ihr Agent schreiben kann, und den Sie wiedergeben können`,
      checkoutAstralJs: `checkout.astral.js`,
      credentialShopDemoIsA: `<code class="@c11">credential: 'shop.demo'</code> ist ein Name aus <code class="@c11">.astral/config.json</code>; das Passwort selbst stammt aus dem Schlüsselbund des Betriebssystems und erscheint als ••••••.`,
    },
  },
  bookmarks: {
    points: [
      `☆ in der Adressleiste oder ⌘D / Strg+D speichert die Seite; mit ★ benennen Sie sie um oder verschieben sie in einen Ordner.`,
      `Ein Bereich „Bookmarks“ in der Seitenleiste des Arbeitsbereichs, mit Ordnern und einer Suche, die Groß-/Kleinschreibung und Akzente ignoriert.`,
      `Importe behalten die Ordnerstruktur, überspringen, was Sie schon haben, und schreiben nie in die Dateien des anderen Browsers.`,
      `Exportieren Sie jederzeit alles als Standard-HTML-Datei für Lesezeichen.`,
    ],
    t: {
      localNoAccount: `Lokal · kein Konto`,
      bookmarksThatStayOnYour: `Lesezeichen, die auf Ihrem Gerät bleiben`,
      bringYourBookmarksWithYou: `Nehmen Sie Ihre Lesezeichen mit einem Klick mit. Sie liegen in einer lokalen Datenbank auf Ihrem Rechner: kein Konto, kein Server, nichts verlässt das Gerät.`,
      importFrom: `Importieren aus`,
      completeOnMacosWhereSome: `Vollständig unter macOS, wo die Daten mancher Browser den Vollzugriff auf die Festplatte (oder einen HTML-Export) erfordern; unter Windows und Linux nach bestem Bemühen.`,
      htmlFile: `HTML-Datei`,
    },
  },
  chatBrowse: {
    points: [
      `Aktivieren Sie Browse im Chat-Eingabefeld, und der Chat kann einen Tab öffnen, lesen und durchklicken.`,
      `Jeder Schritt erscheint live im Gespräch, und Stop ist immer einen Klick entfernt.`,
      `Er fragt nach, bevor er etwas absendet, bezahlt oder löscht. Gespeicherte Passwörter erreichen nie das Modell.`,
      `Läuft mit Ihrem eigenen Modellschlüssel: Seiteninhalte gehen nur an den Anbieter, den Sie wählen.`,
    ],
    t: {
      previewBringYourOwnKey: `Vorschau · eigenen Schlüssel mitbringen`,
      aChatThatCanUse: `Ein Chat, der den Browser nutzen kann`,
      noCodingAgentNeededAsk: `Kein Coding-Agent nötig. Bitten Sie den Chat von Astral, etwas nachzuschlagen oder einen Ablauf auf einer Website auszuprobieren, und er arbeitet in einem echten Tab, während Sie zusehen.`,
    },
  },
  devToolsPerf: {
    vitals: [
      {
        name: `TTFB`,
      },
      {
        name: `FCP`,
      },
      {
        name: `LCP`,
      },
      {
        name: `INP`,
      },
      {
        name: `CLS`,
      },
    ],
    points: [
      {
        title: `Gemessen dort, wo die Seite nicht drankommt`,
        body: `Der Collector läuft in einer isolierten Welt, sodass die Seite ihn weder sehen noch fälschen kann. Ladephasen, FCP, LCP samt Element, INP sowie Ressourcen nach Typ und Gewicht, für jedes Dokument, das ein Tab zeigt.`,
      },
      {
        title: `Ehrliche Lücken`,
        body: `Was die Engine nicht messen kann, steht als nicht verfügbar, und was noch nicht passiert ist, als wartend. Nie eine 0.`,
      },
      {
        title: `Ist es langsamer geworden?`,
        body: `Die letzten Ladevorgänge jeder Seite werden aufbewahrt, solange Astral geöffnet ist, jede Metrik wird mit ihrem Median verglichen: besser, gleich oder schlechter.`,
      },
      {
        title: `Dieselben Zahlen für Agent und Bericht`,
        body: `Agenten rufen page_performance auf; Testberichte enthalten für jede Navigation des Laufs eine Performance-Tabelle.`,
      },
      {
        title: `Der Agent kann es Ihnen zeigen`,
        body: `Mit devtools_show öffnet ein Agent die DevTools-Schublade bei Issues, Network, Console oder Performance oder bei den Zeiten einer einzelnen Anfrage, während er erklärt, was er gefunden hat.`,
      },
    ],
    t: {
      devtoolsPerformance: `DevTools · Performance`,
      webVitalsYouAndYour: `Web Vitals, die Sie und Ihr Agent beide lesen`,
      thePerformanceTabOfThe: `Der Tab Performance der DevTools-Schublade bewertet jeden Ladevorgang mit Grün, Gelb oder Rot, erklärt den langsamen Teil in einem Satz und zeichnet die Lade-Zeitleiste.`,
      ratingThresholdsForEachMetric: `Bewertungsschwellen für jede Metrik`,
      metric: `Metrik`,
      good: `Gut`,
      poor: `Schlecht`,
      theWebVitalsThresholdsOn: `Die Schwellenwerte der Web Vitals. Unter macOS und Linux melden die WebKit-Engines weder CLS noch Long Tasks noch JavaScript-Speicher, daher steht dort „nicht verfügbar“.`,
    },
  },
  docsSection: {
    topics: [
      {
        title: `Erste Schritte`,
        text: `Astral installieren, den Entwicklermodus aktivieren und den ersten Aufruf von einem Agenten aus ausführen.`,
      },
      {
        title: `Agent verbinden`,
        text: `Ein Befehl für Claude Code, Codex, VS Code, Cursor, Windsurf und mehr, oder eine manuelle Konfiguration.`,
      },
      {
        title: `Tool-Referenz`,
        text: `Jedes MCP-Tool nach Berechtigungsgruppe, mit dem Typ jedes Parameters. Vom Server selbst erzeugt.`,
      },
      {
        title: `Gespeicherte Tests`,
        text: `Bewahren Sie einen getesteten Ablauf in Ihrem Repository auf, mit Umgebungen und Zugangsdaten im System-Schlüsselbund.`,
      },
      {
        title: `In der CI ausführen`,
        text: `Spielen Sie gespeicherte Tests mit astral-test ab, mit Exit-Codes sowie JUnit- und NDJSON-Ausgabe.`,
      },
    ],
    t: {
      documentation: `Dokumentation`,
      docs: `Dokumentation`,
      fromTheFirstInstallTo: `Von der ersten Installation bis zum Test in der CI: wie Sie Ihren Agenten verbinden, was er aufrufen kann und wie Sie aufbewahren, was er testet.`,
      readTheDocs: `Dokumentation lesen`,
      alsoIn: `Auch in`,
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: `<span class="@c12"></span> Pre-Alpha · v0.2`,
      downloadAstral: `Astral herunterladen`,
      nativeDesktopBuildsForMacos: `Native Desktop-Builds für macOS, Windows und Linux. Kostenloser Download, läuft lokal: Zugangsdaten bleiben im Schlüsselbund Ihres Betriebssystems.`,
      astralDesktop: `Astral Desktop`,
      unsignedBuildInstallAtYour: `Nicht signierter Build · Installation auf eigene Entscheidung`,
      astralIsInPreAlpha: `Astral befindet sich in der Pre-Alpha-Phase und wird <strong class="@c13">ohne Code-Signing-Zertifikate</strong> von Apple oder Microsoft ausgeliefert. macOS Gatekeeper und Windows SmartScreen <strong class="@c13">warnen Sie</strong>, wenn Sie versuchen, das Installationsprogramm zu öffnen. Mit dem Download akzeptieren Sie, dass Sie Software installieren, die nicht von einem Betriebssystemhersteller notarisiert wurde. Wir führen das Signieren ein, sobald das Projekt die Pre-Alpha-Phase verlässt.`,
      howToBypassTheOs: `So umgehen Sie die Warnung des Betriebssystems`,
      macos: `macOS`,
      macosAttachesAComApple: `macOS versieht jede von Ihrem Browser heruntergeladene Datei mit dem Flag <code class="@c14">com.apple.quarantine</code>. Gatekeeper blockiert die App, bis das Flag entfernt ist, selbst wenn Sie in den Systemeinstellungen Apps von überall erlaubt haben.`,
      ifYouAlreadyMovedAstral: `<strong class="@c13">Wenn Sie Astral bereits in Programme verschoben haben</strong> und es sich nicht öffnen lässt („beschädigt“ / „kann nicht überprüft werden“), führen Sie aus:`,
      thenDoubleClickAstralAlternative: `Doppelklicken Sie dann auf Astral. Alternative: Bereinigen Sie die <code class="@c14">.dmg</code>, <em>bevor</em> Sie sie einhängen:`,
      windows: `Windows`,
      whenSmartscreenSaysWindowsProtected: `Wenn SmartScreen <em>„Der Computer wurde durch Windows geschützt“</em> meldet, klicken Sie auf <strong class="@c13">Weitere Informationen</strong> → <strong class="@c13">Trotzdem ausführen</strong>.`,
      linux: `Linux`,
      makeTheAppimageExecutableAnd: `Machen Sie das AppImage ausführbar und starten Sie es:`,
      orInstallTheDebOn: `Oder installieren Sie unter Debian/Ubuntu das <code class="@c14">.deb</code>:`,
      developerToolsAvailability: `Entwicklertools & Verfügbarkeit`,
      developerTools: `Entwicklertools`,
      theCiRunnerIsPublished: `Der CI-Runner ist veröffentlicht. Die MCP-Bridge hat keinen eigenen Download: Sie ist in jedem Desktop-Installer enthalten. Die Editor-Erweiterung und das Claude-Code-Plugin sind noch nicht veröffentlicht und stehen hier, damit Sie wissen, was kommt; nichts davon unten ist ein toter Link.`,
      onceItIsPublished: `Sobald es veröffentlicht ist`,
      opensInANewTab: `(öffnet in einem neuen Tab)`,
      comingSoon: `Demnächst`,
    },
  },
  editorIntegrations: {
    setupFacts: [
      `Führt in die vorhandene Datei ein und behält jeden anderen Server und Schlüssel`,
      `Sichert die Datei vor der Änderung; zweimal ausgeführt ändert sich nichts`,
      `Schreibt nur den Pfad der Binärdatei: keine Tokens, keine Geheimnisse`,
      `--dry-run zeigt den Diff, --instructions fügt den Astral-Abschnitt zu AGENTS.md hinzu`,
    ],
    extensionPoints: [
      `Gespeicherte Tests und Collections im Test Explorer, ausgeführt über astral-test`,
      `Fehlschläge landen in der Zeile des fehlgeschlagenen Schritts, mit Erwartet und Tatsächlich als Diff`,
      `▶ Run und ▶ Open in Astral über jeder Testdatei`,
      `Sendet nie einen Test, der nicht readOnly ist, in eine geschützte Umgebung`,
    ],
    t: {
      mcpExtensionsPlugins: `MCP · Erweiterungen · Plugins`,
      worksWithYourEditorAnd: `Funktioniert mit Ihrem Editor und Agenten`,
      oneCommandRegistersAstralS: `Ein Befehl registriert den MCP-Server von Astral beim Client, den Sie schon nutzen, und Ihr Agent erhält eine kurze Anleitung, wie man damit testet.`,
      astralMcpSetupClientX: `astral-mcp setup --client &lt;x&gt;`,
      astralMcpSetupListShows: `<code class="@c11">astral-mcp setup --list</code> zeigt jeden Client und ob er installiert ist; <code class="@c11">--client all-detected</code> richtet alle ein.`,
      vsCodeExtension: `VS-Code-Erweiterung`,
      comingSoon: `Demnächst`,
      visualStudioMarketplaceAndOpen: `Visual Studio Marketplace und Open VSX: Cursor, Windsurf, Antigravity, VSCodium`,
      inVsCode1101: `In VS Code 1.101 und neuer registriert sie auch den Astral-MCP-Server für Sie.`,
      claudeCodePlugin: `Claude-Code-Plugin`,
      theAstralTestingSkill: `Der Skill astral-testing`,
      whenToReachForAstral: `Wann man zu Astral greift, wie man Tests speichert, ausführt und liest, und die Regeln für Zugangsdaten: nie ein Geheimnis erfragen oder ausgeben.`,
      notPublishedYetOnceIt: `Noch nicht veröffentlicht. Sobald es das ist, installieren zwei Befehle es:`,
      thePluginBringsTheSkill: `Das Plugin bringt den Skill mit; <code class="@c11">astral-mcp setup --client claude-code</code> verbindet den Server.`,
      anyAgentThatReadsAgents: `Jeder Agent, der AGENTS.md liest`,
      codexCursorAntigravityGeminiMd: `Codex, Cursor, Antigravity · GEMINI.md für Gemini CLI`,
      instructionsAddsTheSameGuide: `<code class="@c13">--instructions</code> fügt dieselbe Anleitung, kürzer, zwischen den Markierungen <code class="@c13">astral:begin</code> und <code class="@c13">astral:end</code> ein. Erneutes Ausführen ersetzt den Block, statt ihn zu duplizieren.`,
      jetbrainsPluginComing: `JetBrains <span class="@c15">Plugin folgt</span>`,
      todayClientJetbrainsPrintGives: `Heute: <code class="@c11">--client jetbrains --print</code> liefert das JSON für die MCP-Einstellungen des AI Assistant.`,
    },
  },
  footer: {
    t: {
      astral: `Astral`,
      astral2: `ASTRAL`,
      theAgenticBrowserForThe: `Der Agenten-Browser für die Agenten-Ära.`,
      by: `von`,
      perseusoftPerseusoftTech: `PerseuSoft — perseusoft.tech`,
      visitPerseusoftTech: `perseusoft.tech besuchen`,
      perseusoft: `PerseuSoft`,
      product: `Produkt`,
      forDevelopers: `Für Entwickler`,
      docs: `Dokumentation`,
      savedTests: `Gespeicherte Tests`,
      runInCi: `In der CI ausführen`,
      editorsAndAgents: `Editoren und Agenten`,
      plugins: `Plugins`,
      features: `Funktionen`,
      downloads: `Downloads`,
      whyAstral: `Warum Astral`,
      protocol: `Protokoll`,
      uadp: `UADP`,
      githubRepo: `GitHub-Repo`,
      manifesto: `Manifest`,
      compare: `Vergleich`,
      vsChrome: `vs. Chrome`,
      vsArc: `vs. Arc`,
      vsDia: `vs. Dia`,
      perseusoftAllRightsReserved: `PerseuSoft. Alle Rechte vorbehalten.`,
      builtWithTauriSolidJs: `Gebaut mit Tauri · Solid.js · UADP`,
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: `ASTRAL / DER AGENTEN-BROWSER`,
      yourAgentYourBrowserThe: `Ihr Agent.<br />Ihr Browser.<br /><span>Dieselben Tabs.</span>`,
      buildDebugAndTestAlongside: `Bauen, debuggen und testen Sie gemeinsam mit Ihrem KI-Agenten. Verbinden Sie Ihre Coding-Tools mit Astral, sehen Sie jede Aktion und behalten Sie die Tests, die es wert sind, erneut zu laufen.`,
      downloadAstral: `Astral herunterladen <span aria-hidden="true">↓</span>`,
      seeHowItWorks: `So funktioniert es <span aria-hidden="true">↗</span>`,
      freePreAlphaMacosWindows: `Kostenlos · Pre-Alpha · macOS, Windows & Linux<br />Die Entwicklertools sind auf macOS und Linux verifiziert; Windows ist noch nicht verifiziert.`,
      illustrativeWorkflowAnAgentChecks: `Beispielhafter Ablauf: Ein Agent prüft eine lokale Checkout-Seite und speichert einen wiederverwendbaren Test`,
      astral: `Astral`,
      sharedWorkspace: `Gemeinsamer Arbeitsbereich`,
      localhost3000Checkout: `localhost:3000 / checkout <span aria-hidden="true">↗</span>`,
      yourLocalApp: `IHRE LOKALE APP`,
      almostYours: `Fast Ihres.`,
      a: `A`,
      studioEssentials: `Studio Essentials`,
      sampleCheckout: `Beispiel-Checkout`,
      subtotal: `Zwischensumme`,
      shipping: `Versand`,
      free: `Kostenlos`,
      placeOrder: `Bestellen <span aria-hidden="true">↗</span>`,
      agentChecksThisStep: `↖ Der Agent prüft diesen Schritt`,
      agentActivity: `AGENTEN-AKTIVITÄT`,
      checkTheCheckoutFlowAnd: `„Prüfe den Checkout-Ablauf und speichere einen Test.“`,
      openYourLocalApp: `Ihre lokale App öffnen`,
      inspectTheCheckout: `Den Checkout untersuchen`,
      verifyTheConfirmation: `Die Bestätigung prüfen`,
      reusableTest: `✓ Wiederverwendbarer Test`,
      checkoutTestTs: `checkout.test.ts`,
      youSeeThePageYour: `<span class="@c16" aria-hidden="true"></span> Sie sehen die Seite. Ihr Agent sieht den Kontext.<span>Beispielhafter Ablauf</span>`,
      mcpClientCompatibility: `Kompatibilität mit MCP-Clients`,
      bringYourCodingAgent: `HOLEN SIE IHREN CODING-AGENTEN AN BORD`,
      claudeCode: `Claude Code`,
      cursor: `Cursor`,
      vsCode: `VS Code`,
      anyMcpClient: `Jeder MCP-Client`,
      connectionDetails: `Details zur Verbindung ↗`,
    },
  },
  howDifferent: {
    others: [
      {
        name: `Playwright MCP`,
        body: `Ein ausgereifter Weg, einen Agenten Chromium, Firefox oder WebKit über Playwright steuern zu lassen. Es kann Traces und Video speichern und Playwright-Code erzeugen, und Playwright skaliert auf große parallele Suiten.`,
      },
      {
        name: `Eine Browser-Erweiterung`,
        body: `Bringt einen Agenten in den Browser, den Sie ohnehin nutzen, mit Ihrem Alltagsprofil und den Seiten, bei denen Sie angemeldet sind. Außer der Erweiterung ist nichts Neues zu installieren.`,
      },
    ],
    adds: [
      {
        title: `Nachweisberichte`,
        body: `Der Bericht jedes Laufs enthält pro Schritt einen Screenshot mit markiertem Klick sowie die Anfragen, Konsolenfehler und die Performance dieses Schritts.`,
      },
      {
        title: `Wiedergabe ohne Tokens`,
        body: `Gespeicherte Tests werden aus dem Skript in Ihrem Repo wiedergegeben, mit ▶ Play in der App oder astral-test in der CI. Kein Modellaufruf pro Lauf.`,
      },
      {
        title: `Geschützte Umgebungen`,
        body: `Die Produktion lässt sich als geschützt markieren; dann dürfen dort nur als readOnly gespeicherte Tests laufen.`,
      },
      {
        title: `Dieselben DevTools`,
        body: `Für die Tabs, die Sie freigeben, liest der Agent dieselben Netzwerk-, Konsolen-, Error-Inbox- und Performance-Daten, die Sie in der DevTools-Schublade sehen.`,
      },
      {
        title: `Zugangsdaten im Schlüsselbund`,
        body: `Tests nennen Zugangsdaten per Namen; Astral tippt sie auf den Origins des Projekts. Der Agent erhält das Geheimnis nie.`,
      },
    ],
    t: {
      howIsAstralDifferentFrom: `Wie unterscheidet sich Astral von Playwright MCP oder einer Browser-Erweiterung?`,
      bothAreGoodToolsAnd: `Beides sind gute Werkzeuge, und Sie können sie neben Astral nutzen. Hier steht, worauf jedes ausgelegt ist.`,
      whatAstralAdds: `Was Astral hinzufügt`,
    },
  },
  navigation: {
    t: {
      mainNavigation: `Hauptnavigation`,
      astral: `ASTRAL`,
      developers: `Entwickler`,
      features: `Funktionen`,
      whyAstral: `Warum Astral`,
      uadp: `UADP`,
      docs: `Dokumentation`,
      downloads: `Downloads`,
      openMenu: `Menü öffnen`,
      closeMenu: `Menü schließen`,
      language: `Sprache`,
      theme: "Design",
      themeSystem: "System",
      themeLight: "Hell",
      themeDark: "Dunkel",
    },
  },
  plugins: {
    types: [
      {
        name: `music`,
      },
      {
        name: `video`,
      },
      {
        name: `tasks`,
      },
      {
        name: `notes`,
      },
      {
        name: `messaging`,
      },
      {
        name: `generic`,
      },
    ],
    facts: [
      {
        title: `Typ wählen, UI erhalten`,
        body: `Ein Plugin erklärt, was es ist. Ein Musikplayer erhält eine Now-Playing-Pille und ein Player-Panel mit Warteschlange und Bibliothek; andere Typen funktionieren heute über generische Aktions-Panels.`,
      },
      {
        title: `Steuern, ohne die App zu wechseln`,
        body: `Spielen Sie in Astral ab, pausieren, überspringen oder wählen Sie aus der Warteschlange, während der Ton in Ihrer App weiterläuft. Jedes Plugin erhält nur die Berechtigungen, die Sie beim Koppeln freigegeben haben.`,
      },
      {
        title: `Gekoppelt, lokal, begrenzt`,
        body: `Plugins sprechen nur über 127.0.0.1 mit Astral. Sie koppeln jede App mit einem 6-stelligen Code, ihr Token liegt im Schlüsselbund des Betriebssystems, und jede Aktion landet in einem Audit-Log.`,
      },
      {
        title: `Kein SDK zu installieren`,
        body: `Der Vertrag besteht aus HTTP, JSON und Server-Sent Events. Die Anleitung zum Plugin SDK führt durch ihn, mit einem Mock-Plugin und einer Konformitätssuite zum Testen.`,
      },
    ],
    t: {
      yourLocalAppsInsideAstral: `Ihre lokalen Apps, in Astral`,
      pluginsLetTheAppsAlready: `Plugins lassen die Apps, die bereits auf Ihrem Computer laufen, etwa einen Musikplayer, eine Aufgabenliste oder Ihre Notizen, in Astral erscheinen, solange sie geöffnet sind.`,
      pluginTypes: `Plugin-Typen`,
    },
  },
  productOverview: {
    benefits: [
      {
        title: `Sehen, was Ihr Agent sieht.`,
        body: `Arbeiten Sie in echten Browser-Tabs. Untersuchen Sie dieselbe Seite, dieselben Anfragen und Konsolenfehler, während Ihr Agent arbeitet.`,
        label: `Den Entwickler-Workflow entdecken`,
      },
      {
        title: `Den Test behalten. Nicht nur den Chat.`,
        body: `Speichern Sie reproduzierbare Tests in Ihrem Repo, mit Screenshots und Schrittberichten. Geben Sie sie ohne Modellaufruf pro Lauf wieder.`,
        label: `Gespeicherte Tests entdecken`,
      },
      {
        title: `Zugangsdaten im Schlüsselbund behalten.`,
        body: `Tests verweisen per Namen auf Zugangsdaten. Astral tippt sie auf den Origins des Projekts, ohne das Geheimnis an Ihren Agenten weiterzugeben.`,
        label: `Sehen, was Astral anders macht`,
      },
    ],
    t: {
      lessHandoffMoreBuilding: `WENIGER ÜBERGABE. MEHR BAUEN.`,
      fromItShouldWorkTo: `Von „es sollte funktionieren“<br />zu „ich sehe, dass es funktioniert“.`,
      aBrowserBuiltForThe: `Ein Browser, gebaut für den Kreislauf zwischen Ihnen, Ihrer App und Ihrem Coding-Agenten.`,
    },
  },
  provenTests: {
    points: [
      {
        title: `Ein Bericht, keine Behauptung`,
        body: `Jeder Lauf schreibt report.html und report.json: einen Screenshot pro Schritt mit eingezeichnetem Klick, die Netzwerkanfragen, Konsolenfehler und Error-Inbox-Gruppen dieses Schritts, die Performance pro Navigation und optional ein Video.`,
      },
      {
        title: `▶ Play gibt ohne Tokens wieder`,
        body: `Ein gespeicherter Test ist ein Skript in .astral/tests, versioniert mit Ihrem Repo und mit seinem Ticket verknüpft. ▶ Play, test_run und der CI-Runner führen dieses Skript aus, nicht das Modell, sodass eine Wiedergabe keine Tokens verbraucht und jedes Mal dieselben Schritte ausführt.`,
      },
      {
        title: `Collections und Umgebungen`,
        body: `Gruppieren Sie Tests in geordnete Collections und führen Sie sie gegen lokal, Staging oder Produktion aus .astral/config.json aus. Collections laufen der Reihe nach in einem sichtbaren Tab und schreiben einen Zusammenfassungsbericht mit einem Link zu jedem Test.`,
      },
      {
        title: `Die Produktion bleibt geschützt`,
        body: `Markieren Sie eine Umgebung als geschützt, und dort dürfen nur als readOnly gespeicherte Tests laufen. Agenten erhalten eine klare Absage, Collections überspringen den Rest mit Begründung, und die App fragt nach, bevor sie dort irgendetwas ausführt.`,
      },
      {
        title: `Verlauf auf einen Blick`,
        body: `Jede Wiedergabe wird einem lokalen Laufverlauf hinzugefügt, der auf diesem Rechner bleibt und nie im Repo landet. Das Panel Tests zeigt die letzten Läufe pro Umgebung als grüne und rote Punkte; Agenten lesen denselben Verlauf mit test_history.`,
      },
      {
        title: `Zusehen oder den Agenten Play drücken lassen`,
        body: `Standardmäßig öffnet der Agent den Test pausiert, und Sie drücken ▶ Play: Zeitlupe, Pause, Schritt für Schritt. Für Demos kann er Play selbst starten und DevTools in der Ansicht öffnen, die er Ihnen zeigen will. Der Lauf trägt den Namen des Agenten, und Pause, Step und Stop bleiben bei Ihnen.`,
      },
    ],
    t: {
      savedTestsMacosAndLinux: `Gespeicherte Tests · macOS und Linux`,
      testsYourAgentsCanProve: `Tests, die Ihre Agenten belegen können`,
      whenAnAgentSaysA: `Wenn ein Agent sagt, ein Ablauf funktioniere, übergibt er Ihnen den Lauf: was er in jedem Schritt getan hat, was die Seite geantwortet hat, und einen Test, den Sie selbst wiedergeben können.`,
      oneFileDescribesWhereTests: `Eine Datei beschreibt, wo Tests laufen dürfen`,
      environmentsCollectionsAndCredentialsLive: `Umgebungen, Collections und Zugangsdaten liegen in <code class="@c14">.astral/config.json</code>. Ein Geheimnis wird dort nie geschrieben: Es ist ein Verweis auf den Schlüsselbund des Betriebssystems, auf eine <code class="@c13">ASTRAL_TEST_*</code>-Variable oder auf eine von Git ignorierte lokale Datei, und Astral lehnt ein Passwort im Klartext ab.`,
      astralConfigJson: `.astral/config.json`,
      exampleProjectConfigurationWithA: `Beispiel einer Projektkonfiguration mit einer geschützten Produktionsumgebung und einer Smoke-Collection`,
    },
  },
  runInCi: {
    stats: [
      {
        label: `eine Binärdatei, kein Browser mitgeliefert`,
      },
      {
        label: `Engine-Start`,
      },
      {
        label: `pro Test`,
      },
      {
        label: `Speicher des Runners, plus der Browser`,
      },
    ],
    exitCodes: [
      {
        text: `alle ausgewählten Tests bestanden`,
      },
      {
        text: `ein Test ist fehlgeschlagen: Die App hat nicht getan, was der Test erwartet`,
      },
      {
        text: `Verwendung oder Konfiguration: unbekannter Test, unbekannte Umgebung oder Zugangsdaten`,
      },
      {
        text: `Engine: kein Browser gefunden, oder er ist nicht gestartet`,
      },
    ],
    t: {
      astralTestHeadlessRunner: `astral-test · Headless-Runner`,
      runThemInCi: `In der CI ausführen`,
      astralTestRunsTheSame: `<code class="@c17">astral-test</code> führt dieselben gespeicherten Tests aus, ohne Astral zu öffnen: in GitHub Actions, in GitLab oder in der Schleife Ihres Agenten. Dieselben Collections, dieselben Regeln für geschützte Umgebungen.`,
      measuredOnMacosWithChrome: `Gemessen unter macOS mit Chrome gegen eine Demo-App. Der Speicher des Browsers selbst ist nicht enthalten.`,
      dropItIntoAWorkflow: `In einen Workflow einbinden`,
      githubWorkflowsE2eYml: `.github/workflows/e2e.yml`,
      junitForYourCiS: `JUnit für die Testansicht Ihrer CI und pro Test eine <code class="@c11">report.html</code> als Artefakt. In der CI stammen Zugangsdaten aus <code class="@c11">ASTRAL_TEST_*</code>-Secrets; der Schlüsselbund bleibt in der App, und jedes aufgelöste Geheimnis wird in der Ausgabe maskiert.`,
      outputAnAgentCanAct: `Ausgabe, mit der ein Agent arbeiten kann`,
      withReporterJsonOneJson: `Mit <code class="@c17">--reporter json</code> ein JSON-Ereignis pro Zeile: welcher Schritt fehlschlug, was erwartet wurde, was die Seite zeigte, die URL, ein Auszug des Seitenbaums um das Ziel, fehlgeschlagene Anfragen und Konsolenfehler.`,
      stdoutNdjson: `stdout · NDJSON`,
      trimmedFromARealRun: `Gekürzt aus einem echten Lauf (Felder ausgelassen). Jede Zeile trägt <code class="@c11">type</code> und <code class="@c11">schemaVersion</code>; <code class="@c11">run_end</code> ist immer das Letzte.`,
      exitCodes: `Exit-Codes`,
      engineCdp: `--engine cdp`,
      googleChromeChromiumOrMicrosoft: `Google Chrome, Chromium oder Microsoft Edge, bereits auf dem Rechner, oder jeder Browser, den Sie mit DevTools gestartet haben (<code class="@c13">--cdp-url</code>). Volles Rendering, Screenshots und Video. Es wird nichts heruntergeladen.`,
      engineLiteExperimental: `--engine lite <span class="@c18">experimentell</span>`,
      lightpandaOpensInANew: `<a href="https://github.com/lightpanda-io/browser" target="_blank" rel="noopener noreferrer" class="@c19">Lightpanda<span class="@c20"> (öffnet in einem neuen Tab)</span></a>, falls Sie es installiert haben: DOM und JavaScript ohne Rendering, Seitenbäume statt Screenshots. Noch nicht verifiziert oder gemessen. Lightpanda steht unter AGPL-3.0; astral-test startet es nur als separaten Prozess.`,
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: `Wo es läuft`,
        astral: `In dem Tab, den Sie ansehen, mit einem eigenen Profil pro Projekt`,
        classic: `In einem separaten Browser, meist headless, der für jeden Lauf gestartet wird`,
      },
      {
        aspect: `Sehen, was passiert ist`,
        astral: `Live zusehen oder mit ▶ Play in Zeitlupe, Schritt für Schritt, wiedergeben`,
        classic: `Traces, Logs und Videos, die Sie nach dem Lauf öffnen`,
      },
      {
        aspect: `Zugangsdaten`,
        astral: `Schlüsselbund des Betriebssystems; Astral tippt sie, der Agent sieht sie nie`,
        classic: `Oft Umgebungsvariablen oder .env-Dateien, die der Testprozess lesen kann`,
      },
      {
        aspect: `Debugging-Kontext`,
        astral: `Netzwerk, Konsole, Error Inbox und Performance, geteilt mit dem Agenten`,
        classic: `Was der Test sammelt, im Nachhinein gelesen`,
      },
      {
        aspect: `Am besten für`,
        astral: `Den täglichen Kreislauf: Sie und Ihr Agent bauen und prüfen gemeinsam einen Ablauf`,
        classic: `Große Suiten in der CI, parallel auf mehreren Browser-Engines ausgeführt`,
      },
    ],
    t: {
      theSameTabNotA: `Derselbe Tab, kein versteckter`,
      howAstralComparesWithClassic: `Wie sich Astral mit klassischer Headless-Automatisierung vergleicht.`,
      astralComparedWithClassicHeadless: `Astral im Vergleich zur klassischen Headless-Browser-Automatisierung`,
      aspect: `Aspekt`,
      astral: `Astral`,
      classicHeadlessAutomation: `Klassische Headless-Automatisierung`,
      astralDoesnTReplaceYour: `Astral ersetzt Ihre CI-Suite nicht. Nutzen Sie es dort, wo Sie mit Ihrem Agenten Abläufe bauen und prüfen; dieselben gespeicherten Tests können dann mit <a href="#ci" class="@c21">astral-test</a> headless in der CI laufen, neben den Suiten, die Sie bereits haben.`,
    },
  },
  layout: {
    defaultDescription: "Astral ist ein Agenten-Browser: KI-Agenten und Sie arbeiten in denselben echten Tabs. Verbinden Sie Claude Code, Cursor oder jeden MCP-Client, speichern Sie reproduzierbare Tests und behalten Sie Zugangsdaten im Schlüsselbund.",
    imageAlt: `Astral — Der Agenten-Browser`,
    breadcrumbHome: "Startseite",
  },
  downloads: {
    groups: {
      desktop: `Astral Desktop`,
      cli: `astral-test · CI-Runner`,
      mcp: `MCP-Bridge`,
      editor: `Editor-Erweiterung`,
      agent: `Agenten-Plugin`,
      engine: `Optionale Engine`,
    },
    items: {
      "desktop-macos-arm64": { label: `macOS · Apple Silicon`, note: `Nicht signierter Pre-Alpha-Build.` },
      "desktop-macos-x64": { label: `macOS · Intel`, note: `Nicht signierter Pre-Alpha-Build.` },
      "desktop-windows-x64": { label: `Windows 10/11`, note: `Die Entwicklertools sind unter Windows (WebView2) implementiert, aber noch nicht auf einem echten Rechner verifiziert.` },
      "desktop-linux-appimage": { label: `Linux · AppImage`, note: `Die Entwicklertools brauchen WebKitGTK 2.40 oder neuer; verifiziert unter X11, Wayland nicht verifiziert.` },
      "desktop-linux-deb": { label: `Linux · Debian/Ubuntu`, note: `Die Entwicklertools brauchen WebKitGTK 2.40 oder neuer; verifiziert unter X11, Wayland nicht verifiziert.` },
      "astral-test-macos-arm64": { label: `astral-test · macOS Apple Silicon`, note: `Einzelne Binärdatei. Nutzt ein vorhandenes Chrome, Chromium oder Edge.` },
      "astral-test-macos-x64": { label: `astral-test · macOS Intel`, note: `Einzelne Binärdatei. Nutzt ein vorhandenes Chrome, Chromium oder Edge.` },
      "astral-test-linux-x64": { label: `astral-test · Linux x64`, note: `Für CI-Runner wie GitHub Actions ubuntu-latest, die Chrome mitbringen.` },
      "astral-test-windows-x64": { label: `astral-test · Windows x64`, note: `Einzelne Binärdatei. Nutzt ein vorhandenes Chrome, Chromium oder Edge.` },
      "astral-mcp": { label: `astral-mcp`, note: `Kein separater Download: Es ist in jedem Astral-Desktop-Installer enthalten.` },
      "vscode-marketplace": { label: `VS-Code-Erweiterung · Visual Studio Marketplace`, note: `Astral Tests (perseusoft.astral-tests) für VS Code.` },
      "vscode-open-vsx": { label: `VS-Code-Erweiterung · Open VSX`, note: `Dieselbe Erweiterung für Cursor, Windsurf, Antigravity und VSCodium.` },
      "claude-code-plugin": { label: `Claude-Code-Plugin`, note: `Der Skill astral-testing: wann man Astral nutzt und wie man Tests speichert, ausführt und liest.` },
      lightpanda: { label: `Lightpanda (optionale Engine)`, note: `Experimentelle Lite-Engine für astral-test: DOM und JavaScript ohne Rendering. AGPL-3.0, von Ihnen installiert; Astral liefert oder lädt sie nie mit.` },
    },
    officialRepository: `Offizielles Repository`,
    download: `Herunterladen`,
    island: {
      copy: `Kopieren`,
      copied: `Kopiert`,
      copyCommand: `Befehl kopieren: {command}`,
      commandCopied: `Befehl kopiert`,
      downloadFor: `Herunterladen für {label}`,
      pickPlatform: `Wählen Sie Ihre Plattform:`,
      firstOpenOn: `Erstes Öffnen unter {label}`,
      everyPlatform: `jede Plattform`,
      comingSoon: `Demnächst`,
      whyUnsigned: `Warum er nicht signiert ist, und die Hinweise für jede Plattform ↓`,
      released: `Veröffentlicht am {date}`,
      manifestNotLive: `Manifest noch nicht live`,
      notes: {
        macos: {
          headline: `macOS versieht jeden Download mit com.apple.quarantine, daher verweigert Gatekeeper das erste Öffnen. Der Build ist nicht signiert, nicht kaputt.`,
          commandLabel: `Führen Sie das aus, bevor Sie die .dmg öffnen`,
          secondary: `Schon nach Programme verschoben?`,
        },
        windows: {
          headline: `SmartScreen meldet „Der Computer wurde durch Windows geschützt“. Das Installationsprogramm trägt keine Microsoft-Signatur, daher kann Windows es mit nichts abgleichen.`,
          commandLabel: `In diesem Dialog`,
          clickPath: `Weitere Informationen → Trotzdem ausführen`,
        },
        linuxAppimage: {
          headline: `Keine Betriebssystem-Warnung unter Linux. Das AppImage braucht nur sein Ausführungsrecht.`,
          commandLabel: `Nach dem Download`,
        },
        linuxDeb: {
          headline: `Keine Betriebssystem-Warnung unter Linux. Installieren Sie das Paket mit dpkg.`,
          commandLabel: `Nach dem Download`,
        },
        unknown: {
          headline: `Pre-Alpha-Builds werden nicht signiert ausgeliefert: macOS Gatekeeper und Windows SmartScreen warnen Sie beim ersten Öffnen von Astral. Wählen Sie unten eine Plattform, und dieser Hinweis zeigt den genauen Befehl dafür.`,
        },
      },
    },
  },
};
