# Integraciones con editores y agentes (#38)

Astral expone sus herramientas de navegación y de pruebas por MCP
(`crates/astral-mcp`, ver `docs/Astral_Tests.md`). Este documento cubre cómo
llega ese servidor a cada cliente MCP (Claude Code, Codex, VS Code, …) y qué
instrucciones reciben los agentes para usarlo bien.

Fase P1 del ticket: `astral-mcp setup`, el plugin de Claude Code y la sección
de `AGENTS.md`. Fase P2: la [extensión de VS Code / Open VSX](#extensión-de-vs-code--open-vsx-p2).
P3 (plugin de JetBrains) vendrá después.

**Estado real** (implementado, verificado y distribuido son cosas distintas; la
tabla por sistema está en la [matriz de plataformas](Astral_Developer.md#9-matriz-de-plataformas-y-capacidades)):

| Pieza | Estado |
|---|---|
| `astral-mcp` y `astral-mcp setup` | Distribuido: va dentro de cada instalador de escritorio. No hay descarga aparte |
| Sección de `AGENTS.md` | Distribuida: va embebida en el binario de `astral-mcp` |
| Plugin de Claude Code | Implementado; **no distribuido** (el marketplace es este repositorio, privado) |
| Extensión de VS Code / Open VSX | Implementada; **no publicada** en ningún marketplace |
| Plugin de JetBrains (P3) | No implementado |

Las secciones de abajo describen cómo funcionan las piezas, no que estén
disponibles para cualquiera: lo que no esté marcado como distribuido aquí
sólo se puede usar desde un checkout del repositorio.

## `astral-mcp setup`

```bash
astral-mcp setup --client <cliente>[,<cliente>…] [--project [DIR] | --global] \
                 [--print] [--dry-run] [--instructions] [--skills] [--binary RUTA]
astral-mcp setup --client all-detected --dry-run
astral-mcp setup --list
```

| Opción | Efecto |
|---|---|
| `--client` | `claude-code`, `codex`, `vscode` (VS Code y el modo agente de GitHub Copilot), `cursor`, `windsurf`, `antigravity`, `jetbrains` (AI Assistant), `copilot-jetbrains` (GitHub Copilot en los IDEs de JetBrains), `gemini-cli`, `orca`, o `all-detected` |
| `--project [DIR]` | Config del proyecto (por defecto, el directorio actual) |
| `--global` | Config del usuario, para todos los proyectos. Es el valor por defecto si el cliente tiene un archivo global documentado; si no, el proyecto actual |
| `--print` | Muestra el fragmento y dónde va; no escribe nada |
| `--dry-run` | Muestra el diff; no escribe nada |
| `--instructions` | Además añade la sección de Astral al `AGENTS.md` del proyecto (`GEMINI.md` para Gemini CLI) |
| `--skills` | Además instala el skill `astral-testing` y el subagente `astral-tester` en `.claude/` (sólo Claude Code; con otro cliente avisa y remite a `--instructions`) |
| `--binary RUTA` | Registra ese `astral-mcp` en vez del que se está ejecutando |
| `--list` | Lista los clientes, sus archivos y si se detectan en esta máquina |

Comportamiento:

- **Ruta absoluta del binario**: se registra la del `astral-mcp` en ejecución
  (`std::env::current_exe`), p. ej. el sidecar de
  `Astral.app/Contents/MacOS/astral-mcp`. Avisa si es un build de `cargo`
  (`target/debug`), cuya ruta no sobrevive a otro checkout.
- **Fusión, no sobrescritura**: el resto del archivo se conserva. En JSON se
  parsea a mapas ordenados de valores crudos, así que las demás claves y
  servidores se reescriben byte a byte en su posición; sólo se reconstruye la
  entrada `astral` y se respetan las claves que el usuario le añadió (`env`,
  `timeout`, `disabled`, …). En TOML (Codex) se usa `toml_edit`, que conserva
  comentarios y formato.
- **Idempotente**: si la entrada ya está como debe, no se escribe nada ni se
  crea copia.
- **Copia de seguridad**: antes de cambiar un archivo existente se copia a
  `<archivo>.astral-backup-<AAAAMMDDTHHMMSSZ>` (UTC; `-N` si ya existe). La
  escritura es atómica (temporal + `rename` en el mismo directorio) y conserva
  los permisos. Si el archivo es un enlace simbólico (gestores de dotfiles) se
  escribe en su destino, sin romper el enlace.
- **Archivo mal formado**: error claro con línea y columna (y una pista si el
  JSON tiene comentarios, p. ej. un `mcp.json` JSONC), sin escribir nada. Con
  varios clientes, el fallo de uno no detiene a los demás; el código de salida
  es 1.
- **Sin secretos**: sólo se escribe la ruta del binario y `args: []`. El
  puente se autentica con Astral en tiempo de ejecución (token del socket
  local, ver `transport.rs`). El diff de `--dry-run` enmascara valores con
  aspecto de credencial de los demás servidores (`redact::redact_text`).
- `all-detected` es heurístico: un cliente se considera instalado si existe su
  carpeta de configuración o su comando está en el `PATH`.

Código: `crates/astral-mcp/src/setup/` (`clients.rs` tiene la tabla de abajo,
`jsonmerge.rs`, `tomlmerge.rs`, `fsops.rs`, `instructions.rs`). `main.rs` sólo
despacha el subcomando `setup`.

## Clientes

Verificado contra la documentación oficial el **2026-11-09**
(`clients::VERIFIED`). Cuando un cliente no documenta un archivo estable, o no
se pudo confirmar, `setup` imprime instrucciones en vez de adivinar una ruta.

| Cliente | Proyecto | Global | Formato | Soporte | Fuente |
|---|---|---|---|---|---|
| Claude Code | `.mcp.json` | — (imprime `claude mcp add --scope user astral -- <ruta>`) | JSON `mcpServers`, `"type": "stdio"` | Proyecto: escritura. Global: instrucciones | [code.claude.com/docs/en/mcp](https://code.claude.com/docs/en/mcp) |
| Codex (CLI e IDE) | `.codex/config.toml` (sólo proyectos de confianza) | `$CODEX_HOME/config.toml` (por defecto `~/.codex/config.toml`) | TOML `[mcp_servers.astral]` (`command`, `args`) | Escritura | [developers.openai.com/codex/mcp](https://developers.openai.com/codex/mcp) (redirige a learn.chatgpt.com/docs/extend/mcp) |
| VS Code / GitHub Copilot | `.vscode/mcp.json` | `$COPILOT_HOME/mcp-config.json` (por defecto `~/.copilot/mcp-config.json`, «Copilot Global») | Proyecto: JSON `servers` con `"type": "stdio"`. Global: JSON `mcpServers` (formato portable) | Escritura | [Referencia de configuración MCP](https://code.visualstudio.com/docs/agents/reference/mcp-configuration), [Add MCP servers](https://code.visualstudio.com/docs/agent-customization/mcp-servers) |
| Cursor | `.cursor/mcp.json` | `~/.cursor/mcp.json` | JSON `mcpServers` | Escritura | [cursor.com/docs/mcp](https://cursor.com/docs/mcp) |
| Windsurf | — (no tiene config de proyecto) | `~/.codeium/windsurf/mcp_config.json` | JSON `mcpServers` | Global: escritura. Proyecto: instrucciones | [Devin CLI: Configuration Import](https://docs.devin.ai/cli/reference/configuration/read-config-from), [tabla de descubrimiento de VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) |
| Antigravity (IDE, app y CLI) | `.agents/mcp_config.json` | `~/.gemini/config/mcp_config.json` | JSON `mcpServers` (`command`/`args` o `serverUrl`) | Escritura | [antigravity.google/docs/mcp](https://antigravity.google/docs/mcp) |
| Gemini CLI | `.gemini/settings.json` | `~/.gemini/settings.json` | JSON `mcpServers` dentro de los ajustes | Escritura | [docs/tools/mcp-server.md](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md), [docs/reference/configuration.md](https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md) |
| GitHub Copilot en JetBrains (IntelliJ, DataGrip, PyCharm…) | — (sólo archivo de usuario) | `~/.config/github-copilot/intellij/mcp.json` (Linux: `$XDG_CONFIG_HOME/github-copilot/intellij/mcp.json`; Windows: `%LOCALAPPDATA%\github-copilot\intellij\mcp.json`, ruta sin confirmar: no verificado en Windows) | JSON `servers` con `"type": "stdio"`; las entradas del propio IDE (`datagrip-*`, SSE) se conservan | Escritura (`--client copilot-jetbrains`; `copilot` sigue apuntando a VS Code) | [Extend Copilot Chat with MCP](https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/extend-copilot-chat-with-mcp) (pestaña JetBrains) |
| JetBrains (AI Assistant) | Ajustes del IDE | Ajustes del IDE | JSON `mcpServers` pegado en *Settings \| Tools \| AI Assistant \| Model Context Protocol (MCP) → Add* | Instrucciones (`--print`) | [jetbrains.com/help/ai-assistant/mcp.html](https://www.jetbrains.com/help/ai-assistant/mcp.html) |
| Orca | *Settings → Integrations → MCP* | ídem | UI; Orca reenvía los servidores a los agentes que lanza | Instrucciones; o configurar el agente que corre dentro de Orca | [onorca.dev/docs/cli/skills](https://www.onorca.dev/docs/cli/skills) |

Notas por cliente:

- **Claude Code**: `~/.claude.json` (ámbitos *user* y *local*) es el archivo de
  estado de Claude Code y lo reescribe cada sesión abierta; editarlo desde
  fuera puede perder cambios, por eso el ámbito global imprime el comando
  oficial. Los servidores de `.mcp.json` piden aprobación la primera vez.
- **VS Code**: la guía actual de VS Code etiqueta `.vscode/mcp.json` y el
  `mcp.json` del perfil como «deprecated» en el flujo guiado, aunque siguen
  funcionando y son los únicos con variables `${input:…}` y sandbox por
  servidor. El `.mcp.json` en la raíz del workspace (formato portable,
  compartido con Claude Code) requiere el ajuste experimental
  `chat.mcp.workspaceRootConfig.enabled`; `setup` no lo usa. El archivo
  global es el mismo que lee GitHub Copilot CLI. El `mcp.json` del perfil de
  usuario no se escribe (su ruta depende del SO y del perfil): `code
  --add-mcp` es la vía oficial.
- **Windsurf**: `docs.windsurf.com/windsurf/cascade/mcp` redirige ahora a la
  documentación de Devin Desktop (Cognition). La ruta se confirmó en dos
  fuentes secundarias oficiales (Devin CLI la importa; la tabla de
  descubrimiento de VS Code la lista). Los canales *next* / *insiders* usan
  `~/.codeium/windsurf-next/` y `~/.codeium/windsurf-insiders/`, no
  soportados por `setup`.
- **Antigravity**: rutas actuales `~/.gemini/config/mcp_config.json` y
  `<workspace>/.agents/mcp_config.json`. Instalaciones antiguas usaban
  `~/.gemini/antigravity/mcp_config.json` (sólo se usa para detectar).
- **Gemini CLI**: `settings.json` contiene todos los ajustes; la fusión
  conserva el resto. Comprobar con `/mcp` dentro de `gemini`.
- **JetBrains**: la página de Junie sobre MCP
  (`jetbrains.com/help/junie/model-context-protocol-mcp.html`) devuelve 404;
  la ruta de archivo de Junie no está verificada y no se escribe.
- **Orca** (stablyai/orca) es un entorno que ejecuta Claude Code, Codex, etc.
  en worktrees: lo más fiable es `astral-mcp setup --client claude-code
  --project <worktree>` (o el agente que se use).

## Instrucciones para agentes

### Plugin de Claude Code

`integrations/claude-code/` es un plugin de Claude Code (manifiesto en
`.claude-plugin/plugin.json`, icono, README) con una skill,
`astral-testing` (`skills/astral-testing/SKILL.md`): cuándo usar Astral,
cómo escribir, guardar y ejecutar pruebas (`test_save`, `test_run`,
`test_open_in_astral`), cómo leer informes y evidencias (`test_runs_list`,
`test_run_get`) y las reglas de credenciales (nunca pedir ni mostrar
secretos). El marketplace está en la raíz del repo
(`.claude-plugin/marketplace.json`):

```text
/plugin install astral --marketplace Perseusoft/astral
claude --plugin-dir ./integrations/claude-code     # para probarlo una sesión
```

Mientras el repositorio sea privado, el comando `/plugin install` sólo
funciona con acceso a él; el plugin aún no está distribuido.

El plugin no registra el servidor MCP (la ruta del binario es distinta en cada
máquina): eso lo hace `astral-mcp setup --client claude-code`. Ambos pasan
`claude plugin validate`. Formato según
[Plugins](https://code.claude.com/docs/en/plugins),
[Plugins reference](https://code.claude.com/docs/en/plugins-reference) y
[Skills](https://code.claude.com/docs/en/skills) (2026-11-09).

### Sección de `AGENTS.md`

`integrations/agents-md/ASTRAL.md` es la misma guía, más corta, para Codex,
Antigravity, Cursor y cualquier agente que lea `AGENTS.md` (Antigravity y
Cursor lo documentan; Gemini CLI lee `GEMINI.md` salvo que `context.fileName`
diga otra cosa). `astral-mcp setup --client X --instructions` la añade al
`AGENTS.md` del proyecto (o `GEMINI.md`) entre marcadores:

```markdown
<!-- astral:begin -->
<!-- Managed by `astral-mcp setup --instructions`: … -->
…
<!-- astral:end -->
```

Volver a ejecutarlo reemplaza el bloque (no lo duplica); si ya está igual no
escribe nada. Marcadores desbalanceados o repetidos son un error y el archivo
no se toca. El texto va embebido en el binario (`include_str!`) y un test
comprueba que las herramientas MCP principales que cita existen en el catálogo
(`policy::spec`).

### Skill y subagente de Claude Code (`--skills`)

Los mismos `integrations/claude-code/skills/astral-testing/SKILL.md` y
`integrations/claude-code/agents/astral-tester.md` del plugin van embebidos en
`astral-mcp` (`include_str!`, `setup/skills.rs`), así que se instalan sin
clonar el repositorio ni usar el plugin:

| Ámbito | Archivos |
|---|---|
| `--global` (usuario, por defecto para Claude Code) | `~/.claude/skills/astral-testing/SKILL.md` y `~/.claude/agents/astral-tester.md` |
| `--project [DIR]` | `<DIR>/.claude/skills/astral-testing/SKILL.md` y `<DIR>/.claude/agents/astral-tester.md` |

```bash
astral-mcp setup --client claude-code --global --skills
astral-mcp setup --client claude-code --project . --skills --dry-run
```

- **Marca de gestión**: tras el frontmatter (que sigue empezando en la línea 1)
  se añade el comentario `<!-- Managed by `astral-mcp setup --skills` (Astral): … -->`.
  Sólo un archivo con esa marca se reemplaza.
- **Estados**: `missing` (no existe), `installed` (igual que el embebido),
  `outdated` (con la marca pero distinto; también un conjunto a medias),
  `conflict` (la skill existe sin la marca: es del usuario).
- Un archivo del usuario nunca se sobrescribe. Es conflicto cualquier cosa en
  la ruta sin la marca: un archivo propio, un enlace simbólico roto, un FIFO
  u otro archivo no regular, o uno ilegible o que no es UTF-8 (no se abre ni
  falla el listado de clientes).
- **Regla de conflicto**: si el conflicto es el de la skill, el estado es
  `conflict` y no se instala nada (el subagente precarga `astral-testing` y no
  debe quedar sobre la skill de otra persona): el comando falla nombrando la
  ruta. Si sólo el subagente está en conflicto, el estado se calcula con la
  skill sola, se instala la skill y el subagente se deja intacto, con un aviso
  (`note` en la app). `skillsConflicts` (en `devmcp_client_targets`) lista las
  rutas absolutas en conflicto, siempre presente y a veces vacía.
- **Copias de seguridad**: antes de reemplazar un archivo gestionado se copia a
  `<.claude>/.astral-backups/<ruta relativa>.<UTC>` (p. ej.
  `~/.claude/.astral-backups/skills/astral-testing/SKILL.md.20261109T123456Z`),
  sin acumular nada dentro de `skills/` ni `agents/`; se conservan las 3 más
  recientes por archivo. Volver a ejecutarlo con todo al día no escribe nada.
  `--dry-run` muestra el diff y `--print` el contenido. Los archivos nuevos se
  crean con modo 0644.
- **Plugin y `--skills` a la vez**: el plugin de Claude Code trae la misma
  skill y subagente, así que usar ambos da dos copias. Usa uno u otro.
- **Ajustes de Astral**: en Ajustes → Desarrollador, la fila de Claude Code muestra
  el estado de "Skill y subagente" (instalado, desactualizado, falta,
  conflicto) y un botón que ejecuta el comando `devmcp_client_install_skills`
  (ámbito de usuario, `~/.claude`, sólo desde la ventana principal; sólo tras
  un clic). Probado con pruebas unitarias y con un HOME temporal; no verificado
  en Windows (`%USERPROFILE%\.claude`).

### Los agentes se enteran de lo nuevo (#167)

Las herramientas y las instrucciones del servidor MCP llegan en vivo al empezar
cada sesión; la skill, el subagente y la sección de `AGENTS.md` son copias en
disco y se quedan viejas al actualizar Astral. Tres mecanismos lo cubren:

- **Actualización automática** (`autoUpdateAgentFiles`, por defecto activada,
  Ajustes → Desarrollador). Al arrancar con una versión distinta de la anotada
  en `agent-files.json` (carpeta de datos de la app), Astral renueva, con copia
  de seguridad como arriba, los archivos que aún llevan su marca: `~/.claude`,
  los `.claude` de proyecto y los `AGENTS.md` / `GEMINI.md` donde
  `astral-mcp setup --skills` o `--instructions` escribió (esos comandos anotan
  el sitio en el mismo archivo). Nunca toca un archivo sin la marca, ni crea uno
  que falta. Si una escritura falla, la versión no se anota y se reintenta al
  siguiente arranque; con el ajuste apagado no se escribe nada ni se anota la
  versión. Código: `setup/registry.rs` y `devmcp/agent_files.rs`.
- **Novedades para el agente.** `crates/astral-mcp/whats-new.md` (inglés, a
  mano, una línea por herramienta o modo nuevo, como máximo 1200 bytes) se añade
  a las instrucciones del servidor como "New in <versión>", se lee como recurso
  `astral://whats-new` y como prompt `whats-new`. Su primera línea es la versión
  que lo trae; un test falla si es anterior a la del crate, así que al preparar
  una versión hay que reescribirlo.
- **Aviso de desactualizada.** Si hay un archivo gestionado desactualizado que
  Astral no actualiza (ajuste apagado o escritura fallida), las instrucciones
  que recibe ese cliente (Claude Code: skill y subagente; los demás:
  `AGENTS.md`) piden al agente que avise a la persona: Ajustes → Desarrollador o
  `astral-mcp setup --skills`.
- **Avisos a la persona** (esquina inferior izquierda): "Actualizamos la skill de
  Claude Code con las novedades de <versión>" tras una actualización
  automática, o "Archivos de agente desactualizados" con un botón Actualizar
  (`devmcp_agent_files_update`) cuando algo sigue viejo. Comandos:
  `devmcp_agent_files_status` y `devmcp_agent_files_update`, sólo desde la
  ventana principal.

Probado con pruebas unitarias bajo un HOME temporal y con un servidor MCP real
con un host de prueba (`tests/session.rs`); no verificado en Windows.

### Colecciones, entornos protegidos, viewports y layout

Las dos guías describen, sin reservas de versión, lo que entregaron #36 y #37
(en 0.2.0) y los viewports y el validador de layout (#39), con estos nombres:

- `.astral/config.json`: `collections`, `envs.<n>.protected`; cabecera de
  prueba `readOnly` (en un env protegido sólo corren pruebas `readOnly`).
- MCP: `collections_list`, `collection_run`, `test_history`.
- CLI: `astral-test run --env <n> --collection <n> --reporter json|junit`.
- Viewports y layout (#39): `viewports` y `layoutCheck` en config, cabecera o
  colección; `astral.expect.layout` (alias `astral.assertLayout`); MCP
  `layout_check`. Ver [Astral_Tests.md](Astral_Tests.md#viewports-y-validador-de-layout-39).

Si cambian esos nombres, hay que actualizar
`integrations/agents-md/ASTRAL.md`, la skill y esta sección.

## Extensión de VS Code / Open VSX (P2)

> **Estado: implementada, no publicada.** Ningún workflow la publica; los
> `pnpm publish:*` de abajo son manuales. Hasta entonces se instala desde el
> `.vsix` que genera `pnpm package`.

Código: `integrations/vscode/` (paquete `astral-tests` del workspace pnpm,
publisher `perseusoft`). Una sola extensión para VS Code y para los editores
que instalan desde Open VSX (Cursor, Windsurf, Antigravity, VSCodium…):
`engines.vscode` es `^1.85.0` y lo más nuevo (la API de MCP) se detecta en
tiempo de ejecución. Sin dependencias en tiempo de ejecución: un único
`dist/extension.js` generado con esbuild.

### Qué hace

| Pieza | Cómo |
|---|---|
| Explorador de pruebas | API de Testing. Cada carpeta con `.astral/config.json` es un proyecto; debajo, sus colecciones (en su orden de ejecución) y las pruebas que no están en ninguna bajo *Ungrouped* (*Sin colección*). Una prueba en dos colecciones aparece en ambas. El árbol sale de `astral-test list --json` y se refresca con *watchers* sobre `config.json` y `.astral/tests/*.astral.js`. Los archivos de prueba inválidos y los avisos de configuración se muestran como error del nodo. |
| Perfiles | **Run** (motor del ajuste `astral.engine`) y **Run with screenshots** (`--engine cdp`). Lanzan `astral-test run <proyecto> --reporter json --out <carpeta>` y traducen el NDJSON: `test_start` → *started*, `step_end` → una línea por paso en la salida de la prueba (situada en su `astral.step`), `test_end` → *passed* / *failed* / *errored* / *skipped* con su duración. Un proyecto entero → sin filtro; una colección → `--collection`; pruebas sueltas → `--test` repetido. |
| Fallos | Un `TestMessage` con `expected`/`actual` como diff cuando el fallo los trae, situado en el `astral.expect.<x>(` del paso que falló (o en la línea que nombra el objetivo de la acción, o en el `astral.step`), más un segundo mensaje con el paso, la expectativa, el objetivo, la URL y el título, la pista, las peticiones fallidas, los errores (Error Inbox), la consola, el extracto del DOM y las rutas de captura / árbol / informe. Todo ese texto viene de la página y de la prueba: se muestra como Markdown no confiable (sin enlaces de comando ni HTML, escapado). |
| Omitidas | `skipped` con el motivo del CLI (`skipReason`, el rechazo del entorno protegido) en la salida de la prueba. `failure.kind: "stopped"` (cancelar) también es *skipped*. `error` (config, motor) es *errored*, no *failed*. Si el proceso muere sin `run_end`, las pendientes se marcan *errored* con el final de su stderr. |
| Entorno | Barra de estado: el entorno del proyecto del archivo activo (con un candado y fondo de aviso si es protegido). Al pulsarlo: «El entorno de cada prueba» (sin `--env`) o uno de `config.json`, los protegidos con candado. Se guarda por proyecto en el estado del workspace; si no se eligió, `astral.defaultEnv`. |
| Entornos protegidos (#36) | La extensión ejecuta con `astral-test`, así que vale su regla: confía en la cabecera (`readOnly` aprobada con `readOnlyApproved` o `author: human`), no en la aprobación de la app (ver [Astral_Tests.md](Astral_Tests.md#readonly)). Una prueba sin `readOnly` **nunca** se envía a un entorno protegido: se marca *skipped* con el mismo texto de rechazo que el CLI y, si no queda nada que ejecutar, no se arranca el navegador. Si van a correr pruebas `readOnly` en un entorno protegido, antes aparece un diálogo modal que las enumera. En una colección o en «todas» el CLI informa él mismo de las omitidas. La protección se resuelve igual que el CLI: entorno con nombre o URL con el origen de uno protegido. |
| CodeLens | En `.astral/tests/*.astral.js` (línea de la cabecera): **▶ Run** (la misma ejecución que el explorador, con notificación cancelable) y **▶ Open in Astral**. |
| Open in Astral | No hay *deep link* para pruebas en la app. Se usa lo que ya existe para los agentes: la extensión arranca `astral-mcp` (stdio), hace el *handshake* MCP anunciando `roots` (contesta `roots/list` con la raíz del proyecto) y llama a la herramienta `test_open_in_astral({id, project, env})`. Astral abre su panel de pruebas con la prueba cargada y en pausa; no se ejecuta nada hasta que el usuario pulsa Play. Requiere la app abierta con Developer → MCP y el grupo de pruebas activo; si no, se muestra el error del puente. |
| Informe | **Astral: Open Report** abre el `report.html` de la última ejecución de la prueba (de esta sesión o el que haya en la carpeta de resultados) en un *webview*: `localResourceRoots` = la carpeta de esa prueba, CSP propia (`default-src 'none'`, imágenes y vídeo sólo del *webview*, estilos *inline*, scripts sólo con *nonce*, sin red, sin formularios). Los enlaces del informe (árbol `.dom.txt`, capturas) se abren como archivos sólo si están dentro de esa carpeta. **Open Report in Browser** lo pasa al navegador por defecto. |
| MCP | En VS Code ≥ 1.101 con `vscode.lm.registerMcpServerDefinitionProvider` y `McpStdioServerDefinition` disponibles (se comprueban versión **y** funciones), registra el servidor «Astral» (`astral-mcp` sin argumentos ni variables: el puente se autentica con el token del socket local). Si no, **Astral: Set Up MCP for This Workspace** ejecuta `astral-mcp setup --client <vscode\|cursor\|windsurf\|antigravity> --project <carpeta>` según `vscode.env.appName`. |
| Doctor | **Astral: Run Doctor** ejecuta `astral-test doctor <proyecto>` y lo muestra en la salida «Astral». Si falta un binario, el error dice dónde se buscó y cómo instalarlo, con botones a los ajustes y a la guía. |

### Ajustes

| Ajuste | Por defecto | |
|---|---|---|
| `astral.testBinary` | vacío | Ruta de `astral-test` (ámbito `machine`: sólo en los ajustes de usuario; un workspace no puede elegir el binario). Vacío: `PATH`, `~/.cargo/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (un editor lanzado desde el Dock no hereda el `PATH` del terminal) |
| `astral.mcpBinary` | vacío | Ruta de `astral-mcp` (ámbito `machine`, igual que la anterior). Vacío: lo anterior y la copia de la app (`/Applications/Astral.app/Contents/MacOS/astral-mcp`, `~/Applications/…`; en Windows `%LOCALAPPDATA%\Astral`, sin verificar) |
| `astral.engine` | `auto` | `auto` (lo que decida el CLI), `lite` o `cdp` para **Run** |
| `astral.defaultEnv` | vacío | Entorno cuando no se ha elegido ninguno en la barra de estado |

### Secretos

Los argumentos son sólo rutas, ids de prueba y nombres de entorno
(`buildRunArgs`, con test). Las credenciales llegan a `astral-test` como en un
terminal: variables `ASTRAL_TEST_*` heredadas del entorno del editor o
`.astral/secrets.local.json`. La extensión registra la línea de órdenes en la
salida «Astral», nunca el entorno; los eventos del CLI ya vienen redactados.

### Resultados

`--out` es `<almacenamiento del workspace>/runs/<proyecto>-<hash>`: fuera del
repositorio, una carpeta por prueba que la siguiente ejecución de esa prueba
sustituye (regla del CLI: sólo si contiene un `report.json`).

### Desarrollo y empaquetado

```bash
pnpm install --filter ./integrations/vscode
cd integrations/vscode
pnpm build        # dist/extension.js
pnpm test         # vitest: NDJSON → resultados, descubrimiento, entornos, plan, ubicación, informe, binarios, cliente MCP, l10n
pnpm type-check
pnpm package      # astral-tests.vsix (vsce --no-dependencies); no publica nada
# Publicar (sólo mantenedores, con los tokens del publisher perseusoft):
pnpm publish:vsce # Visual Studio Marketplace (VSCE_PAT)
pnpm publish:ovsx # Open VSX (OVSX_PAT)
```

Las cadenas de la interfaz están en inglés; las traducciones al español están
en `package.nls.es.json` (contribuciones) y `l10n/bundle.l10n.es.json`
(`vscode.l10n.t`). Un test comprueba que no falte ninguna y que coincidan los
marcadores `{0}`.

Las pruebas unitarias cubren la capa sin `vscode` (`src/cli`, `src/model`,
`src/mcp/client.ts`) usando como *fixtures* el NDJSON real de `astral-test`
contra DevLab (`test/fixtures/devlab-*.ndjson`). No hay test de integración
con `@vscode/test-electron`: necesita descargar una build de VS Code (en
macOS además abre una ventana; no es headless).

### Verificación (DevLab en :4555, Chrome 156, binario release)

La capa de ejecución de la extensión (los mismos módulos que usa el
controlador, con un *sink* que imprime en lugar de `vscode.TestRun`) contra el
fixture `crates/astral-test/fixtures/devlab-ci` con `--engine cdp`:

- Proyecto entero: 4 *passed*, 2 *failed* a propósito; `checkout-no-errors`
  situado en `checkout-no-errors.astral.js:6` (`expect.noErrors`), con la
  petición `POST /api/checkout → 500` y el `TypeError`; `wrong-greeting` como
  diff `Hi, Nobody` / `"Hi, Demo User", …` en `wrong-greeting.astral.js:11`
  (`expect.text`). Cero líneas NDJSON no reconocidas, 6 informes.
- `prodlike` (protegido), colección `smoke` + `checkout-no-errors` por id:
  `checkout-no-errors` no se envía (rechazo local), se pide confirmación para
  `account-requires-login` (readOnly), que pasa; las otras tres, *skipped* con
  el rechazo del CLI.
- `astral-mcp`: *handshake* y `tools/list` con la app abierta lista
  `test_open_in_astral` (no se llamó para no tocar la app en uso).
- El `.vsix` se instala en Cursor 3.21 (VS Code 1.128) con un perfil aislado.

### Pendiente

- Selector de colección en la barra de estado (el ticket lo menciona; hoy se
  elige la colección en el árbol).
- Probar a mano en VS Code ≥ 1.101 el registro MCP y la vista del informe (no
  hay VS Code instalado en la máquina donde se hizo).
- La ruta de `astral-mcp` de la app en Windows y Linux.
- Publicar en los dos *marketplaces* (cuentas y tokens del publisher).
