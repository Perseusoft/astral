# Contador de descargas (Worker de Cloudflare)

Contador interno, solo para el equipo (#124): cuántos instaladores se descargan
por sistema operativo y cuántas actualizaciones descarga el updater de la app.
Es un Worker delante del bucket R2 `astral-storage` (`infra/r2/README.md`), en la
ruta `downloads.perseusoft.tech/astral-releases/*`. **Está listo pero no desplegado.**

## Qué cuenta y qué no

Cuenta, en una tabla D1 de contadores diarios (`daily_counts`):

| Campo | Valores |
|---|---|
| `day` | día UTC |
| `kind` | `download` (web o sin `src`), `update` (`?src=update`), `check` (`latest.json` pedido por el updater de Tauri), `manifest` (`latest.json` pedido por otro cliente, p. ej. la landing) |
| `platform` | `macos-arm64`, `macos-x64`, `windows-msi`, `windows-nsis`, `linux-appimage`, `linux-deb`, `unknown`, `-` (latest.json) |
| `version` | la carpeta de la ruta (`v0.2.10`), o `-` para latest.json |
| `hits` | cuántas veces |

Reglas:

- Solo `GET` con respuesta `200`, o `206` cuyo `Range` empieza en el byte 0 (un gestor de
  descargas o el updater puede pedir rangos: no se cuenta cada trozo).
- No se cuentan `HEAD`, `304`, `4xx` ni `5xx`, ni los `.sig`.
- `?src=web` lo añade la landing a sus botones de descarga; `?src=update` lo añade
  `scripts/ci/build-release-manifest.sh` a cada `platforms.*.url` de `latest.json`.
  Es el mismo archivo en R2: la query solo etiqueta la petición. Tauri verifica la firma sobre
  los bytes descargados, así que la query no afecta a la actualización.
- El updater se reconoce por su User-Agent (`tauri-plugin-updater/<versión>`). Solo se usa
  para clasificar `latest.json`; no se guarda.

No cuenta: instalaciones completadas, aperturas de la app ni nada dentro de la app. Una
descarga de actualización es la señal más cercana en el servidor. Una descarga cancelada
a mitad también cuenta (la respuesta fue 200).

## Privacidad

La privacidad es una promesa del producto. **No se guarda IP, ni User-Agent, ni ningún
identificador**: solo los contadores de la tabla de arriba. No hay cookies ni cabeceras
nuevas, y el Worker no modifica la petición ni la respuesta.

## Comportamiento y fallo seguro

- La petición pasa a R2 sin cambios (`fetch(request)`) y la respuesta vuelve tal cual
  (estado, cabeceras, cuerpo en streaming, Range/206, HEAD, ETag/304, CORS).
- El conteo va en `ctx.waitUntil`, dentro de `try/catch`: si D1 falla, la descarga no se entera.
- **La ruta debe estar en modo "Fail open"** (ver paso 7). Así, si el Worker no puede
  ejecutarse (límites, error de plataforma), Cloudflare sirve R2 directamente.
- `GET /astral-releases/_stats` lo responde el propio Worker antes de preguntar al origen:
  ninguna ruta `_stats` (ni `%5Fstats`, ni con `/` final) llega nunca a R2, y los
  artefactos de release (`latest.json`, `vX.Y.Z/<archivo>`) no usan ese nombre.

## Estadísticas

`GET https://downloads.perseusoft.tech/astral-releases/_stats?from=YYYY-MM-DD&to=YYYY-MM-DD`
con `Authorization: Bearer <STATS_TOKEN>`. `from` y `to` son opcionales. Devuelve JSON con
`by_platform`, `by_version` y `by_day` (cada uno por `kind`). Sin token o con token malo: `401`.
Sin `STATS_TOKEN` configurado el endpoint está desactivado (`404`). Sin CORS y con
`cache-control: no-store`. La comparación del token es en tiempo constante.

Desde la terminal:

```bash
ASTRAL_STATS_TOKEN=<STATS_TOKEN> scripts/stats/downloads.sh --from 2026-11-01
```

El script no imprime el token (lo pasa a curl por stdin) y muestra tres tablas con `jq`.

## Despliegue (lo hace el dueño, una vez)

Nada de esto se ha ejecutado. Pasos en Cloudflare:

1. **Token de API** (My Profile > API Tokens > Create Token > Custom). Permisos:
   Account / Workers Scripts / Edit; Account / D1 / Edit; Zone / Workers Routes / Edit con
   el recurso de zona limitado a `perseusoft.tech`. Copia el token y el Account ID.
2. **Secretos de GitHub** (Settings > Secrets and variables > Actions): `CLOUDFLARE_API_TOKEN`
   y `CLOUDFLARE_ACCOUNT_ID`.
3. **Base de datos D1**, desde `infra/downloads-counter/` con el token en el entorno
   (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) o tras `wrangler login`:
   `npx wrangler@4.168.0 d1 create astral-downloads-counter`. Guarda el `database_id` que imprime
   como secreto de GitHub `D1_DATABASE_ID`. No lo escribas en `wrangler.toml`: el workflow
   sustituye el marcador `REPLACE_WITH_D1_DATABASE_ID` en la ejecución.
4. **Primer despliegue**: Actions > "Deploy downloads counter" > Run workflow. Aplica la
   migración `migrations/0001_daily_counts.sql` y despliega el Worker con la ruta de
   `wrangler.toml`. Orden recomendado: antes de publicar una release con `?src=update`,
   para que las primeras actualizaciones ya se cuenten.
5. **Secreto de estadísticas**: genera un valor aleatorio
   (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) y ponlo con
   `npx wrangler@4.168.0 secret put STATS_TOKEN` en `infra/downloads-counter/` (te lo pide por
   stdin). Guárdalo en tu gestor de contraseñas. Persiste entre despliegues.
6. **Comprobar**: `curl -sI https://downloads.perseusoft.tech/astral-releases/latest.json`
   debe seguir igual que antes (mismas cabeceras y CORS), y `scripts/stats/downloads.sh`
   debe mostrar filas tras una descarga de prueba.
7. **Fail open**: Workers & Pages > `astral-downloads-counter` > Settings > Domains & Routes >
   la ruta `downloads.perseusoft.tech/astral-releases/*` > Edit > Failure mode: **Fail open
   (proceed)**. `wrangler.toml` no fija este ajuste (no verificado: confirmar en el panel).

Dry run local (no toca Cloudflare): `npx wrangler@4.168.0 deploy --dry-run --outdir /tmp/out`
desde una copia de esta carpeta, o desde esta misma.

## Retroceder

Borra la ruta (Workers & Pages > el Worker > Settings > Domains & Routes > eliminar la ruta
`downloads.perseusoft.tech/astral-releases/*`) o `npx wrangler@4.168.0 delete`. Las descargas
siguen funcionando porque el host sigue apuntando a R2. Los datos quedan en D1. Los
`?src=...` en las URLs son inertes sin el Worker: R2 ignora la query.

## Pruebas

```bash
pnpm vitest run infra/downloads-counter   # también las recoge `pnpm test`
pnpm type-check                           # incluye infra/downloads-counter
```

Las pruebas usan un `fetch` simulado como origen y un D1 en memoria. No hay prueba contra
Cloudflare real.
