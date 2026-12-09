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
            text: `UADP ist ein offenes Protokoll, das KI-Agenten Zugriff auf strukturierte Daten von Diensten wie E-Mail, Banking, Shopping und Social Media gibt, und zwar über signierte JSON-Antworten statt HTML. Es ersetzt Web-Scraping durch eine einwilligungsbasierte, agentennative API-Schicht.`,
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
      astralIsTheAgenticBrowser: `Astral ist der Agenten-Browser für die Agenten-Ära. KI-Agenten und Sie arbeiten in denselben echten Browser-Tabs: Verbinden Sie Claude Code, Cursor oder jeden MCP-Client, sehen Sie jeden Klick, speichern Sie reproduzierbare Tests und behalten Sie Zugangsdaten im Schlüsselbund des Betriebssystems.`,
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
        a: `Ein Agenten-Browser ersetzt die klassische Zeigen-und-Klicken-Oberfläche durch einen KI-Agenten, der in Ihrem Auftrag handelt. Statt dass Sie Websites ansteuern, holt der Agent Daten, füllt Formulare aus und orchestriert Dienste, alles über eine Gesprächsoberfläche. Astral ist der erste Browser, der um dieses Modell herum gebaut ist.`,
      },
      {
        q: `Wie unterscheidet sich ein Agenten-Browser von einem normalen KI-Chatbot?`,
        a: `Ein KI-Chatbot beantwortet Fragen anhand seiner Trainingsdaten. Ein Agenten-Browser verbindet sich tatsächlich mit Live-Diensten, etwa Ihrer E-Mail, Ihrer Bank, Ihrem Kalender oder Ihrem Einkaufsverlauf, mit signierten Passkey-Tokens und dem UADP-Protokoll. Er führt echte Aktionen aus und liefert nicht nur Informationen.`,
      },
      {
        q: `Ist ein Agenten-Browser sicher?`,
        a: `Das Sicherheitsmodell von Astral stellt das Gerät an die erste Stelle: Private Schlüssel verlassen nie Ihre Hardware. Die Authentifizierung nutzt WebAuthn-Passkeys, gestützt auf die Secure Enclave oder das TPM Ihres Geräts. Der Agent handelt nur nach dem, was Sie ausdrücklich freigeben, und alle Netzwerkaufrufe sind signiert.`,
      },
      {
        q: `Ersetzt Astral meinen aktuellen Browser?`,
        a: `Astral ergänzt Ihren Browser und ersetzt ihn mit der Zeit für Routineaufgaben. Beim Lesen strukturierter Daten aus Diensten, die Sie verbunden haben, etwa E-Mail, Banking oder Social Feeds, ist Astral schneller und leistungsfähiger als jeder klassische Browser.`,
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
      anAgenticBrowserReplacesTabs: `Ein Agenten-Browser ersetzt Tabs und Formulare durch einen KI-Agenten, der über strukturierte Protokolle auf Ihre Daten zugreift. Erfahren Sie, wie Astral und UADP agentengesteuertes Browsen Wirklichkeit werden lassen.`,
      pillarGuideAgenticBrowsing: `<span class="@c1"></span> Grundlagenleitfaden &middot; Agentisches Browsen`,
      whatIsAn: `Was ist ein`,
      agenticBrowser: `Agenten-Browser?`,
      aNewCategoryOfSoftware: `Eine neue Softwarekategorie, in der ein KI-Agent für Sie browst, nicht indem er Klicks automatisiert, sondern indem er über ein strukturiertes Protokoll direkt mit Diensten spricht. Das ist agentengesteuertes Browsen.`,
      theTraditionalBrowserIsDead: `Der klassische Browser ist für KI toter Ballast`,
      theWebBrowserWasDesigned: `Der Webbrowser wurde 1991 für Menschen entworfen, die verlinkte Dokumente lesen. Er rendert HTML, führt JavaScript aus und malt Pixel. Das war 1994 das richtige Design. Für 2026 ist es das falsche.`,
      whenAnAiAgentTries: `Wenn ein KI-Agent versucht, einen klassischen Browser zu nutzen, tut er eines von zwei Dingen: Entweder scrapt er das gerenderte HTML (fehleranfällig, bricht ständig, erzeugt Rauschen) oder er nutzt ein Browser-Automatisierungs-Framework wie Playwright (langsam, ressourcenhungrig, brüchig). Keiner der beiden Ansätze ist im großen Maßstab tragfähig.`,
      theFundamentalMismatchIsThis: `Der grundlegende Widerspruch ist dieser: Agenten brauchen keine Pixel. Sie brauchen strukturierte Daten. Ein klassischer Browser gibt ihnen eine Wand aus HTML, wo sie nur ein JSON-Objekt brauchen.`,
      howAnAgenticBrowserIs: `Wie sich ein Agenten-Browser unterscheidet`,
      anAiAgentBrowserDoesn: `Ein KI-Agenten-Browser rendert überhaupt kein HTML. Er kommuniziert mit Diensten über ein Protokoll, das strukturierte Daten zurückgibt, getypt, versioniert und bereit für Agenten, damit zu arbeiten. Das Ergebnis ist eine Oberfläche, in der Sie sprechen und der Agent alles andere erledigt.`,
      traditionalBrowser: `<span class="@c2"></span> Klassischer Browser`,
      youNavigateToEachService: `Sie steuern jeden Dienst manuell an`,
      youFillOutFormsClick: `Sie füllen Formulare aus und klicken Schaltflächen`,
      dataIsLockedInsideRendered: `Daten stecken im gerenderten HTML fest`,
      aiMustScrapeOrAutomate: `KI muss scrapen oder Klicks automatisieren`,
      dozensOfTabsZeroMemory: `Dutzende Tabs, null Gedächtnis`,
      agenticBrowserAstral: `<span class="@c1"></span> Agenten-Browser (Astral)`,
      youTellTheAgentWhat: `Sie sagen dem Agenten, was Sie wollen`,
      agentFetchesFiltersAndActs: `Der Agent holt, filtert und handelt dienstübergreifend`,
      dataArrivesAsTypedJson: `Daten kommen als getyptes JSON über UADP an`,
      aiReadsStructuredObjectsNot: `KI liest strukturierte Objekte, kein HTML-Rauschen`,
      oneInterfaceForEveryService: `Eine Oberfläche für jeden Dienst, den Sie nutzen`,
      howAstralWorks: `Wie Astral funktioniert`,
      astralSArchitectureHasFour: `Die Architektur von Astral hat vier Schichten, die zusammenwirken, damit agentengesteuertes Browsen möglich wird:`,
      whyUadpMatters: `Warum UADP wichtig ist`,
      uadpUniversalAgenticDataProtocol: `<a href="/uadp" class="@c3">UADP (Universal Agentic Data Protocol)</a> ist der Vertrag zwischen Diensten und Agenten. Ohne ein gemeinsames Protokoll würde jeder Agenten-Browser für jede Website einen eigenen Scraping-Adapter implementieren, ein Wartungsalbtraum, der agentengesteuertes Browsen von Grund auf fragil macht.`,
      uadpDefines52CanonicalSchema: `UADP definiert 52 kanonische Schematypen in 10 Dienstkategorien: Social-Posts, Finanztransaktionen, Artikel, Kalendereinträge, Nachrichten, Produkte und mehr. Wenn ein Dienst UADP spricht, kann ein Agent ihn zuverlässig abfragen, Daten dienstübergreifend vergleichen und Aktionen ausführen, ohne eine einzige Zeile HTML zu lesen.`,
      servicesThatDonTYet: `Dienste, die UADP noch nicht unterstützen, werden von Scraping-Adaptern bedient, die HTML in UADP-Schematypen normalisieren. Der Agent sieht immer strukturierte Daten. Das Protokoll ist offen: <a href="https://github.com/joseespana/uadp-protocol" target="_blank" rel="noopener" class="@c4">Sehen Sie es sich auf GitHub an</a>.`,
      agenticBrowserVsAiChatbot: `Agenten-Browser vs. KI-Chatbot`,
      thisDistinctionMattersAnAi: `Dieser Unterschied zählt. Ein KI-Chatbot wie ChatGPT oder Claude.ai erzeugt Antworten aus seinen Trainingsdaten. Er verbindet sich nicht mit Ihrem Live-Bankkonto, Ihrem tatsächlichen Posteingang oder Ihrem echten Kalender. Er kann in der Welt nichts bewirken.`,
      anAiFirstBrowserLike: `Ein KI-first-Browser wie Astral ist anders. Er authentifiziert sich mit Ihren Passkeys bei echten Diensten, holt Live-Daten und führt Aktionen in Ihrem Auftrag aus: die E-Mail senden, die Rechnung bezahlen, die Bestellung aufgeben. Das LLM ist die Denkschicht, aber der Browser ist die Ausführungsschicht. Beides ist nötig.`,
      theSimplestTestCanIt: `Der einfachste Test: Kann er jetzt Ihren tatsächlichen Kontostand abfragen? Ein Agenten-Browser kann das. Ein Chatbot nicht.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      keepExploring: `Weiterlesen`,
      seeAgentDrivenBrowsingIn: `Agentengesteuertes Browsen in Aktion erleben`,
      downloadAstralAndAskIts: `Laden Sie Astral herunter und bitten Sie seinen Agenten, Daten zu holen, Dienste zu vergleichen oder zu erklären, wie UADP funktioniert.`,
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          title: `Sie sprechen oder tippen`,
          body: `„Zeig mir meine letzten drei Banktransaktionen über 200 $“ oder „Antworte auf alle ungelesenen E-Mails meines Teams.“ Natürliche Sprache, keine URLs.`,
        },
        {
          title: `Der Agent plant`,
          body: `Die Agenten-Laufzeit von Astral (Claude claude-sonnet-4-6 über die Anthropic API) klassifiziert Ihre Absicht, bestimmt, welche Dienste abzufragen sind, und plant die Abfolge der UADP-Aufrufe.`,
        },
        {
          title: `UADP holt strukturierte Daten`,
          body: `Der UADP-Client stellt signierte Anfragen mit Ihrem Passkey-Token. Dienste liefern getyptes JSON, kein HTML. Der Agent liest Schematypen wie uadp:transaction oder uadp:email direkt.`,
        },
        {
          title: `Die UI entsteht aus Konfiguration`,
          body: `ComponentConfig, serialisierbares JSON, das Sie per Sprache anpassen können, sagt der Solid.js-Render-Engine, wie die Ergebnisse darzustellen sind. Keine fest verdrahteten Layouts, kein CSS pro Website.`,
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
        {
          label: `Anwendungsfall: E-Mail`,
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: `Browsen ist eine Last, kein Ziel.`,
        body: `Niemand will browsen. Menschen wollen ihren Kontostand wissen, eine Nachricht senden, ein Paket verfolgen, die Nachrichten lesen. Der Browser ist der Aufwand zwischen Absicht und Ergebnis. Astral beseitigt diesen Aufwand.`,
      },
      {
        title: `Agenten sollten nicht scrapen, was sich abfragen ließe.`,
        body: `HTML zu scrapen, um Daten zu gewinnen, ist, als läse man jemandem die ganze Zeitung vor, der nur eine einzige Tatsache wollte. Wenn ein Dienst strukturierte Daten bereitstellen kann, muss er es tun. UADP ist dieser Vertrag.`,
      },
      {
        title: `Absicht bündeln, nicht Daten.`,
        body: `Ihre Daten bleiben, wo sie sind: auf den Servern Ihrer Bank, bei Ihrem E-Mail-Anbieter, in Ihrem Kalender. Astral bündelt die Oberfläche: ein Gespräch, ein Agent, jeder Dienst. Bündelung auf der Erlebnisebene, nicht auf der Speicherebene.`,
      },
      {
        title: `Ihre Passkeys. Ihr Gerät. Ihre Schlüssel.`,
        body: `Private Schlüssel gehören in Hardware: Ihre Secure Enclave, Ihr TPM, Ihre StrongBox. Sie durchqueren nie ein Netzwerk, berühren nie einen Server und liegen nie in einer Datenbank, die jemand knacken kann. Authentifizierung ist eine lokale Operation. Alles andere ist nur Verifizierung.`,
      },
      {
        title: `Die UI sollte sich aus einem Protokoll selbst rendern, nicht pro Website von Hand codiert werden.`,
        body: `ComponentConfig ist serialisierbares JSON. Die Render-Engine liest es und erzeugt Ihre Oberfläche. Sie passen sie per Sprache an. Sie synchronisiert sich zwischen Geräten. Für jeden neuen Dienst braucht es keinen Designer: Das Protokoll legt die Form fest, die Konfiguration die Darstellung.`,
      },
      {
        title: `Agenten brauchen Hinweise, keine Vermutungen.`,
        body: `ai_hints ist ein erstklassiges UADP-Feld: maschinenlesbare Hinweise, geschrieben von Dienstentwicklern für die Agenten, die ihre Daten nutzen. Was ist veraltet? Welche Aktionen sind üblich? Was soll der Agent priorisieren? Das sind Anliegen auf Protokollebene, keine nachträglichen Einfälle.`,
      },
      {
        title: `Offene Protokolle schlagen geschlossene Gärten.`,
        body: `Das Web hat gewonnen, weil HTTP und HTML offen waren. E-Mail hat sich durchgesetzt, weil SMTP offen war. UADP ist offen. Jeder Dienst kann es implementieren, jeder Agent kann es nutzen, jeder Entwickler kann es erweitern. Ein geschlossenes Protokoll für den agentischen Datenzugriff würde jeden Fehler der Plattform-Ära wiederholen.`,
      },
      {
        title: `Der Browser von morgen zeigt keine Seiten, er beantwortet Fragen.`,
        body: `Eine URL ist ein Ort. Eine Frage ist eine Absicht. Astral leitet Absichten weiter, nicht Orte. Wenn Sie fragen „Was habe ich letzten Monat ausgegeben?“, ist die richtige Antwort keine URL, sondern eine Zahl, belegt, geprüft und, wenn Sie es sagen, in eine Aktion umgesetzt.`,
      },
      {
        title: `Ein Posteingang für alle Ihre Dienste.`,
        body: `E-Mail, Nachrichten, Benachrichtigungen, Transaktionen, Social-Erwähnungen: Alles buhlt in getrennten Apps mit getrennten Logins und getrennten Benachrichtigungssystemen um Ihre Aufmerksamkeit. Astral fasst sie über UADP zu einem einzigen Strom zusammen, den Ihr Agent in Ihrem Auftrag sichten, priorisieren und beantworten kann.`,
      },
    ],
    articleJsonLd: {
      headline: `Das Manifest des agentischen Webs`,
      description: `Neun Thesen dazu, warum der klassische Browser die falsche Oberfläche für eine KI-first-Welt ist und wie das agentische Web stattdessen aussehen sollte.`,
      author: {
        name: `PerseuSoft`,
      },
      publisher: {
        name: `PerseuSoft`,
      },
    },
    t: {
      theAgenticWebManifestoAstral: `Das Manifest des agentischen Webs — Astral`,
      nineThesesOnWhyThe: `Neun Thesen dazu, warum der klassische Browser die falsche Oberfläche für eine KI-first-Welt ist und wie das agentische Web stattdessen aussehen sollte.`,
      published20260417Perseusoft: `<span class="@c5"></span> Veröffentlicht am 17.04.2026 &middot; PerseuSoft`,
      the: `Das`,
      agenticWebManifesto: `<span class="@c6"> Manifest des agentischen </span> <br />Webs`,
      theWebWasDesignedFor: `Das Web wurde für Menschen entworfen, die HTML lesen. Agenten verdienen Besseres.`,
      theseArenTPredictionsThey: `Das sind keine Prognosen. Es sind die Designvorgaben, um die herum wir Astral heute bauen. Das agentische Web ist kein Feature eines fernen Zukunftsbrowsers, sondern eine andere Art von Software, auf anderen Annahmen gebaut, mit einem anderen Protokoll als Fundament.`,
      ifYouThinkTheseConstraints: `Wenn Sie diese Vorgaben für richtig halten, lesen Sie die <a href="/uadp" class="@c4">UADP-Protokollspezifikation</a>, <a href="/#download" class="@c7">laden Sie Astral herunter</a> und bauen Sie darauf auf. Das Protokoll ist offen. Der Browser kommt.`,
      perseusoftApril2026: `&mdash; PerseuSoft, April 2026`,
      readyToBrowseDifferently: `Bereit, anders zu browsen?`,
      astralIsWhereTheManifesto: `In Astral wird das Manifest Wirklichkeit. Sprechen Sie mit einem Agenten. Verbinden Sie Dienste. Erleben Sie UADP in Aktion.`,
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
        q: `Was passiert, wenn ein Dienst UADP nicht unterstützt?`,
        a: `Astral enthält Scraping-Adapter: per YAML konfigurierte Normalisierer, die das HTML eines Dienstes parsen und den passenden UADP-Schematypen zuordnen. Der Agent erhält immer strukturierte Daten, auch von Diensten ohne natives UADP. Native Unterstützung ist immer vorzuziehen; Adapter sind die Rückfallebene.`,
      },
      {
        q: `Ist UADP quelloffen?`,
        a: `Ja. Die Protokollspezifikation und die Referenzimplementierung sind auf GitHub unter github.com/joseespana/uadp-protocol verfügbar. Jeder Dienst kann UADP-Endpunkte ohne Lizenzgebühren implementieren.`,
      },
      {
        q: `Wie funktioniert die Authentifizierung mit UADP?`,
        a: `UADP verwendet mit Passkeys signierte Tokens. Bei der Authentifizierung signiert Ihr Gerät eine Challenge mit einem privaten Schlüssel, der die Hardware nie verlässt (Secure Enclave, TPM oder StrongBox). Das resultierende Token wird an UADP-Anfragen angehängt. Dienste validieren das Token, ohne Ihre Zugangsdaten je zu sehen.`,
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
      uadpIsTheOpenProtocol: `UADP ist das offene Protokoll, mit dem KI-Agenten Dienstdaten als strukturiertes JSON statt als HTML abrufen. Erfahren Sie, wie Autodiscovery, Schematypen und Passkey-Tokens funktionieren.`,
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
      gracefulDegradationScrapingAdapters: `Graceful Degradation — Scraping-Adapter`,
      servicesThatDonTNatively: `Dienste, die UADP nicht nativ sprechen, werden von Scraping-Adaptern bedient: per YAML konfigurierte Normalisierer, die Daten aus HTML extrahieren und den passenden Schematypen zuordnen. Der Agent erhält immer ein getyptes UADP-Objekt. Native UADP-Unterstützung wird stets bevorzugt; Adapter sind die praktische Brücke, solange die Verbreitung wächst.`,
      whyAgentsNeedAProtocol: `Warum Agenten ein Protokoll brauchen`,
      theHistoryOfTheWeb: `Die Geschichte des Webs ist eine Geschichte von Protokollen: HTTP für den Transport, HTML für Dokumente, CSS für den Stil. Jedes Protokoll löste ein Koordinationsproblem, indem es Publishern und Browsern einen gemeinsamen Vertrag gab, damit jede Seite sich unabhängig weiterentwickeln konnte.`,
      theAgenticWebNeedsThe: `Das agentische Web braucht dasselbe. Ohne UADP baut jedes KI-Agenten-Team für jeden Dienst eine eigene Scraping-Schicht, und diese Schichten brechen jedes Mal, wenn ein Dienst sein Layout ändert. Mit UADP stellen Dienste eine stabile API bereit, Agenten nutzen ein getyptes Schema, und beide Seiten können sich unabhängig weiterentwickeln.`,
      thisIsTheSameBet: `Das ist dieselbe Wette, die das Web 1994 eingegangen ist: das Protokoll standardisieren und das Ökosystem darauf wachsen lassen. UADP ist diese Wette für Agenten. Entdecken Sie Spezifikation und Implementierung unter <a href="https://github.com/joseespana/uadp-protocol" target="_blank" rel="noopener" class="@c4">github.com/joseespana/uadp-protocol</a>.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      relatedPages: `Verwandte Seiten`,
      talkToAnAgentThat: `Sprechen Sie mit einem Agenten, der UADP spricht`,
      astralSAgentWorksOn: `Der Agent von Astral arbeitet mit UADP-fähigen Daten. Fragen Sie ihn alles über Ihre verbundenen Dienste.`,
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
        {
          title: `Signierte Tokens`,
          body: `Anfragen werden mit Ihrem Passkey signiert. Der Dienst prüft die Signatur. Keine Passwörter im Netzwerk. Ihr privater Schlüssel verlässt nie Ihr Gerät.`,
        },
      ],
      list2: [
        {
          label: `Was ist ein Agenten-Browser?`,
        },
        {
          label: `Anwendungsfall: E-Mail`,
        },
        {
          label: `Anwendungsfall: Banking`,
        },
        {
          label: `Anwendungsfall: Shopping`,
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
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: `Wird meine Bank unterstützt?`,
          acceptedAnswer: {
            text: `Astral unterstützt jede Bank, die ein UADP-Manifest bereitstellt. Für Banken, die UADP noch nicht nativ unterstützen, nutzt Astral Scraping-Adapter, die Kontodaten in dasselbe strukturierte JSON-Schema normalisieren. Große Privatkundenbanken in den USA, der EU und Großbritannien sind in der Adapter-Bibliothek abgedeckt.`,
          },
        },
        {
          name: `Speichert Astral meine Banking-Zugangsdaten?`,
          acceptedAnswer: {
            text: `Nein. Astral nutzt WebAuthn-Passkeys pro Dienst: Ihre Banking-Zugangsdaten werden nie in Astral eingegeben oder auf einem Server gespeichert. Authentifizierungs-Tokens gelten pro Aktion und verfallen nach der Verwendung. Ihr privater Schlüssel verlässt nie die Secure Enclave oder das TPM Ihres Geräts.`,
          },
        },
        {
          name: `Kann der Agent ohne meine Zustimmung Geld überweisen?`,
          acceptedAnswer: {
            text: `Niemals. Jede ausgehende Transaktion erfordert Ihre ausdrückliche Passkey-Bestätigung. Der Agent schlägt die Überweisung vor und zeigt Ihnen den genauen Betrag, das Ziel und den Zweck, und Sie bestätigen per biometrischer Geste oder Hardware-Schlüssel. Es gibt keine Möglichkeit, diesen Schritt zu umgehen.`,
          },
        },
        {
          name: `Welche Vorschriften gelten für agentisches Banking?`,
          acceptedAnswer: {
            text: `Astral arbeitet als Lese-und-Handeln-Client auf Ihren bestehenden Bankkonten, ähnlich wie Open-Banking-PSD2-Clients in der EU. Astral verwahrt keine Gelder, gibt keine Karten aus und erbringt keine Finanzdienstleistungen. Die Einhaltung der Vorschriften liegt bei der zugrunde liegenden Bank. Astral fügt eine datenschutzfreundliche Agentenschicht hinzu.`,
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: `Agentisches Banking — Ihre Finanzen, ein Gespräch entfernt | Astral`,
      seeBalancesMoveMoneyCategorize: `Kontostände sehen, Geld bewegen, Transaktionen kategorisieren, Rechnungen bezahlen, alles über Ihren Astral-Agenten. Passkey-geschützt. Schlüssel verlassen nie Ihr Gerät. Einheitlich über alle Ihre Banken.`,
      useCaseBanking: `<span class="@c8"></span> Anwendungsfall &middot; Banking`,
      agenticBankingYourFinancesOne2: `Agentisches Banking &mdash; <span class="@c6"> Ihre Finanzen, </span> ein Gespräch entfernt`,
      seeBalancesMoveMoneyCategorize2: `Kontostände sehen, Geld bewegen, Transaktionen kategorisieren, Rechnungen bezahlen. Alles über Ihren Agenten. Passkey-geschützt. Schlüssel verlassen nie Ihr Gerät.`,
      downloadAstral: `Astral herunterladen`,
      whyAstral: `Warum Astral`,
      whyBankingNeedsAnAgentic: `Warum Banking eine agentische Schicht braucht`,
      theAverageHouseholdHasAccounts: `Der durchschnittliche Haushalt hat Konten bei 3 bis 5 Finanzinstituten: ein Girokonto bei einer Bank, Ersparnisse bei einer anderen, eine Kreditkarte von einer dritten, ein Wertpapierdepot und einen Rentenanbieter. Ihr Vermögen zu prüfen heißt, sechs verschiedene Apps zu öffnen, sich sechsmal anzumelden und über sechs verschiedene Oberflächen hinweg im Kopf zu rechnen.`,
      thatSBeforeYouTry: `Und das, bevor Sie irgendetwas davon tatsächlich tun wollen. Geld zwischen Konten zu bewegen heißt, sich durch Bankleitzahlen, Bestätigungscodes und dreistufige Assistenten zu kämpfen. Eine verdächtige Abbuchung zu entdecken heißt, durch Hunderte Transaktionen bei jedem Institut zu scrollen. Ein Agent, der über UADP mit all Ihren Banken spricht, beseitigt diese ganze Reibung.`,
      whatYourAgentCanDo: `Was Ihr Agent kann`,
      securityModel: `Sicherheitsmodell`,
      exampleConversations: `Beispielgespräche`,
      whatDidISpendOn: `„Was habe ich diesen Monat für Essen ausgegeben?“`,
      youVeSpent487On: `Sie haben im April bisher 487 $ für Essen ausgegeben: 210 $ in Restaurants, 195 $ im Supermarkt und 82 $ bei Lieferdiensten. Das sind 18 % über Ihrem April-Durchschnitt von 413 $. Möchten Sie eine Aufschlüsselung nach Händler?`,
      move500ToMySavings: `„Überweise 500 $ auf mein Sparkonto.“`,
      transfer500FromChaseChecking: `500 $ von Chase Checking (...4821) auf Marcus Savings (...7703) überweisen. Ihr Girokontostand danach: 2.143 $. Bestätigen Sie mit Ihrem Passkey, um fortzufahren.`,
      showMeAnythingSuspiciousFrom: `„Zeig mir alles Verdächtige aus der letzten Woche.“`,
      t2ItemsFlagged134: `2 Einträge markiert: (1) 34,99 $ Abbuchung von „CLDSTRG-PRO“ am 14. Apr. — in Ihren Unterlagen gibt es kein passendes Abonnement. (2) Eine doppelte Abbuchung von 12,00 $ von Spotify am 15. Apr. — Sie wurden schon am 1. Apr. belastet. Soll ich beide anfechten?`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      exploreAstral: `Astral entdecken`,
    },
    data: {
      list1: [
        {
          title: `Einheitliche Saldenansicht`,
          body: `Fragen Sie „Wie hoch ist mein Vermögen gerade?“ und erhalten Sie eine einzige Antwort, aggregiert über Girokonto, Sparkonto, Kreditkarten und Geldanlagen.`,
        },
        {
          title: `Wiederkehrende Abbuchungen erkennen`,
          body: `Der Agent erkennt vergessene Abos, doppelte Abbuchungen und Preiserhöhungen bei wiederkehrenden Rechnungen.`,
        },
        {
          title: `Sparregeln festlegen`,
          body: `„Überweise automatisch 10 % jedes Gehaltseingangs aufs Sparkonto.“ Regeln werden als UADP-Aktionen gespeichert, prüfbar und widerrufbar.`,
        },
        {
          title: `Zinsen vergleichen`,
          body: `„Ist der Zins meines Sparkontos konkurrenzfähig?“ Der Agent holt aktuelle Zinsen verschiedener Institute und sagt Ihnen, ob sich ein Wechsel lohnt.`,
        },
        {
          title: `Rechnungen auf Anweisung bezahlen`,
          body: `„Bezahl meine Stromrechnung“: Der Agent findet den richtigen Empfänger, schlägt den Betrag der letzten Rechnung vor und wartet auf Ihre Passkey-Bestätigung.`,
        },
        {
          title: `Passkey pro Transaktion`,
          body: `Jede ausgehende Zahlung erfordert eine ausdrückliche biometrische Geste oder einen Hardware-Schlüssel. Ohne Ihre aktive Zustimmung lässt sich kein Geld bewegen.`,
        },
      ],
      list2: [
        {
          title: `WebAuthn-Passkey pro Transaktion`,
          body: `Jede Aktion, die Geld bewegt, löst eine WebAuthn-Zeremonie aus. Ihre Biometrie (Face ID, Fingerabdruck) oder Ihr Hardware-Schlüssel erzeugt eine kryptografische Signatur, die genau diesen Transaktionsbetrag und Empfänger autorisiert.`,
        },
        {
          title: `Kryptografische Bestätigung`,
          body: `Transaktionsvorschläge werden vor der Anzeige von der Agenten-Laufzeit signiert. Sie bestätigen immer eine manipulationssichere Nutzlast: Was Sie sehen, wird genau so ausgeführt.`,
        },
        {
          title: `Tokens pro Aktion begrenzt`,
          body: `UADP-Authentifizierungs-Tokens gelten für eine einzige Aktion und verfallen sofort nach der Verwendung. Ein kompromittiertes Token lässt sich weder wiederverwenden noch zur Autorisierung einer anderen Transaktion nutzen.`,
        },
        {
          title: `Keine Seed-Phrasen in Prompts`,
          body: `Private Schlüssel liegen ausschließlich in der Secure Enclave, dem TPM oder der StrongBox Ihres Geräts. Sie werden nie extrahiert, nie in einen Chat eingefügt und nie über ein Netzwerk übertragen.`,
        },
      ],
      list3: [
        {
          q: `Wird meine Bank unterstützt?`,
          a: `Astral unterstützt jede Bank, die ein UADP-Manifest bereitstellt. Für Banken, die UADP noch nicht nativ unterstützen, nutzt Astral Scraping-Adapter, die Kontodaten in dasselbe strukturierte JSON-Schema normalisieren. Große Privatkundenbanken in den USA, der EU und Großbritannien sind in der Adapter-Bibliothek abgedeckt.`,
        },
        {
          q: `Speichert Astral meine Banking-Zugangsdaten?`,
          a: `Nein. Astral nutzt WebAuthn-Passkeys pro Dienst: Ihre Banking-Zugangsdaten werden nie in Astral eingegeben oder auf einem Server gespeichert. Authentifizierungs-Tokens gelten pro Aktion und verfallen nach der Verwendung. Ihr privater Schlüssel verlässt nie die Secure Enclave oder das TPM Ihres Geräts.`,
        },
        {
          q: `Kann der Agent ohne meine Zustimmung Geld überweisen?`,
          a: `Niemals. Jede ausgehende Transaktion erfordert Ihre ausdrückliche Passkey-Bestätigung. Der Agent schlägt die Überweisung vor und zeigt Ihnen den genauen Betrag, das Ziel und den Zweck, und Sie bestätigen per biometrischer Geste oder Hardware-Schlüssel. Es gibt keine Möglichkeit, diesen Schritt zu umgehen.`,
        },
        {
          q: `Welche Vorschriften gelten für agentisches Banking?`,
          a: `Astral arbeitet als Lese-und-Handeln-Client auf Ihren bestehenden Bankkonten, ähnlich wie Open-Banking-PSD2-Clients in der EU. Astral verwahrt keine Gelder, gibt keine Karten aus und erbringt keine Finanzdienstleistungen. Die Einhaltung der Vorschriften liegt bei der zugrunde liegenden Bank. Astral fügt eine datenschutzfreundliche Agentenschicht hinzu.`,
        },
      ],
      list4: [
        {
          label: `Warum Astral`,
        },
        {
          label: `UADP-Protokoll`,
        },
        {
          label: `Anwendungsfall E-Mail`,
        },
        {
          label: `Anwendungsfall Shopping`,
        },
      ],
    },
  },
  useCaseEmail: {
    faqStructuredData: {
      mainEntity: [
        {
          name: `Funktioniert es mit Gmail?`,
          acceptedAnswer: {
            text: `Ja. Astral verbindet sich heute mit Gmail, Outlook und Fastmail. Jeder Anbieter, der ein UADP-Manifest bereitstellt, wird nativ unterstützt. Auf Anbieter ohne UADP greift Astral über seine Scraping-Adapter zu, die Ihren Posteingang in strukturierte Daten normalisieren, mit denen der Agent arbeiten kann.`,
          },
        },
        {
          name: `Wird meine E-Mail vom KI-Anbieter gelesen?`,
          acceptedAnswer: {
            text: `Nur der Inhalt, nach dem Sie ausdrücklich fragen, wird an das LLM gesendet. Ihr privater Schlüssel verlässt nie Ihr Gerät, und Astral sendet Ihren gesamten Posteingang nie an einen Server. Prompts sind auf den minimalen Kontext begrenzt, der zur Beantwortung Ihrer Anfrage nötig ist.`,
          },
        },
        {
          name: `Kann er in meinem Namen E-Mails senden?`,
          acceptedAnswer: {
            text: `Ja, mit Ihrer Bestätigung. Der Agent entwirft die Antwort und zeigt sie Ihnen vor dem Senden. Sie bestätigen per Passkey-Geste: Keine E-Mail verlässt Ihr Konto ohne ausdrücklichen Bestätigungsschritt.`,
          },
        },
        {
          name: `Was, wenn ein Anbieter UADP nicht unterstützt?`,
          acceptedAnswer: {
            text: `Astral greift auf seine Scraping-Adapter-Schicht zurück. YAML-Adapterdefinitionen normalisieren HTML-basierte E-Mail-Clients in dasselbe strukturierte JSON-Schema, das der Agent für UADP-native Anbieter nutzt. Aus Sicht des Agenten ist die Erfahrung identisch.`,
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: `KI-Agent für E-Mail — Schluss mit dem Posteingangs-Management | Astral`,
      astralSAiAgentReads: `Der KI-Agent von Astral liest, sortiert, entwirft und beantwortet Ihre E-Mails bei Gmail, Outlook und Fastmail, alles in einem Gespräch. Passkey-geschützt. Local-first.`,
      useCaseEmail: `<span class="@c1"></span> Anwendungsfall &middot; E-Mail`,
      aiAgentForEmailStop2: `KI-Agent für E-Mail &mdash; <span class="@c6"> Schluss mit dem Posteingangs-Management, </span> lassen Sie Ihren Agenten ran`,
      astralSAgentReadsTriages: `Der Agent von Astral liest, sortiert, entwirft und beantwortet Ihre E-Mails bei Gmail, Outlook und Fastmail &mdash; alles in einem Gespräch.`,
      downloadAstral: `Astral herunterladen`,
      whyAstral: `Warum Astral`,
      theInboxIsABroken: `Der Posteingang ist eine kaputte Oberfläche`,
      emailWasDesignedForHumans: `E-Mail wurde dafür entworfen, dass Menschen Nachricht für Nachricht von Hand sortieren, lesen und beantworten. Heute erhält der durchschnittliche Berufstätige über 120 E-Mails am Tag. Der Posteingang wurde zum Zweitjob &mdash; sichten, abbestellen, zurückstellen, beschriften, archivieren, wiederholen.`,
      noAmountOfFiltersOr: `Keine Menge an Filtern oder intelligenten Ordnern behebt eine grundsätzlich von Menschen bediente Oberfläche. Das Problem ist nicht der E-Mail-Client. Das Problem ist, dass ein Mensch Arbeit erledigt, die ein gut informierter Agent übernehmen sollte. Astral ersetzt den Posteingang durch ein Gespräch.`,
      whatYourAgentCanDo: `Was Ihr Agent kann`,
      howItWorks: `So funktioniert es`,
      exampleConversations: `Beispielgespräche`,
      catchMeUpOnWhat: `„Bring mich auf den Stand, was ich verpasst habe, während ich weg war.“`,
      youGot47Emails3: `Sie haben 47 E-Mails erhalten. 3 brauchen Ihre Aufmerksamkeit: eine Vertragsänderung von der Rechtsabteilung (fällig Freitag), eine Frage von Marco zum Q3-Budget und ein Terminkonflikt, den Ihr Assistent markiert hat. Der Rest sind Newsletter, Belege und automatische Meldungen. Soll ich sie archivieren?`,
      declineThe3pmMeetingWith: `„Sag den Termin um 15 Uhr mit Jensen höflich ab.“`,
      draftReadyHiJensenThanks: `Entwurf bereit: „Hallo Jensen, danke für die Einladung. Donnerstag um 15 Uhr schaffe ich es leider nicht. Gern finde ich nächste Woche einen anderen Termin, wenn es für Sie passt.“ Soll ich das senden?`,
      unsubscribeFromAnythingIHaven: `„Bestell alles ab, was ich seit 3 Monaten nicht geöffnet habe.“`,
      found14SendersMatchingThat: `14 Absender gefunden, die diesem Kriterium entsprechen: Morning Brew, ProductHunt-Digest, 3 SaaS-Test-Newsletter und 9 weitere. Ich sende an alle 14 Abbestellanfragen. Bestätigen?`,
      privacyByDesign: `Datenschutz von Grund auf`,
      keysStayOnYourDevice: `Schlüssel bleiben auf Ihrem Gerät`,
      webauthnPasskeysAreStoredIn: `WebAuthn-Passkeys liegen in der Secure Enclave oder im TPM Ihres Geräts. Der Server von Astral hält Ihre Authentifizierungsdaten nie &mdash; auch nicht vorübergehend.`,
      minimalContextToLlm: `Minimaler Kontext ans LLM`,
      onlyTheEmailContentRequired: `Nur der E-Mail-Inhalt, der zur Beantwortung Ihrer konkreten Anfrage nötig ist, wird an das Sprachmodell gesendet. Ihr gesamter Posteingang verlässt Ihr Gerät nie als Stapel.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      exploreAstral: `Astral entdecken`,
    },
    data: {
      list1: [
        {
          title: `Über Nacht eingegangene Mails zusammenfassen`,
          body: `Wachen Sie mit einer Zwei-Satz-Übersicht auf: was zählt, was warten kann, was Sie ganz ignorieren können.`,
        },
        {
          title: `Antworten in Ihrem Stil entwerfen`,
          body: `Der Agent lernt aus Ihren bisherigen Antworten und schreibt Texte, die nach Ihnen klingen. Sie prüfen, ändern, bestätigen.`,
        },
        {
          title: `Nur zeigen, was zählt`,
          body: `Belege, Newsletter und automatische Meldungen werden herausgefiltert. Nur Unterhaltungen von Mensch zu Mensch erreichen Sie.`,
        },
        {
          title: `Termine aus Unterhaltungen planen`,
          body: `„Richte ein 30-Minuten-Gespräch mit Sarah ein“ liest den Verlauf, findet einen gemeinsamen Termin und entwirft die Einladung, ohne Kopieren und Einfügen.`,
        },
        {
          title: `Abbestellen im großen Stil`,
          body: `„Nimm mich aus allem raus, was ich seit 3 Monaten nicht geöffnet habe“: Der Agent erkennt, bestellt ab und bestätigt die Liste vor dem Handeln.`,
        },
        {
          title: `Aufgaben verfolgen`,
          body: `In E-Mail-Verläufen vergrabene Zusagen werden extrahiert und als Aufgaben angezeigt. Nichts geht verloren.`,
        },
      ],
      list2: [
        {
          title: `Per Passkey verbinden`,
          body: `Ihr E-Mail-Konto wird mit einem WebAuthn-Passkey verknüpft. Ihr privater Schlüssel bleibt auf Ihrem Gerät, Astral sieht Ihr Passwort nie.`,
        },
        {
          title: `UADP holt strukturierte Mails`,
          body: `Statt HTML erhält Astral Ihre E-Mails als getyptes JSON mit ai_hints-Feldern, Metadaten, mit denen der Agent priorisiert und handelt.`,
        },
        {
          title: `Der Agent handelt in Ihrem Auftrag`,
          body: `Sie geben eine Anweisung in natürlicher Sprache. Der Agent plant die Schritte, zeigt Ihnen, was er tun wird, und führt es mit Ihrer Zustimmung aus.`,
        },
      ],
      list3: [
        {
          q: `Funktioniert es mit Gmail?`,
          a: `Ja. Astral verbindet sich heute mit Gmail, Outlook und Fastmail. Jeder Anbieter, der ein UADP-Manifest bereitstellt, wird nativ unterstützt. Auf Anbieter ohne UADP greift Astral über seine Scraping-Adapter zu, die Ihren Posteingang in strukturierte Daten normalisieren, mit denen der Agent arbeiten kann.`,
        },
        {
          q: `Wird meine E-Mail vom KI-Anbieter gelesen?`,
          a: `Nur der Inhalt, nach dem Sie ausdrücklich fragen, wird an das LLM gesendet. Ihr privater Schlüssel verlässt nie Ihr Gerät, und Astral sendet Ihren gesamten Posteingang nie an einen Server. Prompts sind auf den minimalen Kontext begrenzt, der zur Beantwortung Ihrer Anfrage nötig ist.`,
        },
        {
          q: `Kann er in meinem Namen E-Mails senden?`,
          a: `Ja, mit Ihrer Bestätigung. Der Agent entwirft die Antwort und zeigt sie Ihnen vor dem Senden. Sie bestätigen per Passkey-Geste: Keine E-Mail verlässt Ihr Konto ohne ausdrücklichen Bestätigungsschritt.`,
        },
        {
          q: `Was, wenn ein Anbieter UADP nicht unterstützt?`,
          a: `Astral greift auf seine Scraping-Adapter-Schicht zurück. YAML-Adapterdefinitionen normalisieren HTML-basierte E-Mail-Clients in dasselbe strukturierte JSON-Schema, das der Agent für UADP-native Anbieter nutzt. Aus Sicht des Agenten ist die Erfahrung identisch.`,
        },
      ],
      list4: [
        {
          label: `Warum Astral`,
        },
        {
          label: `UADP-Protokoll`,
        },
        {
          label: `Anwendungsfall Banking`,
        },
        {
          label: `Anwendungsfall Shopping`,
        },
      ],
    },
  },
  useCaseShopping: {
    faqStructuredData: {
      mainEntity: [
        {
          name: `Welche Shops werden unterstützt?`,
          acceptedAnswer: {
            text: `Astral unterstützt jeden Händler, der ein UADP-Manifest bereitstellt. Amazon, eBay und große unabhängige Shops sind heute über UADP-Adapter abgedeckt. Bei Shops ohne UADP-Unterstützung normalisieren die Scraping-Adapter von Astral Produktlisten in dasselbe strukturierte JSON, das der Agent für Vergleiche und Warenkorb-Aktionen nutzt.`,
          },
        },
        {
          name: `Kauft der Agent ohne zu fragen?`,
          acceptedAnswer: {
            text: `Nein. Jeder Kauf erfordert Ihre ausdrückliche Passkey-Bestätigung. Der Agent schlägt einen Warenkorb vor und zeigt Ihnen genau, was er bestellen wird, in welchem Shop und zu welchem Preis, und Sie bestätigen per biometrischer Geste oder Hardware-Schlüssel. Automatisches Kaufen bietet Astral nicht an.`,
          },
        },
        {
          name: `Wie funktioniert die Preisverfolgung?`,
          acceptedAnswer: {
            text: `Sie geben dem Agenten ein Produkt und einen Wunschpreis. Astral fragt den UADP-Endpunkt des Produkts regelmäßig ab und benachrichtigt Sie, wenn der Preis unter Ihre Schwelle fällt. Sie können einstellen, dass nur benachrichtigt wird oder dass bei Erreichen der Bedingung automatisch ein Kauf vorgeschlagen wird, wobei weiterhin Ihr Passkey zur Bestätigung nötig ist.`,
          },
        },
        {
          name: `Was ist mit Rücksendungen?`,
          acceptedAnswer: {
            text: `Der Agent kann Rücksendungen über dieselbe UADP-Aktionsschnittstelle starten, die auch für Käufe genutzt wird. Er findet Ihre Bestellung, prüft die Rückgabefrist und erstellt das Rücksendeetikett oder startet die Erstattungsanfrage, wiederum mit Ihrer ausdrücklichen Bestätigung, bevor etwas abgeschickt wird.`,
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: `KI-Shopping-Agent — Beschreiben Sie es, Ihr Agent kauft es | Astral`,
      tellYourAstralAgentWhat: `Sagen Sie Ihrem Astral-Agenten, was Sie brauchen. Er vergleicht Amazon, eBay und unabhängige Shops, verfolgt Preise und bestätigt vor dem Kauf. Passkey-geschützt. Local-first.`,
      useCaseShopping: `<span class="@c1"></span> Anwendungsfall &middot; Shopping`,
      aiShoppingAgentDescribeIt2: `KI-Shopping-Agent &mdash; <span class="@c6"> Beschreiben Sie es, </span> Ihr Agent kauft es`,
      tellYourAgentWhatYou: `Sagen Sie Ihrem Agenten, was Sie brauchen. Er vergleicht Amazon, eBay und unabhängige Shops &mdash; und bestätigt vor dem Kauf.`,
      downloadAstral: `Astral herunterladen`,
      whyAstral: `Warum Astral`,
      theShoppingTabHell: `Die Tab-Hölle beim Einkaufen`,
      buyingSomethingOnlineIsSupposed: `Online etwas zu kaufen soll bequem sein. In der Praxis heißt es, 12 Tabs zu öffnen: Amazon, eBay, drei Marken-Websites, zwei Preisvergleichstools, einen Bewertungsaggregator und einen Reddit-Thread von 2022. Sie gleichen Spezifikationen ab, starren auf Sternebewertungen, die durch bezahlte Rezensionen aufgebläht sind, und raten am Ende, welches das beste Angebot ist.`,
      priceComparisonSitesAreCrawlers: `Preisvergleichsseiten sind Crawler, die Ihnen veraltete Daten zeigen. Bewertungsseiten werden manipuliert. Und nach all der Recherche müssen Sie noch von Hand in den Warenkorb legen, Ihre Adresse eingeben und eine Versandoption wählen, bei mehreren Shops auch noch mehrfach. Ein Agent, der strukturierte UADP-Produktdaten liest, nimmt Ihnen jeden dieser Schritte ab.`,
      whatYourAgentCanDo: `Was Ihr Agent kann`,
      exampleConversations: `Beispielgespräche`,
      findMeAUsbC: `„Such mir einen USB-C-Hub unter 40 $, der mit dem Mac funktioniert.“`,
      found3StrongOptionsUnder: `3 starke Optionen unter 40 $ gefunden: Anker 5-in-1 (34 $, 4,6 Sterne, 12.000 Bewertungen), CalDigit Soho (38 $, 4,8 Sterne, 3.000 Bewertungen) und ein Satechi 6-in-1 (39 $, 4,5 Sterne, 8.000 Bewertungen). Alle als macOS-kompatibel bestätigt. Möchten Sie den vollständigen Spezifikationsvergleich?`,
      trackTheSonyWh1000xm5: `„Verfolge den Sony WH-1000XM5 und kauf ihn, wenn er unter 250 $ fällt.“`,
      priceAlertSetCurrentPrice: `Preisalarm gesetzt. Aktueller Preis: 279 $ bei Amazon. Ich beobachte ihn täglich und benachrichtige Sie, wenn er unter 250 $ fällt. Dann schlage ich Ihnen einen Kauf zur Bestätigung vor. Ich kaufe nie, ohne vorher zu fragen.`,
      reOrderTheCoffeeI: `„Bestell den Kaffee vom letzten Monat nochmal.“`,
      foundItIntelligentsiaBlackCat: `Gefunden: Intelligentsia Black Cat Espresso, 340 g, am 19. März bei Amazon für 17,95 $ bestellt. Der aktuelle Preis ist 18,49 $. In den Warenkorb legen und mit Ihrem Passkey bestätigen?`,
      howPurchasesHappen: `So läuft ein Kauf ab`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      exploreAstral: `Astral entdecken`,
    },
    data: {
      list1: [
        {
          title: `Shopübergreifend über UADP suchen`,
          body: `Eine Anfrage fächert sich gleichzeitig auf Amazon, eBay und jeden UADP-fähigen Händler auf. Die Ergebnisse kommen als getyptes JSON zurück: vergleichbar, sortierbar, filterbar.`,
        },
        {
          title: `Preise beliebiger Produkte verfolgen`,
          body: `Legen Sie einen Wunschpreis fest. Der Agent überwacht ihn regelmäßig und meldet sich sofort, wenn er fällt. Keine Browser-Erweiterung nötig: Es läuft nativ in Astral.`,
        },
        {
          title: `Warenkorb-Aktionen bündeln`,
          body: `Sie kaufen bei mehreren Shops? Der Agent baut eine einheitliche Warenkorbansicht, lässt Sie alles an einem Ort prüfen und löst jede Bestellung mit einem einzigen Bestätigungsablauf aus.`,
        },
        {
          title: `Bewertungen prüfen`,
          body: `Der Agent gleicht Bewertungen mit verifizierten Kaufdaten und Analysen von Drittanbietern ab und markiert Produkte, bei denen die Bewertungsqualität manipuliert wirkt.`,
        },
        {
          title: `Per Passkey bestätigen`,
          body: `Jeder Kauf löst eine WebAuthn-Zeremonie aus. Sie sehen genau, was Sie kaufen, wo und zu welchem Preis, und bestätigen per Biometrie oder Hardware-Schlüssel.`,
        },
        {
          title: `Aus dem Verlauf nachbestellen`,
          body: `„Bestell den Kaffee vom letzten Monat nochmal“: Der Agent findet das genaue Produkt in Ihrem Bestellverlauf und schlägt einen erneuten Kauf zum aktuellen Preis vor.`,
        },
      ],
      list2: [
        {
          title: `Der Agent schlägt vor`,
          body: `Der Agent sucht, vergleicht und stellt einen Warenkorb zusammen. Er zeigt Ihnen genau, was er kaufen will: Produkt, Shop, Preis, Versand.`,
        },
        {
          title: `Sie prüfen`,
          body: `Sie sehen den vollständigen Warenkorb, bevor etwas passiert. Ändern Sie Mengen, tauschen Sie Shops oder lehnen Sie Artikel ganz ab.`,
        },
        {
          title: `Der Passkey bestätigt`,
          body: `Eine WebAuthn-Zeremonie bindet Ihre Biometrie oder Ihren Hardware-Schlüssel an die genaue Warenkorb-Nutzlast. Die Signatur lässt sich für eine andere Bestellung nicht wiederverwenden.`,
        },
        {
          title: `Bestellung über UADP aufgegeben`,
          body: `Astral übermittelt die Bestellung über den UADP-Aktionsendpunkt des Händlers. Sie erhalten im Gespräch eine Bestätigungsquittung.`,
        },
      ],
      list3: [
        {
          q: `Welche Shops werden unterstützt?`,
          a: `Astral unterstützt jeden Händler, der ein UADP-Manifest bereitstellt. Amazon, eBay und große unabhängige Shops sind heute über UADP-Adapter abgedeckt. Bei Shops ohne UADP-Unterstützung normalisieren die Scraping-Adapter von Astral Produktlisten in dasselbe strukturierte JSON, das der Agent für Vergleiche und Warenkorb-Aktionen nutzt.`,
        },
        {
          q: `Kauft der Agent ohne zu fragen?`,
          a: `Nein. Jeder Kauf erfordert Ihre ausdrückliche Passkey-Bestätigung. Der Agent schlägt einen Warenkorb vor und zeigt Ihnen genau, was er bestellen wird, in welchem Shop und zu welchem Preis, und Sie bestätigen per biometrischer Geste oder Hardware-Schlüssel. Automatisches Kaufen bietet Astral nicht an.`,
        },
        {
          q: `Wie funktioniert die Preisverfolgung?`,
          a: `Sie geben dem Agenten ein Produkt und einen Wunschpreis. Astral fragt den UADP-Endpunkt des Produkts regelmäßig ab und benachrichtigt Sie, wenn der Preis unter Ihre Schwelle fällt. Sie können einstellen, dass nur benachrichtigt wird oder dass bei Erreichen der Bedingung automatisch ein Kauf vorgeschlagen wird, wobei weiterhin Ihr Passkey zur Bestätigung nötig ist.`,
        },
        {
          q: `Was ist mit Rücksendungen?`,
          a: `Der Agent kann Rücksendungen über dieselbe UADP-Aktionsschnittstelle starten, die auch für Käufe genutzt wird. Er findet Ihre Bestellung, prüft die Rückgabefrist und erstellt das Rücksendeetikett oder startet die Erstattungsanfrage, wiederum mit Ihrer ausdrücklichen Bestätigung, bevor etwas abgeschickt wird.`,
        },
      ],
      list4: [
        {
          label: `Warum Astral`,
        },
        {
          label: `UADP-Protokoll`,
        },
        {
          label: `Anwendungsfall E-Mail`,
        },
        {
          label: `Anwendungsfall Banking`,
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Ist Astral ein Ersatz für Arc?`,
          acceptedAnswer: {
            text: `Astral ist kein direkter Ersatz für Arc, sondern der nächste Schritt über die Vision von Arc hinaus. Arc hat neu gedacht, wie Menschen browsen. Astral entfernt die Browsing-Schicht ganz: Ein KI-Agent holt, filtert und präsentiert Ihre Daten über UADP, sodass Sie gar nicht erst einen Tab öffnen. Wenn Ihnen die Philosophie von Arc gefallen hat, führt sie bei Astral weiter.`,
          },
        },
        {
          name: `Kann ich Astral neben Arc nutzen?`,
          acceptedAnswer: {
            text: `Ja. Astral ist eine native Tauri-2-Desktop-Anwendung und läuft problemlos neben Arc, Chrome oder jedem anderen Browser. Nutzen Sie Arc für interaktive Webseiten und schön organisierte Spaces; nutzen Sie Astral, wenn Ihr Agent eine Aufgabe erledigen soll, ohne dass Sie überhaupt einen Browser öffnen.`,
          },
        },
        {
          name: `Hat Astral eine visuelle Browsing-Oberfläche wie Arc?`,
          acceptedAnswer: {
            text: `Astral hat eine UI, eine Gesprächsoberfläche und strukturierte Datenpanels, die von ComponentConfig gerendert werden, aber es rendert keine beliebigen Webseiten. Die Oberfläche ist darauf ausgelegt, Antworten des Agenten zu lesen und Dienste zu verwalten, nicht für klassische tabbasierte Navigation.`,
          },
        },
        {
          name: `Was passiert mit den Spaces und Easels von Arc in einem agentischen Workflow?`,
          acceptedAnswer: {
            text: `Arc Spaces sind eine großartige Möglichkeit, offene Tabs zu organisieren. In Astral organisieren Sie stattdessen Dienste und Agenten-Workflows. ComponentConfig lässt Ihren Agenten Panels, Karten und Feeds anordnen, per Sprach- oder Textbefehl gesteuert, in Ihrem lokalen Profil gespeichert und über Geräte hinweg synchronisiert.`,
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: `Astral vs. Arc: Die agentische Alternative zum Arc-Browser`,
      arcReimaginedBrowsingForHumans: `Arc hat das Browsen für Menschen neu gedacht. Astral entfernt den Browser ganz: Agenten verarbeiten Ihre Daten über UADP. Entdecken Sie die agentische Alternative zu Arc.`,
      breadcrumb: `Brotkrumennavigation`,
      astral: `Astral`,
      vsArc: `vs. Arc`,
      comparisonAgenticBrowserVsArc: `<span class="@c8"></span> Vergleich &middot; Agenten-Browser vs. Arc`,
      astralVsArcTheAgentic2: `Astral vs. Arc:<br /> <span class="@c6"> Die agentische Alternative zum Arc-Browser </span>`,
      arcIsGenuinelyBeautifulThe: `Arc ist wirklich schön. The Browser Company hat einen neuen Maßstab dafür gesetzt, wie ein Browser aussehen und sich anfühlen kann: Spaces, Easels, Little Arc, Befehlsleiste. Es ist die durchdachteste Browser-UX seit Jahren, und das meinen wir aufrichtig.`,
      astralIsTheNextStep: `Astral ist der nächste Schritt, auf den die Philosophie von Arc hindeutet: Was, wenn Sie gar nicht mehr browsen müssten? Ein KI-Agent greift über das offene <a href="/uadp" class="@c3">UADP-Protokoll</a> als strukturiertes JSON auf Ihre Daten zu, signiert Anfragen mit Ihrem Passkey und präsentiert die Ergebnisse in einer <a href="/agentic-browser" class="@c3">Gesprächsoberfläche</a>, die Sie per Sprache konfigurieren. Keine Tabs. Keine URLs. Kein Browsen.`,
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
      downloadAstralAndSeeWhat: `Laden Sie Astral herunter und erleben Sie, wie sich agentennatives Browsen anfühlt. Keine Tabs. Sagen Sie dem Agenten einfach, was Sie brauchen.`,
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          feature: `Philosophie`,
          astral: `Kein Browsen: Agenten holen, filtern und präsentieren Daten in Ihrem Auftrag`,
          arc: `Schönes Browsen: neu gedachte Tabs, Spaces und Befehlsleiste`,
        },
        {
          feature: `Haupteingabe`,
          astral: `Sprach- oder Textbefehl an Ihren KI-Agenten`,
          arc: `Tastaturorientiertes Browsen mit ausgefeilter Befehlsleiste`,
        },
        {
          feature: `Tabs`,
          astral: `Keine: Dienste und Agenten-Workflows ersetzen Tabs`,
          arc: `Spaces, angeheftete Tabs und Auto-Archivierung`,
        },
        {
          feature: `KI-Integration`,
          astral: `Agentennativ: KI ist der Hauptantrieb, kein Seitenleisten-Feature`,
          arc: `KI-Funktionen von Arc Max (Zusammenfassungen, Fragenbeantwortung) als Zusätze`,
        },
        {
          feature: `Datenschutz`,
          astral: `Local-first, mit Passkey signierte Tokens, keine Passwörter, Schlüssel verlassen nie das Gerät`,
          arc: `In der Cloud synchronisiert über Server von The Browser Company`,
        },
        {
          feature: `Datenzugriffsmodell`,
          astral: `Strukturiertes JSON über das offene UADP-Protokoll mit Scraping-Fallback`,
          arc: `Standard-HTTP-/HTML-Rendering mit JS-Ausführung`,
        },
        {
          feature: `Dienstübergreifende Workflows`,
          astral: `Nativ: Der Agent orchestriert E-Mail, Banking und Shopping in einer Anfrage`,
          arc: `Manuell: Der Benutzer öffnet Tabs für jeden Dienst`,
        },
        {
          feature: `Offenes Protokoll`,
          astral: `Ja: UADP ist eine offene Spezifikation, die jeder implementieren kann`,
          arc: `Kein offenes Protokoll; proprietäre Sync- und KI-Schicht`,
        },
      ],
      list2: [
        {
          title: `Sie hassen Tab-Verwaltung`,
          body: `Die Auto-Archivierung von Arc war ein Schritt in die richtige Richtung. Astral beseitigt das Tab-Paradigma ganz: Ihr Agent bringt die Informationen zu Ihnen.`,
        },
        {
          title: `Sie wollen, dass KI mehr leistet`,
          body: `Arc Max fügt einem Browser KI hinzu. Astral macht KI zum Browser. Der Unterschied ist nicht kosmetisch, sondern architektonisch.`,
        },
        {
          title: `Ihnen ist Datenschutz wichtig`,
          body: `Wenn Ihnen die Cloud-Synchronisation von Arc je wie ein Kompromiss vorkam, fühlen sich das Local-first-Design von Astral und die von der Secure Enclave gestützten Passkeys an wie Heimkommen.`,
        },
      ],
      list3: [
        {
          q: `Ist Astral ein Ersatz für Arc?`,
          a: `Astral ist kein direkter Ersatz für Arc, sondern der nächste Schritt über die Vision von Arc hinaus. Arc hat neu gedacht, wie Menschen browsen. Astral entfernt die Browsing-Schicht ganz: Ein KI-Agent holt, filtert und präsentiert Ihre Daten über UADP, sodass Sie gar nicht erst einen Tab öffnen. Wenn Ihnen die Philosophie von Arc gefallen hat, führt sie bei Astral weiter.`,
        },
        {
          q: `Kann ich Astral neben Arc nutzen?`,
          a: `Ja. Astral ist eine native Tauri-2-Desktop-Anwendung und läuft problemlos neben Arc, Chrome oder jedem anderen Browser. Nutzen Sie Arc für interaktive Webseiten und schön organisierte Spaces; nutzen Sie Astral, wenn Ihr Agent eine Aufgabe erledigen soll, ohne dass Sie überhaupt einen Browser öffnen.`,
        },
        {
          q: `Hat Astral eine visuelle Browsing-Oberfläche wie Arc?`,
          a: `Astral hat eine UI, eine Gesprächsoberfläche und strukturierte Datenpanels, die von ComponentConfig gerendert werden, aber es rendert keine beliebigen Webseiten. Die Oberfläche ist darauf ausgelegt, Antworten des Agenten zu lesen und Dienste zu verwalten, nicht für klassische tabbasierte Navigation.`,
        },
        {
          q: `Was passiert mit den Spaces und Easels von Arc in einem agentischen Workflow?`,
          a: `Arc Spaces sind eine großartige Möglichkeit, offene Tabs zu organisieren. In Astral organisieren Sie stattdessen Dienste und Agenten-Workflows. ComponentConfig lässt Ihren Agenten Panels, Karten und Feeds anordnen, per Sprach- oder Textbefehl gesteuert, in Ihrem lokalen Profil gespeichert und über Geräte hinweg synchronisiert.`,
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
            text: `Nicht vollständig, zumindest noch nicht. Chrome ist hervorragend darin, beliebige Webseiten zu rendern, Web-Apps auszuführen und Legacy-Seiten zu unterstützen. Astral ersetzt Chrome für die agentischen Abläufe, die Sie jeden Tag erledigen: E-Mail sichten, Bankstatus prüfen, einkaufen, Feeds lesen. Stellen Sie es sich als Chrome für Ihren KI-Agenten vor, das die wiederkehrenden Datenaufgaben übernimmt, damit Sie weniger Zeit in Tabs verbringen.`,
          },
        },
        {
          name: `Kann ich Astral und Chrome gleichzeitig nutzen?`,
          acceptedAnswer: {
            text: `Selbstverständlich. Astral läuft als native Desktop-App (Tauri 2) neben jedem Browser, den Sie schon haben. Nutzen Sie Chrome für interaktive Web-Apps und Legacy-Seiten; nutzen Sie Astral, wenn Sie einem KI-Agenten sagen wollen, dass er Ihren Posteingang prüfen, ein Paket verfolgen oder Ihren Kontoauszug zusammenfassen soll.`,
          },
        },
        {
          name: `Unterstützt Astral Chrome-Erweiterungen?`,
          acceptedAnswer: {
            text: `Nein. Astral rendert keine Webseiten, also gibt es nichts, woran sich Erweiterungen einklinken könnten. Stattdessen werden Funktionen über UADP-Dienstadapter und ComponentConfig-Layouts ergänzt. Wenn Sie auf eine bestimmte Erweiterung angewiesen sind, bleibt dieser Anwendungsfall vorerst besser in Chrome.`,
          },
        },
        {
          name: `Ist Astral für Windows, Mac und Linux verfügbar?`,
          acceptedAnswer: {
            text: `Ja. Astral ist mit Tauri 2 gebaut und zielt aus einer einzigen Codebasis auf macOS, Windows und Linux. Mobile Apps (Android und iOS) stehen auf der Roadmap. Desktop-Installer befinden sich derzeit in der Pre-Alpha-Phase; melden Sie sich an, um benachrichtigt zu werden, wenn sie erscheinen.`,
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: `Astral vs. Chrome: Warum ein Agenten-Browser einen klassischen schlägt`,
      chromeRendersPagesForHumans: `Chrome rendert Seiten für Menschen. Astral gibt KI-Agenten strukturierten Zugriff auf Ihre Daten. Vergleichen Sie Agenten-Browser und Chrome und sehen Sie, wann welcher gewinnt.`,
      breadcrumb: `Brotkrumennavigation`,
      astral: `Astral`,
      vsChrome: `vs. Chrome`,
      comparisonAgenticBrowserVsChrome: `<span class="@c1"></span> Vergleich &middot; Agenten-Browser vs. Chrome`,
      astralVsChromeWhyAn2: `Astral vs. Chrome:<br /> <span class="@c6"> Warum ein Agenten-Browser einen klassischen schlägt </span>`,
      chromeIsAMasterpieceOf: `Chrome ist ein Meisterwerk der Rendering-Engine-Technik: Es verwandelt rohes HTML in Pixel für menschliche Augen. Astral ist etwas anderes: eine Oberfläche für KI-Agenten, die über das offene <a href="/uadp" class="@c3">UADP-Protokoll</a> als strukturiertes JSON auf Ihre Daten zugreifen. Kein Rendering. Keine Tabs. Keine Formulare. Sagen Sie Ihrem Agenten einfach, was Sie brauchen, und er erledigt den Rest, signiert mit Ihrem Passkey, private Schlüssel verlassen nie Ihr Gerät.`,
      theAgenticBrowserVsChrome: `Bei der Debatte Agenten-Browser vs. Chrome geht es nicht darum, welcher eine Webseite schneller rendert. Es geht darum, ob die Zukunft des Computings überhaupt einen Browser braucht, oder einen Agenten, der schon weiß, was Sie brauchen.`,
      sideBySideAgenticBrowser: `Im direkten Vergleich: Agenten-Browser vs. Chrome`,
      feature: `Funktion`,
      agenticBrowser: `(Agenten-Browser)`,
      chrome: `Chrome`,
      whenChromeStillWins: `Wann Chrome weiterhin gewinnt`,
      astralIsComplementaryToChrome: `Astral ergänzt Chrome und ist kein Drop-in-Ersatz. Seien wir ehrlich über die Grenzen.`,
      whenAstralWins: `Wann Astral gewinnt`,
      agenticWorkflowsWhereYouWant: `Agentische Abläufe, bei denen Sie Ergebnisse wollen, keine Browser-Sitzung.`,
      frequentlyAskedQuestions: `Häufig gestellte Fragen`,
      whatIsAnAgenticBrowser: `Was ist ein Agenten-Browser?`,
      aboutUadp: `Über UADP`,
      astralVsArc: `Astral vs. Arc`,
      astralVsDia: `Astral vs. Dia`,
      readyToBrowseWithAn: `Bereit, mit einem Agenten zu browsen?`,
      downloadAstralTalkToAn: `Laden Sie Astral herunter, sprechen Sie mit einem KI-Agenten und überzeugen Sie sich selbst vom Unterschied zwischen Agenten-Browser und Chrome.`,
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          feature: `Hauptoberfläche`,
          astral: `Gesprächsbasiert: Sprechen oder tippen Sie mit Ihrem KI-Agenten`,
          chrome: `Visuell: klicken, scrollen, tippen auf Webseiten`,
        },
        {
          feature: `Datenzugriff`,
          astral: `Strukturiertes JSON über UADP, kein HTML-Parsing nötig`,
          chrome: `Rendert HTML; keine strukturierte Datenschicht`,
        },
        {
          feature: `Datenschutzmodell`,
          astral: `Local-first, mit Passkey signierte Tokens, Schlüssel verlassen nie das Gerät`,
          chrome: `Cloud-synchronisiertes Profil, Cookies, Tracking durch Dritte`,
        },
        {
          feature: `Erweiterungen`,
          astral: `UADP-Dienstadapter (auf Protokollebene)`,
          chrome: `Umfangreiches Erweiterungs-Ökosystem (Manifest V3)`,
        },
        {
          feature: `KI-Integration`,
          astral: `Agentennativ: KI ist der Hauptantrieb`,
          chrome: `KI als Zusatz (Gemini Nano, optional)`,
        },
        {
          feature: `Authentifizierung`,
          astral: `WebAuthn-Passkeys, gestützt auf Secure Enclave / TPM`,
          chrome: `Passwörter + optionale Passkey-Unterstützung`,
        },
        {
          feature: `Funktioniert mit Ihrem Agenten`,
          astral: `Ja: durchgängig für agentengesteuerte Abläufe gebaut`,
          chrome: `Teilweise: Agenten können über CDP steuern, nicht nativ`,
        },
        {
          feature: `Bündelt Dienste`,
          astral: `Ja: E-Mail, Banking, Shopping und Social in einer Agenten-Oberfläche`,
          chrome: `Nein: erfordert getrennte Tabs pro Dienst`,
        },
      ],
      list2: [
        {
          title: `Beliebige Webseiten`,
          body: `Hat ein Dienst kein UADP-Manifest und keinen Scraping-Adapter, rendert Chrome ihn, Astral nicht. Komplexe SPAs, interaktive Dashboards und Legacy-Intranet-Apps bleiben in Chrome.`,
        },
        {
          title: `Browser-Gaming & WebGL`,
          body: `Astral hat keine Rendering-Engine. Spiele, WebGL-Erlebnisse und umfangreiche interaktive Webanwendungen sind fest Chrome-Territorium.`,
        },
        {
          title: `DevTools & Webentwicklung`,
          body: `Die Chrome DevTools bleiben der Goldstandard für Frontend-Debugging. Wenn Sie eine Webseite bauen oder untersuchen, ist Chrome das richtige Werkzeug.`,
        },
      ],
      list3: [
        {
          title: `E-Mail sichten`,
          body: `„Fasse meine ungelesenen E-Mails zusammen und markiere alles von meiner Bank.“ Ein Satz ersetzt zwanzig Minuten Tab-Verwaltung.`,
        },
        {
          title: `Banking & Finanzen`,
          body: `Kontostände prüfen, ungewöhnliche Transaktionen entdecken und eine wöchentliche Ausgabenübersicht erhalten, ohne sich auf der Website einer Bank anzumelden.`,
        },
        {
          title: `Shopping & Preisverfolgung`,
          body: `„Finde das beste Angebot für Laufschuhe unter 120 $.“ Der Agent sucht, vergleicht und berichtet; Sie bestätigen nur.`,
        },
        {
          title: `Geplante Aufgaben`,
          body: `Lassen Sie Ihren Agenten Termine buchen, Lieferungen verfolgen und Social-Erwähnungen nach einem Zeitplan überwachen, den Sie festlegen, ganz ohne Aufsicht.`,
        },
      ],
      list4: [
        {
          q: `Ersetzt Astral Chrome?`,
          a: `Nicht vollständig, zumindest noch nicht. Chrome ist hervorragend darin, beliebige Webseiten zu rendern, Web-Apps auszuführen und Legacy-Seiten zu unterstützen. Astral ersetzt Chrome für die agentischen Abläufe, die Sie jeden Tag erledigen: E-Mail sichten, Bankstatus prüfen, einkaufen, Feeds lesen. Stellen Sie es sich als die eigene Oberfläche Ihres KI-Agenten vor, die die wiederkehrenden Datenaufgaben übernimmt, damit Sie weniger Zeit in Tabs verbringen.`,
        },
        {
          q: `Kann ich Astral und Chrome gleichzeitig nutzen?`,
          a: `Selbstverständlich. Astral läuft als native Desktop-App (Tauri 2) neben jedem Browser, den Sie schon haben. Nutzen Sie Chrome für interaktive Web-Apps und Legacy-Seiten; nutzen Sie Astral, wenn Sie einem KI-Agenten sagen wollen, dass er Ihren Posteingang prüfen, ein Paket verfolgen oder Ihren Kontoauszug zusammenfassen soll.`,
        },
        {
          q: `Unterstützt Astral Chrome-Erweiterungen?`,
          a: `Nein. Astral rendert keine Webseiten, also gibt es nichts, woran sich Erweiterungen einklinken könnten. Stattdessen werden Funktionen über UADP-Dienstadapter und ComponentConfig-Layouts ergänzt. Wenn Sie auf eine bestimmte Erweiterung angewiesen sind, bleibt dieser Anwendungsfall vorerst besser in Chrome.`,
        },
        {
          q: `Ist Astral für Windows, Mac und Linux verfügbar?`,
          a: `Ja. Astral ist mit Tauri 2 gebaut und zielt aus einer einzigen Codebasis auf macOS, Windows und Linux. Mobile Apps (Android und iOS) stehen auf der Roadmap. Desktop-Installer befinden sich derzeit in der Pre-Alpha-Phase.`,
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
            text: `Dia und Astral stellen beide KI ins Zentrum des Browser-Erlebnisses. Der entscheidende Unterschied liegt in Protokoll und Datenschutz. Astral basiert auf UADP, einem offenen Protokoll für strukturierte Daten, über das Ihr Agent per signiertem JSON auf Dienste zugreift, statt HTML zu scrapen. Ihre privaten Schlüssel verlassen nie Ihr Gerät (Secure Enclave / TPM). Dia legt mit einem proprietären Ansatz eine KI-Schicht um eine herkömmliche Browser-Engine.`,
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
            text: `Local-first heißt, dass Ihre privaten Schlüssel, Ihre Agentenkonfiguration und Ihr Daten-Cache auf Ihrem Gerät liegen. Astral nutzt WebAuthn-Passkeys, gestützt auf die Secure Enclave (macOS/iOS), das TPM (Windows) oder die StrongBox (Android). Kein Cloud-Dienst sieht je Ihren privaten Schlüssel. Die Synchronisation zwischen Geräten nutzt verschlüsselte Nutzlasten, die mit Ihrem Passkey signiert sind.`,
          },
        },
        {
          name: `Kann Astral auf Dienste zugreifen, die UADP nicht unterstützen?`,
          acceptedAnswer: {
            text: `Ja. Astral enthält eine Scraping-Adapter-Schicht: per YAML definierte Adapter, die HTML-Antworten in UADP-Schematypen normalisieren. So lassen sich auch Dienste ohne UADP-Manifest über dieselbe strukturierte Agenten-Schnittstelle erreichen. UADP-native Dienste liefern lediglich reichhaltigere, verlässlichere Daten.`,
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: `Astral vs. Dia: Eine Agenten-Browser-Alternative mit offenem Protokoll`,
      diaIsTheBrowserCompany: `Dia ist der KI-Browser von The Browser Company. Astral ist ein Local-first-Agenten-Browser mit offenem Protokoll auf Basis von UADP. Vergleichen Sie Datenschutz, Protokoll und Philosophie.`,
      breadcrumb: `Brotkrumennavigation`,
      astral: `Astral`,
      vsDia: `vs. Dia`,
      comparisonAstralVsDiaBrowser: `<span class="@c1"></span> Vergleich &middot; Astral vs. Dia-Browser`,
      astralVsDiaAnOpen2: `Astral vs. Dia:<br /> <span class="@c6"> Eine Agenten-Browser-Alternative mit offenem Protokoll </span>`,
      diaIsTheBrowserCompany2: `Dia ist die Antwort von The Browser Company auf den KI-Browser-Moment, und eine interessante. Das Erbe von Arc zu nehmen und eine KI-native Erfahrung auf eine Browser-Engine zu setzen, ist ein vernünftiger Ansatz. Wir respektieren den Anspruch.`,
      astralStartsFromADifferent: `Astral geht von einer anderen Prämisse aus: einem offenen Protokoll namens <a href="/uadp" class="@c3">UADP</a>, das KI-Agenten strukturierten Zugriff auf Ihre Daten gibt, ohne HTML zu rendern, ohne Browser-Engine und ohne dass Ihre privaten Schlüssel je einen Server berühren. Local-first, mit Passkey signiert und gebaut für das <a href="/agentic-browser" class="@c3">agentische Web</a>.`,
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
      experienceWhatLocalFirstOpen: `Erleben Sie, wie sich Local-first, offenes Protokoll und agentennatives Browsen anfühlen. Kostenloser Download, kein Konto nötig.`,
      downloadAstral: `Astral herunterladen`,
    },
    data: {
      list1: [
        {
          feature: `Modell`,
          astral: `Agentennativ: keine Browser-Engine; KI ist die gesamte Oberfläche`,
          dia: `KI-erweiterter Browser: Browser-Engine mit einer KI-Schicht obendrauf`,
        },
        {
          feature: `Protokoll`,
          astral: `Offenes UADP: strukturiertes JSON, Autodiscovery über /.well-known/uadp.json`,
          dia: `Proprietäre KI-Schicht über Standard-HTTP / HTML`,
        },
        {
          feature: `Datenschutz / Local-first`,
          astral: `Private Schlüssel verlassen nie das Gerät; lokaler SQLite-Speicher; verschlüsselte Synchronisation`,
          dia: `Cloud-gestützte KI-Funktionen; Daten werden serverseitig verarbeitet`,
        },
        {
          feature: `Passkey-Authentifizierung`,
          astral: `WebAuthn, gestützt auf Secure Enclave, TPM oder StrongBox: keine Passwörter`,
          dia: `Übliche Browser-Verwaltung von Zugangsdaten`,
        },
        {
          feature: `Scraping-Fallback`,
          astral: `YAML-Adapter normalisieren HTML in UADP-Schemas für nicht native Dienste`,
          dia: `Browser rendert HTML nativ; keine Normalisierungsschicht`,
        },
        {
          feature: `Anpassbare UI`,
          astral: `ComponentConfig: serialisierbares JSON-Layout, per Sprache editierbar, synchronisiert`,
          dia: `Standard-Browseroberfläche; KI-Seitenleiste`,
        },
        {
          feature: `Geräteübergreifende Synchronisation`,
          astral: `Mit Passkey signierte, verschlüsselte Nutzlast; keine Abhängigkeit von einer Cloud eines Drittanbieters`,
          dia: `Cloud-Synchronisation über die Infrastruktur von The Browser Company`,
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
          title: `Mit Passkey signierte Tokens`,
          body: `Jede UADP-Anfrage von Astral wird mit einem Passkey signiert, der von der sicheren Hardware Ihres Geräts gestützt wird (Secure Enclave auf Apple Silicon, TPM unter Windows). Der Dienst prüft die Signatur, ohne je Ihren privaten Schlüssel zu sehen. Null Passwörter. Null Phishing-Vektoren.`,
        },
        {
          title: `UI gesteuert durch ComponentConfig`,
          body: `Ihre UI ist serialisierbares JSON, kein fest verdrahtetes Layout. Sagen Sie Ihrem Agenten „zeig meine E-Mails im kompakten Modus links, Banking-Karten rechts“, und ComponentConfig aktualisiert sich sofort. Es wird in Ihrem lokalen Profil gespeichert und über verschlüsselte Nutzlast zwischen Geräten synchronisiert.`,
        },
      ],
      list3: [
        {
          q: `Wie unterscheidet sich Astral von Dia?`,
          a: `Dia und Astral stellen beide KI ins Zentrum des Browser-Erlebnisses. Der entscheidende Unterschied liegt in Protokoll und Datenschutz. Astral basiert auf UADP, einem offenen Protokoll für strukturierte Daten, über das Ihr Agent per signiertem JSON auf Dienste zugreift, statt HTML zu scrapen. Ihre privaten Schlüssel verlassen nie Ihr Gerät (Secure Enclave / TPM). Dia legt mit einem proprietären Ansatz eine KI-Schicht um eine herkömmliche Browser-Engine.`,
        },
        {
          q: `Ist Astral quelloffen?`,
          a: `Nein. Astral ist ein kostenloser Download, aber der Quellcode ist nicht öffentlich. Offen ist das Protokoll: Die UADP-Spezifikation ist auf GitHub unter der MIT-Lizenz veröffentlicht, sodass jeder Dienst sie implementieren und jeder Agent sie nutzen kann. Wir sind überzeugt, dass offene Protokolle für ein agentisches Web unverzichtbar sind.`,
        },
        {
          q: `Was bedeutet Local-first bei Astral?`,
          a: `Local-first heißt, dass Ihre privaten Schlüssel, Ihre Agentenkonfiguration und Ihr Daten-Cache auf Ihrem Gerät liegen. Astral nutzt WebAuthn-Passkeys, gestützt auf die Secure Enclave (macOS/iOS), das TPM (Windows) oder die StrongBox (Android). Kein Cloud-Dienst sieht je Ihren privaten Schlüssel. Die Synchronisation zwischen Geräten nutzt verschlüsselte Nutzlasten, die mit Ihrem Passkey signiert sind.`,
        },
        {
          q: `Kann Astral auf Dienste zugreifen, die UADP nicht unterstützen?`,
          a: `Ja. Astral enthält eine Scraping-Adapter-Schicht: per YAML definierte Adapter, die HTML-Antworten in UADP-Schematypen normalisieren. So lassen sich auch Dienste ohne UADP-Manifest über dieselbe strukturierte Agenten-Schnittstelle erreichen. UADP-native Dienste liefern lediglich reichhaltigere, verlässlichere Daten.`,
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
      useCases: `Anwendungsfälle`,
      email: `E-Mail`,
      banking: `Banking`,
      shopping: `Shopping`,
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
    defaultDescription: `Astral ist ein Agenten-Browser auf Basis von UADP (Universal Agentic Data Protocol). Ein KI-first-Browser, der jeden Dienst bündelt, den Ihr Agent berührt: E-Mail, Banking, Shopping und mehr. Keine Tabs, keine Formulare: Sagen Sie Ihrem Agenten einfach, was Sie brauchen.`,
    imageAlt: `Astral — Der Agenten-Browser`,
    keywords: `Agenten-Browser, KI-Agenten-Browser, KI-first-Browser, Universal Agentic Data Protocol, UADP, Arc-Browser-Alternative, Dia-Browser-Alternative, Perplexity-Comet-Alternative, agentischer Banking-Browser, agentischer E-Mail-Browser, agentischer Shopping-Browser, KI-Browser, Browser ohne Tabs, agentengesteuerter Browser, PerseuSoft Astral`,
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
