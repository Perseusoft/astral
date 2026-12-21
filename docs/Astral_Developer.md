# Modo Desarrollador y pruebas con agentes

Punto de entrada para probar páginas con agentes de IA en Astral. Cada sección
resume una pieza y enlaza a su documento o código de referencia.

> **Plataforma**: el modo Desarrollador (servidor MCP, DevTools, test runs,
> pruebas guardadas, colecciones) funciona en **macOS** (WebKit), **Linux**
> (WebKitGTK 2.40 o posterior; verificado en X11, Wayland no verificado) y **Windows** (WebView2; pendiente de
> verificar en una máquina real). `platformSupported` es falso en otros
> sistemas y en Linux con un WebKitGTK anterior a 2.40. La grabación en MP4
> usa AVFoundation y es sólo macOS; en el resto queda el PNG animado. Detalle
> por sistema en [Astral_Tests.md](Astral_Tests.md#plataformas-34).
>
> Qué está implementado, verificado y distribuido en cada sistema, pieza por
> pieza: [Matriz de plataformas y capacidades](#9-matriz-de-plataformas-y-capacidades).

## 1. Conectar un agente

1. Ajustes → Desarrollador → activar el modo Desarrollador.
2. Copiar el comando de conexión que muestra la tarjeta *Connection*, p. ej.:
   `claude mcp add --scope user astral -- "/Applications/Astral.app/Contents/MacOS/astral-mcp"`.
   Hay configuración en un clic para los clientes MCP más usados.
3. Compartir con la IA las pestañas que el agente puede ver («Share with AI»
   en la cabecera del panel). El alcance (`shared`, `browser`,
   `browser_and_streaming`) se elige en la misma pantalla.

`astral-mcp` es un puente stdio que habla con la app por un socket local. Lo
que hace cada agente aparece en el feed de actividad y en el log de auditoría.
Código: `crates/astral-mcp` (motor) y `apps/desktop/src-tauri/src/devmcp/`
(lado plataforma).

### El puente se reconecta (#148)

Si la conexión del puente con la app se corta a mitad de sesión (la app se
cuelga, se desconecta a ese cliente o cierra el socket) y el token no cambió,
`astral-mcp` **no termina**: el cliente sigue con su servidor MCP vivo.

- Mientras Astral no está, **cada petición del cliente recibe una respuesta de
  error** JSON-RPC (código `-32000`, "Astral is not reachable right now and
  astral-mcp is reconnecting. Retry in a few seconds"), nunca silencio. Eso
  incluye las que estaban en vuelo al caerse la conexión, una línea a medias
  enviada al socket muerto y una petición de más de 64 KB (el puente no guarda
  líneas tan largas, pero lee su `id` de nivel superior esté donde esté). Una
  línea de respuesta a medias se cierra con un salto de línea antes de las
  líneas de error, para que no se pegue a la siguiente.
- Reintenta con espera creciente (250 ms hasta 5 s), con **el token con el que
  empezó**, repite el `initialize` y `notifications/initialized` del cliente en
  la sesión nueva (la respuesta duplicada se descarta) y avisa con
  `notifications/tools/list_changed`. Después, la siguiente llamada funciona.
- **Sigue haciendo falta reiniciar el servidor MCP en el cliente** cuando se
  revocó el permiso: **Stop** en Ajustes → Desarrollador, o apagar y volver a
  encender el modo Desarrollador. **Reiniciar Astral ya no lo exige** (#159, más
  abajo). El puente no relee el token por su cuenta (si lo hiciera desharía el
  Stop): termina con el motivo ("bad token") en stderr y en `astral-mcp.log`,
  como antes. Stop invalida el token anterior en memoria aunque no se pueda
  escribir el archivo nuevo; en ese caso Stop devuelve el error y el puente no
  vuelve a entrar.
- Verificado con tests de `crates/astral-mcp` (`bridge_reconnect`, `session`)
  contra una app falsa sobre un socket Unix real. Windows (tubería con nombre):
  compila y se prueba en CI; no verificado en Windows.
- En Windows el modo Desarrollador (MCP) no arranca si Astral se ejecuta como
  administrador: un proceso elevado que resuelve la carpeta `dev` por nombre podría
  ser dirigido por otro proceso del mismo usuario a reescribir los permisos de una
  carpeta del sistema. Ajustes → Desarrollador muestra «Developer mode (MCP) does
  not run while Astral runs as administrator. Restart Astral without 'Run as
  administrator'.» (el error de arranque del socket). Solo las compilaciones de
  depuración con `ASTRAL_DEV_ALLOW_ELEVATED=1` (tests y CI) lo permiten. No
  verificado en Windows.

### El puente nunca falla y abre Astral (#159)

Decisión del dueño: proactivo. Un agente que ya trabaja con Astral no pregunta
nada; si Astral está cerrado, se abre solo.

- **Arranque sin Astral.** `astral-mcp` no termina. Responde él mismo a
  `initialize` (mismo `serverInfo`, capacidades e instrucciones que la app, de
  las mismas constantes), `ping`, `resources/list` y `prompts/list`, y a
  `tools/list` con **la última lista que vio de Astral** (`tools-cache.json` en
  el directorio `dev`, la escribe el puente cada vez que obtiene una real) o, si
  aún no hay caché, con el catálogo compilado en el binario (ajustes por defecto).
  Así el cliente (Claude Code, Codex, Cursor) no marca el servidor como fallido.
  Código: `crates/astral-mcp/src/offline.rs`.
- **Primera petición que necesita la app** (`tools/call`, leer un recurso,
  `prompts/get`) con Astral cerrado: si el modo Desarrollador estaba activado
  (existe el archivo `token`; Astral lo borra al apagar el modo y lo deja al
  cerrar normalmente), el puente **abre Astral sin preguntar** y espera hasta
  30 s (reintentos de 250 ms a 500 ms), repite el `initialize` del cliente,
  reenvía la petición y manda `notifications/tools/list_changed`. Un solo intento
  de apertura por minuto; si falla o no llega a tiempo, esa petición recibe un
  error claro y el puente sigue vivo. Con el modo Desarrollador apagado **nunca
  abre nada**: el error dice cómo activarlo (Ajustes → Desarrollador).
- **Cómo se abre** (`crates/astral-mcp/src/launch.rs`): 1) `ASTRAL_APP_LAUNCH`,
  si está definida, es el comando (por `sh -c`; para desarrollo y los e2e);
  2) la app con la que se instaló el puente: macOS `open <Astral.app>` (se deduce
  de la ruta del propio `astral-mcp`), Windows y Linux el `astral-desktop` junto
  a `astral-mcp`; 3) macOS `open -b tech.perseusoft.astral` y luego
  `open -a Astral`; Linux `astral-desktop`, `astral` y `gtk-launch` en el `PATH`;
  Windows las carpetas de instalación por usuario y por máquina. Los pasos 2 y
  3 solo se prueban si el puente busca exactamente en la carpeta de la app
  instalada, `<carpeta de datos>/astral/dev`. Con `--dir` o `ASTRAL_DEV_DIR`
  apuntando a otra carpeta no se prueban: la app que abren no ve el entorno del
  puente y no escucharía allí (solo cuenta la carpeta, no el id de proceso del
  puente). El identificador de macOS lo vigila un test de
  `shipped_config.rs` contra `tauri.conf.json`. **No verificado en Windows ni en
  una instalación real de Linux.**
- **Reiniciar Astral no hace falta reiniciar el agente.** El token ya no se
  regenera al arrancar: se guarda (0600, igual que antes) y se reutiliza
  (`transport::load_credentials`); lo descarta un archivo con permisos laxos, mal
  formado o sin `epoch`. Al lado hay un archivo `epoch` (16 hex aleatorios) que
  identifica la concesión. **Stop** y **apagar y encender el modo Desarrollador**
  generan token **y** epoch nuevos (el epoch se escribe antes que el token). El
  puente guarda el par `(token, epoch)` con el que arrancó; si al reconectar la
  app le rechaza el token, relee los archivos y **solo reintenta si el epoch
  existe y no cambió** (el token se recreó sin revocar nada). Si cambió o falta,
  termina con el motivo, igual que antes: Stop sigue siendo el interruptor de
  corte. Un puente que arrancó sin token (modo apagado) toma lo que haya cuando
  lo necesita por primera vez, como uno recién lanzado.
- **Por qué es seguro persistir el token.** El archivo está igual de expuesto
  tras cerrar Astral que mientras corría (0600 en un directorio 0700, mismo
  usuario: la frontera de confianza de siempre). Lo que no puede hacer es
  sobrevivir a una revocación, y no lo hace porque cada revocación cambia un
  epoch que ningún puente puede predecir. Una app anterior sin `epoch` hace que
  el puente falle cerrado (no reintenta con un token nuevo). Sin puerto TCP: socket
  Unix / tubería con nombre y comprobación de usuario, como antes.
- **Emparejamiento por agente.** No hay un concepto nuevo de aprobación en esta
  fase: «agente conocido» es quien tiene el token del modo Desarrollador, y el
  cliente se registra por el `clientInfo` de su `initialize` (feed y auditoría).
  `crates/astral-mcp/src/approvals.rs` no es de esto: guarda quién avala que un
  test sea `readOnly` en un env protegido. El emparejamiento aprobado en Astral por
  agente y proyecto que pide #159 queda para una fase siguiente.
- Verificado con `crates/astral-mcp/tests/bridge_launch.rs` (los seis
  comportamientos contra una app falsa: arranque sin app, apertura bajo demanda,
  reinicio con el mismo token, Stop, modo apagado, apertura que no llega),
  `bridge_reconnect.rs`, `session.rs` y los tests de `transport.rs`. No verificado
  en Windows.

### Servicio en segundo plano `astrald` (#160)

Fase 2 de #159. Con Astral cerrado, un agente emparejado puede listar y ejecutar
tests guardados y colecciones sin abrir la app: los ejecuta `astrald`, un binario
Rust pequeño (`crates/astrald`) que el sistema operativo levanta bajo demanda y
relanza si se cae.

**Qué hace y qué no.** Solo atiende estas herramientas (`daemon::HEADLESS_TOOLS`
en `crates/astral-mcp/src/daemon/mod.rs`): `test_list`, `test_get`, `test_run`,
`collections_list`, `collection_run`, `test_runs_list`, `test_run_get` y
`test_history`. Las ejecuta con el mismo código que la app y `astral-test`
(`savedexec`, sandbox QuickJS, evidencias, redacción, envs protegidos y
aprobaciones `readOnly` del almacén de Astral), sobre un Chrome/Chromium sin
interfaz que encuentra en el sistema (Lightpanda solo si `ASTRAL_LIGHTPANDA`
está definido). El navegador se lanza al abrir la primera pestaña de una
ejecución y se cierra al terminar la llamada. Las credenciales `keychain` se leen
del llavero dentro de `astrald` y nunca vuelven al agente; `env` y `local`
funcionan igual que en `astral-test`. Los informes van a la misma carpeta
`test-runs` que la app, así que Astral los ve al abrirse. Nunca ve pestañas ni la
sesión del usuario. Cualquier otra herramienta sigue el camino de #159 (abrir la
app). Sin navegador, la respuesta dice que se instale Chrome o se abra Astral.
Cada resultado lleva `ranBy: "background service"` (bloque de texto y `_meta`).

**Enrutado en el puente** (`daemon::route`, tabla probada en
`daemon/mod.rs`): si el modo Desarrollador estaba apagado, error como antes. Si
la app responde en su socket, todo va a la app. Si no, una llamada a una
herramienta de la lista va a `astrald` cuando su socket acepta la conexión y el
token; si no (servicio desactivado, no instalado, caído o rendido), el puente abre
Astral como en #159. La llamada a `astrald` corre en una tarea aparte: el puente
sigue respondiendo al cliente mientras dura el test. Si `astrald` pide `roots/list`
(la carpeta del proyecto), el puente se lo reenvía al cliente. Si `astrald` muere
a mitad de una llamada, esa llamada recibe un error que pide repetirla; la
siguiente conecta con el proceso que el supervisor relanzó.

