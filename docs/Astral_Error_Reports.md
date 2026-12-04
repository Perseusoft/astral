# Astral: informes de errores

Cuando Astral falla en una máquina a la que no tenemos acceso, hoy no sale nada de ella. Este documento describe cómo la app de escritorio captura cierres inesperados y problemas de MCP (incluidos los bucles de agente) y los envía al gateway **solo con el consentimiento del usuario** (#94).

El contrato de red es `astral-report/1`, `POST /v1/reports` en el gateway. No hay servicios de terceros (Sentry y similares) ni versión móvil.

## Qué se captura

| Tipo (`kind`) | Cuándo |
|---|---|
| `crash` | Un `panic`. El hook de pánico de `main.rs` toma primero una copia del anillo de eventos, después registra el pánico con `tracing::error!` y escribe `reports/pending/<uuid>.json` desde esa copia. Nada en el hook bloquea ni entra en pánico: los cerrojos se toman con `try_lock` (si el consentimiento está bloqueado se lee del disco; si lo está el detector de bucles, se omite el bloque `mcp`), la versión del SO solo se usa si ya se conocía (se consulta al arrancar, en otro hilo) y todo corre bajo `catch_unwind`. El envío ocurre en el siguiente arranque. |
| `abnormal_exit` | Al arrancar un build de **release** se crea un marcador `reports/running/<sesión>.json` (con pid y hora de inicio); una salida limpia lo borra. Si al arrancar queda el marcador de otra sesión cuyo proceso ya no existe, la sesión anterior terminó mal y el informe se construye con los **WARN y ERROR** de `astral.log.1` (nunca las líneas INFO). Se descarta sin informe un marcador anterior al último arranque del sistema (un reinicio no es un fallo), y no se genera informe si ya hay un `crash` pendiente con la misma `session_id`. Los builds de debug no escriben marcador ni buscan uno (un Ctrl-C en `cargo tauri dev` no es un fallo). `update_install` borra el marcador antes de instalar (reiniciar no pasa por la salida limpia) y lo restaura si la instalación falla. |
| `mcp` | Un bucle de agente, o un puente `astral-mcp` que se conectó y desapareció antes de presentarse (ver más abajo). |
| `manual` | El usuario escribe una nota en «Enviar un informe…», **revisa el JSON exacto** y confirma. Mientras se revisa vive en `reports/manual/`, **fuera de los pendientes**: ni el listado, ni el aviso, ni el envío automático (`auto`, que barre los pendientes) lo ven. Confirmar lo envía por su id (sea cual sea el consentimiento); si el envío no se completa pasa a pendiente para reintentarlo; cancelar lo borra, y lo que quede en `manual/` al cerrar la app se borra al arrancar. |
| `error` | Reservado en el contrato; la app no genera hoy informes `error` automáticos (los WARN/ERROR viajan como `events` dentro de los demás). |

Los `events` salen de un anillo en memoria (500 entradas) alimentado por una capa de `tracing` con todos los WARN y ERROR, redactados al capturarlos.

### Detección de bucles

Una llamada a la misma herramienta con los mismos argumentos (comparados por hash, calculado sin copiar los argumentos; los argumentos no se guardan) **8 o más veces en 60 s desde una misma sesión** produce:

- un `WARN` `possible agent loop` (una vez por ráfaga), y
- un informe `mcp` por sesión y herramienta.

`mcp.calls` solo contiene herramienta, resultado (`ok`/`error`/`denied`) y milisegundos; nunca argumentos. Hasta 300 llamadas. Solo cuenta lo que llega por el socket MCP, no las herramientas del chat de Astral.

### Puente `astral-mcp`

El puente escribe su propio registro rotativo, `astral-mcp.log` (+ `.1`, rotación al pasar de 1 MB), en el directorio de datos de Astral (o en `--dir` / `ASTRAL_DEV_DIR` si se indicó). El directorio se crea con permisos `0700` y el archivo se fuerza a `0600` aunque ya existiera. Registra: arranque (versión, pid, socket), conexión, el cliente (solo `name` y `version` de `initialize`), desconexión, cada error y el motivo de salida con su código; también SIGTERM/SIGHUP/SIGINT y los pánicos. Nunca escribe en stdout, que es el canal MCP, y nunca registra argumentos de herramientas, texto escrito ni cargas MCP. Los bytes del cliente se reenvían en orden y por trozos, sin retener nunca una línea entera (una línea de varios MB pasa igual); solo se mira la primera línea `initialize` si cabe en 64 KiB, para el nombre del cliente. Dos puentes pueden compartir el archivo: la comprobación del tamaño, el renombrado y la reapertura de una rotación ocurren bajo un `flock` sobre `astral-mcp.log.lock` (en Unix; en Windows solo queda la re-comprobación del tamaño, que hace inofensiva una carrera perdida). Los mensajes de desconexión distinguen el cierre del cliente, el cierre de Astral y un fallo de copia (que se registra con su error).

Un `SIGKILL` no se puede registrar desde el propio proceso. Su huella es un registro que se corta tras `connected` sin línea `exit`; y la app, al cerrarse un socket cuyo cliente nunca completó `initialize` y que ella no cerró, escribe `devmcp: bridge session ended without goodbye` (y genera un informe `mcp`, como máximo uno cada 10 min). Ejemplo real: un bundle sin notarizar y en cuarentena en macOS recibió `SIGKILL` (código 137) en el primer arranque del puente. Un puente muerto a mitad de sesión no se distingue de un cierre normal desde la app.

## Consentimiento

Ajustes → General → **Informes de errores**: `ask` (por defecto), `auto` o `never`. Se guarda en `error-reports.json` en el directorio de datos.

- `ask`: la app guarda el informe y emite el evento `error-reports:pending`; la interfaz muestra un aviso no modal con **Enviar / Enviar siempre / No enviar / Ver**. *Ver* recorre **todos** los informes pendientes (Anterior / Siguiente) y muestra el JSON exacto de cada uno. *Enviar* y *No enviar* actúan solo sobre los ids que el aviso tiene en pantalla (se pasan explícitamente a Rust), nunca sobre un informe creado después de pedir la lista. Si el envío falla, el aviso sigue visible con el error y los informes se conservan.
- Ubicación (#110, #111): el aviso vive en la esquina inferior izquierda, dentro de la pila compartida `lib/notice-corner.ts`, por encima de la barra de entrada (`lib/layers.ts`) y sin cubrirla. La esquina derecha la ocupan la burbuja del chat y la esquina por defecto del Mini TV. Si a la vez hay una actualización disponible, su aviso (`components/shell/UpdateNotice.tsx`) se apila debajo del de informes. Ese aviso ofrece **Actualizar y reiniciar** (la ruta de siempre: `update_check` / `update_install`, con la firma verificada por el plugin), **Novedades** (las notas que ya trae el manifiesto) y **Más tarde** (se oculta hasta el próximo arranque o hasta que una comprobación encuentre otra versión). No instala nada por sí solo ni añade comprobaciones de red: usa la comprobación única del arranque o la de Ajustes → General.
- `auto`: se envía al arrancar y cuando se crea un informe. Al cambiar a `auto` se envían también los informes que ya esperaban (el texto de la opción lo dice).
- `never`: no se guarda nada y los pendientes se borran.

Se conservan como máximo 20 pendientes (los más antiguos salen primero) y se descartan los de más de 14 días. Un informe enviado se borra; uno rechazado de forma definitiva (400, 413) se borra. El envío solo lee las claves BYOK del llavero cuando hay al menos un informe que redactar (con la lista vacía vuelve antes de tocarlo, #40), y un id que ya no existe se ignora sin error. Un envío se detiene en el primer informe que no se puede entregar (sin red, 401/403, 429, 5xx): ese y los siguientes se conservan y se reintentan en el siguiente arranque. Un **404** significa que el gateway aún no tiene la ruta: los informes se conservan y no se vuelve a intentar hasta otra versión de la app (`reports/blocked-version`). Los envíos están serializados (uno a la vez). Un informe con la misma huella que otro pendiente no se guarda dos veces.

**Compartir registros…** guarda un zip con los registros (`astral.log`, `devmcp-audit.log`, `astral-mcp.log` y sus `.1`, el último MB de cada uno) con cada línea redactada. El nombre es `astral-logs-<aaaammddThhmmss>-<ms>.zip`, en la ruta que elija el usuario en el diálogo nativo (o en Descargas); se escribe `0600` mediante un archivo temporal creado en exclusiva y se rechaza un enlace simbólico en el destino.

## Redacción

Se aplica a **toda cadena que sale de la máquina**, incluido el zip (`apps/desktop/src-tauri/src/reports/redact.rs`, con pruebas unitarias). Primero la redacción de `astral-mcp` (`redact_secret_values` y `redact_text`: valores literales registrados, como las claves BYOK del usuario, JWT, credenciales `Basic|Bearer|Token`, claves con prefijo conocido y pares `clave: valor`), y después:

- el directorio personal pasa a `~` (sin distinguir mayúsculas; también cualquier `/Users/<x>`, `/home/<x>` y `C:\Users\<x>`, incluidos nombres con espacios);
- las URL conservan `esquema://host/ruta`, sin credenciales, query ni fragmento;
- correos → `[email]`; `Bearer …`; valores de claves que terminan en `key`, `token`, `secret`, `password`, `passwd`, `pwd`, `authorization`, `cookie`, `set-cookie`, `session`, `sid`, `auth`, `credential` con `=` o `:` (también `"token":"…"` y la forma Debug de Rust `password: "x"`) → `[redacted]`;
- tiras hexadecimales de 24 o más caracteres, o base64 de 24 o más con dígitos o mayúsculas y minúsculas mezcladas → `[redacted]`.

Las claves BYOK se registran como literales antes de finalizar, ver o enviar un informe y antes de generar el zip, pero solo si hay algo que redactar. Un informe guardado en disco se vuelve a redactar al verlo o enviarlo.

Además, desde este cambio Astral ya no escribe en `astral.log` al nivel INFO lo que el usuario escribe en el chat ni la consulta de búsqueda derivada: solo longitudes.

Nunca se envían argumentos de herramientas, texto escrito ni contenido de páginas.

## Qué se envía

El cuerpo exacto está en el contrato `astral-report/1`. Límites (medidos en unidades UTF-16, como `.length` en JavaScript): `summary` ≤ 500, `events` ≤ 500 con `message` ≤ 2000 y `target` ≤ 128, `mcp.calls` ≤ 300 con `tool` ≤ 64, `mcp.clients` ≤ 16 de ≤ 64, `app_version` ≤ 32, `session_id` ≤ 64, `os_version` ≤ 64, `note` ≤ 2000, `ms` entre 0 y 86 400 000, cuerpo ≤ 262144 bytes (se recortan eventos hasta ~250 KB). La huella (`fingerprint`) es el SHA-256 de `kind` más el primer mensaje de error sin dígitos. La firma y las pruebas de instalación son las de `/v1/llm` (`gateway_auth`); no hay otro esquema de autenticación.

## Código

- `apps/desktop/src-tauri/src/reports/`: `redact`, `model` (contrato y límites), `ring` (capa de `tracing` y lector de logs), `loops` (detector), `store` (disco, consentimiento, marcadores, bloqueo por 404), `share` (zip), `mod` (envío y ganchos).
- `apps/desktop/src-tauri/src/commands/reports.rs`: comandos `error_reports_{list,view,send,dismiss,get_consent,set_consent,share_logs,prepare_manual}` (solo ventana principal).
- `crates/astral-mcp/src/server.rs`: ganchos `Host::on_tool_call` y `Host::on_session_end`; `bridge_log.rs` y `bridge.rs`: registro del puente.
- Frontend: `store/error-reports.ts`, `components/settings/ErrorReportsCard.tsx`, `components/shell/ErrorReportsNotice.tsx`.

## Lo que no está verificado

Windows y Linux solo se compilan en CI (#34). El envío real contra el gateway de producción no se ha probado desde la app.

---

## Parte del servidor (gateway)

Issue #94. Contrato de red: `astral-report/1`. Este documento describe lo que hace el
gateway; la parte del escritorio (qué se recoge, redacción, consentimiento) está en las
secciones de arriba. El escritorio trata 400 y 413 como rechazo definitivo (borra el
informe), 404 como «el gateway aún no tiene la ruta» (se detiene hasta otra versión
de la app) y 401, 403, 429, 503 y los errores de red como reintentables.

### Recepción

`POST /v1/reports` se protege como `POST /v1/llm`: firma `X-Gateway-Sig`
(`astral-gw/2`) y prueba de instalación (`X-Astral-Install`, `X-Astral-Install-Sig`),
según `GATEWAY_SIG_MODE` y `GATEWAY_INSTALL_MODE`. Además, **la credencial de
instalación es obligatoria siempre**, sea cual sea el modo: sin una instalación
verificada la respuesta es 401 `install_required` (con `GATEWAY_INSTALL_MODE=off`
la ruta responde 404, porque no se puede verificar nada). El identificador que se
guarda sale de la prueba verificada, nunca del cuerpo, y es lo que acota disco y
frecuencia.

- Cuerpo máximo 262144 bytes (413 por encima, antes de analizar).
- Validación estricta: claves desconocidas, campos demasiado largos, `kind` no
  válido o más de 500 eventos / 300 llamadas MCP dan 400 `{ "error": ... }`.
- Antes de analizar el cuerpo se comprueban los topes de disco (en memoria):
  fichero del día o directorio completos dan 503 `reports_full`; el volumen diario
  de la instalación excedido da 429.
- Como red de seguridad, `summary`, `events[].message` y `note` se redactan en el
  servidor (claves tipo `sk-`, `gsk_`, `xai-`, `AIza`, `Bearer`, JWT,
  `key|token|secret|password=valor`, cadenas hex/base64 de 32+) a `[redacted]`
  antes de guardar. La redacción principal sigue siendo la del escritorio.
- Máximo 20 informes por hora y por instalación (429 al vigésimo primero).
- Mismo `fingerprint` de la misma instalación en 24 h: se guarda una vez, se
  incrementa `count` y se responde `{ "id": <existente>, "duplicate": true }`.
- Respuesta correcta: `202 { "id": "<uuid>", "duplicate": false }`.

No hay origen CORS nuevo: la ruta no es para navegadores.

### Almacenamiento y retención

Un fichero NDJSON por día UTC (`YYYY-MM-DD.ndjson`) en `GATEWAY_REPORTS_DIR`, solo
anexado (ficheros 0600, directorio 0700). Un duplicado añade una línea `bump` en
vez de reescribir. Los ficheros más antiguos que `GATEWAY_REPORTS_RETENTION_DAYS`
se borran al arrancar y cada 24 h. El índice de deduplicación vive en memoria y se
reconstruye al arrancar a partir de los dos últimos ficheros.

En Docker el directorio es `/var/lib/astral-gateway/reports`, dentro del volumen
`astral-gateway-metering` que ya se persiste y se `chown`a en el despliegue.

### Lectura (solo operador)

`GET /v1/reports?since=YYYY-MM-DD&kind=&limit=` y `GET /v1/reports/:id` exigen
`Authorization: Bearer $GATEWAY_REPORTS_ADMIN_TOKEN` (comparación en tiempo
constante). También las abre el token de operador `GATEWAY_ADMIN_TOKEN` (como
`Authorization: Bearer` o `X-Astral-Admin-Token`); sirve cualquiera de los dos, cada
uno solo si tiene 32+ caracteres. Si ninguno está definido, ambas rutas responden 404.
Las credenciales de instalación no las abren.

### Rutas de administración (`/v1/admin`, #176)

Solo lectura, para el panel de administración. Las protege `GATEWAY_ADMIN_TOKEN`
(el mismo de `/v1/install/revoke`; sin definir responde 404, con token erróneo 401).
No tienen CORS: ni `/v1/admin/*`, ni `GET /v1/reports`, ni `/v1/install/revoke|restore` reciben
`Access-Control-Allow-Origin` y su preflight no se aprueba (`src/cors-policy.ts`); se llaman desde
servidor (el Worker del panel) o CLI, y `X-Astral-Admin-Token` ya no figura en las cabeceras
permitidas de CORS. Nunca devuelven direcciones IP, hashes de IP, user agents ni la cadena
`os_version`: solo la versión de la app y la familia de SO (`macos|windows|linux`).

| Ruta | Respuesta |
|---|---|
| `GET /v1/admin/reports/groups?since=<fecha ISO>&kind=&limit=` (≤500, 100 por defecto) | `{ groups: [{ fingerprint, kind, title, count, installs, first_ts, last_ts, versions: [{version,count}], os: [{os,count}], sample_id }], truncated, window, approximate }`, por último avistamiento descendente. `title` sale del `summary` ya redactado (≤140 caracteres). |
| `GET /v1/admin/reports/:id` | El informe redactado, sin `os_version`. Nota: `GET /v1/reports/:id` sí devuelve `os_version`; la diferencia está pendiente de decisión del propietario. |
| `GET /v1/admin/installs/summary` | `{ total, active_7d, active_30d, revoked, by_version: [{version, active_30d}], by_os: [{os, active_30d}], generated_ts }`; `by_version` se limita a las 20 versiones con más activas más una fila `{version:"other", active_30d}` con la suma del resto (el dato lo informa el cliente). Activa = vista en la ventana y no revocada; sin dato cuenta como `unknown`. |
| `GET /v1/admin/installs?status=active\|revoked\|all&limit=&cursor=` (≤200, 50 por defecto) | `{ items: [{ install_id, created_at, last_seen_at, app_version, os, revoked }], next_cursor }`, alta más reciente primero. |

Ventana de lectura (`/v1/admin/reports/groups` y `GET /v1/reports`): `since` por defecto es hace 7 días
y nunca más de 31; un valor más antiguo se recorta y `window.clamped` lo indica
(`window: { since, default_days, max_days, clamped }`). El recorrido no guarda un registro por informe:
`groups` solo acumula por huella (instalaciones contadas hasta 10 000 por huella y 500 000 en total,
20 000 huellas, 20 versiones por grupo) y `list` solo conserva los `limit` más recientes sin `events`
ni `mcp`; `approximate: true` avisa de que se alcanzó un límite (también si la ventana supera 512 MiB
y se omiten los ficheros más antiguos). Ambos ceden el bucle de eventos entre bloques de lectura.
`get` usa un índice id → día en memoria (se construye en la primera consulta y se mantiene al enviar),
así que un id desconocido no lee ningún fichero.

Cada instalación guarda `app_version` y `os` al enrolarse y al refrescar la
credencial: del campo `client` del cuerpo de `enroll` (`astral-desktop/<versión> <so>`)
o de la cabecera opcional `X-Astral-App: <versión> <so>` (enroll y refresh, tiene
prioridad). Un valor inválido se ignora.

```bash
export GATEWAY_REPORTS_ADMIN_TOKEN=...   # nunca se imprime
scripts/reports.sh list --kind crash --limit 20
scripts/reports.sh show <id>
```

### Variables de entorno

| Variable | Por defecto | Notas |
|---|---|---|
| `GATEWAY_REPORTS_DIR` | `./data/reports` | Directorio de los ficheros NDJSON. |
| `GATEWAY_REPORTS_RETENTION_DAYS` | `30` | Días que se conservan. |
| `GATEWAY_REPORTS_ADMIN_TOKEN` | vacío | 32+ caracteres; vacío = rutas de lectura desactivadas (404). Definido pero corto: el gateway no arranca. |
| `GATEWAY_REPORTS_MAX_BYTES_PER_DAY` | 256 MiB | Tope del fichero del día (503 `reports_full`). |
| `GATEWAY_REPORTS_MAX_TOTAL_BYTES` | 2 GiB | Tope del directorio (503 `reports_full`). |
| `GATEWAY_REPORTS_MAX_BYTES_PER_INSTALL_DAY` | 2 MiB | Volumen diario por instalación (429). |

`scripts/reports.sh` solo usa https (http únicamente para localhost/127.0.0.1) y
exige un UUID en `show`.

### Informes → issues

El workflow `.github/workflows/reports-to-issues.yml` (cada hora, minuto 23, y a
mano con `workflow_dispatch`) ejecuta `scripts/reports-to-issues.mjs` (#176). Lee
`GET /v1/reports` de las últimas 48 h (`REPORTS_SINCE_HOURS`), agrupa por huella y
abre un issue por huella en `Perseusoft/astral` con las etiquetas `origen: informe`,
`estado: propuesto` y `area: developer`. La etiqueta `origen: informe` la crea el
propio script si falta.

- Deduplicación: el cuerpo del issue lleva marcadores ocultos
  (`astral-report-fingerprint`, `astral-report-count`, `astral-report-version`). Con
  el issue abierto, solo se añade un comentario si el contador creció desde el último
  marcador (un comentario por issue y ejecución). Con el issue cerrado, solo se
  reabre si llega una `app_version` más nueva que la anotada en los marcadores.
- Topes por ejecución: `MAX_NEW_ISSUES=5` issues nuevos y `MAX_COMMENTS=10`
  comentarios o reaperturas; lo que no cabe se registra en el log y se retoma en la
  siguiente. Además `MAX_NEW_ISSUES_PER_DAY=15`: se cuentan los issues
  `origen: informe` creados en las últimas 24 h (la consulta pagina con
  `gh api --paginate`, sin el límite de 1000; por encima de 5000 issues no se abre
  ninguno nuevo). La API de informes no pagina: con 500 informes devueltos el script
  vuelve a pedir por `kind` y avisa si un tipo por sí solo llega a 500.
- Anti-inundación: cualquier instalación puede enviar informes con la huella y la
  `app_version` que quiera. Los grupos se ordenan por instalaciones distintas y
  después por contador. Un issue **nuevo** exige `MIN_INSTALLS=2` instalaciones
  distintas o al menos un informe con una versión publicada.
- Versiones: la versión publicada se lee del `Cargo.toml` del checkout
  (`[workspace.package] version`, que `cargo xtask bump` mantiene sincronizado con
  `tauri.conf.json`). Una `app_version` que no sea semver o sea mayor que esa se
  trata como desconocida: no reabre issues ni se escribe en los marcadores (los
  marcadores ya existentes con versión mayor también se ignoran).
- Privacidad: todo campo se trata como texto no fiable (sin caracteres de control,
  tope de 2 KB por campo y 20 KB por issue, sin cierre de bloque de código, sin
  `@menciones` ni `#123` activos). No se publica ni el id de instalación ni la
  versión del sistema, solo familia de SO y arquitectura.
- Si el gateway responde 404 (lectura desactivada), el script lo anota y termina
  sin error.

El job usa el entorno de GitHub `reports`. El propietario debe crearlo (Settings →
Environments → `reports`) con **Deployment branches: solo `main`**, y definir ahí
el secreto (mismo valor que el gateway), no como secreto del repositorio:

```bash
gh secret set GATEWAY_REPORTS_ADMIN_TOKEN --env reports --repo Perseusoft/astral
```

Sin el secreto, el workflow avisa y sale con éxito. Prueba sin cambios: lanzar el
workflow con `dry_run` (por defecto activado a mano) o en local
`DRY_RUN=1 node scripts/reports-to-issues.mjs`, que no hace ninguna mutación con `gh`.
Tests: `node --test scripts/reports-to-issues.test.mjs`.
