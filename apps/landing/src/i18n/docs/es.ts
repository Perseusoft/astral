/** Spanish docs dictionary. Same shape as `en.ts`; code, commands, tool and parameter names stay as they are. */
import type { DocsDict } from "./en";

export const es: DocsDict = {
  ui: {
    titleSuffix: "Documentación de Astral",
    documentation: "Documentación",
    docsPrefix: "Documentación",
    pagesAria: "Páginas de la documentación",
    prevNextAria: "Página anterior y siguiente",
    previous: "Anterior",
    next: "Siguiente",
    language: "Idioma",
    viewMarkdown: "Ver como Markdown",
    markdownSource: "Fuente: {url}",
    pages: {
      index: {
        title: "Primeros pasos",
        blurb: "Instala Astral, activa el modo desarrollador y conecta tu agente.",
        description:
          "Conecta un agente de IA al servidor MCP de Astral para que abra páginas, haga clic, lea la red y la consola, ejecute pruebas y deje evidencias.",
      },
      connect: {
        title: "Conecta tu agente",
        blurb: "Claude Code, Codex, Copilot, Cursor, Windsurf y más: un comando o una configuración manual.",
        description:
          "Conecta el servidor MCP local de Astral a Claude Code, Codex, VS Code y Copilot, Cursor, Windsurf, Antigravity, Gemini CLI, JetBrains, Orca, OpenCode o cualquier otro cliente MCP.",
      },
      tools: {
        title: "Referencia de herramientas",
        blurb: "Todas las herramientas que un agente puede llamar, con sus parámetros.",
        description:
          "Todas las herramientas MCP que un agente puede llamar en Astral, por grupo, con el tipo de cada parámetro y si es obligatorio.",
      },
      "test-runs": {
        title: "Ejecuciones de prueba",
        blurb: "Pasos, expectativas, grabaciones y evidencias.",
        description:
          "Cómo un agente convierte un flujo en una ejecución de prueba en Astral: astral.test, pasos, expectativas, modos de grabación y las evidencias que cada ejecución deja para un ticket.",
      },
      "saved-tests": {
        title: "Pruebas guardadas",
        blurb: "Entornos, credenciales y reproducción.",
        description:
          "Guarda un flujo probado como una prueba reproducible: entornos en .astral/config.json, credenciales en el llavero del sistema, entornos protegidos, viewports y la comprobación de layout.",
      },
      ci: {
        title: "Ejecutar en CI",
        blurb: "El runner astral-test, JUnit y NDJSON.",
        description:
          "astral-test ejecuta tus pruebas guardadas de Astral sin la app: en CI o en el bucle de un agente, con códigos de salida y salida JUnit y NDJSON.",
      },
      guides: {
        title: "Modo guía",
        blurb: "Convierte un recorrido en una guía de usuario.",
        description:
          "Disponible desde la 0.2.4: un agente recorre un flujo en cualquier aplicación web y Astral escribe una guía de usuario con pasos numerados, una captura por acción y la grabación.",
      },
      platforms: {
        title: "Plataformas",
        blurb: "Qué está verificado en macOS, Linux y Windows.",
        description:
          "En qué plataformas están verificadas las herramientas de desarrollo de Astral: hoy macOS y Linux; Windows se distribuye, pero no está verificado en una máquina real.",
      },
    },
  },

  index: {
    h1: "Documentación de Astral",
    lead: "El modo desarrollador de Astral permite que un agente de IA controle una pestaña real del navegador mediante MCP (Model Context Protocol). El agente puede leer una página, hacer clic y escribir, mirar la red y la consola, tomar capturas de pantalla y ejecutar una prueba que deja un informe con evidencias. Esta página te deja conectado.",
    canH: "Qué puede hacer un agente conectado",
    can: [
      "Abrir pestañas, navegar y esperar a la página, y leerla como texto o como instantánea de accesibilidad.",
      "Hacer clic, escribir, pulsar teclas, desplazarse y seleccionar, con entrada de confianza como lo haría una persona.",
      "Inspeccionar peticiones, mensajes de la consola y errores de página agrupados, y leer el rendimiento de la página.",
      "Comprobar el layout responsive de una página y obtener la corrección CSS de cada hallazgo.",
      "Escribir y ejecutar una prueba: pasos, expectativas, capturas y una grabación, y guardarla para que tú, otro agente o el CI puedan reproducirla.",
    ],
    canTools:
      'Son {tools} herramientas en {groups} grupos. Cada grupo es un permiso que activas o desactivas, y algunos vienen desactivados por defecto. Consulta la <a href="/docs/tools">referencia de herramientas</a>.',
    installH: "1. Instala Astral",
    install:
      'Descarga el instalador para tu sistema desde la <a href="/#download">sección de descargas</a>. El puente MCP, <code>astral-mcp</code>, viene dentro del instalador: no hay que instalar nada más para conectar un agente.',
    devH: "2. Activa el modo desarrollador",
    devSteps: [
      "Abre <strong>Ajustes → Desarrollador</strong> y activa el modo desarrollador.",
      'La tarjeta <strong>Conexión</strong> muestra el comando que registra Astral en tu agente, por ejemplo <code>claude mcp add --scope user astral -- "/Applications/Astral.app/Contents/MacOS/astral-mcp"</code>.',
      "Usa <strong>Compartir con IA</strong> en la cabecera del panel para elegir qué pestañas puede ver el agente. El alcance se elige en la misma pantalla.",
    ],
    devAfter:
      "Cada llamada de un agente aparece en el registro de actividad y en el registro de auditoría. Cada grupo de herramientas (read, navigate, interact, network, console, screenshot, evaluate, script, tests) se puede activar o desactivar en Ajustes → Desarrollador.",
    connectH: "3. Conecta tu agente",
    connect1:
      "<code>astral-mcp setup</code> escribe la entrada correcta para el cliente que usas. Elige el tuyo, copia el comando y ejecútalo en una terminal.",
    switcher: {
      ariaLabel: "Cliente MCP",
      copy: "Copiar",
      copied: "Copiado",
      copyCommand: "Copiar comando: {command}",
      commandCopied: "Comando copiado",
      printsOnly: "solo imprime",
      where: {
        "claude-code":
          "Escribe .mcp.json en el proyecto. Sin --project imprime el comando oficial claude mcp add --scope user en lugar de editar el archivo de estado propio de Claude Code.",
        codex:
          "Añade [mcp_servers.astral] a ~/.codex/config.toml, conservando comentarios y formato. --project escribe .codex/config.toml.",
        vscode:
          "Escribe .vscode/mcp.json para VS Code y el modo agente de GitHub Copilot. Sin --project, ~/.copilot/mcp-config.json.",
        cursor: "Escribe ~/.cursor/mcp.json. --project escribe .cursor/mcp.json.",
        windsurf: "Escribe ~/.codeium/windsurf/mcp_config.json. Windsurf no tiene configuración por proyecto.",
        antigravity: "Escribe ~/.gemini/config/mcp_config.json. --project escribe .agents/mcp_config.json.",
        "gemini-cli": "Fusiona una entrada mcpServers en ~/.gemini/settings.json. --project escribe .gemini/settings.json.",
        jetbrains:
          "Imprime el JSON para pegarlo en Settings | Tools | AI Assistant | Model Context Protocol (MCP). Un plugin de JetBrains está en camino.",
        orca: "Imprime los pasos para Settings → Integrations → MCP, o configura el agente que ejecutas dentro de Orca (por ejemplo --client claude-code --project <worktree>).",
      },
    },
    connect2:
      '<code>astral-mcp setup --list</code> muestra todos los clientes compatibles y si están instalados; <code>--client all-detected</code> configura todos, y <code>--dry-run</code> muestra antes el diff. Los fragmentos manuales, la comprobación de que funciona y los clientes que no están en la lista (OpenCode, cualquier otro cliente MCP) están en <a href="/docs/connect">Conecta tu agente</a>.',
    promptH: "4. Un primer prompt para probar",
    prompt1: "Con una pestaña compartida y tu agente conectado, pide algo como:",
    promptCode1:
      "Abre https://example.com en Astral, lee la página y dime\nqué hay en ella. Después comprueba su layout en un viewport móvil y\nenuméra los problemas que encuentres.",
    prompt2: "Cuando eso funcione, pide una prueba de verdad:",
    promptCode2:
      "Prueba el flujo de registro en mi app local en http://localhost:3000.\nEscríbelo como una prueba con un paso por pantalla, espera que no haya\nerrores de consola ni de red, graba las acciones y muéstrame el informe.",
    next: 'Continúa con las <a href="/docs/test-runs">ejecuciones de prueba</a> para ver qué escribe el agente y qué deja como resultado.',
    markdown: 'Cada página de la documentación también está disponible en <a href="/docs.md">Markdown</a>, para que puedas pasar su URL a un agente de IA: añade <code>.md</code> a la URL de la página, o dale al agente <a href="/llms.txt">llms.txt</a>, un índice de todas las páginas.',
  },

  connect: {
    h1: "Conecta tu agente",
    lead: "El servidor MCP de Astral es local: tu agente de programación arranca <code>astral-mcp</code>, que habla con la app abierta. Todos los clientes de abajo necesitan lo mismo: la ruta a ese binario. <code>astral-mcp setup</code> la escribe por ti.",
    beforeH: "Antes de empezar",
    beforeItems: [
      "<strong>Astral está abierto, con el modo desarrollador y MCP activados</strong> (Ajustes → Desarrollador). El agente habla con la app en ejecución; con Astral cerrado, el puente informa de un error.",
      "<strong>Sin clave de API y sin variables de entorno.</strong> El puente se autentica en tiempo de ejecución con un token del socket local. <code>setup</code> solo escribe la ruta del binario y una lista <code>args</code> vacía.",
      "<strong>El binario viene dentro del instalador.</strong> En macOS es <code>{BIN}</code>. La tarjeta <strong>Conexión</strong> de Ajustes → Desarrollador muestra la ruta exacta en tu equipo. Las rutas de instalación de Windows y Linux no se documentan aquí, y la versión de Windows no está verificada en una máquina real.",
      'El modo desarrollador está probado en macOS y Linux (X11), y compilado pero no verificado en Windows; consulta <a href="/docs/platforms">Plataformas</a>.',
    ],
    setupH: "El comando setup",
    setup1:
      "Ejecútalo con la ruta completa del binario (no está en tu <code>PATH</code>), o añade esa carpeta al <code>PATH</code>:",
    setup2: "En los ejemplos de abajo se escribe <code>astral-mcp</code> para abreviar.",
    thOption: "Opción",
    thEffect: "Efecto",
    optionRows: [
      "<code>claude-code</code>, <code>codex</code>, <code>vscode</code> (también Copilot), <code>cursor</code>, <code>windsurf</code>, <code>antigravity</code>, <code>jetbrains</code>, <code>gemini-cli</code>, <code>orca</code> o <code>all-detected</code>. Se pueden indicar varios separados por comas.",
      "La configuración del proyecto (por defecto, el directorio actual).",
      "La configuración del usuario, para todos los proyectos. Es la opción por defecto cuando el cliente tiene un archivo global documentado.",
      "Muestra el fragmento y dónde va; no escribe nada.",
      "Muestra el diff; no escribe nada.",
      "Añade además la sección de Astral al <code>AGENTS.md</code> del proyecto (<code>GEMINI.md</code> para Gemini CLI).",
      "Registra ese <code>astral-mcp</code> en lugar del que se está ejecutando.",
      "Lista los clientes, sus archivos y si cada uno se encuentra en este equipo.",
    ],
    setup3:
      "Setup fusiona los cambios en el archivo en lugar de sobrescribirlo: se conservan los demás servidores y claves, solo cambia la entrada <code>astral</code>, un archivo que ya la tiene correcta no se toca, y un archivo existente se copia antes a <code>&lt;archivo&gt;.astral-backup-&lt;timestamp&gt;</code>. Un archivo mal formado se notifica con su línea y columna y no se escribe nada. <code>all-detected</code> es una heurística: un cliente cuenta como instalado si existe su carpeta de configuración o su comando está en el <code>PATH</code>.",
    clientsH: "Por cliente",
    clients: {
      "claude-code": {
        name: "Claude Code",
        where:
          "Escribe .mcp.json en el proyecto. Sin --project imprime el comando oficial para el ámbito de usuario en lugar de editar ~/.claude.json, que Claude Code reescribe en cada sesión.",
        file: ".mcp.json (proyecto), o el comando de abajo para todos los proyectos",
        note: "Claude Code te pide aprobar un servidor de proyecto de .mcp.json la primera vez que inicias claude allí.",
      },
      codex: {
        name: "Codex (CLI e IDE)",
        where:
          "Añade [mcp_servers.astral] a ~/.codex/config.toml (o $CODEX_HOME/config.toml), conservando comentarios y formato. Con --project escribe .codex/config.toml, que Codex solo lee en proyectos de confianza.",
        file: "~/.codex/config.toml",
        note: "",
      },
      vscode: {
        name: "VS Code y GitHub Copilot",
        where:
          "Escribe .vscode/mcp.json, que leen VS Code y el modo agente de Copilot. Sin --project escribe ~/.copilot/mcp-config.json (el archivo global de Copilot, que también lee GitHub Copilot CLI), que usa mcpServers en lugar de servers.",
        file: ".vscode/mcp.json",
        note: "Inicia el servidor desde el CodeLens que aparece sobre él en el archivo, o con el comando MCP: List Servers.",
      },
      cursor: {
        name: "Cursor",
        where: "Escribe ~/.cursor/mcp.json. Con --project escribe .cursor/mcp.json.",
        file: "~/.cursor/mcp.json",
        note: "Recarga los servidores MCP o reinicia Cursor para que lo detecte.",
      },
      windsurf: {
        name: "Windsurf",
        where: "Escribe ~/.codeium/windsurf/mcp_config.json. Windsurf no tiene configuración MCP por proyecto.",
        file: "~/.codeium/windsurf/mcp_config.json",
        note: "Recarga los servidores MCP o reinicia Windsurf. Los canales next e insiders usan otras carpetas (~/.codeium/windsurf-next, ~/.codeium/windsurf-insiders) en las que setup no escribe.",
      },
      antigravity: {
        name: "Antigravity",
        where: "Escribe ~/.gemini/config/mcp_config.json. Con --project escribe .agents/mcp_config.json.",
        file: "~/.gemini/config/mcp_config.json",
        note: "Recarga los servidores MCP o reinicia Antigravity. Las instalaciones antiguas usaban ~/.gemini/antigravity/mcp_config.json.",
      },
      "gemini-cli": {
        name: "Gemini CLI",
        where:
          "Fusiona una entrada mcpServers en ~/.gemini/settings.json y conserva el resto de tus ajustes. Con --project escribe .gemini/settings.json.",
        file: "~/.gemini/settings.json",
        note: "Ejecuta /mcp dentro de gemini para comprobarlo.",
      },
      jetbrains: {
        name: "JetBrains AI Assistant",
        where:
          "JetBrains guarda los servidores MCP en los ajustes del IDE, no en un archivo documentado, así que setup imprime el JSON en lugar de escribirlo. En Settings | Tools | AI Assistant | Model Context Protocol (MCP), elige Add, luego JSON configuration, pégalo y elige el nivel del servidor (global o este proyecto).",
        file: "ajustes del IDE (sin archivo)",
        note: "",
      },
      orca: {
        name: "Orca",
        where:
          "Orca ejecuta otros agentes (Claude Code, Codex, etc.) y les reenvía los servidores MCP registrados en Settings → Integrations → MCP. Registra allí la ruta de astral-mcp, o configura el agente que ejecutas dentro de Orca, por ejemplo --client claude-code --project &lt;worktree&gt;.",
        file: "ajustes de Orca (sin archivo)",
        note: "",
      },
    },
    manualConfig: "Configuración manual:",
    macPath: "La ruta de arriba es la de macOS; usa la ruta de <code>astral-mcp</code> en tu equipo.",
    source: "Fuente:",
    opencode1:
      "<code>astral-mcp setup</code> no admite OpenCode, así que configúralo a mano. La documentación de OpenCode describe un servidor local como un comando que él inicia por stdio. Su documentación más reciente (V2) añade uno desde la terminal:",
    opencode2:
      "Añade <code>--global</code> para que esté disponible en todos los proyectos; sin él, el servidor se guarda en la configuración del proyecto. A mano, en <code>opencode.jsonc</code>:",
    opencodeV2: "V2, documentación más reciente",
    opencodeV1: "documentación V1",
    opencodeV1Note:
      "V1 coloca el servidor directamente bajo <code>mcp</code>; V2 lo coloca bajo <code>mcp.servers</code>. Usa el que corresponda a tu versión de OpenCode.",
    opencodeSource:
      'Fuente: <a href="https://opencode.ai/docs/mcp-servers/">OpenCode: MCP servers</a> (V2) y <a href="https://opencode.ai/v1/docs/mcp-servers/">la página de V1</a>. No se ha probado con un OpenCode en ejecución.',
    anyTitle: "Cualquier otro cliente MCP",
    any1: "El servidor de Astral es un servidor MCP stdio estándar. En cualquier cliente que pueda lanzar uno, registra:",
    thField: "Campo",
    thValueCol: "Valor",
    fieldTransport: "Transporte",
    fieldCommand: "Comando",
    fieldCommandValue: "la ruta de <code>astral-mcp</code> (macOS: <code>{BIN}</code>)",
    fieldArgs: "Argumentos",
    fieldEnv: "Entorno",
    none: "ninguno",
    any2: "La mayoría de los clientes lo aceptan como JSON con un <code>command</code> y una lista <code>args</code>, como en los fragmentos de arriba. Consulta la página MCP de tu cliente para el nombre del archivo y la clave de primer nivel.",
    verifyH: "Comprueba que funciona",
    verify1: "Con Astral abierto y el modo desarrollador activado, reinicia o recarga los servidores MCP del agente y pregunta:",
    verifyPrompt: "Enumera las herramientas que tienes del servidor MCP de Astral.",
    verify2:
      'Deberías ver las herramientas de la <a href="/docs/tools">referencia de herramientas</a>. Para una llamada que toque la app, pídele que ejecute <code>test_list</code> en tu proyecto: devuelve tus pruebas guardadas, o una lista vacía. En Gemini CLI, <code>/mcp</code> muestra el servidor y su estado.',
    troubleH: "Si no aparece",
    troubleItems: [
      "Comprueba que Astral está en ejecución y que Desarrollador → MCP está activado, y recarga los servidores MCP del cliente.",
      "Ejecuta <code>astral-mcp setup --list</code> para ver dónde está el archivo de cada cliente y si se detectó.",
      "Ejecuta el mismo comando con <code>--dry-run</code> para ver qué cambiaría, o con <code>--print</code> para ver el fragmento.",
      "Volver a ejecutar setup es seguro: no cambia nada si la entrada ya es correcta.",
      "Añade <code>--instructions</code> para que el agente reciba también la guía de uso breve de Astral en <code>AGENTS.md</code>.",
    ],
  },

  tools: {
    h1: "Referencia de herramientas",
    lead: "{tools} herramientas en {groups} grupos. Esta página se genera a partir de la lista de herramientas que sirve la propia Astral, así que siempre coincide con lo que ve un agente.",
    permissions:
      'Cada grupo es un permiso: lo activas o desactivas en <strong>Ajustes → Desarrollador</strong>. Los grupos marcados como <span class="badge badge-off">desactivado por defecto</span> requieren que los actives. El contenido de página que devuelven las herramientas son datos no fiables.',
    englishNote:
      "Los nombres de las herramientas y de los parámetros, y las descripciones de grupos, herramientas, parámetros y prompts, se generan a partir de la lista que sirve Astral y se mantienen en inglés, tal como las ve un agente. Lo demás de esta página está traducido.",
    groupsH: "Grupos",
    thGroup: "Grupo",
    thTools: "Herramientas",
    thDefault: "Por defecto",
    on: "activado",
    off: "desactivado",
    onByDefault: "activado por defecto",
    offByDefault: "desactivado por defecto",
    linkTo: "Enlace a {name}",
    noParams: "Sin parámetros.",
    thParameter: "Parámetro",
    thType: "Tipo",
    thRequired: "Obligatorio",
    thDescription: "Descripción",
    required: "obligatorio",
    optional: "opcional",
    promptsH: "Prompts",
    prompts:
      "Los prompts son puntos de partida ya preparados que tu agente lista junto a las herramientas (en la mayoría de los clientes, como un comando con barra).",
    thArgument: "Argumento",
  },

  testRuns: {
    h1: "Ejecuciones de prueba",
    lead: "Una ejecución de prueba convierte un script en evidencias. El agente envuelve un flujo en <code>astral.test</code>, lo divide en pasos, indica qué debería cumplirse, y Astral registra lo que ocurrió.",
    intro:
      'Las ejecuciones de prueba usan la herramienta <code>run_script</code>, que ejecuta JavaScript escrito por el agente en un sandbox que llama a las demás herramientas. El grupo <code>script</code> está desactivado por defecto; el grupo <code>tests</code> está activado por defecto, pero solo surte efecto mientras <code>script</code> esté activado. Consulta <a href="/docs/tools#group-script">el grupo script</a>.',
    exampleH: "Un ejemplo",
    example: "Pasa a <code>run_script</code> un <code>timeoutMs</code> de 60000 a 120000 para una prueba: las evidencias llevan tiempo.",
    testStepH: "astral.test y astral.step",
    test: "Opciones de <code>astral.test(name, fn, options)</code>: <code>tabId</code>, <code>continueOnFailure</code> (por defecto false) y <code>record</code>. No lanza una excepción cuando falla un paso: comprueba el <code>status</code> del resultado, que además incluye los totales, un <code>summary</code> en Markdown y las rutas del informe.",
    step: "<code>astral.step(name, fn)</code> agrupa acciones. Al terminar, y siempre que falla, Astral guarda una captura, la URL y el título, las peticiones hechas durante el paso (las que fallan, con cabeceras y cuerpos censurados), errores y avisos de la consola, y los nuevos grupos de errores. Un paso falla cuando su función lanza una excepción o falla una expectativa dentro de él. Sin <code>continueOnFailure</code>, la prueba se detiene en el primer paso fallido.",
    scriptTest:
      "<code>run_script</code> también acepta <code>test: {name, continueOnFailure, ...}</code> para tratar todo el script como una sola prueba.",
    expectH: "Expectativas",
    thCall: "Llamada",
    thPasses: "Se cumple cuando",
    expectRows: [
      "El elemento es visible; espera hasta <code>timeoutMs</code> (por defecto 5000).",
      "El elemento no es visible.",
      "El elemento contiene el texto, o el texto aparece en cualquier parte de la página.",
      "La URL de la pestaña coincide.",
      "Se hizo una petición coincidente desde que empezó el paso. <code>status</code> es un número, <code>'2xx'</code> o <code>'error'</code>.",
      "No apareció ningún grupo de errores nuevo desde que empezó el paso. Ignora estados como 401 o mensajes por subcadena.",
      'El layout responsive de la página no tiene errores en el viewport de la ejecución. Consulta <a href="/docs/saved-tests#layout">la comprobación de layout</a>.',
    ],
    locator:
      'Un localizador es <code>{role, name, text, nth, exact}</code>, una referencia de instantánea como <code>"e12"</code>, o un texto. Una expectativa fallida lanza un error de aserción con lo que se esperaba y lo que se encontró, y el informe lo muestra. <code>astral.screenshot({name, fullPage})</code> dentro de una prueba añade una captura con nombre al paso actual.',
    recordH: "Modos de grabación",
    thMode: "Modo",
    thCaptured: "Qué se captura",
    recordDefault: ["", "(por defecto)", "", ""],
    recordRows: [
      "Capturas solo de los fallos.",
      "Una captura al final de cada paso.",
      "Además, una después de cada clic, escritura, selección, pulsación de tecla y navegación, tomada mientras un marcador señala el objetivo: un recuadro, una onda en el punto del clic y un rótulo como <em>click \"Sign in\"</em>.",
      "Además, fotogramas de la pestaña a 4 por segundo (hasta 5 minutos o 200 MB), guardados como un <code>recording.png</code> animado, y <code>recording.mp4</code> donde Astral puede codificarlo (macOS), con un reproductor de fotogramas en el informe.",
    ],
    markers:
      'Los marcadores se dibujan en todos los modos excepto <code>\'off\'</code>, desaparecen a los 2,5 segundos y al terminar la ejecución, y nunca capturan clics. El texto escrito en un campo de contraseña, de código de un solo uso o de tarjeta nunca se guarda: los rótulos muestran •••••• y el valor se enmascara en el resto del informe. Consulta <a href="/docs/platforms">Plataformas</a> para saber qué sistemas admiten vídeo.',
    evidenceH: "Qué deja una ejecución",
    evidence1: "Cada ejecución escribe una carpeta en el directorio de datos de Astral que contiene:",
    evidenceItems: [
      "<code>report.html</code>: un informe legible con un resumen, una tarjeta por paso con sus capturas, la aserción fallida, las peticiones fallidas, errores de consola, errores de página agrupados, una línea de tiempo de acciones y una sección de rendimiento.",
      "<code>report.json</code>: los mismos datos, más un resumen en Markdown pensado para pegarlo en una incidencia.",
      "Las capturas como archivos PNG, y la grabación si la pediste.",
    ],
    evidence2:
      "Se conservan las 50 ejecuciones más recientes (configurable en Ajustes → Desarrollador, donde también se pueden desactivar las ejecuciones de prueba). El agente vuelve a leer las ejecuciones con <code>test_runs_list</code> y <code>test_run_get</code>.",
    ticketsH: "Evidencias para tickets",
    tickets1:
      "El resumen en Markdown está pensado para pegarlo en una incidencia, junto a las capturas y el informe. Si tu agente está conectado a tu herramienta de tickets, puede publicar esas evidencias allí por ti. Astral en sí no se integra con ninguna herramienta de tickets: escribe las evidencias y deja la publicación en tus manos o en las de tu agente.",
    tickets2:
      "Los nombres de las pruebas, los pasos, los nombres de las capturas y todo lo que Astral escribe sobre una ejecución están en inglés, sea cual sea el idioma que uses tú, el ticket o la página. Solo los localizadores conservan el texto propio de la página.",
  },

  savedTests: {
    h1: "Pruebas guardadas",
    lead: "Un flujo que un agente ha probado se puede conservar como prueba guardada: un script más unos pocos datos (nombre, ticket, entorno, credenciales que usa, modo de grabación). Cualquier agente puede reproducirla, tú puedes verla y el CI puede ejecutarla.",
    whereH: "Dónde viven las pruebas",
    whereItems: [
      "Las <strong>pruebas de proyecto</strong> se guardan en <code>.astral/tests/&lt;id&gt;.astral.js</code> dentro de tu proyecto y se versionan con tu repositorio. El id es un slug del nombre de la prueba.",
      "Las <strong>pruebas temporales</strong> se guardan en la carpeta de datos de Astral y caducan tras un número de días (7 por defecto).",
    ],
    where:
      "El agente guarda una con <code>test_save</code> y puede vincularla a un ticket. Una prueba guardada reproduce el script, no el modelo, así que una reproducción no gasta tokens del modelo y ejecuta los mismos pasos cada vez.",
    config:
      "El <code>.astral/config.json</code> del proyecto declara los entornos contra los que se ejecutan tus pruebas y las credenciales que pueden usar, <strong>por nombre</strong>. Las pruebas navegan con <code>astral.url('/login')</code>, de modo que la misma prueba se ejecuta contra local, staging o producción.",
    thKey: "Clave",
    thWhat: "Qué es",
    configRows: [
      "URLs base con nombre. <code>protected: true</code> marca un entorno como producción. Sin usuario ni contraseña en la URL.",
      "El entorno que se usa cuando no se indica ninguno.",
      "Pruebas que se ejecutan en orden como un grupo, con un resumen de éxito o fallo y un informe que enlaza el de cada prueba.",
      "Inicios de sesión con nombre: un usuario, una contraseña, una semilla de código de un solo uso y campos adicionales. Los secretos son referencias, nunca valores.",
      "Selectores que la comprobación de layout ignora y sus umbrales.",
    ],
    credH: "Credenciales y llavero",
    cred1:
      "Un secreto en <code>config.json</code> es una referencia a dónde se guarda, nunca el valor. Una contraseña en texto plano en el archivo se rechaza. Una referencia es una de estas:",
    thRef: "Referencia",
    thValue: "Dónde está el valor",
    refRows: [
      "El llavero de tu sistema. Lo defines en Astral; un agente nunca puede volver a leerlo.",
      "Una variable de entorno cuyo nombre empieza por <code>ASTRAL_TEST_</code>.",
      "<code>.astral/secrets.local.json</code>, que debe estar en <code>.gitignore</code>. Astral se niega a crearlo si no, y avisa si ya existe sin estar ignorado.",
    ],
    credItems: [
      "El agente solo ve el nombre de la credencial y el nombre de usuario. <code>astral.fill</code> resuelve el valor por sí mismo y lo escribe con pulsaciones reales; el agente solo sabe que se escribió y se enmascaró.",
      "Un secreto solo se escribe en un campo sensible (contraseña, código de un solo uso, tarjeta) del propio origen del entorno, de modo que no puede leerse ni enviarse a otro sitio. Los informes muestran •••••• en su lugar.",
      "Un secreto del llavero se guarda junto con los orígenes de los entornos en ese momento y solo se escribe en ellos, aunque <code>config.json</code> se edite después. Para inicios de sesión sensibles, prefiere el llavero.",
    ],
    protectedH: "Entornos protegidos",
    protected:
      "En un entorno marcado como <code>protected</code> (producción, por ejemplo) solo se ejecutan las pruebas declaradas <code>readOnly</code>, y solo después de que una persona apruebe en Astral esa versión exacta de la prueba. Un agente puede pedir <code>readOnly: true</code>, pero eso es una petición, no una aprobación: la apruebas tú con <strong>Aprobar como solo lectura</strong> en el panel Pruebas, la aprobación se guarda fuera del proyecto y se pierde si la prueba se edita. En una colección, las pruebas no aprobadas se omiten indicando el motivo.",
    viewportsH: "Viewports",
    viewports1: "Una prueba o una colección puede ejecutarse en uno o varios viewports, y Astral ejecuta cada prueba en cada uno.",
    thPreset: "Preajuste",
    thSize: "Tamaño (px CSS)",
    thRatio: "Densidad de píxeles",
    thTouch: "Táctil",
    yes: "sí",
    no: "no",
    viewports2:
      "Un viewport personalizado tiene un ancho y un alto de 200 a 4096 px, y opcionalmente una densidad de píxeles, modo táctil, un user agent y un nombre. Dentro de Astral, el panel de la pestaña se redimensiona al viewport durante la ejecución y después recupera su tamaño; la densidad de píxeles, el modo táctil y el user agent no se emulan allí, y la ejecución lo indica. El runner headless con Chrome los emula todos.",
    layoutH: "La comprobación de layout",
    layout1:
      "La comprobación de layout examina la página tal como se renderiza e informa de hallazgos, cada uno con una regla, una gravedad, un selector, un rectángulo, un mensaje y una corrección CSS sugerida.",
    thRule: "Regla",
    thFinds: "Qué detecta",
    ruleRows: [
      "La página es más ancha que el viewport; indica el elemento que se sale.",
      "Texto o controles visibles superpuestos.",
      "Texto cortado por desbordamiento, o una palabra larga que se sale de su caja.",
      "Un control fuera del viewport horizontal.",
      "Un objetivo táctil de menos de 24 × 24 px es un error; de menos de 44 × 44, una advertencia. Solo en viewports táctiles.",
      "Texto de menos de 12 px en pantallas de hasta 600 px de ancho.",
    ],
    layoutWays: "Tres formas de usarla:",
    layoutWayItems: [
      'La herramienta <a href="/docs/tools#tool-layout_check"><code>layout_check</code></a>: el agente encuentra un problema, corrige el CSS y vuelve a comprobar.',
      "<code>astral.expect.layout()</code> como un paso de una prueba.",
      "<code>layoutCheck: true</code> en una prueba o colección, para añadir una comprobación al final de cada ejecución por viewport.",
    ],
    layout2:
      "Con una captura, la página se captura con cada hallazgo resaltado. En un motor que no maqueta las páginas, la comprobación se informa como omitida, nunca como superada.",
    replayH: "Reproducir con Reproducir",
    replay:
      "El agente llama a <code>test_open_in_astral</code> y Astral abre su panel Pruebas con la prueba cargada y en pausa. Pulsas <strong>Reproducir</strong> para verla ejecutarse: cámara lenta, pausa, paso a paso y detener. Por defecto, el agente no puede iniciarla: Reproducir es también un control de seguridad. Para demos y revisiones que le has pedido dirigir, el agente puede iniciarla con <code>play: true</code>; eso requiere el mismo permiso que <code>test_run</code>, funciona solo con pruebas guardadas en un proyecto que has permitido, y tú conservas Pausa, Paso y Detener.",
  },

  ci: {
    h1: "Ejecutar en CI",
    lead: "<code>astral-test</code> ejecuta las pruebas guardadas de un proyecto sin abrir Astral y sin incluir ni descargar un navegador. Úsalo en CI, o en el bucle de un agente para repetir las pruebas tras una corrección.",
    installH: "Instalación",
    install1:
      '<code>astral-test</code> es un único binario para macOS (Apple Silicon e Intel) y Linux x64, enlazado desde las <a href="/#developer-downloads">descargas para desarrolladores</a>. Puede faltar una versión de Windows en una release porque Windows <a href="/docs/platforms">aún no está verificado</a>.',
    install2:
      "Necesita un navegador ya instalado en el equipo: Google Chrome, Chromium o Microsoft Edge (el motor <code>cdp</code>; <code>ASTRAL_CHROME</code> apunta a un binario concreto), cualquier navegador ya iniciado con DevTools mediante <code>--cdp-url</code>, o Lightpanda en tu <code>PATH</code> (el motor <code>lite</code>). <code>astral-test doctor</code> informa de lo que encontró y de lo que usaría.",
    cliH: "Comandos",
    cliItems: [
      "Sin <code>--test</code> ni <code>--collection</code>, se ejecutan todas las pruebas guardadas, ordenadas por id.",
      "<code>--env</code> acepta un entorno de <code>config.json</code> o una URL http(s).",
      "<code>--bail</code> informa del resto como omitidas tras el primer fallo.",
      "Cada prueba se ejecuta en un contexto de navegador nuevo: no se arrastran cookies ni almacenamiento.",
    ],
    exitH: "Códigos de salida",
    thCode: "Código",
    thMeaning: "Significado",
    exitRows: [
      "Todas las pruebas seleccionadas pasaron (las omitidas no cuentan como fallo).",
      "Al menos una prueba falló: la app no hizo lo que la prueba espera.",
      "Uso o configuración: argumentos, proyecto o <code>config.json</code> incorrectos, prueba o entorno desconocidos, o una credencial que no se puede resolver.",
      "Motor: no se encontró ningún navegador, o no arrancó, no respondió o no se mantuvo activo.",
    ],
    exitNote: "Si hay varios problemas, gana el más grave: 3, luego 2, luego 1.",
    enginesH: "Motores",
    engineRows: [
      ["Fidelidad", "DOM y JavaScript, sin renderizado ni layout CSS.", "Completa."],
      ["Evidencias", "Árboles de página en lugar de capturas; sin vídeo.", "Capturas y una grabación en PNG animado."],
      ["Comprobaciones de layout", "Se informan como omitidas, nunca como superadas.", "Sí, con emulación de viewport."],
      ["Uso", "Flujos rápidos sin dependencia visual.", "Pruebas que dependen del layout y de las capturas."],
    ],
    engineDefault: "Por defecto se usa <code>lite</code> si Lightpanda está instalado; si no, <code>cdp</code>.",
    credH: "Credenciales en CI",
    cred1:
      '<code>{ "env": "ASTRAL_TEST_..." }</code> lee una variable de entorno del proceso, que en CI es un secreto. <code>{ "local": "..." }</code> lee <code>.astral/secrets.local.json</code>. Una referencia <code>keychain</code> no está disponible fuera de la app: la prueba falla con un mensaje que indica qué variable definir. Los valores secretos nunca aparecen en la salida.',
    cred2:
      "En CI la fuente de verdad es el repositorio: en un entorno protegido, <code>astral-test</code> confía en la declaración <code>readOnly</code> del archivo de la prueba, así que un cambio bajo <code>.astral/</code> necesita revisión de código.",
    outH: "Salida",
    junitH: "JUnit y artefactos",
    junit1: "Con <code>--reporter junit</code> y <code>--out DIR</code> obtienes:",
    junitItems: [
      "<code>junit.xml</code>, un caso de prueba por prueba (y por viewport, con un sufijo como <code>[mobile]</code>).",
      "<code>&lt;testId&gt;/report.html</code> y <code>report.json</code>, el mismo informe que escribe la app.",
      "Capturas (o árboles de página en <code>lite</code>) y el árbol de página completo en el punto de un fallo.",
    ],
    ndjsonH: "NDJSON para agentes",
    ndjson1:
      "<code>--reporter json</code> imprime un objeto JSON por línea en stdout, vaciando el búfer sobre la marcha. Cada línea tiene <code>type</code>, <code>schemaVersion</code> (actualmente 1) y <code>ts</code>.",
    ndjson2:
      "El <code>failure</code> de una prueba fallida indica qué paso falló y por qué: su tipo (assertion, action, script, timeout, config, engine o stopped), la expectativa, lo que se esperaba y lo que se encontró, el elemento objetivo, la URL, un breve extracto del árbol de página alrededor del elemento, errores de consola y peticiones fallidas, todo con los secretos enmascarados. <code>failed</code> es un veredicto sobre tu app; <code>error</code> significa que la prueba no pudo ejecutarse tal como está configurada.",
    ghH: "GitHub Actions",
    gitlab: "En GitLab, publica <code>astral-test-results/junit.xml</code> en <code>artifacts: reports: junit</code>.",
  },

  guides: {
    h1: "Modo guía",
    badge: "Disponible desde la 0.2.4",
    lead: "Recorre un flujo de cualquier aplicación web con un agente y Astral escribe la guía de usuario por ti.",
    getH: "Qué obtienes",
    get1: "Una guía escrita a partir de una ejecución grabada, en la carpeta de la ejecución junto a <code>report.html</code>:",
    getItems: [
      "<code>guide.md</code> y <code>guide.html</code> (una página autocontenida): un título, una introducción, una sección numerada por paso y una instrucción numerada por cada acción.",
      "Una captura por acción, tomada antes de un clic, con el objetivo marcado.",
      "Una sección final de <strong>Resultado</strong> con una captura de cierre.",
      "Un enlace a la grabación: un MP4 en macOS, un PNG animado en el resto.",
      "Solo nombres de archivo relativos, así que la carpeta se puede mover o comprimir tal cual.",
    ],
    askH: "Pídeselo a tu agente",
    ask1: 'Cualquier agente MCP conectado a Astral puede hacerlo. Pídeselo, por ejemplo: <em>«escribe una guía de usuario para crear un cliente, en español»</em>. Detrás está el prompt MCP <code>write-guide</code>, que tu agente lista junto con los demás (consulta <a href="/docs/tools">la referencia de herramientas</a>). Sus argumentos:',
    askArgs: [
      "<code>task</code> (obligatorio): lo que enseña la guía, por ejemplo «cómo crear una cuenta».",
      "<code>lang</code>: el idioma de la guía como código, <code>es</code> o <code>en</code> (por defecto <code>en</code>).",
      "<code>url</code>: dónde empieza el recorrido (opcional: si no, la pestaña actual).",
    ],
    ask2: 'El agente explora el flujo, lo ejecuta una vez como <a href="/docs/test-runs">ejecución de prueba</a> con la opción <code>guide</code>, comprueba el resultado e informa de los archivos.',
    optionH: "La opción guide",
    option1: "El prompt usa una opción de <code>astral.test</code>, que también puedes definir tú mismo en un script:",
    option2:
      "<code>guide</code> acepta <code>lang</code>, <code>title</code> e <code>intro</code>. Activa por sí misma las capturas por acción; añade <code>record: 'video'</code> para obtener también una grabación. El resultado de la ejecución incluye <code>guide: {md, html, lang}</code>.",
    langH: "Idiomas",
    lang: "Los rótulos dibujados en la página y las etiquetas de la guía (Resultado, Ver la grabación, Captura de pantalla) están traducidos para inglés y español. Cualquier otro código de idioma recurre a los rótulos en inglés, mientras que los nombres de los pasos, el título y la introducción quedan en el idioma en que los escribió el agente. Nombra cada paso como lo haría el usuario, por ejemplo «Crea tu cuenta», no como lo haría una prueba.",
    pwH: "Contraseñas",
    pw: "Una contraseña escrita nunca llega a la guía. La instrucción dice “Escribe tu contraseña en «Password»” (o “Type your password in «Password»” en inglés) y el valor no se escribe en ningún archivo.",
    failedH: "Recorridos fallidos",
    failed:
      "Si un paso falla, la guía se escribe igualmente, pero empieza con una advertencia, “This walkthrough did not complete: step N failed. Do not publish this guide as it is.” (en el idioma de la guía), y el paso fallido queda marcado. Corrige el flujo y vuelve a ejecutarlo.",
    exampleH: "Cómo se ve",
    example1: "El <code>guide.md</code> de una ejecución real contra la app de demostración DevLab (solo se sustituye la dirección):",
    example2: "Los nombres de los campos vienen de las propias etiquetas de la app, así que una app en inglés da «Email» dentro de frases en español.",
    platformsH: "Plataformas",
    platforms:
      "Verificado solo en macOS. La grabación MP4 se codifica en macOS; en otros sistemas la grabación es un PNG animado. Windows y Linux no están verificados para el modo guía.",
  },

  platforms: {
    h1: "Plataformas",
    lead: "Qué funciona dónde y qué se ha comprobado en una máquina real. Windows está marcado claramente como no verificado.",
    thPlatform: "Plataforma",
    thTools: "Herramientas de desarrollo",
    thStatus: "Estado",
    platforms: [
      { name: "macOS", tools: "Todas. Motor de páginas: WebKit.", status: "Probado." },
      {
        name: "Linux",
        tools: "Todas. Motor de páginas: WebKitGTK 2.40 o posterior.",
        status: "Probado en X11. Wayland no está verificado.",
      },
      {
        name: "Windows",
        tools: "La versión incluye las mismas herramientas. Motor de páginas: WebView2.",
        status: "<strong>No verificado en una máquina real.</strong> Solo se compila y se prueba con tests unitarios en CI.",
      },
    ],
    old: "En un sistema o una instalación de Linux con un WebKitGTK anterior a 2.40, el modo desarrollador informa de que la plataforma no es compatible en lugar de funcionar a medias.",
    recordingH: "Grabaciones",
    recording:
      "Las ejecuciones de prueba grabadas con <code>record: 'video'</code> producen un MP4 <strong>solo en macOS</strong>. En Linux y Windows la grabación es un PNG animado (<code>recording.png</code>), con el mismo reproductor de fotogramas en el informe.",
    diffH: "Diferencias que conviene conocer",
    diffCredentials: "Credenciales guardadas",
    diffPerf: "Rendimiento de página",
    diffPerfText:
      "Se miden los tiempos de carga; el desplazamiento de layout, las tareas largas y la memoria se informan como no compatibles, nunca como 0.",
    diffVideo: "Vídeo de una ejecución",
    diffVideoLinux: "PNG animado",
    runnerH: "El runner headless",
    runner:
      '<a href="/docs/ci"><code>astral-test</code></a> se publica para macOS (Apple Silicon e Intel) y Linux x64. Puede faltar una versión de Windows en una release porque Windows aún no está verificado.',
  },
};