**Transporte y autenticación.** Socket Unix `astrald.sock` (0600) en el mismo
directorio `dev` (0700) que `mcp.sock`; en Windows, tubería con nombre derivada
del directorio (`\\.\pipe\astral-astrald-…`) con la misma comprobación de
usuario. Sin puerto TCP. Mismo saludo y mismo token que la app (#159): `astrald`
relee `token` en cada conexión, así que **Stop** (token y epoch nuevos) y apagar el
modo Desarrollador (sin token) cortan también el servicio. También cortan una
ejecución en curso: cada llamada a la página, apertura de pestaña y lectura del
llavero comprueba antes que el token de la conexión sigue siendo el del disco, y
mientras hay una conexión abierta se vuelve a comprobar cada 2 s (sin conexiones
no hay temporizador). Al detectarlo, las llamadas en curso reciben un error que
lo explica, la sesión se aborta y el navegador se cierra. Comprueba además el uid
del otro extremo, como la app.

**Navegador sin puerto.** En macOS y Linux `astrald` lanza Chrome con
`--remote-debugging-pipe`: el protocolo DevTools va por dos tuberías con el
proceso y no se abre ningún puerto, así que ningún otro proceso local puede
controlar ese navegador. `astral-test` (la CLI) sigue usando el puerto local.
En Windows y con Lightpanda (solo con `ASTRAL_LIGHTPANDA`) se mantiene el puerto
de loopback.

**Cancelación y reconexión.** Mientras una llamada corre en `astrald`, el puente
retiene cada línea del cliente hasta que termina y se la ofrece primero a esa
llamada: la respuesta a `roots/list` y un `notifications/cancelled` de la llamada
llegan al servicio aunque Astral se haya abierto entretanto. Una cancelación se
reenvía a `astrald`, que detiene la ejecución; la llamada termina sin respuesta
(como pide MCP) y su conexión se cierra, con lo que se cierra el navegador.

**Coste en reposo.** Runtime tokio de un solo hilo, sin sondeos. Sin conexiones,
un único temporizador: a los 5 minutos sin trabajo (`IDLE_EXIT`) el proceso sale
con código 0. Con activación por socket (launchd `Sockets`, systemd `.socket`) el
proceso no existe hasta que un agente conecta; el sistema mantiene el socket y lo
arranca de nuevo. En Windows no hay activación por socket: la tarea arranca al
iniciar sesión, también sale por inactividad (así un `astrald.exe` en marcha no
bloquea una actualización) y el puente la vuelve a lanzar con `schtasks /Run`
cuando la necesita (no verificado en Windows).

**Supervisor** (`daemon/supervisor.rs`), instalado solo si el modo Desarrollador
está activado y el ajuste `backgroundService` (por defecto activado) también;
apagar cualquiera de los dos lo detiene y borra sus archivos:

- macOS: LaunchAgent `~/Library/LaunchAgents/tech.perseusoft.astrald.plist` con
  `Sockets` (activación por socket, `SockPathMode` 0600),
  `KeepAlive {SuccessfulExit: false}` (relanza si sale con error),
  `ThrottleInterval` 10 y `ProcessType Standard`; se carga con
  `launchctl bootstrap gui/$UID` y se quita con `launchctl bootout`. No se usa
  `Background`: launchd frena también al Chrome que lanza el servicio y, en una
  prueba en macOS, no llegó a abrir su puerto DevTools en 20 s.
- Linux: unidades de usuario `astrald.socket` y `astrald.service`
  (`Restart=on-failure`, `RestartSec=2`, `StartLimitBurst=5`,
  `StartLimitIntervalSec=60`), con `systemctl --user enable --now astrald.socket`.
- Windows: tarea del Programador de tareas al iniciar sesión con reinicio en fallo
  (`schtasks /Create /XML`). Solo compilado en CI, **no verificado en Windows**.

**Qué binario nombra la unidad** (`supervisor::plan_binary`). La unidad
sobrevive a la app, así que el archivo que nombra se ejecuta en cada arranque.
Se rechaza (y Ajustes → Desarrollador muestra el motivo) si la app corre desde
una imagen de disco (`/Volumes/…`) o desde App Translocation (sin mover a
Aplicaciones), o si el propio binario no es un archivo normal del usuario o de
root, o lo pueden escribir el grupo u otros. Si el binario es fiable pero su
sitio no (bajo `/tmp`, `/var/tmp` o la carpeta temporal del usuario, dentro del
montaje de un AppImage, `$APPDIR`, o bajo una carpeta de otro usuario o escribible
por otros), se copia antes a una carpeta privada 0700
(`~/Library/Application Support/astral/bin/` en macOS, `~/.local/lib/astral/` en
Linux) y la unidad apunta a la copia, que se rehace cuando sus bytes cambian (otra
versión). Las rutas que van a una unidad no pueden llevar comillas, `$`, `%`, `;`,
acento grave, barra invertida (salvo en Windows) ni caracteres de control. Las
comprobaciones de propietario y permisos son solo Unix; en Windows no se copia
nada (no verificado en Windows).

`ASTRALD_SUPERVISOR_DIR` cambia la carpeta de las unidades y
`ASTRALD_SUPERVISOR_DRY_RUN=1` escribe los archivos sin llamar a
`launchctl`/`systemctl`/`schtasks`: así lo prueban los tests y los e2e, siempre
bajo un `HOME` temporal. En una compilación de depuración (`cargo tauri dev`) la
app no instala nada salvo que se defina `ASTRALD_SUPERVISOR_DIR` o
`ASTRAL_DEV_BACKGROUND_SERVICE=1`, para no dejar un LaunchAgent que apunte a
`target/debug`.

**Caídas repetidas.** `astrald` guarda su estado en `astrald-state.json` (pid,
versión, arranques sin cierre limpio) y su último error en `astrald-last-error`,
los dos en el directorio `dev`. Un arranque que encuentra el anterior sin cierre
limpio lo cuenta como caída; con 5 caídas en 5 minutos (`CRASH_LIMIT`,
`CRASH_WINDOW`) deja de intentarlo: marca `gaveUp`, rechaza al momento las
conexiones que esperaban en el socket (así el puente abre Astral sin esperar y
launchd no vuelve a arrancarlo por ellas) y sale con código 0, lo que también
detiene el `KeepAlive` de launchd (launchd nunca se rinde solo; systemd sí, con
`StartLimitBurst`). Un `kill -9` no deja navegadores huérfanos: el servicio anota
en `astrald-browsers` el pid, la hora de arranque del proceso y la carpeta de
perfil de cada navegador que lanza, y el siguiente arranque, **solo si el anterior
se cayó** (su estado seguía en `running`), termina los que sigan vivos. Solo se
mata un pid si coinciden las tres cosas: la hora de arranque (`ps -o lstart`), una
línea de órdenes de navegador sin interfaz con tubería o puerto DevTools (o
Lightpanda) y, en Chrome, el `--user-data-dir` anotado; después se borra esa
carpeta de perfil temporal. Tras una salida limpia la lista solo se descarta. Ajustes → Desarrollador muestra entonces «Background
service stopped after repeated crashes» con el último error, y el botón
**Restart** borra la cuenta y reinstala el servicio. Mientras está rendido, el
puente abre la app como en #159.

**Interfaz.** Ajustes → Desarrollador: interruptor «Keep agents available in the
background», estado (en marcha / parado hasta que un agente lo necesite / caído,
con la causa) y botón Restart. Comandos Tauri `devmcp_background_status` y
`devmcp_background_restart`; el interruptor es el ajuste `backgroundService` y se
guarda con `devmcp_set_settings`, que instala o desinstala.

**Distribución.** `astrald` viaja dentro del instalador junto a `astral-mcp`
(`externalBin` en `tauri.sidecar.conf.json`, compilado por
`scripts/ci/build-sidecar.sh`). Las unidades apuntan al binario de la app
instalada (o a su copia privada, que la app rehace al arrancar), así que el
updater lo actualiza con ella; la app reinstala el servicio
al arrancar y avisa si la versión del servicio en marcha no coincide.

**Verificado** (macOS, 30 nov 2026): `crates/astrald/tests/devlab_e2e.rs` con el
binario real, el puente real sin la app, Chrome y DevLab (`login-demo` pasa, 3/3
pasos; `kill -9`, relanzado y la siguiente llamada llega al proceso nuevo); y
contra el launchd real, con una etiqueta de prueba y el plist en una carpeta
temporal: activación por socket, relanzado tras `kill -9`, arranque bajo demanda
tras la salida por inactividad y rendición a la quinta caída. Reposo medido con el
binario release: 6,9 MB de RSS al arrancar, 11,1 MB tras ejecutar un test (6,7 MB
de huella física), un hilo y 0 % de CPU. Linux y Windows: solo compilados y con
tests unitarios; **no verificado en Windows** ni con systemd real.

**Pendiente.** Requests y monitores de DevOps (#160 los cita) no están en esta
versión. En macOS, la primera lectura de un secreto `keychain` desde `astrald`
puede mostrar el aviso del llavero (otro binario que el de la app).

## 2. Grupos de herramientas y permisos

Cada herramienta pertenece a un grupo que se activa en Ajustes → Desarrollador.
Fuente de verdad: `crates/astral-mcp/src/policy.rs`.

| Grupo | Por defecto | Qué permite |
|---|---|---|
| `read` | sí | Snapshots y lectura de la página |
| `navigate` | sí | Abrir pestañas y navegar |
| `interact` | sí | Clicks, escritura, formularios |
| `network` | sí | Peticiones de red, `page_performance` |
| `console` | sí | Mensajes de consola |
| `screenshot` | sí | Capturas |
| `evaluate` | no | Ejecutar JavaScript en la página |
| `fetch` | no | `page_fetch` / `astral.fetch`: peticiones (también POST y DELETE) con tu sesión al sitio de la pestaña compartida |
| `upload` | no | `upload` / `astral.upload`: poner archivos del proyecto (o de carpetas que añades) en un `<input type=file>` de la página |
| `streamSend` | no | `stream_send` / `astral.streams.send`: enviar un mensaje por un WebSocket abierto por la página, como si lo enviara ella. Marcado como arriesgado en Ajustes (la fila la añade la interfaz; ver 3g) |
| `tabsManage` | no | `close_tab` sobre una pestaña que abriste tú. Las que abre el agente con `open_tab` se cierran sin este grupo. No es un grupo de herramientas: `close_tab` vive en `navigate`, este interruptor sólo amplía a qué pestañas llega |
| `passwordFields` | no | Escribir en campos de contraseña |
| `script` | no | `run_script` (modo código, sandbox QuickJS) |
| `tests` | sí | Test runs y pruebas guardadas; **sólo efectivo con `script` activo** |
| `services` | sí | `services_list`: los servicios de desarrollo locales (procesos que escuchan en loopback y contenedores Docker con un puerto publicado). Sólo lectura; no hace falta pestaña. No se puede llamar desde `run_script` (#172, ver 3h) |
| `requests` | sí | `request_list`, `request_get`, `request_run`, `request_save`, `request_scenario`, `request_history`, `request_evidence`: peticiones HTTP guardadas con variables, aserciones, tiempos y evidencia. Las envía Astral (sin cookies) a loopback o a los entornos de tus proyectos; una escritura en un entorno protegido pide confirmación cada vez. `request_run` (`astral.request`) se puede llamar desde `run_script`; `request_save` y `request_evidence` no (#173, ver 3i). Las herramientas que configuran un proyecto (`request_openapi_import`, `request_folder`, `request_move`, `request_delete`, `request_collection_save`, `request_collection_delete`, `request_env`) tampoco (#212) |

El Error Inbox (`errors`, `error_detail`) se ve cuando `console` o `network`
están activos. Con *compact tools* el agente ve sólo `run_script` y unas pocas
herramientas esenciales.

### Pestañas: id estable, buscar por URL, sesión vencida (#135)

- **El id de una pestaña no cambia mientras la pestaña existe**: recargar
  (`reload`, `hard_reload`), navegar y volver atrás conservan el id. Un id nuevo
  sólo aparece si se cierra el panel y se abre otro (por ejemplo, abrir la
  página en otro perfil); la pestaña nueva **nunca hereda** el permiso de
  compartir (`shared: false`): compartir sigue siendo un gesto del usuario. El
  agente puede pedirlo, no hacerlo. Si una pestaña compartida se cerró,
  `list_tabs` lo dice y recuerda que hay que pedir que se comparta la nueva.
  El id de una pestaña no cambia mientras la pestaña existe (recargas, navegaciones,
  volver a iniciar sesión): lo que cambia es el documento (refs, ids de documento).
  Un popup que abre la pestaña (inicio de sesión, `window.open`) no es una pestaña:
  no tiene id y el agente recibe un aviso con su origen en el siguiente resultado.
- **`list_tabs({url})`**: sólo pestañas **compartidas** cuya URL empieza por
  `url`, o cuyo origen coincide cuando `url` es un origen sin ruta
  (`https://app.example`). De las no compartidas no devuelve nada (ni título,
  ni URL, ni cuántas hay); sin coincidencias dice "No shared tab matches" y
  que se pida al usuario compartirla.
- **Sesión vencida**: si una pestaña compartida recibe 401/403 en peticiones a
  su propio origen después de haber recibido 2xx, `network_requests`,
  `network_stats` y `list_tabs` añaden un aviso corto ("the session looks
  expired"). Sale del registro de red que el agente ya puede leer: no expone
  datos nuevos. Si después vuelve un 2xx (el usuario inició sesión), el aviso
  desaparece.
- Verificado en macOS con `devmcp_e2e` (id tras recargar y navegar, filtro por
  URL, aviso) y pruebas de `crates/astral-mcp`. Windows y Linux: no
  verificado (sólo CI).

### Localizadores, escritura y teclas (#143 a #147)

- **Localizador CSS (#144).** Un localizador puede ser `{css}`, solo o junto con
  `role`, `name`, `text` y `nth`, para elementos sin nombre accesible (un
  `contenteditable`, un widget propio). Busca en el documento, en shadow roots
  **abiertos** y en iframes del **mismo origen**. Un selector que no se puede
  interpretar es un error claro. Vale en `find`, `verify_element`, las acciones
  y `run_script`.
- **`type` en el elemento enfocado (#143).** `type({text})` sin `ref` ni
  `locator` escribe en el elemento que tiene el foco (mirando dentro de shadow
  roots abiertos e iframes del mismo origen), como ya hacía `press_key`. Si
  nada editable tiene el foco, falla y dice que se pase un `ref` o `locator`, o
  que se haga clic antes en el campo.
- **`find`: qué tapa a un elemento (#145).** Cada coincidencia lleva
  `obscuredBy` (lo que está encima ahora, p. ej. un popup; `null` si nada lo
  cubre o está fuera de pantalla) y los elementos tapados siguen listándose.
  Cuando no hay coincidencias pero hay elementos ocultos bajo una página
  `aria-hidden` o `inert` (lo que hacen un selector de fechas o un modal),
  `hiddenByDialog` los lista y el error de una acción por localizador nombra
  esos elementos y el que los cubre. Sólo se aconseja cerrar el popup (Escape o
  su botón de cierre) cuando hay de verdad un diálogo o popover abierto
  (`dialog[open]`, `[aria-modal=true]`, `[role=dialog]`, `:popover-open`); si no,
  dice que el elemento está oculto por `aria-hidden` o `inert`.
- **Retroceso y Alt/Cmd+Flecha (#146).** Sin un campo de texto enfocado, esas
  teclas son «atrás/adelante» del navegador y enviadas de forma nativa sacan la
  pestaña de la página. Con `input=auto` (por defecto) `press_key` las envía
  **sólo a la página**, como evento sintético, y lo dice en `inputNote`; con
  `input=native` las **rechaza** (nombra la tecla y dónde está el foco).
  `input=synthetic` las envía como evento sintético sin aviso. Si el foco está
  en algo que Astral no puede mirar por dentro (un iframe de otro origen o un
  shadow root cerrado), el estado es desconocido: se envía la tecla nativa y se
  avisa en `inputNote` de que puede volver atrás. Una prueba guardada que pulsa
  Retroceso sobre un elemento no editable vuelve a funcionar sin
  `input: "synthetic"`. Cmd+Flecha sigue siendo siempre sintético.
- **`press_key` informa de las navegaciones (#146).** Cualquier tecla que
  inicie una navegación se informa (`navigated`, `url`), no sólo Intro y
  Espacio. Coste: tras toda tecla que no sea Intro, Espacio, Retroceso ni
  Alt/Cmd+Flecha, Astral espera **120 ms** y hace una consulta a la página para
  ver si carga o cambió de documento o de URL. No se salta ninguna tecla porque
  una página puede asociar cualquiera (las flechas de una presentación, un
  atajo `g`) a una navegación. Un cambio sólo del `#fragmento` no cuenta y no
  dispara la espera completa.
- **`read_page`: `readable` y `emptyBecause` (#147).** `read_page` devuelve
  siempre el texto legible, los encabezados y los enlaces en `readable` (campo
  del objeto tipado si Prism tipó la página, o junto a `prism`). Si el texto
  está vacío, `readable.emptyBecause` lista los motivos detectables: la página
  sigue cargando, aún no hay nada renderizado, custom elements que quizá tienen
  un shadow root cerrado, iframes (de otro origen o del mismo), texto oculto
  por CSS.
- **`network_requests` y `initiator: agent` (#149).** `evaluate` corre en el
  mundo aislado, cuyo `fetch` y XHR no pasan por la captura del mundo de la
  página. La biblioteca del agente los registra en ese mundo y aparecen en
  `network_requests` con `initiator: "agent"`, con las mismas redacciones de
  cabeceras, URLs y cuerpos que las peticiones de la página. Los cuerpos sólo
  se guardan donde la pestaña los guarda para agentes. Si se agota el
  presupuesto de cuerpos, la nota dice si se perdió el cuerpo de la petición o
  el de la respuesta.
- Verificado sólo con tests de `crates/astral-mcp` (jsdom sobre `js/agent.js` y
  un host falso); esta revisión no se ejerció en un WKWebView real. Windows y
  Linux: no verificado.

## 3. Cajón de DevTools

El botón `</>` del navegador (u Option+Cmd+I) abre un cajón bajo la pestaña con
**Problems**, **Network** (con desglose de tiempos por petición), **Console** y
**Performance**. El historial sobrevive a las recargas. La barra de IA permite
«Ask AI about this tab» y «Copy summary for AI»; los agentes leen la misma
captura por MCP (`network_requests`, `console_messages`, `errors`,
`page_performance`). El Web Inspector de Safari sigue disponible desde el
cajón y se abre en su propia ventana.

Código: `apps/desktop/src/components/dev/DevtoolsDrawer.tsx`.

## 3a. Capturas como evidencia (#134, #136, #139)

`screenshot` acepta, además de `fullPage`:

| Argumento | Efecto |
|---|---|
| `selector` | Captura sólo ese elemento (CSS; se lleva a la vista; el primero visible). |
| `clip: {x, y, w, h}` | Región en píxeles CSS de documento; la página se desplaza a ella y se restaura al terminar. |
| `scale` (1 a 3) | Píxeles de salida por píxel CSS en una región o en el viewport. Sin `scale`, una captura normal sale a la densidad de la pantalla y una región a 1. |
| `mask: [selectores]` | Pinta cajas opacas sobre esos elementos **antes** de que el motor haga la imagen. |
| `annotate: [formas]` | Marca la captura con flechas, círculos, recuadros, texto, números de paso y un resaltado (ver abajo). |
| `drawer: true` | Dibuja el panel Network encima del viewport; con `requestId` (id o `seq`) y `detail: 'response'\|'preview'\|'timing'` abre esa petición. |
| `devtools: true` | Lo que ve el usuario: devuelve **dos imágenes**, la página (con los mismos `mask` y tapado) y el cajón DevTools **real** de esa pestaña, en la vista en que esté (issues, network, console, performance). Ábrelo antes con `devtools_show`. |

`devtools: true` fotografía la ventana de Astral recortada al rectángulo del
cajón de esa pestaña (nunca otros paneles ni el chat) y se **rechaza** si algo
no se puede garantizar: faltan los grupos read, network o console; la captura de
la pestaña no guarda cuerpos para agentes (el cajón los muestra); el cajón tiene
historial anterior al momento en que la pestaña se compartió con la IA (el
cajón se pinta del feed del usuario, que guarda más que el log del agente);
hay un menú o diálogo encima; o el cajón cambió mientras se fotografiaba. No
se combina con `fullPage`, `selector`, `clip`, `scale` ni `drawer`, y no existe
dentro de `run_script` ni de un test. Verificado sólo con tests unitarios; falta
la prueba e2e en la app real (macOS primero; GTK y WebView2 usan la misma ruta,
sin verificar).

Límites (un valor fuera de rango es un error, no se recorta): `scale` de 1 a 3;
`clip.w` y `clip.h` de 1 a 16384 px CSS; la imagen final, como mucho 4096 px por
lado y 8 MiB; hasta 50 selectores en `mask`. `fullPage` no se combina con región,
`scale` ni `drawer`; `selector` y `clip` son excluyentes; el cajón va sobre el
viewport (sin región).

**Tapado.** Los campos de contraseña (`input[type=password]` y los
`autocomplete` de contraseña) se tapan **siempre** en las capturas del agente y
de los test runs; `mask` añade los que el agente indique. Es una ayuda, **no una
garantía**: cubre el documento y sus shadow roots abiertos, no iframes ni
`canvas`, ni un dato que la página muestre de otra forma. Si el tapado falla, la
captura falla: nunca sale sin tapar. Las señales de acción no salen en ninguna
captura.

**El cajón de la captura no es el del usuario.** El cajón real vive en la
ventana de Astral, junto a otros paneles; la captura del agente lo redibuja sobre
la página con **los mismos datos ya redactados** que devuelve `network_requests`
(el feed de `capture.rs`: URL sin tokens, cuerpo sin campos secretos) y nada más:
método, URL, estado, duración y el cuerpo o los tiempos de la petición elegida.
No hay pestaña Headers, ni siquiera con cabeceras redactadas. Necesita el grupo
`network` (si no, error). Todo texto entra como texto, nunca como HTML.

Dentro de un test, `astral.screenshot({name, ...})` acepta los mismos
argumentos; fuera, es la herramienta. Motores: macOS (WKWebView) y Windows
(WebView2, por CDP) capturan a la resolución pedida; en Linux (WebKitGTK) la
región debe estar dentro del área visible y `scale` amplía los píxeles del
motor (no añade detalle). Verificado de extremo a extremo sólo en macOS
(`engine_e2e`); Linux y Windows no verificados.

### Anotaciones en capturas

`annotate` (en la herramienta `screenshot` y en `astral.screenshot({ name, annotate })` dentro de un test o `run_script`) dibuja marcas sobre la página justo antes de la foto y las quita después: van en los píxeles, así que salen igual en `report.html`, `guide.md`, `guide.html`, el Word y la grabación. Se dibujan como SVG en la misma capa oculta (shadow root cerrado, mundo aislado) que `mask` y el panel Network, por debajo de las cajas que tapan contraseñas: una contraseña sigue tapada aunque una marca caiga encima.

```js
await astral.screenshot({ name: 'sign-up', annotate: [
  { shape: 'arrow', to: { role: 'button', name: 'Create account' }, text: 'Click here' },
  { shape: 'circle', target: { css: '#avatar' } },
  { shape: 'rect', target: { ref: 'e12' }, color: 'blue' },
  { shape: 'text', at: { x: 40, y: 80 }, text: 'Step 2: your details' },
  { shape: 'step', target: { role: 'textbox', name: 'Email' }, n: 1 },
  { shape: 'highlight', target: { css: 'form' } },
]});
```

| Forma | Qué pinta | Campos |
|---|---|---|
| `arrow` | Flecha hacia el objetivo, que se detiene en el borde del elemento | `to` (o `target`), `from` opcional (por defecto encima de la parte derecha del objetivo, o debajo si no hay sitio), `text` opcional junto a la cola |
| `circle` | Elipse alrededor del elemento (una píldora ajustada si es muy ancho) | `target`, `text` opcional encima |
| `rect` | Recuadro alrededor del elemento | `target`, `text` opcional encima |
| `text` | Etiqueta | `at: {x, y}` o `target`, `text` obligatorio |
| `step` | Número en un círculo relleno, a la izquierda del elemento y centrado (encima de su esquina superior izquierda si no hay sitio), sin taparlo | `target`, `n` (1 a 99) |
| `highlight` | Oscurece todo menos el objetivo, que lleva un anillo blanco con borde oscuro para que se vea también en páginas oscuras | `target` |

- **Objetivo:** el mismo localizador que las acciones (`{role, name}`, `{text}`, `{css}`, con `nth`/`exact`), un `{ref}` de un snapshot, o un punto `{x, y}` en píxeles CSS de **documento**. Se resuelve al hacer la captura.
- **Fijo, sin CSS libre:** `color` es uno de `red` (por defecto), `blue`, `green`, `orange`, `yellow`, `purple`, `black`, `white`; el grosor y la tipografía son fijos. El texto entra sólo como `textContent`, máximo 120 caracteres y con la misma limpieza de caracteres de control y bidi que los textos de la guía. Máximo 20 formas por captura.
- **Errores claros:** forma desconocida, falta `target`, `text` o `n`, o un objetivo que no se encuentra fallan la captura nombrando el índice (`annotate[1] (rect): the target: no visible element matches …`). Nada se fotografía a medias.
- **Composición:** funciona con `fullPage`, `selector`, `clip`, `scale`, `mask` y `drawer`. Sin región ni `fullPage`, el primer elemento fuera de la vista se desplaza a la vista (y se restaura al terminar); con una región, un objetivo fuera de ella simplemente no sale.
- **Alcance:** iframes y `canvas` sólo por coordenadas. No marca imágenes ya guardadas ni hay edición a mano. En un motor que no pinta páginas (el runner sin navegador) la captura es un snapshot de texto y `annotate` no tiene efecto.
- Verificado con tests unitarios (validación en Rust y dibujo en jsdom) y de extremo a extremo en macOS (WKWebView) con `engine_e2e`, que mira píxeles reales; Windows (WebView2) y Linux (WebKitGTK) no verificados.
- Una captura anotada lo dice: el resultado de la herramienta trae `annotated` (marcas dibujadas) y, si alguna cae fuera de la imagen, `outsideTheImage`; en un test run el informe marca la captura como «annotated». Si un elemento anotado se mueve mientras se hace la foto (una animación), la captura se descarta con un error. Un objetivo recortado por un contenedor con scroll se lleva a la vista; uno recortado sólo en parte se deja donde está.

## 3b. Señales de acción (#112)

Cuando un agente actúa en una pestaña compartida, quien la mira ve **su puntero**
deslizarse hasta el elemento, un **destello** al hacer clic y un **anillo** en el
campo mientras se escribe. Se aplica a `click`, `type`, `select` y `press_key`
(también dentro de `batch` y `run_script`, y en el modo Browse del chat, que usa las
mismas herramientas). Ajuste en el JSON de Developer mode
(`devmcp-settings.json`, camelCase):

```json
{ "actionCues": { "enabled": true, "moveMs": 180 } }
```

- Activado por defecto; `moveMs` (0 a 1000) es lo que tarda el puntero y lo que
  espera la acción antes de actuar. Ese tiempo no cuenta en `Action.ms` de los
  informes. Los archivos de ajustes anteriores cargan con el valor por defecto.
- Los estilos son una hoja de estilo construible (`adoptedStyleSheets`), así que
  una CSP estricta (`style-src 'self'`) no los bloquea.
- Se dibuja en el mismo anfitrión y shadow root cerrado que los marcadores de
  test runs (mundo aislado, `pointer-events: none`, `aria-hidden`), con
  transiciones CSS y sin bucle de animación: `snapshot`, `find`, `verify_*`,
  `elementFromPoint` y el diseño de la página no lo ven, y no escribe en la
  consola. Se retira solo tras ~1,6 s sin actividad.
- **Lo que una página puede ver.** El anfitrión es un elemento más del DOM
  (`astral-test-marker`), así que una página puede observar que **aparece** y
  desaparece (un `MutationObserver`, `document.documentElement.children`).
  No expone ningún objetivo ni texto: el contenido está en un shadow root
  cerrado. Desactivar `actionCues` lo elimina por completo: sin cue no se crea
  ningún elemento.
- Si la página navega mientras el puntero se desliza, la acción se rechaza
  (`the page changed while the pointer moved`) y no se envía ninguna entrada al
  documento nuevo: las operaciones siguientes llevan el id del documento del cue.
- Nunca muestra lo escrito; en un campo sensible sólo hay anillo. Si un test run
  con marcadores (`record` distinto de `off`) ya dibuja la acción, no se duplica
  ni se espera.
- Las capturas de pantalla y los fotogramas de la grabación ocultan antes el
  puntero: nunca aparece en ellas.
- **`astral-test` (headless, CI) no muestra nada** ni espera: su `Host` no
  implementa `action_cues`.
- Verificación: tests de orden de operaciones en `crates/astral-mcp/tests/actions.rs`;
  `engine_e2e` comprueba en un WKWebView real que el puntero no cambia
  `elementFromPoint`, ni el snapshot, ni `find`/`verify_element`, ni la consola,
  ni la captura. Windows (CDP) y GTK: no verificado localmente, sólo en CI.

## 3c. Peticiones desde la página y valores sin pasar por el modelo (#138, #139)

Dos capacidades de `run_script` que abren un canal que el modelo no ve del todo.
Por eso están acotadas, y esta sección dice lo que **no** se puede garantizar.

### `astral.fetch(url, init)` (herramienta `page_fetch`, grupo `fetch`)

El grupo `fetch` está **apagado por defecto** y se activa en Ajustes → Desarrollador
(«Enviar peticiones»): con él encendido el agente puede enviar peticiones, también
`POST` y `DELETE`, con tu sesión al sitio de la pestaña compartida. Sin él,
`page_fetch` no aparece y `astral.fetch` en un script se rechaza con un mensaje que
lo explica. Que `interact` esté activo no basta.

Hace una petición HTTP **desde la página de la pestaña**, con su sesión (cookies,
`credentials: 'same-origin'`). Pasa por el mismo `fetch` que captura la red, así
que aparece en Network (`networkRequests`, cajón de DevTools) con sus cabeceras y
cuerpos, redactados igual que cualquier petición. `init` es `{method, headers,
body, tabId}`; devuelve `{status, ok, headers, body, bodyNote?, redirected?}`.

```js
const me = await astral.fetch('/api/me');
await astral.fetch('/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x' }) });
```

Reglas (la lógica está en `crates/astral-mcp/src/pagefetch.rs`):

- **Sólo el origen de la pestaña** (relativo o absoluto, mismo esquema, host y
  puerto). Otro origen, otro puerto, `user:pass@` o un esquema que no sea
  http(s) se rechazan **antes de enviar**. Se comprueba con la URL del motor, otra
  vez justo antes de la petición y una tercera dentro de la página, en la misma
  tarea que el `fetch` (si la pestaña navega entre medias, no sale).
- **Redirecciones: no se siguen** (`redirect: 'manual'`). Una redirección vuelve
  como `redirected: true`, sin cuerpo; el script pide la URL final si es del mismo
  origen. Así ninguna redirección puede llevar la petición a otro sitio.
- **Métodos:** `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`.
- **Cabeceras:** nunca `Authorization`, `Cookie`, `Proxy-*` ni ninguna cuyo nombre
  parezca una credencial (`*token*`, `*key*`, `*secret*`, `*session*`, `*csrf*`,
  `*auth*`…), sea cual sea el valor; tampoco `Host`, `Origin`, `Referer`, `Sec-*`
  ni `X-HTTP-Method-Override` y parientes (convertirían un `GET` en una escritura).
  Un valor que parece una credencial (JWT, `Bearer …`, clave con prefijo) también
  se rechaza. **No hay credenciales por nombre para cabeceras** (las credenciales
  de `.astral/config.json` se teclean en campos, no se envían en cabeceras), así
  que no hay forma de poner una. Una API que pida un token en cabecera se prueba
  desde la interfaz (`click` y `type`), no con `astral.fetch`.
- **Cuerpo:** una cadena, hasta 256 KB, nunca en `GET`/`HEAD`.
- **Respuesta:** sólo texto (JSON, XML, `text/*`, formularios, JavaScript), hasta
  1 MB, **redactada** como el log de Network (claves como `token` o `password`,
  JWT, `Bearer …`, cabeceras `Set-Cookie`). Lo que no es texto se describe, no se
  devuelve.
- **Es una acción.** Entra en el informe de la prueba como un paso (`page_fetch`,
  con `GET /ruta`, la URL redactada) y se anuncia en la pestaña con una etiqueta
  `astral.fetch GET /ruta` (señal de acción, sin el *query* ni el cuerpo).
- **Entornos protegidos (#97, #115).** Si el origen de la pestaña está protegido en
  el `.astral/config.json` de un proyecto conocido (raíces del cliente MCP y
  carpetas añadidas en Astral), **la propia herramienta** (también `page_fetch`
  directa, no sólo `astral.fetch`) envía únicamente `GET` y `HEAD` sin cuerpo; un
  `POST`/`PUT`/`PATCH`/`DELETE` se rechaza antes de enviar. Se planifica una sola vez
  la petición, se comprueba esa misma y se vuelve a leer la URL del motor justo
  antes de enviar: si el origen cambió, no sale. En una prueba guardada rige además
  la regla de las acciones: sólo pruebas `readOnly` aprobadas, y la comprobación
  falla cerrada (una URL ilegible o un error al planificar es un error, no un
  permiso). Un `POST` contra producción falla aunque la prueba sea `readOnly`.
  La herramienta directa también falla cerrada con un config ilegible: si el
  `.astral/config.json` de un proyecto conocido no se puede leer o no es válido, no
  se puede descartar que el origen esté protegido y sólo se envía `GET` o `HEAD`
  (un `POST`/`PUT`/`PATCH`/`DELETE` se rechaza) hasta que se corrija. Un proyecto
  sin `.astral/config.json`, o un proyecto que Astral no conoce, no protege nada.

Límites que no se pueden hacer cumplir:

- Un script que llama a `astral.fetch` **fuera de una prueba guardada** (un
  `run_script` suelto) no tiene la aprobación `readOnly` de una persona (no hay
  prueba): sólo le alcanza la regla de «sólo `GET`/`HEAD`» de arriba, y sólo si el
  origen está protegido en un proyecto conocido.
- **Integridad de la evidencia.** La petición sale **de la página**, por su
  `fetch`. Una página hostil puede observarla (ver URL, cabeceras y cuerpo),
  reemplazar `window.fetch` o falsificar entradas del log de Network y la respuesta
  que ve el script. Lo que devuelve `astral.fetch` y lo que se ve en Network es,
  como todo lo que viene de una página, dato no fiable: no es una prueba de lo que
  el servidor recibió o contestó.
- La petición sólo queda en el log de Network **mientras la captura está activa**
  (grupo `network` encendido y la captura instalada en la pestaña). Sin ella la
  respuesta sí se devuelve al script (redactada), pero no hay entrada en Network.
- El valor devuelto está redactado por forma (claves y patrones): un dato sensible
  sin clave reconocible (un número de documento en un campo `value`) **no se
  detecta**.
- Windows (WebView2/CDP) y el runner `astral-test` implementan lo mismo, pero no
  se han verificado; en Windows el código sólo se compila y prueba en CI (#34).

### `type` / `fill` con `fromEval`

`fromEval` escribe en un campo un valor **calculado en la propia página**, sin que
el valor vuelva al agente. Sirve para mover un dato (el email que devolvió otra
llamada) a una acción.

```js
await astral.fill({ locator: { role: 'textbox', name: 'Email' }, fromEval: "document.querySelector('#owner-email').textContent" });
```

- La expresión se evalúa **en la misma pestaña y el mismo origen** que el campo, en
  el momento de escribir: se comprueba el origen (URL del motor) antes, la propia
  página lo comprueba al evaluar, el campo debe estar en **el mismo documento** en
  que corrió la expresión, y el origen se vuelve a comprobar justo antes de teclear.
  No hay forma de leer en una pestaña y escribir en otra, ni de copiar de un sitio
  a otro. Los marcos de otro origen son inalcanzables por construcción (el motor no
  entra en ellos).
- Es una **evaluación de código**: exige el grupo `evaluate` (apagado por defecto);
  con él apagado la llamada se rechaza. La expresión corre en el mundo aislado (ve
  el DOM, no las variables globales de la página), como la herramienta `evaluate`.
- El valor **no sale de Rust**: no está en el resultado (`{typed: true, masked:
  true}`, sin longitud), ni en errores, el log de auditoría, los mensajes de
  progreso, los eventos de la app, los informes, el NDJSON/JUnit de `astral-test`
  ni los subtítulos de una guía (se muestra `••••••`, igual que una credencial
  tecleada por nombre). En una prueba se registra como secreto y se enmascara donde
  aparezca. Un error de la expresión se devuelve sin su mensaje (podría llevar el
  valor).
- Es una acción: las reglas de entornos protegidos se aplican como a `type`.
- El interruptor «campos de contraseña» sigue mandando: `fromEval` sólo escribe en
  un campo de contraseña si el usuario lo permitió.

Límites que no se pueden hacer cumplir:

- **El valor está en la página.** Una vez escrito en un campo normal, el agente
  puede leerlo con `snapshot`, `find` o `verify_value`, como cualquier cosa que la
  página muestre. `fromEval` evita que el valor pase por la respuesta de *esa*
  llamada, no que el agente lo vea después en la página.
- **Contraseñas:** se rechaza un valor igual a (o que contiene, si tiene ≥ 4
  caracteres) el contenido de un `input[type=password]` del documento. Es la copia
  directa; **no** detecta un valor transformado (invertido, troceado, en base64) ni
  un campo de contraseña dentro de un *shadow root* cerrado. No es una garantía;
  el agente con el grupo `evaluate` puede leer el DOM por otros medios.
- **También por la red.** Si el campo se envía en un formulario o una petición, el
  valor viaja en esa petición y puede volver al agente por el log de Network
  (`network_requests`, el cajón de DevTools). El log redacta por forma (claves y
  patrones), no por el valor que `fromEval` escribió.
- Los valores de menos de 4 caracteres no se buscan en informes y resultados
  (sustituir uno o dos caracteres estropearía todo el texto); el valor tampoco
  aparece allí por sí mismo.

## 3d. Subir archivos a la página (`upload`, #151)

El equivalente de `setInputFiles` de Playwright: el agente pone archivos del disco
en un `<input type=file>` y la página recibe los eventos `input` y `change`, como si
una persona los hubiera elegido. **Sólo los adjunta**: enviar el formulario es un
`click` en el botón de la propia página.

El grupo `upload` está **apagado por defecto** y se activa en Ajustes →
Desarrollador. Es un grupo aparte (como `fetch`) porque mueve datos de tu equipo a
una página web; que `interact` esté activo no basta. Sin él, `upload` no aparece y
`astral.upload` se rechaza con un mensaje que lo explica.

```js
await astral.upload({ locator: { css: 'input[type=file]' }, paths: ['shot.png', 'docs/report.pdf'] });
```

Argumentos: `tabId`, `ref` o `locator` (el input; uno oculto se encuentra con
`{css: 'input[type=file]'}`) y `paths` (de 1 a 10, absolutas o relativas a la raíz
del proyecto). Devuelve `uploaded: [{name, size, type}]`, `bytes`, `pageHolds` (los
archivos que la página dice tener), `target` y `navigated`; `acceptNote` avisa si un
archivo no encaja con el `accept` del input (es un aviso, no un bloqueo).

**El objetivo.** Un `input[type=file]`, por `ref` o `locator`. Si es una `<label>`
asociada a un input de archivo, o un elemento que contiene **exactamente uno**, se
sigue hasta él (`foundVia`). Cualquier otra cosa (un botón que abre el selector, un
contenedor con dos inputs) es un error que dice que apuntes al input y lista los
que hay. Un input `disabled`, `webkitdirectory` o sin `multiple` con varios archivos
se rechaza **antes** de leer nada del disco.

**De dónde se puede leer** (decisión del propietario): sólo

1. archivos dentro de la **raíz del proyecto del cliente MCP** (la misma de la que
   sale `.astral/`: una raíz que anuncia el cliente y que tiene `.astral/` o es un
   repositorio git), y
2. archivos dentro de las **carpetas que el usuario añade** en Ajustes →
   Desarrollador (lista aparte de los proyectos: un proyecto sirve para las
   pruebas, esto es lo que sale del disco).

Nada más. En el runner `astral-test` la raíz es la carpeta del proyecto.

**Toda raíz pasa las mismas comprobaciones**, venga de donde venga (las raíces del
cliente MCP, las carpetas de Ajustes, el `upload-folders.json` guardado): nunca la
carpeta personal ni una carpeta que la contenga, nunca una carpeta que contenga o
esté dentro de la carpeta de datos de Astral o de `ASTRAL_DEV_DIR`, nunca una que
esté dentro de un área de datos de aplicaciones del sistema (`~/Library` en macOS,
`%APPDATA%` y `%LOCALAPPDATA%` en Windows, las carpetas XDG de configuración, datos y
caché), nunca la raíz del sistema de archivos, y en Windows sólo una unidad local
(ni UNC ni rutas de dispositivo). Un archivo dentro de una de esas áreas se rechaza
aunque una raíz lo contenga (por ejemplo, por un enlace). Ajustes aplica la misma
función al añadir una carpeta (`astral_mcp::upload::check_folder`). No hay excepción
para `.astral/exports/`: todo lo oculto se rechaza.

Para cada ruta, en este orden (la lógica está en `crates/astral-mcp/src/upload.rs`):

- Una ruta con `..` se rechaza tal como está escrita.
- **Primero sólo texto, sin tocar el disco.** La ruta tal como está escrita (absoluta,
  o relativa a la primera raíz) debe empezar por una raíz, en la forma en que se dio
  o en la canónica; en Windows sólo se acepta el prefijo de una unidad local. Así una
  ruta UNC no hace que Windows contacte con un servidor SMB remoto (y filtre NTLM) ni
  `/net/<host>` hace que macOS monte un recurso: nada fuera de una raíz se consulta
  nunca con `stat`.
- **Nada oculto**: ningún componente por debajo de la raíz puede empezar por `.`
  (`.env`, `.git/`, `.astral/secrets.local.json`, `.ssh/`). Se juzga sobre la ruta
  **tal como está escrita, antes de resolverla** (un `.env` que existe y uno que no
  reciben la misma respuesta) y otra vez sobre la canónica (un enlace visible a un
  archivo oculto se rechaza). En Windows cuenta también el atributo «oculto».
- **Nada que el `.gitignore` cubra**, con las reglas de git, desde la **cima real del
  repositorio** (la carpeta más cercana con `.git`, sea carpeta o archivo
  `gitdir:` de un worktree o un submódulo) hasta el archivo: el `.gitignore` de cada
  carpeta del camino, `info/exclude` del repositorio (del directorio común en un
  worktree) y el archivo global de exclusiones (`core.excludesFile`, leído de los
  archivos de configuración de git, nunca ejecutando git; si no, 
  `$XDG_CONFIG_HOME/git/ignore` o `~/.config/git/ignore`), `!` incluido. Las
  coincidencias no distinguen mayúsculas en macOS y Windows. **Si un `.gitignore` del
  camino no se puede leer, supera 1 MB o es un enlace, la subida se rechaza** (falla
  cerrado). No se juzgan las carpetas que van de la cima del repositorio a la raíz:
  la raíz la eligió el usuario. Una carpeta añadida por el usuario puede marcarse
  «permitir ignorados»; una raíz de proyecto no. Lo oculto se rechaza siempre.
- Se canonicaliza (los enlaces simbólicos se resuelven) y debe quedar dentro de una
  raíz permitida, también canonicalizada: un enlace que sale de la raíz falla aquí.
  «No existe» y «está fuera» dan **el mismo mensaje**, así que una ruta fuera no
  sirve para averiguar qué existe.
- Se abre recorriendo desde el descriptor de la raíz, componente a componente, con
  `openat(O_NOFOLLOW)` (Unix; como la exportación de `test_run_export`), así una
  carpeta cambiada por un enlace después de las comprobaciones se rechaza en vez de
  seguirse. Sobre el descriptor abierto: debe ser un **archivo regular** (no FIFO,
  dispositivo ni carpeta), con **un solo enlace duro** (`nlink == 1`; un enlace duro
  es el mismo contenido bajo un nombre que las comprobaciones no juzgaron, y se
  rechaza en cualquier raíz) y respetar el tamaño. En Windows no hay `openat`: se
  rechazan enlaces en el camino, se abre con `FILE_FLAG_OPEN_REPARSE_POINT` (un punto
  de reanálisis se rechaza, no se sigue) y la ruta del propio descriptor
  (`GetFinalPathNameByHandleW`) debe ser la canónica ya juzgada. Sin verificar en
  Windows (se compila y se prueba en CI, ver #34).
- **Límites:** 25 MB por archivo, 50 MB y 10 archivos por llamada. Se comprueban en
  el descriptor abierto antes de leer ningún byte; un archivo que crece mientras se
  lee se corta.

**La página nunca ve una ruta.** Rust lee los bytes y los entrega a la página en
trozos de 3 MB por `call_isolated` (nombre, tipo MIME por extensión y bytes); la
biblioteca de la página arma el `FileList` con un `DataTransfer` (no hay
`setInputFiles` nativo en una página) y dispara `input` y `change`. Lo mismo en los
cuatro motores (WKWebView, WebKitGTK, WebView2 y el runner CDP), sin código por
motor. No se usa `DOM.setFileInputFiles` de CDP: necesita rutas reales, y darle una
ruta al navegador saltaría el recorrido con `openat` y sacaría la ruta del límite de
Rust. Un motor sin `DataTransfer` (Lightpanda) responde con un error claro.

- **Es una acción.** Se anuncia en la pestaña con una etiqueta `astral.upload` y los
  nombres y tamaños (nunca rutas), igual que `astral.fetch`, pero **esa marca es una
  cortesía: la subida no depende de ella** y sigue adelante aunque las marcas estén
  apagadas. Entra en el informe de la prueba como un paso (`upload`, con los nombres
  de los archivos).
- **Qué queda registrado, siempre** (con marcas o sin ellas), justo antes de enviar
  el primer byte: una línea `upload_files` en el registro de auditoría
  (`AuditRecord.detail`: `{origin, files: [{name, size}], bytes}`; nombres de archivo
  y tamaños, **nunca rutas**, y el origen que WebKit informa de la pestaña), la misma
  información en el evento de actividad (`devmcp:activity`, campo `detail` sólo en
  `upload_files`) y un evento propio `devmcp:upload` (`UploadNotice`: sesión, cliente,
  pestaña, origen, archivos, bytes) para que la app lo muestre fuera de la página
  (por ejemplo en el panel MCP de la pestaña). La llamada `upload` en sí se registra
  después como cualquier herramienta (`ok` o el error).
- **Nombres reservados.** `baseUrl`, `env` y los nombres con `$` son de la ejecución: `request_env`, las variables de una ejecución (`vars` de `request_run`) y el panel se niegan a definirlos, para que una variable no sustituya la URL base a la que se envía la petición. Un `.astral/config.json` que ya los tenga sigue cargando, pero se ignoran con un aviso.
- **Importar sobre peticiones existentes.** Si un `request_openapi_import` sustituiría peticiones guardadas con el mismo id, abre la misma confirmación nativa de borrado («N existing saved request(s) … would overwrite»); sin aprobación no se importa nada. El importador del panel no cambia.
- **Qué va fuera de la línea de cierre.** Nuestra línea de cierre solo lleva números e ids propios: el nombre de una colección y la URL base de un entorno (texto del archivo) van en el bloque no confiable o en `data`.
- **Una carpeta cambia mientras se pregunta.** `request_folder delete` comprueba que la carpeta existe antes de preguntar y borra solo el conjunto de peticiones que el usuario vio; si cambió durante el diálogo, se rechaza y no se borra nada. Renombrar una carpeta que ya se movió informa de lo que no pudo seguir (`notFollowed`: una colección ilegible, el orden) en vez de dar error.
- **Entornos protegidos.** Si el origen de la pestaña está protegido en el
  `.astral/config.json` de un proyecto conocido, `upload` se rechaza **siempre**
  (subir un archivo local a una página de producción nunca es una lectura). Falla
  cerrado: un config ilegible, o una pestaña que no es http(s), también se rechazan.
  Se consultan **todos los proyectos que la app conoce** (las raíces de todos los
  clientes conectados, los proyectos añadidos y las carpetas de subida), no sólo los
  de la sesión que pide. El origen se vuelve a leer justo antes de enviar los bytes.
- **`astral-test`:** `--allow-upload` (apagado por defecto, como `--allow-fetch`).

Estado de la verificación: las reglas de rutas y la herramienta tienen tests
unitarios y de integración con una página simulada, y la biblioteca de la página se
prueba con jsdom. **Aún no se ha ejecutado de extremo a extremo** en una vista web
real (WKWebView, WebKitGTK, WebView2 ni Chrome por CDP; la página `/upload` de
DevLab está preparada para ello) y Windows no está verificado (#34).

Límites que no se pueden hacer cumplir:

- Los bytes llegan **a la página**: una página hostil puede leerlos (es el
  propósito) y el sitio los recibirá si envías el formulario. El agente decide a
  qué página y qué archivos, dentro de las carpetas permitidas.
- Una raíz de proyecto que sea muy amplia (un repositorio en `~`) deja subir
  cualquier archivo no oculto ni ignorado de ella. Por eso las carpetas añadidas
  rechazan la carpeta personal entera y la carpeta de datos de Astral.
- Un enlace simbólico **dentro** de una raíz que apunte a una ruta UNC se resuelve en
  macOS y Linux antes de saber adónde lleva; en Windows se rechaza antes de resolver
  (sin verificar, #34). El archivo global de exclusiones y los `include` de la
  configuración de git no se siguen más allá de lo que se describe arriba.
- Las repeticiones de una prueba guardada desde el panel de Astral (sesión 0) leen
  **sólo** de la raíz del proyecto al que pertenece la prueba y de las carpetas de
  Ajustes; nunca de las raíces de otros clientes conectados. (Las demás herramientas
  de proyecto siguen viendo las raíces de todos los clientes.)

## 3e. Control de pestañas por el agente (#162)

- **`activate_tab {tabId}`** (grupo `navigate`): trae al frente el panel de una pestaña
  **compartida** (lo restaura si estaba minimizado u oculto). Es un evento
  `devmcp:activate-tab` que el lienzo atiende (`store/devmcp.ts`, `handleActivateTab`):
  sólo cambia el orden de los paneles, nunca pide al sistema que traiga la ventana de
  Astral al frente, así que la app que estás usando conserva el foco. `list_tabs`
  muestra `active: true` en la pestaña que quedó delante.
- **`close_tab {tabId, force?}`** (grupo `navigate`): cierra una pestaña. Una que abrió
  el agente con `open_tab` se cierra sin más; una que abriste tú se rechaza salvo que
  actives `tabsManage` ("Gestionar pestañas", apagado por defecto y marcado como
  arriesgado en Ajustes → Desarrollador). Nunca cierra la última pestaña del navegador
  ni una pestaña con un formulario a medio rellenar (campos con texto escrito y no
  enviado; sólo se cuenta, nunca se lee el valor, y los campos de contraseña ni se
  miran) salvo con `force: true`. Sólo pestañas compartidas, y no en pestañas de
  streaming.
- **Pestañas del agente sin pausa en segundo plano.** WebKit y WebView2 pausan o
  frenan las vistas ocultas (`requestAnimationFrame`, temporizadores, animaciones;
  `document.visibilityState` pasa a `hidden`). Mientras haya un cliente MCP conectado
  y Developer mode activo, una pestaña **compartida** de navegador se "aparca" fuera de
  pantalla **sin ocultarla** (`park_webview`, que para el resto de pestañas sí llama a
  `hide()`), así que se sigue renderizando como visible: `visibilityState` es `visible`
  y la animación avanza. En macOS además se fija
  `WKPreferences.inactiveSchedulingPolicy = .none` (macOS 14+; en un sistema anterior
  el selector no existe y se registra y se ignora); en WebView2,
  `Emulation.setFocusEmulationEnabled` y `Page.setWebLifecycleState active`; WebKitGTK
  no tiene API equivalente y no hace nada. Se revierte al dejar de compartir la
  pestaña, al desconectarse el último cliente, al apagar Developer mode o al cerrarla.
  **Coste:** la pestaña sigue gastando CPU aunque no se vea.
- **Compartir automáticamente por origen.** `devmcp-autoshare.json` (junto a los ajustes
  de Developer mode; comandos `devmcp_get_auto_share` / `devmcp_set_auto_share`, sólo la
  ventana principal): `{enabled, rules: [{origin, confirmedPublic}]}`. Apagado y vacío
  por defecto. Una regla es **un origen exacto** (esquema, host y puerto, p. ej.
  `http://localhost:8013`): sin comodines, sin ruta, y `localhost:8014` o
  `https://localhost:8013` no entran. Los orígenes locales (`localhost`, `127.0.0.1`,
  `*.localhost`) se aceptan tal cual; uno público necesita `confirmedPublic: true`, que
  la interfaz sólo debe poner tras un aviso. Se comprueba al guardar y otra vez al
  comparar, así que un fichero editado a mano no se salta la confirmación (un fichero
  no aceptable cuenta como "apagado"). Una pestaña **nueva** de navegador cuyo origen
  coincide sale compartida, con Developer mode activo, y emite el mismo
  `devmcp:tab-shared` (con `auto: true`) para que salga el indicador de IA y se pueda
  dejar de compartir con un clic. No se aplica a pestañas del chat de Astral ni a una
  pestaña que ya existe y navega a ese origen. Una pestaña que compartió una regla deja
  de estar compartida en cuanto una navegación confirmada (`Started`, y `Finished` para
  la dirección tras las redirecciones) la lleva a un origen que ninguna regla lista,
  o si se apaga el interruptor; una que la persona compartió a mano no se toca.
  Compartir no da acceso al gestor de contraseñas.
- Interfaz: el interruptor `tabsManage` está en la lista de grupos de Ajustes. La fila
  **Compartir pestañas con la IA automáticamente** (Ajustes → Developer, bajo "Carpetas
  de subida"; `components/settings/AutoShareCard.tsx`) lee y guarda con
  `devmcpGetAutoShare` / `devmcpSetAutoShare`, siempre el objeto completo, y muestra lo
  que Rust devolvió (orígenes normalizados). Tiene un interruptor (apagado por defecto),
  la lista de orígenes con la etiqueta "Este equipo" o "Sitio público", un botón
  "Quitar" por origen (un clic, sin confirmación) y un campo para añadir. La entrada se
  valida y normaliza con `lib/autoshare-origin.ts` (gemelo de `parse_origin`): comodines,
  rutas, parámetros, credenciales y esquemas distintos de http/https se rechazan con un
  mensaje en línea y no se envía nada a Rust; un duplicado y el tope de 20 también. Un
  origen local se añade directamente; uno público abre un aviso (la IA verá las páginas de
  ese sitio en cada pestaña nueva, nunca tus contraseñas) y sólo al aceptar se guarda con
  `confirmedPublic: true`. Si Rust rechaza el guardado, se muestra su mensaje y la lista
  no cambia. La fila dice que sólo se aplica con Developer mode activo y a pestañas
  nuevas del navegador.
- Verificación: `examples/agent_tools_e2e.rs` (macOS) con la página `/raf.html` de DevLab.
  Linux y Windows: no verificado (#34); el código CDP de Windows y el de GTK sólo se
  compilan.

## 3f. Pestañas en ventana propia y una ventana por agente (#165)

Una pestaña de navegador puede vivir en una ventana del sistema en vez de en el lienzo.
Hay dos tipos y los dos mueven o crean la vista web **sin recargar la página** (la
vista se mueve con `Webview::reparent` de Tauri 2; el `performance.timeOrigin`, la
sesión y lo que estuviera a medias se conservan).

- **Desacoplada** (`astral-tabwin-<n>`): el usuario saca un panel del lienzo.
  `browser_detach {tabId}` devuelve `{windowLabel}`; `browser_attach {tabId}` lo
  devuelve al lienzo y cierra la ventana. Cerrar la ventana con el botón del sistema
  equivale a `browser_attach` (la página no se destruye). Al cerrar Astral las ventanas
  desacopladas se guardan en `tabwin.json` (etiqueta y posición, validado al leer, sin
  datos de la página) y la siguiente vez el lienzo, al reabrir ese panel con
  `browser_tab_open` como siempre, lo recibe de vuelta en su ventana.
- **De un agente** (`astral-agentwin-<agente>[-<proyecto>]-<dueño>[-<n>]`, sólo Developer mode; `<dueño>` es una
  etiqueta corta de la clave de propiedad del agente, la del puente):
  con el ajuste `agentWindows` (por defecto **activado**, `AGENT_WINDOWS_DEFAULT` en
  `crates/astral-mcp/src/policy.rs`; se guarda con los demás ajustes de
  `devmcp-settings.json`), `open_tab` de un cliente MCP abre la pestaña en la ventana de
  ese cliente, titulada `<nombre del cliente> · <carpeta del proyecto>` (el
  `clientInfo.name` del MCP y el nombre de la carpeta raíz del proyecto si se conoce).
  Si ese cliente ya tiene ventana, la pestaña va a ella (varias pestañas, una visible a
  la vez; la nueva pasa al frente). Dos clientes con nombre distinto, el mismo en dos
  proyectos, o dos sesiones del mismo cliente en el mismo proyecto, tienen ventanas
  distintas y pueden probar a la vez (la segunda con título `… (2)`). La ventana es de
  quien la creó: el id de la ventana de otro agente no se acepta como `window`. No se recuerdan al
  reiniciar: la sesión MCP no sobrevive.
  - `open_tab {url, window?, profile?}`: `window` es `"main"` (el lienzo, como antes),
    `"new"` (otra ventana del agente) o el id de una ventana **propia** que dio
    `list_tabs`; un id desconocido, el de otro agente, o el de una ventana desacoplada del usuario, es un
    error. `profile: "ephemeral"` abre la pestaña con un almacén de cookies propio y
    privado (el mismo mecanismo de "Abrir esta página en un perfil"), para que dos
    agentes prueben la misma app con usuarios distintos sin compartir sesión. Sin
    `window` manda el ajuste y, sin nombre de cliente, el lienzo.
  - `list_tabs` informa `window` en cada pestaña: `main` o el id de la ventana.
  - `activate_tab` sobre una pestaña de otra ventana la pone visible en su ventana y
    trae esa ventana al frente **dentro de Astral**; no roba el foco a otra app (en
    macOS `orderFront:` sin activar la aplicación, salvo que Astral ya sea la app
    activa; en Windows sólo `show`, sin `set_focus`). No verificado a mano que el
    foco de otra app se conserve: sólo está comprobado que la ventana pasa al frente.
  - Cerrar la última pestaña de una ventana de agente cierra la ventana. Cerrar la
    ventana a mano cierra sus pestañas. Parar o apagar Developer mode deja las ventanas
    abiertas y las pestañas dejan de estar compartidas, como hasta ahora.
- **Una pestaña es de quien la abrió** (#165). Una pestaña abierta con `open_tab` pertenece
  al agente que la abrió; otro cliente MCP no puede actuar sobre ella (`navigate`, `back`,
  `forward`, `reload`, `hard_reload`, `click`, `type`, `press_key`, `select`, `scroll`,
  `upload`, `evaluate`, `page_fetch`, `stream_send`, `activate_tab`, `close_tab`,
  `devtools_show`, ni un `test_run` que apunte a ella) y recibe un error que nombra al dueño
  y sugiere `open_tab`. Las herramientas de sólo lectura (`snapshot`, `read_page`, `find`,
  `screenshot`, `network_requests`, `console_messages`, `streams_list`, `stream_messages`,
  `page_performance`, `errors`, `wait_for`, `verify_*`, un `batch` de lecturas) también se
  rechazan, **salvo que la persona haya compartido esa pestaña explícitamente** (el
  interruptor de compartir de la interfaz, después de que el agente la abriera): entonces
  otro agente puede leerla, nunca manejarla. La persona, desde la interfaz, siempre puede.
  Las pestañas que abrió la persona y compartió siguen siendo de uso común, como antes;
  las de streaming y las del chat de Astral no tienen dueño. `batch`, `run_script`, las
  pruebas guardadas y los recursos del Error Inbox pasan por la misma comprobación.
  - **Clave del dueño.** El proceso del puente `astral-mcp` manda en el apretón de manos un
    id aleatorio (`bridge_id`, 128 bits en hexadecimal) que conserva en cada reconexión.
    Se eligió ése y no el id de sesión MCP (una reconexión crea una sesión nueva, #148/#159)
    ni `clientInfo.name` (dos ventanas del mismo cliente comparten nombre y se pisarían).
    Una conexión sin `bridge_id` (un puente antiguo, un socket directo) cae al id de sesión:
    es su propio agente mientras dure la conexión. El nombre del cliente sólo se usa para
    mostrar quién es el dueño.
  - **Cuándo se libera.** La propiedad dura **hasta que se cierra la pestaña**; no se
    libera cuando el dueño se desconecta (un corte de conexión no debe abrirla a los
    demás, y la persona puede cerrarla o compartirla). Un cliente que se reinicia es un
    puente nuevo y abre otra pestaña con `open_tab`.
  - `open_tab` devuelve también `window` (`main` o el id de la ventana donde se abrió).
    `list_tabs` añade `mine: true|false` a cada pestaña y, en la de otro agente, `owner`
    (su nombre de cliente); de una pestaña ajena sin compartir por la persona no da `url`
    ni `title` (vacíos).
  - La propiedad vive en memoria del servidor MCP: si se apaga Developer mode o se pulsa
    Stop (el servidor se recrea) se olvida, igual que las sesiones.
- Una pestaña en ventana propia **no está en el lienzo**: `browser_tab_set_bounds`,
  `browser_tab_hide`, `browser_tabs_hide_all` y `browser_tab_open` (sobre una pestaña
  existente) no la tocan, así que el lienzo puede seguir llamándolos para un panel que
  ocultó. Las reglas de compartir no cambian: el agente sólo ve lo compartido, y una
  pestaña de agente sale compartida como siempre.
- **Plataformas.** macOS: verificado (`examples/agent_tools_e2e.rs`). Windows: el código
  se compila y se prueba en CI, **no verificado en una máquina real** (#34). Linux:
  **desactivado**: WebKitGTK necesita la capa `linux_panels` para colocar una vista hija
  y sólo existe para la ventana principal; `browser_detach` y `open_tab {window: "new"}`
  devuelven un error claro y las pestañas de agente se abren en el lienzo.

### Contrato de la barra de la ventana (para la interfaz, `src/tabwin/`)

Cada ventana carga `tabwin.html` (entrada propia de Vite, como `pip.html`); esa vista se
llama igual que la ventana y es la **barra** (chrome). La página es otra vista hija
(`astral-tab-<id>`), que Rust coloca debajo de la barra y redimensiona con la ventana.
La barra mide 48 px (desacoplada) u 84 px (de agente, con la tira de pestañas); si la
interfaz mide otra altura, la dice con `tabwin_set_chrome_height`. Tauri deja de ver una
ventana como "webview window" en cuanto tiene una vista hija: en Rust se usa `get_window`.

Comandos de la barra (`capabilities/tabwin.json`; sólo las ventanas `astral-tabwin-*` y
`astral-agentwin-*`, cada uno comprueba en Rust que la ventana que llama es la que tiene
esa pestaña):

| Comando | Para qué |
|---|---|
| `tabwin_info()` | `WindowState` de la ventana: `windowLabel`, `kind` (`detached` \| `agent`), `title`, `client`, `project`, `chromeHeight`, `activeTabId`, `tabs[{tabId,title,url,active,shared,openedByAgent}]`, `agents[]` (clientes MCP conectados) y `developerMode` |
| `tabwin_set_chrome_height {height}` | altura de la barra en px CSS (16 a 400) |
| `tabwin_nav {tabId, action, url?}` | `back`, `forward`, `reload`, `hardReload`, `navigate` (+`url`) |
| `tabwin_activate_tab {tabId}` | ventana de agente: mostrar esa pestaña |
| `tabwin_close_tab {tabId}` | ventana de agente: cerrar esa pestaña (la última cierra la ventana) |
| `tabwin_set_shared {tabId, shared}` | el interruptor "compartida con la IA" |
| `browser_attach {tabId}` | ventana desacoplada: "Devolver al lienzo" |
| `browser_tab_set_zoom`, `browser_find`, `browser_find_go`, `browser_find_clear` | zoom y buscar (#156), sólo para la pestaña de la propia ventana |

Evento a la barra: `tabwin:state` (un `WindowState` completo) cada vez que cambia la
lista de pestañas, la activa, o una pestaña empieza o termina de cargar. La URL de una
SPA cambia sin carga: la barra relee `tabwin_info` cada segundo o así. El indicador de IA
sale con `tabs[].shared` y `agents` no vacío; el aviso del agente de una ventana de agente
es `client`.

Eventos a la ventana principal: `browser:detached {tabId, windowLabel, restored?}` (ocultar
el panel del lienzo y mostrar "Devolver al lienzo"), `browser:attached {tabId, closed?}`
(mostrar el panel y llamar a `browser_tab_set_bounds`; `closed` si la pestaña se cerró
estando fuera) y `tabwin:windows` (la lista `WindowSummary[]`, que también da el comando
`tabwin_list`). Comandos de la ventana principal: `browser_detach`, `browser_attach` y
`tabwin_list`. Tras reiniciar, el lienzo reabre sus paneles como siempre y consulta
`tabwin_list` (o escucha `browser:detached` con `restored: true`) para saber cuáles están
fuera. Una pestaña de agente no tiene panel: sale en `devmcp:status.sharedTabs` pero no
hay un panel del lienzo con su id.

Verificación: `examples/agent_tools_e2e.rs` (macOS): desacoplar y acoplar con el mismo
`performance.timeOrigin`, ventana restaurada de un fichero guardado, dos clientes MCP
abriendo a la vez cada uno en su ventana con capturas en paralelo, `window` y `profile`.
Las pruebas unitarias del enrutado y de la persistencia están en `src/tabwin/model.rs`.

## 3g. Conexiones en streaming: WebSocket, SSE y fetch en streaming (#161)

El agente puede ver lo que la página recibe y envía por conexiones que no son una
petición HTTP normal. Tres herramientas de lectura en el grupo `network` y una de
escritura en un grupo propio:

| Herramienta | Grupo | Qué hace |
|---|---|---|
| `streams_list {tabId}` | `network` | Lista las conexiones: `{id, kind: websocket \| eventsource \| fetch, url, state, protocol, messages, sent, received, bytes, buffered, dropped, next, canSend, closeCode?, error?, reconnects?, source?}` |
| `stream_messages {tabId, streamId, since?, direction?, limit?}` | `network` | Mensajes de una conexión, de más antiguo a más nuevo, con cursor (`nextSince`). Una línea por mensaje: `n hora dir tipo tamaño datos`. `dir` es `in` (del servidor), `out` (enviado por la página o por el agente) o `meta` (apertura, cierre con código y motivo, error) |
| `stream_wait {tabId, streamId?, match, direction?, since?, timeoutMs?}` | `network` | Espera un mensaje que cumpla `match`: `{text}`, `{regex}`, `{jsonPath, equals?}` (todo lo dado debe cumplirse). Mira primero lo que ya está en el búfer y luego lo nuevo; sin `streamId` vigila todas las conexiones de la pestaña. Devuelve `{matched, stream, message, waitedMs, nextSince}`; si no llega, `matched: false` (no es un error) |
| `stream_send {tabId, streamId, data, binary?}` | `streamSend` | Envía `data` por un WebSocket **abierto y abierto por la página**. Con `binary: true`, `data` es base64 de los bytes. Máximo 1 MB |

En un script y en las pruebas guardadas: `astral.streams.list/messages/wait/send`
(mismos argumentos y mismos grupos) y `astral.expect.stream(match, {streamId?,
direction?, since?, timeoutMs?})`, que espera como `wait` y **registra una aserción**
(`kind: "stream"`) en el informe; falla si no llega nada. `astral.help('streams')` lo
documenta.

**Qué se captura** (`crates/astral-mcp/js/capture.js`, mundo de la página, desde el
inicio del documento como el resto de la captura):

- `WebSocket` y `EventSource` son *Proxies* de los constructores nativos: el prototipo,
  `instanceof`, `readyState`, `binaryType`, los `onmessage`/`onopen`…, `addEventListener`,
  las constantes y las subclases son los nativos; `send` y `close` son Proxies de los
  métodos nativos. No cambian el comportamiento de la página.
- `fetch`: un cuerpo `text/event-stream`, NDJSON/JSONL se registra trozo a trozo (cada
  trozo con su hora) leyendo una **copia** (`clone`, un *tee*): la página lee la suya
  intacta. Un cuerpo de texto sin `Content-Length` sólo se considera un stream si sus
  trozos llegan espaciados (150 ms entre el primero y uno posterior); una respuesta
  chunked normal no ensucia la lista. La entrada de `network_requests` de ese fetch ya
  no espera al final del cuerpo (lleva `streamId`).
- Por conexión, un búfer de los **últimos 500 mensajes**; cada texto hasta 64 KB;
  un binario como su tamaño y los primeros 64 bytes en hexadecimal. 60 conexiones por
  documento (se descarta la cerrada más antigua) y 16 MB de texto en total entre todos
  los búferes. **No se drena**: Rust pregunta a la página al llamar a una herramienta,
  así que una página por la que nadie pregunta sólo paga el búfer. Una pestaña que el
  agente no puede alcanzar (sin captura completa) no registra nada.
- Los eventos con nombre de un `EventSource` (`event: price`) sólo se ven cuando la página
  escucha ese nombre con `addEventListener`.

**Redacción y cuerpos.** La URL y los mensajes pasan por la misma redacción que
`network_requests` (tokens en la query, campos sensibles de JSON, valores con forma de
credencial), en la página y otra vez en Rust. El contenido de los mensajes sólo se
conserva y se devuelve donde la pestaña guarda cuerpos para agentes (grupo `network`
activo): sin ello se devuelven tamaño y tipo, y `stream_wait` se rechaza porque no tiene
contra qué comparar. Una coincidencia se evalúa sobre el texto **ya redactado**, así que
no sirve para adivinar un secreto.

**`stream_send`** (grupo `streamSend`, apagado por defecto):

- Sólo en una **pestaña compartida** (no basta que el alcance la deje ver), nunca en
  pestañas de streaming (DRM), sólo en un `http(s)` y sólo en un WebSocket que la página
  abrió y está `OPEN`; nunca abre conexiones nuevas. En `EventSource` y fetch en streaming
  (de un solo sentido) se rechaza: para enviar a esos servicios ya está `page_fetch`.
- **Rechazado en entornos protegidos**, con las mismas reglas que `upload`: se consultan
  todos los proyectos que la app conoce, falla cerrado con un `.astral/config.json`
  ilegible, y en una prueba guardada también el entorno de la propia prueba.
- El origen de la pestaña se vuelve a leer justo antes de enviar y la página lo comprueba
  otra vez en la misma tarea.
- **Qué queda registrado, siempre**, justo antes de enviar: una línea `stream_send_message`
  en el registro de auditoría y en `devmcp:activity` (`detail`: origen, socket, URL con
  credenciales redactadas, tipo, tamaño, inicio redactado) y un evento propio
  **`devmcp:stream-send`** (`StreamSendNotice`: sesión, cliente, pestaña, origen,
  `streamId`, `url`, `kind` text|binary, `size`, `preview?` redactado) para que la app lo
  muestre fuera de la página, como `devmcp:upload`. En la lista de mensajes el envío
  aparece con `initiator: "agent"` (los de la propia página, `initiator: "page"`); en un
  informe de prueba, como acción `stream_send` con `initiator agent`, tipo, tamaño y el
  inicio del mensaje (redactado).
- **`astral-test`:** `--allow-stream-send` (apagado por defecto, como `--allow-upload`).

**Plataformas.**

| | Qué ve | Estado |
|---|---|---|
| macOS (WKWebView) | los sockets y fetch del documento principal, por el gancho de la página | **verificado de extremo a extremo** (`agent_tools_e2e`, sección #161, 35 comprobaciones contra DevLab `/streams.html` en un WKWebView real) |
| Linux (WebKitGTK) | igual | compila; el gancho de la página es JavaScript estándar, pero **no se ha ejecutado** en WebKitGTK |
| Windows (WebView2) | igual (gancho de la página; los eventos `Network.webSocket*` del protocolo no se leen en la app) | compila; **sin verificar en Windows** (#34) |
| `astral-test` con Chrome (CDP) | el gancho de la página **y** los eventos `Network.webSocket*` del protocolo (`Network.enable` más `Target.setAutoAttach` a Workers, que arrancan en pausa hasta que se activa su dominio Network) | los sockets que sólo ve el protocolo (los abiertos desde un Worker) salen con `source: "cdp"` y id `nws<N>`; se leen igual, no se pueden usar con `stream_send`. **Verificado** con Chrome 158 en macOS: colección `streams` de la fixture `devlab-ci` (3 pruebas, incluida `streams-worker`) |

Límites: el gancho de la página **no ve los sockets abiertos dentro de un Worker o un
iframe, ni los abiertos antes de que Astral empezara a vigilar la pestaña** (recarga la
pestaña); un fetch en streaming mantiene su copia leyéndose hasta que el servidor
termina o la página aborta la petición (si la página sólo cancela su lector, la conexión
sigue abierta por la copia). El cajón de DevTools lee las conexiones con el comando
`devtools_streams {tabId, streamId?, since?, limit?}` (sólo la ventana principal, sin la
política de agentes porque es la persona; las mismas formas y la misma redacción que
`streams_list` y `stream_messages`): sin `streamId` devuelve `{streams}`, con `streamId`
devuelve `{messages, nextSince, more}` (`since` es el cursor `n`, `limit` 1 a 500, por
defecto 100). La pestaña «Streams» del cajón, la fila de Ajustes (grupo de envío a
streams) y el aviso en el panel ya están en la interfaz.

DevLab tiene la página `/streams.html` para probarlo (ver su README).

### Novedades para los agentes y archivos de agente al día (#167)

- Las instrucciones del servidor terminan con un bloque "New in <versión>" y el
  mismo texto se lee como recurso `astral://whats-new` y prompt `whats-new`
  (`crates/astral-mcp/whats-new.md`, inglés, hasta 1200 bytes, escrito a mano).
  Así un agente sin la skill se entera en su primera sesión tras actualizar.
- Ajuste `autoUpdateAgentFiles` (por defecto activado): al arrancar una versión
  nueva, Astral renueva la skill, el subagente y las secciones de `AGENTS.md`
  que instaló y siguen llevando su marca, con copia de seguridad. Con el ajuste
  apagado, o si falla, el agente recibe en `instructions` una línea que le pide
  avisar a la persona, y la app muestra un aviso con botón Actualizar. Esa
  renovación automática no sigue enlaces simbólicos y se salta, con el motivo, un
  archivo o carpeta que no es del usuario o que el grupo u otros pueden escribir;
  `astral-mcp setup` sigue escribiendo a través de un enlace de dotfiles.
- Detalle y reglas: `docs/Astral_Integrations.md`, "Los agentes se enteran de lo
  nuevo".

## 3h. Servicios locales (#172)

Qué hay corriendo en este equipo mientras desarrollas: el panel «Servicios locales» (barra lateral, bajo Pruebas, sólo con Developer mode) y la herramienta MCP `services_list` leen lo mismo.

**Qué lista.** Los procesos del propio usuario que escuchan en loopback (`127.0.0.0/8`, `::1`) o en todas las interfaces, y los contenedores Docker que publican un puerto, unidos en una fila cuando el puerto coincide. Quedan fuera los que escuchan sólo en una IP de la LAN, el propio proceso de Astral y sus ayudantes (`astral-mcp`, `astrald`). Hasta 256 filas.

**Regla de relevancia.** Por defecto sólo se muestra lo que un desarrollador suele querer (campo `relevant`): cualquier fila con contenedor; un runtime de desarrollo por nombre (`node`, `bun`, `deno`, `python*`, `ruby`, `java`, `php`, `dotnet`, `cargo`, …) o la fontanería de Docker/OrbStack/Lima; y otro proceso (un binario Go o Rust) sólo si su carpeta de trabajo está dentro del home y no en una carpeta del sistema (`Library`, `AppData`). Los demonios y apps de escritorio (por ejemplo ControlCenter en el 5000) quedan ocultos. `includeAll` los muestra, y también los contenedores sin puerto publicado. Pedir un `port` concreto implica `includeAll` para ese puerto.

**Docker, sólo lectura.** Se habla con el socket de Docker (`DOCKER_HOST` sólo si es `unix://`; si no, `~/.docker/run/docker.sock`, `/var/run/docker.sock`, OrbStack, Colima, Rancher Desktop, `$XDG_RUNTIME_DIR/docker.sock`; en Windows la tubería `docker_engine`) con una única petición, `GET /containers/json`. Nunca `inspect`, `logs`, `exec`, ni arrancar o parar nada, ni la CLI de `docker`. De las etiquetas se conserva una lista cerrada (proyecto, servicio y carpeta de Compose). Sin Docker, el estado es `absent`; con el socket roto, `unreachable`. Tampoco se leen los argumentos ni el entorno de ningún proceso (llevan secretos).

**Comprobación HTTP (`probe`).** Opcional: `GET /` a `127.0.0.1:<puerto>` (o `[::1]`) construido en Rust a partir del puerto, nunca de un texto recibido. No sigue redirecciones (una redirección a otro host sólo se informa como `off-loopback`), sin proxy, sin cookies ni credenciales, 1,5 s, 64 KiB como máximo y sólo `text/html` para el `<title>`. Si el servidor no habla HTTP en claro se reintenta por HTTPS aceptando cualquier certificado, sólo para esa petición a loopback. Los puertos de bases de datos y brokers conocidos (22, 3306, 5432, 6379, 11211, 27017, 5672, 9092) no se tocan. El panel comprueba cada servicio nuevo una vez (caché de 30 s) y con «Comprobar». El título es texto de la página: no confiable.

**Panel.** Fila con punto de salud (2xx verde, 3xx azul, 4xx ámbar, 5xx o error rojo, gris sin comprobar), puerto y título, proceso o contenedor, carpeta, proyecto de Compose y estado. «Abrir» abre una pestaña del usuario en `http://localhost:<puerto>/`; esa pestaña no se comparte con la IA salvo que una regla de auto-compartir la alcance. También «Copiar URL» y «Comprobar». Las sugerencias de acceso guardado siguen las reglas de `docs/Astral_Passwords.md` (la pestaña con alcance `browser` no es elegible para rellenar).

**Agrupar, ocultar, organizar y detener.** Con muchas filas, el panel las agrupa por proyecto (campo `project` del snapshot: raíz, nombre y tipo `git`, `compose` o `astral`). Cada grupo se pliega (se recuerda en `localStorage`) y la raíz sale como ayuda al pasar el ratón; primero van los proyectos Astral, luego los demás por nombre y al final «Otros» (sin proyecto). El filtro cruza los grupos y también casa con el nombre del proyecto. Las acciones son iconos con nombre accesible y tooltip, y aparecen al pasar el ratón o con el foco del teclado: abrir, copiar URL, comprobar, mover a grupo, detener (tinte de peligro al pasar el ratón) y ocultar. Ocultar (fila o grupo) sólo la quita de la lista, no detiene nada; se guarda en `localStorage` (una fila se identifica por raíz del proyecto, nombre del proceso y puerto) y «Mostrar ocultos (N)» los enseña atenuados para volver a mostrarlos. **Organizar a mano**: arrastra la cabecera de un grupo para reordenarlo, una fila para reordenarla dentro de su grupo o soltarla sobre otro grupo (una asignación manual que prevalece sobre el proyecto detectado), o sobre la zona «Soltar aquí para crear un grupo nuevo». «Nuevo grupo» (icono +) crea un grupo propio con nombre editable (doble clic o icono de lápiz); borrarlo devuelve sus filas a su grupo detectado. La alternativa de teclado es «Mover a grupo…» en cada fila (un menú pequeño). Orden, grupos propios y asignaciones se guardan en `localStorage` (clave `astral.localServices.layout`, tolerante a un almacenamiento que falla) con los mismos ids estables que ocultar, así que sobreviven a los reescaneos; «Restablecer disposición» vuelve a la agrupación detectada. **Detener.** «Detener» (sólo filas de proceso, no contenedores) llama a `local_services_stop`: Rust pide una confirmación nativa, y si se rechaza no pasa nada; tras una parada confirmada se vuelve a escanear y, si el proceso sigue vivo, la fila muestra «Sigue en ejecución» con «Forzar» (SIGKILL, con otra confirmación). «Detener todo el grupo» llama a `local_services_stop_many` con las claves `p:` del grupo y **una sola** confirmación nativa; tras reescanear, el grupo muestra un resumen («Detenidos 3 · 1 siguen en ejecución · 1 rechazados») con «Forzar» para los supervivientes (otra llamada con `force` y sólo esas claves). Ocultar el grupo es aparte. Los rechazos (proceso ajeno, Astral mismo, contenedor) salen en la fila o en el resumen. No disponible en Windows.

**Herramienta `services_list`** (grupo `services`, activado por defecto, sin pestaña). Argumentos: `probe` (por defecto `false`), `port`, `includeStopped`, `includeAll`, `verbose` (añade pid, direcciones y puertos del contenedor). Una línea por servicio, sin pid, la carpeta relativa a `~`, y el bloque entero envuelto como no confiable (nombres de proceso, contenedor, imagen y títulos los controla lo que corre ahí):

```
:4561 node ~/dev/astral 200 "DevLab — Test store" agent=claude-code
:5433 docker shop-db-1 postgres:16 compose=shop running 2h -
2 services · docker: ok · open one with open_tab
```

Sin servicios: una línea que lo dice. La salida estructurada interna es el snapshot (`ServicesSnapshot`, camelCase), pero el agente sólo recibe las líneas. No está en `run_script` (`astral.call('services_list')` falla), ni en la lista del modo código, ni entre las herramientas del servicio en segundo plano. Para mirar uno, `open_tab` sobre `http://localhost:<puerto>/`.

**Atribución a un agente (`agent=`).** Sólo si es cierta, nunca una suposición: un proceso se atribuye al cliente conectado cuya raíz de proyecto contiene su carpeta de trabajo. Un contenedor sólo si su etiqueta de carpeta de Compose está dentro de esa raíz **y** su etiqueta de proyecto es el nombre que Compose deriva de la carpeta de la raíz (un autor de imagen controla las etiquetas, así que la carpeta sola no prueba nada); nunca por el proceso que posee el puerto. Si dos clientes distintos coinciden, o ninguno, no hay atribución. El panel recibe el mismo campo.

**Health por proyecto.** `.astral/config.json` puede fijar otra ruta que `/` por puerto (ver `docs/Astral_Tests.md`, clave `services`). Sólo se leen las de las raíces de los agentes conectados; una ruta inválida se descarta con un aviso.

Plataformas: macOS (`lsof` con ruta absoluta, sin permisos) y Linux (`/proc/net/tcp`) con pruebas unitarias e integración en Unix; Windows (`GetExtendedTcpTable`, tubería de Docker) se compila y prueba unitariamente en CI: **no verificado en Windows**.

## 3i. Peticiones guardadas (#173)

Probar una API sin salir de Astral: una petición HTTP se guarda en el repo como archivo, con variables, aserciones y medidas de tiempo; cada ejecución deja una evidencia que se pega en el ticket. La usan el panel «Peticiones» (barra lateral, bajo Pruebas y Servicios locales, sólo con Developer mode) y las herramientas MCP `request_*` (grupo `requests`, activado por defecto); ambos ejecutan el mismo código (`crates/astral-mcp/src/requests/`).

### Formato del archivo

`<proyecto>/.astral/requests/<carpeta>/<id>.json`, como mucho un nivel de carpeta (la carpeta es la colección). El id es `nombre` o `carpeta/nombre`, cada segmento de 1 a 64 caracteres `a-z`, `0-9`, `-`. Máximo 500 peticiones por proyecto y 512 KB por archivo; no se lee ni se escribe a través de enlaces simbólicos. Se versiona con el repo.

```json
{
  "version": 1,
  "name": "Create order",
  "ticket": "Perseusoft/astral#173",
  "method": "POST",
  "url": "{{baseUrl}}/api/orders",
  "query": { "dryRun": "true" },
  "headers": { "content-type": "application/json", "authorization": "Bearer {{apiToken}}" },
  "body": { "type": "json", "json": { "sku": "{{sku}}", "qty": 2 } },
  "transport": "auto",
  "expect": {
    "status": 201,
    "maxMs": 800,
    "contains": "pending",
    "jsonPath": [ { "path": "$.id", "exists": true }, { "path": "$.status", "equals": "pending" } ],
    "headers": { "content-type": { "contains": "json" } }
  },
  "notes": "Replays the body from the issue."
}
```

- `method`: `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE` u `OPTIONS`. Un campo desconocido es un error (no se ignora).
- `body.type`: `none`, `json` (`json`), `text` (`text`, `contentType?`) o `form` (`form`: mapa url-encoded). No hay multipart.
- `transport`: `auto`, `direct` o `tab` (ver «Transportes y seguridad»).
- `expect`: ver «Aserciones».

### Variables y secretos

Una petición usa `{{nombre}}` en la URL, la query, las cabeceras, el cuerpo y los valores de `expect`. Precedencia, de mayor a menor: las `vars` de esa ejecución, `envs.<entorno>.vars`, las `vars` del proyecto (ambas en `.astral/config.json`, ver [Astral_Tests.md](Astral_Tests.md#astralconfigjson)) y los predefinidos: `baseUrl` y `env` (el entorno elegido), `$uuid`, `$timestamp`, `$randomInt`. Una variable sin resolver es un error que lista los **nombres**, nunca valores.

```json
{
  "envs": { "local": { "baseUrl": "http://127.0.0.1:4565" } },
  "vars": { "sku": "A-1", "apiToken": { "keychain": "api.token" } }
}
```

El valor es texto o una referencia secreta con las mismas tres formas que las credenciales: `{"keychain": "<id>"}`, `{"env": "ASTRAL_TEST_<NOMBRE>"}` o `{"local": "<clave>"}`. Un nombre que parece un secreto (`token`, `password`, `apiKey`, …) con un valor en texto plano es un error al cargar la configuración.

Reglas de los secretos:

- **Dónde pueden ir**: en el valor de una cabecera o en un campo de cuerpo JSON o formulario con nombre de credencial (`password`, `token`, `apiKey`, `client_secret`, …). No en la URL, la query, un cuerpo de texto, un campo corriente ni en `expect`: un servidor podría guardarlo y devolverlo después donde ninguna regla lo reconocería.
- **A dónde van**: sólo al origen exacto del entorno elegido del proyecto que los define; una petición con secretos necesita un entorno. Un puerto de loopback que sólo permitió una confirmación nunca recibe un secreto.
- **Las referencias `env` y `local`** sólo se leen de un proyecto que el usuario añadió en Astral; de una carpeta que sólo declaró un cliente MCP sólo se lee el llavero (cuyos secretos van atados a los orígenes aprobados al guardarlos).
- **Nunca se ven**: el valor se envía pero no entra en la salida MCP, en `run.json`, en la evidencia, en el `curl` de Replay, en eventos ni en QuickJS. Se muestra `••••••` y, como defensa adicional, el valor se registra como literal y se enmascara si un servidor lo devuelve en otra ejecución.
- **Guardar** (`request_save`, o «Guardar» en el panel) rechaza una cabecera, un valor de query o un campo de cuerpo con un literal que parece una credencial, una URL de webhook (Slack, Discord, Teams, Zapier) o un segmento de ruta o valor de query que parece generado; el mensaje nombra el lugar y sugiere una variable.
- **Definir** un secreto del llavero: «Definir secreto…» en Variables del panel escribe el valor una vez, en el llavero y atado al origen del entorno, y deja sólo la referencia en `config.json`. Un agente no puede leerlo de vuelta.

### Transportes y seguridad

- **`direct`** (lo que elige `auto`): lo envía Rust (reqwest), sin cookies ni la sesión del navegador. Es el **único** transporte que puede llevar secretos.
- **`tab`**: a través de una pestaña compartida con la IA (`tabId`), con su sesión; usa las mismas reglas que `page_fetch` (mismo origen, sin `Authorization` ni `Cookie`) y exige el grupo `fetch`. Una petición con variables secretas se rechaza en `tab`. Desde el panel sólo se envía `direct`.

Destinos de `direct`, comprobados sobre el texto de la URL **antes** de resolver ningún nombre:

- **Loopback** (`127.0.0.0/8`, `::1`, `localhost`): sin pregunta si el puerto es el `baseUrl` de un entorno de un proyecto añadido por el usuario, un puerto de `services` de uno, o el de un servicio que corre desde la carpeta de uno de esos proyectos (ver 3h). Cualquier otro puerto de loopback pide una **confirmación nativa una vez por puerto y sesión de la app**; desde un script se rechaza.
- **Orígenes de los entornos** (`baseUrl`) de los proyectos que el usuario añadió en Astral. Un entorno en una carpeta que sólo declaró un cliente MCP no amplía la lista (sólo protege).
- Cualquier otro destino se rechaza. Riesgo residual: un agente puede añadir un entorno al `config.json` de un proyecto del usuario que apunte a donde quiera, lo que no es más que lo que ya haría con `curl`: sin cookies, y los secretos del llavero siguen atados a los orígenes aprobados.
- **DNS fijado**: Rust resuelve el nombre una vez y conecta a esas direcciones (contra el rebinding). En modo loopback todas deben ser loopback. Se rechazan siempre: link-local (`169.254.0.0/16`, `fe80::/10`), los servicios de metadatos de la nube (`169.254.169.254` y equivalentes, también dentro de direcciones IPv6 que llevan una IPv4), la dirección no especificada, multicast y broadcast.
- **Sin redirecciones** (se informa `redirected` y el `Location` redactado, no se sigue), **sin cookies, sin proxy**: un proxy resolvería el nombre por su cuenta y anularía el fijado, así que **un proxy corporativo no está soportado en v1**. TLS siempre verificado; `insecureTls: true` (certificado autofirmado) sólo en loopback.
- Cabeceras prohibidas: `host`, `content-length`, `cookie`, `transfer-encoding`, `connection` y similares.
- **Entornos protegidos** (`protected: true`): `GET`, `HEAD` y `OPTIONS` pasan. Una escritura (`POST`, `PUT`, `PATCH`, `DELETE`, o una cabecera `X-HTTP-Method-Override`, `X-HTTP-Method` o `X-Method-Override` o un campo `_method` que nombre una) abre un **diálogo nativo en cada ejecución**; si se rechaza, se cierra o no hay respuesta en 60 s, no se envía. Desde `astral.request` en un script o prueba guardada se rechaza sin diálogo. Si no se puede leer el `config.json`, se actúa como si el entorno estuviera protegido. Con `repeat` > 1 una escritura se envía una vez salvo `repeatWrites: true`, y nunca en un entorno protegido.
- La salida es texto no confiable: el cuerpo de la respuesta, el camino de la petición y los detalles de las aserciones van en un bloque envuelto como tal.

### Tiempos y repeticiones

Cada ejecución mide `dns` (consulta propia), `ttfb` (del envío a las cabeceras; en la primera incluye conexión y TLS), `download` y `total`. Con `repeat` de 1 a 50 informa mínimo, mediana, p95 (rango más cercano: con menos de 20 muestras es el máximo) y máximo, los fallos, y señala que la primera es **fría** (cliente nuevo) y el resto **cálida**; la diferencia es aproximadamente el coste de conectar y negociar TLS (se muestra como «aprox.»). `maxMs` se compara con la mediana.

Límites: cuerpo de la petición 256 KB, de la respuesta 1 MB (el resto se descarta y la ejecución lo dice; un cuerpo binario se describe, no se muestra), 30 s por petición y 120 s por una ejecución repetida.

### Aserciones

`expect` en el archivo, o `expect` en la llamada a `request_run` (sustituye al guardado):

| Clave | Significado |
|---|---|
| `status` | `201`, `"2xx"` o una lista (`[200, 404]`) |
| `maxMs` | Tiempo máximo (la mediana si se repite) |
| `contains` | Texto que debe aparecer en el cuerpo |
| `jsonPath` | `[{path, exists \| equals \| notEquals}]`; subconjunto: `$`, `.clave`, `['clave']`, `[n]` (sin comodines, filtros ni `..`; una ruta fuera del subconjunto es un error, no un acierto silencioso) |
| `headers` | `{ "<cabecera>": { contains \| equals } }` |

Se evalúan sobre el cuerpo ya redactado (el mismo texto que ve el agente), así que no sirven para adivinar un secreto. No hay JSON Schema en v1.

### Historial y evidencia

- Cada ejecución se guarda **en este equipo, nunca en el repo**: `<data_dir>/astral/request-runs/<runId>/run.json` (permisos 0600) y un índice `request-history.jsonl`. Contiene la petición resuelta y redactada, la respuesta, los tiempos, las aserciones y el commit de git. Se conservan las últimas `requestRunsKeep` (por defecto 200, entre 10 y 2000). `request_history` y el historial del panel (con la diferencia de estado y tiempo respecto a la anterior) lo leen.
- **Exportar evidencia** (`request_evidence({runId})` o «Exportar evidencia» en el panel) escribe `<proyecto>/.astral/exports/requests/<runId>/` con `evidence.md`, `evidence.json` y, sólo desde el panel con «Incluir captura», `panel.png`. Mismas comprobaciones que la evidencia de pruebas: la carpeta debe quedar dentro del proyecto y no se sigue ningún enlace simbólico.
- `evidence.md` (en inglés) tiene: cabecera (resultado PASS/FAIL, petición y ticket, entorno, transporte, fecha UTC, versión de Astral, commit, id de la ejecución y, si una persona confirmó la escritura, una línea que lo dice), **Request** (método, URL, cabeceras redactadas, variables secretas por nombre, cuerpo), **Response** (estado, tamaño, cabeceras, cuerpo de hasta 8 KB), **Timings** (y la tabla de repeticiones), **Assertions** (PASS/FAIL), **Notes** y **Replay**: `request_run({"id": "…", "env": "…"})` y un `curl` con las `{{variables}}` sin resolver (nunca un secreto). El panel puede copiar el markdown para pegarlo en el ticket.

### Captura: desde Network, pegando y recientes

- **Network → «Guardar como petición»** (en el detalle de una petición del cajón de DevTools): parte de la petición ya redactada; cada cabecera sensible pasa a variable (`authorization` → `Bearer {{authToken}}`) y la URL se convierte en `{{baseUrl}}` si coincide con un entorno. El panel avisa de qué variables definir.
- **Pegar curl, JSON o HAR** (panel, o `from` en `request_run`/`request_save`): admite `-X`, `-H`, `-d`/`--data*`, `--json`, `-u` (se convierte en variable), `-G`, comillas de shell y `\` al final de línea; un JSON suelto se toma como cuerpo (el método y la URL se piden), también una entrada HAR o un objeto `{method, url, headers, body}`. Los valores secretos pasan a variables y **no se envían**; el error lo dice.
- **Recientes** («Recientes en este sitio» en el panel, `request_list({recent: true})`): Astral recuerda las últimas 5 llamadas de la página por `MÉTODO /ruta/{id}` (un segmento numérico o UUID es `{id}`) para guardarlas o reenviarlas; sirve con Swagger, Redoc o cualquier SPA. Alcance: **sólo** llamadas a loopback o al origen de un entorno de un proyecto añadido, con Developer mode activo; cualquier otro sitio sólo llega a una petición con «Guardar como petición». Se guarda en `<data_dir>/astral/request-recents/<hash del origen>.json` (0600), con las credenciales ya convertidas en variables; cuerpos JSON, formulario o texto de hasta 64 KB; hasta 60 endpoints por origen. No rellena el formulario de Swagger.

### El panel «Peticiones»

Sólo con Developer mode. A la izquierda: buscador, árbol carpeta/petición, «Recientes en este sitio», «Pegar curl / JSON / HAR», selector de proyecto (los que añadió el usuario) y las variables del proyecto con «Definir secreto…». En el centro: método, URL (las `{{variables}}` sin definir se avisan), pestañas Params, Headers, Body (el JSON se valida mientras se escribe, con línea y columna), Expect y Notes, selector de entorno con la marca *protected*, transporte, **Enviar** (Cmd/Ctrl+Enter) y **Enviar ×N**. La respuesta muestra una franja con el estado, el tiempo, el tamaño, el cuerpo JSON plegable, las cabeceras, la barra de tiempos dns/ttfb/download, con repeticiones mín/mediana/p95 y la primera ejecución en frío, y las aserciones. Una escritura en un entorno protegido muestra «Esperando tu confirmación…» mientras el diálogo nativo está abierto.

**Modo demo** (casilla «Modo demo» en la cabecera): tipografía grande y sólo la petición y su respuesta (se ocultan la lista y el historial); pensado para grabar y presentar.

Los comandos Tauri del panel (`requests_projects`, `requests_list`, `requests_get`, `requests_save`, `requests_delete`, `requests_import`, `requests_from_net`, `requests_recents`, `requests_run`, `requests_history`, `requests_run_get`, `requests_export_evidence`, `requests_var_set_secret`, y los de carpetas, orden y colecciones de la sección «Escenarios, carpetas y colecciones») sólo responden a la ventana principal y con Developer mode activo, usan los proyectos que añadió el usuario (nunca las raíces de un cliente MCP) y no devuelven nunca un secreto.

### Herramientas MCP (grupo `requests`)

Todas están en el grupo `requests` (activado por defecto; interruptor «Peticiones API guardadas» en Ajustes → Desarrollador). No necesitan pestaña salvo `transport: "tab"`.

| Herramienta | Argumentos | Hace |
|---|---|---|
| `request_list` | `project?`, `folder?` (ruta; incluye subcarpetas), `recent?`, `origin?` | Lista las guardadas (con `scenarios=N` y los nombres en `data`); con `recent: true`, las llamadas recientes de la página |
| `request_run` | `id` o `from`, `scenario?`, `project?`, `env?`, `vars?`, `repeat?` (1 a 50), `repeatWrites?`, `expect?`, `transport?` (`auto`\|`direct`\|`tab`), `tabId?`, `insecureTls?`, `bodyChars?` (por defecto 4000, máx. 12000) | Envía una guardada (`id`) o una pegada sin guardarla (`from`) |
| `request_save` | `name`, `from` o `request`, `id?`, `folder?`, `ticket?`, `project?`, `env?`, `replace?` | Guarda en `.astral/requests/`; rechaza literales que parecen credenciales |
| `request_history` | `id?`, `limit?` (1 a 200, por defecto 20) | Las últimas ejecuciones en este equipo |
| `request_evidence` | `runId`, `project?` | Escribe `evidence.md` y `evidence.json` y devuelve la carpeta y un resumen |
| `request_collections` | `project?` | Lista las colecciones de peticiones (`id`, nombre, número de elementos) |
| `request_collection_run` | `id`, `project?`, `env?` | Ejecuta una colección en orden y devuelve una línea por elemento (`PASS\|FAIL\|SKIP id [escenario] estado ms`) y los totales |
| `request_openapi_import` | `url`\|`text`\|`path` (uno), `folder?`, `operations?`, `preview?`, `specSha256?`, `project?` | Importa un OpenAPI 3.x / Swagger 2.0 (JSON) como una petición por operación, con una carpeta por etiqueta bajo `folder`. `preview: true` lista operaciones, existentes, URL base, variables, notas y `specSha256`; la importación exige ese hash |
| `request_folder` | `action` (`create`\|`rename`\|`delete`), `folder`, `to?`, `deleteRequests?`, `confirm?`, `project?` | Carpetas (hasta 3 niveles); `rename` mueve el subárbol; todo borrado exige `confirm: true` (con peticiones, además `deleteRequests`) y la aprobación en una confirmación nativa |
| `request_get` | `id`, `project?` | Lee una petición guardada entera (todos los campos y escenarios) en un bloque no fiable; los valores que parezcan credenciales se muestran como `[redacted]` (#212, ver Astral_Tests.md) |
| `request_scenario` | `id`, `action` (`add`\|`update`\|`rename`\|`delete`), `name`, `scenario?`, `newName?`, `project?` | Cambia solo los escenarios de una petición, de forma atómica y sin pisar un cambio hecho entretanto; `delete` pide aprobación nativa. `request_save` con `replace: true` sobre un id existente también la pide |
| `request_move` | `id`, `folder` (ruta o `null`), `project?` | Mueve una petición a otra carpeta (o a la raíz); devuelve el id nuevo |
| `request_delete` | `id`, `confirm`, `project?` | Borra una petición (`confirm: true` y confirmación nativa) |
| `request_collection_save` | `collection` (`{name, items: [{id, scenario?}], stopOnFailure?, notes?}`), `id?`, `replace?`, `project?` | Guarda una colección; avisa de los ids o escenarios que aún no existen |
| `request_collection_delete` | `id`, `confirm`, `project?` | Borra una colección (las peticiones se quedan) |
| `request_env` | `action` (`list`\|`set`\|`delete`), `env?`, `baseUrl?`, `vars?`, `protected?`, `default?`, `confirm?`, `project?` | Entornos y referencias de variables de `.astral/config.json` |

Salida de `request_run` (en inglés; el cuerpo va en un bloque no confiable, redactado y de hasta `bodyChars`):

```
POST /api/orders [local] 201 · 142 ms (ttfb 138, dns 1) · 312 B · expects 3/3 PASS
repeat 10: min 98 · median 121 · p95 180 · max 190 ms · 0 failed (first cold)
run 20261203-141200-orders-create-order · request_evidence({runId: "20261203-141200-orders-create-order"}) writes the markdown for a ticket
```

`request_list` (una línea por petición):

```
orders/create-order POST {{baseUrl}}/api/orders expect=201,<800ms
```

`request_history` (una línea por ejecución): `runId PASS|FAIL estado mediana-ms entorno id-de-la-petición`.

Cada `request_run` guarda la ejecución, y de ahí salen `request_history` y `request_evidence`. `request_save`, `request_evidence`, `request_collection_run` y las siete herramientas de configuración de la tabla (de `request_openapi_import` a `request_env`) no se pueden llamar desde `run_script` (`request_list` y `request_collections` sí): escriben archivos o usan la red, y un script nunca debe poder hacerlo.

### Escenarios, carpetas y colecciones (#212)

**Escenarios.** Una petición puede llevar variantes con nombre, como los ejemplos de una operación en Swagger: `scenarios: [{ name, query?, headers?, body?, expect?, notes? }]`. Los campos de la propia petición son el escenario implícito `Default`. Un campo que el escenario trae **reemplaza** al de la petición entero (sin mezclar: un `query: {}` vacía la query); el que no trae, se hereda. El nombre tiene de 1 a 80 caracteres, es único en la petición sin distinguir mayúsculas, no puede ser `Default`, y hay como mucho 50 por petición. Un archivo sin `scenarios` se lee y se escribe byte a byte igual que antes. Un literal que parezca una credencial dentro de un escenario se rechaza igual que en la petición (usa una `{{variable}}`). Todo lo que envía una petición guardada (el panel, `request_run`, `astral.request` y las colecciones) pasa por una sola función, `SavedRequest::resolve`; un escenario que no existe es un error que lista los que sí hay. La ejecución guarda el nombre del escenario en el historial y en la evidencia (`request_run({id, scenario})` en el Replay). `request_run` y `astral.request(id, {scenario})` aceptan `scenario`, y `request_save` acepta `scenarios` dentro de `request`. Al importar un OpenAPI, si un tipo de medio trae un mapa `examples` con más de un elemento, el primero queda como cuerpo base y **cada** elemento se convierte en un escenario (nombrado por su `summary` o su clave; sin duplicados, 80 caracteres como mucho), dentro del presupuesto de ejemplos y con las mismas reglas de credenciales.

**Carpetas y orden.** Una carpeta es un directorio de `.astral/requests/` y las carpetas se anidan hasta **3 niveles**: un id es `nombre` o `a/b/c/nombre` (como mucho 3 carpetas y el nombre, cada segmento de 1-64 `a-z`, `0-9`, `-`) y una ruta de carpeta es `a`, `a/b` o `a/b/c`; más de 3 niveles se rechaza con "folders nest at most 3 levels". Los listados recorren hasta 3 niveles e ignoran en silencio lo que esté más abajo. Comandos: `requests_folder_create` (acepta una ruta y crea los padres que falten), `requests_folder_rename` (acepta rutas, así que renombra y también **mueve la carpeta con sus subcarpetas** bajo otro padre; se niega si el destino existe, si está dentro del origen o si alguna subcarpeta quedaría a más de 3 niveles), `requests_folder_delete` (recursivo: cuenta las peticiones de las subcarpetas, se niega si hay alguna salvo `deleteRequests`, y nunca borra archivos que no sean peticiones: esa carpeta y sus padres se quedan y el error lo dice) y `requests_move` (acepta una ruta; devuelve el id nuevo; se niega si ya hay una con ese nombre). Las colecciones siguen a todo lo que se mueve: los ids del subárbol se reescriben. El orden que muestra el panel está en `.astral/requests/_order.json`: `{ "version": 1, "folders": ["orders", "orders/admin", ...], "items": { "": [...], "orders": ["orders/create", ...], "orders/admin": ["orders/admin/purge"] } }`; `folders` lista todas las rutas de carpeta (el panel agrupa por padre, así que sólo importa el orden entre hermanas) e `items` tiene los ids completos por ruta de carpeta (`""` es el nivel superior). Un archivo escrito con un solo nivel sigue siendo válido. `requests_order_get` lo devuelve siempre coherente con los archivos (lo que ya no existe se ignora, lo nuevo se añade al final, también las carpetas vacías) y `requests_order_set` lo guarda. Renombrar, mover y borrar mantienen el orden al día en todo el subárbol; el archivo sólo se toca si ya existía. `_order.json` y `_collections/` no son ids válidos, así que ningún listado los ve. La importación OpenAPI sigue creando carpetas de un nivel (una por etiqueta).

**Colecciones.** `.astral/requests/_collections/<id>.json`: `{ "version": 1, "name": "Checkout smoke", "items": [{ "id": "orders/create", "scenario": "Empty cart" }], "stopOnFailure": false, "notes": "…" }`, de 1 a 80 caracteres de nombre y hasta 200 elementos. Guarda ids, no peticiones. Comandos: `requests_collections_list`, `requests_collection_get`, `requests_collection_save` (el id sale del nombre si no se da; `replace` para sobrescribir), `requests_collection_delete`, `requests_collection_run` y `requests_collection_cancel`. Al renombrar una carpeta o mover una petición, los elementos que apuntaban a ella se reescriben; al borrar, se quedan y fallan al ejecutar. La ejecución recorre los elementos **uno a uno por el mismo camino que `requests_run`** (mismo plan de seguridad, mismos secretos, misma confirmación nativa para una escritura en un entorno protegido o un puerto loopback nuevo —se pregunta por elemento— y mismo historial), no abre ninguna superficie de red nueva. Un elemento pasa si respondió y su `expect` efectivo se cumplió (sin `expect`: estado menor que 400). Una petición o un escenario que falta hace fallar ese elemento y la ejecución sigue, salvo con `stopOnFailure`: entonces el resto se marca `skipped`. Tras cada elemento la ventana principal recibe el evento `requests:collection-progress` (`{collection, index, total, item}`); `requests_collection_cancel` se comprueba entre elementos. No hay dos ejecuciones a la vez de la misma colección.

**Dónde están los controles (panel Peticiones).** *Escenarios*: a la derecha de la fila de nombre y Guardar, el selector «Escenario: Default» con los botones Nuevo (desde los valores actuales o en blanco), Duplicar, Renombrar y Borrar. Con un escenario elegido, las pestañas Parámetros, Cabeceras, Cuerpo, Esperado y Notas muestran los valores efectivos; editar un campo escribe un reemplazo en ese escenario (la pestaña lleva un punto y una franja «Reemplazado por…» con un botón para volver a Default). Los cambios se guardan con Guardar, y Enviar manda `scenario`. El último escenario elegido de cada petición se recuerda en el equipo (`localStorage`); la respuesta y el historial muestran su nombre, y la lista, un número en las peticiones que tienen escenarios. *Carpetas* (hasta 3 niveles): en la columna izquierda, «Nueva carpeta» crea en el nivel superior; la lista es un árbol con una sangría de 12 px por nivel, cada carpeta se contrae o expande (se recuerda por proyecto y por ruta de carpeta) y su cabecera muestra cuántas peticiones tiene en todo su subárbol. La cabecera tiene Nueva subcarpeta (desactivada en el nivel 3, con el aviso del máximo), Renombrar (sólo se edita el último segmento: la carpeta conserva su padre), «Mover carpeta a…» y Borrar (con confirmación que cuenta las peticiones de las subcarpetas: «Borrar la carpeta y sus N peticiones (con las subcarpetas)»; si Rust borra las peticiones pero deja carpetas con otros archivos, el error se muestra y la lista se recarga). Arrastrar una petición sobre una carpeta (o al nivel superior) la mueve; arrastrar una carpeta sobre otra la mueve con sus subcarpetas (`requests_folder_rename`), y soltarla en la zona en blanco o en el recuadro «nivel superior» la lleva al nivel superior; el tercio superior o inferior de la cabecera de una hermana reordena (`requests_order_set`). Un destino que pasaría de 3 niveles, que es la propia carpeta o una descendiente, o donde ya hay una carpeta con ese nombre se marca como no permitido y no llama a Rust. Los menús «Mover a carpeta…» (peticiones) y «Mover carpeta a…» (carpetas) listan las rutas con sangría, sin los destinos inválidos. La petición abierta, el estado contraído y los elementos de colecciones siguen a un renombrado o movimiento del subárbol; en una colección la ruta se muestra compacta (`…/admin`) con el id completo en el tooltip, y el selector de «Añadir petición» busca por ruta completa. Un rechazo (nombre repetido) se muestra encima de la lista. *Colecciones*: la pestaña «Colecciones» de la columna izquierda lista, crea, renombra y borra; al abrir una, el panel principal muestra sus elementos (petición y selector de escenario), «Añadir petición» (con filtro), quitar, arrastrar para reordenar, «Parar al fallar», el entorno del panel y Ejecutar / Cancelar. Cada cambio se escribe al instante. Durante la ejecución cada elemento pasa de pendiente a ejecutando y a OK / FALLA / OMITIDO con estado y ms, y al final sale «N correctas, N fallidas, N omitidas en X ms»; pulsar un elemento abre la petición (y su escenario) con su ejecución en la vista de respuesta. No hay arrastrar una petición de la lista a la colección: se añade con el selector. Verificado con pruebas de componentes; el arrastre real en la app (también el de carpetas anidadas) y el diálogo nativo de un puerto loopback durante una colección no se han verificado, ni Windows (#34).

### Configurar una API de una vez desde un agente (#212)

La frase del dueño: «cárgame todos los endpoints de esta API en una carpeta en Astral y configúralo todo». Receta que enseñan la descripción de las herramientas y la skill `astral-testing`:

1. `request_openapi_import({url | path | text, folder, preview: true})` → operaciones (`id METHOD ruta`, marcadas las que ya existen), URL base que nombra el documento, variables que necesita, notas y `specSha256`. No guarda nada.
2. La misma llamada sin `preview`, con `specSha256` (y `operations: [ids]` para importar solo algunas) → guarda las peticiones. Las etiquetas son carpetas **bajo** `folder` (`folder/etiqueta/operación`): como una etiqueta es un nivel, `folder` admite 2 niveles como mucho (con 3 se rechaza con «already 3 levels deep»; más de 3, «too deep»). Los ids son los de la vista previa con ese mismo `folder`. **No escribe entornos**, igual que el IPC del panel: devuelve la URL base y las variables y dice qué falta.
3. `request_env({action: "set", env, baseUrl, default?, vars})` fija la URL base y apunta cada variable a una **referencia** (`{keychain: id}`, `{env: "ASTRAL_TEST_X"}`, `{local: clave}`) o a un valor plano que no parezca una credencial. Un valor que parece un secreto, una referencia mal formada o un valor de texto en una variable con nombre de secreto (`apiToken`) se rechaza sin escribir nada y sin citar el valor. Si una referencia no tiene valor todavía, la respuesta trae `needsValueFromUser`: el agente le dice al usuario que lo introduzca en Astral (Peticiones → variables, `requests_var_set_secret`), nunca en el chat.
4. Escenarios con `request_save({..., replace: true})`, colección con `request_collection_save` y ejecución con `request_collection_run({id, env})`.

**Decisiones de seguridad.**

- **Descarga de la URL.** Las mismas reglas que la ejecución de una petición (`exec::fetch_spec`): GET sin cookies, sin redirecciones, 1 MB; loopback (un puerto que ningún proyecto declara abre la confirmación nativa, una vez por sesión) o el origen de un entorno de un proyecto añadido. Para un origen público el panel acepta lo que el usuario escribe; un agente es más estricto: solo si hay una pestaña **compartida** del usuario en ese origen (la página que mira). Si no, el error sugiere abrirla en una pestaña compartida, guardar el JSON dentro del proyecto y usar `path`, o pedir al usuario que la importe en el panel.
- **`path`.** Un archivo dentro de la raíz del proyecto, con las reglas de `upload`: sin `..`, sin carpetas ocultas (`.astral/`, `.git/`), sin lo que ignora git, sin enlaces que salgan, 5 MB.
- **Texto no confiable.** Todo lo que escribió el documento (título, rutas, notas, URL base) va dentro de un solo bloque no confiable; nuestra línea de cierre solo lleva números, ids de `a-z0-9-` y el hash que calculamos nosotros.
- **Borrados.** `confirm: true` sigue siendo obligatorio (guarda barata contra llamadas accidentales, como en `test_delete`), pero ya no basta: un borrado pedido por un agente (`request_delete`, `request_folder` con `action: "delete"`, también una carpeta vacía, , `request_collection_delete` y `request_env` con `action: "delete"`) abre una confirmación nativa de Astral, con botón «Delete» y «Cancel» por defecto. El diálogo nombra el proyecto y qué se borra: el id de la petición, el entorno con el número de sus variables, la carpeta con el número de peticiones que se van con ella (subcarpetas incluidas) o la colección (id y nombre, acotados y entre comillas). Cancelar, cerrarlo o no contestar en 60 s es un rechazo y no se borra nada. Borrar una carpeta con peticiones exige además `deleteRequests: true`. Los borrados desde el propio panel no cambian: el clic del usuario ya es la aprobación.
- **Entornos = decisión de confianza.** En un proyecto que el usuario añadió, un entorno nuevo o una URL base nueva convierte ese origen en destino de las peticiones del proyecto, hace de confianza un puerto de loopback sin pregunta y recibe las variables, incluidos los secretos `env`/`local` (que no están atados a un origen). Por eso `request_env set` abre un diálogo nativo (`ConfirmKind::EnvBaseUrl`, botón «Allow»); sin respuesta es un rechazo. Lo mismo ocurre cuando añade o cambia una **referencia secreta** (`keychain`, `env` o `local`) de un entorno o del proyecto, aunque el origen ya fuera de un entorno: `ConfirmKind::EnvSecretRef` nombra el entorno, los nombres de las variables con su referencia y el origen o los orígenes a los que viajarán. Repetir una referencia que ya está no pregunta, y los valores en texto no cuentan. En un proyecto que solo es raíz del cliente MCP no hay diálogo: esas raíces no amplían la lista permitida.
- **Entornos protegidos.** Un agente puede poner `protected: true`, pero **nunca** quitarlo, borrar un entorno protegido ni apuntarlo a otro servidor (eso levantaría la protección del anterior); se rechaza antes de cualquier diálogo y el usuario lo hace en Astral → Pruebas → Entornos. Es la opción más segura frente a pedir confirmación nativa, y se puede relajar más adelante.
- **Script.** Ninguna de las siete herramientas se puede llamar desde `run_script`, ni está en el modo compacto ni en `batch`.

No verificado: diálogos nativos reales, una sesión real de agente, Windows.

### `astral.request` en el modo código y en pruebas guardadas

Con los grupos `script` y `requests` activos: `astral.request('orders/create-order', {env: 'local', repeat: 5})` o `astral.request({from: 'curl …'})` (alias de `request_run`). Devuelve `{status, ok, ms, size, headers, body, expects, headline, repeat?, runId, …}`, siempre depurado: `ok` quiere decir que respondió, que todas las aserciones se cumplen y que no hubo fallos; `ms` es la mediana. Dentro de una prueba guardada toma por defecto la carpeta del proyecto y el entorno de la prueba. **Nunca pregunta**: una escritura en un entorno protegido o a un puerto de loopback sin declarar se rechaza. `astral.help('request')` documenta los argumentos. Ver [Astral_Tests.md](Astral_Tests.md#peticiones-guardadas-formato-y-evidencia-173).

### Importar un OpenAPI / Swagger (#210)

Un documento OpenAPI 3.x o Swagger 2.0 se convierte de una vez en peticiones guardadas, una por operación, agrupadas por etiqueta (carpeta).

- **Desde dónde.** En el cuadro «Pegar» del panel: el JSON pegado, o una URL (el botón «Importar OpenAPI desde URL»). Antes de guardar hay una vista previa con título, versión, URL base, variables, operaciones (marcadas las que se actualizarían) y notas; se marca lo que se importa.
- **Qué detecta en una página.** Solo con el modo Developer activo y al terminar de cargar una pestaña: una URL que ya es una especificación (`openapi.json`, `swagger.json`, `/v3/api-docs`…), o una página de documentación cuya red muestra esa especificación. Si el título de la página dice Swagger UI, Redoc, Scalar o RapiDoc y la red no la muestra, se prueban `/openapi.json`, `/swagger.json` y `/v3/api-docs` del mismo origen. Una ruta `/docs/` o `/reference/` por sí sola no basta. La franja «Esta página describe N operaciones» ofrece importar.
- **Cuándo descarga Astral.** Solo sin pulsar nada si la especificación está en el origen de la propia página y ese origen es público. Para `localhost`, `127.x`, `::1`, redes privadas (`10.x`, `192.168.x`, `172.16-31.x`) y `*.local`, o para otro origen, la oferta sale sin número y la descarga ocurre al pulsar «Importar».
- **Confirmación de loopback.** La descarga es un GET sin cookies, solo a loopback, al origen de un entorno de un proyecto añadido o al origen de la URL cuando resuelve a una dirección pública. Una URL en loopback pasa por el diálogo nativo de confirmación del puerto, igual que una petición a un puerto que ningún proyecto declara. El origen de la URL (no el de la página) rellena un `servers` relativo.
- **Hash de la vista previa.** La vista previa devuelve `specSha256`; la importación lo reenvía y Rust relee el documento: si cambió, falla con «the API description changed since the preview; preview again» y el panel vuelve a leerlo conservando la selección. El texto pegado se reenvía idéntico.
- **Límites.** Solo JSON (el YAML se rechaza con aviso); 1 MB por URL y 5 MB pegado; hasta 500 operaciones (el resto se descarta y se avisa); las credenciales nunca se copian de la especificación (las variables de autenticación quedan vacías, como el resto de secretos). No verificado en Windows.

### Límites y plataformas

- 500 peticiones por proyecto, 512 KB por archivo, petición 256 KB, respuesta 1 MB, 50 repeticiones, 200 ejecuciones guardadas por defecto, 5 recientes por endpoint.
- Sin multipart, sin JSON Schema, sin redirecciones, sin cookies ni proxy.
- Cobertura: pruebas unitarias y el e2e `requests_e2e` (macOS, contra DevLab). **No verificado en Windows**: sólo compila y se prueba unitariamente en CI (#34). Linux, sólo CI.
- Para probarlo sin una API real: DevLab (`/api/products`, `/api/orders` y `/api-console.html`), ver `tools/devlab/README.md`.

## 4. Test runs (#31)

Dentro de `run_script`, `astral.test` / `astral.step` / `astral.expect`
convierten un script en una prueba. Cada ejecución deja una carpeta en
`<data_dir>/astral/test-runs/<id>/` con `report.html` (legible),
`report.json`, una captura por paso, errores de red y consola, y una sección
de rendimiento. Con `record: 'video'` se graba además `recording.mp4` (macOS).
El agente las consulta con `test_runs_list` y `test_run_get`, y puede copiar la
evidencia a una carpeta con `test_run_export` (#137; ver `docs/Astral_Tests.md`). Ajustes →
Desarrollador permite apagar los test runs y fijar cuántos se conservan
(`testRunsKeep`, por defecto 50).

Todo lo que genera una prueba (nombres, pasos, informes) va en inglés.

Para probar sin una app real: DevLab (`node tools/devlab/server.mjs`), con
flujos de login, registro y recuperación de contraseña y fallos activables.
Ver `tools/devlab/README.md`.

## 5. Pruebas guardadas y `.astral/`

Un flujo probado se guarda como prueba reproducible ligada a un ticket
(`test_save`), en `<proyecto>/.astral/tests/` o como temporal. El agente
puede abrirla en el panel de Pruebas (`test_open_in_astral`), pero sólo el
usuario la inicia con **▶ Play** (cámara lenta, pausa, paso a paso, detener).
`.astral/config.json` declara entornos y credenciales **por nombre**; los
secretos viven en el llavero del sistema o en variables de entorno, el agente
nunca los ve y los informes los enmascaran. Una prueba guardada por un agente
no puede marcarse a sí misma como `readOnly` para un entorno protegido: la
cabecera `readOnly` es sólo una declaración, y el usuario aprueba esa versión
exacta de la prueba con **Aprobar como solo lectura** en el panel de Pruebas
(diálogo nativo de Astral). La aprobación se guarda fuera del proyecto y se
pierde si la prueba se edita. Ver «`readOnly`» en [Astral_Tests.md](Astral_Tests.md).

Una prueba en modo guía puede dar la guía (y el vídeo con subtítulos) en
varios idiomas sin volver a usar un modelo: los textos de cada idioma van en un
`<id>.guide.json` junto a la prueba y se regeneran con `astral-test --lang en,pl`
o con `lang` en `test_run` y `collection_run`. Ver «Guías en varios idiomas
(#96)» en [Astral_Tests.md](Astral_Tests.md#guías-en-varios-idiomas-96).

Detalle completo: [Astral_Tests.md](Astral_Tests.md). Proyecto de ejemplo:
`tools/devlab/.astral`.

## 6. Rendimiento (#33)

Tiempos de carga y renderizado por documento (TTFB, FCP, LCP, INP, timeline,
peso por tipo de recurso, historial de las últimas cargas). Lo que WebKit no
expone (CLS, tareas largas, memoria) se marca como «no soportado», nunca como
0. Los agentes lo leen con `page_performance`.

Detalle: [Astral_Tests.md → Rendimiento de las páginas](Astral_Tests.md#rendimiento-de-las-páginas-33).

## 7. Modo Browse del chat (#17, preview)

El chat lateral puede manejar una pestaña sin agente externo: activar
**Browse** en el composer. El bucle de herramientas corre en el dispositivo
con las mismas herramientas del MCP (no necesita el modo Desarrollador
encendido). Antes de dar ciertos pasos, el chat pide confirmación al usuario
y no los da hasta que la da: aparece un aviso en la conversación con el
resumen de la acción, el sitio y los botones **Rechazar** (el enfocado) y
**Permitir**; sin respuesta en 120 s se rechaza. Los pasos que preguntan están
en [Astral_Tests.md](Astral_Tests.md#readonly); la lista (etiquetas normalizadas, elementos de menú y con manejador de clic,
Intro en cualquier área de texto o región editable) no es exhaustiva, así
que esto no garantiza que el chat nunca haga algo sin preguntar. Requiere una clave propia de **OpenRouter** (BYOK). Una pestaña y
un origen por chat, límite de 25 llamadas o 5 minutos por mensaje, pasos en
vivo con Stop, y auditoría como `astral-chat:<id>`. Las pestañas del chat no
se comparten con agentes MCP. Las señales de acción (§3b: puntero, destello y
anillo) también se ven en la pestaña que maneja el chat, con el mismo ajuste
`actionCues`.

Código: `apps/desktop/src-tauri/src/agent_runtime/browser_agent.rs` y
`crates/astral-mcp/src/inprocess.rs`.

## 8. Plugins (#30, preview)

Apps locales (primero un reproductor de música) que se emparejan con Astral
con un código de un solo uso; el token queda en el llavero. Ajustes → Plugins,
panel propio y píldora en la barra superior.

- Diseño: [Astral_Plugins.md](Astral_Plugins.md)
- Guía para autores, contrato `astral-plugin/1` y suite de conformidad:
  [Astral_Plugins_SDK.md](Astral_Plugins_SDK.md)

### Zoom de las pestañas (#105)

Cada pestaña es un webview nativo, y su zoom es el nativo (`Webview::set_zoom`:
`pageZoom` en WKWebView, `ZoomFactor` en WebView2, `zoom_level` en WebKitGTK),
no un escalado del contenedor. El comando `browser_tab_set_zoom { tabId, factor }`
(sólo ventana principal) devuelve el factor aplicado, limitado a 0,25–5,0 y
redondeado a 2 decimales. Los atajos (Ver → Acercar, Alejar, Tamaño real:
Cmd+=, Cmd+Más, Cmd+-, Cmd+0) son aceleradores del menú nativo de macOS, porque
con el foco dentro de un webview hijo la ventana principal no recibe las
teclas; emiten `browser:zoom-shortcut` `{ action: 'in' | 'out' | 'reset' }`.
Windows y Linux no tienen menú de aplicación, así que sin atajo nativo por ahora.
En macOS y Linux el motor de página ya multiplica por el zoom al traducir
coordenadas (clic, captura); en Windows (CDP) no está verificado.

### Vista de lectura y texto limpio para el agente (#119)

Para las páginas que son un artículo, Astral extrae el texto principal con
[Mozilla Readability](https://github.com/mozilla/readability)
(`@mozilla/readability` 0.6, licencia Apache-2.0, la misma biblioteca que ya usa
el gateway). Se eligió una biblioteca mantenida y no una extracción propia por
calidad (es la que usa la vista de lectura de Firefox) y por tamaño: unos 36 KB
minificados, que se evalúan sólo cuando se pide, no se instalan en cada página.
No se ha copiado código de ningún árbol de fuentes de navegador. El aviso de licencia (Apache-2.0, Copyright (c) 2010 Arc90 Inc) y el texto de la licencia están en `THIRD_PARTY_NOTICES.md`, en la raíz del repositorio; todavía no se incluye como recurso del instalador.

- **Dónde corre.** `apps/desktop/reader/entry.js` más Readability se empaquetan
  con esbuild (`node apps/desktop/reader/build.mjs`) en
  `crates/astral-mcp/js/reader.js`, que se versiona para que `cargo build` no
  necesite Node; un test (`reader/build.test.ts`) falla si el archivo está
  desfasado. El anfitrión lo evalúa por llamada, con `callAsyncJavaScript`, en
  el mundo aislado del modo Desarrollador (`ISOLATED_WORLD`), nunca en el mundo
  de la página, sobre una copia del documento (`document.cloneNode`): la página
  no puede alterar la extracción ni ver el resultado. No requiere activar el
  modo Desarrollador. Comparte ese mundo aislado (`astral-devmcp`) con la
  biblioteca del agente; ambas son nuestras, la página no ve ninguna y el
  lector sólo usa su propia global `__astralReader`. Comprobado en un
  WKWebView real (macOS) con `engine_e2e`: la página de DevLab `/article.html`
  envenena antes su propio mundo (`Node.prototype.cloneNode`, `JSON.stringify`,
  un getter en `document.title`, un `window.__astralReader`) y la extracción
  sale igual. En `astral-test`, sobre un navegador sin mundos aislados (CDP),
  la biblioteca corre en el mundo de la página (`call_agent_world` lo anota en
  la ejecución): ahí no hay aislamiento y una página hostil podría falsear el
  texto.
- **Botón «Lectura».** Tras cada `browser:page-loaded` de una URL http(s), y una
  sola vez, el panel pregunta con `browser_tab_reader { tabId, mode: 'detect' }`
  (`isProbablyReaderable`, una comprobación barata). Si la página parece un
  artículo, aparece el botón junto a la barra de direcciones. Una carga nueva
  cierra la vista y vuelve a comprobar.
- **Vista.** `browser_tab_reader { tabId, mode: 'extract' }` devuelve título,
  autor, sitio, idioma, texto y HTML. La vista (`components/browser/ReaderView.tsx`)
  la dibuja Astral, no la página: mientras está abierta el webview nativo queda
  aparcado (`HideReason` `reader`), porque un webview nativo pinta siempre por
  encima del DOM. Las imágenes y enlaces llevan `referrerpolicy="no-referrer"`; en pestañas efímeras, de perfil de proyecto o de chat (`panel-chat-*`) la vista no carga imágenes y deja el texto alternativo. El HTML pasa por `sanitizeArticleHtml` (DOMPurify con lista
  blanca: sin scripts, manejadores `on*`, iframes, formularios, estilos, SVG ni
  esquemas distintos de http, https y mailto). Respeta el ajuste de tamaño de
  texto (#106, `--uadp-text-scale`) y los tokens del tema. Un enlace se abre en
  la misma pestaña y cierra la vista; «Volver a la página» (o el botón de nuevo)
  la cierra. El comando es sólo de la ventana principal y el JS recibe el modo,
  no un script: el panel no puede ejecutar código arbitrario en la pestaña.
- **Agente.** Un único punto de integración: `read_page` añade un campo
  `article` (`title`, `byline`, `siteName`, `lang`, `excerpt`, `text`, `length`,
  `truncated`) cuando la página pasa la comprobación `isProbablyReaderable` de
  Readability (la vista de lectura, en cambio, extrae lo que el usuario pide).
  Con tipo de Prism, `article` es un campo más del objeto derivado (`uadp_type`
  sigue en el nivel superior); sin tipo, va junto a `prism` y `readable`. El texto se limita a 12 000 caracteres (`length` da el tamaño
  completo) y, como todo contenido de página, llega marcado como no confiable.
  Lo ejecuta la operación `readerText`; en `astral-test` (CDP) es la misma
  operación. Las herramientas `snapshot` y `find` no cambian.
- **Tamaño.** El script limita la respuesta a 1,9 MB en UTF-8: si se pasa, quita primero el HTML (la vista muestra el texto) y luego recorta el texto. Si la extracción falla, el botón se queda y la vista avisa.
- **Sin verificar.** La extracción y `read_page` sí se ejecutaron en un WKWebView real (`engine_e2e`, arriba); la vista Solid sobre el webview aparcado, no (sólo tests de componente). Windows (WebView2) y Linux (WebKitGTK) compilan pero no
  se han ejercido.

## 9. Matriz de plataformas y capacidades

Fuente única para README, la landing y [Astral_Integrations.md](Astral_Integrations.md):
si una promesa pública no cabe en esta tabla, la tabla manda. Comprobado el
2026-11-14 contra el código, los workflows de CI y las descargas publicadas, no
contra otros documentos.

Tres estados distintos, que no se deducen unos de otros:

- **I, implementado**: el código existe y compila para ese sistema (`cfg` por
  sistema en `devmcp/engine/mod.rs`; los tests unitarios corren en CI).
- **V, verificado**: algo lo ha ejercido de extremo a extremo en ese sistema:
  un job de CI **bloqueante**, o una verificación manual documentada. Un job
  `continue-on-error` informa pero no cuenta como verificado.
- **D, distribuido**: está dentro de un artefacto que un usuario puede
  descargar hoy.

`—` = no soportado en ese sistema. Una letra ausente significa que ese estado
no se cumple, no que no se sepa.

| Capacidad | macOS | Linux | Windows | Evidencia y notas |
|---|---|---|---|---|
| Modo Desarrollador: servidor MCP y motor de página | I V D | I V D (X11; Wayland no) | I D | Motor elegido en compilación por `cfg`: `mac.rs` (WKWebView), `gtk.rs` (WebKitGTK, exige ≥ 2.40 en ejecución; si no, `platformSupported` es falso), `cdp.rs` (WebView2); `stub.rs` en otros Unix. V: job `desktop-e2e` de CI (`collections_e2e` por el puente MCP) en macOS y Ubuntu, bloqueante; en Windows es `continue-on-error` (#34). Linux además a mano en contenedor ([Astral_Tests.md](Astral_Tests.md#verificación-en-linux)). D: `release.yml` comprueba que `astral-mcp` va dentro del `.dmg` (con `codesign`), del `.deb` y el AppImage (`check-linux-bundles.sh`) y del `.msi` y el instalador NSIS. |
| Cajón de DevTools (Problems, Network, Console, Performance) | I D | I D | I D | El feed lo captura el motor en los tres. La interfaz Solid no tiene cobertura de CI (los tests `*.client-spec.tsx` no corren en CI); el feed se probó a mano con `devtools_feed_e2e` sólo en Linux (documentado). Sin V documentada en macOS ni Windows para la interfaz. |
| Capturas por región, `scale`, `mask` y cajón (#134, #136, #139) | I V D | I D (región dentro del área visible; `scale` amplía) | I D (por CDP) | Sección 3a. V sólo en macOS: `engine_e2e` a mano (tamaños exactos de `clip` a escala 1, 2 y 3, caja sólida sobre la contraseña, el cajón desaparece después). Linux y Windows no verificados. |
| Test runs e informe (`report.html`, capturas, red y consola) | I V D | I V D | I D | V en macOS y Linux: `collections_e2e` en CI ejecuta pruebas contra DevLab; informes con evidencia, `test_runs_e2e` a mano en Linux (34/34). Windows: sin V. |
| Vídeo de las pruebas | MP4: I D | MP4: —; PNG animado: I V | MP4: —; PNG animado: I | `video.rs` (AVFoundation) es sólo macOS; el resto recurre al PNG animado (`engine/mod.rs`, `cdp.rs`, `gtk.rs`). El MP4 no tiene cobertura de CI. |
| Conexiones en streaming (`streams_list`, `stream_messages`, `stream_wait`, `stream_send`, #161) | I V | I | I | Sección 3g (sin distribuir aún: no está en ninguna versión publicada). V sólo en macOS: `agent_tools_e2e` (WKWebView real) y `astral-test` con Chrome 158 por CDP (también los sockets de un Worker). Linux y Windows: el gancho de la página es el mismo JavaScript, sin ejecutar; en Windows tampoco se leen los eventos `Network.webSocket*` en la app. |
| Pruebas guardadas y colecciones (`.astral/`, ▶ Play, entornos protegidos) | I V D | I V D | I D | `collections_e2e` y `saved_tests_e2e`; `desktop-e2e` bloqueante en macOS y Ubuntu, informativo en Windows. Credenciales del llavero: V sólo a mano en Linux (Secret Service, `engine_e2e`). |
| Rendimiento de la página (`page_performance`) | I D (sin CLS, tareas largas ni memoria) | I V D (igual que macOS) | I D (completo por CDP) | Detalle en [Astral_Tests.md](Astral_Tests.md#plataformas-34). Linux: `engine_e2e` a mano. Lo no expuesto se marca «no soportado», nunca 0. |
| Runner `astral-test` (CI y local) | I V D | I V D | I D | Job `e2e-runner` de `ci.yml` (Ubuntu, macOS bloqueantes; Windows informativo) con Chrome. D: `release.yml` (`build-astral-test` + `upload-astral-test`); el `latest.json` publicado (v0.2.3) lista macOS arm64 e Intel, Linux x64 y Windows x64. El binario de Windows es opcional por release (`optional: true`). |
| Extensión de VS Code / Open VSX | I | I | I | `integrations/vscode/` (versión 0.1.0). Pruebas unitarias con *fixtures*; sin test de integración en un VS Code real. **No publicada**: ningún workflow publica (`publish:vsce` / `publish:ovsx` son manuales para mantenedores) y la landing la marca como no disponible. Rutas de Windows sin verificar. |
| Plugin de Claude Code | I | I | I | `integrations/claude-code/` y `.claude-plugin/marketplace.json`; pasa `claude plugin validate`. **No distribuido**: el marketplace es el propio repositorio, que es privado, así que `/plugin install astral --marketplace Perseusoft/astral` sólo funciona con acceso al repo. |

Lo que esta matriz no establece:

- **Windows**: nada está verificado en una máquina real; la columna V de Windows
  está vacía a propósito (#34).
- **Wayland** en Linux, y WebKitGTK por debajo de 2.40 (modo Desarrollador
  desactivado en ejecución).
- Los instaladores Linux y Windows se comprueban por su contenido en el
  workflow de release; que el instalador arranque y funcione en una máquina
  limpia no se ha comprobado en este documento.
- Si Visual Studio Marketplace u Open VSX tienen ya algún listado de
  `perseusoft.astral-tests` no se ha consultado: aquí «no publicada» significa
  que el repositorio no tiene ningún mecanismo que la publique y que la landing
  no enlaza a ningún listado.

Al cambiar una promesa pública (README, landing, tienda, notas de versión),
actualiza primero esta tabla.
