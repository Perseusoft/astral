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

---

# Parte del servidor (gateway)


Issue #94. Contrato de red: `astral-report/1`. Este documento describe lo que hace el
gateway; la parte del escritorio (qué se recoge, redacción, consentimiento) se
documenta aparte.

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
constante). Si la variable no está definida o tiene menos de 32 caracteres, ambas
rutas responden 404. Las credenciales de instalación no las abren.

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
