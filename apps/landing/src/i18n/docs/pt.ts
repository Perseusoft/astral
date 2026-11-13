/** Brazilian Portuguese docs dictionary. Same shape as `en.ts`; code, commands, tool and parameter names stay as they are. App UI labels stay in English because the app is not translated to Portuguese. */
import type { DocsDict } from "./en";

export const pt: DocsDict = {
  ui: {
    titleSuffix: "Documentação do Astral",
    documentation: "Documentação",
    docsPrefix: "Documentação",
    pagesAria: "Páginas da documentação",
    prevNextAria: "Página anterior e próxima",
    previous: "Anterior",
    next: "Próxima",
    language: "Idioma",
    viewMarkdown: "Ver como Markdown",
    markdownSource: "Fonte: {url}",
    pages: {
      index: {
        title: "Primeiros passos",
        blurb: "Instale o Astral, ative o modo desenvolvedor e conecte seu agente.",
        description:
          "Conecte um agente de IA ao servidor MCP do Astral para que ele abra páginas, clique, leia a rede e o console, execute testes e deixe evidências.",
      },
      connect: {
        title: "Conecte seu agente",
        blurb: "Claude Code, Codex, Copilot, Cursor, Windsurf e mais: um comando ou uma configuração manual.",
        description:
          "Conecte o servidor MCP local do Astral ao Claude Code, Codex, VS Code e Copilot, Cursor, Windsurf, Antigravity, Gemini CLI, JetBrains, Orca, OpenCode ou qualquer outro cliente MCP.",
      },
      tools: {
        title: "Referência de ferramentas",
        blurb: "Todas as ferramentas que um agente pode chamar, com seus parâmetros.",
        description:
          "Todas as ferramentas MCP que um agente pode chamar no Astral, por grupo, com o tipo de cada parâmetro e se ele é obrigatório.",
      },
      "test-runs": {
        title: "Execuções de teste",
        blurb: "Passos, expectativas, gravações e evidências.",
        description:
          "Como um agente transforma um fluxo em uma execução de teste no Astral: astral.test, passos, expectativas, modos de gravação e as evidências que cada execução deixa para um ticket.",
      },
      "saved-tests": {
        title: "Testes salvos",
        blurb: "Ambientes, credenciais e reprodução.",
        description:
          "Salve um fluxo testado como um teste reproduzível: ambientes em .astral/config.json, credenciais no chaveiro do sistema, ambientes protegidos, viewports e a verificação de layout.",
      },
      ci: {
        title: "Executar no CI",
        blurb: "O runner astral-test, JUnit e NDJSON.",
        description:
          "O astral-test executa seus testes salvos do Astral sem o app: no CI ou no loop de um agente, com códigos de saída e saída em JUnit e NDJSON.",
      },
      guides: {
        title: "Modo guia",
        blurb: "Transforme um passo a passo em um guia do usuário.",
        description:
          "Disponível a partir da 0.2.4: um agente percorre um fluxo em qualquer aplicação web e o Astral escreve um guia do usuário com passos numerados, uma captura de tela por ação e a gravação.",
      },
      platforms: {
        title: "Plataformas",
        blurb: "O que está verificado no macOS, Linux e Windows.",
        description:
          "Em quais plataformas as ferramentas de desenvolvedor do Astral estão verificadas: hoje macOS e Linux; o Windows é distribuído, mas não está verificado em uma máquina real.",
      },
    },
  },

  index: {
    h1: "Documentação do Astral",
    lead: "O modo desenvolvedor do Astral permite que um agente de IA controle uma aba real do navegador via MCP (Model Context Protocol). O agente pode ler uma página, clicar e digitar, observar a rede e o console, tirar capturas de tela e executar um teste que deixa um relatório com evidências. Esta página deixa você conectado.",
    canH: "O que um agente conectado pode fazer",
    can: [
      "Abrir abas, navegar e esperar a página carregar, e depois lê-la como texto ou como um snapshot de acessibilidade.",
      "Clicar, digitar, pressionar teclas, rolar e selecionar, com entrada confiável, como uma pessoa faria.",
      "Inspecionar requisições, mensagens do console e erros de página agrupados, e ler o desempenho da página.",
      "Verificar o layout responsivo de uma página e obter a correção de CSS para cada problema encontrado.",
      "Escrever e executar um teste: passos, expectativas, capturas de tela e uma gravação, e salvá-lo para que você, outro agente ou o CI possam reproduzi-lo.",
    ],
    canTools:
      'São {tools} ferramentas em {groups} grupos. Cada grupo é uma permissão que você liga ou desliga, e alguns vêm desligados por padrão. Veja a <a href="/docs/tools">referência de ferramentas</a>.',
    installH: "1. Instale o Astral",
    install:
      'Baixe o instalador para o seu sistema na <a href="/#download">seção de downloads</a>. A ponte MCP, <code>astral-mcp</code>, já vem dentro do instalador: não há mais nada a instalar para conectar um agente.',
    devH: "2. Ative o modo desenvolvedor",
    devSteps: [
      "Abra <strong>Settings → Developer</strong> e ative o Developer mode.",
      'O cartão <strong>Connection</strong> mostra o comando que registra o Astral no seu agente, por exemplo <code>claude mcp add --scope user astral -- "/Applications/Astral.app/Contents/MacOS/astral-mcp"</code>.',
      "Use <strong>Share with AI</strong> no cabeçalho do painel para escolher quais abas o agente pode ver. O escopo é escolhido na mesma tela.",
    ],
    devAfter:
      "Toda chamada que um agente faz aparece no feed de atividade e no registro de auditoria. Cada grupo de ferramentas (read, navigate, interact, network, console, screenshot, evaluate, script, tests) pode ser ligado ou desligado em Settings → Developer.",
    connectH: "3. Conecte seu agente",
    connect1:
      "O <code>astral-mcp setup</code> escreve a entrada certa para o cliente que você usa. Escolha o seu, copie o comando e execute-o em um terminal.",
    switcher: {
      ariaLabel: "Cliente MCP",
      copy: "Copiar",
      copied: "Copiado",
      copyCommand: "Copiar comando: {command}",
      commandCopied: "Comando copiado",
      printsOnly: "só imprime",
      where: {
        "claude-code":
          "Escreve .mcp.json no projeto. Sem --project, imprime o comando oficial claude mcp add --scope user em vez de editar o arquivo de estado do próprio Claude Code.",
        codex:
          "Adiciona [mcp_servers.astral] a ~/.codex/config.toml, preservando comentários e formatação. --project escreve .codex/config.toml.",
        vscode:
          "Escreve .vscode/mcp.json para o VS Code e o modo agente do GitHub Copilot. Sem --project, ~/.copilot/mcp-config.json.",
        cursor: "Escreve ~/.cursor/mcp.json. --project escreve .cursor/mcp.json.",
        windsurf: "Escreve ~/.codeium/windsurf/mcp_config.json. O Windsurf não tem configuração por projeto.",
        antigravity: "Escreve ~/.gemini/config/mcp_config.json. --project escreve .agents/mcp_config.json.",
        "gemini-cli": "Mescla uma entrada mcpServers em ~/.gemini/settings.json. --project escreve .gemini/settings.json.",
        jetbrains:
          "Imprime o JSON para colar em Settings | Tools | AI Assistant | Model Context Protocol (MCP). Um plugin da JetBrains está a caminho.",
        orca: "Imprime os passos para Settings → Integrations → MCP, ou configure o agente que você executa dentro do Orca (por exemplo --client claude-code --project <worktree>).",
      },
    },
    connect2:
      '<code>astral-mcp setup --list</code> mostra todos os clientes compatíveis e se estão instalados; <code>--client all-detected</code> configura todos eles, e <code>--dry-run</code> mostra o diff antes. Os trechos manuais, a verificação de que funcionou e os clientes que não estão na lista (OpenCode, qualquer outro cliente MCP) estão em <a href="/docs/connect">Conecte seu agente</a>.',
    promptH: "4. Um primeiro prompt para testar",
    prompt1: "Com uma aba compartilhada e seu agente conectado, peça algo como:",
    promptCode1:
      "Abra https://example.com no Astral, leia a página e me diga\no que há nela. Depois verifique o layout em um viewport mobile e\nliste os problemas que encontrar.",
    prompt2: "Quando isso funcionar, peça um teste de verdade:",
    promptCode2:
      "Teste o fluxo de cadastro no meu app local em http://localhost:3000.\nEscreva-o como um teste com um passo por tela, espere que não haja\nerros de console nem de rede, grave as ações e me mostre o relatório.",
    next: 'Continue com as <a href="/docs/test-runs">execuções de teste</a> para ver o que o agente escreve e o que ele deixa como resultado.',
    markdown: 'Cada página da documentação também está disponível em <a href="/docs.md">Markdown</a>, para que você possa passar a URL a um agente de IA: acrescente <code>.md</code> à URL da página, ou entregue ao agente o <a href="/llms.txt">llms.txt</a>, um índice de todas as páginas.',
  },

  connect: {
    h1: "Conecte seu agente",
    lead: "O servidor MCP do Astral é local: seu agente de programação inicia o <code>astral-mcp</code>, que conversa com o app aberto. Todos os clientes abaixo precisam da mesma coisa, o caminho desse binário. O <code>astral-mcp setup</code> o escreve para você.",
    beforeH: "Antes de começar",
    beforeItems: [
      "<strong>O Astral está aberto, com o Developer mode e o MCP ativados</strong> (Settings → Developer). O agente conversa com o app em execução; com o Astral fechado, a ponte informa um erro.",
      "<strong>Sem chave de API e sem variáveis de ambiente.</strong> A ponte se autentica em tempo de execução com um token do socket local. O <code>setup</code> só escreve o caminho do binário e uma lista <code>args</code> vazia.",
      "<strong>O binário vem dentro do instalador.</strong> No macOS, é <code>{BIN}</code>. O cartão <strong>Connection</strong> em Settings → Developer mostra o caminho exato na sua máquina. Os caminhos de instalação do Windows e do Linux não estão documentados aqui, e a versão para Windows não está verificada em uma máquina real.",
      'O modo desenvolvedor é testado no macOS e no Linux (X11) e compilado, mas não verificado, no Windows; veja <a href="/docs/platforms">Plataformas</a>.',
    ],
    setupH: "O comando setup",
    setup1:
      "Execute-o com o caminho completo do binário (ele não está no seu <code>PATH</code>), ou adicione essa pasta ao <code>PATH</code>:",
    setup2: "Nos exemplos abaixo, escreve-se <code>astral-mcp</code> por brevidade.",
    thOption: "Opção",
    thEffect: "Efeito",
    optionRows: [
      "<code>claude-code</code>, <code>codex</code>, <code>vscode</code> (também Copilot), <code>cursor</code>, <code>windsurf</code>, <code>antigravity</code>, <code>jetbrains</code>, <code>gemini-cli</code>, <code>orca</code> ou <code>all-detected</code>. Vários podem ser separados por vírgulas.",
      "A configuração do projeto (por padrão, o diretório atual).",
      "A configuração do usuário, para todos os projetos. É o padrão quando o cliente tem um arquivo global documentado.",
      "Mostra o trecho e onde ele entra; não escreve nada.",
      "Mostra o diff; não escreve nada.",
      "Também adiciona a seção do Astral ao <code>AGENTS.md</code> do projeto (<code>GEMINI.md</code> para o Gemini CLI).",
      "Registra esse <code>astral-mcp</code> em vez do que está em execução.",
      "Lista os clientes, seus arquivos e se cada um foi encontrado nesta máquina.",
    ],
    setup3:
      "O setup mescla as alterações no arquivo em vez de sobrescrevê-lo: os outros servidores e chaves são preservados, só a entrada <code>astral</code> muda, um arquivo que já a tem correta não é tocado, e um arquivo existente é copiado antes para <code>&lt;arquivo&gt;.astral-backup-&lt;timestamp&gt;</code>. Um arquivo malformado é reportado com a linha e a coluna e nada é escrito. <code>all-detected</code> é uma heurística: um cliente conta como instalado se a sua pasta de configuração existe ou se o seu comando está no <code>PATH</code>.",
    clientsH: "Por cliente",
    clients: {
      "claude-code": {
        name: "Claude Code",
        where:
          "Escreve .mcp.json no projeto. Sem --project, imprime o comando oficial para o escopo de usuário em vez de editar ~/.claude.json, que o Claude Code reescreve a cada sessão.",
        file: ".mcp.json (projeto), ou o comando abaixo para todos os projetos",
        note: "O Claude Code pede que você aprove um servidor de projeto vindo do .mcp.json na primeira vez que você inicia o claude ali.",
      },
      codex: {
        name: "Codex (CLI e IDE)",
        where:
          "Adiciona [mcp_servers.astral] a ~/.codex/config.toml (ou $CODEX_HOME/config.toml), preservando comentários e formatação. Com --project, escreve .codex/config.toml, que o Codex só lê em projetos confiáveis.",
        file: "~/.codex/config.toml",
        note: "",
      },
      vscode: {
        name: "VS Code e GitHub Copilot",
        where:
          "Escreve .vscode/mcp.json, lido pelo VS Code e pelo modo agente do Copilot. Sem --project, escreve ~/.copilot/mcp-config.json (o arquivo global do Copilot, também lido pelo GitHub Copilot CLI), que usa mcpServers em vez de servers.",
        file: ".vscode/mcp.json",
        note: "Inicie o servidor pelo CodeLens acima dele no arquivo, ou pelo comando MCP: List Servers.",
      },
      cursor: {
        name: "Cursor",
        where: "Escreve ~/.cursor/mcp.json. Com --project, escreve .cursor/mcp.json.",
        file: "~/.cursor/mcp.json",
        note: "Recarregue os servidores MCP ou reinicie o Cursor para que ele o reconheça.",
      },
      windsurf: {
        name: "Windsurf",
        where: "Escreve ~/.codeium/windsurf/mcp_config.json. O Windsurf não tem configuração MCP por projeto.",
        file: "~/.codeium/windsurf/mcp_config.json",
        note: "Recarregue os servidores MCP ou reinicie o Windsurf. Os canais next e insiders usam outras pastas (~/.codeium/windsurf-next, ~/.codeium/windsurf-insiders) nas quais o setup não escreve.",
      },
      antigravity: {
        name: "Antigravity",
        where: "Escreve ~/.gemini/config/mcp_config.json. Com --project, escreve .agents/mcp_config.json.",
        file: "~/.gemini/config/mcp_config.json",
        note: "Recarregue os servidores MCP ou reinicie o Antigravity. Instalações antigas usavam ~/.gemini/antigravity/mcp_config.json.",
      },
      "gemini-cli": {
        name: "Gemini CLI",
        where:
          "Mescla uma entrada mcpServers em ~/.gemini/settings.json e mantém o restante das suas configurações. Com --project, escreve .gemini/settings.json.",
        file: "~/.gemini/settings.json",
        note: "Execute /mcp dentro do gemini para verificar.",
      },
      jetbrains: {
        name: "JetBrains AI Assistant",
        where:
          "A JetBrains guarda os servidores MCP nas configurações da IDE, e não em um arquivo documentado, então o setup imprime o JSON em vez de escrevê-lo. Em Settings | Tools | AI Assistant | Model Context Protocol (MCP), escolha Add, depois JSON configuration, cole o JSON e escolha o nível do servidor (global ou este projeto).",
        file: "configurações da IDE (sem arquivo)",
        note: "",
      },
      orca: {
        name: "Orca",
        where:
          "O Orca executa outros agentes (Claude Code, Codex etc.) e repassa a eles os servidores MCP registrados em Settings → Integrations → MCP. Registre ali o caminho do astral-mcp, ou configure o agente que você executa dentro do Orca, por exemplo --client claude-code --project &lt;worktree&gt;.",
        file: "configurações do Orca (sem arquivo)",
        note: "",
      },
    },
    manualConfig: "Configuração manual:",
    macPath: "O caminho acima é o do macOS; use o caminho do <code>astral-mcp</code> na sua máquina.",
    source: "Fonte:",
    opencode1:
      "O <code>astral-mcp setup</code> não oferece suporte ao OpenCode, então configure-o manualmente. A documentação do OpenCode descreve um servidor local como um comando que ele inicia via stdio. Sua documentação mais recente (V2) adiciona um pelo terminal:",
    opencode2:
      "Acrescente <code>--global</code> para disponibilizá-lo em todos os projetos; sem ele, o servidor vai para a configuração do projeto. Manualmente, em <code>opencode.jsonc</code>:",
    opencodeV2: "V2, documentação mais recente",
    opencodeV1: "documentação V1",
    opencodeV1Note:
      "A V1 coloca o servidor diretamente em <code>mcp</code>; a V2 o coloca em <code>mcp.servers</code>. Use a que corresponde à sua versão do OpenCode.",
    opencodeSource:
      'Fonte: <a href="https://opencode.ai/docs/mcp-servers/">OpenCode: MCP servers</a> (V2) e <a href="https://opencode.ai/v1/docs/mcp-servers/">a página da V1</a>. Não testado com um OpenCode em execução.',
    anyTitle: "Qualquer outro cliente MCP",
    any1: "O servidor do Astral é um servidor MCP stdio padrão. Em qualquer cliente que consiga iniciar um, registre:",
    thField: "Campo",
    thValueCol: "Valor",
    fieldTransport: "Transporte",
    fieldCommand: "Comando",
    fieldCommandValue: "o caminho do <code>astral-mcp</code> (macOS: <code>{BIN}</code>)",
    fieldArgs: "Argumentos",
    fieldEnv: "Ambiente",
    none: "nenhum",
    any2: "A maioria dos clientes aceita isso como JSON com um <code>command</code> e uma lista <code>args</code>, como nos trechos acima. Consulte a página de MCP do seu cliente para saber o nome do arquivo e a chave de nível superior.",
    verifyH: "Verifique se funciona",
    verify1: "Com o Astral aberto e o modo desenvolvedor ativado, reinicie ou recarregue os servidores MCP do agente e pergunte:",
    verifyPrompt: "Liste as ferramentas que você tem do servidor MCP do Astral.",
    verify2:
      'Você deve ver as ferramentas da <a href="/docs/tools">referência de ferramentas</a>. Para uma chamada que toque o app, peça que ele execute <code>test_list</code> no seu projeto: ele retorna seus testes salvos, ou uma lista vazia. No Gemini CLI, <code>/mcp</code> mostra o servidor e o seu status.',
    troubleH: "Se ele não aparecer",
    troubleItems: [
      "Confirme que o Astral está em execução e que Developer → MCP está ativado, e então recarregue os servidores MCP do cliente.",
      "Execute <code>astral-mcp setup --list</code> para ver onde está o arquivo de cada cliente e se ele foi detectado.",
      "Execute o mesmo comando com <code>--dry-run</code> para ver o que mudaria, ou com <code>--print</code> para ver o trecho.",
      "Executar o setup de novo é seguro: ele não altera nada se a entrada já estiver correta.",
      "Acrescente <code>--instructions</code> para que o agente receba também o guia de uso curto do Astral em <code>AGENTS.md</code>.",
    ],
  },

  tools: {
    h1: "Referência de ferramentas",
    lead: "{tools} ferramentas em {groups} grupos. Esta página é gerada a partir da lista de ferramentas que o próprio Astral serve, então sempre corresponde ao que um agente vê.",
    permissions:
      'Cada grupo é uma permissão: você a liga ou desliga em <strong>Settings → Developer</strong>. Os grupos marcados como <span class="badge badge-off">desligado por padrão</span> exigem que você os ative. O conteúdo de página que as ferramentas retornam são dados não confiáveis.',
    englishNote:
      "Os nomes das ferramentas e dos parâmetros, e as descrições de grupos, ferramentas, parâmetros e prompts, são gerados a partir da lista que o Astral serve e permanecem em inglês, exatamente como um agente os vê. O restante desta página está traduzido.",
    groupsH: "Grupos",
    thGroup: "Grupo",
    thTools: "Ferramentas",
    thDefault: "Por padrão",
    on: "ligado",
    off: "desligado",
    onByDefault: "ligado por padrão",
    offByDefault: "desligado por padrão",
    linkTo: "Link para {name}",
    noParams: "Sem parâmetros.",
    thParameter: "Parâmetro",
    thType: "Tipo",
    thRequired: "Obrigatório",
    thDescription: "Descrição",
    required: "obrigatório",
    optional: "opcional",
    promptsH: "Prompts",
    prompts:
      "Prompts são pontos de partida prontos que o seu agente lista junto com as ferramentas (na maioria dos clientes, como um comando com barra).",
    thArgument: "Argumento",
  },

  testRuns: {
    h1: "Execuções de teste",
    lead: "Uma execução de teste transforma um script em evidências. O agente envolve um fluxo em <code>astral.test</code>, divide-o em passos, declara o que deve ser verdadeiro, e o Astral registra o que aconteceu.",
    intro:
      'As execuções de teste usam a ferramenta <code>run_script</code>, que executa JavaScript escrito pelo agente em um sandbox que chama as outras ferramentas. O grupo <code>script</code> vem desligado por padrão; o grupo <code>tests</code> vem ligado por padrão, mas só tem efeito enquanto <code>script</code> estiver ligado. Veja <a href="/docs/tools#group-script">o grupo script</a>.',
    exampleH: "Um exemplo",
    example: "Passe a <code>run_script</code> um <code>timeoutMs</code> de 60000 a 120000 para um teste: as evidências levam tempo.",
    testStepH: "astral.test e astral.step",
    test: "Opções de <code>astral.test(name, fn, options)</code>: <code>tabId</code>, <code>continueOnFailure</code> (padrão false) e <code>record</code>. Ele não lança exceção quando um passo falha: verifique o <code>status</code> no resultado, que também traz os totais, um <code>summary</code> em Markdown e os caminhos do relatório.",
    step: "<code>astral.step(name, fn)</code> agrupa ações. Ao final, e sempre que falha, o Astral salva uma captura de tela, a URL e o título, as requisições feitas durante o passo (as que falham, com cabeçalhos e corpos ocultados), erros e avisos do console e quaisquer novos grupos de erros. Um passo falha quando a sua função lança uma exceção ou uma expectativa dentro dele falha. Sem <code>continueOnFailure</code>, o teste para no primeiro passo que falhar.",
    scriptTest:
      "<code>run_script</code> também aceita <code>test: {name, continueOnFailure, ...}</code> para tratar o script inteiro como um único teste.",
    expectH: "Expectativas",
    thCall: "Chamada",
    thPasses: "Passa quando",
    expectRows: [
      "O elemento está visível, esperando até <code>timeoutMs</code> (padrão 5000).",
      "O elemento não está visível.",
      "O elemento contém o texto, ou o texto aparece em qualquer lugar da página.",
      "A URL da aba corresponde.",
      "Uma requisição correspondente foi feita desde que o passo começou. <code>status</code> é um número, <code>'2xx'</code> ou <code>'error'</code>.",
      "Nenhum grupo de erros novo apareceu desde que o passo começou. Ignore status como 401 ou mensagens por substring.",
      'O layout responsivo da página não tem erros no viewport da execução. Veja <a href="/docs/saved-tests#layout">a verificação de layout</a>.',
    ],
    locator:
      'Um localizador é <code>{role, name, text, nth, exact}</code>, uma referência de snapshot como <code>"e12"</code>, ou um texto. Uma expectativa que falha lança um erro de asserção com o que era esperado e o que foi encontrado, e o relatório o mostra. <code>astral.screenshot({name, fullPage})</code> dentro de um teste adiciona uma captura de tela nomeada ao passo atual.',
    recordH: "Modos de gravação",
    thMode: "Modo",
    thCaptured: "O que é capturado",
    recordDefault: ["", "(padrão)", "", ""],
    recordRows: [
      "Capturas de tela somente das falhas.",
      "Uma captura de tela ao final de cada passo.",
      "Também uma após cada clique, digitação, seleção, tecla pressionada e navegação, tirada enquanto um marcador indica o alvo: uma caixa, uma onda no ponto do clique e uma legenda como <em>click \"Sign in\"</em>.",
      "Também quadros da aba a 4 por segundo (até 5 minutos ou 200 MB), salvos como um <code>recording.png</code> animado, e <code>recording.mp4</code> onde o Astral consegue codificá-lo (macOS), com um player de quadros no relatório.",
    ],
    markers:
      'Os marcadores são desenhados em todos os modos, exceto <code>\'off\'</code>, desaparecem após 2,5 segundos e ao final da execução, e nunca capturam cliques. O texto digitado em um campo de senha, de código de uso único ou de cartão nunca é gravado: as legendas mostram •••••• e o valor é mascarado no resto do relatório. Veja <a href="/docs/platforms">Plataformas</a> para saber onde há suporte a vídeo.',
    evidenceH: "O que uma execução deixa",
    evidence1: "Cada execução grava uma pasta no diretório de dados do Astral contendo:",
    evidenceItems: [
      "<code>report.html</code>: um relatório legível com um resumo, um cartão por passo com suas capturas de tela, a asserção que falhou, requisições com falha, erros do console, erros de página agrupados, uma linha do tempo de ações e uma seção de desempenho.",
      "<code>report.json</code>: os mesmos dados, mais um resumo em Markdown escrito para ser colado em uma issue.",
      "As capturas de tela como arquivos PNG e a gravação, se você pediu uma.",
    ],
    evidence2:
      "As 50 execuções mais recentes são mantidas (configurável em Settings → Developer, onde as execuções de teste também podem ser desativadas). O agente lê as execuções de volta com <code>test_runs_list</code> e <code>test_run_get</code>.",
    ticketsH: "Evidências para tickets",
    tickets1:
      "O resumo em Markdown é feito para ser colado em uma issue, junto com as capturas de tela e o relatório. Se o seu agente está conectado à sua ferramenta de tickets, ele pode publicar essas evidências lá por você. O Astral em si não se integra a nenhuma ferramenta de tickets: ele escreve as evidências e deixa a publicação para você ou para o seu agente.",
    tickets2:
      "Os nomes dos testes, os passos, os nomes das capturas de tela e tudo o que o Astral escreve sobre uma execução ficam em inglês, seja qual for o idioma que você, o ticket ou a página usem. Somente os localizadores mantêm o texto da própria página.",
  },

  savedTests: {
    h1: "Testes salvos",
    lead: "Um fluxo que um agente testou pode ser guardado como um teste salvo: um script mais alguns detalhes (nome, ticket, ambiente, credenciais que usa, modo de gravação). Qualquer agente pode reproduzi-lo, você pode assisti-lo e o CI pode executá-lo.",
    whereH: "Onde os testes ficam",
    whereItems: [
      "Os <strong>testes de projeto</strong> são salvos em <code>.astral/tests/&lt;id&gt;.astral.js</code> dentro do seu projeto e versionados com o seu repositório. O id é um slug do nome do teste.",
      "Os <strong>testes temporários</strong> ficam na pasta de dados do Astral e expiram após alguns dias (7 por padrão).",
    ],
    where:
      "O agente salva um com <code>test_save</code> e pode vinculá-lo a um ticket. Um teste salvo reproduz o script, não o modelo, então uma reprodução não gasta tokens do modelo e executa os mesmos passos todas as vezes.",
    config:
      "O <code>.astral/config.json</code> do projeto declara os ambientes contra os quais os seus testes rodam e as credenciais que eles podem usar, <strong>por nome</strong>. Os testes navegam com <code>astral.url('/login')</code>, de modo que o mesmo teste roda contra local, staging ou produção.",
    thKey: "Chave",
    thWhat: "O que é",
    configRows: [
      "URLs base nomeadas. <code>protected: true</code> marca um ambiente como produção. Sem usuário nem senha na URL.",
      "O ambiente usado quando nenhum é informado.",
      "Testes executados em ordem como um grupo, com um resumo de sucesso ou falha e um relatório que liga o de cada teste.",
      "Logins nomeados: um usuário, uma senha, uma semente de código de uso único e campos extras. Os segredos são referências, nunca valores.",
      "Seletores que a verificação de layout ignora e seus limites.",
    ],
    credH: "Credenciais e o chaveiro",
    cred1:
      "Um segredo em <code>config.json</code> é uma referência a onde ele está, nunca o valor. Uma senha em texto simples no arquivo é rejeitada. Uma referência é uma destas:",
    thRef: "Referência",
    thValue: "Onde está o valor",
    refRows: [
      "O chaveiro do seu sistema. Você o define no Astral; um agente nunca consegue lê-lo de volta.",
      "Uma variável de ambiente cujo nome começa com <code>ASTRAL_TEST_</code>.",
      "<code>.astral/secrets.local.json</code>, que deve estar no <code>.gitignore</code>. Caso contrário, o Astral se recusa a criá-lo e avisa se ele já existir sem estar ignorado.",
    ],
    credItems: [
      "O agente só vê o nome da credencial e o nome de usuário. O <code>astral.fill</code> resolve o valor por conta própria e o digita com teclas reais; o agente só fica sabendo que ele foi digitado e mascarado.",
      "Um segredo só é digitado em um campo sensível (senha, código de uso único, cartão) na própria origem do ambiente, de modo que não pode ser lido de volta nem enviado a outro site. Os relatórios mostram •••••• no lugar dele.",
      "Um segredo do chaveiro é armazenado junto com as origens dos ambientes naquele momento e só é digitado nelas, mesmo que o <code>config.json</code> seja editado depois. Para logins sensíveis, prefira o chaveiro.",
    ],
    protectedH: "Ambientes protegidos",
    protected:
      "Em um ambiente marcado como <code>protected</code> (produção, por exemplo), só rodam os testes declarados <code>readOnly</code>, e só depois que uma pessoa aprova no Astral essa versão exata do teste. Um agente pode pedir <code>readOnly: true</code>, mas isso é um pedido, não uma aprovação: você a aprova com <strong>Approve as read-only</strong> no painel Tests, a aprovação é guardada fora do projeto e se perde se o teste for editado. Em uma coleção, os testes não aprovados são ignorados, com o motivo.",
    viewportsH: "Viewports",
    viewports1: "Um teste ou uma coleção pode rodar em um ou vários viewports, e o Astral executa cada teste em cada um deles.",
    thPreset: "Predefinição",
    thSize: "Tamanho (px CSS)",
    thRatio: "Densidade de pixels",
    thTouch: "Toque",
    yes: "sim",
    no: "não",
    viewports2:
      "Um viewport personalizado tem largura e altura de 200 a 4096 px e, opcionalmente, densidade de pixels, toque, um user agent e um nome. Dentro do Astral, o painel da aba é redimensionado para o viewport durante a execução e depois volta ao seu tamanho; a densidade de pixels, o toque e o user agent não são emulados ali, e a execução avisa isso. O runner headless com Chrome emula todos eles.",
    layoutH: "A verificação de layout",
    layout1:
      "A verificação de layout examina a página como ela é renderizada e relata problemas, cada um com uma regra, uma gravidade, um seletor, um retângulo, uma mensagem e uma correção de CSS sugerida.",
    thRule: "Regra",
    thFinds: "O que ela encontra",
    ruleRows: [
      "A página é mais larga que o viewport; ela indica o elemento que escapa.",
      "Texto ou controles visíveis uns sobre os outros.",
      "Texto cortado por overflow, ou uma palavra longa que transborda da sua caixa.",
      "Um controle fora do viewport horizontal.",
      "Um alvo de toque abaixo de 24 × 24 px é um erro; abaixo de 44 × 44, um aviso. Somente em viewports de toque.",
      "Texto abaixo de 12 px em telas de até 600 px de largura.",
    ],
    layoutWays: "Três formas de usá-la:",
    layoutWayItems: [
      'A ferramenta <a href="/docs/tools#tool-layout_check"><code>layout_check</code></a>: o agente encontra um problema, corrige o CSS e verifica de novo.',
      "<code>astral.expect.layout()</code> como um passo de um teste.",
      "<code>layoutCheck: true</code> em um teste ou coleção, para adicionar uma verificação ao final de cada execução por viewport.",
    ],
    layout2:
      "Com uma captura de tela, a página é capturada com cada problema destacado. Em um motor que não faz o layout das páginas, a verificação é relatada como ignorada, nunca como aprovada.",
    replayH: "Reprodução com Play",
    replay:
      "O agente chama <code>test_open_in_astral</code> e o Astral abre o seu painel Tests com o teste carregado e em pausa. Você pressiona <strong>Play</strong> para assisti-lo rodar: câmera lenta, pausa, passo a passo e parar. Por padrão, o agente não pode iniciá-lo: o Play também é um controle de segurança. Para demos e revisões que você pediu que ele conduzisse, o agente pode iniciá-lo com <code>play: true</code>; isso exige a mesma permissão que <code>test_run</code>, funciona apenas para testes salvos em um projeto que você permitiu, e você mantém Pause, Step e Stop.",
  },

  ci: {
    h1: "Executar no CI",
    lead: "O <code>astral-test</code> executa os testes salvos de um projeto sem abrir o Astral e sem incluir nem baixar um navegador. Use-o no CI, ou no loop de um agente para repetir os testes depois de uma correção.",
    installH: "Instalação",
    install1:
      'O <code>astral-test</code> é um único binário para macOS (Apple Silicon e Intel) e Linux x64, com link nos <a href="/#developer-downloads">downloads para desenvolvedores</a>. Pode faltar uma versão para Windows em uma release porque o Windows <a href="/docs/platforms">ainda não está verificado</a>.',
    install2:
      "Ele precisa de um navegador já instalado na máquina: Google Chrome, Chromium ou Microsoft Edge (o motor <code>cdp</code>; <code>ASTRAL_CHROME</code> aponta para um binário específico), qualquer navegador já iniciado com DevTools por meio de <code>--cdp-url</code>, ou o Lightpanda no seu <code>PATH</code> (o motor <code>lite</code>). O <code>astral-test doctor</code> informa o que encontrou e o que usaria.",
    cliH: "Comandos",
    cliItems: [
      "Sem <code>--test</code> nem <code>--collection</code>, todos os testes salvos rodam, ordenados por id.",
      "<code>--env</code> aceita um ambiente do <code>config.json</code> ou uma URL http(s).",
      "<code>--bail</code> relata o restante como ignorado depois da primeira falha.",
      "Cada teste roda em um contexto de navegador novo: nenhum cookie nem armazenamento é herdado.",
    ],
    exitH: "Códigos de saída",
    thCode: "Código",
    thMeaning: "Significado",
    exitRows: [
      "Todos os testes selecionados passaram (os ignorados não contam como falha).",
      "Pelo menos um teste falhou: o app não fez o que o teste espera.",
      "Uso ou configuração: argumentos, projeto ou <code>config.json</code> inválidos, teste ou ambiente desconhecido, uma credencial que não pode ser resolvida.",
      "Motor: nenhum navegador encontrado, ou ele não iniciou, não respondeu ou não permaneceu ativo.",
    ],
    exitNote: "Com vários problemas, vence o mais grave: 3, depois 2, depois 1.",
    enginesH: "Motores",
    engineRows: [
      ["Fidelidade", "DOM e JavaScript, sem renderização nem layout CSS.", "Completa."],
      ["Evidências", "Árvores de página em vez de capturas de tela; sem vídeo.", "Capturas de tela e uma gravação em PNG animado."],
      ["Verificações de layout", "Relatadas como ignoradas, nunca como aprovadas.", "Sim, com emulação de viewport."],
      ["Uso", "Fluxos rápidos sem dependência visual.", "Testes que dependem de layout e de capturas de tela."],
    ],
    engineDefault: "Por padrão, usa-se <code>lite</code> se o Lightpanda estiver instalado; caso contrário, <code>cdp</code>.",
    credH: "Credenciais no CI",
    cred1:
      '<code>{ "env": "ASTRAL_TEST_..." }</code> lê uma variável de ambiente do processo, que no CI é um segredo. <code>{ "local": "..." }</code> lê <code>.astral/secrets.local.json</code>. Uma referência <code>keychain</code> não está disponível fora do app: o teste falha com uma mensagem informando qual variável definir. Os valores secretos nunca aparecem na saída.',
    cred2:
      "No CI, o repositório é a fonte da verdade: em um ambiente protegido, o <code>astral-test</code> confia na declaração <code>readOnly</code> do arquivo do teste, então uma mudança em <code>.astral/</code> precisa de revisão de código.",
    outH: "Saída",
    junitH: "JUnit e artefatos",
    junit1: "Com <code>--reporter junit</code> e <code>--out DIR</code> você obtém:",
    junitItems: [
      "<code>junit.xml</code>, um caso de teste por teste (e por viewport, com um sufixo como <code>[mobile]</code>).",
      "<code>&lt;testId&gt;/report.html</code> e <code>report.json</code>, o mesmo relatório que o app escreve.",
      "Capturas de tela (ou árvores de página no <code>lite</code>) e a árvore de página completa no ponto de uma falha.",
    ],
    ndjsonH: "NDJSON para agentes",
    ndjson1:
      "<code>--reporter json</code> imprime um objeto JSON por linha no stdout, descarregado conforme avança. Toda linha tem <code>type</code>, <code>schemaVersion</code> (atualmente 1) e <code>ts</code>.",
    ndjson2:
      "O <code>failure</code> de um teste que falhou diz qual passo falhou e por quê: seu tipo (assertion, action, script, timeout, config, engine ou stopped), a expectativa, o que era esperado e o que foi encontrado, o elemento alvo, a URL, um breve trecho da árvore de página ao redor do elemento, erros do console e requisições com falha, tudo com os segredos mascarados. <code>failed</code> é um veredito sobre o seu app; <code>error</code> significa que o teste não pôde rodar como configurado.",
    ghH: "GitHub Actions",
    gitlab: "No GitLab, publique <code>astral-test-results/junit.xml</code> em <code>artifacts: reports: junit</code>.",
  },

  guides: {
    h1: "Modo guia",
    badge: "Disponível a partir da 0.2.4",
    lead: "Conduza um agente por um fluxo em qualquer aplicação web e o Astral escreve o guia do usuário para você.",
    getH: "O que você obtém",
    get1: "Um guia escrito a partir de uma execução gravada, na pasta da execução ao lado de <code>report.html</code>:",
    getItems: [
      "<code>guide.md</code> e <code>guide.html</code> (uma página autocontida): um título, uma introdução, uma seção numerada por passo e uma instrução numerada para cada ação.",
      "Uma captura de tela por ação, tirada antes de um clique, com o alvo marcado.",
      "Uma seção final de <strong>Resultado</strong> com uma captura de tela de encerramento.",
      "Um link para a gravação: um MP4 no macOS, um PNG animado nos demais.",
      "Somente nomes de arquivo relativos, então a pasta pode ser movida ou compactada como está.",
    ],
    askH: "Peça ao seu agente",
    ask1: 'Qualquer agente MCP conectado ao Astral pode fazer isso. Peça, por exemplo: <em>“escreva um guia do usuário para criar um cliente, em espanhol”</em>. Por trás está o prompt MCP <code>write-guide</code>, que o seu agente lista junto com os outros (veja <a href="/docs/tools">a referência de ferramentas</a>). Seus argumentos:',
    askArgs: [
      "<code>task</code> (obrigatório): o que o guia ensina, como “como criar uma conta”.",
      "<code>lang</code>: o idioma do guia como código, <code>es</code> ou <code>en</code> (padrão <code>en</code>).",
      "<code>url</code>: onde o passo a passo começa (opcional: caso contrário, a aba atual).",
    ],
    ask2: 'O agente explora o fluxo, executa-o uma vez como <a href="/docs/test-runs">execução de teste</a> com a opção <code>guide</code>, verifica o resultado e informa os arquivos.',
    optionH: "A opção guide",
    option1: "O prompt usa uma opção de <code>astral.test</code>, que você também pode definir por conta própria em um script:",
    option2:
      "<code>guide</code> aceita <code>lang</code>, <code>title</code> e <code>intro</code>. Ela ativa sozinha as capturas de tela por ação; acrescente <code>record: 'video'</code> para obter também uma gravação. O resultado da execução traz <code>guide: {md, html, lang}</code>.",
    langH: "Idiomas",
    lang: "As legendas desenhadas na página e os rótulos do guia (Resultado, Ver a gravação, Captura de tela) são traduzidos para inglês e espanhol. Qualquer outro código de idioma recorre às legendas em inglês, enquanto os nomes dos passos, o título e a introdução permanecem no idioma em que o agente os escreveu. Dê a cada passo o nome que o usuário daria, como “Crie sua conta”, e não o que um teste daria.",
    pwH: "Senhas",
    pw: "Uma senha digitada nunca chega ao guia. A instrução diz “Type your password in «Password»” (ou “Escribe tu contraseña en «Password»”, em espanhol) e o valor não é gravado em nenhum arquivo.",
    failedH: "Passo a passo com falha",
    failed:
      "Se um passo falha, o guia ainda é escrito, mas começa com um aviso, “This walkthrough did not complete: step N failed. Do not publish this guide as it is.” (no idioma do guia), e o passo que falhou é marcado. Corrija o fluxo e execute-o de novo.",
    exampleH: "Como ele se parece",
    example1: "O <code>guide.md</code> de uma execução real contra o app de demonstração DevLab (apenas o endereço foi substituído):",
    example2: "Os nomes dos campos vêm dos rótulos do próprio app, então um app em inglês gera «Email» dentro de frases em espanhol.",
    platformsH: "Plataformas",
    platforms:
      "Verificado somente no macOS. A gravação em MP4 é codificada no macOS; em outros sistemas, a gravação é um PNG animado. Windows e Linux não estão verificados para o modo guia.",
  },

  platforms: {
    h1: "Plataformas",
    lead: "O que funciona onde, e o que foi verificado em uma máquina real. O Windows está marcado claramente como não verificado.",
    thPlatform: "Plataforma",
    thTools: "Ferramentas de desenvolvedor",
    thStatus: "Status",
    platforms: [
      { name: "macOS", tools: "Todas. Motor de páginas: WebKit.", status: "Testado." },
      {
        name: "Linux",
        tools: "Todas. Motor de páginas: WebKitGTK 2.40 ou mais recente.",
        status: "Testado no X11. O Wayland não está verificado.",
      },
      {
        name: "Windows",
        tools: "A versão inclui as mesmas ferramentas. Motor de páginas: WebView2.",
        status: "<strong>Não verificado em uma máquina real.</strong> Ele é apenas compilado e testado com testes unitários no CI.",
      },
    ],
    old: "Em um sistema ou instalação do Linux com um WebKitGTK anterior à 2.40, o modo desenvolvedor informa que a plataforma não é compatível em vez de funcionar pela metade.",
    recordingH: "Gravações",
    recording:
      "As execuções de teste gravadas com <code>record: 'video'</code> produzem um MP4 <strong>somente no macOS</strong>. No Linux e no Windows, a gravação é um PNG animado (<code>recording.png</code>), com o mesmo player de quadros no relatório.",
    diffH: "Diferenças que vale conhecer",
    diffCredentials: "Credenciais salvas",
    diffPerf: "Desempenho da página",
    diffPerfText:
      "Os tempos de carregamento são medidos; mudança de layout, tarefas longas e memória são relatados como não compatíveis, nunca como 0.",
    diffVideo: "Vídeo de uma execução",
    diffVideoLinux: "PNG animado",
    runnerH: "O runner headless",
    runner:
      '<a href="/docs/ci"><code>astral-test</code></a> é publicado para macOS (Apple Silicon e Intel) e Linux x64. Pode faltar uma versão para Windows em uma release porque o Windows ainda não está verificado.',
  },
};
