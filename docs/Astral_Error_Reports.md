# Astral: informes de errores

Cuando Astral falla en una máquina a la que no tenemos acceso, hoy no sale nada de ella. Este documento describe cómo la app de escritorio captura cierres inesperados, errores y problemas de MCP (incluidos los bucles de agente) y los envía al gateway **solo con el consentimiento del usuario** (#94).

El contrato de red es `astral-report/1`, `POST /v1/reports` en el gateway. No hay servicios de terceros (Sentry y similares) ni versión móvil.

## Qué se captura

| Tipo (`kind`) | Cuándo |
|---|---|
| `crash` | Un `panic`. El hook de pánico de `main.rs` escribe `reports/pending/<uuid>.json` antes de morir; el envío ocurre en el siguiente arranque. |
| `abnormal_exit` | Al arrancar se crea un marcador `reports/running/<sesión>.json`; una salida limpia lo borra. Si al arrancar queda un marcador de otra sesión cuyo proceso ya no existe, la sesión anterior terminó mal: el informe se construye con la cola de `astral.log.1`. Solo en builds de release (un Ctrl-C en `cargo tauri dev` no es un fallo). |
| `mcp` | Un bucle de agente, o un puente `astral-mcp` que se conectó y desapareció antes de presentarse (ver más abajo). |
| `manual` | El usuario pulsa «Enviar un informe…» en Ajustes y escribe una nota. Se envía de inmediato, sea cual sea el consentimiento. |
| `error` | Reservado en el contrato; hoy la app no genera informes `error` automáticos (los WARN/ERROR viajan como `events` dentro de los demás). |

Los `events` salen de un anillo en memoria (500 entradas) alimentado por una capa de `tracing` con todos los WARN y ERROR.

### Detección de bucles

Una llamada a la misma herramienta con los mismos argumentos (comparados por hash, los argumentos no se guardan) **8 o más veces en 60 s desde una misma sesión** produce:

- un `WARN` `possible agent loop` (una vez por ráfaga), y
- un informe `mcp` por sesión y herramienta.

`mcp.calls` solo contiene herramienta, resultado (`ok`/`error`/`denied`) y milisegundos; nunca argumentos. Hasta 300 llamadas.

### Puente `astral-mcp`

El puente escribe su propio registro rotativo, `astral-mcp.log` (+ `.1`, ≤ 1 MB cada uno), en el directorio de datos de Astral (o en `--dir` / `ASTRAL_DEV_DIR` si se indicó): arranque, conexión, desconexión, cada error y el motivo de salida (incluidas las señales SIGTERM/SIGHUP/SIGINT y los pánicos). Nunca escribe en stdout, que es el canal MCP.

Un `SIGKILL` no se puede registrar desde el propio proceso. Su huella es un registro que se corta tras `connected` sin línea `exit`; y la app, al cerrarse un socket cuyo cliente nunca completó `initialize` y que ella no cerró, escribe `devmcp: bridge session ended without goodbye` (y genera un informe `mcp`, como máximo uno cada 10 min). Ejemplo real: un bundle sin notarizar y en cuarentena en macOS recibió `SIGKILL` (código 137) en el primer arranque del puente.

## Consentimiento

Ajustes → General → **Informes de errores**: `ask` (por defecto), `auto` o `never`. Se guarda en `error-reports.json` en el directorio de datos.

- `ask`: la app guarda el informe y emite el evento `error-reports:pending`; la interfaz muestra un aviso no modal con **Enviar / Enviar siempre / No enviar / Ver**. *Ver* muestra el JSON exacto.
- `auto`: se envía al arrancar y cuando se crea un informe.
- `never`: no se guarda nada y los pendientes se borran.

Se conservan como máximo 20 pendientes (los más antiguos salen primero) y se descartan los de más de 14 días. Un informe enviado se borra; uno que falla (sin red, 401/403, 429, 5xx) se reintenta en el siguiente arranque; uno rechazado de forma definitiva (400, 413) se borra. Un informe con la misma huella que otro pendiente no se guarda dos veces.

**Compartir registros…** guarda un zip con los registros (`astral.log`, `devmcp-audit.log`, `astral-mcp.log` y sus `.1`, el último MB de cada uno) con cada línea redactada, en la ruta que elija el usuario en el diálogo nativo (o en Descargas).

## Redacción

Se aplica a **toda cadena que sale de la máquina**, incluido el zip (`apps/desktop/src-tauri/src/reports/redact.rs`, con pruebas unitarias):

- el directorio personal pasa a `~` (también cualquier `/Users/<x>`, `/home/<x>`, `C:\Users\<x>`);
- las URL conservan `esquema://host/ruta`, sin credenciales, query ni fragmento;
- correos → `[email]`; `Bearer …` y valores de `key=`, `token=`, `secret=`, `password=` (y `"token":"…"`) → `[redacted]`;
- tiras hexadecimales o base64 de 24 o más caracteres → `[redacted]`.

Nunca se envían argumentos de herramientas, texto escrito ni contenido de páginas.

## Qué se envía

El cuerpo exacto está en el contrato `astral-report/1` (campos y límites: `summary` ≤ 500, `events` ≤ 500 con `message` ≤ 2000, `mcp.calls` ≤ 300, `note` ≤ 2000, cuerpo ≤ 262144 bytes). La huella (`fingerprint`) es el SHA-256 de `kind` más el primer mensaje de error sin dígitos. La firma y las pruebas de instalación son las de `/v1/llm` (`gateway_auth`); no hay otro esquema de autenticación.

## Código

- `apps/desktop/src-tauri/src/reports/`: `redact`, `model` (contrato y límites), `ring` (capa de `tracing` y lector de logs), `loops` (detector), `store` (disco, consentimiento, marcadores), `share` (zip), `mod` (envío y ganchos).
- `apps/desktop/src-tauri/src/commands/reports.rs`: comandos `error_reports_*` (solo ventana principal).
- `crates/astral-mcp/src/server.rs`: ganchos `Host::on_tool_call` y `Host::on_session_end`; `bridge_log.rs`: registro del puente.
- Frontend: `store/error-reports.ts`, `components/settings/ErrorReportsCard.tsx`, `components/shell/ErrorReportsNotice.tsx`.

## Lo que no está verificado

Windows y Linux solo se compilan en CI (#34). El envío real contra el gateway de producción no se ha probado desde la app.
