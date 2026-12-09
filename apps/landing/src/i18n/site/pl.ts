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
            text: `UADP to otwarty protokół, który pozwala agentom AI korzystać z danych strukturalnych usług, takich jak poczta, bankowość, zakupy czy media społecznościowe, przez podpisane odpowiedzi JSON zamiast HTML. Zastępuje web scraping warstwą API opartą na zgodzie i natywną dla agentów.`,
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
      astralIsTheAgenticBrowser: `Astral to przeglądarka agentowa na erę agentów. Agenci AI i Ty pracujecie w tych samych prawdziwych kartach przeglądarki: połącz Claude Code, Cursor lub dowolnego klienta MCP, oglądaj każde kliknięcie, zapisuj powtarzalne testy i trzymaj dane logowania w systemowym pęku kluczy.`,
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
        a: `Przeglądarka agentowa zastępuje tradycyjny interfejs wskaż-i-kliknij agentem AI, który działa w Twoim imieniu. Zamiast samodzielnie wchodzić na strony, pozwalasz agentowi pobierać dane, wypełniać formularze i koordynować usługi, wszystko przez interfejs rozmowy. Astral to pierwsza przeglądarka zbudowana wokół tego modelu.`,
      },
      {
        q: `Czym przeglądarka agentowa różni się od zwykłego chatbota AI?`,
        a: `Chatbot AI odpowiada na pytania na podstawie swoich danych treningowych. Przeglądarka agentowa naprawdę łączy się z usługami na żywo, takimi jak poczta, bank, kalendarz czy historia zakupów, używając podpisanych tokenów passkey i protokołu UADP. Wykonuje prawdziwe działania, a nie tylko podaje informacje.`,
      },
      {
        q: `Czy przeglądarka agentowa jest bezpieczna?`,
        a: `Model bezpieczeństwa Astral stawia na urządzenie: klucze prywatne nigdy nie opuszczają Twojego sprzętu. Uwierzytelnianie używa passkey WebAuthn opartych na Secure Enclave lub TPM Twojego urządzenia. Agent działa tylko na tym, co wyraźnie zatwierdzisz, a wszystkie wywołania sieciowe są podpisane.`,
      },
      {
        q: `Czy Astral zastępuje moją obecną przeglądarkę?`,
        a: `Astral jest uzupełnieniem i z czasem zastąpi ją w rutynowych zadaniach. Przy czytaniu danych strukturalnych z podłączonych usług, takich jak poczta, bankowość czy kanały społecznościowe, Astral jest szybszy i bardziej wydajny niż jakakolwiek tradycyjna przeglądarka.`,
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
      anAgenticBrowserReplacesTabs: `Przeglądarka agentowa zastępuje karty i formularze agentem AI, który sięga po Twoje dane przez protokoły strukturalne. Zobacz, jak Astral i UADP urzeczywistniają przeglądanie sterowane przez agenta.`,
      pillarGuideAgenticBrowsing: `<span class="@c1"></span> Przewodnik podstawowy &middot; Przeglądanie agentowe`,
      whatIsAn: `Czym jest`,
      agenticBrowser: `przeglądarka agentowa?`,
      aNewCategoryOfSoftware: `Nowa kategoria oprogramowania, w której agent AI przegląda sieć za Ciebie, nie automatyzując kliknięć, lecz rozmawiając bezpośrednio z usługami przez protokół strukturalny. To przeglądanie sterowane przez agenta.`,
      theTraditionalBrowserIsDead: `Tradycyjna przeglądarka to martwy balast dla AI`,
      theWebBrowserWasDesigned: `Przeglądarka internetowa została zaprojektowana w 1991 roku dla ludzi czytających dokumenty z hiperłączami. Renderuje HTML, uruchamia JavaScript i maluje piksele. To był właściwy projekt na 1994 rok. Na 2026 rok jest to projekt niewłaściwy.`,
      whenAnAiAgentTries: `Gdy agent AI próbuje użyć tradycyjnej przeglądarki, robi jedno z dwojga: albo scrapuje wyrenderowany HTML (kruche, ciągle się psuje, daje szum), albo używa frameworka do automatyzacji przeglądarki, takiego jak Playwright (wolne, zasobożerne, wrażliwe na zmiany). Żadne z tych podejść nie skaluje się w praktyce.`,
      theFundamentalMismatchIsThis: `Podstawowa niezgodność jest taka: agenci nie potrzebują pikseli. Potrzebują danych strukturalnych. Tradycyjna przeglądarka daje im ścianę HTML, gdy potrzebują tylko obiektu JSON.`,
      howAnAgenticBrowserIs: `Czym różni się przeglądarka agentowa`,
      anAiAgentBrowserDoesn: `Przeglądarka z agentem AI w ogóle nie renderuje HTML. Komunikuje się z usługami przez protokół zwracający dane strukturalne, typowane, wersjonowane i gotowe do działania przez agentów. Efekt to interfejs, w którym mówisz, a agent załatwia całą resztę.`,
      traditionalBrowser: `<span class="@c2"></span> Tradycyjna przeglądarka`,
      youNavigateToEachService: `Ręcznie wchodzisz na każdą usługę`,
      youFillOutFormsClick: `Wypełniasz formularze, klikasz przyciski`,
      dataIsLockedInsideRendered: `Dane są zamknięte w wyrenderowanym HTML`,
      aiMustScrapeOrAutomate: `AI musi scrapować lub automatyzować kliknięcia`,
      dozensOfTabsZeroMemory: `Dziesiątki kart, zero pamięci`,
      agenticBrowserAstral: `<span class="@c1"></span> Przeglądarka agentowa (Astral)`,
      youTellTheAgentWhat: `Mówisz agentowi, czego chcesz`,
      agentFetchesFiltersAndActs: `Agent pobiera, filtruje i działa w różnych usługach`,
      dataArrivesAsTypedJson: `Dane przychodzą jako typowany JSON przez UADP`,
      aiReadsStructuredObjectsNot: `AI czyta obiekty strukturalne, a nie szum HTML`,
      oneInterfaceForEveryService: `Jeden interfejs dla każdej usługi, z której korzystasz`,
      howAstralWorks: `Jak działa Astral`,
      astralSArchitectureHasFour: `Architektura Astral ma cztery warstwy, które współpracują, by przeglądanie sterowane przez agenta było możliwe:`,
      whyUadpMatters: `Dlaczego UADP ma znaczenie`,
      uadpUniversalAgenticDataProtocol: `<a href="/uadp" class="@c3">UADP (Universal Agentic Data Protocol)</a> to umowa między usługami a agentami. Bez wspólnego protokołu każda przeglądarka agentowa musiałaby implementować własny adapter scrapujący dla każdej strony, co jest koszmarem utrzymania i z definicji czyni przeglądanie sterowane przez agenta kruchym.`,
      uadpDefines52CanonicalSchema: `UADP definiuje 52 kanoniczne typy schematów w 10 kategoriach usług: posty społecznościowe, transakcje finansowe, artykuły, wydarzenia kalendarza, wiadomości, produkty i więcej. Gdy usługa mówi UADP, agent może ją niezawodnie odpytywać, porównywać dane między usługami i wykonywać działania, nie czytając ani jednej linii HTML.`,
      servicesThatDonTYet: `Usługi, które jeszcze nie obsługują UADP, są obsługiwane przez adaptery scrapujące, które normalizują HTML do typów schematów UADP. Agent zawsze widzi dane strukturalne. Protokół jest otwarty: <a href="https://github.com/joseespana/uadp-protocol" target="_blank" rel="noopener" class="@c4">poznaj go na GitHubie</a>.`,
      agenticBrowserVsAiChatbot: `Przeglądarka agentowa kontra chatbot AI`,
      thisDistinctionMattersAnAi: `To rozróżnienie ma znaczenie. Chatbot AI, taki jak ChatGPT czy Claude.ai, generuje odpowiedzi z danych treningowych. Nie łączy się z Twoim żywym kontem bankowym, prawdziwą skrzynką pocztową ani prawdziwym kalendarzem. Nie może podejmować działań w świecie.`,
      anAiFirstBrowserLike: `Przeglądarka stawiająca na AI, taka jak Astral, jest inna. Uwierzytelnia się w prawdziwych usługach za pomocą Twoich passkey, pobiera dane na żywo i wykonuje działania w Twoim imieniu: wysłać tego maila, zapłacić ten rachunek, złożyć to zamówienie. LLM jest warstwą rozumowania, ale przeglądarka jest warstwą wykonawczą. Potrzebne są obie.`,
      theSimplestTestCanIt: `Najprostszy test: czy potrafi sprawdzić Twoje faktyczne saldo konta teraz? Przeglądarka agentowa potrafi. Chatbot nie.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      keepExploring: `Czytaj dalej`,
      seeAgentDrivenBrowsingIn: `Zobacz przeglądanie sterowane przez agenta w akcji`,
      downloadAstralAndAskIts: `Pobierz Astral i poproś jego agenta o pobranie danych, porównanie usług lub wyjaśnienie, jak działa UADP.`,
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          title: `Mówisz lub piszesz`,
          body: `„Pokaż moje trzy ostatnie transakcje bankowe powyżej 200 $” lub „Odpowiedz na wszystkie nieprzeczytane maile od mojego zespołu.” Język naturalny, a nie adresy URL.`,
        },
        {
          title: `Agent planuje`,
          body: `Środowisko uruchomieniowe agenta Astral (Claude claude-sonnet-4-6 przez Anthropic API) klasyfikuje Twój zamiar, ustala, które usługi odpytać, i planuje sekwencję wywołań UADP.`,
        },
        {
          title: `UADP pobiera dane strukturalne`,
          body: `Klient UADP wysyła podpisane żądania z użyciem Twojego tokenu passkey. Usługi zwracają typowany JSON, a nie HTML. Agent czyta typy schematów, takie jak uadp:transaction czy uadp:email, bezpośrednio.`,
        },
        {
          title: `Interfejs powstaje z konfiguracji`,
          body: `ComponentConfig, serializowalny JSON, który możesz dostosować głosem, mówi silnikowi renderującemu Solid.js, jak wyświetlić wyniki. Bez sztywnych układów i bez CSS dla każdej strony.`,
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
        {
          label: `Zastosowanie: poczta`,
        },
      ],
    },
  },
  manifesto: {
    theses: [
      {
        title: `Przeglądanie to przykry obowiązek, a nie cel.`,
        body: `Nikt nie chce przeglądać. Ludzie chcą poznać swoje saldo, wysłać wiadomość, śledzić paczkę, przeczytać wiadomości. Przeglądarka to narzut między zamiarem a wynikiem. Astral eliminuje ten narzut.`,
      },
      {
        title: `Agenci nie powinni scrapować tego, o co można zapytać.`,
        body: `Scrapowanie HTML w celu wydobycia danych to jak czytanie komuś na głos całej gazety, gdy chciał poznać jeden fakt. Jeśli usługa może udostępnić dane strukturalne, musi to zrobić. UADP jest taką umową.`,
      },
      {
        title: `Centralizuj zamiar, nie dane.`,
        body: `Twoje dane zostają tam, gdzie są: na serwerach banku, u dostawcy poczty, w kalendarzu. Astral centralizuje interfejs: jedna rozmowa, jeden agent, każda usługa. Centralizacja na warstwie doświadczenia, a nie na warstwie przechowywania.`,
      },
      {
        title: `Twoje passkey. Twoje urządzenie. Twoje klucze.`,
        body: `Klucze prywatne należą do sprzętu: Twojego Secure Enclave, Twojego TPM, Twojego StrongBox. Nigdy nie przechodzą przez sieć, nigdy nie trafiają na serwer, nigdy nie leżą w bazie danych, którą ktoś może włamać. Uwierzytelnianie to operacja lokalna. Cała reszta to tylko weryfikacja.`,
      },
      {
        title: `Interfejs powinien renderować się sam z protokołu, a nie być pisany ręcznie dla każdej strony.`,
        body: `ComponentConfig to serializowalny JSON. Silnik renderujący go czyta i tworzy Twój interfejs. Dostosowujesz go głosem. Synchronizuje się między urządzeniami. Nie potrzeba projektanta dla każdej nowej usługi: protokół określa kształt, konfiguracja określa prezentację.`,
      },
      {
        title: `Agenci potrzebują wskazówek, a nie zgadywania.`,
        body: `ai_hints to pełnoprawne pole UADP: czytelne maszynowo wskazówki pisane przez twórców usług dla agentów, którzy korzystają z ich danych. Co jest nieaktualne? Jakie działania są typowe? Co agent powinien traktować priorytetowo? To kwestie na poziomie protokołu, a nie dopiski na końcu.`,
      },
      {
        title: `Otwarte protokoły pokonują zamknięte ogrody.`,
        body: `Sieć wygrała, bo HTTP i HTML były otwarte. Poczta elektroniczna się upowszechniła, bo SMTP był otwarty. UADP jest otwarty. Każda usługa może go zaimplementować, każdy agent może z niego korzystać, każdy programista może go rozszerzać. Zamknięty protokół dostępu do danych dla agentów powtórzyłby każdy błąd ery platform.`,
      },
      {
        title: `Przeglądarka jutra nie pokazuje stron, tylko odpowiada na pytania.`,
        body: `Adres URL to miejsce. Pytanie to zamiar. Astral kieruje zamiary, a nie lokalizacje. Gdy pytasz „ile wydałem w zeszłym miesiącu?”, właściwą odpowiedzią nie jest adres URL, lecz liczba, z podanym źródłem, zweryfikowana i wykorzystana do działania, jeśli tak zdecydujesz.`,
      },
      {
        title: `Jedna skrzynka dla wszystkich Twoich usług.`,
        body: `Poczta, wiadomości, powiadomienia, transakcje, wzmianki w mediach społecznościowych: wszystko walczy o Twoją uwagę w osobnych aplikacjach, z osobnymi loginami i osobnymi systemami powiadomień. Astral łączy je przez UADP w jeden strumień, który Twój agent może przesiewać, nadawać mu priorytety i odpowiadać na niego w Twoim imieniu.`,
      },
    ],
    articleJsonLd: {
      headline: `Manifest sieci agentowej`,
      description: `Dziewięć tez o tym, dlaczego tradycyjna przeglądarka to zły interfejs dla świata stawiającego na AI i jak powinna wyglądać sieć agentowa.`,
      author: {
        name: `PerseuSoft`,
      },
      publisher: {
        name: `PerseuSoft`,
      },
    },
    t: {
      theAgenticWebManifestoAstral: `Manifest sieci agentowej — Astral`,
      nineThesesOnWhyThe: `Dziewięć tez o tym, dlaczego tradycyjna przeglądarka to zły interfejs dla świata stawiającego na AI i jak powinna wyglądać sieć agentowa.`,
      published20260417Perseusoft: `<span class="@c5"></span> Opublikowano 17.04.2026 &middot; PerseuSoft`,
      the: `Manifest sieci`,
      agenticWebManifesto: `<span class="@c6"> agentowej </span> <br />`,
      theWebWasDesignedFor: `Sieć zaprojektowano dla ludzi czytających HTML. Agenci zasługują na więcej.`,
      theseArenTPredictionsThey: `To nie są prognozy. To ograniczenia projektowe, wokół których budujemy dziś Astral. Sieć agentowa nie jest funkcją odległej przeglądarki przyszłości: to inny rodzaj oprogramowania, zbudowany na innych założeniach, z innym protokołem u podstaw.`,
      ifYouThinkTheseConstraints: `Jeśli uważasz, że te ograniczenia są słuszne, przeczytaj <a href="/uadp" class="@c4">specyfikację protokołu UADP</a>, <a href="/#download" class="@c7">pobierz Astral</a> i buduj na nim. Protokół jest otwarty. Przeglądarka nadchodzi.`,
      perseusoftApril2026: `&mdash; PerseuSoft, kwiecień 2026`,
      readyToBrowseDifferently: `Gotowy przeglądać inaczej?`,
      astralIsWhereTheManifesto: `W Astral manifest staje się rzeczywistością. Porozmawiaj z agentem. Połącz usługi. Zobacz UADP w akcji.`,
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
        q: `Co się dzieje, gdy usługa nie obsługuje UADP?`,
        a: `Astral zawiera adaptery scrapujące: normalizatory konfigurowane w YAML, które parsują HTML usługi i mapują go na odpowiednie typy schematów UADP. Agent zawsze dostaje dane strukturalne, nawet z usług bez natywnego UADP. Natywna obsługa jest zawsze lepsza; adaptery to rozwiązanie awaryjne.`,
      },
      {
        q: `Czy UADP ma otwarty kod źródłowy?`,
        a: `Tak. Specyfikacja protokołu i implementacja referencyjna są dostępne na GitHubie pod adresem github.com/joseespana/uadp-protocol. Każda usługa może zaimplementować punkty końcowe UADP bez opłat licencyjnych.`,
      },
      {
        q: `Jak działa uwierzytelnianie w UADP?`,
        a: `UADP używa tokenów podpisanych passkey. Gdy się uwierzytelniasz, Twoje urządzenie podpisuje wyzwanie kluczem prywatnym, który nigdy nie opuszcza sprzętu (Secure Enclave, TPM lub StrongBox). Powstały token jest dołączany do żądań UADP. Usługi weryfikują token, nigdy nie widząc Twoich danych logowania.`,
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
      uadpIsTheOpenProtocol: `UADP to otwarty protokół, który pozwala agentom AI korzystać z danych usług jako strukturalnego JSON zamiast HTML. Dowiedz się, jak działają autodiscovery, typy schematów i tokeny passkey.`,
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
      gracefulDegradationScrapingAdapters: `Łagodna degradacja — adaptery scrapujące`,
      servicesThatDonTNatively: `Usługi, które nie mówią natywnie UADP, są obsługiwane przez adaptery scrapujące: normalizatory konfigurowane w YAML, które wyciągają dane z HTML i mapują je na odpowiednie typy schematów. Agent zawsze dostaje typowany obiekt UADP. Natywna obsługa UADP jest zawsze preferowana; adaptery to praktyczny pomost, dopóki rośnie adopcja.`,
      whyAgentsNeedAProtocol: `Dlaczego agenci potrzebują protokołu`,
      theHistoryOfTheWeb: `Historia sieci to historia protokołów: HTTP do transportu, HTML do dokumentów, CSS do stylu. Każdy protokół rozwiązywał problem koordynacji: dawał wydawcom i przeglądarkom wspólną umowę, aby każda ze stron mogła rozwijać się niezależnie.`,
      theAgenticWebNeedsThe: `Sieć agentowa potrzebuje tego samego. Bez UADP każdy zespół agentów AI buduje własną warstwę scrapującą dla każdej usługi, a te warstwy psują się za każdym razem, gdy usługa zmienia układ. Z UADP usługi udostępniają stabilne API, agenci korzystają z typowanego schematu, a obie strony mogą rozwijać się niezależnie.`,
      thisIsTheSameBet: `To ten sam zakład, który sieć podjęła w 1994 roku: ustandaryzować protokół i pozwolić, by ekosystem rósł na nim. UADP to taki zakład dla agentów. Poznaj specyfikację i implementację na <a href="https://github.com/joseespana/uadp-protocol" target="_blank" rel="noopener" class="@c4">github.com/joseespana/uadp-protocol</a>.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      relatedPages: `Powiązane strony`,
      talkToAnAgentThat: `Porozmawiaj z agentem, który mówi UADP`,
      astralSAgentWorksOn: `Agent Astral pracuje na danych obsługujących UADP. Zapytaj go o cokolwiek dotyczącego Twoich połączonych usług.`,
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
        {
          title: `Podpisane tokeny`,
          body: `Żądania są podpisywane Twoim passkey. Usługa weryfikuje podpis. Żadne hasła nie przechodzą przez sieć. Twój klucz prywatny nigdy nie opuszcza urządzenia.`,
        },
      ],
      list2: [
        {
          label: `Czym jest przeglądarka agentowa?`,
        },
        {
          label: `Zastosowanie: poczta`,
        },
        {
          label: `Zastosowanie: bankowość`,
        },
        {
          label: `Zastosowanie: zakupy`,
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
  useCaseBanking: {
    faqStructuredData: {
      mainEntity: [
        {
          name: `Czy mój bank jest obsługiwany?`,
          acceptedAnswer: {
            text: `Astral obsługuje każdy bank, który udostępnia manifest UADP. W przypadku banków, które jeszcze nie obsługują UADP natywnie, Astral używa adapterów scrapujących, które normalizują dane kont do tego samego strukturalnego schematu JSON. Główne banki detaliczne w USA, UE i Wielkiej Brytanii są objęte biblioteką adapterów.`,
          },
        },
        {
          name: `Czy Astral przechowuje moje dane logowania do banku?`,
          acceptedAnswer: {
            text: `Nie. Astral używa passkey WebAuthn dla każdej usługi: Twoje dane logowania do banku nigdy nie są wpisywane w Astral ani zapisywane na żadnym serwerze. Tokeny uwierzytelniające są ograniczone do pojedynczego działania i wygasają po użyciu. Twój klucz prywatny nigdy nie opuszcza Secure Enclave ani TPM Twojego urządzenia.`,
          },
        },
        {
          name: `Czy agent może przelać pieniądze bez mojej zgody?`,
          acceptedAnswer: {
            text: `Nigdy. Każda transakcja wychodząca wymaga Twojego wyraźnego potwierdzenia passkey. Agent proponuje przelew, pokazuje dokładną kwotę, odbiorcę i cel, a Ty zatwierdzasz gestem biometrycznym lub kluczem sprzętowym. Nie ma sposobu, by ominąć ten krok.`,
          },
        },
        {
          name: `Jakie przepisy dotyczą bankowości agentowej?`,
          acceptedAnswer: {
            text: `Astral działa jako klient do odczytu i działania na Twoich istniejących kontach bankowych, podobnie jak klienci Open Banking PSD2 w UE. Astral nie przechowuje środków, nie wydaje kart i nie świadczy usług finansowych. Zgodność z przepisami leży po stronie banku. Astral dodaje warstwę agenta chroniącą prywatność.`,
          },
        },
      ],
    },
    t: {
      agenticBankingYourFinancesOne: `Bankowość agentowa — Twoje finanse w zasięgu jednej rozmowy | Astral`,
      seeBalancesMoveMoneyCategorize: `Sprawdzaj salda, przelewaj pieniądze, kategoryzuj transakcje, płać rachunki, wszystko przez agenta Astral. Chronione passkey. Klucze nigdy nie opuszczają Twojego urządzenia. Jedno miejsce dla wszystkich banków.`,
      useCaseBanking: `<span class="@c8"></span> Zastosowanie &middot; Bankowość`,
      agenticBankingYourFinancesOne2: `Bankowość agentowa &mdash; <span class="@c6"> Twoje finanse </span> w zasięgu jednej rozmowy`,
      seeBalancesMoveMoneyCategorize2: `Sprawdzaj salda, przelewaj pieniądze, kategoryzuj transakcje, płać rachunki. Wszystko przez agenta. Chronione passkey. Klucze nigdy nie opuszczają Twojego urządzenia.`,
      downloadAstral: `Pobierz Astral`,
      whyAstral: `Dlaczego Astral`,
      whyBankingNeedsAnAgentic: `Dlaczego bankowość potrzebuje warstwy agentowej`,
      theAverageHouseholdHasAccounts: `Przeciętne gospodarstwo domowe ma konta w 3–5 instytucjach finansowych: rachunek bieżący w jednym banku, oszczędności w innym, kartę kredytową w trzecim, rachunek maklerski i dostawcę emerytalnego. Sprawdzenie majątku netto oznacza otwarcie sześciu różnych aplikacji, sześciokrotne logowanie i liczenie w pamięci na sześciu różnych interfejsach.`,
      thatSBeforeYouTry: `A to dopiero zanim spróbujesz cokolwiek z tym zrobić. Przelanie pieniędzy między kontami wymaga przedzierania się przez numery rozliczeniowe, kody potwierdzające i trzyetapowe kreatory. Wypatrzenie podejrzanej opłaty oznacza przewijanie setek transakcji w każdej instytucji. Agent, który rozmawia ze wszystkimi Twoimi bankami przez UADP, usuwa całe to tarcie.`,
      whatYourAgentCanDo: `Co może zrobić Twój agent`,
      securityModel: `Model bezpieczeństwa`,
      exampleConversations: `Przykładowe rozmowy`,
      whatDidISpendOn: `„Ile wydałem w tym miesiącu na jedzenie?”`,
      youVeSpent487On: `W kwietniu wydałeś dotąd 487 $ na jedzenie: 210 $ w restauracjach, 195 $ w sklepach spożywczych i 82 $ w aplikacjach z dostawą. To 18% powyżej Twojej kwietniowej średniej 413 $. Chcesz zestawienie według sprzedawcy?`,
      move500ToMySavings: `„Przelej 500 $ na moje konto oszczędnościowe.”`,
      transfer500FromChaseChecking: `Przelew 500 $ z Chase Checking (...4821) na Marcus Savings (...7703). Saldo rachunku bieżącego po przelewie: 2143 $. Potwierdź swoim passkey, aby kontynuować.`,
      showMeAnythingSuspiciousFrom: `„Pokaż mi wszystko podejrzane z zeszłego tygodnia.”`,
      t2ItemsFlagged134: `Oznaczono 2 pozycje: (1) opłata 34,99 $ od „CLDSTRG-PRO” 14 kwietnia, a w Twoich zapisach nie ma pasującej subskrypcji. (2) Zdublowana opłata 12,00 $ od Spotify 15 kwietnia, a już 1 kwietnia zostałeś obciążony. Mam zakwestionować obie?`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      exploreAstral: `Poznaj Astral`,
    },
    data: {
      list1: [
        {
          title: `Jeden widok sald`,
          body: `Zapytaj „ile mam teraz majątku netto?” i dostań jedną odpowiedź zsumowaną z rachunku bieżącego, oszczędności, kart kredytowych i inwestycji.`,
        },
        {
          title: `Wykrywanie opłat cyklicznych`,
          body: `Agent wskazuje zapomniane subskrypcje, zdublowane opłaty i podwyżki cen cyklicznych rachunków.`,
        },
        {
          title: `Reguły oszczędzania`,
          body: `„Przelewaj automatycznie 10% każdej wypłaty na oszczędności.” Reguły są zapisywane jako akcje UADP, które można audytować i odwołać.`,
        },
        {
          title: `Porównywanie stóp`,
          body: `„Czy oprocentowanie mojego konta oszczędnościowego jest konkurencyjne?” Agent pobiera aktualne stopy z różnych instytucji i mówi, czy zmiana ma sens.`,
        },
        {
          title: `Płacenie rachunków na polecenie`,
          body: `„Zapłać rachunek za prąd”: agent znajduje właściwego odbiorcę, proponuje kwotę z ostatniej faktury i czeka na Twoje potwierdzenie passkey.`,
        },
        {
          title: `Passkey przy każdej transakcji`,
          body: `Każda płatność wychodząca wymaga wyraźnego gestu biometrycznego lub klucza sprzętowego. Nie da się przelać pieniędzy bez Twojej aktywnej zgody.`,
        },
      ],
      list2: [
        {
          title: `Passkey WebAuthn przy każdej transakcji`,
          body: `Każde działanie, które przenosi pieniądze, uruchamia ceremonię WebAuthn. Twoja biometria (Face ID, odcisk palca) lub klucz sprzętowy tworzy podpis kryptograficzny autoryzujący konkretną kwotę i odbiorcę.`,
        },
        {
          title: `Potwierdzenie kryptograficzne`,
          body: `Propozycje transakcji są podpisywane przez środowisko agenta przed wyświetleniem. Zawsze zatwierdzasz ładunek odporny na manipulację: to, co widzisz, jest dokładnie tym, co zostanie wykonane.`,
        },
        {
          title: `Tokeny ograniczone do jednego działania`,
          body: `Tokeny uwierzytelniające UADP są ograniczone do jednego działania i wygasają natychmiast po użyciu. Przejętego tokenu nie da się odtworzyć ani użyć do autoryzacji innej transakcji.`,
        },
        {
          title: `Żadnych fraz seed w promptach`,
          body: `Klucze prywatne żyją wyłącznie w Secure Enclave, TPM lub StrongBox Twojego urządzenia. Nigdy nie są wyodrębniane, wklejane do czatu ani przesyłane przez żadną sieć.`,
        },
      ],
      list3: [
        {
          q: `Czy mój bank jest obsługiwany?`,
          a: `Astral obsługuje każdy bank, który udostępnia manifest UADP. W przypadku banków, które jeszcze nie obsługują UADP natywnie, Astral używa adapterów scrapujących, które normalizują dane kont do tego samego strukturalnego schematu JSON. Główne banki detaliczne w USA, UE i Wielkiej Brytanii są objęte biblioteką adapterów.`,
        },
        {
          q: `Czy Astral przechowuje moje dane logowania do banku?`,
          a: `Nie. Astral używa passkey WebAuthn dla każdej usługi: Twoje dane logowania do banku nigdy nie są wpisywane w Astral ani zapisywane na żadnym serwerze. Tokeny uwierzytelniające są ograniczone do pojedynczego działania i wygasają po użyciu. Twój klucz prywatny nigdy nie opuszcza Secure Enclave ani TPM Twojego urządzenia.`,
        },
        {
          q: `Czy agent może przelać pieniądze bez mojej zgody?`,
          a: `Nigdy. Każda transakcja wychodząca wymaga Twojego wyraźnego potwierdzenia passkey. Agent proponuje przelew, pokazuje dokładną kwotę, odbiorcę i cel, a Ty zatwierdzasz gestem biometrycznym lub kluczem sprzętowym. Nie ma sposobu, by ominąć ten krok.`,
        },
        {
          q: `Jakie przepisy dotyczą bankowości agentowej?`,
          a: `Astral działa jako klient do odczytu i działania na Twoich istniejących kontach bankowych, podobnie jak klienci Open Banking PSD2 w UE. Astral nie przechowuje środków, nie wydaje kart i nie świadczy usług finansowych. Zgodność z przepisami leży po stronie banku. Astral dodaje warstwę agenta chroniącą prywatność.`,
        },
      ],
      list4: [
        {
          label: `Dlaczego Astral`,
        },
        {
          label: `Protokół UADP`,
        },
        {
          label: `Zastosowanie: poczta`,
        },
        {
          label: `Zastosowanie: zakupy`,
        },
      ],
    },
  },
  useCaseEmail: {
    faqStructuredData: {
      mainEntity: [
        {
          name: `Czy działa z Gmailem?`,
          acceptedAnswer: {
            text: `Tak. Astral łączy się dziś z Gmailem, Outlookiem i Fastmail. Każdy dostawca, który udostępnia manifest UADP, jest obsługiwany natywnie. Dostawcy bez UADP są obsługiwani przez adaptery scrapujące Astral, które normalizują Twoją skrzynkę do danych strukturalnych, na których agent może działać.`,
          },
        },
        {
          name: `Czy moją pocztę czyta dostawca AI?`,
          acceptedAnswer: {
            text: `Do LLM trafia tylko treść, o którą wyraźnie pytasz. Twój klucz prywatny nigdy nie opuszcza urządzenia, a Astral nigdy nie wysyła całej Twojej skrzynki na żaden serwer. Prompty są ograniczone do minimalnego kontekstu potrzebnego do odpowiedzi na Twoją prośbę.`,
          },
        },
        {
          name: `Czy może wysyłać maile w moim imieniu?`,
          acceptedAnswer: {
            text: `Tak, za Twoim potwierdzeniem. Agent przygotowuje odpowiedź i pokazuje ją przed wysłaniem. Zatwierdzasz gestem passkey: żadna wiadomość nie opuszcza Twojego konta bez wyraźnego kroku potwierdzenia.`,
          },
        },
        {
          name: `Co, jeśli dostawca nie obsługuje UADP?`,
          acceptedAnswer: {
            text: `Astral wraca do warstwy adapterów scrapujących. Definicje adapterów w YAML normalizują klientów poczty opartych na HTML do tego samego strukturalnego schematu JSON, którego agent używa dla dostawców natywnie obsługujących UADP. Z perspektywy agenta doświadczenie jest identyczne.`,
          },
        },
      ],
    },
    t: {
      aiAgentForEmailStop: `Agent AI do poczty — przestań zarządzać skrzynką | Astral`,
      astralSAiAgentReads: `Agent AI Astral czyta, sortuje, przygotowuje i wysyła odpowiedzi na Twoją pocztę w Gmailu, Outlooku i Fastmail, wszystko w jednej rozmowie. Chronione passkey. Local-first.`,
      useCaseEmail: `<span class="@c1"></span> Zastosowanie &middot; Poczta`,
      aiAgentForEmailStop2: `Agent AI do poczty &mdash; <span class="@c6"> przestań zarządzać skrzynką, </span> niech zrobi to Twój agent`,
      astralSAgentReadsTriages: `Agent Astral czyta, sortuje, przygotowuje i wysyła odpowiedzi na Twoją pocztę w Gmailu, Outlooku i Fastmail &mdash; wszystko w jednej rozmowie.`,
      downloadAstral: `Pobierz Astral`,
      whyAstral: `Dlaczego Astral`,
      theInboxIsABroken: `Skrzynka odbiorcza to zepsuty interfejs`,
      emailWasDesignedForHumans: `Poczta została zaprojektowana dla ludzi, którzy ręcznie sortują, czytają i odpowiadają na jedną wiadomość naraz. Dziś przeciętny pracownik dostaje ponad 120 maili dziennie. Skrzynka stała się drugą pracą &mdash; sortuj, wypisuj się, odkładaj, etykietuj, archiwizuj, powtarzaj.`,
      noAmountOfFiltersOr: `Żadna liczba filtrów ani inteligentnych folderów nie naprawi interfejsu obsługiwanego zasadniczo przez człowieka. Problemem nie jest klient poczty. Problemem jest to, że człowiek wykonuje pracę, którą powinien przejąć dobrze poinformowany agent. Astral zastępuje skrzynkę rozmową.`,
      whatYourAgentCanDo: `Co może zrobić Twój agent`,
      howItWorks: `Jak to działa`,
      exampleConversations: `Przykładowe rozmowy`,
      catchMeUpOnWhat: `„Wprowadź mnie w to, co przegapiłem, gdy mnie nie było.”`,
      youGot47Emails3: `Dostałeś 47 maili. 3 wymagają Twojej uwagi: poprawka umowy od działu prawnego (termin w piątek), pytanie od Marca o budżet na Q3 i konflikt w kalendarzu, który oznaczył Twój asystent. Reszta to newslettery, paragony i automatyczne alerty. Mam je zarchiwizować?`,
      declineThe3pmMeetingWith: `„Uprzejmie odrzuć spotkanie o 15:00 z Jensenem.”`,
      draftReadyHiJensenThanks: `Szkic gotowy: „Cześć Jensen, dziękuję za zaproszenie, ale w czwartek o 15:00 nie dam rady. Chętnie znajdę inny termin w przyszłym tygodniu, jeśli Ci to pasuje.” Mam to wysłać?`,
      unsubscribeFromAnythingIHaven: `„Wypisz mnie ze wszystkiego, czego nie otwierałem od 3 miesięcy.”`,
      found14SendersMatchingThat: `Znalazłem 14 nadawców spełniających to kryterium: Morning Brew, ProductHunt digest, 3 newslettery testowe SaaS i 9 innych. Wyślę prośby o wypisanie do wszystkich 14. Potwierdzasz?`,
      privacyByDesign: `Prywatność już w projekcie`,
      keysStayOnYourDevice: `Klucze zostają na Twoim urządzeniu`,
      webauthnPasskeysAreStoredIn: `Passkey WebAuthn są przechowywane w Secure Enclave lub TPM Twojego urządzenia. Serwer Astral nigdy nie przechowuje Twoich danych uwierzytelniających &mdash; nawet tymczasowo.`,
      minimalContextToLlm: `Minimalny kontekst dla LLM`,
      onlyTheEmailContentRequired: `Do modelu językowego trafia tylko treść maila potrzebna do odpowiedzi na Twoją konkretną prośbę. Cała Twoja skrzynka nigdy nie opuszcza urządzenia jako zbiorcza paczka.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      exploreAstral: `Poznaj Astral`,
    },
    data: {
      list1: [
        {
          title: `Podsumowanie poczty z nocy`,
          body: `Obudź się z dwuzdaniowym streszczeniem: co ważne, co może poczekać, co możesz całkiem zignorować.`,
        },
        {
          title: `Szkice odpowiedzi Twoim głosem`,
          body: `Agent uczy się na Twoich dotychczasowych odpowiedziach i pisze teksty, które brzmią jak Ty. Ty sprawdzasz, poprawiasz, potwierdzasz.`,
        },
        {
          title: `Pokazuje tylko to, co ważne`,
          body: `Paragony, newslettery i automatyczne alerty są odfiltrowane. Do Ciebie docierają tylko wątki między ludźmi.`,
        },
        {
          title: `Planowanie na podstawie wątków`,
          body: `„Umów 30-minutową rozmowę z Sarą” czyta wątek, znajduje wspólny termin i przygotowuje zaproszenie, bez kopiowania i wklejania.`,
        },
        {
          title: `Wypisywanie hurtem`,
          body: `„Wypisz mnie ze wszystkiego, czego nie otwierałem od 3 miesięcy”: agent identyfikuje, wypisuje i potwierdza listę przed działaniem.`,
        },
        {
          title: `Śledzenie zadań`,
          body: `Zobowiązania ukryte w wątkach mailowych są wyciągane i pokazywane jako zadania. Nic nie przepada.`,
        },
      ],
      list2: [
        {
          title: `Połącz przez passkey`,
          body: `Twoje konto pocztowe jest powiązane z passkey WebAuthn. Twój klucz prywatny zostaje na urządzeniu, a Astral nigdy nie widzi Twojego hasła.`,
        },
        {
          title: `UADP pobiera pocztę w strukturze`,
          body: `Zamiast HTML Astral dostaje Twoją pocztę jako typowany JSON z polami ai_hints, metadanymi, według których agent ustala priorytety i działa.`,
        },
        {
          title: `Agent działa w Twoim imieniu`,
          body: `Dajesz polecenie w języku naturalnym. Agent planuje kroki, pokazuje, co zrobi, i wykonuje to za Twoją zgodą.`,
        },
      ],
      list3: [
        {
          q: `Czy działa z Gmailem?`,
          a: `Tak. Astral łączy się dziś z Gmailem, Outlookiem i Fastmail. Każdy dostawca, który udostępnia manifest UADP, jest obsługiwany natywnie. Dostawcy bez UADP są obsługiwani przez adaptery scrapujące Astral, które normalizują Twoją skrzynkę do danych strukturalnych, na których agent może działać.`,
        },
        {
          q: `Czy moją pocztę czyta dostawca AI?`,
          a: `Do LLM trafia tylko treść, o którą wyraźnie pytasz. Twój klucz prywatny nigdy nie opuszcza urządzenia, a Astral nigdy nie wysyła całej Twojej skrzynki na żaden serwer. Prompty są ograniczone do minimalnego kontekstu potrzebnego do odpowiedzi na Twoją prośbę.`,
        },
        {
          q: `Czy może wysyłać maile w moim imieniu?`,
          a: `Tak, za Twoim potwierdzeniem. Agent przygotowuje odpowiedź i pokazuje ją przed wysłaniem. Zatwierdzasz gestem passkey: żadna wiadomość nie opuszcza Twojego konta bez wyraźnego kroku potwierdzenia.`,
        },
        {
          q: `Co, jeśli dostawca nie obsługuje UADP?`,
          a: `Astral wraca do warstwy adapterów scrapujących. Definicje adapterów w YAML normalizują klientów poczty opartych na HTML do tego samego strukturalnego schematu JSON, którego agent używa dla dostawców natywnie obsługujących UADP. Z perspektywy agenta doświadczenie jest identyczne.`,
        },
      ],
      list4: [
        {
          label: `Dlaczego Astral`,
        },
        {
          label: `Protokół UADP`,
        },
        {
          label: `Zastosowanie: bankowość`,
        },
        {
          label: `Zastosowanie: zakupy`,
        },
      ],
    },
  },
  useCaseShopping: {
    faqStructuredData: {
      mainEntity: [
        {
          name: `Jakie sklepy są obsługiwane?`,
          acceptedAnswer: {
            text: `Astral obsługuje każdego sprzedawcę, który udostępnia manifest UADP. Amazon, eBay i duże niezależne sklepy są dziś objęte adapterami UADP. W przypadku sklepów bez obsługi UADP adaptery scrapujące Astral normalizują oferty produktów do tego samego strukturalnego JSON, którego agent używa do porównań i działań na koszyku.`,
          },
        },
        {
          name: `Czy agent kupuje bez pytania?`,
          acceptedAnswer: {
            text: `Nie. Każdy zakup wymaga Twojego wyraźnego potwierdzenia passkey. Agent proponuje koszyk, pokazując dokładnie, co zamówi, w jakim sklepie i za ile, a Ty zatwierdzasz gestem biometrycznym lub kluczem sprzętowym. Automatycznego kupowania Astral nie oferuje.`,
          },
        },
        {
          name: `Jak działa śledzenie cen?`,
          acceptedAnswer: {
            text: `Podajesz agentowi produkt i docelową cenę. Astral cyklicznie odpytuje punkt końcowy UADP produktu i powiadamia Cię, gdy cena spadnie poniżej Twojego progu. Możesz ustawić samo powiadamianie albo automatyczną propozycję zakupu po spełnieniu warunku, nadal z koniecznością potwierdzenia passkey.`,
          },
        },
        {
          name: `A zwroty?`,
          acceptedAnswer: {
            text: `Agent może rozpocząć proces zwrotu przez ten sam interfejs akcji UADP, którego używa się do zakupów. Znajduje Twoje zamówienie, sprawdza okres na zwrot i generuje etykietę zwrotną lub wszczyna wniosek o zwrot pieniędzy, znów z Twoim wyraźnym potwierdzeniem, zanim cokolwiek zostanie wysłane.`,
          },
        },
      ],
    },
    t: {
      aiShoppingAgentDescribeIt: `Agent AI do zakupów — opisz, a Twój agent kupi | Astral`,
      tellYourAstralAgentWhat: `Powiedz agentowi Astral, czego potrzebujesz. Porównuje Amazon, eBay i niezależne sklepy, śledzi ceny i prosi o potwierdzenie przed zakupem. Chronione passkey. Local-first.`,
      useCaseShopping: `<span class="@c1"></span> Zastosowanie &middot; Zakupy`,
      aiShoppingAgentDescribeIt2: `Agent AI do zakupów &mdash; <span class="@c6"> opisz, </span> a Twój agent kupi`,
      tellYourAgentWhatYou: `Powiedz agentowi, czego potrzebujesz. Porównuje Amazon, eBay i niezależne sklepy &mdash; a przed zakupem prosi o potwierdzenie.`,
      downloadAstral: `Pobierz Astral`,
      whyAstral: `Dlaczego Astral`,
      theShoppingTabHell: `Piekło kart przy zakupach`,
      buyingSomethingOnlineIsSupposed: `Zakup w sieci ma być wygodny. W praktyce oznacza otwarcie 12 kart: Amazon, eBay, trzy strony marek, dwa porównywarki cen, agregator opinii i wątek z Reddita z 2022 roku. Porównujesz specyfikacje, mrużysz oczy przy gwiazdkach zawyżonych płatnymi recenzjami i w końcu zgadujesz, która oferta jest najlepsza.`,
      priceComparisonSitesAreCrawlers: `Porównywarki cen to roboty pokazujące nieaktualne dane. Serwisy z opiniami są manipulowane. A po całym tym researchu i tak musisz ręcznie dodać do koszyka, wpisać adres i wybrać dostawę, w kilku sklepach, jeśli kupujesz różne rzeczy. Agent czytający strukturalne dane produktów UADP eliminuje każdy z tych kroków.`,
      whatYourAgentCanDo: `Co może zrobić Twój agent`,
      exampleConversations: `Przykładowe rozmowy`,
      findMeAUsbC: `„Znajdź mi hub USB-C poniżej 40 $, który działa z Makiem.”`,
      found3StrongOptionsUnder: `Znalazłem 3 mocne opcje poniżej 40 $: Anker 5-in-1 (34 $, 4,6 gwiazdki, 12 tys. opinii), CalDigit Soho (38 $, 4,8 gwiazdki, 3 tys. opinii) i Satechi 6-in-1 (39 $, 4,5 gwiazdki, 8 tys. opinii). Wszystkie potwierdzone jako zgodne z macOS. Chcesz pełne porównanie specyfikacji?`,
      trackTheSonyWh1000xm5: `„Śledź Sony WH-1000XM5 i kup, gdy spadnie poniżej 250 $.”`,
      priceAlertSetCurrentPrice: `Alert cenowy ustawiony. Obecna cena: 279 $ na Amazonie. Będę sprawdzać codziennie i powiadomię Cię, gdy spadnie poniżej 250 $. Wtedy zaproponuję zakup do Twojego potwierdzenia, bo nie kupuję bez pytania.`,
      reOrderTheCoffeeI: `„Zamów jeszcze raz kawę z zeszłego miesiąca.”`,
      foundItIntelligentsiaBlackCat: `Mam: Intelligentsia Black Cat Espresso, 340 g, zamówiona 19 marca na Amazonie za 17,95 $. Obecna cena to 18,49 $. Dodać do koszyka i potwierdzić Twoim passkey?`,
      howPurchasesHappen: `Jak przebiegają zakupy`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      exploreAstral: `Poznaj Astral`,
    },
    data: {
      list1: [
        {
          title: `Wyszukiwanie w sklepach przez UADP`,
          body: `Jedno żądanie rozchodzi się jednocześnie po Amazonie, eBayu i każdym sprzedawcy obsługującym UADP. Wyniki wracają jako typowany JSON: porównywalne, sortowalne, filtrowalne.`,
        },
        {
          title: `Śledzenie cen dowolnego produktu`,
          body: `Ustaw docelową cenę. Agent monitoruje ją cyklicznie i daje znać w chwili spadku. Bez rozszerzenia przeglądarki: działa natywnie w Astral.`,
        },
        {
          title: `Łączenie działań na koszyku`,
          body: `Kupujesz w kilku sklepach? Agent składa jeden widok koszyka, pozwala przejrzeć wszystko w jednym miejscu i składa każde zamówienie jednym procesem potwierdzenia.`,
        },
        {
          title: `Weryfikacja opinii`,
          body: `Agent porównuje oceny z danymi zweryfikowanych zakupów i analizami opinii od stron trzecich, oznaczając produkty, przy których jakość opinii wygląda na zmanipulowaną.`,
        },
        {
          title: `Potwierdzenie passkey`,
          body: `Każdy zakup uruchamia ceremonię WebAuthn. Widzisz dokładnie, co kupujesz, gdzie i za ile, i zatwierdzasz biometrią lub kluczem sprzętowym.`,
        },
        {
          title: `Ponowne zamówienie z historii`,
          body: `„Zamów jeszcze raz kawę z zeszłego miesiąca”: agent znajduje dokładny produkt w historii zamówień i proponuje ponowny zakup po obecnej cenie.`,
        },
      ],
      list2: [
        {
          title: `Agent proponuje`,
          body: `Agent szuka, porównuje i składa koszyk. Pokazuje dokładnie, co zamierza kupić: produkt, sklep, cenę, dostawę.`,
        },
        {
          title: `Ty przeglądasz`,
          body: `Widzisz pełny koszyk, zanim cokolwiek się stanie. Edytuj ilości, zmieniaj sklepy albo całkiem odrzucaj pozycje.`,
        },
        {
          title: `Passkey potwierdza`,
          body: `Ceremonia WebAuthn wiąże Twoją biometrię lub klucz sprzętowy z dokładnym ładunkiem koszyka. Podpisu nie da się użyć ponownie dla innego zamówienia.`,
        },
        {
          title: `Zamówienie składane przez UADP`,
          body: `Astral przesyła zamówienie przez punkt końcowy akcji UADP sprzedawcy. W rozmowie dostajesz potwierdzenie.`,
        },
      ],
      list3: [
        {
          q: `Jakie sklepy są obsługiwane?`,
          a: `Astral obsługuje każdego sprzedawcę, który udostępnia manifest UADP. Amazon, eBay i duże niezależne sklepy są dziś objęte adapterami UADP. W przypadku sklepów bez obsługi UADP adaptery scrapujące Astral normalizują oferty produktów do tego samego strukturalnego JSON, którego agent używa do porównań i działań na koszyku.`,
        },
        {
          q: `Czy agent kupuje bez pytania?`,
          a: `Nie. Każdy zakup wymaga Twojego wyraźnego potwierdzenia passkey. Agent proponuje koszyk, pokazując dokładnie, co zamówi, w jakim sklepie i za ile, a Ty zatwierdzasz gestem biometrycznym lub kluczem sprzętowym. Automatycznego kupowania Astral nie oferuje.`,
        },
        {
          q: `Jak działa śledzenie cen?`,
          a: `Podajesz agentowi produkt i docelową cenę. Astral cyklicznie odpytuje punkt końcowy UADP produktu i powiadamia Cię, gdy cena spadnie poniżej Twojego progu. Możesz ustawić samo powiadamianie albo automatyczną propozycję zakupu po spełnieniu warunku, nadal z koniecznością potwierdzenia passkey.`,
        },
        {
          q: `A zwroty?`,
          a: `Agent może rozpocząć proces zwrotu przez ten sam interfejs akcji UADP, którego używa się do zakupów. Znajduje Twoje zamówienie, sprawdza okres na zwrot i generuje etykietę zwrotną lub wszczyna wniosek o zwrot pieniędzy, znów z Twoim wyraźnym potwierdzeniem, zanim cokolwiek zostanie wysłane.`,
        },
      ],
      list4: [
        {
          label: `Dlaczego Astral`,
        },
        {
          label: `Protokół UADP`,
        },
        {
          label: `Zastosowanie: poczta`,
        },
        {
          label: `Zastosowanie: bankowość`,
        },
      ],
    },
  },
  vsArc: {
    faqJsonLd: {
      mainEntity: [
        {
          name: `Czy Astral zastępuje Arc?`,
          acceptedAnswer: {
            text: `Astral nie jest bezpośrednim zamiennikiem Arc: to kolejny krok poza wizją Arc. Arc na nowo wymyślił, jak ludzie przeglądają sieć. Astral całkiem usuwa warstwę przeglądania: agent AI pobiera, filtruje i prezentuje Twoje dane przez UADP, więc w ogóle nie otwierasz karty. Jeśli pokochałeś filozofię Arc, Astral jest tym, dokąd ona prowadzi.`,
          },
        },
        {
          name: `Czy mogę używać Astral razem z Arc?`,
          acceptedAnswer: {
            text: `Tak. Astral to natywna aplikacja desktopowa Tauri 2 i bez problemu działa obok Arc, Chrome lub dowolnej innej przeglądarki. Arc sprawdza się przy interaktywnych stronach i pięknie uporządkowanych przestrzeniach; Astral wybierz, gdy chcesz, by agent załatwił zadanie, a Ty w ogóle nie otwierał przeglądarki.`,
          },
        },
        {
          name: `Czy Astral ma wizualny interfejs przeglądania jak Arc?`,
          acceptedAnswer: {
            text: `Astral ma interfejs, czyli powłokę konwersacyjną i panele danych strukturalnych renderowane przez ComponentConfig, ale nie renderuje dowolnych stron internetowych. Interfejs jest zbudowany do czytania odpowiedzi agenta i zarządzania usługami, a nie do tradycyjnej nawigacji opartej na kartach.`,
          },
        },
        {
          name: `Co dzieje się ze Spaces i Easels z Arc w przepływie agentowym?`,
          acceptedAnswer: {
            text: `Arc Spaces to świetny sposób porządkowania otwartych kart. W Astral porządkujesz zamiast tego usługi i przepływy pracy agenta. ComponentConfig pozwala agentowi układać panele, karty i kanały, sterowane głosem lub tekstem, zapisywane w lokalnym profilu i synchronizowane między urządzeniami.`,
          },
        },
      ],
    },
    t: {
      astralVsArcTheAgentic: `Astral kontra Arc: agentowa alternatywa dla przeglądarki Arc`,
      arcReimaginedBrowsingForHumans: `Arc na nowo wymyślił przeglądanie dla ludzi. Astral całkiem usuwa przeglądarkę: agenci obsługują Twoje dane przez UADP. Poznaj agentową alternatywę dla Arc.`,
      breadcrumb: `Ścieżka nawigacji`,
      astral: `Astral`,
      vsArc: `kontra Arc`,
      comparisonAgenticBrowserVsArc: `<span class="@c8"></span> Porównanie &middot; Przeglądarka agentowa kontra Arc`,
      astralVsArcTheAgentic2: `Astral kontra Arc:<br /> <span class="@c6"> agentowa alternatywa dla przeglądarki Arc </span>`,
      arcIsGenuinelyBeautifulThe: `Arc jest naprawdę piękny. The Browser Company wyznaczyło nowy standard tego, jak przeglądarka może wyglądać i się zachowywać: Spaces, Easels, Little Arc, pasek poleceń. To najbardziej przemyślane UX przeglądarki od lat i mówimy to szczerze.`,
      astralIsTheNextStep: `Astral to kolejny krok, ku któremu zmierza filozofia Arc: a gdyby w ogóle nie trzeba było przeglądać? Agent AI sięga po Twoje dane jako strukturalny JSON przez otwarty <a href="/uadp" class="@c3">protokół UADP</a>, podpisuje żądania Twoim passkey i prezentuje wyniki w <a href="/agentic-browser" class="@c3">interfejsie rozmowy</a>, który konfigurujesz głosem. Bez kart. Bez adresów URL. Bez przeglądania.`,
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
      downloadAstralAndSeeWhat: `Pobierz Astral i zobacz, jak wygląda przeglądanie natywne dla agentów. Bez kart. Po prostu powiedz agentowi, czego potrzebujesz.`,
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          feature: `Filozofia`,
          astral: `Bez przeglądania: agenci pobierają, filtrują i prezentują dane w Twoim imieniu`,
          arc: `Piękne przeglądanie: na nowo pomyślane karty, przestrzenie i pasek poleceń`,
        },
        {
          feature: `Główne wejście`,
          astral: `Polecenie głosowe lub tekstowe dla agenta AI`,
          arc: `Przeglądanie sterowane klawiaturą z dopracowanym paskiem poleceń`,
        },
        {
          feature: `Karty`,
          astral: `Brak: usługi i przepływy pracy agenta zastępują karty`,
          arc: `Przestrzenie, przypięte karty i automatyczna archiwizacja`,
        },
        {
          feature: `Integracja AI`,
          astral: `Natywna dla agentów: AI jest głównym napędem, a nie dodatkiem w pasku bocznym`,
          arc: `Funkcje AI Arc Max (podsumowania, odpowiedzi na pytania) jako dodatki`,
        },
        {
          feature: `Prywatność`,
          astral: `Local-first, tokeny podpisane passkey, zero haseł, klucze nigdy nie opuszczają urządzenia`,
          arc: `Synchronizacja w chmurze przez serwery The Browser Company`,
        },
        {
          feature: `Model dostępu do danych`,
          astral: `Strukturalny JSON przez otwarty protokół UADP z awaryjnym scrapowaniem`,
          arc: `Standardowy HTTP / renderowanie HTML z wykonywaniem JS`,
        },
        {
          feature: `Przepływy między usługami`,
          astral: `Natywne: agent koordynuje pocztę, bankowość i zakupy w jednym żądaniu`,
          arc: `Ręczne: użytkownik otwiera karty dla każdej usługi`,
        },
        {
          feature: `Otwarty protokół`,
          astral: `Tak: UADP to otwarta specyfikacja, którą każdy może zaimplementować`,
          arc: `Brak otwartego protokołu; własnościowa warstwa synchronizacji i AI`,
        },
      ],
      list2: [
        {
          title: `Nie znosisz zarządzania kartami`,
          body: `Automatyczna archiwizacja w Arc była krokiem w dobrą stronę. Astral całkiem usuwa paradygmat kart: agent przynosi informacje do Ciebie.`,
        },
        {
          title: `Chcesz, by AI robiło więcej`,
          body: `Arc Max dodaje AI do przeglądarki. Astral czyni AI przeglądarką. Różnica nie jest kosmetyczna, lecz architektoniczna.`,
        },
        {
          title: `Dbasz o prywatność`,
          body: `Jeśli synchronizacja w chmurze w Arc kiedykolwiek wydawała się kompromisem, projekt local-first Astral i passkey oparte na Secure Enclave dadzą Ci poczucie powrotu do domu.`,
        },
      ],
      list3: [
        {
          q: `Czy Astral zastępuje Arc?`,
          a: `Astral nie jest bezpośrednim zamiennikiem Arc: to kolejny krok poza wizją Arc. Arc na nowo wymyślił, jak ludzie przeglądają sieć. Astral całkiem usuwa warstwę przeglądania: agent AI pobiera, filtruje i prezentuje Twoje dane przez UADP, więc w ogóle nie otwierasz karty. Jeśli pokochałeś filozofię Arc, Astral jest tym, dokąd ona prowadzi.`,
        },
        {
          q: `Czy mogę używać Astral razem z Arc?`,
          a: `Tak. Astral to natywna aplikacja desktopowa Tauri 2 i bez problemu działa obok Arc, Chrome lub dowolnej innej przeglądarki. Arc sprawdza się przy interaktywnych stronach i pięknie uporządkowanych przestrzeniach; Astral wybierz, gdy chcesz, by agent załatwił zadanie, a Ty w ogóle nie otwierał przeglądarki.`,
        },
        {
          q: `Czy Astral ma wizualny interfejs przeglądania jak Arc?`,
          a: `Astral ma interfejs, czyli powłokę konwersacyjną i panele danych strukturalnych renderowane przez ComponentConfig, ale nie renderuje dowolnych stron internetowych. Interfejs jest zbudowany do czytania odpowiedzi agenta i zarządzania usługami, a nie do tradycyjnej nawigacji opartej na kartach.`,
        },
        {
          q: `Co dzieje się ze Spaces i Easels z Arc w przepływie agentowym?`,
          a: `Arc Spaces to świetny sposób porządkowania otwartych kart. W Astral porządkujesz zamiast tego usługi i przepływy pracy agenta. ComponentConfig pozwala agentowi układać panele, karty i kanały, sterowane głosem lub tekstem, zapisywane w lokalnym profilu i synchronizowane między urządzeniami.`,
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
            text: `Nie w pełni, a przynajmniej jeszcze nie. Chrome świetnie renderuje dowolne strony, uruchamia aplikacje webowe i obsługuje starsze serwisy. Astral zastępuje Chrome w agentowych przepływach, które wykonujesz codziennie: sortowanie poczty, sprawdzanie banku, zakupy, czytanie kanałów. Pomyśl o nim jak o Chrome dla Twojego agenta AI, który przejmuje powtarzalne zadania z danymi, byś spędzał mniej czasu w kartach.`,
          },
        },
        {
          name: `Czy mogę używać Astral i Chrome jednocześnie?`,
          acceptedAnswer: {
            text: `Oczywiście. Astral działa jako natywna aplikacja desktopowa (Tauri 2) obok każdej przeglądarki, którą już masz. Chrome sprawdza się przy interaktywnych aplikacjach webowych i starszych serwisach; Astral używaj, gdy chcesz kazać agentowi AI sprawdzić skrzynkę, śledzić paczkę lub podsumować wyciąg z konta.`,
          },
        },
        {
          name: `Czy Astral obsługuje rozszerzenia Chrome?`,
          acceptedAnswer: {
            text: `Nie. Astral nie renderuje stron internetowych, więc rozszerzenia nie mają się czego uchwycić. Zamiast tego możliwości dodaje się przez adaptery usług UADP i układy ComponentConfig. Jeśli polegasz na konkretnym rozszerzeniu, ten przypadek lepiej na razie zostawić w Chrome.`,
          },
        },
        {
          name: `Czy Astral jest dostępny dla Windows, Maca i Linuksa?`,
          acceptedAnswer: {
            text: `Tak. Astral jest zbudowany w Tauri 2 i celuje w macOS, Windows i Linuksa z jednej bazy kodu. Aplikacje mobilne (Android i iOS) są w planach. Instalatory na pulpit są obecnie w fazie pre-alpha; zapisz się, by dostać powiadomienie, gdy się pojawią.`,
          },
        },
      ],
    },
    t: {
      astralVsChromeWhyAn: `Astral kontra Chrome: dlaczego przeglądarka agentowa pokonuje tradycyjną`,
      chromeRendersPagesForHumans: `Chrome renderuje strony dla ludzi. Astral daje agentom AI strukturalny dostęp do Twoich danych. Porównaj przeglądarkę agentową z Chrome i zobacz, kiedy która wygrywa.`,
      breadcrumb: `Ścieżka nawigacji`,
      astral: `Astral`,
      vsChrome: `kontra Chrome`,
      comparisonAgenticBrowserVsChrome: `<span class="@c1"></span> Porównanie &middot; Przeglądarka agentowa kontra Chrome`,
      astralVsChromeWhyAn2: `Astral kontra Chrome:<br /> <span class="@c6"> dlaczego przeglądarka agentowa pokonuje tradycyjną </span>`,
      chromeIsAMasterpieceOf: `Chrome to arcydzieło inżynierii silników renderujących: zamienia surowy HTML w piksele dla ludzkich oczu. Astral to coś innego: interfejs dla agentów AI, którzy sięgają po Twoje dane jako strukturalny JSON przez otwarty <a href="/uadp" class="@c3">protokół UADP</a>. Bez renderowania. Bez kart. Bez formularzy. Powiedz agentowi, czego potrzebujesz, a on zajmie się resztą, podpisując Twoim passkey, a klucze prywatne nigdy nie opuszczają urządzenia.`,
      theAgenticBrowserVsChrome: `Spór o przeglądarkę agentową i Chrome nie dotyczy tego, która szybciej renderuje stronę. Dotyczy tego, czy przyszłość informatyki w ogóle wymaga przeglądarki, czy raczej agenta, który już wie, czego potrzebujesz.`,
      sideBySideAgenticBrowser: `Porównanie: przeglądarka agentowa kontra Chrome`,
      feature: `Funkcja`,
      agenticBrowser: `(przeglądarka agentowa)`,
      chrome: `Chrome`,
      whenChromeStillWins: `Kiedy Chrome wciąż wygrywa`,
      astralIsComplementaryToChrome: `Astral uzupełnia Chrome, a nie zastępuje go jeden do jednego. Bądźmy szczerzy co do ograniczeń.`,
      whenAstralWins: `Kiedy wygrywa Astral`,
      agenticWorkflowsWhereYouWant: `Przepływy agentowe, w których chcesz wyników, a nie sesji przeglądarki.`,
      frequentlyAskedQuestions: `Najczęściej zadawane pytania`,
      whatIsAnAgenticBrowser: `Czym jest przeglądarka agentowa?`,
      aboutUadp: `O UADP`,
      astralVsArc: `Astral kontra Arc`,
      astralVsDia: `Astral kontra Dia`,
      readyToBrowseWithAn: `Gotowy przeglądać z agentem?`,
      downloadAstralTalkToAn: `Pobierz Astral, porozmawiaj z agentem AI i przekonaj się na własne oczy, czym różni się przeglądarka agentowa od Chrome.`,
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          feature: `Główny interfejs`,
          astral: `Konwersacyjny: mów lub pisz do agenta AI`,
          chrome: `Wizualny: klikaj, przewijaj, pisz na stronach`,
        },
        {
          feature: `Dostęp do danych`,
          astral: `Strukturalny JSON przez UADP, bez parsowania HTML`,
          chrome: `Renderuje HTML; brak warstwy danych strukturalnych`,
        },
        {
          feature: `Model prywatności`,
          astral: `Local-first, tokeny podpisane passkey, klucze nigdy nie opuszczają urządzenia`,
          chrome: `Profil synchronizowany w chmurze, ciasteczka, śledzenie przez strony trzecie`,
        },
        {
          feature: `Rozszerzenia`,
          astral: `Adaptery usług UADP (na poziomie protokołu)`,
          chrome: `Bogaty ekosystem rozszerzeń (Manifest V3)`,
        },
        {
          feature: `Integracja AI`,
          astral: `Natywna dla agentów: AI jest głównym napędem`,
          chrome: `AI jako dodatek (Gemini Nano, opcjonalnie)`,
        },
        {
          feature: `Uwierzytelnianie`,
          astral: `Passkey WebAuthn oparte na Secure Enclave / TPM`,
          chrome: `Hasła + opcjonalna obsługa passkey`,
        },
        {
          feature: `Współpraca z Twoim agentem`,
          astral: `Tak: zbudowany od podstaw pod przepływy sterowane przez agenta`,
          chrome: `Częściowa: agenci mogą sterować przez CDP, nie natywnie`,
        },
        {
          feature: `Centralizuje usługi`,
          astral: `Tak: poczta, bankowość, zakupy i social media w jednym interfejsie agenta`,
          chrome: `Nie: wymaga osobnych kart dla każdej usługi`,
        },
      ],
      list2: [
        {
          title: `Dowolne strony internetowe`,
          body: `Jeśli usługa nie ma manifestu UADP ani adaptera scrapującego, Chrome ją wyrenderuje, a Astral nie. Złożone SPA, interaktywne dashboardy i starsze aplikacje intranetowe zostają w Chrome.`,
        },
        {
          title: `Gry w przeglądarce i WebGL`,
          body: `Astral nie ma silnika renderującego. Gry, doświadczenia WebGL i rozbudowane interaktywne aplikacje webowe to teren Chrome.`,
        },
        {
          title: `DevTools i tworzenie stron`,
          body: `Chrome DevTools pozostają złotym standardem debugowania frontendu. Jeśli budujesz lub analizujesz stronę, Chrome to właściwe narzędzie.`,
        },
      ],
      list3: [
        {
          title: `Sortowanie poczty`,
          body: `„Podsumuj moje nieprzeczytane maile i oznacz wszystko od banku.” Jedno zdanie zastępuje dwadzieścia minut zarządzania kartami.`,
        },
        {
          title: `Bankowość i finanse`,
          body: `Sprawdzaj salda, wychwytuj nietypowe transakcje i dostawaj tygodniowe podsumowanie wydatków, bez logowania się na stronie banku.`,
        },
        {
          title: `Zakupy i śledzenie cen`,
          body: `„Znajdź najlepszą ofertę na buty do biegania poniżej 120 $.” Agent szuka, porównuje i raportuje, a Ty tylko zatwierdzasz.`,
        },
        {
          title: `Zadania cykliczne`,
          body: `Pozwól agentowi rezerwować terminy, śledzić dostawy i monitorować wzmianki w mediach społecznościowych według harmonogramu, który ustalisz, bez niańczenia.`,
        },
      ],
      list4: [
        {
          q: `Czy Astral zastępuje Chrome?`,
          a: `Nie w pełni, a przynajmniej jeszcze nie. Chrome świetnie renderuje dowolne strony, uruchamia aplikacje webowe i obsługuje starsze serwisy. Astral zastępuje Chrome w agentowych przepływach, które wykonujesz codziennie: sortowanie poczty, sprawdzanie banku, zakupy, czytanie kanałów. Pomyśl o nim jak o dedykowanym interfejsie Twojego agenta AI, który przejmuje powtarzalne zadania z danymi, byś spędzał mniej czasu w kartach.`,
        },
        {
          q: `Czy mogę używać Astral i Chrome jednocześnie?`,
          a: `Oczywiście. Astral działa jako natywna aplikacja desktopowa (Tauri 2) obok każdej przeglądarki, którą już masz. Chrome sprawdza się przy interaktywnych aplikacjach webowych i starszych serwisach; Astral używaj, gdy chcesz kazać agentowi AI sprawdzić skrzynkę, śledzić paczkę lub podsumować wyciąg z konta.`,
        },
        {
          q: `Czy Astral obsługuje rozszerzenia Chrome?`,
          a: `Nie. Astral nie renderuje stron internetowych, więc rozszerzenia nie mają się czego uchwycić. Zamiast tego możliwości dodaje się przez adaptery usług UADP i układy ComponentConfig. Jeśli polegasz na konkretnym rozszerzeniu, ten przypadek lepiej na razie zostawić w Chrome.`,
        },
        {
          q: `Czy Astral jest dostępny dla Windows, Maca i Linuksa?`,
          a: `Tak. Astral jest zbudowany w Tauri 2 i celuje w macOS, Windows i Linuksa z jednej bazy kodu. Aplikacje mobilne (Android i iOS) są w planach. Instalatory na pulpit są obecnie w fazie pre-alpha.`,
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
            text: `Zarówno Dia, jak i Astral stawiają AI w centrum doświadczenia przeglądarki. Kluczowa różnica to protokół i prywatność. Astral jest zbudowany na UADP, otwartym protokole danych strukturalnych, w którym agent korzysta z usług przez podpisany JSON zamiast scrapować HTML. Twoje klucze prywatne nigdy nie opuszczają urządzenia (Secure Enclave / TPM). Dia owija warstwę AI wokół konwencjonalnego silnika przeglądarki, w podejściu własnościowym.`,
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
            text: `Local-first oznacza, że Twoje klucze prywatne, konfiguracja agenta i pamięć podręczna danych żyją na Twoim urządzeniu. Astral używa passkey WebAuthn opartych na Secure Enclave (macOS/iOS), TPM (Windows) lub StrongBox (Android). Żadna usługa chmurowa nigdy nie widzi Twojego klucza prywatnego. Synchronizacja między urządzeniami używa zaszyfrowanych ładunków podpisanych Twoim passkey.`,
          },
        },
        {
          name: `Czy Astral może korzystać z usług, które nie obsługują UADP?`,
          acceptedAnswer: {
            text: `Tak. Astral zawiera warstwę adapterów scrapujących: adaptery zdefiniowane w YAML, które normalizują odpowiedzi HTML do typów schematów UADP. Dzięki temu nawet usługi bez manifestu UADP są dostępne przez ten sam strukturalny interfejs agenta. Usługi natywnie obsługujące UADP po prostu dają bogatsze, bardziej niezawodne dane.`,
          },
        },
      ],
    },
    t: {
      astralVsDiaAnOpen: `Astral kontra Dia: alternatywna przeglądarka agentowa z otwartym protokołem`,
      diaIsTheBrowserCompany: `Dia to przeglądarka AI od The Browser Company. Astral to przeglądarka agentowa local-first z otwartym protokołem, zbudowana na UADP. Porównaj prywatność, protokół i filozofię.`,
      breadcrumb: `Ścieżka nawigacji`,
      astral: `Astral`,
      vsDia: `kontra Dia`,
      comparisonAstralVsDiaBrowser: `<span class="@c1"></span> Porównanie &middot; Astral kontra przeglądarka Dia`,
      astralVsDiaAnOpen2: `Astral kontra Dia:<br /> <span class="@c6"> alternatywna przeglądarka agentowa z otwartym protokołem </span>`,
      diaIsTheBrowserCompany2: `Dia to odpowiedź The Browser Company na moment przeglądarek AI i ciekawa odpowiedź. Wzięcie dziedzictwa Arc i nałożenie na silnik przeglądarki doświadczenia natywnego dla AI to rozsądne podejście. Szanujemy ten rozmach.`,
      astralStartsFromADifferent: `Astral wychodzi z innego założenia: otwartego protokołu o nazwie <a href="/uadp" class="@c3">UADP</a>, który daje agentom AI strukturalny dostęp do Twoich danych, bez renderowania HTML, bez silnika przeglądarki i bez tego, by Twoje klucze prywatne kiedykolwiek dotknęły serwera. Local-first, podpisany passkey i zbudowany dla <a href="/agentic-browser" class="@c3">sieci agentowej</a>.`,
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
      experienceWhatLocalFirstOpen: `Poczuj, jak wygląda przeglądanie local-first, z otwartym protokołem i natywne dla agentów. Darmowe pobranie, konto niepotrzebne.`,
      downloadAstral: `Pobierz Astral`,
    },
    data: {
      list1: [
        {
          feature: `Model`,
          astral: `Natywny dla agentów: bez silnika przeglądarki; AI jest całym interfejsem`,
          dia: `Przeglądarka wzbogacona AI: silnik przeglądarki z warstwą AI na wierzchu`,
        },
        {
          feature: `Protokół`,
          astral: `Otwarty UADP: strukturalny JSON, autodiscovery przez /.well-known/uadp.json`,
          dia: `Własnościowa warstwa AI nad standardowym HTTP / HTML`,
        },
        {
          feature: `Prywatność / local-first`,
          astral: `Klucze prywatne nigdy nie opuszczają urządzenia; lokalny magazyn SQLite; szyfrowana synchronizacja`,
          dia: `Funkcje AI w chmurze; dane przetwarzane po stronie serwera`,
        },
        {
          feature: `Uwierzytelnianie passkey`,
          astral: `WebAuthn oparte na Secure Enclave, TPM lub StrongBox: zero haseł`,
          dia: `Standardowa obsługa danych logowania w przeglądarce`,
        },
        {
          feature: `Awaryjne scrapowanie`,
          astral: `Adaptery YAML normalizują HTML do schematu UADP dla usług bez natywnej obsługi`,
          dia: `Przeglądarka renderuje HTML natywnie; brak warstwy normalizacji`,
        },
        {
          feature: `Konfigurowalny interfejs`,
          astral: `ComponentConfig: serializowalny układ JSON, edytowalny głosem, synchronizowany`,
          dia: `Standardowy interfejs przeglądarki; pasek boczny AI`,
        },
        {
          feature: `Synchronizacja między urządzeniami`,
          astral: `Szyfrowany ładunek podpisany passkey; bez zależności od chmury strony trzeciej`,
          dia: `Synchronizacja w chmurze przez infrastrukturę The Browser Company`,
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
          title: `Tokeny podpisane passkey`,
          body: `Każde żądanie UADP wysyłane przez Astral jest podpisane passkey opartym na bezpiecznym sprzęcie Twojego urządzenia (Secure Enclave w Apple Silicon, TPM w Windows). Usługa weryfikuje podpis, nigdy nie widząc Twojego klucza prywatnego. Zero haseł. Zero wektorów phishingu.`,
        },
        {
          title: `Interfejs sterowany przez ComponentConfig`,
          body: `Twój interfejs to serializowalny JSON, a nie sztywne układy. Powiedz agentowi „pokaż pocztę w trybie kompaktowym po lewej, karty bankowe po prawej”, a ComponentConfig zaktualizuje się natychmiast. Zapisuje się w Twoim lokalnym profilu i synchronizuje między urządzeniami zaszyfrowanym ładunkiem.`,
        },
      ],
      list3: [
        {
          q: `Czym Astral różni się od Dia?`,
          a: `Zarówno Dia, jak i Astral stawiają AI w centrum doświadczenia przeglądarki. Kluczowa różnica to protokół i prywatność. Astral jest zbudowany na UADP, otwartym protokole danych strukturalnych, w którym agent korzysta z usług przez podpisany JSON zamiast scrapować HTML. Twoje klucze prywatne nigdy nie opuszczają urządzenia (Secure Enclave / TPM). Dia owija warstwę AI wokół konwencjonalnego silnika przeglądarki, w podejściu własnościowym.`,
        },
        {
          q: `Czy Astral ma otwarty kod źródłowy?`,
          a: `Nie. Astral to darmowe pobranie, ale jego kod źródłowy nie jest publiczny. Otwarty jest protokół: specyfikacja UADP jest opublikowana na GitHubie na licencji MIT, więc każda usługa może ją zaimplementować, a każdy agent z niej korzystać. Wierzymy, że otwarte protokoły są niezbędne dla sieci agentowej.`,
        },
        {
          q: `Co oznacza local-first w Astral?`,
          a: `Local-first oznacza, że Twoje klucze prywatne, konfiguracja agenta i pamięć podręczna danych żyją na Twoim urządzeniu. Astral używa passkey WebAuthn opartych na Secure Enclave (macOS/iOS), TPM (Windows) lub StrongBox (Android). Żadna usługa chmurowa nigdy nie widzi Twojego klucza prywatnego. Synchronizacja między urządzeniami używa zaszyfrowanych ładunków podpisanych Twoim passkey.`,
        },
        {
          q: `Czy Astral może korzystać z usług, które nie obsługują UADP?`,
          a: `Tak. Astral zawiera warstwę adapterów scrapujących: adaptery zdefiniowane w YAML, które normalizują odpowiedzi HTML do typów schematów UADP. Dzięki temu nawet usługi bez manifestu UADP są dostępne przez ten sam strukturalny interfejs agenta. Usługi natywnie obsługujące UADP po prostu dają bogatsze, bardziej niezawodne dane.`,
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
      useCases: `Zastosowania`,
      email: `Poczta`,
      banking: `Bankowość`,
      shopping: `Zakupy`,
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
    defaultDescription: `Astral to przeglądarka agentowa oparta na UADP (Universal Agentic Data Protocol). Jedna przeglądarka stawiająca na AI, która centralizuje każdą usługę, z którą styka się Twój agent: pocztę, bankowość, zakupy i więcej. Bez kart, bez formularzy: po prostu powiedz agentowi, czego potrzebujesz.`,
    imageAlt: `Astral — przeglądarka agentowa`,
    keywords: `przeglądarka agentowa, przeglądarka z agentem AI, przeglądarka AI-first, Universal Agentic Data Protocol, UADP, alternatywa dla Arc, alternatywa dla Dia, alternatywa dla Perplexity Comet, agentowa przeglądarka bankowa, agentowa przeglądarka poczty, agentowa przeglądarka zakupów, przeglądarka AI, przeglądarka bez kart, przeglądarka sterowana przez agenta, PerseuSoft Astral`,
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
