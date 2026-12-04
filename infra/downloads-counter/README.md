# Contador de descargas (Worker de Cloudflare)

Contador interno, solo para el equipo (#124): cuántos instaladores se descargan
por sistema operativo y cuántas actualizaciones descarga el updater de la app.
Es un Worker delante del bucket R2 `astral-storage` (`infra/r2/README.md`), en la
rutas `downloads.astrallab.dev/astral-releases/*` y `downloads.perseusoft.tech/astral-releases/*` (host nuevo y host antiguo, #154; primero una ruta estrecha, ver Despliegue). **Está listo pero no desplegado.** El mismo Worker sirve además un panel interno en `admin.astrallab.dev/admin/` (sección "Panel de administración").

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

- Solo `GET` con respuesta `200`, o `206` cuyo `Range` empieza en el byte 0 y es abierto (`bytes=0-`) o llega a 1 MiB
  (un gestor de descargas o el updater puede pedir rangos: no se cuenta cada trozo ni las sondas).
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
- El script llama a `ctx.passThroughOnException()` al empezar: si lanza una excepción, Cloudflare
  reenvía la petición al origen (R2) como si no hubiera Worker.
- El modo **"Fail open"** de la ruta cubre solo el límite diario de peticiones del plan
  (Workers Free: 100 000 al día; al superarlo, con fail closed las peticiones darían error).
  **No** cubre errores del script ni de D1: eso lo cubren `passThroughOnException` y el
  `try/catch`. Aun así hay que ponerlo en "Fail open" (paso 3 del despliegue).
- Recomendación: Workers Paid, o una regla de rate limit en la zona, para que un pico de
  descargas (o un abuso) no agote el límite diario del plan gratuito.
- `GET /astral-releases/_stats` lo responde el propio Worker antes de preguntar al origen:
  ninguna ruta `_stats` (ni `%5Fstats`, ni con `/` final) llega nunca a R2, y los
  artefactos de release (`latest.json`, `vX.Y.Z/<archivo>`) no usan ese nombre.

Los números son una **cota superior**: una descarga cancelada a mitad, un reintento o un
mirror automático también cuentan. `check` cuenta peticiones de `latest.json`, **no usuarios**
(cada app comprueba varias veces). Un 206 solo cuenta si el rango es `bytes=0-` o llega hasta
1 MiB como mínimo (`bytes=0-99` es una sonda, no una descarga). La carpeta de versión solo se
guarda si es `vX.Y.Z` o `vX.Y.Z-sufijo`; cualquier otra cosa se agrupa como `other`.

**Hasta la próxima release**, el `latest.json` publicado no lleva `?src=update`: las
actualizaciones que se descarguen antes se cuentan como `download`. El `?src=update` empieza
a existir con la primera release publicada tras este cambio.

## Estadísticas

`GET https://downloads.astrallab.dev/astral-releases/_stats?from=YYYY-MM-DD&to=YYYY-MM-DD`
con `Authorization: Bearer <STATS_TOKEN>`. `from` y `to` son opcionales. Devuelve JSON con
`by_platform`, `by_version` y `by_day` (cada uno por `kind`). Sin token o con token malo: `401`.
Sin `STATS_TOKEN` configurado, o con uno de menos de 32 caracteres, el endpoint está desactivado (`404`). `by_version` va ordenado por semver (v0.2.9 antes que v0.2.10). Sin CORS y con
`cache-control: no-store`. La comparación del token es en tiempo constante.

Desde la terminal:

```bash
ASTRAL_STATS_TOKEN=<STATS_TOKEN> scripts/stats/downloads.sh --from 2026-11-01
```

El script no imprime el token (lo pasa a curl por stdin) y muestra tres tablas con `jq`.

## Panel de administración (Vue, `admin.astrallab.dev/admin/`)

Una SPA de Vue + PrimeVue (`packages/astral-admin`, #176) servida por este Worker como
*static assets* (`[assets]` en `wrangler.toml`, directorio `../../packages/astral-admin/dist`).
Muestra: descargas y actualizaciones por sistema y versión (D1), informes de error agrupados por
huella, instalaciones activas por versión y sistema (con revocar y restaurar una instalación) y
el estado de los servicios.

El panel tiene **su propio host**, `admin.astrallab.dev` (dominio personalizado del Worker, sin
origen detrás), y no comparte origen con la landing (`astrallab.dev`): así ningún script de la
landing puede usar la cookie de Access contra la API. `/admin/*` en `astrallab.dev` ya no lo
atiende el Worker (ni siquiera tiene ruta): nunca sirve el panel ni la API. En el host del panel,
tras Access, `/` redirige (302) a `/admin/` y cualquier otra ruta fuera de `/admin` da `404`; esas
peticiones nunca pasan al origen (`passThroughOnException` solo se registra en los hosts de
descargas). Rutas bajo `admin.astrallab.dev/admin/`:

| Ruta | Qué hace |
|---|---|
| `GET /admin/api/stats?from&to` | Contadores de descargas (mismo formato que `/_stats`). |
| `GET /admin/api/health` | Comprobaciones de una lista fija: gateway `/health`, Sentinel (si `SENTINEL_HEALTH_URL`), landing, `latest.json` de releases (con su versión) y de `astral-test`. 5 s de timeout, sin seguir redirecciones, `ok` = 2xx. El `latest.json` de releases se lee con un `Range` pequeño (206) para que el contador no lo cuente como `manifest`; la landing (`https://astrallab.dev/`) es otro host sin ruta del Worker, así que no reentra. |
| `/admin/api/gw/<ruta>` | Proxy al gateway con lista cerrada (abajo). |
| el resto | La SPA: `/admin/assets/*` son los ficheros, cualquier otra ruta sin extensión devuelve `index.html`. |

**Proxy del gateway.** Solo estas rutas, hacia `${GATEWAY_URL}/v1/<ruta>` (https, por defecto
`https://astral-gateway.perseusoft.tech`); cualquier otra da `404`: `GET admin/reports/groups`
(`since`, `kind`, `limit`), `GET admin/reports/<uuid>`, `GET admin/installs/summary`,
`GET admin/installs` (`status`, `limit`, `cursor`), `POST install/revoke` y `POST install/restore`.
Solo se reenvían los parámetros permitidos y validados; en los `POST` el cuerpo (máx. 4 KiB) se
reconstruye con `install_id` y `reason` (máx. 200 caracteres) validados. El Worker añade
`X-Astral-Admin-Token` con el secreto `GATEWAY_ADMIN_TOKEN` (mín. 32 caracteres; si falta, `503`)
y no reenvía ninguna cabecera del navegador (ni cookies ni el JWT de Access). Los `POST` exigen
`X-Astral-Admin: 1` y `Origin: https://admin.astrallab.dev` (CSRF), si no `403`. `install_id` debe ser un UUID en minúsculas (el formato que acuña el gateway con `crypto.randomUUID()`). Sin redirecciones (un
3xx es `502`), 10 s de timeout, respuesta máx. 2 MiB y solo JSON; un `401`/`403` del gateway se
devuelve como `502` (token malo, no sesión caducada). Cada `POST` deja una línea de auditoría en
los logs del Worker (correo de Access, acción, `install_id`, estado; nunca un token), también los
rechazos por CSRF y los `400`/`413` (correo, acción y motivo). Los logs se conservan porque
`wrangler.toml` tiene `[observability] enabled = true`; se ven en Workers & Pages > el Worker > Logs.

**Cabeceras.** El HTML lleva `Content-Security-Policy` estricta (`default-src 'self'`,
`script-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`, `base-uri 'none'`,
`form-action 'none'`; `style-src` admite `'unsafe-inline'` porque PrimeVue en modo estilizado
inyecta `<style>` en ejecución, los scripts no), `nosniff`, `Referrer-Policy: no-referrer`,
`noindex` y `no-store` (también la API). Las respuestas JSON y de error llevan además
`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. Sin los ficheros de la SPA, `/admin/` responde
`503 admin panel not built`.

**Acceso: solo nosotros, con Cloudflare Access.** Con `run_worker_first = true` toda petición,
ficheros estáticos incluidos, pasa por el Worker, que exige un JWT de Access válido en
`Cf-Access-Jwt-Assertion` antes de servir nada (RS256 con WebCrypto contra
`https://<equipo>.cloudflareaccess.com/cdn-cgi/access/certs`, claves en caché 10 minutos):
firma, `aud` = `ACCESS_AUD`, `iss` = `https://<ACCESS_TEAM_DOMAIN>`, `exp` y `nbf`, y el `email`
contra `ADMIN_EMAILS` (obligatorio: una identidad sin `email`, como un service token, se rechaza). Nunca se confía en `Cf-Access-Authenticated-User-Email`.
El Worker solo atiende el panel en el host `admin.astrallab.dev` y `/_stats` solo en los dos hosts de descargas (`downloads.astrallab.dev` y `downloads.perseusoft.tech`, dominios personalizados del mismo bucket); en el otro host esas rutas pasan al origen como cualquier otra. Los reintentos de descarga de las claves de Access están limitados a uno por minuto, también si fallan.
Sin `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` o `ADMIN_EMAILS` configurados, el host del panel responde `404` (falla cerrado);
un token ausente o inválido responde `403`. El bearer `STATS_TOKEN` y `/_stats` siguen igual,
para scripts (`scripts/stats/downloads.sh`). El dominio personalizado `admin.astrallab.dev` está en
`wrangler.toml` y `set-route.mjs` lo mantiene en las etapas `narrow` y `wide`.

**Compilar y desplegar.** El workflow compila la SPA en un job aparte
(`build-admin`: sin entorno, sin secretos, `contents: read`; `pnpm install --frozen-lockfile` y
`pnpm --filter @astral/admin build`) y sube `dist/` como artefacto; el job `deploy` (con el
entorno y los secretos) hace un checkout limpio, descarga el artefacto, comprueba que existe
`index.html` y ejecuta `npm ci --ignore-scripts` y wrangler. Ningún script de dependencias del
SPA corre donde está `CLOUDFLARE_API_TOKEN`. A mano, desde la raíz:
`pnpm --filter @astral/admin build` y luego, en `infra/downloads-counter/` (con `npm ci`),
`npx wrangler deploy --dry-run --outdir /tmp/out` para comprobar que empaqueta. Esta carpeta sigue
con npm (`package-lock.json`); no está migrada a pnpm.

**Lista del dueño (nada de esto está hecho):**

- [ ] Aplicación de Access para `admin.astrallab.dev` (host completo, sin path), política Allow solo con tu correo (pasos abajo).
- [ ] DNS: el dominio personalizado `admin.astrallab.dev` lo crea `wrangler deploy` (`custom_domain = true`); comprueba que no existe ya un registro DNS `admin` en la zona (si existe, bórralo antes: el despliegue se niega a sobrescribirlo).
- [ ] `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y `ADMIN_EMAILS` (tu correo, **obligatorio**: vacío = 404) en `wrangler.toml` (`[vars]`).
- [ ] Generar `GATEWAY_ADMIN_TOKEN` (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) y ponerlo **con el mismo valor** en el Worker (`npx wrangler secret put GATEWAY_ADMIN_TOKEN` en `infra/downloads-counter/`) y en el `.env` del gateway (`GATEWAY_ADMIN_TOKEN`); reiniciar el gateway. Guardarlo en el gestor de contraseñas.
- [ ] Si hay URL de salud de Sentinel, ponerla en `SENTINEL_HEALTH_URL`; vacía, esa comprobación se omite.
- [ ] El gateway con las rutas `/v1/admin/*` desplegado antes que el Worker (`RELEASE.md`).
- [ ] Lanzar "Deploy downloads counter" desde `main` y comprobar: sin sesión, `https://admin.astrallab.dev/admin/` redirige al login de Access; con sesión se ve el panel; `https://astrallab.dev/admin/` no es el panel.

Crear la aplicación de Access (plan gratuito de Zero Trust, hasta 50 usuarios):

1. Cloudflare > Zero Trust (si es la primera vez, elige un nombre de equipo y el plan Free).
   El nombre de equipo da el dominio `<equipo>.cloudflareaccess.com` (Settings > Custom pages
   o Settings > General): ese es `ACCESS_TEAM_DOMAIN`.
2. Settings > Authentication > Login methods: deja **One-time PIN** (código por correo).
3. Access > Applications > Add an application > Self-hosted. Application domain:
   `admin.astrallab.dev`, sin path (cubre todo el host). Session Duration: p. ej. 24 horas.
4. Policy: Action **Allow**, Include > Emails: solo el correo del dueño. Sin política de Allow
   nadie entra.
5. Guarda y abre la aplicación (Overview): copia el **Application Audience (AUD) Tag**:
   es `ACCESS_AUD`.
6. Pon los valores en `wrangler.toml` (`[vars]`: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y, para una
   allowlist obligatoria, `ADMIN_EMAILS` separados por comas). No son secretos. Haz commit y vuelve a
   lanzar el workflow.
7. El token de API del workflow necesita además Zone > Workers Routes > Edit sobre la zona
   `astrallab.dev` (el dominio del panel está en esa zona).

Si la ruta del Worker llegara a casar sin que Access esté delante, el Worker devuelve `403`/`404`
por sí mismo: la protección no depende solo de la configuración de Access.

## Despliegue (lo hace el dueño, una vez)

Nada de esto se ha ejecutado. El despliegue es por etapas: primero una ruta estrecha,
se comprueba, y solo entonces se amplía.

1. **Token de API** (My Profile > API Tokens > Create Token > Custom). Permisos:
   Account / Workers Scripts / Edit; Account / D1 / Edit; Zone / Workers Routes / Edit con
   los recursos de zona limitados a `perseusoft.tech` y `astrallab.dev`. Copia el token y el Account ID.
2. **Entorno de GitHub `downloads-counter`** (Settings > Environments > New environment):
   Required reviewers = el dueño; Deployment branches = solo `main`. Pon ahí los secretos
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` y `D1_DATABASE_ID` (no a nivel de repositorio).
   El workflow solo corre desde `main`.
3. **Fail open ANTES del primer despliegue**: no se puede fijar desde `wrangler.toml` (no
   verificado). Tras crear la ruta se ajusta en el panel (Workers & Pages >
   `astral-downloads-counter` > Settings > Domains & Routes > la ruta > Edit > Failure mode:
   **Fail open (proceed)**); como la ruta solo existe tras el primer despliegue, haz el primer
   despliegue con la ruta estrecha (paso 5), pon Fail open enseguida y no pases a la comprobación
   ni a ampliar hasta que esté puesto. **Solo en las rutas de descargas**
   (`downloads.astrallab.dev/...` y `downloads.perseusoft.tech/...`). El dominio del panel `admin.astrallab.dev` se deja en
   **Fail closed**: si el Worker no puede ejecutarse, el panel no debe quedar abierto ni servirse
   sin Access (y en ese host el Worker no registra `passThroughOnException`: si el script lanza, responde `500`, nunca pasa al origen).
4. **Base de datos D1**, desde `infra/downloads-counter/` (con `npm ci` hecho, wrangler queda
   fijado a 4.168.0 por `package.json` y `package-lock.json`) y el token en el entorno:
   `npx wrangler d1 create astral-downloads-counter`. Guarda el `database_id` como secreto
   `D1_DATABASE_ID` del entorno. No lo escribas en `wrangler.toml`: el workflow lo valida
   (`^[0-9a-f-]{36}$`) y sustituye el marcador `REPLACE_WITH_D1_DATABASE_ID` en la ejecución.
5. **Primer despliegue, ruta estrecha**: Actions > "Deploy downloads counter" > Run workflow
   desde `main` con `route = narrow`. Aplica la migración y despliega con las rutas
   `downloads.astrallab.dev/astral-releases/v0.2.10/*`, `downloads.perseusoft.tech/astral-releases/v0.2.10/*` y las dos `.../astral-releases/_stats`
   (`set-route.mjs` solo acepta `narrow` o `wide`). Nada más pasa por el Worker.
   Antes hay que añadir `downloads.astrallab.dev` como dominio personalizado del bucket (R2 > `astral-storage` > Settings > Custom Domains) y mantener `downloads.perseusoft.tech`: sin ellos la ruta no tiene a qué enlazar.
6. **Secreto de estadísticas**: genera un valor aleatorio de al menos 32 caracteres
   (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) y ponlo con
   `npx wrangler secret put STATS_TOKEN` en `infra/downloads-counter/` (lo pide por stdin).
   Guárdalo en tu gestor de contraseñas. Persiste entre despliegues.
7. **Lista de comprobación (pasa / falla)**, con un artefacto de `v0.2.10` (ejemplo:
   `U=https://downloads.astrallab.dev/astral-releases/v0.2.10/Astral_v0.2.10_aarch64.app.tar.gz`).
   Toma antes de desplegar la longitud y el ETag de referencia con `curl -sI $U`.
   - HEAD: `curl -sI $U` devuelve `200` con el mismo `content-length` y `etag` que antes.
   - GET con rango: `curl -s -D - -o /dev/null -H 'Range: bytes=0-99' $U` devuelve `206` y
     una cabecera `content-range: bytes 0-99/<total>`.
   - CORS: `curl -sI -H 'Origin: https://astrallab.dev' https://downloads.astrallab.dev/astral-releases/latest.json | grep -i access-control`
     sigue mostrando `access-control-allow-origin: https://astrallab.dev` (latest.json aún no
     pasa por el Worker en esta etapa; sirve de control, y se repite tras ampliar).
   - Descarga completa: `curl -s -o /tmp/a.tar.gz -D - $U` termina con `200`, el mismo
     `content-length`/`etag` de antes, y el tamaño del archivo coincide.
   - Panel (cuando `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` estén puestos): `curl -sI https://admin.astrallab.dev/admin/`
     sin sesión redirige (302) a la página de login de Access; en el navegador, tras entrar con el
     código por correo, se ve el panel; una petición directa al Worker sin el JWT (p. ej. con
     `curl -H 'Cf-Access-Authenticated-User-Email: x@y.z'`, que no vale) da `403`, o `404` si las
     variables siguen vacías. `https://astrallab.dev/admin/` no pasa por el Worker. El resto de `astrallab.dev` (`/`, `/docs`) no cambia.
   - Estadísticas: `ASTRAL_STATS_TOKEN=... scripts/stats/downloads.sh` muestra 1 `download`
     para `macos-arm64` / `v0.2.10` por la descarga completa (el GET con rango `0-99` y el HEAD no
     cuentan) y sin token la URL da `401`.
   Todo debe pasar. Si algo falla, retrocede (siguiente sección) y no amplíes.
8. **Ampliar**: vuelve a lanzar el workflow con `route = wide` (`.../astral-releases/*`) y repite
   la lista de comprobación, esta vez también con `latest.json` (CORS y cuerpo idénticos).

Dry run local (no toca Cloudflare), en una copia de esta carpeta tras `npm ci`:
`npx wrangler deploy --dry-run --outdir /tmp/out`.

## Retroceder

Borra las rutas (Workers & Pages > el Worker > Settings > Domains & Routes > eliminar cada ruta de descargas
`downloads.astrallab.dev/...` y `downloads.perseusoft.tech/...`) o `npx wrangler delete`. Las descargas
siguen funcionando porque el host sigue apuntando a R2. Los datos quedan en D1. Los
`?src=...` en las URLs son inertes sin el Worker: R2 ignora la query.

## Pruebas

```bash
pnpm vitest run infra/downloads-counter   # también las recoge `pnpm test`
pnpm type-check                           # incluye infra/downloads-counter
```

Las pruebas usan un `fetch` simulado como origen (y como gateway), los assets simulados y un D1 en memoria. No hay prueba contra
Cloudflare real.
