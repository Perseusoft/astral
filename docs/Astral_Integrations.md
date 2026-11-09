# Integraciones con editores y agentes (#38)

Astral expone sus herramientas de navegación y de pruebas por MCP
(`crates/astral-mcp`, ver `docs/Astral_Tests.md`). Este documento cubre cómo
llega ese servidor a cada cliente MCP (Claude Code, Codex, VS Code, …) y qué
instrucciones reciben los agentes para usarlo bien.

Fase P1 del ticket: `astral-mcp setup`, el plugin de Claude Code y la sección
de `AGENTS.md`. P2 (extensión de VS Code / Open VSX) y P3 (plugin de
JetBrains) vendrán después.

## `astral-mcp setup`

```bash
astral-mcp setup --client <cliente>[,<cliente>…] [--project [DIR] | --global] \
                 [--print] [--dry-run] [--instructions] [--binary RUTA]
astral-mcp setup --client all-detected --dry-run
astral-mcp setup --list
```

| Opción | Efecto |
|---|---|
| `--client` | `claude-code`, `codex`, `vscode` (VS Code y el modo agente de GitHub Copilot), `cursor`, `windsurf`, `antigravity`, `jetbrains`, `gemini-cli`, `orca`, o `all-detected` |
| `--project [DIR]` | Config del proyecto (por defecto, el directorio actual) |
| `--global` | Config del usuario, para todos los proyectos. Es el valor por defecto si el cliente tiene un archivo global documentado; si no, el proyecto actual |
| `--print` | Muestra el fragmento y dónde va; no escribe nada |
| `--dry-run` | Muestra el diff; no escribe nada |
| `--instructions` | Además añade la sección de Astral al `AGENTS.md` del proyecto (`GEMINI.md` para Gemini CLI) |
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

### Lo que está en curso

Las dos guías ya describen, marcado como **requiere Astral ≥ próxima versión**,
lo que llega con #36 y #37, con estos nombres:

- `.astral/config.json`: `collections`, `envs.<n>.protected`; cabecera de
  prueba `readOnly` (en un env protegido sólo corren pruebas `readOnly`).
- MCP: `collections_list`, `collection_run`, `test_history`.
- CLI: `astral-test run --env <n> --collection <n> --reporter json|junit`.

Si al cerrar #36/#37 cambian esos nombres, hay que actualizar
`integrations/agents-md/ASTRAL.md`, la skill y esta sección.
