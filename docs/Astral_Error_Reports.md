# Informes de error (lado gateway)

Issue #94. Contrato de red: `astral-report/1`. Este documento describe lo que hace el
gateway; la parte del escritorio (qué se recoge, redacción, consentimiento) se
documenta aparte.

## Recepción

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

## Almacenamiento y retención

Un fichero NDJSON por día UTC (`YYYY-MM-DD.ndjson`) en `GATEWAY_REPORTS_DIR`, solo
anexado (ficheros 0600, directorio 0700). Un duplicado añade una línea `bump` en
vez de reescribir. Los ficheros más antiguos que `GATEWAY_REPORTS_RETENTION_DAYS`
se borran al arrancar y cada 24 h. El índice de deduplicación vive en memoria y se
reconstruye al arrancar a partir de los dos últimos ficheros.

En Docker el directorio es `/var/lib/astral-gateway/reports`, dentro del volumen
`astral-gateway-metering` que ya se persiste y se `chown`a en el despliegue.

## Lectura (solo operador)

`GET /v1/reports?since=YYYY-MM-DD&kind=&limit=` y `GET /v1/reports/:id` exigen
`Authorization: Bearer $GATEWAY_REPORTS_ADMIN_TOKEN` (comparación en tiempo
constante). Si la variable no está definida o tiene menos de 32 caracteres, ambas
rutas responden 404. Las credenciales de instalación no las abren.

```bash
export GATEWAY_REPORTS_ADMIN_TOKEN=...   # nunca se imprime
scripts/reports.sh list --kind crash --limit 20
scripts/reports.sh show <id>
```

## Variables de entorno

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
