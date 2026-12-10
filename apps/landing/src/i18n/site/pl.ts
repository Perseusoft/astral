import type { SiteOverride } from "./types";

/** Site texts for locale `pl`. Every key of `./en.ts` is translated; rules in `./README.md`. */
export const pl: SiteOverride = {
  home: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Czym jest Astral i czym różni się od Chrome czy Arc?`,
          acceptedAnswer: {
            text: `Astral to przeglądarka agentowa na erę agentów: agenci AI i Ty pracujecie w tych samych prawdziwych kartach przeglądarki. Agenci programistyczni łączą się przez MCP, by sterować i testować strony, które budujesz, a Ty to oglądasz, a własni agenci Astral używają UADP (Universal Agentic Data Protocol), by docierać do usług przez dane strukturalne zamiast HTML.`,
          },
        },
        {
          name: `Czym jest UADP (Universal Agentic Data Protocol)?`,
          acceptedAnswer: {
            text: "UADP to specyfikacja protokołu, dzięki której usługi mogą opisywać i udostępniać agentom AI dane ustrukturyzowane jako JSON zamiast HTML, wykrywane przez /.well-known/uadp.json. Daje agentom typowaną alternatywę dla scrapowania stron.",
          },
        },
        {
          name: `Czy Claude Code, Cursor lub inni klienci MCP mogą używać Astral?`,
          acceptedAnswer: {
            text: `Tak, zweryfikowane na macOS i Linuksie (zaimplementowane, ale jeszcze niezweryfikowane w Windows). Astral to serwer MCP: połącz Claude Code, Cursor, VS Code lub dowolnego klienta MCP jednym kliknięciem w Settings > Developer. Agenci sterują prawdziwymi kartami, uruchamiają testy z raportami kroków, zrzutami ekranu i, na macOS, wideo, zapisują powtarzalne testy w .astral/tests powiązane ze zgłoszeniami oraz czytają sieć, konsolę, błędy i wydajność. Dane logowania pochodzą z systemowego pęku kluczy i nigdy nie są pokazywane agentowi.`,
          },
        },
        {
          name: `Czy Astral jest darmowy?`,
          acceptedAnswer: {
            text: `Tak. Astral to darmowe pobranie. Działa lokalnie w Windows, macOS i Linuksie dzięki Tauri. Dane logowania zostają w systemowym pęku kluczy. Połączone usługi i dostawcy AI przetwarzają żądania, które do nich wysyłasz.`,
          },
        },
        {
          name: `Jak Astral wypada na tle Perplexity Comet lub przeglądarki Dia?`,
          acceptedAnswer: {
            text: `Comet i Dia dodają asystenta AI do tradycyjnej przeglądarki. Astral jest zbudowany wokół agentów: zewnętrzni agenci programistyczni łączą się przez MCP i pracują w tych samych kartach, które widzisz, z uprawnieniami, zgodą i dziennikiem audytu, a usługi mówiące UADP zwracają dane strukturalne, które Astral wyświetla jako adaptacyjne komponenty interfejsu zamiast HTML.`,
          },
        },
      ],
    },
    t: {
      astralYourAiAgentIn: `Astral — Twój agent AI w prawdziwych kartach przeglądarki`,
      astralIsTheAgenticBrowser: "Astral to przeglądarka agentowa: Ty i agenci AI pracujecie w tych samych prawdziwych kartach. Połącz Claude Code, Cursor lub dowolnego klienta MCP.",
      skipToContent: `Przejdź do treści`,
      yourDevelopmentLoop: `TWOJA PĘTLA PROGRAMISTYCZNA`,
      connectBuildVerifyRepeat: `Połącz. Buduj. Sprawdzaj. Powtarzaj.`,
      startWithTheWorkflowYou: `Zacznij od przepływu pracy, którego potrzebujesz. Szczegóły otworzysz, gdy będziesz gotowy.`,
      connectYourCodingAgent: `Połącz swojego agenta programistycznego`,
      realTabsSharedDevtoolsAnd: `Prawdziwe karty, wspólne DevTools i kontrolowany dostęp`,
      turnAWorkingFlowInto: `Zamień działający scenariusz w test do wielokrotnego użytku`,
      stepReportsScreenshotsAndTests: `Raporty kroków, zrzuty ekranu i testy zapisane w Twoim repozytorium`,
      takeTheSameTestsInto: `Przenieś te same testy do CI`,
      exploreTheRunnerAndIts: `Poznaj runner i jego aktualną dostępność`,
      beyondTheDevelopmentLoop: `POZA PĘTLĄ PROGRAMISTYCZNĄ`,
      stillYourEverydayBrowser: `Wciąż Twoja codzienna przeglądarka.`,
      chatWithPagesKeepYour: `Rozmawiaj ze stronami, miej zakładki pod ręką i wprowadź lokalne aplikacje do swojego obszaru roboczego.`,
      browseChatAndInspect: `Przeglądaj, rozmawiaj i sprawdzaj`,
      pageContextAndDevtoolsFor: `Kontekst strony i DevTools dla Ciebie i Twojego agenta`,
      makeTheWorkspaceYours: `Dopasuj obszar roboczy do siebie`,
      bookmarksAndLocalAppPlugins: `Zakładki i wtyczki lokalnych aplikacji`,
      meetUadpAstralSStructured: `<strong>Poznaj UADP, protokół danych strukturalnych Astral.</strong><br />Zobacz, jak agenci pracują z połączonymi usługami.`,
      aFewMoreThings: `JESZCZE KILKA RZECZY`,
      beforeYouGetStarted: `Zanim zaczniesz.`,
      exploreTheUadpPlayground: `Wypróbuj UADP Playground ↗`,
    },
  },
  agenticBrowser: {
    faqItems: [
      {
        q: `Czym jest przeglądarka agentowa?`,
        a: "Przeglądarka agentowa to przeglądarka, w której agent AI pracuje obok Ciebie w tych samych prawdziwych kartach, a nie w ukrytej sesji. Astral jest zbudowany wokół tego modelu: agenci programistyczni łączą się przez MCP, a Ty widzisz każde działanie.",
      },
      {
        q: `Czym przeglądarka agentowa różni się od zwykłego chatbota AI?`,
        a: "Chatbot odpowiada na podstawie danych treningowych. Przeglądarka agentowa daje agentowi karty do otwierania, czytania i klikania, dzięki czemu może sprawdzić przebieg lub poszukać czegoś na prawdziwej stronie, gdy Ty patrzysz.",
      },
      {
        q: `Czy przeglądarka agentowa jest bezpieczna?`,
        a: "Astral jest local-first: zakładki i hasła zostają na Twoim urządzeniu, a dane logowania i Twoje własne klucze modeli leżą w systemowym pęku kluczy i nigdy nie są pokazywane agentowi. Ty wybierasz, z których kart i narzędzi agent może korzystać, a każde wywołanie jest zapisywane.",
      },
      {
        q: `Czy Astral zastępuje moją obecną przeglądarkę?`,
        a: "Nie. Astral to przeglądarka uzupełniająca do pracy z agentami AI, na przykład do budowania i testowania aplikacji webowych z agentem programistycznym. Wyświetla zwykłe strony, więc możesz go używać także do codziennego przeglądania, a obecną przeglądarkę zachować obok.",
      },
      {
        q: `Czym jest UADP i po co przeglądarce agentowej?`,
        a: `UADP (Universal Agentic Data Protocol) to strukturalny protokół JSON, dzięki któremu usługi udostępniają dane w formacie, który agenci mogą czytać bezpośrednio. Bez protokołu takiego jak UADP agenci muszą scrapować HTML: to kruche, wolne i łatwe do zepsucia. UADP daje agentom niezawodny, typowany interfejs.`,
      },
      {
        q: `Kiedy Astral będzie dostępny?`,
        a: `Astral jest obecnie w fazie pre-alpha. Trwają prace nad architekturą i rdzeniem protokołu. Wersje na pulpit dla macOS, Windows i Linuksa są dostępne w sekcji pobierania.`,
      },
    ],
    t: {
      whatIsAnAgenticBrowser: `Czym jest przeglądarka agentowa? — Astral`,
      anAgenticBrowserReplacesTabs: "Przeglądarka agentowa to taka, w której agenci AI pracują w tych samych prawdziwych kartach co Ty. Zobacz, jak Astral robi to dzięki MCP i UADP.",
      pillarGuideAgenticBrowsing: `<span class="@c1"></span> Przewodnik podstawowy &middot; Przeglądanie agentowe`,
      whatIsAn: `Czym jest`,
      agenticBrowser: `przeglądarka agentowa?`,
      aNewCategoryOfSoftware: "Przeglądarka, w której agenci AI pracują w tych samych prawdziwych kartach co Ty, w ramach uprawnień, które ustawiasz, a każde działanie jest dla Ciebie widoczne.",
      howAstralWorks: `Jak działa Astral`,
      astralSArchitectureHasFour: "Trzy rzeczy kształtują działanie Astral:",
      whyUadpMatters: `Dlaczego UADP ma znaczenie`,
      uadpUniversalAgenticDataProtocol: "<a href=\"/uadp\" class=\"@c3\">UADP (Universal Agentic Data Protocol)</a> to specyfikacja tego, jak usługi opisują swoje dane agentom. Bez wspólnej umowy każdy agent musi uczyć się każdej strony po swojemu.",
      uadpDefines52CanonicalSchema: `UADP definiuje 52 kanoniczne typy schematów w 10 kategoriach usług: posty społecznościowe, transakcje finansowe, artykuły, wydarzenia kalendarza, wiadomości, produkty i więcej. Gdy usługa mówi UADP, agent może ją niezawodnie odpytywać, porównywać dane między usługami i wykonywać działania, nie czytając ani jednej linii HTML.`,
      servicesThatDonTYet: "UADP jest publikowany jako otwarta specyfikacja: <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">zajrzyj na GitHub</a>.",
      agenticBrowserVsAiChatbot: `Przeglądarka agentowa kontra chatbot AI`,
      thisDistinctionMattersAnAi: "Chatbot odpowiada na podstawie danych treningowych w oknie czatu. Przeglądarka agentowa daje agentowi prawdziwą przeglądarkę do pracy.",
      anAiFirstBrowserLike: "W Astral agent czyta i klika w prawdziwych kartach, które widzisz, w ramach ustawionych przez Ciebie uprawnień, a Ty możesz go w każdej chwili zatrzymać. Model rozumuje; przeglądarka jest miejscem, w którym dzieje się praca.",
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      keepExploring: `Czytaj dalej`,
      seeAgentDrivenBrowsingIn: `Zobacz przeglądanie sterowane przez agenta w akcji`,
      downloadAstralAndAskIts: "Pobierz Astral, połącz agenta programistycznego i patrz, jak pracuje w Twoich kartach.",
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          title: "Prawdziwe karty",
          body: "Astral to przeglądarka desktopowa zbudowana na Tauri i Solid.js. Strony ładują się w prawdziwych kartach, a to, co robi tam agent, widzisz Ty.",
        },
        {
          title: "Twój agent łączy się przez MCP",
          body: "Claude Code, Cursor, VS Code lub dowolny klient MCP steruje kartami, które z nim współdzielisz, w ramach wybranych przez Ciebie uprawnień, a każde wywołanie trafia do dziennika audytu.",
        },
        {
          title: "Tryb Browse w czacie",
          body: "Z włączonym Browse czat Astral może otworzyć kartę, ją przeczytać i w niej klikać na Twoim własnym kluczu modelu. Przed wysłaniem, zapłatą lub usunięciem czegokolwiek pyta Cię o zgodę.",
        },
      ],
      list2: [
        {
          label: `Czym jest UADP?`,
        },
        {
          label: `Astral kontra Chrome`,
        },
        {
          label: `Astral kontra Arc`,
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: "Agenci powinni pracować tam, gdzie możesz ich widzieć.",
        body: "Ukrytej sesji automatyzacji trudno zaufać. Agent powinien działać w prawdziwej karcie, z widocznymi krokami, uprawnieniami ustawionymi przez Ciebie i przyciskiem zatrzymania w zasięgu ręki.",
      },
      {
        title: `Agenci nie powinni scrapować tego, o co można zapytać.`,
        body: `Scrapowanie HTML w celu wydobycia danych to jak czytanie komuś na głos całej gazety, gdy chciał poznać jeden fakt. Jeśli usługa może udostępnić dane strukturalne, musi to zrobić. UADP jest taką umową.`,
      },
      {
        title: "Sekrety zostają poza modelem.",
        body: "Dane logowania należą do systemowego pęku kluczy. Astral sam wpisuje zapisane dane i maskuje je w każdym wyniku, więc agent może użyć logowania, nigdy go nie czytając.",
      },
      {
        title: `Agenci potrzebują wskazówek, a nie zgadywania.`,
        body: `ai_hints to pełnoprawne pole UADP: czytelne maszynowo wskazówki pisane przez twórców usług dla agentów, którzy korzystają z ich danych. Co jest nieaktualne? Jakie działania są typowe? Co agent powinien traktować priorytetowo? To kwestie na poziomie protokołu, a nie dopiski na końcu.`,
      },
      {
        title: `Otwarte protokoły pokonują zamknięte ogrody.`,
        body: `Sieć wygrała, bo HTTP i HTML były otwarte. Poczta elektroniczna się upowszechniła, bo SMTP był otwarty. UADP jest otwarty. Każda usługa może go zaimplementować, każdy agent może z niego korzystać, każdy programista może go rozszerzać. Zamknięty protokół dostępu do danych dla agentów powtórzyłby każdy błąd ery platform.`,
      },
    ],
    articleJsonLd: {
      headline: `Manifest sieci agentowej`,
      description: "Pięć tez o tym, jak agenci AI powinni pracować z siecią: w widocznych kartach, na danych ustrukturyzowanych, z sekretami poza modelem.",
      author: {
        name: `PerseuSoft`,
      },
      publisher: {
        name: `PerseuSoft`,
      },
    },
    t: {
      theAgenticWebManifestoAstral: `Manifest sieci agentowej — Astral`,
      nineThesesOnWhyThe: "Pięć tez o tym, jak agenci AI powinni pracować z siecią: w widocznych kartach, na danych ustrukturyzowanych, z sekretami poza modelem.",
      published20260417Perseusoft: `<span class="@c5"></span> Opublikowano 17.04.2026 &middot; PerseuSoft`,
      the: `Manifest sieci`,
      agenticWebManifesto: `<span class="@c6"> agentowej </span> <br />`,
      theWebWasDesignedFor: `Sieć zaprojektowano dla ludzi czytających HTML. Agenci zasługują na więcej.`,
      theseArenTPredictionsThey: `To nie są prognozy. To ograniczenia projektowe, wokół których budujemy dziś Astral. Sieć agentowa nie jest funkcją odległej przeglądarki przyszłości: to inny rodzaj oprogramowania, zbudowany na innych założeniach, z innym protokołem u podstaw.`,
      ifYouThinkTheseConstraints: `Jeśli uważasz, że te ograniczenia są słuszne, przeczytaj <a href="/uadp" class="@c4">specyfikację protokołu UADP</a>, <a href="/#download" class="@c7">pobierz Astral</a> i buduj na nim. Protokół jest otwarty.`,
      perseusoftApril2026: `&mdash; PerseuSoft, kwiecień 2026`,
      readyToBrowseDifferently: `Gotowy przeglądać inaczej?`,
      astralIsWhereTheManifesto: "W Astral manifest zaczyna nabierać kształtu: agenci pracują w Twoich prawdziwych kartach, a Ty zachowujesz kontrolę.",
      downloadAstral: `Pobierz Astral`,
      readTheUadpSpec: `Przeczytaj specyfikację UADP`,
    },
  },
  uadp: {
    faqItems: [
      {
        q: `Czym jest UADP?`,
        a: `UADP (Universal Agentic Data Protocol) to otwarty protokół, który pozwala usługom udostępniać dane jako strukturalny JSON zamiast HTML. Agenci AI odpytują punkty końcowe UADP bezpośrednio i dostają typowane obiekty, na których mogą rozumować i działać, bez parsowania HTML.`,
      },
      {
        q: `Jak działa autodiscovery UADP?`,
        a: `Usługa publikuje pod adresem /.well-known/uadp.json manifest opisujący jej punkty końcowe, obsługiwane typy schematów i wymagania uwierzytelniania. Klient UADP Astral pobiera ten manifest przy pierwszym kontakcie i zapisuje go w pamięci podręcznej. Agent wie wtedy dokładnie, jakich danych usługa może dostarczyć.`,
      },
      {
        q: "Czy specyfikacja UADP jest publiczna?",
        a: "Tak. Specyfikacja UADP jest opublikowana na GitHubie na licencji MIT, więc każda usługa może ją wdrożyć bez opłat licencyjnych. Sam Astral to darmowe pobranie, a jego kod źródłowy nie jest publiczny.",
      },
    ],
    serviceCategories: [
      {
        name: `Społeczności`,
      },
      {
        name: `Finanse`,
      },
      {
        name: `Handel`,
      },
      {
        name: `Kalendarz`,
      },
      {
        name: `Komunikatory`,
      },
      {
        name: `Treści`,
      },
      {
        name: `Muzyka`,
      },
      {
        name: `Mapy`,
      },
      {
        name: `Jedzenie`,
      },
      {
        name: `Poczta`,
      },
    ],
    t: {
      uadpUniversalAgenticDataProtocol: `UADP — Universal Agentic Data Protocol`,
      uadpIsTheOpenProtocol: "UADP to otwarty protokół, dzięki któremu agenci AI czytają dane usług jako ustrukturyzowany JSON zamiast HTML: autowykrywanie i rejestr schematów.",
      openProtocolAgentReadableWeb: `<span class="@c8"></span> Otwarty protokół &middot; Sieć czytelna dla agentów`,
      uadp: `UADP`,
      universalAgenticDataProtocol: `Universal Agentic Data Protocol`,
      aProtocolThatGivesAi: `Protokół, który daje agentom AI bezpośredni, strukturalny dostęp do danych usług: bez scrapowania HTML, bez automatyzacji przeglądarki, bez zgadywania. Po prostu typowany JSON, na którym agenci mogą rozumować.`,
      viewOnGithub: `Zobacz na GitHubie`,
      whatIsAnAgenticBrowser: `Czym jest przeglądarka agentowa? &rarr;`,
      theProblemWithHtmlFor: `Problem z HTML dla agentów`,
      everyWebsiteOnTheInternet: `Każda strona w internecie została zbudowana dla ludzkich oczu. Dane, na których Ci naprawdę zależy, czyli saldo, skrzynka pocztowa, stan zamówienia, są ukryte w szablonach HTML, komponentach Reacta i JavaScripcie, który działa tylko w środowisku przeglądarki. Agenci nie mogą z tego efektywnie korzystać.`,
      theCurrentStateOfThe: `Obecny stan wiedzy to automatyzacja przeglądarki: agenci uruchamiają instancję Chromium, wchodzą na adres URL, czekają na wyrenderowanie JavaScriptu, parsują DOM i mają nadzieję, że układ nie zmienił się od ostatniej aktualizacji adaptera. To wolne, kruche i zawodzi po cichu.`,
      uadpSolvesThisAtThe: `UADP rozwiązuje to na poziomie protokołu. Zamiast czytać strony, agenci dostają dane udostępniane przez usługi. Zamiast scrapować, odpytują. Zamiast parsowania zależnego od układu, dostają typowane obiekty schematu.`,
      uadpIn60Seconds: `UADP w 60 sekund`,
      whatTheProtocolDefines: `Co definiuje protokół`,
      autodiscoveryWellKnownUadpJson: `Autodiscovery — <code class="@c9">/.well-known/uadp.json</code>`,
      anyServiceThatSupportsUadp: `Każda usługa obsługująca UADP publikuje manifest pod ustaloną ścieżką. Astral pobiera go przy pierwszym kontakcie. Bez ręcznej konfiguracji.`,
      schemaRegistry10Categories52: `Rejestr schematów — 10 kategorii, 52 typy`,
      everyUadpObjectCarriesGuaranteed: `Każdy obiekt UADP ma gwarantowane pola bazowe: <code class="@c10">uadp_type</code>, <code class="@c10">id</code>, <code class="@c10">ts</code>, <code class="@c10">label</code>, <code class="@c10">ext</code>. Pola specyficzne dla usługi leżą w przestrzeniach nazw <code class="@c10">ext.*</code>.`,
      aiHintsContextForAgents: `ai_hints — kontekst dla agentów, nie dla użytkowników`,
      uadpManifestsAndResponsesInclude: `Manifesty i odpowiedzi UADP zawierają pole <code class="@c10">ai_hints</code>: dowolne wskazówki pisane dla agenta i niewyświetlane użytkownikowi. Opisują, jak paginować, jakie działania są typowe, które dane są nieaktualne i co agent powinien traktować priorytetowo.`,
      whyAgentsNeedAProtocol: `Dlaczego agenci potrzebują protokołu`,
      theHistoryOfTheWeb: `Historia sieci to historia protokołów: HTTP do transportu, HTML do dokumentów, CSS do stylu. Każdy protokół rozwiązywał problem koordynacji: dawał wydawcom i przeglądarkom wspólną umowę, aby każda ze stron mogła rozwijać się niezależnie.`,
      theAgenticWebNeedsThe: `Sieć agentowa potrzebuje tego samego. Bez UADP każdy zespół agentów AI buduje własną warstwę scrapującą dla każdej usługi, a te warstwy psują się za każdym razem, gdy usługa zmienia układ. Z UADP usługi udostępniają stabilne API, agenci korzystają z typowanego schematu, a obie strony mogą rozwijać się niezależnie.`,
      thisIsTheSameBet: `To ten sam zakład, który sieć podjęła w 1994 roku: ustandaryzować protokół i pozwolić, by ekosystem rósł na nim. UADP to taki zakład dla agentów. Poznaj specyfikację i implementację na <a href="https://github.com/joseespana/uadp-protocol" target="_blank" rel="noopener" class="@c4">github.com/joseespana/uadp-protocol</a>.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      relatedPages: `Powiązane strony`,
      talkToAnAgentThat: "Przeczytaj specyfikację, a potem wypróbuj Astral",
      astralSAgentWorksOn: "Astral zawiera klienta UADP, który wykrywa manifesty usług i czyta ich typy schematów. Przeczytaj specyfikację, a potem pobierz przeglądarkę.",
      downloadAstral: `Pobierz Astral`,
      readTheSpec: `Przeczytaj specyfikację`,
    },
    data: {
      list1: [
        {
          title: `Autodiscovery`,
          body: `Usługa publikuje /.well-known/uadp.json. Astral go znajduje, parsuje manifest i wie, jakie dane są dostępne, zanim agent o cokolwiek zapyta.`,
        },
        {
          title: `Typowany schemat`,
          body: `52 kanoniczne typy w 10 kategoriach. Każde uadp:transaction ma te same gwarantowane pola. Agenci nie dostosowują się do każdej usługi osobno, tylko czytają schemat.`,
        },
      ],
      list2: [
        {
          label: `Czym jest przeglądarka agentowa?`,
        },
        {
          label: `Manifest sieci agentowej`,
        },
      ],
    },
  },
  notFound: {
    t: {
      pageNotFoundAstral: `Nie znaleziono strony | Astral`,
      thisPageDoesNotExist: `Ta strona nie istnieje.`,
      nothingHere: `Nic tu nie ma.`,
      thePageYouAskedFor: `Strona, o którą prosisz, nie istnieje albo została przeniesiona.`,
      backToTheHomePage: `Wróć na stronę główną`,
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Czy Astral zastępuje Arc?`,
          acceptedAnswer: {
            text: "Nie bezpośrednio. Arc na nowo zaprojektował to, jak ludzie przeglądają sieć; Astral jest zbudowany tak, by agenci AI i Ty pracowali w tych samych prawdziwych kartach. Możesz używać obu równolegle.",
          },
        },
        {
          name: `Czy mogę używać Astral razem z Arc?`,
          acceptedAnswer: {
            text: "Tak. Astral to natywna aplikacja desktopowa na Tauri 2, która działa obok Arc, Chrome lub dowolnej innej przeglądarki. Używaj Arc dla Spaces i paska poleceń; używaj Astral, gdy chcesz, by agent AI pracował w Twoich kartach.",
          },
        },
        {
          name: `Czy Astral ma wizualny interfejs przeglądania jak Arc?`,
          acceptedAnswer: {
            text: "Tak. Astral ma prawdziwe karty i wyświetla zwykłe strony, a do tego panel czatu, zakładki i szufladę DevTools. Nie ma Spaces ani Easels z Arc.",
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: `Astral kontra Arc: agentowa alternatywa dla przeglądarki Arc`,
      arcReimaginedBrowsingForHumans: "Arc na nowo wymyślił przeglądanie dla ludzi. Astral to przeglądarka, w której agenci AI pracują w tych samych kartach co Ty. Porównaj je.",
      breadcrumb: `Ścieżka nawigacji`,
      astral: `Astral`,
      vsArc: `kontra Arc`,
      comparisonAgenticBrowserVsArc: `<span class="@c8"></span> Porównanie &middot; Przeglądarka agentowa kontra Arc`,
      astralVsArcTheAgentic2: `Astral kontra Arc:<br /> <span class="@c6"> agentowa alternatywa dla przeglądarki Arc </span>`,
      arcIsGenuinelyBeautifulThe: `Arc jest naprawdę piękny. The Browser Company wyznaczyło nowy standard tego, jak przeglądarka może wyglądać i się zachowywać: Spaces, Easels, Little Arc, pasek poleceń. To najbardziej przemyślane UX przeglądarki od lat i mówimy to szczerze.`,
      astralIsTheNextStep: "Astral zadaje inne pytanie: co by było, gdyby Twój agent AI pracował w tych samych prawdziwych kartach co Ty? Agenci programistyczni łączą się przez MCP, a Ty widzisz każde działanie, a usługi mogą opisywać agentom swoje dane przez otwarty <a href=\"/uadp\" class=\"@c3\">protokół UADP</a>. Przeczytaj, czym jest <a href=\"/agentic-browser\" class=\"@c3\">przeglądarka agentowa</a>.",
      sideBySideAgenticAlternative: `Porównanie: agentowa alternatywa kontra przeglądarka Arc`,
      dimension: `Wymiar`,
      agentic: `(agentowy)`,
      arc: `Arc`,
      ifYouLovedArcYou: `Jeśli pokochałeś Arc, pokochasz Astral`,
      arcUsersTendToShare: `Użytkownicy Arc zwykle mają podobne nastawienie: chcą, by komputer działał inteligentnie, a nie tylko wyświetlał strony. Astral doprowadza ten instynkt do logicznego końca.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      whatIsAnAgenticBrowser: `Czym jest przeglądarka agentowa?`,
      aboutUadp: `O UADP`,
      astralVsChrome: `Astral kontra Chrome`,
      astralVsDia: `Astral kontra Dia`,
      takeTheNextStepBeyond: `Zrób kolejny krok poza Arc`,
      downloadAstralAndSeeWhat: "Pobierz Astral i przekonaj się, jak to jest współdzielić karty z agentem AI.",
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          feature: `Filozofia`,
          astral: "Przeglądarka współdzielona z agentami AI: prawdziwe karty i agent pracujący obok Ciebie",
          arc: `Piękne przeglądanie: na nowo pomyślane karty, przestrzenie i pasek poleceń`,
        },
        {
          feature: `Karty`,
          astral: "Prawdziwe karty; agent pracuje w kartach, które z nim współdzielisz",
          arc: `Przestrzenie, przypięte karty i automatyczna archiwizacja`,
        },
        {
          feature: `Integracja AI`,
          astral: "Agenci łączą się przez MCP i pracują w prawdziwych kartach; tryb Browse w czacie działa na Twoim własnym kluczu modelu",
          arc: `Funkcje AI Arc Max (podsumowania, odpowiedzi na pytania) jako dodatki`,
        },
        {
          feature: `Prywatność`,
          astral: "Local-first: zakładki i hasła na Twoim urządzeniu, sekrety w systemowym pęku kluczy",
          arc: `Synchronizacja w chmurze przez serwery The Browser Company`,
        },
        {
          feature: `Otwarty protokół`,
          astral: `Tak: UADP to otwarta specyfikacja, którą każdy może zaimplementować`,
          arc: `Brak otwartego protokołu; własnościowa warstwa synchronizacji i AI`,
        },
      ],
      list2: [
        {
          title: `Chcesz, by AI robiło więcej`,
          body: "Arc Max dodaje funkcje AI do przeglądarki. W Astral Twój własny agent programistyczny łączy się z przeglądarką i pracuje w tych samych kartach, które widzisz.",
        },
        {
          title: `Dbasz o prywatność`,
          body: "Jeśli synchronizacja w chmurze w Arc kiedyś wydała Ci się kompromisem, Astral trzyma zakładki i hasła na Twoim urządzeniu, a sekrety w systemowym pęku kluczy.",
        },
      ],
      list3: [
        {
          q: `Czy Astral zastępuje Arc?`,
          a: "Nie bezpośrednio. Arc na nowo zaprojektował to, jak ludzie przeglądają sieć; Astral jest zbudowany tak, by agenci AI i Ty pracowali w tych samych prawdziwych kartach. Możesz używać obu równolegle.",
        },
        {
          q: `Czy mogę używać Astral razem z Arc?`,
          a: "Tak. Astral to natywna aplikacja desktopowa na Tauri 2, która działa obok Arc, Chrome lub dowolnej innej przeglądarki. Używaj Arc dla Spaces i paska poleceń; używaj Astral, gdy chcesz, by agent AI pracował w Twoich kartach.",
        },
        {
          q: `Czy Astral ma wizualny interfejs przeglądania jak Arc?`,
          a: "Tak. Astral ma prawdziwe karty i wyświetla zwykłe strony, a do tego panel czatu, zakładki i szufladę DevTools. Nie ma Spaces ani Easels z Arc.",
        },
      ],
    },
  },
  vsChrome: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Czy Astral zastępuje Chrome?`,
          acceptedAnswer: {
            text: "Nie całkowicie — przynajmniej jeszcze nie. Chrome ma bogaty ekosystem rozszerzeń i to w nim testowana jest większość stron. Astral to przeglądarka uzupełniająca do pracy z agentami AI: budowanie i testowanie aplikacji webowych z agentem programistycznym oraz rozmowa z bieżącą stroną.",
          },
        },
        {
          name: `Czy mogę używać Astral i Chrome jednocześnie?`,
          acceptedAnswer: {
            text: "Oczywiście. Astral działa jako natywna aplikacja desktopowa (Tauri 2) obok każdej przeglądarki, którą już masz. Używaj Chrome do rozszerzeń i codziennych kont; używaj Astral, gdy chcesz, by agent programistyczny sterował Twoją aplikacją i ją testował w karcie, którą możesz obserwować.",
          },
        },
        {
          name: `Czy Astral obsługuje rozszerzenia Chrome?`,
          acceptedAnswer: {
            text: "Nie — Astral nie uruchamia rozszerzeń Chrome. Funkcje dodaje się przez wtyczki lokalnych aplikacji. Jeśli polegasz na konkretnym rozszerzeniu, do tego nadal używaj Chrome.",
          },
        },
        {
          name: `Czy Astral jest dostępny dla Windows, Maca i Linuksa?`,
          acceptedAnswer: {
            text: "Tak. Astral jest zbudowany na Tauri 2 i celuje w macOS, Windows i Linux z jednej bazy kodu. Instalatory desktopowe są w fazie pre-alpha, a Windows nie został jeszcze zweryfikowany na prawdziwej maszynie.",
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: "Astral kontra Chrome: przeglądarka agentowa czy tradycyjna",
      chromeRendersPagesForHumans: "Chrome wyświetla strony dla ludzi. Astral pozwala agentom AI pracować w tych samych prawdziwych kartach co Ty. Porównaj oba i zobacz, kiedy który wygrywa.",
      breadcrumb: `Ścieżka nawigacji`,
      astral: `Astral`,
      vsChrome: `kontra Chrome`,
      comparisonAgenticBrowserVsChrome: `<span class="@c1"></span> Porównanie &middot; Przeglądarka agentowa kontra Chrome`,
      astralVsChromeWhyAn2: `Astral kontra Chrome:<br /> <span class="@c6"> dlaczego przeglądarka agentowa pokonuje tradycyjną </span>`,
      chromeIsAMasterpieceOf: "Chrome to arcydzieło inżynierii silników renderujących — zamienia surowy HTML w piksele dla ludzkich oczu. Astral to przeglądarka innego rodzaju: prawdziwe karty, które współdzielisz z agentami AI. Agenci programistyczni łączą się przez MCP i pracują w kartach, które widzisz, a usługi mogą opisywać agentom swoje dane przez otwarty <a href=\"/uadp\" class=\"@c3\">protokół UADP</a>.",
      theAgenticBrowserVsChrome: "Spór przeglądarka agentowa kontra Chrome nie dotyczy tego, która szybciej wyświetla stronę. Chodzi o to, czy Twój agent pracuje w ukrytej sesji automatyzacji, czy w tych samych kartach, które widzisz.",
      sideBySideAgenticBrowser: `Porównanie: przeglądarka agentowa kontra Chrome`,
      feature: `Funkcja`,
      agenticBrowser: `(przeglądarka agentowa)`,
      chrome: `Chrome`,
      whenChromeStillWins: `Kiedy Chrome wciąż wygrywa`,
      astralIsComplementaryToChrome: `Astral uzupełnia Chrome, a nie zastępuje go jeden do jednego. Bądźmy szczerzy co do ograniczeń.`,
      whenAstralWins: `Kiedy wygrywa Astral`,
      agenticWorkflowsWhereYouWant: "Budowanie i sprawdzanie aplikacji webowych razem z agentem programistycznym.",
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      whatIsAnAgenticBrowser: `Czym jest przeglądarka agentowa?`,
      aboutUadp: `O UADP`,
      astralVsArc: `Astral kontra Arc`,
      astralVsDia: `Astral kontra Dia`,
      readyToBrowseWithAn: `Gotowy przeglądać z agentem?`,
      downloadAstralTalkToAn: "Pobierz Astral, połącz agenta programistycznego i sam zobacz różnicę.",
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          feature: `Główny interfejs`,
          astral: "Prawdziwe karty, czat, który potrafi przeglądać za Ciebie, i serwer MCP dla agenta programistycznego",
          chrome: `Wizualny: klikaj, przewijaj, pisz na stronach`,
        },
        {
          feature: `Dostęp do danych`,
          astral: "Wyświetla zwykłe strony; usługi publikujące UADP mogą też zwracać ustrukturyzowany JSON",
          chrome: `Renderuje HTML; brak warstwy danych strukturalnych`,
        },
        {
          feature: `Model prywatności`,
          astral: "Local-first: zakładki i hasła na Twoim urządzeniu, sekrety w systemowym pęku kluczy",
          chrome: `Profil synchronizowany w chmurze, ciasteczka, śledzenie przez strony trzecie`,
        },
        {
          feature: `Rozszerzenia`,
          astral: "Wtyczki lokalnych aplikacji; rozszerzenia Chrome nie są obsługiwane",
          chrome: `Bogaty ekosystem rozszerzeń (Manifest V3)`,
        },
        {
          feature: `Integracja AI`,
          astral: "Gotowy na agentów: serwer MCP i tryb Browse w czacie",
          chrome: `AI jako dodatek (Gemini Nano, opcjonalnie)`,
        },
        {
          feature: `Współpraca z Twoim agentem`,
          astral: `Tak: zbudowany od podstaw pod przepływy sterowane przez agenta`,
          chrome: `Częściowa: agenci mogą sterować przez CDP, nie natywnie`,
        },
      ],
      list2: [
        {
          title: "Rozszerzenia Chrome",
          body: "Astral nie uruchamia rozszerzeń Chrome. Jeśli na jakimś polegasz, do tego celu nadal używaj Chrome.",
        },
        {
          title: "Streaming z DRM",
          body: "Usługi wymagające Widevine DRM nie odtworzą się w Astral. Do nich używaj Chrome.",
        },
        {
          title: `DevTools i tworzenie stron`,
          body: `Chrome DevTools pozostają złotym standardem debugowania frontendu. Jeśli budujesz lub analizujesz stronę, Chrome to właściwe narzędzie.`,
        },
      ],
      list3: [
        {
          title: "Budowanie z agentem programistycznym",
          body: "Połącz Claude Code, Cursor lub VS Code przez MCP. Agent steruje kartą przed Tobą, a Ty patrzysz.",
        },
        {
          title: "Zachowanie testu",
          body: "Zamień działający przebieg w zapisany test z raportami kroków i zrzutami ekranu i odtwarzaj go w CI przez astral-test.",
        },
        {
          title: "Wspólne debugowanie",
          body: "Sieć, konsola, Error Inbox i wydajność strony, współdzielone z Twoim agentem.",
        },
      ],
      list4: [
        {
          q: `Czy Astral zastępuje Chrome?`,
          a: "Nie całkowicie — przynajmniej jeszcze nie. Chrome ma bogaty ekosystem rozszerzeń i to w nim testowana jest większość stron. Astral to przeglądarka uzupełniająca do pracy z agentami AI: budowanie i testowanie aplikacji webowych z agentem programistycznym oraz rozmowa z bieżącą stroną.",
        },
        {
          q: `Czy mogę używać Astral i Chrome jednocześnie?`,
          a: "Oczywiście. Astral działa jako natywna aplikacja desktopowa (Tauri 2) obok każdej przeglądarki, którą już masz. Używaj Chrome do rozszerzeń i codziennych kont; używaj Astral, gdy chcesz, by agent programistyczny sterował Twoją aplikacją i ją testował w karcie, którą możesz obserwować.",
        },
        {
          q: `Czy Astral obsługuje rozszerzenia Chrome?`,
          a: "Nie — Astral nie uruchamia rozszerzeń Chrome. Funkcje dodaje się przez wtyczki lokalnych aplikacji. Jeśli polegasz na konkretnym rozszerzeniu, do tego nadal używaj Chrome.",
        },
        {
          q: `Czy Astral jest dostępny dla Windows, Maca i Linuksa?`,
          a: "Tak. Astral jest zbudowany na Tauri 2 i celuje w macOS, Windows i Linux z jednej bazy kodu. Instalatory desktopowe są w fazie pre-alpha, a Windows nie został jeszcze zweryfikowany na prawdziwej maszynie.",
        },
      ],
    },
  },
  vsDia: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Czym Astral różni się od Dia?`,
          acceptedAnswer: {
            text: "Oba stawiają AI w centrum doświadczenia przeglądania. Astral pozwala zewnętrznym agentom, takim jak Claude Code, łączyć się przez MCP i pracować w tych samych kartach, które widzisz, oraz opiera się na UADP, otwartym protokole dla danych ustrukturyzowanych. Dane logowania zostają w systemowym pęku kluczy. Dia owija zwykłą przeglądarkę warstwą AI w podejściu zastrzeżonym.",
          },
        },
        {
          name: `Czy Astral ma otwarty kod źródłowy?`,
          acceptedAnswer: {
            text: `Nie. Astral to darmowe pobranie, ale jego kod źródłowy nie jest publiczny. Otwarty jest protokół: specyfikacja UADP jest opublikowana na GitHubie na licencji MIT, więc każda usługa może ją zaimplementować, a każdy agent z niej korzystać. Wierzymy, że otwarte protokoły są niezbędne dla sieci agentowej.`,
          },
        },
        {
          name: `Co oznacza local-first w Astral?`,
          acceptedAnswer: {
            text: "Local-first oznacza, że Twoje zakładki, hasła i zapisane testy są na Twoim urządzeniu, a sekrety, takie jak dane logowania i Twoje własne klucze modeli, zostają w systemowym pęku kluczy. Astral nie synchronizuje jeszcze między urządzeniami.",
          },
        },
        {
          name: `Czy Astral może korzystać z usług, które nie obsługują UADP?`,
          acceptedAnswer: {
            text: "Tak. Astral wyświetla zwykłe strony w prawdziwych kartach, więc możesz odwiedzić dowolną witrynę. Usługi mówiące UADP zwracają dodatkowo dane ustrukturyzowane, które agenci czytają bezpośrednio.",
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: "Astral kontra Dia: przeglądarka agentowa, otwarty protokół",
      diaIsTheBrowserCompany: "Dia to przeglądarka AI od The Browser Company. Astral to przeglądarka agentowa local-first, w której agenci AI pracują w Twoich kartach. Porównaj podejścia.",
      breadcrumb: `Ścieżka nawigacji`,
      astral: `Astral`,
      vsDia: `kontra Dia`,
      comparisonAstralVsDiaBrowser: `<span class="@c1"></span> Porównanie &middot; Astral kontra przeglądarka Dia`,
      astralVsDiaAnOpen2: `Astral kontra Dia:<br /> <span class="@c6"> alternatywna przeglądarka agentowa z otwartym protokołem </span>`,
      diaIsTheBrowserCompany2: `Dia to odpowiedź The Browser Company na moment przeglądarek AI i ciekawa odpowiedź. Wzięcie dziedzictwa Arc i nałożenie na silnik przeglądarki doświadczenia natywnego dla AI to rozsądne podejście. Szanujemy ten rozmach.`,
      astralStartsFromADifferent: "Astral wychodzi z innego założenia: Twój agent AI powinien pracować w tych samych prawdziwych kartach co Ty, a Ty patrzysz. Agenci programistyczni łączą się przez MCP, a usługi mogą opisywać agentom swoje dane przez otwarty protokół <a href=\"/uadp\" class=\"@c3\">UADP</a>. Local-first i zbudowany dla <a href=\"/agentic-browser\" class=\"@c3\">sieci agentowej</a>.",
      astralVsDiaOpenProtocol: `Astral kontra Dia: otwarty protokół spotyka przeglądarkę AI`,
      dimension: `Wymiar`,
      openProtocolLocalFirst: `(otwarty protokół, local-first)`,
      dia: `Dia`,
      whatMakesAstralDifferent: `Co wyróżnia Astral`,
      threeArchitecturalDecisionsSetAstral: `Trzy decyzje architektoniczne odróżniają Astral od każdego podejścia do przeglądarki AI.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      whatIsAnAgenticBrowser: `Czym jest przeglądarka agentowa?`,
      aboutUadp: `O UADP`,
      astralVsChrome: `Astral kontra Chrome`,
      astralVsArc: `Astral kontra Arc`,
      tryTheOpenProtocolAgentic: `Wypróbuj agentową alternatywę z otwartym protokołem`,
      experienceWhatLocalFirstOpen: "Wypróbuj przeglądanie local-first, w którym Twój agent AI pracuje w tych samych kartach co Ty. Darmowe pobranie, bez konta.",
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          feature: `Model`,
          astral: "Prawdziwe karty przeglądarki współdzielone z agentami AI przez MCP",
          dia: `Przeglądarka wzbogacona AI: silnik przeglądarki z warstwą AI na wierzchu`,
        },
        {
          feature: `Protokół`,
          astral: `Otwarty UADP: strukturalny JSON, autodiscovery przez /.well-known/uadp.json`,
          dia: `Własnościowa warstwa AI nad standardowym HTTP / HTML`,
        },
        {
          feature: `Prywatność / local-first`,
          astral: "Local-first: zakładki i hasła w lokalnej bazie danych, sekrety w systemowym pęku kluczy",
          dia: `Funkcje AI w chmurze; dane przetwarzane po stronie serwera`,
        },
        {
          feature: "Dostęp agentów",
          astral: "Serwer MCP: Claude Code, Cursor, VS Code lub dowolny klient MCP steruje kartami i uruchamia testy",
          dia: "Pasek boczny AI w przeglądarce",
        },
        {
          feature: `Otwarty protokół`,
          astral: `Specyfikacja UADP opublikowana na GitHubie (MIT); aplikacja Astral to darmowe pobranie`,
          dia: `Produkt własnościowy; brak opublikowanej specyfikacji protokołu`,
        },
      ],
      list2: [
        {
          title: `Otwarty protokół UADP`,
          body: `UADP nie jest produktem, tylko specyfikacją. Usługi publikują manifest /.well-known/uadp.json, agenci wykrywają go automatycznie, a dane wracają jako strukturalne typy schematów JSON. Bez parsowania HTML, bez kruchego scrapowania. Każdy programista może zaimplementować UADP.`,
          link: {
            label: `Przeczytaj specyfikację`,
          },
        },
        {
          title: "Agenci w Twoich prawdziwych kartach",
          body: "Połącz Claude Code, Cursor, VS Code lub dowolnego klienta MCP. Agent steruje kartą, na którą patrzysz, w ramach Twoich uprawnień, a każde wywołanie jest zapisywane.",
        },
        {
          title: "Sekrety zostają lokalnie",
          body: "Dane logowania i Twoje własne klucze modeli leżą w systemowym pęku kluczy. Testy wskazują tylko nazwę danych, a Astral je wpisuje, więc agent nigdy ich nie widzi.",
        },
      ],
      list3: [
        {
          q: `Czym Astral różni się od Dia?`,
          a: "Oba stawiają AI w centrum doświadczenia przeglądania. Astral pozwala zewnętrznym agentom, takim jak Claude Code, łączyć się przez MCP i pracować w tych samych kartach, które widzisz, oraz opiera się na UADP, otwartym protokole dla danych ustrukturyzowanych. Dane logowania zostają w systemowym pęku kluczy. Dia owija zwykłą przeglądarkę warstwą AI w podejściu zastrzeżonym.",
        },
        {
          q: `Czy Astral ma otwarty kod źródłowy?`,
          a: `Nie. Astral to darmowe pobranie, ale jego kod źródłowy nie jest publiczny. Otwarty jest protokół: specyfikacja UADP jest opublikowana na GitHubie na licencji MIT, więc każda usługa może ją zaimplementować, a każdy agent z niej korzystać. Wierzymy, że otwarte protokoły są niezbędne dla sieci agentowej.`,
        },
        {
          q: `Co oznacza local-first w Astral?`,
          a: "Local-first oznacza, że Twoje zakładki, hasła i zapisane testy są na Twoim urządzeniu, a sekrety, takie jak dane logowania i Twoje własne klucze modeli, zostają w systemowym pęku kluczy. Astral nie synchronizuje jeszcze między urządzeniami.",
        },
        {
          q: `Czy Astral może korzystać z usług, które nie obsługują UADP?`,
          a: "Tak. Astral wyświetla zwykłe strony w prawdziwych kartach, więc możesz odwiedzić dowolną witrynę. Usługi mówiące UADP zwracają dodatkowo dane ustrukturyzowane, które agenci czytają bezpośrednio.",
        },
      ],
    },
  },
  agenticDev: {
    items: [
      {
        title: `Twój agent, Twoje karty`,
        body: `Połącz Claude Code, Cursor, VS Code lub dowolnego klienta MCP jednym kliknięciem. Agenci czytają zwięzłe migawki stron oraz klikają, piszą i nawigują w prawdziwych kartach, które widzisz, jako zaufane natywne zdarzenia wejściowe.`,
      },
      {
        title: `Przebiegi testów z dowodami`,
        body: `astral.test, step i expect tworzą raport dla każdego kroku: zrzuty ekranu z narysowanym kliknięciem, dowody z sieci i konsoli, wydajność strony i opcjonalne wideo z przebiegu.`,
      },
      {
        title: `Zapisane, powtarzalne testy`,
        body: `Testy leżą w .astral/tests w Twoim repozytorium, powiązane ze zgłoszeniem, które weryfikują. Agent otwiera jeden w Astral; Ty naciskasz ▶ Play i oglądasz go w zwolnionym tempie, pauzujesz lub idziesz krok po kroku.`,
      },
      {
        title: `Dane logowania zostają w pęku kluczy`,
        body: `Skrypty odwołują się do danych logowania po nazwie. Astral sam wpisuje sekret, tylko na własnych origin projektu, i maskuje go w każdym wyniku, raporcie i logu. Agent nigdy go nie widzi.`,
      },
      {
        title: `DevTools wspólne z Twoim agentem`,
        body: `Sieć, konsola, Error Inbox, który grupuje błędy i łączy je z kliknięciem, które je wywołało, oraz wydajność strony z web vitals. Przetrwa przeładowania, a agenci czytają te same dane.`,
      },
      {
        title: `Ty zachowujesz kontrolę`,
        body: `Wybierz, które panele może widzieć agent, włączaj i wyłączaj grupy narzędzi i śledź każde wywołanie w kanale aktywności na żywo i dzienniku audytu.`,
      },
    ],
    t: {
      mcpServerMacosAndLinux: `Serwer MCP · macOS i Linux`,
      builtForAgenticDevelopment: `Zbudowany do programowania z agentami`,
      astralIsAnMcpServer: `Astral to serwer MCP do testowania stron, które budujesz. Twój agent programistyczny steruje kartą przed Tobą, a Ty widzisz dokładnie, co robi.`,
      connectInOneLine: `Połącz jedną linią`,
      turnOnDeveloperModeThen: `Włącz tryb programisty, a potem użyj konfiguracji jednym kliknięciem w Settings &rarr; Developer albo wklej do terminala polecenie, które tam zobaczysz.`,
      terminal: `Terminal`,
      commandThatAddsAstralAs: `Polecenie dodające Astral jako serwer MCP do Claude Code w macOS`,
      thePathIsWhereMacos: `Ścieżka to miejsce, w którym macOS instaluje Astral; Settings pokazuje dokładne polecenie dla Twojej instalacji. Tryb programisty jest zweryfikowany na macOS i Linuksie oraz zaimplementowany, lecz jeszcze niezweryfikowany w Windows. Cursor, VS Code, Claude Desktop i Windsurf mają tę samą konfigurację jednym kliknięciem.`,
      aTestYourAgentCan: `Test, który Twój agent może napisać, a Ty odtworzyć`,
      checkoutAstralJs: `checkout.astral.js`,
      credentialShopDemoIsA: `<code class="@c11">credential: 'shop.demo'</code> to nazwa z <code class="@c11">.astral/config.json</code>; samo hasło pochodzi z systemowego pęku kluczy i jest pokazane jako ••••••.`,
    },
  },
  bookmarks: {
    points: [
      `☆ w pasku adresu lub ⌘D / Ctrl+D zapisuje stronę; ★ pozwala zmienić jej nazwę lub przenieść do folderu.`,
      `Sekcja Bookmarks w panelu bocznym obszaru roboczego, z folderami i wyszukiwaniem ignorującym wielkość liter i akcenty.`,
      `Importy zachowują strukturę folderów, pomijają to, co już masz, i nigdy nie zapisują do plików innej przeglądarki.`,
      `Wyeksportuj wszystko jako standardowy plik HTML z zakładkami, kiedy zechcesz.`,
    ],
    t: {
      localNoAccount: `Lokalnie · bez konta`,
      bookmarksThatStayOnYour: `Zakładki, które zostają na Twoim urządzeniu`,
      bringYourBookmarksWithYou: `Przenieś zakładki jednym kliknięciem. Są przechowywane w lokalnej bazie na Twoim komputerze: bez konta, bez serwera, nic nie opuszcza urządzenia.`,
      importFrom: `Importuj z`,
      completeOnMacosWhereSome: `Pełne w macOS, gdzie dane niektórych przeglądarek wymagają Full Disk Access (lub eksportu HTML); w Windows i Linuksie działa w miarę możliwości.`,
      htmlFile: `Plik HTML`,
    },
  },
  chatBrowse: {
    points: [
      `Włącz Browse w polu czatu, a czat będzie mógł otwierać kartę, czytać ją i klikać.`,
      `Każdy krok widać na żywo w rozmowie, a Stop jest zawsze o jedno kliknięcie dalej.`,
      `Pyta, zanim cokolwiek wyśle, zapłaci lub usunie. Zapisane hasła nigdy nie trafiają do modelu.`,
      `Działa z Twoim własnym kluczem modelu: treść stron trafia tylko do dostawcy, którego wybierzesz.`,
    ],
    t: {
      previewBringYourOwnKey: `Podgląd · użyj własnego klucza`,
      aChatThatCanUse: `Czat, który potrafi używać przeglądarki`,
      noCodingAgentNeededAsk: `Nie potrzeba agenta programistycznego. Poproś czat Astral, by coś sprawdził lub wypróbował scenariusz na stronie, a on pracuje w prawdziwej karcie, gdy Ty patrzysz.`,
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
        title: `Mierzone tam, gdzie strona nie sięga`,
        body: `Kolektor działa w izolowanym świecie, więc strona nie może go zobaczyć ani sfałszować. Fazy ładowania, FCP, LCP wraz z elementem, INP oraz zasoby według typu i wagi, dla każdego dokumentu pokazanego w karcie.`,
      },
      {
        title: `Uczciwe luki`,
        body: `To, czego silnik nie potrafi zmierzyć, jest oznaczone jako niedostępne, a to, co jeszcze się nie wydarzyło, jako oczekujące. Nigdy 0.`,
      },
      {
        title: `Czy zrobiło się wolniej?`,
        body: `Ostatnie ładowania każdej strony są zachowywane, dopóki Astral jest otwarty, a każda metryka jest porównywana z ich medianą: lepiej, tak samo lub gorzej.`,
      },
      {
        title: `Te same liczby dla agenta i dla raportu`,
        body: `Agenci wywołują page_performance; raporty testów zawierają tabelę wydajności dla każdej nawigacji w przebiegu.`,
      },
      {
        title: `Agent może Ci pokazać`,
        body: `Z devtools_show agent otwiera szufladę DevTools na Issues, Network, Console lub Performance albo na czasach jednego żądania, tłumacząc, co znalazł.`,
      },
    ],
    t: {
      devtoolsPerformance: `DevTools · wydajność`,
      webVitalsYouAndYour: `Web Vitals, które czytacie Ty i Twój agent`,
      thePerformanceTabOfThe: `Karta Performance w szufladzie DevTools ocenia każde ładowanie na zielono, bursztynowo lub czerwono, jednym zdaniem wyjaśnia wolną część i rysuje oś czasu ładowania.`,
      ratingThresholdsForEachMetric: `Progi oceny dla każdej metryki`,
      metric: `Metryka`,
      good: `Dobra`,
      poor: `Słaba`,
      theWebVitalsThresholdsOn: `Progi web vitals. W macOS i Linuksie silniki WebKit nie raportują CLS, długich zadań ani pamięci JavaScript, więc te pola pokazują „niedostępne”.`,
    },
  },
  docsSection: {
    topics: [
      {
        title: `Pierwsze kroki`,
        text: `Zainstaluj Astral, włącz tryb programisty i wykonaj pierwsze wywołanie z agenta.`,
      },
      {
        title: `Połącz swojego agenta`,
        text: `Jedno polecenie dla Claude Code, Codex, VS Code, Cursor, Windsurf i innych albo ręczna konfiguracja.`,
      },
      {
        title: `Opis narzędzi`,
        text: `Każde narzędzie MCP, według grupy uprawnień, z typem każdego parametru. Generowane z samego serwera.`,
      },
      {
        title: `Zapisane testy`,
        text: `Zachowaj przetestowany scenariusz w repozytorium, ze środowiskami i danymi logowania w systemowym pęku kluczy.`,
      },
      {
        title: `Uruchamianie w CI`,
        text: `Odtwarzaj zapisane testy przez astral-test, z kodami wyjścia i wynikiem w JUnit oraz NDJSON.`,
      },
    ],
    t: {
      documentation: `Dokumentacja`,
      docs: `Dokumentacja`,
      fromTheFirstInstallTo: `Od pierwszej instalacji do testu w CI: jak połączyć agenta, co może wywoływać i jak zachować to, co testuje.`,
      readTheDocs: `Czytaj dokumentację`,
      alsoIn: `Także w`,
    },
  },
  downloadSection: {
    t: {
      preAlphaV02: `<span class="@c12"></span> Pre-alpha · v0.2`,
      downloadAstral: `Pobierz Astral`,
      nativeDesktopBuildsForMacos: `Natywne wersje na pulpit dla macOS, Windows i Linuksa. Darmowe pobranie, działa lokalnie: dane logowania zostają w systemowym pęku kluczy.`,
      astralDesktop: `Astral na pulpit`,
      unsignedBuildInstallAtYour: `Niepodpisana wersja · instalujesz na własną decyzję`,
      astralIsInPreAlpha: `Astral jest w fazie pre-alpha i jest dostarczany <strong class="@c13">bez certyfikatów podpisu kodu</strong> od Apple lub Microsoftu. macOS Gatekeeper i Windows SmartScreen <strong class="@c13">ostrzegą Cię</strong>, gdy spróbujesz otworzyć instalator. Pobierając, akceptujesz, że instalujesz oprogramowanie, które nie zostało poświadczone (notaryzowane) przez producenta systemu. Podpisywanie wprowadzimy, gdy projekt opuści fazę pre-alpha.`,
      howToBypassTheOs: `Jak obejść ostrzeżenie systemu`,
      macos: `macOS`,
      macosAttachesAComApple: `macOS dodaje flagę <code class="@c14">com.apple.quarantine</code> do każdego pliku pobranego przez przeglądarkę. Gatekeeper blokuje aplikację, dopóki flaga nie zostanie usunięta, nawet jeśli w Ustawieniach systemowych zezwolono na aplikacje z dowolnego źródła.`,
      ifYouAlreadyMovedAstral: `<strong class="@c13">Jeśli przeniosłeś już Astral do Programów</strong> i nie chce się otworzyć („uszkodzona” / „nie można zweryfikować”), uruchom:`,
      thenDoubleClickAstralAlternative: `Potem kliknij dwukrotnie Astral. Alternatywa: oczyść plik <code class="@c14">.dmg</code> <em>przed</em> zamontowaniem:`,
      windows: `Windows`,
      whenSmartscreenSaysWindowsProtected: `Gdy SmartScreen pokaże <em>„System Windows ochronił ten komputer”</em>, kliknij <strong class="@c13">Więcej informacji</strong> → <strong class="@c13">Uruchom mimo to</strong>.`,
      linux: `Linux`,
      makeTheAppimageExecutableAnd: `Nadaj AppImage prawo wykonywania i uruchom:`,
      orInstallTheDebOn: `Albo zainstaluj <code class="@c14">.deb</code> w Debianie/Ubuntu:`,
      developerToolsAvailability: `Narzędzia deweloperskie i dostępność`,
      developerTools: `Narzędzia deweloperskie`,
      theCiRunnerIsPublished: `Runner CI jest opublikowany. Most MCP nie ma osobnego pobrania: jest w każdym instalatorze na pulpit. Rozszerzenie edytora i wtyczka Claude Code nie są jeszcze opublikowane i są wypisane, byś wiedział, co nadchodzi; żaden z poniższych elementów nie jest martwym linkiem.`,
      onceItIsPublished: `Po opublikowaniu`,
      opensInANewTab: `(otwiera się w nowej karcie)`,
      comingSoon: `Wkrótce`,
    },
  },
  editorIntegrations: {
    setupFacts: [
      `Scala zmiany z istniejącym plikiem i zachowuje każdy inny serwer i klucz`,
      `Robi kopię zapasową pliku przed zmianą; uruchomione dwa razy nic nie zmienia`,
      `Zapisuje tylko ścieżkę do pliku binarnego: bez tokenów, bez sekretów`,
      `--dry-run pokazuje różnice, --instructions dodaje sekcję Astral do AGENTS.md`,
    ],
    extensionPoints: [
      `Zapisane testy i kolekcje w Test Explorer, uruchamiane przez astral-test`,
      `Porażki lądują w linii nieudanego kroku, z oczekiwaną i faktyczną wartością jako różnicą`,
      `▶ Run i ▶ Open in Astral nad każdym plikiem testu`,
      `Nigdy nie wysyła testu innego niż readOnly do chronionego środowiska`,
    ],
    t: {
      mcpExtensionsPlugins: `MCP · rozszerzenia · wtyczki`,
      worksWithYourEditorAnd: `Działa z Twoim edytorem i agentem`,
      oneCommandRegistersAstralS: `Jedno polecenie rejestruje serwer MCP Astral u klienta, którego już używasz, a Twój agent dostaje krótki przewodnik, jak z nim testować.`,
      astralMcpSetupClientX: `astral-mcp setup --client &lt;x&gt;`,
      astralMcpSetupListShows: `<code class="@c11">astral-mcp setup --list</code> pokazuje każdego klienta i czy jest zainstalowany; <code class="@c11">--client all-detected</code> konfiguruje wszystkich.`,
      vsCodeExtension: `Rozszerzenie VS Code`,
      comingSoon: `Wkrótce`,
      visualStudioMarketplaceAndOpen: `Visual Studio Marketplace i Open VSX: Cursor, Windsurf, Antigravity, VSCodium`,
      inVsCode1101: `W VS Code 1.101 i nowszych rejestruje też serwer MCP Astral za Ciebie.`,
      claudeCodePlugin: `Wtyczka Claude Code`,
      theAstralTestingSkill: `Umiejętność astral-testing`,
      whenToReachForAstral: `Kiedy sięgać po Astral, jak zapisywać, uruchamiać i czytać testy, i zasady dotyczące danych logowania: nigdy nie proś o sekret ani go nie wypisuj.`,
      notPublishedYetOnceIt: `Jeszcze nieopublikowana. Gdy będzie, zainstalują ją dwa polecenia:`,
      thePluginBringsTheSkill: `Wtyczka dostarcza umiejętność; <code class="@c11">astral-mcp setup --client claude-code</code> łączy serwer.`,
      anyAgentThatReadsAgents: `Każdy agent, który czyta AGENTS.md`,
      codexCursorAntigravityGeminiMd: `Codex, Cursor, Antigravity · GEMINI.md dla Gemini CLI`,
      instructionsAddsTheSameGuide: `<code class="@c13">--instructions</code> dodaje ten sam przewodnik, krótszy, między znacznikami <code class="@c13">astral:begin</code> i <code class="@c13">astral:end</code>. Ponowne uruchomienie zastępuje blok zamiast go dublować.`,
      jetbrainsPluginComing: `JetBrains <span class="@c15">wtyczka wkrótce</span>`,
      todayClientJetbrainsPrintGives: `Dziś: <code class="@c11">--client jetbrains --print</code> daje JSON do ustawień MCP w AI Assistant.`,
    },
  },
  footer: {
    t: {
      astral: `Astral`,
      astral2: `ASTRAL`,
      theAgenticBrowserForThe: `Przeglądarka agentowa na erę agentów.`,
      by: `od`,
      perseusoftPerseusoftTech: `PerseuSoft — perseusoft.tech`,
      visitPerseusoftTech: `Odwiedź perseusoft.tech`,
      perseusoft: `PerseuSoft`,
      product: `Produkt`,
      forDevelopers: `Dla programistów`,
      docs: `Dokumentacja`,
      savedTests: `Zapisane testy`,
      runInCi: `Uruchamianie w CI`,
      editorsAndAgents: `Edytory i agenci`,
      plugins: `Wtyczki`,
      features: `Funkcje`,
      downloads: `Pobieranie`,
      whyAstral: `Dlaczego Astral`,
      protocol: `Protokół`,
      uadp: `UADP`,
      githubRepo: `Repozytorium GitHub`,
      manifesto: `Manifest`,
      compare: `Porównania`,
      vsChrome: `kontra Chrome`,
      vsArc: `kontra Arc`,
      vsDia: `kontra Dia`,
      perseusoftAllRightsReserved: `PerseuSoft. Wszelkie prawa zastrzeżone.`,
      builtWithTauriSolidJs: `Zbudowane w Tauri · Solid.js · UADP`,
    },
  },
  hero: {
    t: {
      astralTheAgenticBrowser: `ASTRAL / PRZEGLĄDARKA AGENTOWA`,
      yourAgentYourBrowserThe: `Twój agent.<br />Twoja przeglądarka.<br /><span>Te same karty.</span>`,
      buildDebugAndTestAlongside: `Buduj, debuguj i testuj razem ze swoim agentem AI. Połącz narzędzia programistyczne z Astral, obserwuj każde działanie i zachowaj testy, które warto uruchomić jeszcze raz.`,
      downloadAstral: `Pobierz Astral <span aria-hidden="true">↓</span>`,
      seeHowItWorks: `Zobacz, jak to działa <span aria-hidden="true">↗</span>`,
      freePreAlphaMacosWindows: `Za darmo · Pre-alpha · macOS, Windows i Linux<br />Narzędzia deweloperskie są zweryfikowane na macOS i Linuksie; Windows nie jest jeszcze zweryfikowany.`,
      illustrativeWorkflowAnAgentChecks: `Przykładowy przepływ: agent sprawdza lokalną stronę zamówienia i zapisuje test do ponownego użycia`,
      astral: `Astral`,
      sharedWorkspace: `Wspólny obszar roboczy`,
      localhost3000Checkout: `localhost:3000 / checkout <span aria-hidden="true">↗</span>`,
      yourLocalApp: `TWOJA LOKALNA APLIKACJA`,
      almostYours: `Prawie Twoje.`,
      a: `A`,
      studioEssentials: `Studio essentials`,
      sampleCheckout: `Przykładowe zamówienie`,
      subtotal: `Suma częściowa`,
      shipping: `Dostawa`,
      free: `Za darmo`,
      placeOrder: `Złóż zamówienie <span aria-hidden="true">↗</span>`,
      agentChecksThisStep: `↖ Agent sprawdza ten krok`,
      agentActivity: `AKTYWNOŚĆ AGENTA`,
      checkTheCheckoutFlowAnd: `„Sprawdź proces zamówienia i zapisz test.”`,
      openYourLocalApp: `Otwórz swoją lokalną aplikację`,
      inspectTheCheckout: `Sprawdź zamówienie`,
      verifyTheConfirmation: `Zweryfikuj potwierdzenie`,
      reusableTest: `✓ Test do ponownego użycia`,
      checkoutTestTs: `checkout.test.ts`,
      youSeeThePageYour: `<span class="@c16" aria-hidden="true"></span> Ty widzisz stronę. Twój agent widzi kontekst.<span>Przykładowy przepływ</span>`,
      mcpClientCompatibility: `Zgodność z klientami MCP`,
      bringYourCodingAgent: `PRZYNIEŚ SWOJEGO AGENTA PROGRAMISTYCZNEGO`,
      claudeCode: `Claude Code`,
      cursor: `Cursor`,
      vsCode: `VS Code`,
      anyMcpClient: `Dowolny klient MCP`,
      connectionDetails: `Szczegóły połączenia ↗`,
    },
  },
  howDifferent: {
    others: [
      {
        name: `Playwright MCP`,
        body: `Dojrzały sposób, by agent sterował Chromium, Firefoksem lub WebKitem przez Playwright. Potrafi zapisywać ślady i wideo oraz generować kod Playwright, a Playwright skaluje się do dużych równoległych zestawów.`,
      },
      {
        name: `Rozszerzenie przeglądarki`,
        body: `Umieszcza agenta wewnątrz przeglądarki, której już używasz, z Twoim codziennym profilem i stronami, na których jesteś zalogowany. Poza rozszerzeniem nie ma nic nowego do instalacji.`,
      },
    ],
    adds: [
      {
        title: `Raporty z dowodami`,
        body: `Raport każdego przebiegu ma zrzut ekranu dla każdego kroku z zaznaczonym kliknięciem oraz żądania, błędy konsoli i wydajność tego kroku.`,
      },
      {
        title: `Odtwarzanie bez tokenów`,
        body: `Zapisane testy są odtwarzane ze skryptu w Twoim repozytorium, przez ▶ Play w aplikacji lub astral-test w CI. Bez wywołania modelu przy każdym przebiegu.`,
      },
      {
        title: `Chronione środowiska`,
        body: `Produkcję można oznaczyć jako chronioną, a wtedy mogą tam działać tylko testy zapisane jako readOnly.`,
      },
      {
        title: `Te same DevTools`,
        body: `Dla kart, do których go dopuścisz, agent czyta te same dane sieci, konsoli, Error Inbox i wydajności, które widzisz w szufladzie DevTools.`,
      },
      {
        title: `Dane logowania w pęku kluczy`,
        body: `Testy wskazują dane logowania po nazwie; Astral wpisuje je na origin projektu. Agent nigdy nie dostaje sekretu.`,
      },
    ],
    t: {
      howIsAstralDifferentFrom: `Czym Astral różni się od Playwright MCP lub rozszerzenia przeglądarki?`,
      bothAreGoodToolsAnd: `Oba to dobre narzędzia i możesz używać ich razem z Astral. Oto, wokół czego zbudowane jest każde z nich.`,
      whatAstralAdds: `Co dodaje Astral`,
    },
  },
  navigation: {
    t: {
      mainNavigation: `Nawigacja główna`,
      astral: `ASTRAL`,
      developers: `Programiści`,
      features: `Funkcje`,
      whyAstral: `Dlaczego Astral`,
      uadp: `UADP`,
      docs: `Dokumentacja`,
      downloads: `Pobieranie`,
      openMenu: `Otwórz menu`,
      closeMenu: `Zamknij menu`,
      language: `Język`,
      theme: "Motyw",
      themeSystem: "Systemowy",
      themeLight: "Jasny",
      themeDark: "Ciemny",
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
        title: `Wybierz typ, dostań interfejs`,
        body: `Wtyczka deklaruje, czym jest. Odtwarzacz muzyki dostaje pigułkę „teraz gra” i panel odtwarzacza z kolejką i biblioteką; inne typy działają dziś przez ogólne panele akcji.`,
      },
      {
        title: `Steruj bez przełączania aplikacji`,
        body: `Odtwarzaj, pauzuj, pomijaj lub wybieraj z kolejki w Astral, gdy dźwięk dalej gra w Twojej aplikacji. Każda wtyczka dostaje tylko zakresy, które zatwierdzisz przy parowaniu.`,
      },
      {
        title: `Sparowane, lokalne, z ograniczonym zakresem`,
        body: `Wtyczki rozmawiają z Astral wyłącznie na 127.0.0.1. Parujesz każdą aplikację 6-cyfrowym kodem, jej token leży w systemowym pęku kluczy, a każde działanie trafia do dziennika audytu.`,
      },
      {
        title: `Bez SDK do instalacji`,
        body: `Kontrakt to HTTP, JSON i zdarzenia wysyłane przez serwer. Przewodnik po Plugin SDK go omawia, z wtyczką testową i zestawem testów zgodności do sprawdzenia.`,
      },
    ],
    t: {
      yourLocalAppsInsideAstral: `Twoje lokalne aplikacje w Astral`,
      pluginsLetTheAppsAlready: `Wtyczki pozwalają aplikacjom już uruchomionym na Twoim komputerze, takim jak odtwarzacz muzyki, lista zadań czy notatki, pojawić się w Astral, gdy są otwarte.`,
      pluginTypes: `Typy wtyczek`,
    },
  },
  productOverview: {
    benefits: [
      {
        title: `Zobacz to, co widzi Twój agent.`,
        body: `Pracuj w prawdziwych kartach przeglądarki. Sprawdzaj tę samą stronę, żądania i błędy konsoli, gdy pracuje Twój agent.`,
        label: `Poznaj przepływ pracy programisty`,
      },
      {
        title: `Zachowaj test. Nie tylko czat.`,
        body: `Zapisuj powtarzalne testy w repozytorium, ze zrzutami ekranu i raportami kroków. Odtwarzaj je bez wywołania modelu przy każdym przebiegu.`,
        label: `Poznaj zapisane testy`,
      },
      {
        title: `Trzymaj dane logowania w pęku kluczy.`,
        body: `Testy odwołują się do danych logowania po nazwie. Astral wpisuje je na origin projektu, nie przekazując sekretu Twojemu agentowi.`,
        label: `Zobacz, co wyróżnia Astral`,
      },
    ],
    t: {
      lessHandoffMoreBuilding: `MNIEJ PRZEKAZYWANIA. WIĘCEJ BUDOWANIA.`,
      fromItShouldWorkTo: `Od „powinno działać”<br />do zobaczenia, że działa.`,
      aBrowserBuiltForThe: `Przeglądarka zbudowana dla pętli między Tobą, Twoją aplikacją i Twoim agentem programistycznym.`,
    },
  },
  provenTests: {
    points: [
      {
        title: `Raport, a nie deklaracja`,
        body: `Każdy przebieg zapisuje report.html i report.json: zrzut ekranu dla każdego kroku z narysowanym kliknięciem, żądania sieciowe, błędy konsoli i grupy Error Inbox tego kroku, wydajność dla każdej nawigacji i opcjonalne wideo.`,
      },
      {
        title: `▶ Play odtwarza bez tokenów`,
        body: `Zapisany test to skrypt w .astral/tests, wersjonowany z Twoim repozytorium i powiązany ze zgłoszeniem. ▶ Play, test_run i runner CI wykonują ten skrypt, a nie model, więc odtworzenie nie zużywa tokenów i za każdym razem wykonuje te same kroki.`,
      },
      {
        title: `Kolekcje i środowiska`,
        body: `Grupuj testy w uporządkowane kolekcje i uruchamiaj je na środowisku lokalnym, stagingu lub produkcji z .astral/config.json. Kolekcje działają po kolei, w jednej widocznej karcie, i zapisują raport zbiorczy z linkiem do każdego testu.`,
      },
      {
        title: `Produkcja pozostaje chroniona`,
        body: `Oznacz środowisko jako chronione, a będą tam mogły działać tylko testy zapisane jako readOnly. Agenci dostają jasną odmowę, kolekcje pomijają resztę z podaniem powodu, a aplikacja pyta, zanim cokolwiek tam uruchomi.`,
      },
      {
        title: `Historia na jednym rzucie oka`,
        body: `Każde odtworzenie trafia do lokalnej historii przebiegów, trzymanej na tym komputerze i nigdy w repozytorium. Panel Tests pokazuje ostatnie przebiegi dla każdego środowiska jako zielone i czerwone kropki; agenci czytają tę samą historię przez test_history.`,
      },
      {
        title: `Oglądaj albo pozwól agentowi nacisnąć Play`,
        body: `Domyślnie agent otwiera test wstrzymany, a Ty naciskasz ▶ Play: zwolnione tempo, pauza, krok po kroku. Do pokazów może sam uruchomić Play i otworzyć DevTools na widoku, który chce Ci pokazać. Przebieg jest podpisany nazwą agenta, a Ty zachowujesz Pause, Step i Stop.`,
      },
    ],
    t: {
      savedTestsMacosAndLinux: `Zapisane testy · macOS i Linux`,
      testsYourAgentsCanProve: `Testy, które Twoi agenci mogą udowodnić`,
      whenAnAgentSaysA: `Gdy agent mówi, że scenariusz działa, daje Ci przebieg: co robił w każdym kroku, co odpowiedziała strona i test, który możesz odtworzyć samodzielnie.`,
      oneFileDescribesWhereTests: `Jeden plik opisuje, gdzie testy mogą działać`,
      environmentsCollectionsAndCredentialsLive: `Środowiska, kolekcje i dane logowania żyją w <code class="@c14">.astral/config.json</code>. Sekret nigdy tam nie trafia: to odwołanie do systemowego pęku kluczy, zmiennej <code class="@c13">ASTRAL_TEST_*</code> lub lokalnego pliku ignorowanego przez git, a Astral odrzuca hasło zapisane jawnym tekstem.`,
      astralConfigJson: `.astral/config.json`,
      exampleProjectConfigurationWithA: `Przykładowa konfiguracja projektu z chronionym środowiskiem produkcyjnym i kolekcją smoke`,
    },
  },
  runInCi: {
    stats: [
      {
        label: `jeden plik binarny, bez dołączonej przeglądarki`,
      },
      {
        label: `start silnika`,
      },
      {
        label: `na test`,
      },
      {
        label: `pamięć runnera, plus przeglądarka`,
      },
    ],
    exitCodes: [
      {
        text: `wszystkie wybrane testy zaliczone`,
      },
      {
        text: `test nie przeszedł: aplikacja nie zrobiła tego, czego oczekuje test`,
      },
      {
        text: `użycie lub konfiguracja: nieznany test, środowisko lub dane logowania`,
      },
      {
        text: `silnik: nie znaleziono przeglądarki albo się nie uruchomiła`,
      },
    ],
    t: {
      astralTestHeadlessRunner: `astral-test · runner bezgłowy`,
      runThemInCi: `Uruchom je w CI`,
      astralTestRunsTheSame: `<code class="@c17">astral-test</code> uruchamia te same zapisane testy bez otwierania Astral: w GitHub Actions, w GitLab lub w pętli Twojego agenta. Te same kolekcje, te same zasady chronionych środowisk.`,
      measuredOnMacosWithChrome: `Zmierzone w macOS z Chrome na aplikacji demo. Pamięć samej przeglądarki nie jest wliczona.`,
      dropItIntoAWorkflow: `Wrzuć to do workflow`,
      githubWorkflowsE2eYml: `.github/workflows/e2e.yml`,
      junitForYourCiS: `JUnit do widoku testów w Twoim CI i <code class="@c11">report.html</code> dla każdego testu jako artefakt. W CI dane logowania pochodzą z sekretów <code class="@c11">ASTRAL_TEST_*</code>; pęk kluczy zostaje w aplikacji, a każdy rozwiązany sekret jest maskowany w wyniku.`,
      outputAnAgentCanAct: `Wynik, na którym agent może działać`,
      withReporterJsonOneJson: `Z <code class="@c17">--reporter json</code> jedno zdarzenie JSON na linię: który krok się nie powiódł, czego oczekiwano, co pokazała strona, adres URL, fragment drzewa strony wokół celu, nieudane żądania i błędy konsoli.`,
      stdoutNdjson: `stdout · NDJSON`,
      trimmedFromARealRun: `Skrócone z prawdziwego przebiegu (pola pominięte). Każda linia ma <code class="@c11">type</code> i <code class="@c11">schemaVersion</code>; <code class="@c11">run_end</code> jest zawsze ostatni.`,
      exitCodes: `Kody wyjścia`,
      engineCdp: `--engine cdp`,
      googleChromeChromiumOrMicrosoft: `Google Chrome, Chromium lub Microsoft Edge już zainstalowane na komputerze albo dowolna przeglądarka uruchomiona z DevTools (<code class="@c13">--cdp-url</code>). Pełne renderowanie, zrzuty ekranu i wideo. Nic nie jest pobierane.`,
      engineLiteExperimental: `--engine lite <span class="@c18">eksperymentalny</span>`,
      lightpandaOpensInANew: `<a href="https://github.com/lightpanda-io/browser" target="_blank" rel="noopener noreferrer" class="@c19">Lightpanda<span class="@c20"> (otwiera się w nowej karcie)</span></a>, jeśli ją zainstalowałeś: DOM i JavaScript bez renderowania, drzewa stron zamiast zrzutów ekranu. Jeszcze niezweryfikowane ani niezmierzone. Lightpanda jest na licencji AGPL-3.0; astral-test uruchamia ją tylko jako osobny proces.`,
    },
  },
  vsHeadless: {
    rows: [
      {
        aspect: `Gdzie działa`,
        astral: `W karcie, na którą patrzysz, z osobnym profilem dla każdego projektu`,
        classic: `W osobnej przeglądarce, zwykle bezgłowej, uruchamianej dla każdego przebiegu`,
      },
      {
        aspect: `Zobaczenie, co się stało`,
        astral: `Oglądaj na żywo albo naciśnij ▶ Play, by odtworzyć w zwolnionym tempie, krok po kroku`,
        classic: `Ślady, logi i wideo otwierane po przebiegu`,
      },
      {
        aspect: `Dane logowania`,
        astral: `Systemowy pęk kluczy; Astral je wpisuje, a agent ich nigdy nie widzi`,
        classic: `Często zmienne środowiskowe lub pliki .env, które proces testu może odczytać`,
      },
      {
        aspect: `Kontekst debugowania`,
        astral: `Sieć, konsola, Error Inbox i wydajność, współdzielone z agentem`,
        classic: `To, co zbierze test, czytane po fakcie`,
      },
      {
        aspect: `Najlepsze do`,
        astral: `Codziennej pętli: Ty i Twój agent budujecie i sprawdzacie scenariusz razem`,
        classic: `Dużych zestawów w CI, uruchamianych równolegle na kilku silnikach przeglądarek`,
      },
    ],
    t: {
      theSameTabNotA: `Ta sama karta, a nie ukryta`,
      howAstralComparesWithClassic: `Jak Astral wypada na tle klasycznej automatyzacji bezgłowej.`,
      astralComparedWithClassicHeadless: `Astral w porównaniu z klasyczną automatyzacją przeglądarki bezgłowej`,
      aspect: `Aspekt`,
      astral: `Astral`,
      classicHeadlessAutomation: `Klasyczna automatyzacja bezgłowa`,
      astralDoesnTReplaceYour: `Astral nie zastępuje Twojego zestawu CI. Używaj go tam, gdzie budujesz i przeglądasz scenariusze z agentem; te same zapisane testy mogą potem działać bezgłowo w CI przez <a href="#ci" class="@c21">astral-test</a>, obok zestawów, które już masz.`,
    },
  },
  layout: {
    defaultDescription: "Astral to przeglądarka agentowa: agenci AI i Ty pracujecie w tych samych prawdziwych kartach. Połącz Claude Code, Cursor lub dowolnego klienta MCP, zapisuj powtarzalne testy i trzymaj dane logowania w pęku kluczy.",
    imageAlt: `Astral — przeglądarka agentowa`,
    breadcrumbHome: "Strona główna",
  },
  downloads: {
    groups: {
      desktop: `Astral na pulpit`,
      cli: `astral-test · runner CI`,
      mcp: `Most MCP`,
      editor: `Rozszerzenie edytora`,
      agent: `Wtyczka agenta`,
      engine: `Opcjonalny silnik`,
    },
    items: {
      "desktop-macos-arm64": { label: `macOS · Apple Silicon`, note: `Niepodpisana wersja pre-alpha.` },
      "desktop-macos-x64": { label: `macOS · Intel`, note: `Niepodpisana wersja pre-alpha.` },
      "desktop-windows-x64": { label: `Windows 10/11`, note: `Narzędzia deweloperskie są zaimplementowane w Windows (WebView2), ale jeszcze niezweryfikowane na prawdziwym komputerze.` },
      "desktop-linux-appimage": { label: `Linux · AppImage`, note: `Narzędzia deweloperskie wymagają WebKitGTK 2.40 lub nowszego; zweryfikowane na X11, Wayland niezweryfikowany.` },
      "desktop-linux-deb": { label: `Linux · Debian/Ubuntu`, note: `Narzędzia deweloperskie wymagają WebKitGTK 2.40 lub nowszego; zweryfikowane na X11, Wayland niezweryfikowany.` },
      "astral-test-macos-arm64": { label: `astral-test · macOS Apple Silicon`, note: `Pojedynczy plik binarny. Używa Chrome, Chromium lub Edge, który już masz.` },
      "astral-test-macos-x64": { label: `astral-test · macOS Intel`, note: `Pojedynczy plik binarny. Używa Chrome, Chromium lub Edge, który już masz.` },
      "astral-test-linux-x64": { label: `astral-test · Linux x64`, note: `Dla runnerów CI, takich jak GitHub Actions ubuntu-latest, które mają Chrome.` },
      "astral-test-windows-x64": { label: `astral-test · Windows x64`, note: `Pojedynczy plik binarny. Używa Chrome, Chromium lub Edge, który już masz.` },
      "astral-mcp": { label: `astral-mcp`, note: `Bez osobnego pobrania: jest w każdym instalatorze Astral na pulpit.` },
      "vscode-marketplace": { label: `Rozszerzenie VS Code · Visual Studio Marketplace`, note: `Astral Tests (perseusoft.astral-tests) dla VS Code.` },
      "vscode-open-vsx": { label: `Rozszerzenie VS Code · Open VSX`, note: `To samo rozszerzenie dla Cursor, Windsurf, Antigravity i VSCodium.` },
      "claude-code-plugin": { label: `Wtyczka Claude Code`, note: `Umiejętność astral-testing: kiedy używać Astral i jak zapisywać, uruchamiać i czytać testy.` },
      lightpanda: { label: `Lightpanda (opcjonalny silnik)`, note: `Eksperymentalny silnik lite dla astral-test: DOM i JavaScript bez renderowania. AGPL-3.0, instalowany przez Ciebie; Astral nigdy go nie dołącza ani nie pobiera.` },
    },
    officialRepository: `Oficjalne repozytorium`,
    download: `Pobierz`,
    island: {
      copy: `Kopiuj`,
      copied: `Skopiowano`,
      copyCommand: `Kopiuj polecenie: {command}`,
      commandCopied: `Skopiowano polecenie`,
      downloadFor: `Pobierz dla {label}`,
      pickPlatform: `Wybierz swoją platformę:`,
      firstOpenOn: `Pierwsze otwarcie w {label}`,
      everyPlatform: `każda platforma`,
      comingSoon: `Wkrótce`,
      whyUnsigned: `Dlaczego jest niepodpisany i uwagi dla każdej platformy ↓`,
      released: `Wydano {date}`,
      manifestNotLive: `manifest jeszcze niedostępny`,
      notes: {
        macos: {
          headline: `macOS oznacza każde pobranie flagą com.apple.quarantine, więc Gatekeeper odmówi pierwszego otwarcia. Wersja jest niepodpisana, a nie zepsuta.`,
          commandLabel: `Uruchom to przed otwarciem pliku .dmg`,
          secondary: `Już przeniesiony do Programów?`,
        },
        windows: {
          headline: `SmartScreen pokaże „System Windows ochronił ten komputer”. Instalator nie ma podpisu Microsoft, więc Windows nie ma z czym go porównać.`,
          commandLabel: `W tym oknie`,
          clickPath: `Więcej informacji → Uruchom mimo to`,
        },
        linuxAppimage: {
          headline: `W Linuksie nie ma ostrzeżenia systemu. AppImage potrzebuje tylko bitu wykonywania.`,
          commandLabel: `Po pobraniu`,
        },
        linuxDeb: {
          headline: `W Linuksie nie ma ostrzeżenia systemu. Zainstaluj pakiet przez dpkg.`,
          commandLabel: `Po pobraniu`,
        },
        unknown: {
          headline: `Wersje pre-alpha są dostarczane niepodpisane: macOS Gatekeeper i Windows SmartScreen ostrzegą Cię przy pierwszym otwarciu Astral. Wybierz poniżej platformę, a ta uwaga pokaże dokładne polecenie dla niej.`,
        },
      },
    },
  },
};
