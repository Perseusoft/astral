# astral-test: ejecutor de pruebas sin la app (#37)

`astral-test` ejecuta las **pruebas guardadas** de un proyecto
(`.astral/tests/*.astral.js`, ver [Astral_Tests.md](Astral_Tests.md)) en modo
headless, sin abrir Astral y **sin incluir ni descargar ningún navegador**. Está
pensado para dos usuarios:

1. **Un agente de IA** que corre las pruebas en su bucle de trabajo: arranque
   rápido, resultados deterministas y una salida NDJSON que dice exactamente
   qué paso falló, qué se esperaba, qué pasó, en qué URL, con un fragmento del
   DOM alrededor del elemento y los errores de consola.
2. **CI** (GitHub Actions, GitLab): códigos de salida estables, `junit.xml`,
   `report.json` y `report.html` por prueba.

Código: `crates/astral-test` (binario `astral-test`). La ejecución de los
scripts, la evidencia, la redacción y los informes son los de `astral-mcp`,
sin duplicar (ver [Arquitectura](#arquitectura-la-costura)).

## Instalación

### Binario publicado (desde 0.2.1)

Cada release sube `astral-test` para macOS (Apple Silicon e Intel), Linux x64
y Windows x64 a `downloads.astrallab.dev` (formato y rutas en
[RELEASE.md](../RELEASE.md#astral-test-en-r2)). El binario va en la raíz del
archivo:

| Plataforma | Archivo estable (siempre la última versión) |
|---|---|
| macOS Apple Silicon | `astral-test/latest/astral-test-aarch64-apple-darwin.tar.gz` |
| macOS Intel | `astral-test/latest/astral-test-x86_64-apple-darwin.tar.gz` |
| Linux x64 (glibc ≥ 2.35) | `astral-test/latest/astral-test-x86_64-unknown-linux-gnu.tar.gz` |
| Windows x64 (opcional, ver abajo) | `astral-test/latest/astral-test-x86_64-pc-windows-msvc.zip` |

Windows aún no está verificado (#34): una release puede salir sin el binario
de Windows. En ese caso `astral-test/latest.json` no tiene `windows_x64` y el
archivo estable de Windows no existe (404); compilar desde el repo.

```bash
# Linux / macOS
BASE=https://downloads.astrallab.dev/astral-test/latest
curl -fsSLO "$BASE/astral-test-x86_64-unknown-linux-gnu.tar.gz"
curl -fsSL "$BASE/SHA256SUMS" | grep x86_64-unknown-linux-gnu | sha256sum -c -   # macOS: shasum -a 256 -c -
tar xzf astral-test-x86_64-unknown-linux-gnu.tar.gz && ./astral-test --version
```

```powershell
# Windows
$base = "https://downloads.astrallab.dev/astral-test/latest"
Invoke-WebRequest "$base/astral-test-x86_64-pc-windows-msvc.zip" -OutFile astral-test.zip
Expand-Archive astral-test.zip -DestinationPath . ; .\astral-test.exe --version
```

Para fijar una versión, usar `astral-test/<versión>/astral-test-<versión>-<triple>.…`
(nombres y sumas en `astral-test/latest.json`, campos `base_url` y
`assets.<plataforma>.file` / `sha256`). En macOS, un archivo bajado con el
navegador lleva cuarentena: `xattr -d com.apple.quarantine ./astral-test`
(con `curl` no hace falta). Hasta que la release v0.2.1 esté subida, estas URL
dan 404: usar la instalación desde el repo.

### Desde el repo

```bash
# Rust estable
cargo install --path crates/astral-test
# o sin instalar
cargo build --release -p astral-test && ./target/release/astral-test --help
```

Un único binario (~13 MB en release en macOS arm64). Necesita **un motor ya
instalado** en la máquina:

| Motor | Qué buscar | Cómo se encuentra |
|---|---|---|
| `lite` | [Lightpanda](https://lightpanda.io) | `$ASTRAL_LIGHTPANDA`, o `lightpanda` en el `PATH` |
| `cdp` | Google Chrome, Chromium o Microsoft Edge | `$ASTRAL_CHROME`, las rutas habituales de cada SO, o en el `PATH` (`google-chrome`, `chromium`, `microsoft-edge`…) |
| `cdp` | Cualquier navegador ya arrancado con DevTools | `--cdp-url ws://host:puerto/devtools/browser/…` o `http://host:puerto` |

`astral-test doctor` dice qué encontró y qué usaría.

## CLI

```text
astral-test run [RUTA=.] [--env NOMBRE] [--test ID]... [--collection ID]
                [--engine lite|cdp] [--cdp-url ws://…|http://…]
                [--reporter pretty|json|junit]... [--out DIR=astral-test-results]
                [--timeout-ms N=120000] [--bail] [--allow-fetch] [--allow-upload] [--allow-stream-send] [--record off|steps|actions|video]
                [--lang en,pl]
                [--guide-export azure-devops-wiki|docx|html --guide-export-dir DIR
                 [--guide-wiki-path RUTA] [--guide-export-title TÍTULO]
                 [--guide-export-overwrite]]
astral-test list [RUTA=.] [--json]
astral-test doctor [RUTA=.] [--engine lite|cdp] [--cdp-url …] [--probe] [--json]
```

- `RUTA`: el proyecto o cualquier carpeta dentro (se busca hacia arriba la
  primera con `.astral/`).
- `--test` (repetible) o `--collection` (de `.astral/config.json`, #36); sin
  ninguno, todas las pruebas ordenadas por id. Una colección conserva su orden.
- `--env`: un entorno de `config.json` o una URL http(s). Sin él, cada prueba
  usa su `env`, si no su `baseUrl`, si no `defaultEnv` (igual que `test_run`).
  En una colección todas usan el entorno de la colección (`--env` o
  `defaultEnv`), como en la app.
- `--reporter` (repetible): `pretty` por defecto. Con `json` en stdout,
  `pretty` pasa a stderr.
- `--record`: la evidencia por prueba (`steps` por defecto: una captura por
  paso; `off` es lo más rápido; `actions` una por acción; `video` en `cdp`).
- `--bail`: tras el primer fallo, el resto se informa como `skipped`.
- `--allow-fetch`: deja que las pruebas usen `astral.fetch` (peticiones con la sesión de la página, también `POST`/`DELETE`). Apagado por defecto: sin la opción, `astral.fetch` falla con «the page_fetch tool is turned off by the user».
- `--allow-upload`: deja que las pruebas usen `astral.upload` (poner archivos de la carpeta del proyecto en un `<input type=file>`: nada oculto, nada que cubra el `.gitignore`, 25 MB por archivo). Apagado por defecto: sin la opción, `astral.upload` falla con «the upload tool is turned off by the user». Ver [Astral_Developer.md](Astral_Developer.md#3d-subir-archivos-a-la-página-upload-151).
- `--allow-stream-send`: deja que las pruebas usen `astral.streams.send` (enviar un mensaje por un WebSocket que abrió la página, como si lo enviara ella; cada envío queda con `initiator: "agent"` en la lista de mensajes y en el informe). Apagado por defecto: sin la opción, falla con «the stream_send tool is turned off by the user». Rechazado en entornos protegidos. Con Chrome, `astral-test` además lee los WebSockets que abre un Worker (`Network.webSocket*`). Ver [Astral_Developer.md](Astral_Developer.md#3g-conexiones-en-streaming-websocket-sse-y-fetch-en-streaming-161).
- `--lang CÓDIGO` (repetible o separado por comas: `--lang en,pl`; admitidos
  `en`, `es`, `pl`): cada prueba se ejecuta una vez por idioma, **sin modelo**, con
  su guía en ese idioma (rótulos y verbos de la tabla del idioma, más el título,
  la presentación y los títulos de paso de `<id>.guide.json` junto a la prueba) y
  el idioma del navegador puesto en él cuando el motor puede (`cdp`; en `lite` el
  informe avisa `locale not applied on this engine`). Los textos que falten se
  listan **todos** antes de abrir el navegador (salida 2, sin respaldo a inglés).
  Con más de un idioma, los artefactos van a `<out>/<idioma>/<id>/` y
  `--guide-export-dir DIR` a `DIR/<idioma>/` (una exportación por idioma); con uno,
  la disposición de siempre. Con `--record video`, una guía con idioma añade
  `subtitles.vtt`, `subtitles.srt` y, si `ffmpeg` está en el `PATH`, `guide.mp4`
  (si falta: aviso en la consola y en el informe, mismo código de salida). Los
  eventos `test_start`, `test_end`, `step_start` y `step_end` llevan `lang`, y
  JUnit añade `[<idioma>]` al nombre sólo con más de un idioma. `--lang`
  también repite las pruebas que no son de guía; con varios idiomas, un id de
  prueba `en`/`es`/`pl` se rechaza. Con `names` en el archivo, una prueba no se ejecuta con idioma en un
  entorno protegido (por nombre o por origen) en ningún modo de confianza: usa
  ids estables (`data-testid`) allí. Formato del archivo y flujo completo en
  [Astral_Tests.md](Astral_Tests.md#guías-en-varios-idiomas-96).
- `--guide-export azure-devops-wiki` con `--guide-export-dir DIR` (obligatorio):
  al terminar todas las pruebas, exporta cada una que produjo una guía
  (`astral.test(…, {guide})`), en orden de ejecución, como carpeta de wiki de
  Azure DevOps (páginas, `.attachments/`, `.order`; ver
  [Astral_Tests.md](Astral_Tests.md#exportar-una-guía-a-azure-devops-wiki)).
  Lo mejor es que `DIR` sea el checkout del repo de la wiki, para que `.order`
  se fusione; copiar una exportación nueva sobre la raíz de la wiki reemplaza su
  `.order`. `--guide-wiki-path "Guías/Alta"` las cuelga de esas páginas padre;
  `--guide-export-overwrite` permite reemplazar archivos existentes (sin él,
  un conflicto no escribe nada). Las pruebas sin guía se omiten con un aviso en
  stderr. De una prueba con varios `viewports` sólo se exporta la guía del
  primero (lo demás se avisa), porque comparten título. Las capturas de la guía
  necesitan el motor `cdp`; los pasos que teclearon un secreto se exportan sin
  capturas. Si la exportación falla, el motivo va a `run_end.error`
  (`kind: "export"`, añadido al mensaje de otro error si lo hay) y la salida es
  **2** si el destino se rechaza (archivo existente, enlace simbólico, nombre
  reservado) o **1** si falló la lectura o escritura (se borra lo que creó).
  Sólo un archivo existente sugiere `--guide-export-overwrite`.
- `--guide-export docx` o `html` (con `--guide-export-dir DIR`): en lugar de una
  carpeta de wiki, escribe **un solo archivo** `DIR/<Título>.docx` (documento
  Word con las capturas incrustadas, para SharePoint, OneDrive o Teams) o
  `DIR/<Título>.html` (página autocontenida con un botón Copy para pegar en
  Microsoft Loop, Notion o Confluence) con todas las guías, en orden de
  ejecución. `--guide-export-title` fija el título y el nombre del archivo, hasta 200
  caracteres (por defecto: el título de la guía si sólo hay una, si no
  `Guides`); un título imposible (`README`, vacío…) falla antes de ejecutar nada
  (salida 2); un archivo del mismo nombre que no escribió este export (sin su
  marca) no se reemplaza ni con `--guide-export-overwrite`;
  `--guide-wiki-path` no aplica a estos formatos ni `--guide-export-title` a la
  wiki (uso erróneo, salida 2). Resto de reglas (sobrescritura, enlaces
  simbólicos, secretos, salida 1/2) como arriba; detalle en
  [Astral_Tests.md](Astral_Tests.md#word-docx-y-html-para-pegar-html).
- Ctrl-C detiene la prueba en curso (su informe queda marcado como detenido) y
  salta el resto.

### Códigos de salida

| Código | Significado |
|---|---|
| 0 | Todas las pruebas seleccionadas pasaron (las `skipped` no fallan) |
| 1 | Al menos una prueba falló (la app no hizo lo que la prueba espera), o `--guide-export` no pudo leer o escribir su carpeta |
| 2 | Uso o configuración: argumentos, proyecto, `config.json`, prueba o entorno desconocidos, credencial no resoluble, prueba pedida con `--test` en un entorno protegido sin `readOnly`, destino de `--guide-export` rechazado |
| 3 | Motor: ningún navegador encontrado, no arranca, no responde o murió |

Si hay varios, gana el más grave: 3 > 2 > 1.

### Entornos protegidos y colecciones (#36)

Se usan las funciones de `astral_mcp` (`load_config_checked`,
`collections::plan`, `check_protected`), con las mismas reglas y mensajes que
la app:

- En un entorno `protected` (o una URL con su mismo origen) sólo corren las
  pruebas con `"readOnly": true` en su cabecera y aprobadas en ella
  (`readOnlyApproved: true` o `author: "human"`).
- A diferencia de la app y de MCP, `astral-test` **confía en la cabecera**: no
  usa el archivo de aprobaciones de la app (`readonly-approvals.json`), que no
  existe en CI. En CI el repositorio es la fuente de verdad, así que un cambio
  bajo `.astral/` (una prueba, su cabecera o `config.json`) necesita revisión de
  código.
- En una colección o en una ejecución de todas, las demás se informan
  `skipped` con el rechazo como motivo (NDJSON `skipReason`, JUnit
  `<skipped message="…">`).
- Una prueba pedida por nombre con `--test` se rechaza: `status: "error"`,
  `failure.kind: "config"`, salida 2.

### Viewports y layout (#39)

Si una prueba o la colección declara `viewports` (presets `mobile`, `tablet`,
`desktop` o tamaños custom; ver [Astral_Tests.md](Astral_Tests.md#viewports-y-validador-de-layout-39)),
el ejecutor corre la **matriz prueba × viewport**: cada prueba en cada uno de
sus viewports, en un contexto de navegador nuevo, antes de pasar a la
siguiente. Los `viewports` de la colección (`--collection`) mandan sobre los
de cada prueba. Un viewport inválido es un error de uso (salida 2) antes de
arrancar el navegador. Sin viewports, nada cambia.

- **`cdp`**: emulación completa (`Emulation.setDeviceMetricsOverride` con
  tamaño, DPR y `mobile`, `Emulation.setTouchEmulationEnabled`,
  `Emulation.setUserAgentOverride`) en cuanto se abre la pestaña, y la página
  se recarga para que su primer documento ya la vea.
- **`lite`**: lo que Lightpanda no acepte queda `notEmulated` en
  `viewport.emulation` (no hace fallar la prueba). Lightpanda no maqueta: los
  chequeos de layout quedan `skipped` con su motivo y una celda que por lo
  demás pasaría se informa `skipped` («layout not checked at …»), nunca
  `passed`.

`layoutCheck: true` (cabecera, `tests.<id>` o colección) añade al final de
cada celda un paso `Layout check [<viewport>]`; `astral.expect.layout()` hace
lo mismo dentro de un paso. Los errores hacen fallar la prueba
(`failure.kind: "assertion"`, `assertion: "layout: …"`, `actual` con regla y
selector de cada error); los detalles van en `test_end.layout`.

## Credenciales en CI

Las referencias de `config.json` se resuelven igual que en la app, **excepto
el llavero**:

| Referencia | En `astral-test` |
|---|---|
| `{ "env": "ASTRAL_TEST_…" }` | La variable de entorno del proceso (en CI, un *secret*) |
| `{ "local": "<clave>" }` | `.astral/secrets.local.json` (debe estar en `.gitignore`; `doctor` lo comprueba) |
| `{ "keychain": "<id>" }` | **No disponible**: el llavero es de la app. La prueba falla con `failure.kind: "config"` y un mensaje que dice qué poner (`{"env": "ASTRAL_TEST_<CREDENCIAL>_<CAMPO>"}`); `test_end.warnings` y `doctor` lo avisan antes |

Los valores nunca aparecen en la salida: `astral-mcp` enmascara lo tecleado en
los informes, y el ejecutor además enmascara **todos** los secretos que el
proyecto resuelve en esa máquina en todo lo que escribe él (eventos, extracto
del DOM, `final.dom.txt`), aunque la página los muestre como texto.

## Salida para agentes: NDJSON (`--reporter json`)

Un objeto JSON por línea en stdout, con `flush` en cada línea. Todas llevan
`type`, `schemaVersion` (hoy `1`) y `ts` (ms epoch). Orden:

```text
run_start
  test_start                (por prueba)
    step_start / step_end   (por astral.step, en vivo)
  test_end                  (estado, pasos, fallo, artefactos)
run_end                     (siempre la última línea, también tras un error de uso o de motor)
```

Cambios aditivos mantienen `schemaVersion`; renombrar o quitar un campo lo sube.
Los viewports (#39) fueron aditivos: `schemaVersion` sigue en `1`. Con una
matriz, cada celda prueba × viewport es su propio `test_start` … `test_end`
(`index`/`total` cuentan celdas prueba × viewport × idioma) y lleva `viewport`.
Con `--lang` (#96) todos los eventos de prueba y de paso llevan además `lang`
(aditivo: `schemaVersion` sigue en `1`).

| Evento | Campos |
|---|---|
| `run_start` | `runner {name, version}`, `project {root, name}`, `env? {name, baseUrl, protected}`, `engine {kind, product, launched, binary?, startMs, screenshots}`, `tests [ids]`, `out` |
| `test_start` | `testId`, `name`, `file`, `ticket?`, `index` (1…), `total`, `viewport? {name, width, height, dpr, touch, userAgent?}`, `lang?` |
| `step_start` | `testId`, `step` (1…), `name`, `viewport?` (nombre), `lang?` |
| `step_end` | `testId`, `step`, `name`, `status` (`passed`\|`failed`), `durationMs`, `error?`, `viewport?` (nombre), `lang?` |
| `test_end` | `testId`, `name`, `status` (`passed`\|`failed`\|`skipped`\|`error`), `durationMs`, `steps [{step, name, status, durationMs, error?}]`, `failure?`, `skipReason?`, `reportDir?`, `reportJson?`, `reportHtml?`, `warnings []`, `lang?`, `viewport? {…, emulation {size, dpr, touch, userAgent?: emulated\|resized\|notEmulated, measured? {width, height, dpr}, notes}}`, `layout? [{status: passed\|failed\|skipped, viewport, reason?, rules, errors, warnings, total, truncated, findings [{rule, severity, selector, rect {x,y,w,h}, viewport, message, fix, related?, text?}], measured?, url?, screenshot?, step}]` |
| `run_end` | `status` (`passed`\|`failed`\|`error`), `exitCode`, `totals {tests, passed, failed, skipped, errors}`, `durationMs`, `out?`, `junit?`, `error? {kind: usage\|config\|engine, message, hint?}` |

`failed` es un veredicto sobre la app; `error` significa que la prueba no se
pudo ejecutar tal como está (configuración, motor, detenida).

**`failure`** (todo redactado):

| Campo | Qué es |
|---|---|
| `kind` | `assertion` \| `action` \| `script` \| `timeout` \| `config` \| `engine` \| `stopped` |
| `message` | Por qué, en una línea |
| `step`, `stepName` | El paso que falló |
| `assertion`, `expected`, `actual` | La expectativa (`url: URL contains "/account"`), lo esperado y lo obtenido (para `expect.url` sin `actual`, la URL de la página) |
| `target` | El elemento de la acción que falló (`button "Pay"`) |
| `url`, `title` | Dónde estaba la pestaña (URL del navegador, no la que dice la página) |
| `domExcerpt` | ~17 líneas del árbol de accesibilidad alrededor del objetivo (o del valor `actual`), marcando con `>` la línea encontrada; si no está, la parte de arriba |
| `console`, `errors`, `failingRequests` | Errores/avisos de consola, grupos del Error Inbox y peticiones fallidas del paso |
| `screenshot`, `domSnapshot` | Captura del fallo (`cdp`) y árbol completo (`*.dom.txt`) |
| `hint` | Qué hacer, cuando el ejecutor lo sabe (p. ej. credencial en el llavero) |

Ejemplo real (DevLab, el botón «Pay» devuelve 500 y lanza un `TypeError`):

```json
{"schemaVersion":1,"ts":1794225124329,"type":"test_end","testId":"checkout-no-errors","status":"failed","durationMs":3474,
 "failure":{"kind":"assertion","message":"no new errors","step":2,"stepName":"Pay","assertion":"noErrors: no new errors",
  "actual":"exception ×1 Uncaught TypeError: Cannot read properties of undefined (reading 'total'); http ×1 POST /api/checkout → 500 Internal Server Error",
  "target":"button \"Pay\"","url":"http://127.0.0.1:4555/",
  "domExcerpt":"…\n>         - button \"Pay\" [focused] [ref=e1]\n          - button \"View profile\" [ref=e43]\n…",
  "failingRequests":[{"method":"POST","url":"http://127.0.0.1:4555/api/checkout","status":500}], "…": "…"}}
```

`astral-test list --json` y `astral-test doctor --json` devuelven un único
documento JSON con `schemaVersion`.

## Artefactos (`--out`)

```text
astral-test-results/
  junit.xml                    (--reporter junit)
  <testId>/report.json         el mismo modelo que en la app (#31/#32)
  <testId>/report.html
  <testId>/NN-stepK-….png      capturas (cdp)  |  NN-stepK-….dom.txt (lite)
  <testId>/final.dom.txt       árbol completo al fallar
  <testId>@<viewport>/…        lo mismo, por celda, cuando la prueba corre en viewports (#39);
                               NN-stepK-layout-<viewport>.png es la captura con los hallazgos recuadrados
```

Una carpeta `<testId>` de una ejecución anterior se sustituye sólo si contiene
un `report.json` (nunca se borra otra cosa).

En JUnit cada celda es un `<testcase>` con el viewport como sufijo del nombre
(`home: Home [mobile]`) y, en `<system-out>`, el viewport con cómo se aplicó y
el resumen de cada chequeo de layout (también los `skipped`, con su motivo).
La salida `pretty` muestra `home [mobile]`, la emulación y cada hallazgo con
su corrección sugerida.

## Motores

| | `lite` (Lightpanda) | `cdp` (Chrome/Chromium/Edge) |
|---|---|---|
| Fidelidad | Sin renderizado ni CSS layout: DOM + JS | Completa |
| Evidencia | Árbol DOM (`.dom.txt`) en lugar de capturas; sin vídeo | Capturas PNG, vídeo (`--record video`, PNG animado) |
| Coste | Pensado para ser mucho más ligero (no medido aquí, ver spike) | ~0,4–0,7 s de arranque; ~1,6 GB de RSS sumado del árbol de procesos (medido) |
| Licencia | **AGPL-3.0**: sólo se ejecuta como proceso aparte que instala el usuario; nunca se enlaza, se incluye ni se descarga | La del navegador instalado |
| Uso | Bucle de un agente, CI rápido de flujos sin dependencia visual | Fidelidad total, pruebas que dependen de layout o de capturas |

Por defecto: `lite` si Lightpanda está instalado, si no `cdp` (`--cdp-url` o un
Chrome instalado), si no salida 3 con cómo instalar uno. `--cdp-url` sin
`--engine` implica `cdp`.

- **Chrome** se lanza con `--headless=new --remote-debugging-port=0` y un
  perfil temporal; el endpoint se lee de su stderr. El proceso tiene su propio
  grupo y se mata entero al terminar. En contenedores como root:
  `ASTRAL_CHROME_NO_SANDBOX=1` (como root en Linux se añade solo).
- **Lightpanda** se lanza con `lightpanda serve --host 127.0.0.1 --port <libre>
  --timeout 3600` y `LIGHTPANDA_DISABLE_TELEMETRY=true`; el endpoint sale de
  `/json/version` o es la raíz del WebSocket. `ASTRAL_LIGHTPANDA_ARGS`
  sustituye los argumentos extra.
- Cada prueba corre en un **contexto de navegador nuevo**
  (`Target.createBrowserContext`): ni cookies ni almacenamiento pasan de una
  prueba a otra.
- Si el navegador no tiene mundos aislados o scripts por documento, el
  ejecutor lo detecta, usa el mundo de la página y lo dice en
  `test_end.warnings`.

### Nota de licencia (Lightpanda)

Lightpanda se distribuye bajo AGPL-3.0. `astral-test` (MIT) **no** lo enlaza,
no lo incluye en el binario ni en el repositorio y **no lo descarga**: sólo
arranca un ejecutable que el usuario ya instaló y habla con él por un socket
local (CDP). Quien instale Lightpanda acepta su licencia; revisar con legal
antes de distribuirlo dentro de una imagen de CI propia.

## Doctor y spike de Lightpanda

`astral-test doctor` revisa el proyecto, `config.json`, cada credencial (por
nombre, nunca su valor), que `secrets.local.json` esté ignorado y los
motores. Con `--probe` arranca el motor y recorre contra una página local
cada capacidad CDP que usa una ejecución: contexto aislado, pestaña +
scripts + navegación, mundo aislado, árbol de accesibilidad, clic y teclado
de confianza (`isTrusted`), captura de red/consola, captura de pantalla,
navegación e historial. Sale 0 (listo), 2 (proyecto) o 3 (motor).

**Spike (pendiente, requiere Lightpanda instalado por el usuario):**

```bash
# Con lightpanda en el PATH o ASTRAL_LIGHTPANDA=/ruta/a/lightpanda
crates/astral-test/scripts/lightpanda-spike.sh ./lightpanda-spike
```

Compila en release, arranca DevLab si no está en `:4555`, ejecuta
`doctor --engine lite --probe`, y las seis pruebas del fixture
`crates/astral-test/fixtures/devlab-ci` con `lite` y con `cdp`; deja
`probe-lite.json`, `run-lite.ndjson`, `run-cdp.ndjson` y `summary.txt` (estados
lado a lado, tiempo, RSS máximo del árbol de procesos). Las seis pruebas de
#37: 4 pasan y 2 fallan a propósito (`checkout-no-errors`, `wrong-greeting`).
Desde #39 el fixture tiene además `layout-clean` (viewports `mobile` y
`desktop` en su cabecera) y `layout-broken` (falla a propósito con
`layoutCheck`); con `cdp` se espera que las dos celdas de `layout-clean` pasen
y `layout-broken` falle; con `lite`, que las tres celdas queden `skipped`
(Lightpanda no maqueta; no verificado aún con Lightpanda instalado). Las
pruebas `#[ignore]` del motor: `cargo test -p astral-test --test live -- --ignored`;
`cdp_engine_runs_the_viewport_matrix_and_finds_the_layout_faults` corre la
colección `layout` (2 pruebas × 3 viewports) contra las páginas de DevLab y
comprueba cada hallazgo, la emulación y el JUnit.

## GitHub Actions

El repo ejecuta lo mismo (compilado desde el código) en su propio CI, en Ubuntu, Windows y macOS
(job `e2e-runner` de `.github/workflows/ci.yml`, pasos en
`scripts/ci/astral-test-e2e.sh`). Los tres runners de GitHub traen Chrome; en
Ubuntu no hace falta `ASTRAL_CHROME_NO_SANDBOX` (el runner no es root ni un
contenedor). Para un proyecto propio, con el binario publicado:

```yaml
name: e2e
on: [push, pull_request]
jobs:
  astral-test:
    runs-on: ubuntu-latest          # trae Google Chrome instalado
    steps:
      - uses: actions/checkout@v4
      - name: Install astral-test
        run: |
          curl -fsSL https://downloads.astrallab.dev/astral-test/latest/astral-test-x86_64-unknown-linux-gnu.tar.gz \
            | sudo tar xz -C /usr/local/bin astral-test
      - name: Start the app under test
        run: node tools/devlab/server.mjs &
      - name: Run saved tests
        run: |
          astral-test run crates/astral-test/fixtures/devlab-ci \
            --collection smoke --engine cdp \
            --reporter pretty --reporter junit --out astral-test-results
        env:
          ASTRAL_TEST_DEVLAB_DEMO_PASSWORD: ${{ secrets.DEVLAB_DEMO_PASSWORD }}
          # ASTRAL_CHROME_NO_SANDBOX: "1"   # si Chrome no arranca por el sandbox
      - if: always()
        uses: actions/upload-artifact@v4
        with: { name: astral-test-results, path: astral-test-results }
      - if: always()
        uses: mikepenz/action-junit-report@v4
        with: { report_paths: astral-test-results/junit.xml }
```

En GitLab: `artifacts: reports: junit: astral-test-results/junit.xml`.

## Arquitectura: la costura

El motor de ejecución ya estaba detrás de `astral_mcp::server::Host` (la app
lo implementa sobre WKWebView en macOS y sobre WebView2/CDP en Windows). El
ejecutor añade **otra implementación de `Host`** y no toca la ejecución:

```text
astral-test run
  └─ astral_mcp::headless::HeadlessRunner      (servidor "detached": sin socket ni MCP)
       └─ savedexec::prepare / execute          (lo mismo que test_run: proyecto, env,
            │                                    credenciales, regla de protegidos, sandbox
            │                                    QuickJS, astral.test/step/expect, informes)
            └─ Host = astral_test::host::BrowserHost
                 └─ astral_mcp::cdp::Session    (mundo aislado, scripts, historial,
                      │                          capturas, entrada de confianza: compartido
                      │                          con WebView2)
                      └─ TabChannel → engine::ws::Conn (WebSocket CDP, sesiones "flatten")
                           └─ Chrome headless | Lightpanda | --cdp-url
```

Cambios en `astral-mcp`, sin alterar el comportamiento de la app:

- `headless.rs`: `HeadlessRunner` y `headless_settings()`
  (`prepare`/`execute` de `savedexec` pasan a `pub(crate)`).
- `Host::renders()` (por defecto `true`): si es `false`, la evidencia guarda el
  árbol de accesibilidad (`NN-….dom.txt`, enlazado en `report.html`) donde iría
  un PNG, y no se graba vídeo.
- `cdp::Session::navigate` (`Page.navigate`, con `errorText`).

## Evidencia (macOS, Chrome 156, DevLab en :4555)

Ejecutado con el binario release y `crates/astral-test/scripts/measure.py`
(RSS del árbol de procesos muestreado cada 50 ms):

| Ejecución | Resultado | Pared | Arranque motor | RSS árbol máx. | RSS ejecutor |
|---|---|---|---|---|---|
| 6 pruebas, `--record steps` (×3) | 4 pasan, 2 fallan a propósito, idéntico las 3 veces | 19,5 / 21,0 / 19,8 s | 739 / 431 / 595 ms | ~1,65 GB | 28 MB |
| 6 pruebas, `--record off` | idem | 15,1 s | 390 ms | ~1,66 GB | 27 MB |
| Colección `smoke` (4) | 4 pasan, salida 0 | 8,3 s | 393 ms | ~1,63 GB | 15 MB |
| `smoke` en `prodlike` (protegido) | 1 pasa (readOnly), 2 `skipped` con el rechazo | 1,7 s | 360 ms | — | — |

Por prueba (`steps`): 1,1–1,4 s (`account-requires-login`), 2,0 s
(`forgot-password`), 2,6–3,0 s (`login-demo`), 2,0–2,3 s (`store-scenarios`),
3,4 s y 7,0 s las que fallan (esperan a propósito 1,5 s / 5 s). El RSS sumado
de Chrome cuenta varias veces páginas compartidas: es una cota superior.
`astral-test --version` arranca en <10 ms con ~3 MB.

**Lightpanda no se ha medido** (no está instalado en esta máquina; ver spike).
