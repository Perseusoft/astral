import type { SiteOverride } from "./types";

/** Site texts for locale `ja`. Rules in `./README.md`. */
export const ja: SiteOverride = {
  "home": {
    "faqJsonLd": {
      "mainEntity": [
        {
          "name": "Astral とは何ですか？ Chrome や Arc とどう違いますか？",
          "acceptedAnswer": {
            "text": "Astral は、エージェント時代のためのエージェント型ブラウザです。AIエージェントとあなたが、同じ実際のブラウザタブで作業します。コーディングエージェントは MCP で接続し、あなたが見ている前で、作成中のページを操作してテストします。Astral 独自のエージェントは、UADP（Universal Agentic Data Protocol）を使い、HTML ではなく構造化データを通じてサービスにアクセスします。",
          },
        },
        {
          "name": "UADP（Universal Agentic Data Protocol）とは何ですか？",
          "acceptedAnswer": {
            "text": "UADP は、サービスが構造化データを HTML ではなく JSON として AI エージェントに記述・提供できるようにするプロトコル仕様で、/.well-known/uadp.json から見つけられます。エージェントに、型付きのウェブスクレイピング代替手段を提供します。",
          },
        },
        {
          "name": "Claude Code や Cursor などの MCP クライアントから Astral を使えますか？",
          "acceptedAnswer": {
            "text": "はい。macOS と Linux で動作を確認しています（Windows では実装済みですが、まだ検証していません）。Astral は MCP サーバーです。「設定 > Developer」のワンクリックセットアップで、Claude Code、Cursor、VS Code など任意の MCP クライアントを接続できます。エージェントは実際のタブを操作し、ステップごとのレポートとスクリーンショット（macOS では動画も）付きでテストを実行し、再現可能なテストをチケットに紐づけて .astral/tests に保存し、ネットワーク、コンソール、エラー、パフォーマンスを読み取れます。認証情報は OS のキーチェーンから取得され、エージェントには一切表示されません。",
          },
        },
        {
          "name": "Astral は無料で使えますか？",
          "acceptedAnswer": {
            "text": "はい。Astral は無料でダウンロードできます。Tauri を使い、Windows、macOS、Linux 上でローカルに動作します。認証情報は OS のキーチェーンに保存されます。送信したリクエストは、接続したサービスや AI プロバイダーによって処理されます。",
          },
        },
        {
          "name": "Astral は Perplexity Comet や Dia ブラウザとどう違いますか？",
          "acceptedAnswer": {
            "text": "Comet や Dia は、従来のブラウザに AI アシスタントを追加したものです。Astral はエージェントを中心に作られています。外部のコーディングエージェントが MCP で接続し、あなたが見ているのと同じタブで、権限、同意、監査ログのもとで作業します。UADP に対応したサービスは構造化データを返し、Astral はそれを HTML ではなく適応型の UI コンポーネントとして表示します。",
          },
        },
      ],
    },
    t: {
      "astralYourAiAgentIn": "Astral — AIエージェントが、あなたの実際のブラウザタブで動く",
      "astralIsTheAgenticBrowser": "Astral はエージェント型ブラウザです。AI エージェントとあなたが同じ実際のタブで作業します。Claude Code や Cursor など任意の MCP クライアントを接続できます。",
      "skipToContent": "本文へスキップ",
      "yourDevelopmentLoop": "あなたの開発ループ",
      "connectBuildVerifyRepeat": "つなぐ。作る。確かめる。繰り返す。",
      "startWithTheWorkflowYou": "必要なワークフローから始めましょう。詳細は、準備ができたら開いてください。",
      "connectYourCodingAgent": "コーディングエージェントを接続する",
      "realTabsSharedDevtoolsAnd": "実際のタブ、共有された DevTools、管理されたアクセス",
      "turnAWorkingFlowInto": "動いたフローを再利用できるテストにする",
      "stepReportsScreenshotsAndTests": "ステップレポート、スクリーンショット、そしてリポジトリに保存されるテスト",
      "takeTheSameTestsInto": "同じテストを CI へ",
      "exploreTheRunnerAndIts": "ランナーと現在の提供状況を見る",
      "beyondTheDevelopmentLoop": "開発ループのその先へ",
      "stillYourEverydayBrowser": "普段使いのブラウザとしても。",
      "chatWithPagesKeepYour": "ページとチャットし、ブックマークを手元に置き、ローカルアプリをワークスペースに取り込めます。",
      "browseChatAndInspect": "ブラウズ、チャット、インスペクト",
      "pageContextAndDevtoolsFor": "あなたとエージェントのための、ページのコンテキストと DevTools",
      "makeTheWorkspaceYours": "ワークスペースを自分好みに",
      "bookmarksAndLocalAppPlugins": "ブックマークとローカルアプリのプラグイン",
      "meetUadpAstralSStructured": "<strong>Astral の構造化データプロトコル、UADP をご紹介します。</strong><br />エージェントが接続済みのサービスとどのように連携するかをご覧ください。",
      "aFewMoreThings": "その他のご案内",
      "beforeYouGetStarted": "はじめる前に。",
      "exploreTheUadpPlayground": "UADP Playground を試す ↗",
    },
  },
  "agenticBrowser": {
    "faqItems": [
      {
        q: "エージェント型ブラウザとは？",
        a: "エージェント型ブラウザとは、AI エージェントが隠れたセッションではなく、あなたと同じ実際のタブで並んで作業するブラウザです。Astral はこのモデルを軸に作られています。コーディングエージェントは MCP で接続し、あなたはすべての操作を見られます。",
      },
      {
        q: "エージェント型ブラウザは、通常の AI チャットボットとどう違いますか？",
        a: "チャットボットは学習データをもとに答えます。エージェント型ブラウザは、エージェントに開いて読み取りクリックできるタブを与えるので、あなたが見ている前でフローを確認したり、実際のサイトで調べものをしたりできます。",
      },
      {
        q: "エージェント型ブラウザは安全ですか？",
        a: "Astral はローカルファーストです。ブックマークとパスワードはお使いのデバイスに残り、認証情報とご自身のモデルキーは OS のキーチェーンに保管されてエージェントには表示されません。エージェントが使えるタブとツールはあなたが選び、すべての呼び出しが記録されます。",
      },
      {
        q: "Astral は今使っているブラウザの代わりになりますか？",
        a: "いいえ。Astral は、コーディングエージェントと Web アプリを作ってテストするなど、AI エージェントと作業するための補完的なブラウザです。通常の Web ページも表示できるので日常のブラウジングにも使え、今お使いのブラウザと併用できます。",
      },
      {
        q: "UADP とは何ですか？ エージェント型ブラウザになぜ必要なのですか？",
        a: "UADP（Universal Agentic Data Protocol）は、サービスがエージェントにそのまま読める形式でデータを公開できるようにする、構造化 JSON プロトコルです。UADP のようなプロトコルがなければ、エージェントは HTML をスクレイピングするしかなく、壊れやすく、遅く、すぐに動かなくなります。UADP は、エージェントに信頼性が高く型安全なインターフェースを提供します。",
      },
      {
        q: "Astral はいつ使えるようになりますか？",
        a: "Astral は現在プレアルファ段階です。アーキテクチャとコアプロトコルの作業が進行中です。macOS、Windows、Linux 向けのデスクトップ版は、ダウンロードセクションから入手できます。",
      },
    ],
    t: {
      "whatIsAnAgenticBrowser": "エージェント型ブラウザとは？ — Astral",
      "anAgenticBrowserReplacesTabs": "エージェント型ブラウザとは、AI エージェントがあなたと同じ実際のタブで作業するブラウザです。Astral が MCP と UADP でそれをどう実現するかをご覧ください。",
      "pillarGuideAgenticBrowsing": "<span class=\"@c1\"></span> 基本ガイド &middot; エージェント型ブラウジング",
      "whatIsAn": "とは",
      "agenticBrowser": "エージェント型ブラウザ？",
      "aNewCategoryOfSoftware": "AI エージェントがあなたと同じ実際のタブで、あなたが設定した権限の範囲内で作業し、すべての操作があなたに見えるブラウザです。",
      "howAstralWorks": "Astral のしくみ",
      "astralSArchitectureHasFour": "Astral の仕組みは 3 つの要素で決まります。",
      "whyUadpMatters": "UADP が重要な理由",
      "uadpUniversalAgenticDataProtocol": "<a href=\"/uadp\" class=\"@c3\">UADP（Universal Agentic Data Protocol）</a>は、サービスが自分のデータをエージェントにどう記述するかを定めた仕様です。共通の取り決めがなければ、エージェントはサイトごとに独自のやり方を覚えなければなりません。",
      "uadpDefines52CanonicalSchema": "UADP は、10 のサービスカテゴリにわたる 52 の標準スキーマタイプを定義しています。ソーシャル投稿、金融取引、記事、カレンダーイベント、メッセージ、商品などです。サービスが UADP に対応していれば、エージェントは確実にクエリし、サービス間でデータを比較し、アクションを実行できます。HTML は 1 行も読む必要がありません。",
      "servicesThatDonTYet": "UADP は公開仕様として公開されています。<a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">GitHub で確認する</a>。",
      "agenticBrowserVsAiChatbot": "エージェント型ブラウザと AI チャットボット",
      "thisDistinctionMattersAnAi": "チャットボットはチャット画面の中で学習データをもとに答えます。エージェント型ブラウザは、エージェントが作業できる本物のブラウザを与えます。",
      "anAiFirstBrowserLike": "Astral では、エージェントはあなたが見ている実際のタブを、あなたが設定した権限の範囲内で読み取りクリックし、いつでも止められます。モデルは推論し、作業が行われる場所がブラウザです。",
      "frequentlyAskedQuestions": "よくある質問",
      "keepExploring": "さらに知る",
      "seeAgentDrivenBrowsingIn": "エージェント主導のブラウジングを実際に見る",
      "downloadAstralAndAskIts": "Astral をダウンロードし、コーディングエージェントを接続して、あなたのタブで作業する様子をご覧ください。",
      "downloadAstral": "Astral をダウンロード",
    },
    "data": {
      "list1": [
        {
          "title": "実際のタブ",
          "body": "Astral は Tauri と Solid.js で作られたデスクトップブラウザです。ページは実際のタブで読み込まれ、エージェントがそこで行うことはあなたにも見えます。",
        },
        {
          "title": "エージェントは MCP で接続",
          "body": "Claude Code、Cursor、VS Code など任意の MCP クライアントが、共有したタブをあなたが選んだ権限の範囲内で操作し、すべての呼び出しが監査ログに記録されます。",
        },
        {
          "title": "チャットの Browse モード",
          "body": "Browse をオンにすると、Astral のチャットはあなた自身のモデルキーでタブを開き、読み取り、クリックできます。送信、支払い、削除の前には必ず確認します。",
        },
      ],
      "list2": [
        {
          "label": "UADP とは？",
        },
        {
          "label": "Astral と Chrome",
        },
        {
          "label": "Astral と Arc",
        },
      ],
    },
  },
  "manifesto": {
    "theses": [
      {
        "title": "エージェントは、あなたに見える場所で働くべきだ。",
        "body": "隠れた自動化セッションは信頼しづらいものです。エージェントは実際のタブで、手順が見え、権限をあなたが決め、止めるボタンがすぐ手の届くところにある形で動くべきです。",
      },
      {
        "title": "クエリできるものを、エージェントにスクレイピングさせてはならない。",
        "body": "データを取り出すために HTML をスクレイピングするのは、ひとつの事実を知りたい人に新聞を丸ごと読み上げるようなものです。サービスが構造化データを公開できるなら、公開すべきです。UADP はその契約です。",
      },
      {
        "title": "秘密情報はモデルに渡さない。",
        "body": "認証情報は OS のキーチェーンに置くべきです。Astral は保存された認証情報を自分で入力し、あらゆる結果でマスクするので、エージェントは読み取ることなくログインを使えます。",
      },
      {
        "title": "エージェントに必要なのは、推測ではなくヒント。",
        "body": "ai_hints は UADP の第一級フィールドで、サービス開発者が、データを利用するエージェントのために書く、機械可読のガイダンスです。何が古くなっているか。どんなアクションがよく使われるか。エージェントは何を優先すべきか。これらは後付けではなく、プロトコルレベルの関心事です。",
      },
      {
        "title": "オープンなプロトコルは、閉じた庭園に勝る。",
        "body": "ウェブが成功したのは、HTTP と HTML がオープンだったからです。メールが広がったのは、SMTP がオープンだったからです。UADP もオープンです。どのサービスも実装でき、どのエージェントも利用でき、どの開発者も拡張できます。エージェントのデータアクセスのためにクローズドなプロトコルを作れば、プラットフォーム時代のあらゆる過ちを繰り返すことになります。",
      },
    ],
    "articleJsonLd": {
      "headline": "エージェント型ウェブ宣言",
      "description": "AI エージェントが Web とどう関わるべきかについての 5 つの主張：見えるタブで、構造化データを使い、秘密情報はモデルに渡さない。",
      "author": {
        "name": "PerseuSoft",
      },
      "publisher": {
        "name": "PerseuSoft",
      },
    },
    t: {
      "theAgenticWebManifestoAstral": "エージェント型ウェブ宣言 — Astral",
      "nineThesesOnWhyThe": "AI エージェントが Web とどう関わるべきかについての 5 つの主張：見えるタブで、構造化データを使い、秘密情報はモデルに渡さない。",
      "published20260417Perseusoft": "<span class=\"@c5\"></span> 2026-04-17 公開 &middot; PerseuSoft",
      "the": "&#8203;",
      "agenticWebManifesto": "<span class=\"@c6\"> エージェント型ウェブ </span> <br />宣言",
      "theWebWasDesignedFor": "ウェブは、HTML を読む人間のために設計されました。エージェントには、もっとふさわしいものがあります。",
      "theseArenTPredictionsThey": "これらは予測ではありません。私たちが今日 Astral を作るうえでの、設計上の制約です。エージェント型ウェブは、遠い未来のブラウザの一機能ではありません。異なる前提の上に築かれ、異なるプロトコルを土台とする、別種のソフトウェアなのです。",
      "ifYouThinkTheseConstraints": "これらの制約が正しいと思われるなら、<a href=\"/uadp\" class=\"@c4\">UADP プロトコル仕様</a>を読み、<a href=\"/#download\" class=\"@c7\">Astral をダウンロード</a>して、その上に構築してください。プロトコルはオープンです。",
      "perseusoftApril2026": "&mdash; PerseuSoft、2026 年 4 月",
      "readyToBrowseDifferently": "違うブラウジングを始めてみませんか？",
      "astralIsWhereTheManifesto": "Astral は、このマニフェストが形になり始める場所です。エージェントはあなたの実際のタブで働き、主導権はあなたにあります。",
      "downloadAstral": "Astral をダウンロード",
      "readTheUadpSpec": "UADP 仕様を読む",
    },
  },
  "uadp": {
    "faqItems": [
      {
        q: "UADP とは？",
        a: "UADP（Universal Agentic Data Protocol）は、サービスが HTML ではなく構造化 JSON としてデータを公開できるようにするオープンなプロトコルです。AI エージェントは UADP エンドポイントに直接問い合わせ、推論と実行に使える型付きオブジェクトを受け取ります。HTML の解析は不要です。",
      },
      {
        q: "UADP の自動検出はどのように動作しますか？",
        a: "サービスは、エンドポイント、対応するスキーマタイプ、認証要件を記述したマニフェストを /.well-known/uadp.json で公開します。Astral の UADP クライアントは、最初の接続時にこのマニフェストを取得してキャッシュします。これでエージェントは、そのサービスが提供できるデータを正確に把握できます。",
      },
      {
        q: "UADP の仕様は公開されていますか？",
        a: "はい。UADP の仕様は MIT ライセンスで GitHub に公開されており、どのサービスもライセンス料なしで実装できます。Astral 自体は無料でダウンロードできますが、ソースコードは公開されていません。",
      },
    ],
    "serviceCategories": [
      {
        "name": "ソーシャル",
      },
      {
        "name": "金融",
      },
      {
        "name": "コマース",
      },
      {
        "name": "カレンダー",
      },
      {
        "name": "メッセージング",
      },
      {
        "name": "コンテンツ",
      },
      {
        "name": "音楽",
      },
      {
        "name": "マップ",
      },
      {
        "name": "フード",
      },
      {
        "name": "メール",
      },
    ],
    t: {
      "uadpUniversalAgenticDataProtocol": "UADP — Universal Agentic Data Protocol",
      "uadpIsTheOpenProtocol": "UADP は、AI エージェントがサービスのデータを HTML ではなく構造化 JSON として読めるようにする公開プロトコルです。自動検出とスキーマレジストリ。",
      "openProtocolAgentReadableWeb": "<span class=\"@c8\"></span> オープンプロトコル &middot; エージェントが読めるウェブ",
      "uadp": "UADP",
      "universalAgenticDataProtocol": "Universal Agentic Data Protocol",
      "aProtocolThatGivesAi": "AI エージェントがサービスのデータに、直接かつ構造化された形でアクセスできるプロトコル。HTML のスクレイピングも、ブラウザの自動操作も、当て推量も不要です。エージェントが推論できる、型付き JSON だけがあります。",
      "viewOnGithub": "GitHub で見る",
      "whatIsAnAgenticBrowser": "エージェント型ブラウザとは？ &rarr;",
      "theProblemWithHtmlFor": "エージェントにとっての HTML の問題",
      "everyWebsiteOnTheInternet": "インターネット上のすべてのウェブサイトは、人の目のために作られています。残高、受信トレイ、注文状況といった本当に必要なデータは、HTML テンプレート、React コンポーネント、ブラウザのランタイムでしか動かない JavaScript の中に埋もれています。エージェントは、それらを効率よく扱えません。",
      "theCurrentStateOfThe": "現在の最先端はブラウザ自動化です。エージェントが Chromium のインスタンスを立ち上げ、URL に移動し、JavaScript のレンダリングを待ち、DOM を解析し、前回アダプターを更新したときからレイアウトが変わっていないことを祈ります。遅く、壊れやすく、しかも黙って失敗します。",
      "uadpSolvesThisAtThe": "UADP は、これをプロトコルのレベルで解決します。エージェントがページを読むのではなく、サービスがデータを公開する。スクレイピングではなく、エージェントがクエリする。レイアウトに依存した解析ではなく、エージェントは型付きのスキーマオブジェクトを受け取ります。",
      "uadpIn60Seconds": "60 秒でわかる UADP",
      "whatTheProtocolDefines": "プロトコルが定義するもの",
      "autodiscoveryWellKnownUadpJson": "自動検出 — <code class=\"@c9\">/.well-known/uadp.json</code>",
      "anyServiceThatSupportsUadp": "UADP に対応するサービスは、決まったパスにマニフェストを公開します。Astral は最初の接続時にそれを取得します。手動の設定は不要です。",
      "schemaRegistry10Categories52": "スキーマレジストリ — 10 カテゴリ、52 タイプ",
      "everyUadpObjectCarriesGuaranteed": "すべての UADP オブジェクトは、保証された基本フィールドを持ちます。<code class=\"@c10\">uadp_type</code>、<code class=\"@c10\">id</code>、<code class=\"@c10\">ts</code>、<code class=\"@c10\">label</code>、<code class=\"@c10\">ext</code>。サービス固有のフィールドは <code class=\"@c10\">ext.*</code> 名前空間に置かれます。",
      "aiHintsContextForAgents": "ai_hints — ユーザーではなくエージェントのためのコンテキスト",
      "uadpManifestsAndResponsesInclude": "UADP のマニフェストとレスポンスには <code class=\"@c10\">ai_hints</code> フィールドがあります。ユーザーには表示されない、エージェントのために書かれた自由形式のガイダンスです。ヒントには、ページネーションの方法、よく使われるアクション、古くなっているデータ、エージェントが優先すべきことが記されます。",
      "whyAgentsNeedAProtocol": "なぜエージェントにプロトコルが必要か",
      "theHistoryOfTheWeb": "ウェブの歴史は、プロトコルの歴史です。転送には HTTP、文書には HTML、スタイルには CSS。どのプロトコルも協調の問題を解決しました。発行者とブラウザが共通の契約を持つことで、どちらも独立して進化できるようにしたのです。",
      "theAgenticWebNeedsThe": "エージェント型ウェブにも同じものが必要です。UADP がなければ、AI エージェントのチームはサービスごとに独自のスクレイピング層を作ることになり、サービスがレイアウトを更新するたびにそれらは壊れます。UADP があれば、サービスは安定した API を公開し、エージェントは型付きスキーマを利用し、双方が独立して進化できます。",
      "thisIsTheSameBet": "これは、1994 年にウェブが賭けたものと同じです。プロトコルを標準化し、その上でエコシステムを育てる。UADP は、エージェントのためのその賭けです。仕様と実装は <a href=\"https://github.com/joseespana/uadp-protocol\" target=\"_blank\" rel=\"noopener\" class=\"@c4\">github.com/joseespana/uadp-protocol</a> でご覧いただけます。",
      "frequentlyAskedQuestions": "よくある質問",
      "relatedPages": "関連ページ",
      "talkToAnAgentThat": "仕様を読んで、Astral を試す",
      "astralSAgentWorksOn": "Astral には、サービスのマニフェストを検出してスキーマタイプを読み取る UADP クライアントが含まれています。仕様を読み、ブラウザをダウンロードしてください。",
      "downloadAstral": "Astral をダウンロード",
      "readTheSpec": "仕様を読む",
    },
    "data": {
      "list1": [
        {
          "title": "自動検出",
          "body": "サービスが /.well-known/uadp.json を公開します。Astral はそれを見つけてマニフェストを解析し、エージェントが何かを尋ねるより前に、利用可能なデータを把握します。",
        },
        {
          "title": "型付きスキーマ",
          "body": "10 カテゴリにわたる 52 の標準タイプ。すべての uadp:transaction は、同じ保証されたフィールドを持ちます。エージェントはサービスごとに適応するのではなく、スキーマを読みます。",
        },
      ],
      "list2": [
        {
          "label": "エージェント型ブラウザとは？",
        },
        {
          "label": "エージェント型ウェブ宣言",
        },
      ],
    },
  },
  "notFound": {
    t: {
      "pageNotFoundAstral": "ページが見つかりません | Astral",
      "thisPageDoesNotExist": "このページは存在しません。",
      "nothingHere": "ここには何もありません。",
      "thePageYouAskedFor": "お探しのページは存在しないか、移動しました。",
      "backToTheHomePage": "ホームページに戻る",
    },
  },
  "vsArc": {
    "faqJsonLd": {
      "mainEntity": [
        {
          "name": "Astral は Arc の代わりになりますか？",
          "acceptedAnswer": {
            "text": "直接の置き換えではありません。Arc は人のブラウジングを再設計し、Astral は AI エージェントとあなたが同じ実際のタブで作業できるように作られています。両方を並べて使えます。",
          },
        },
        {
          "name": "Astral を Arc と並行して使えますか？",
          "acceptedAnswer": {
            "text": "はい。Astral は Tauri 2 のネイティブデスクトップアプリで、Arc、Chrome などほかのブラウザと並行して動きます。Spaces やコマンドバーが欲しいときは Arc を、AI エージェントにタブで作業させたいときは Astral を使ってください。",
          },
        },
        {
          "name": "Astral には、Arc のようなビジュアルなブラウジング画面がありますか？",
          "acceptedAnswer": {
            "text": "はい。Astral には実際のタブがあり、通常の Web ページを表示でき、チャットパネル、ブックマーク、DevTools ドロワーもあります。Arc の Spaces や Easels はありません。",
          },
        },
      ],
    },
    t: {
      "astralVsArcTheAgentic": "Astral と Arc：Arc ブラウザに代わるエージェント型の選択肢",
      "arcReimaginedBrowsingForHumans": "Arc は人のためにブラウジングを再発明しました。Astral は AI エージェントがあなたと同じタブで働くブラウザです。両者を比較します。",
      "breadcrumb": "パンくずリスト",
      "astral": "Astral",
      "vsArc": "対 Arc",
      "comparisonAgenticBrowserVsArc": "<span class=\"@c8\"></span> 比較 &middot; エージェント型ブラウザと Arc",
      "astralVsArcTheAgentic2": "Astral と Arc：<br /> <span class=\"@c6\"> Arc ブラウザに代わるエージェント型の選択肢 </span>",
      "arcIsGenuinelyBeautifulThe": "Arc は、本当に美しいブラウザです。The Browser Company は、ブラウザの見た目と使い心地の新しい基準を打ち立てました。Spaces、Easels、Little Arc、コマンドバー。ここ数年でもっとも思慮深いブラウザの UX であり、これは心からの言葉です。",
      "astralIsTheNextStep": "Astral は別の問いを立てます。AI エージェントがあなたと同じ実際のタブで働いたらどうなるか。コーディングエージェントは MCP で接続し、あなたはすべての操作を見られます。サービスは公開された <a href=\"/uadp\" class=\"@c3\">UADP プロトコル</a>でエージェントに自分のデータを記述できます。<a href=\"/agentic-browser\" class=\"@c3\">エージェント型ブラウザ</a>とは何かをご覧ください。",
      "sideBySideAgenticAlternative": "並べて比較：エージェント型の選択肢と Arc ブラウザ",
      "dimension": "観点",
      "agentic": "（エージェント型）",
      "arc": "Arc",
      "ifYouLovedArcYou": "Arc が好きなら、Astral も好きになるはず",
      "arcUsersTendToShare": "Arc のユーザーには、ある共通した気質があります。コンピューターには、ただページをレンダリングするだけでなく、賢く動いてほしいと考えるのです。Astral は、その直感を論理的な結論まで押し進めます。",
      "frequentlyAskedQuestions": "よくある質問",
      "whatIsAnAgenticBrowser": "エージェント型ブラウザとは？",
      "aboutUadp": "UADP について",
      "astralVsChrome": "Astral と Chrome",
      "astralVsDia": "Astral と Dia",
      "takeTheNextStepBeyond": "Arc のさらに先の一歩へ",
      "downloadAstralAndSeeWhat": "Astral をダウンロードして、AI エージェントとタブを共有する感覚を体験してください。",
      "downloadAstral": "Astral をダウンロード",
    },
    "data": {
      "list1": [
        {
          "feature": "哲学",
          "astral": "AI エージェントと共有するブラウザ：実際のタブで、エージェントが隣で作業する",
          "arc": "美しいブラウジング。タブ、スペース、コマンドバーを再発明",
        },
        {
          "feature": "タブ",
          "astral": "実際のタブ。エージェントは共有したタブの中で作業する",
          "arc": "スペース、ピン留めタブ、自動アーカイブ",
        },
        {
          "feature": "AI 連携",
          "astral": "エージェントは MCP で接続して実際のタブで作業し、チャットの Browse モードはご自身のモデルキーで動く",
          "arc": "Arc Max の AI 機能（要約、質問応答）をアドオンとして提供",
        },
        {
          "feature": "プライバシー",
          "astral": "ローカルファースト：ブックマークとパスワードはデバイス上、秘密情報は OS のキーチェーンに",
          "arc": "The Browser Company のサーバー経由でクラウド同期",
        },
        {
          "feature": "オープンなプロトコル",
          "astral": "はい。UADP は誰でも実装できるオープンな仕様",
          "arc": "オープンなプロトコルはなく、独自の同期と AI 層",
        },
      ],
      "list2": [
        {
          "title": "AI にもっと任せたい",
          "body": "Arc Max はブラウザに AI 機能を加えます。Astral では、あなた自身のコーディングエージェントがブラウザに接続し、あなたが見ているのと同じタブで作業します。",
        },
        {
          "title": "プライバシーを大切にしている",
          "body": "Arc のクラウド同期が妥協のように感じられたなら、Astral はブックマークとパスワードをデバイス上に、秘密情報を OS のキーチェーンに保管します。",
        },
      ],
      "list3": [
        {
          q: "Astral は Arc の代わりになりますか？",
          a: "直接の置き換えではありません。Arc は人のブラウジングを再設計し、Astral は AI エージェントとあなたが同じ実際のタブで作業できるように作られています。両方を並べて使えます。",
        },
        {
          q: "Astral を Arc と並行して使えますか？",
          a: "はい。Astral は Tauri 2 のネイティブデスクトップアプリで、Arc、Chrome などほかのブラウザと並行して動きます。Spaces やコマンドバーが欲しいときは Arc を、AI エージェントにタブで作業させたいときは Astral を使ってください。",
        },
        {
          q: "Astral には、Arc のようなビジュアルなブラウジング画面がありますか？",
          a: "はい。Astral には実際のタブがあり、通常の Web ページを表示でき、チャットパネル、ブックマーク、DevTools ドロワーもあります。Arc の Spaces や Easels はありません。",
        },
      ],
    },
  },
  "vsChrome": {
    "faqJsonLd": {
      "mainEntity": [
        {
          "name": "Astral は Chrome の代わりになりますか？",
          "acceptedAnswer": {
            "text": "完全にではありません。少なくとも今はまだ。Chrome は豊富な拡張機能のエコシステムを持ち、ほとんどのサイトがテスト対象とするブラウザです。Astral は AI エージェントと作業するための補完的なブラウザで、コーディングエージェントと Web アプリを作ってテストしたり、開いているページとチャットしたりできます。",
          },
        },
        {
          "name": "Astral と Chrome を同時に使えますか？",
          "acceptedAnswer": {
            "text": "もちろんです。Astral はネイティブのデスクトップアプリ（Tauri 2）として、すでにお使いのどのブラウザとも並行して動きます。拡張機能や普段のアカウントには Chrome を、コーディングエージェントにあなたが見ているタブでアプリを操作・テストさせたいときは Astral を使ってください。",
          },
        },
        {
          "name": "Astral は Chrome 拡張機能に対応していますか？",
          "acceptedAnswer": {
            "text": "いいえ。Astral は Chrome 拡張機能を実行しません。機能の追加はローカルアプリのプラグインで行います。特定の拡張機能に頼っているなら、その用途には引き続き Chrome を使ってください。",
          },
        },
        {
          "name": "Astral は Windows、Mac、Linux で使えますか？",
          "acceptedAnswer": {
            "text": "はい。Astral は Tauri 2 で作られ、単一のコードベースから macOS、Windows、Linux を対象にしています。デスクトップ版インストーラーは pre-alpha で、Windows はまだ実機で検証されていません。",
          },
        },
      ],
    },
    t: {
      "astralVsChromeWhyAn": "Astral と Chrome：エージェント型ブラウザが従来型を上回る理由",
      "chromeRendersPagesForHumans": "Chrome は人のためにページを表示します。Astral は AI エージェントがあなたと同じ実際のタブで働けるようにします。両者を比べ、それぞれが優れる場面を確認してください。",
      "breadcrumb": "パンくずリスト",
      "astral": "Astral",
      "vsChrome": "対 Chrome",
      "comparisonAgenticBrowserVsChrome": "<span class=\"@c1\"></span> 比較 &middot; エージェント型ブラウザと Chrome",
      "astralVsChromeWhyAn2": "Astral と Chrome：<br /> <span class=\"@c6\"> エージェント型ブラウザが従来型を上回る理由 </span>",
      "chromeIsAMasterpieceOf": "Chrome はレンダリングエンジン工学の傑作で、生の HTML を人の目に見えるピクセルに変えます。Astral は別種のブラウザで、あなたと AI エージェントが共有する実際のタブです。コーディングエージェントは MCP で接続してあなたが見ているタブで作業し、サービスは公開された <a href=\"/uadp\" class=\"@c3\">UADP プロトコル</a>でエージェントに自分のデータを記述できます。",
      "theAgenticBrowserVsChrome": "エージェント型ブラウザと Chrome の議論は、どちらがページを速く描画するかではありません。エージェントが隠れた自動化セッションで動くのか、あなたが見ているのと同じタブで動くのか、という違いです。",
      "sideBySideAgenticBrowser": "並べて比較：エージェント型ブラウザと Chrome",
      "feature": "機能",
      "agenticBrowser": "（エージェント型ブラウザ）",
      "chrome": "Chrome",
      "whenChromeStillWins": "Chrome がまだ優れている場面",
      "astralIsComplementaryToChrome": "Astral は Chrome を補完するもので、そのまま置き換えられるものではありません。限界については正直にお伝えします。",
      "whenAstralWins": "Astral が優れている場面",
      "agenticWorkflowsWhereYouWant": "コーディングエージェントと一緒に Web アプリを作り、確認する。",
      "frequentlyAskedQuestions": "よくある質問",
      "whatIsAnAgenticBrowser": "エージェント型ブラウザとは？",
      "aboutUadp": "UADP について",
      "astralVsArc": "Astral と Arc",
      "astralVsDia": "Astral と Dia",
      "readyToBrowseWithAn": "エージェントと一緒にブラウズする準備はできましたか？",
      "downloadAstralTalkToAn": "Astral をダウンロードし、コーディングエージェントを接続して、違いを実際に確かめてください。",
      "downloadAstral": "Astral をダウンロード",
    },
    "data": {
      "list1": [
        {
          "feature": "主なインターフェース",
          "astral": "実際のタブに加え、代わりにブラウズできるチャットと、コーディングエージェント用の MCP サーバー",
          "chrome": "ビジュアル型。ウェブページ上でクリック、スクロール、入力する",
        },
        {
          "feature": "データアクセス",
          "astral": "通常の Web ページを表示し、UADP を公開するサービスは構造化 JSON も返せる",
          "chrome": "HTML をレンダリング。構造化データ層はなし",
        },
        {
          "feature": "プライバシーモデル",
          "astral": "ローカルファースト：ブックマークとパスワードはデバイス上、秘密情報は OS のキーチェーンに",
          "chrome": "クラウド同期のプロファイル、Cookie、サードパーティによる追跡",
        },
        {
          "feature": "拡張機能",
          "astral": "ローカルアプリのプラグイン。Chrome 拡張機能には非対応",
          "chrome": "豊富な拡張機能のエコシステム（Manifest V3）",
        },
        {
          "feature": "AI 連携",
          "astral": "エージェント対応：MCP サーバーとチャットの Browse モード",
          "chrome": "後付けの AI（Gemini Nano、オプション）",
        },
        {
          "feature": "エージェントとの連携",
          "astral": "はい。エージェント主導のワークフローをエンドツーエンドで想定して構築",
          "chrome": "一部のみ。エージェントは CDP 経由で操作できるが、ネイティブではない",
        },
      ],
      "list2": [
        {
          "title": "Chrome 拡張機能",
          "body": "Astral は Chrome 拡張機能を実行しません。特定の拡張機能に頼っているなら、その用途には引き続き Chrome を使ってください。",
        },
        {
          "title": "DRM ストリーミング",
          "body": "Widevine DRM を必要とするサービスは Astral 内では再生できません。それらには Chrome を使ってください。",
        },
        {
          "title": "DevTools とウェブ開発",
          "body": "Chrome DevTools は、フロントエンドのデバッグにおいて今もゴールドスタンダードです。ウェブページを構築したり調べたりするなら、Chrome が適切なツールです。",
        },
      ],
      "list3": [
        {
          "title": "コーディングエージェントと作る",
          "body": "MCP で Claude Code、Cursor、VS Code を接続します。エージェントは目の前のタブを操作し、あなたはそれを見守れます。",
        },
        {
          "title": "テストを残す",
          "body": "うまく動いたフローを、ステップレポートとスクリーンショット付きの保存済みテストにし、astral-test で CI 上でも再生できます。",
        },
        {
          "title": "一緒にデバッグ",
          "body": "ネットワーク、コンソール、Error Inbox、ページパフォーマンスをエージェントと共有します。",
        },
      ],
      "list4": [
        {
          q: "Astral は Chrome の代わりになりますか？",
          a: "完全にではありません。少なくとも今はまだ。Chrome は豊富な拡張機能のエコシステムを持ち、ほとんどのサイトがテスト対象とするブラウザです。Astral は AI エージェントと作業するための補完的なブラウザで、コーディングエージェントと Web アプリを作ってテストしたり、開いているページとチャットしたりできます。",
        },
        {
          q: "Astral と Chrome を同時に使えますか？",
          a: "もちろんです。Astral はネイティブのデスクトップアプリ（Tauri 2）として、すでにお使いのどのブラウザとも並行して動きます。拡張機能や普段のアカウントには Chrome を、コーディングエージェントにあなたが見ているタブでアプリを操作・テストさせたいときは Astral を使ってください。",
        },
        {
          q: "Astral は Chrome 拡張機能に対応していますか？",
          a: "いいえ。Astral は Chrome 拡張機能を実行しません。機能の追加はローカルアプリのプラグインで行います。特定の拡張機能に頼っているなら、その用途には引き続き Chrome を使ってください。",
        },
        {
          q: "Astral は Windows、Mac、Linux で使えますか？",
          a: "はい。Astral は Tauri 2 で作られ、単一のコードベースから macOS、Windows、Linux を対象にしています。デスクトップ版インストーラーは pre-alpha で、Windows はまだ実機で検証されていません。",
        },
      ],
    },
  },
  "vsDia": {
    "faqJsonLd": {
      "mainEntity": [
        {
          "name": "Astral は Dia とどう違いますか？",
          "acceptedAnswer": {
            "text": "どちらも AI をブラウザ体験の中心に置いています。Astral は Claude Code などの外部エージェントが MCP で接続し、あなたが見ているのと同じタブで作業できるようにし、構造化データのオープンなプロトコル UADP に沿っています。認証情報は OS のキーチェーンに残ります。Dia は従来型のブラウザに独自方式の AI レイヤーをかぶせたものです。",
          },
        },
        {
          "name": "Astral はオープンソースですか？",
          "acceptedAnswer": {
            "text": "いいえ。Astral は無料でダウンロードできますが、ソースコードは公開されていません。オープンなのはプロトコルです。UADP の仕様は MIT ライセンスで GitHub に公開されており、どのサービスも実装でき、どのエージェントも利用できます。私たちは、エージェント型ウェブにはオープンなプロトコルが不可欠だと考えています。",
          },
        },
        {
          "name": "Astral にとって「ローカルファースト」とはどういう意味ですか？",
          "acceptedAnswer": {
            "text": "ローカルファーストとは、ブックマーク、パスワード、保存済みテストがお使いのデバイスにあり、認証情報やご自身のモデルキーなどの秘密情報は OS のキーチェーンに残ることを指します。Astral はまだデバイス間で同期しません。",
          },
        },
        {
          "name": "Astral は UADP に対応していないサービスにもアクセスできますか？",
          "acceptedAnswer": {
            "text": "はい。Astral は通常の Web ページを実際のタブに表示するので、どのサイトにも行けます。UADP に対応したサービスは、さらにエージェントが直接読める構造化データも返します。",
          },
        },
      ],
    },
    t: {
      "astralVsDiaAnOpen": "Astral と Dia：オープンプロトコルのエージェント型ブラウザという選択肢",
      "diaIsTheBrowserCompany": "Dia は The Browser Company の AI ブラウザです。Astral は AI エージェントが実際のタブで働くローカルファーストのエージェント型ブラウザです。方針を比較します。",
      "breadcrumb": "パンくずリスト",
      "astral": "Astral",
      "vsDia": "対 Dia",
      "comparisonAstralVsDiaBrowser": "<span class=\"@c1\"></span> 比較 &middot; Astral と Dia ブラウザ",
      "astralVsDiaAnOpen2": "Astral と Dia：<br /> <span class=\"@c6\"> オープンプロトコルのエージェント型ブラウザという選択肢 </span>",
      "diaIsTheBrowserCompany2": "Dia は、AI ブラウザの時代に対する The Browser Company の答えであり、興味深いものです。Arc の系譜を受け継ぎ、ブラウザエンジンの上に AI ネイティブな体験を重ねるのは、理にかなったアプローチです。その野心には敬意を払います。",
      "astralStartsFromADifferent": "Astral は別の前提から出発します。AI エージェントは、あなたが見ている前で、あなたと同じ実際のタブで働くべきだ、というものです。コーディングエージェントは MCP で接続し、サービスは <a href=\"/uadp\" class=\"@c3\">UADP</a> というオープンなプロトコルでエージェントに自分のデータを記述できます。ローカルファーストで、<a href=\"/agentic-browser\" class=\"@c3\">エージェント型ウェブ</a>のために作られています。",
      "astralVsDiaOpenProtocol": "Astral と Dia：オープンプロトコルと AI ブラウザの出会い",
      "dimension": "観点",
      "openProtocolLocalFirst": "（オープンプロトコル、ローカルファースト）",
      "dia": "Dia",
      "whatMakesAstralDifferent": "Astral の違いはどこにあるか",
      "threeArchitecturalDecisionsSetAstral": "3 つのアーキテクチャ上の決断が、Astral をあらゆる AI ブラウザのアプローチから際立たせています。",
      "frequentlyAskedQuestions": "よくある質問",
      "whatIsAnAgenticBrowser": "エージェント型ブラウザとは？",
      "aboutUadp": "UADP について",
      "astralVsChrome": "Astral と Chrome",
      "astralVsArc": "Astral と Arc",
      "tryTheOpenProtocolAgentic": "オープンプロトコルのエージェント型ブラウザを試す",
      "experienceWhatLocalFirstOpen": "AI エージェントがあなたと同じタブで働く、ローカルファーストなブラウジングをお試しください。無料ダウンロード、アカウント不要。",
      "downloadAstral": "Astral をダウンロード",
    },
    "data": {
      "list1": [
        {
          "feature": "モデル",
          "astral": "MCP で AI エージェントと共有する実際のブラウザタブ",
          "dia": "AI を拡張したブラウザ。ブラウザエンジンの上に AI 層を重ねたもの",
        },
        {
          "feature": "プロトコル",
          "astral": "オープンな UADP。構造化 JSON、/.well-known/uadp.json による自動検出",
          "dia": "標準の HTTP / HTML の上に載せた、独自の AI 層",
        },
        {
          "feature": "プライバシー / ローカルファースト",
          "astral": "ローカルファースト：ブックマークとパスワードはローカルデータベースに、秘密情報は OS のキーチェーンに",
          "dia": "クラウドを使った AI 機能。データはサーバー側で処理",
        },
        {
          "feature": "エージェントの接続",
          "astral": "MCP サーバー：Claude Code、Cursor、VS Code など任意の MCP クライアントがタブを操作しテストを実行できる",
          "dia": "ブラウザ内の AI サイドバー",
        },
        {
          "feature": "オープンなプロトコル",
          "astral": "UADP 仕様は GitHub で公開（MIT）。Astral アプリは無料でダウンロード可能",
          "dia": "独自の製品。プロトコル仕様は非公開",
        },
      ],
      "list2": [
        {
          "title": "オープンな UADP プロトコル",
          "body": "UADP は製品ではなく、仕様です。サービスが /.well-known/uadp.json のマニフェストを公開し、エージェントがそれを自動的に検出し、データは構造化 JSON のスキーマタイプとして返ります。HTML の解析も、壊れやすいスクレイピングもありません。どの開発者も UADP を実装できます。",
          "link": {
            "label": "仕様を読む",
          },
        },
        {
          "title": "実際のタブで働くエージェント",
          "body": "Claude Code、Cursor、VS Code など任意の MCP クライアントを接続します。エージェントはあなたが見ているタブを、あなたが設定した権限の範囲内で操作し、すべての呼び出しが記録されます。",
        },
        {
          "title": "秘密情報はローカルに",
          "body": "認証情報とご自身のモデルキーは OS のキーチェーンに保管されます。テストは認証情報の名前だけを指定し、入力は Astral が行うので、エージェントがそれを目にすることはありません。",
        },
      ],
      "list3": [
        {
          q: "Astral は Dia とどう違いますか？",
          a: "どちらも AI をブラウザ体験の中心に置いています。Astral は Claude Code などの外部エージェントが MCP で接続し、あなたが見ているのと同じタブで作業できるようにし、構造化データのオープンなプロトコル UADP に沿っています。認証情報は OS のキーチェーンに残ります。Dia は従来型のブラウザに独自方式の AI レイヤーをかぶせたものです。",
        },
        {
          q: "Astral はオープンソースですか？",
          a: "いいえ。Astral は無料でダウンロードできますが、ソースコードは公開されていません。オープンなのはプロトコルです。UADP の仕様は MIT ライセンスで GitHub に公開されており、どのサービスも実装でき、どのエージェントも利用できます。私たちは、エージェント型ウェブにはオープンなプロトコルが不可欠だと考えています。",
        },
        {
          q: "Astral にとって「ローカルファースト」とはどういう意味ですか？",
          a: "ローカルファーストとは、ブックマーク、パスワード、保存済みテストがお使いのデバイスにあり、認証情報やご自身のモデルキーなどの秘密情報は OS のキーチェーンに残ることを指します。Astral はまだデバイス間で同期しません。",
        },
        {
          q: "Astral は UADP に対応していないサービスにもアクセスできますか？",
          a: "はい。Astral は通常の Web ページを実際のタブに表示するので、どのサイトにも行けます。UADP に対応したサービスは、さらにエージェントが直接読める構造化データも返します。",
        },
      ],
    },
  },
  "agenticDev": {
    "items": [
      {
        "title": "あなたのエージェント、あなたのタブ",
        "body": "Claude Code、Cursor、VS Code、または任意の MCP クライアントをワンクリックで接続できます。エージェントはコンパクトなページのスナップショットを読み、あなたが見ている実際のタブで、信頼されたネイティブ入力としてクリック、入力、移動を行います。",
      },
      {
        "title": "エビデンス付きのテスト実行",
        "body": "astral.test、step、expect が、ステップごとのレポートを生成します。クリックが描き込まれたスクリーンショット、ネットワークとコンソールの証跡、ページのパフォーマンス、そしてオプションの実行動画です。",
      },
      {
        "title": "保存できる、再現可能なテスト",
        "body": "テストはリポジトリの .astral/tests にあり、検証対象のチケットに紐づいています。エージェントが Astral でテストを開き、あなたが ▶ 再生 を押すと、スローモーションで見たり、一時停止したり、ステップごとに進めたりできます。",
      },
      {
        "title": "認証情報はキーチェーンに",
        "body": "スクリプトは認証情報を名前で参照します。シークレットは Astral 自身が、プロジェクトのオリジンにのみ入力し、すべての結果、レポート、ログでマスクします。エージェントがそれを目にすることはありません。",
      },
      {
        "title": "エージェントと共有する DevTools",
        "body": "ネットワーク、コンソール、失敗をグループ化して原因となったクリックに結びつける Error Inbox、そして Web Vitals つきのページパフォーマンス。再読み込みしても保持され、エージェントも同じデータを読みます。",
      },
      {
        "title": "主導権はあなたに",
        "body": "エージェントに見せるパネルを選び、ツールグループのオン／オフを切り替え、ライブのアクティビティフィードと監査ログですべての呼び出しを追えます。",
      },
    ],
    t: {
      "mcpServerMacosAndLinux": "MCP サーバー · macOS と Linux",
      "builtForAgenticDevelopment": "エージェント開発のために",
      "astralIsAnMcpServer": "Astral は、作成中のページをテストするための MCP サーバーです。コーディングエージェントが目の前のタブを操作し、何をしているかをそのまま見られます。",
      "connectInOneLine": "1 行で接続",
      "turnOnDeveloperModeThen": "開発者モードをオンにして、「設定 &rarr; Developer」のワンクリックセットアップを使うか、表示されるコマンドをターミナルに貼り付けます。",
      "terminal": "ターミナル",
      "commandThatAddsAstralAs": "macOS 上で Astral を MCP サーバーとして Claude Code に追加するコマンド",
      "thePathIsWhereMacos": "このパスは macOS が Astral をインストールする場所です。設定には、お使いのインストールに合った正確なコマンドが表示されます。開発者モードは macOS と Linux で検証済みで、Windows では実装済みですが、まだ検証していません。Cursor、VS Code、Claude Desktop、Windsurf でも同じワンクリックセットアップが使えます。",
      "aTestYourAgentCan": "エージェントが書けて、あなたが再生できるテスト",
      "checkoutAstralJs": "checkout.astral.js",
      "credentialShopDemoIsA": "<code class=\"@c11\">credential: 'shop.demo'</code> は <code class=\"@c11\">.astral/config.json</code> に定義された名前です。パスワード自体は OS のキーチェーンから取得され、••••••と表示されます。",
    },
  },
  "bookmarks": {
    "points": [
      "アドレスバーの ☆、または ⌘D / Ctrl+D でページを保存できます。★ から、名前の変更やフォルダーへの移動ができます。",
      "ワークスペースのサイドバーにある「ブックマーク」セクションには、フォルダーと、大文字小文字やアクセントを区別しない検索があります。",
      "インポートではフォルダー構造が保たれ、すでにあるものはスキップされ、他のブラウザのファイルに書き込むことは一切ありません。",
      "いつでも、すべてを標準的なブックマーク HTML ファイルとしてエクスポートできます。",
    ],
    t: {
      "localNoAccount": "ローカル · アカウント不要",
      "bookmarksThatStayOnYour": "デバイスの外に出ないブックマーク",
      "bringYourBookmarksWithYou": "ワンクリックでブックマークを持ち込めます。ブックマークはお使いのマシンのローカルデータベースに保存されます。アカウントもサーバーも不要で、デバイスの外には何も出ません。",
      "importFrom": "インポート元",
      "completeOnMacosWhereSome": "macOS では完全にインポートできます（一部のブラウザのデータには「フルディスクアクセス」または HTML エクスポートが必要です）。Windows と Linux ではベストエフォートです。",
      "htmlFile": "HTML ファイル",
    },
  },
  "chatBrowse": {
    "points": [
      "チャット入力欄で「ブラウズ」をオンにすると、チャットがタブを開き、読み取り、クリックして操作できます。",
      "すべてのステップが会話の中でライブ表示され、「停止」はいつでもワンクリックで押せます。",
      "送信、支払い、削除を行う前には必ず確認します。保存されたパスワードがモデルに渡ることはありません。",
      "ご自身のモデルキーで動作します。ページの内容は、あなたが選んだプロバイダーにだけ送られます。",
    ],
    t: {
      "previewBringYourOwnKey": "プレビュー · 自分のキーを持ち込む",
      "aChatThatCanUse": "ブラウザを使えるチャット",
      "noCodingAgentNeededAsk": "コーディングエージェントは不要です。Astral のチャットに調べものやサイトでのフローの確認を頼むと、実際のタブであなたが見ている前で作業します。",
    },
  },
  "devToolsPerf": {
    "vitals": [
      {
        "name": "TTFB",
      },
      {
        "name": "FCP",
      },
      {
        "name": "LCP",
      },
      {
        "name": "INP",
      },
      {
        "name": "CLS",
      },
    ],
    "points": [
      {
        "title": "ページが触れられない場所で計測",
        "body": "コレクターは隔離された環境で動作するため、ページはそれを見ることも偽装することもできません。タブが表示するすべてのドキュメントについて、読み込みフェーズ、FCP、LCP とその要素、INP、タイプとサイズ別のリソースを計測します。",
      },
      {
        "title": "正直な空白",
        "body": "エンジンが計測できないものは「利用不可」、まだ起きていないものは「待機中」と表示します。0 と表示することは決してありません。",
      },
      {
        "title": "遅くなった？",
        "body": "Astral を開いているあいだ、各ページの直近の読み込みが保持され、すべての指標が中央値と比較されます。良くなった、変わらない、悪くなった、のいずれかです。",
      },
      {
        "title": "エージェントとレポートで同じ数値",
        "body": "エージェントは page_performance を呼び出します。テストレポートには、実行中のすべてのナビゲーションのパフォーマンス表が含まれます。",
      },
      {
        "title": "エージェントが見せてくれる",
        "body": "devtools_show で、エージェントは発見したことを説明しながら、DevTools ドロワーの「問題」「ネットワーク」「コンソール」「パフォーマンス」、あるいは 1 件のリクエストのタイミングを開きます。",
      },
    ],
    t: {
      "devtoolsPerformance": "DevTools · パフォーマンス",
      "webVitalsYouAndYour": "あなたもエージェントも読める Web Vitals",
      "thePerformanceTabOfThe": "DevTools ドロワーの「パフォーマンス」タブは、すべての読み込みを緑、黄、赤で評価し、遅い部分を 1 文で説明し、読み込みのタイムラインを描画します。",
      "ratingThresholdsForEachMetric": "各指標の評価しきい値",
      "metric": "指標",
      "good": "良好",
      "poor": "不良",
      "theWebVitalsThresholdsOn": "Web Vitals のしきい値です。macOS と Linux の WebKit エンジンは CLS、ロングタスク、JavaScript のメモリを報告しないため、これらは「利用不可」と表示されます。",
    },
  },
  "docsSection": {
    "topics": [
      {
        "title": "はじめに",
        "text": "Astral をインストールし、開発者モードをオンにして、エージェントから最初の呼び出しを行います。",
      },
      {
        "title": "エージェントを接続する",
        "text": "Claude Code、Codex、VS Code、Cursor、Windsurf などに対応するコマンド 1 つ、または手動の設定。",
      },
      {
        "title": "ツールリファレンス",
        "text": "すべての MCP ツールを、権限グループごとに、各パラメーターの型とともに掲載。サーバー自体から生成されます。",
      },
      {
        "title": "保存したテスト",
        "text": "テスト済みのフローを、環境と認証情報をシステムのキーチェーンに置いたまま、リポジトリに保管します。",
      },
      {
        "title": "CI で実行",
        "text": "astral-test で保存したテストを再生。終了コード、JUnit、NDJSON の出力に対応します。",
      },
    ],
    t: {
      "documentation": "ドキュメント",
      "docs": "ドキュメント",
      "fromTheFirstInstallTo": "最初のインストールから、CI で動くテストまで。エージェントの接続方法、呼び出せるもの、テストした内容を残す方法。",
      "readTheDocs": "ドキュメントを読む",
      "alsoIn": "こちらもあわせて",
    },
  },
  "downloadSection": {
    t: {
      "preAlphaV02": "<span class=\"@c12\"></span> プレアルファ · v0.2",
      "downloadAstral": "Astral をダウンロード",
      "nativeDesktopBuildsForMacos": "macOS、Windows、Linux 向けのネイティブなデスクトップ版。無料でダウンロードでき、ローカルで動作します。認証情報は OS のキーチェーンに保管されます。",
      "astralDesktop": "Astral デスクトップ版",
      "unsignedBuildInstallAtYour": "未署名のビルド · インストールはご自身の判断で",
      "astralIsInPreAlpha": "Astral はプレアルファ段階で、Apple や Microsoft の<strong class=\"@c13\">コード署名証明書なしで</strong>配布されています。インストーラーを開こうとすると、macOS の Gatekeeper と Windows の SmartScreen が<strong class=\"@c13\">警告を表示します</strong>。ダウンロードすることで、OS ベンダーによる公証を受けていないソフトウェアをインストールすることに同意したものとみなされます。プロジェクトがプレアルファを卒業した時点で署名を導入します。",
      "howToBypassTheOs": "OS の警告を回避する方法",
      "macos": "macOS",
      "macosAttachesAComApple": "macOS は、ブラウザがダウンロードしたすべてのファイルに <code class=\"@c14\">com.apple.quarantine</code> フラグを付けます。システム設定で「すべてのアプリケーションを許可」にしていても、このフラグが取り除かれるまで Gatekeeper はアプリをブロックします。",
      "ifYouAlreadyMovedAstral": "<strong class=\"@c13\">すでに Astral を「アプリケーション」に移動していて</strong>、開けない場合（「壊れている」「検証できません」と表示される場合）は、次を実行してください。",
      "thenDoubleClickAstralAlternative": "そのあと Astral をダブルクリックします。別の方法として、マウントする<em>前に</em> <code class=\"@c14\">.dmg</code> をクリーンアップします。",
      "windows": "Windows",
      "whenSmartscreenSaysWindowsProtected": "SmartScreen が<em>「Windows によって PC が保護されました」</em>と表示したら、<strong class=\"@c13\">詳細情報</strong> → <strong class=\"@c13\">実行</strong>をクリックします。",
      "linux": "Linux",
      "makeTheAppimageExecutableAnd": "AppImage に実行権限を付けて、実行します。",
      "orInstallTheDebOn": "または、Debian/Ubuntu では <code class=\"@c14\">.deb</code> をインストールします。",
      "developerToolsAvailability": "開発者ツールと提供状況",
      "developerTools": "開発者ツール",
      "theCiRunnerIsPublished": "CI ランナーは公開されています。MCP ブリッジには個別のダウンロードはなく、各デスクトップ版のインストーラーに同梱されています。エディター拡張機能と Claude Code プラグインはまだ公開されていません。今後の予定をお知らせするために掲載しており、以下にリンク切れはありません。",
      "onceItIsPublished": "公開後",
      "opensInANewTab": "（新しいタブで開きます）",
      "comingSoon": "近日公開",
    },
  },
  "editorIntegrations": {
    "setupFacts": [
      "既存のファイルにマージされ、ほかのサーバーやキーはすべてそのまま残ります",
      "変更前にファイルをバックアップします。2 回実行しても何も変わりません",
      "書き込むのはバイナリのパスだけです。トークンもシークレットも含まれません",
      "--dry-run で差分を表示し、--instructions で Astral のセクションを AGENTS.md に追加します",
    ],
    "extensionPoints": [
      "Test Explorer の保存済みテストとコレクションを、astral-test で実行",
      "失敗は、失敗したステップの行に表示され、期待値と実際の値が差分で示されます",
      "すべてのテストファイルの上に ▶ 実行 と ▶ Astral で開く",
      "readOnly ではないテストを、保護された環境に送ることは決してありません",
    ],
    t: {
      "mcpExtensionsPlugins": "MCP · 拡張機能 · プラグイン",
      "worksWithYourEditorAnd": "お使いのエディターとエージェントで動作",
      "oneCommandRegistersAstralS": "1 つのコマンドで、お使いのクライアントに Astral の MCP サーバーを登録し、エージェントにテスト方法の短いガイドを渡します。",
      "astralMcpSetupClientX": "astral-mcp setup --client &lt;x&gt;",
      "astralMcpSetupListShows": "<code class=\"@c11\">astral-mcp setup --list</code> は、すべてのクライアントとインストール済みかどうかを表示します。<code class=\"@c11\">--client all-detected</code> は、そのすべてをセットアップします。",
      "vsCodeExtension": "VS Code 拡張機能",
      "comingSoon": "近日公開",
      "visualStudioMarketplaceAndOpen": "Visual Studio Marketplace と Open VSX：Cursor、Windsurf、Antigravity、VSCodium",
      "inVsCode1101": "VS Code 1.101 以降では、Astral の MCP サーバーも自動で登録されます。",
      "claudeCodePlugin": "Claude Code プラグイン",
      "theAstralTestingSkill": "The astral-testing skill",
      "whenToReachForAstral": "Astral を使うべきとき、テストの保存、実行、読み取りの方法、そして認証情報のルール（シークレットを尋ねたり出力したりしないこと）。",
      "notPublishedYetOnceIt": "まだ公開されていません。公開後は、2 つのコマンドでインストールできます。",
      "thePluginBringsTheSkill": "プラグインがスキルを提供し、<code class=\"@c11\">astral-mcp setup --client claude-code</code> がサーバーを接続します。",
      "anyAgentThatReadsAgents": "AGENTS.md を読むあらゆるエージェント",
      "codexCursorAntigravityGeminiMd": "Codex、Cursor、Antigravity · Gemini CLI は GEMINI.md",
      "instructionsAddsTheSameGuide": "<code class=\"@c13\">--instructions</code> は、同じガイドをより短くして、<code class=\"@c13\">astral:begin</code> と <code class=\"@c13\">astral:end</code> のマーカーのあいだに追加します。再実行すると、重複せずにそのブロックが置き換えられます。",
      "jetbrainsPluginComing": "JetBrains <span class=\"@c15\">プラグインは近日公開</span>",
      "todayClientJetbrainsPrintGives": "現在は、<code class=\"@c11\">--client jetbrains --print</code> で、AI Assistant の MCP 設定に使う JSON を取得できます。",
    },
  },
  "footer": {
    t: {
      "astral": "Astral",
      "astral2": "ASTRAL",
      "theAgenticBrowserForThe": "エージェント時代のためのエージェント型ブラウザ。",
      "by": "提供：",
      "perseusoftPerseusoftTech": "PerseuSoft — perseusoft.tech",
      "visitPerseusoftTech": "perseusoft.tech にアクセス",
      "perseusoft": "PerseuSoft",
      "product": "製品",
      "forDevelopers": "開発者向け",
      "docs": "ドキュメント",
      "savedTests": "保存したテスト",
      "runInCi": "CI で実行",
      "editorsAndAgents": "エディターとエージェント",
      "plugins": "プラグイン",
      "features": "機能",
      "downloads": "ダウンロード",
      "whyAstral": "Astral が選ばれる理由",
      "protocol": "プロトコル",
      "uadp": "UADP",
      "githubRepo": "GitHub リポジトリ",
      "manifesto": "宣言",
      "compare": "比較",
      "vsChrome": "対 Chrome",
      "vsArc": "対 Arc",
      "vsDia": "対 Dia",
      "perseusoftAllRightsReserved": "PerseuSoft. 無断転載を禁じます。",
      "builtWithTauriSolidJs": "Tauri · Solid.js · UADP で構築",
    },
  },
  "hero": {
    t: {
      "astralTheAgenticBrowser": "ASTRAL / エージェント型ブラウザ",
      "yourAgentYourBrowserThe": "あなたのエージェント。<br />あなたのブラウザ。<br /><span>同じタブで。</span>",
      "buildDebugAndTestAlongside": "AI エージェントと一緒に、構築、デバッグ、テストを。コーディングツールを Astral に接続し、すべての操作を見守り、また実行する価値のあるテストを残しましょう。",
      "downloadAstral": "Astral をダウンロード <span aria-hidden=\"true\">↓</span>",
      "seeHowItWorks": "しくみを見る <span aria-hidden=\"true\">↗</span>",
      "freePreAlphaMacosWindows": "無料 · プレアルファ · macOS、Windows、Linux<br />開発者ツールは macOS と Linux で検証済みで、Windows はまだ検証していません。",
      "illustrativeWorkflowAnAgentChecks": "イメージ：エージェントがローカルのチェックアウトページを確認し、再利用できるテストを保存するワークフロー",
      "astral": "Astral",
      "sharedWorkspace": "共有ワークスペース",
      "localhost3000Checkout": "localhost:3000 / checkout <span aria-hidden=\"true\">↗</span>",
      "yourLocalApp": "あなたのローカルアプリ",
      "almostYours": "あと少しで完成。",
      a: "A",
      "studioEssentials": "Studio の必需品",
      "sampleCheckout": "サンプルのチェックアウト",
      "subtotal": "小計",
      "shipping": "送料",
      "free": "無料",
      "placeOrder": "注文を確定 <span aria-hidden=\"true\">↗</span>",
      "agentChecksThisStep": "↖ エージェントがこの手順を確認",
      "agentActivity": "エージェントの動作",
      "checkTheCheckoutFlowAnd": "「チェックアウトのフローを確認して、テストを保存して。」",
      "openYourLocalApp": "ローカルアプリを開く",
      "inspectTheCheckout": "チェックアウトを確認する",
      "verifyTheConfirmation": "確認画面を検証する",
      "reusableTest": "✓ 再利用できるテスト",
      "checkoutTestTs": "checkout.test.ts",
      "youSeeThePageYour": "<span class=\"@c16\" aria-hidden=\"true\"></span> あなたはページを見る。エージェントはコンテキストを見る。<span>イメージ</span>",
      "mcpClientCompatibility": "MCP クライアントの対応状況",
      "bringYourCodingAgent": "コーディングエージェントを接続",
      "claudeCode": "Claude Code",
      "cursor": "Cursor",
      "vsCode": "VS Code",
      "anyMcpClient": "あらゆる MCP クライアント",
      "connectionDetails": "接続の詳細 ↗",
    },
  },
  "howDifferent": {
    "others": [
      {
        "name": "Playwright MCP",
        "body": "エージェントに Playwright 経由で Chromium、Firefox、WebKit を操作させる、成熟した方法です。トレースや動画の保存、Playwright コードの生成ができ、大規模な並列テストスイートにも対応できます。",
      },
      {
        "name": "ブラウザ拡張機能",
        "body": "普段使っているブラウザの中にエージェントを置き、日常のプロファイルやログイン済みのサイトをそのまま使えます。拡張機能以外に新しくインストールするものはありません。",
      },
    ],
    "adds": [
      {
        "title": "エビデンスレポート",
        "body": "各実行のレポートには、ステップごとにクリック位置が示されたスクリーンショットと、そのステップのリクエスト、コンソールエラー、パフォーマンスが含まれます。",
      },
      {
        "title": "トークン不要の再生",
        "body": "保存したテストは、リポジトリのスクリプトから再生されます。アプリでは ▶ 再生、CI では astral-test を使います。実行のたびにモデルを呼び出すことはありません。",
      },
      {
        "title": "保護された環境",
        "body": "本番環境を保護対象にでき、その場合は readOnly として保存されたテストだけが実行できます。",
      },
      {
        "title": "同じ DevTools",
        "body": "アクセスを許可したタブについて、エージェントは DevTools ドロワーに表示されるのと同じネットワーク、コンソール、Error Inbox、パフォーマンスのデータを読みます。",
      },
      {
        "title": "キーチェーンの認証情報",
        "body": "テストは認証情報の名前を指定し、Astral がプロジェクトのオリジンに入力します。エージェントがシークレットを受け取ることはありません。",
      },
    ],
    t: {
      "howIsAstralDifferentFrom": "Astral は Playwright MCP やブラウザ拡張機能とどう違いますか？",
      "bothAreGoodToolsAnd": "どちらも優れたツールで、Astral と併用できます。それぞれが何を軸に作られているかを紹介します。",
      "whatAstralAdds": "Astral が加えるもの",
    },
  },
  "navigation": {
    t: {
      "mainNavigation": "メインナビゲーション",
      "astral": "ASTRAL",
      "developers": "開発者向け",
      "features": "機能",
      "whyAstral": "Astral が選ばれる理由",
      "uadp": "UADP",
      "docs": "ドキュメント",
      "downloads": "ダウンロード",
      "openMenu": "メニューを開く",
      "closeMenu": "メニューを閉じる",
      "language": "言語",
      "theme": "テーマ",
      "themeSystem": "システム",
      "themeLight": "ライト",
      "themeDark": "ダーク",
    },
  },
  "plugins": {
    "types": [
      {
        "name": "音楽",
      },
      {
        "name": "動画",
      },
      {
        "name": "タスク",
      },
      {
        "name": "ノート",
      },
      {
        "name": "メッセージング",
      },
      {
        "name": "汎用",
      },
    ],
    "facts": [
      {
        "title": "タイプを選べば、UI が手に入る",
        "body": "プラグインは自分が何であるかを宣言します。音楽プレーヤーには、再生中のピルと、キューとライブラリを備えたプレーヤーパネルが用意されます。ほかのタイプは、現時点では汎用のアクションパネルで使えます。",
      },
      {
        "title": "アプリを切り替えずに操作",
        "body": "アプリで音声を再生したまま、Astral から再生、一時停止、スキップ、キューからの選択ができます。各プラグインには、ペアリング時に承認したスコープだけが与えられます。",
      },
      {
        "title": "ペアリング済み、ローカル、スコープ付き",
        "body": "プラグインは 127.0.0.1 のみで Astral と通信します。各アプリは 6 桁のコードでペアリングし、そのトークンは OS のキーチェーンに保管され、すべてのアクションが監査ログに記録されます。",
      },
      {
        "title": "SDK のインストールは不要",
        "body": "契約は HTTP、JSON、サーバー送信イベントです。Plugin SDK ガイドで手順を説明しており、テスト用のモックプラグインと適合性テストのスイートも用意されています。",
      },
    ],
    t: {
      "yourLocalAppsInsideAstral": "ローカルアプリを、Astral の中に",
      "pluginsLetTheAppsAlready": "プラグインを使うと、音楽プレーヤー、タスクリスト、ノートなど、すでにパソコンで動いているアプリが、起動中のあいだ Astral に表示されます。",
      "pluginTypes": "プラグインのタイプ",
    },
  },
  "productOverview": {
    "benefits": [
      {
        "title": "エージェントが見ているものを見る。",
        "body": "実際のブラウザタブで作業します。エージェントが作業するあいだ、同じページ、リクエスト、コンソールエラーを確認できます。",
        "label": "開発者のワークフローを見る",
      },
      {
        "title": "チャットだけでなく、テストを残す。",
        "body": "再現可能なテストを、スクリーンショットやステップレポートとともにリポジトリに保存します。再生では、実行のたびにモデルを呼び出す必要はありません。",
        "label": "保存したテストを見る",
      },
      {
        "title": "認証情報はキーチェーンに。",
        "body": "テストは認証情報を名前で参照します。Astral はシークレットをエージェントに渡すことなく、プロジェクトのオリジンに入力します。",
        "label": "Astral の違いを知る",
      },
    ],
    t: {
      "lessHandoffMoreBuilding": "引き継ぎは少なく。構築は多く。",
      "fromItShouldWorkTo": "「動くはず」から<br />動くのを確かめるまで。",
      "aBrowserBuiltForThe": "あなた、あなたのアプリ、コーディングエージェントのあいだのループのために作られたブラウザ。",
    },
  },
  "provenTests": {
    "points": [
      {
        "title": "主張ではなく、レポート",
        "body": "実行のたびに report.html と report.json が書き出されます。クリックが描き込まれたステップごとのスクリーンショット、そのステップのネットワークリクエスト、コンソールエラー、Error Inbox のグループ、ナビゲーションごとのパフォーマンス、そしてオプションの動画です。",
      },
      {
        "title": "▶ 再生はトークンを使わずに再生",
        "body": "保存したテストは、.astral/tests にあるスクリプトで、リポジトリとともにバージョン管理され、チケットに紐づいています。▶ 再生、test_run、CI ランナーが実行するのはモデルではなくこのスクリプトなので、再生でトークンは消費されず、毎回同じステップが実行されます。",
      },
      {
        "title": "コレクションと環境",
        "body": "テストを順序つきのコレクションにまとめ、.astral/config.json の local、staging、prod に対して実行します。コレクションは、見えているひとつのタブで順番に実行され、各テストへのリンクを含むサマリーレポートが書き出されます。",
      },
      {
        "title": "本番環境は保護されたまま",
        "body": "環境を保護対象にすると、readOnly として保存されたテストだけが実行できます。エージェントには明確な拒否が返り、コレクションは理由とともに残りをスキップし、アプリは実行前に確認を求めます。",
      },
      {
        "title": "履歴をひと目で",
        "body": "再生のたびに、ローカルの実行履歴に追加されます。履歴はこのマシンに保存され、リポジトリには残りません。「テスト」パネルには、環境ごとの直近の実行が緑と赤のドットで表示され、エージェントは test_history で同じ履歴を読めます。",
      },
      {
        "title": "見守るか、エージェントに再生を任せるか",
        "body": "既定では、エージェントは一時停止状態でテストを開き、あなたが ▶ 再生 を押します。スローモーション、一時停止、ステップ実行が使えます。デモでは、エージェント自身が再生を開始し、見せたいビューで DevTools を開くこともできます。実行にはエージェントの名前が表示され、一時停止、ステップ、停止の操作はあなたが握ったままです。",
      },
    ],
    t: {
      "savedTestsMacosAndLinux": "保存したテスト · macOS と Linux",
      "testsYourAgentsCanProve": "エージェントが証明できるテスト",
      "whenAnAgentSaysA": "フローが動くとエージェントが言うとき、実行の記録が手渡されます。各ステップで何をしたか、ページがどう応答したか、そしてあなた自身が再生できるテストです。",
      "oneFileDescribesWhereTests": "テストを実行できる場所を、1 つのファイルで記述",
      "environmentsCollectionsAndCredentialsLive": "環境、コレクション、認証情報は <code class=\"@c14\">.astral/config.json</code> にあります。シークレットがそこに書かれることはありません。OS のキーチェーン、<code class=\"@c13\">ASTRAL_TEST_*</code> 変数、または git で無視されるローカルファイルへの参照であり、Astral は平文のパスワードを拒否します。",
      "astralConfigJson": ".astral/config.json",
      "exampleProjectConfigurationWithA": "保護された prod 環境と smoke コレクションを持つ、プロジェクト設定の例",
    },
  },
  "runInCi": {
    "stats": [
      {
        "label": "バイナリ 1 つ、ブラウザは同梱しない",
      },
      {
        "label": "エンジンの起動",
      },
      {
        "label": "テストあたり",
      },
      {
        "label": "ランナーのメモリ（ブラウザは別）",
      },
    ],
    "exitCodes": [
      {
        "text": "選択したすべてのテストが成功",
      },
      {
        "text": "テストが失敗：アプリがテストの期待どおりに動作しなかった",
      },
      {
        "text": "使い方または設定のエラー：不明なテスト、環境、認証情報",
      },
      {
        "text": "エンジン：ブラウザが見つからない、または起動しなかった",
      },
    ],
    t: {
      "astralTestHeadlessRunner": "astral-test · ヘッドレスランナー",
      "runThemInCi": "CI で実行",
      "astralTestRunsTheSame": "<code class=\"@c17\">astral-test</code> は、Astral を開かずに同じ保存済みテストを実行します。GitHub Actions でも、GitLab でも、エージェントのループの中でも使えます。同じコレクション、同じ保護された環境のルールです。",
      "measuredOnMacosWithChrome": "macOS 上で Chrome を使い、デモアプリに対して計測しました。ブラウザ自体のメモリは含まれません。",
      "dropItIntoAWorkflow": "ワークフローに組み込む",
      "githubWorkflowsE2eYml": ".github/workflows/e2e.yml",
      "junitForYourCiS": "CI のテストビュー向けの JUnit と、アーティファクトとしてテストごとの <code class=\"@c11\">report.html</code> が得られます。CI では、認証情報は <code class=\"@c11\">ASTRAL_TEST_*</code> のシークレットから取得されます。キーチェーンはアプリの中にとどまり、解決されたシークレットはすべて出力でマスクされます。",
      "outputAnAgentCanAct": "エージェントがそのまま動ける出力",
      "withReporterJsonOneJson": "<code class=\"@c17\">--reporter json</code> を指定すると、1 行に 1 つの JSON イベントが出力されます。どのステップが失敗したか、何が期待されていたか、ページに何が表示されたか、URL、対象の周辺にあるページツリーの抜粋、失敗したリクエストとコンソールエラーです。",
      "stdoutNdjson": "stdout · NDJSON",
      "trimmedFromARealRun": "実際の実行から抜粋（フィールドは省略）。すべての行に <code class=\"@c11\">type</code> と <code class=\"@c11\">schemaVersion</code> があり、<code class=\"@c11\">run_end</code> は必ず最後に来ます。",
      "exitCodes": "終了コード",
      "engineCdp": "--engine cdp",
      "googleChromeChromiumOrMicrosoft": "マシンにすでにある Google Chrome、Chromium、Microsoft Edge、または DevTools つきで起動した任意のブラウザ（<code class=\"@c13\">--cdp-url</code>）。完全なレンダリング、スクリーンショット、動画に対応。何もダウンロードしません。",
      "engineLiteExperimental": "--engine lite <span class=\"@c18\">実験的</span>",
      "lightpandaOpensInANew": "<a href=\"https://github.com/lightpanda-io/browser\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"@c19\">Lightpanda<span class=\"@c20\">（新しいタブで開きます）</span></a>（インストールしている場合）：レンダリングなしの DOM と JavaScript、スクリーンショットの代わりにページツリー。まだ検証も計測もしていません。Lightpanda は AGPL-3.0 で、astral-test は別プロセスとして起動するだけです。",
    },
  },
  "vsHeadless": {
    "rows": [
      {
        "aspect": "実行される場所",
        "astral": "いま見ているタブで、プロジェクトごとに独立したプロファイルを使用",
        "classic": "実行のたびに起動される、別のブラウザ（通常はヘッドレス）",
      },
      {
        "aspect": "何が起きたかを見る",
        "astral": "ライブで見るか、▶ 再生 でスローモーションのステップ実行",
        "classic": "実行後に開くトレース、ログ、動画",
      },
      {
        "aspect": "認証情報",
        "astral": "OS のキーチェーン。Astral が入力し、エージェントは目にしない",
        "classic": "多くの場合、テストプロセスが読める環境変数や .env ファイル",
      },
      {
        "aspect": "デバッグのコンテキスト",
        "astral": "ネットワーク、コンソール、Error Inbox、パフォーマンスをエージェントと共有",
        "classic": "テストが収集したものを、あとから読む",
      },
      {
        "aspect": "得意なこと",
        "astral": "日々のループ：あなたとエージェントがフローを一緒に作り、確かめる",
        "classic": "CI での大規模なスイート。複数のブラウザエンジンで並列実行",
      },
    ],
    t: {
      "theSameTabNotA": "隠れたタブではなく、同じタブ",
      "howAstralComparesWithClassic": "Astral と従来のヘッドレス自動化の比較。",
      "astralComparedWithClassicHeadless": "Astral と従来のヘッドレスブラウザ自動化の比較",
      "aspect": "観点",
      "astral": "Astral",
      "classicHeadlessAutomation": "従来のヘッドレス自動化",
      "astralDoesnTReplaceYour": "Astral は CI のスイートを置き換えるものではありません。エージェントと一緒にフローを構築し、確認する場面で使ってください。同じ保存済みテストは、<a href=\"#ci\" class=\"@c21\">astral-test</a> で、すでにお持ちのスイートと並べて CI のヘッドレスで実行できます。",
    },
  },
  "layout": {
    "defaultDescription": "Astral はエージェント型ブラウザです。AI エージェントとあなたが同じ実際のタブで作業します。Claude Code、Cursor など任意の MCP クライアントを接続し、再現可能なテストを保存し、認証情報はキーチェーンに保管できます。",
    "imageAlt": "Astral — エージェント型ブラウザ",
    "breadcrumbHome": "ホーム",
  },
  "downloads": {
    "groups": {
      "desktop": "Astral デスクトップ版",
      "cli": "astral-test · CI ランナー",
      "mcp": "MCP ブリッジ",
      "editor": "エディター拡張機能",
      "agent": "エージェントプラグイン",
      "engine": "オプションのエンジン",
    },
    "items": {
      "desktop-macos-arm64": {
        "label": "macOS · Apple Silicon",
        "note": "未署名のプレアルファ版ビルド。",
      },
      "desktop-macos-x64": {
        "label": "macOS · Intel",
        "note": "未署名のプレアルファ版ビルド。",
      },
      "desktop-windows-x64": {
        "label": "Windows 10/11",
        "note": "開発者ツールは Windows（WebView2）で実装されていますが、実機ではまだ検証していません。",
      },
      "desktop-linux-appimage": {
        "label": "Linux · AppImage",
        "note": "開発者ツールには WebKitGTK 2.40 以降が必要です。X11 で検証済み、Wayland は未検証です。",
      },
      "desktop-linux-deb": {
        "label": "Linux · Debian/Ubuntu",
        "note": "開発者ツールには WebKitGTK 2.40 以降が必要です。X11 で検証済み、Wayland は未検証です。",
      },
      "astral-test-macos-arm64": {
        "label": "astral-test · macOS Apple Silicon",
        "note": "単一のバイナリ。すでにお持ちの Chrome、Chromium、Edge を使います。",
      },
      "astral-test-macos-x64": {
        "label": "astral-test · macOS Intel",
        "note": "単一のバイナリ。すでにお持ちの Chrome、Chromium、Edge を使います。",
      },
      "astral-test-linux-x64": {
        "label": "astral-test · Linux x64",
        "note": "Chrome を同梱している GitHub Actions の ubuntu-latest などの CI ランナー向け。",
      },
      "astral-test-windows-x64": {
        "label": "astral-test · Windows x64",
        "note": "単一のバイナリ。すでにお持ちの Chrome、Chromium、Edge を使います。",
      },
      "astral-mcp": {
        "label": "astral-mcp",
        "note": "個別のダウンロードはありません。すべての Astral デスクトップ版のインストーラーに同梱されています。",
      },
      "vscode-marketplace": {
        "label": "VS Code 拡張機能 · Visual Studio Marketplace",
        "note": "VS Code 向けの Astral Tests（perseusoft.astral-tests）。",
      },
      "vscode-open-vsx": {
        "label": "VS Code 拡張機能 · Open VSX",
        "note": "Cursor、Windsurf、Antigravity、VSCodium 向けの同じ拡張機能。",
      },
      "claude-code-plugin": {
        "label": "Claude Code プラグイン",
        "note": "astral-testing スキル：Astral をいつ使うか、テストの保存、実行、読み取りの方法。",
      },
      "lightpanda": {
        "label": "Lightpanda（オプションのエンジン）",
        "note": "astral-test の実験的な軽量エンジン：レンダリングなしの DOM と JavaScript。AGPL-3.0 で、ご自身でインストールします。Astral が同梱やダウンロードをすることはありません。",
      },
    },
    "officialRepository": "公式リポジトリ",
    "download": "ダウンロード",
    "island": {
      "copy": "コピー",
      "copied": "コピーしました",
      "copyCommand": "コマンドをコピー：{command}",
      "commandCopied": "コマンドをコピーしました",
      "downloadFor": "{label} 版をダウンロード",
      "pickPlatform": "プラットフォームを選択：",
      "firstOpenOn": "{label} での初回起動",
      "everyPlatform": "すべてのプラットフォーム",
      "comingSoon": "近日公開",
      "whyUnsigned": "未署名の理由と、各プラットフォームの注意事項 ↓",
      "released": "{date} リリース",
      "manifestNotLive": "マニフェストはまだ公開されていません",
      "notes": {
        "macos": {
          "headline": "macOS はすべてのダウンロードに com.apple.quarantine を付けるため、Gatekeeper は最初の起動を拒否します。ビルドは壊れているのではなく、未署名なだけです。",
          "commandLabel": ".dmg を開く前に、これを実行してください",
          "secondary": "すでにアプリケーションに移動しましたか？",
        },
        "windows": {
          "headline": "SmartScreen は「Windows によって PC が保護されました」と表示します。インストーラーには Microsoft の署名がないため、Windows には照合する根拠がありません。",
          "commandLabel": "そのダイアログで",
          "clickPath": "詳細情報 → 実行",
        },
        "linuxAppimage": {
          "headline": "Linux では OS の警告は出ません。AppImage には実行権限が必要なだけです。",
          "commandLabel": "ダウンロード後",
        },
        "linuxDeb": {
          "headline": "Linux では OS の警告は出ません。パッケージは dpkg でインストールしてください。",
          "commandLabel": "ダウンロード後",
        },
        "unknown": {
          "headline": "プレアルファ版のビルドは未署名です。初めて Astral を開くときに、macOS の Gatekeeper と Windows の SmartScreen が警告を表示します。下でプラットフォームを選ぶと、このメモにそのプラットフォーム用の正確なコマンドが表示されます。",
        },
      },
    },
  },
};
