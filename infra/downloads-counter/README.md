# Contador de descargas (Worker de Cloudflare)

Contador interno, solo para el equipo (#124): cuántos instaladores se descargan
por sistema operativo y cuántas actualizaciones descarga el updater de la app.
Es un Worker delante del bucket R2 `astral-storage` (`infra/r2/README.md`), en la
rutas `downloads.astrallab.dev/astral-releases/*` y `downloads.perseusoft.tech/astral-releases/*` (host nuevo y host antiguo, #154; primero una ruta estrecha, ver Despliegue). **Está listo pero no desplegado.** El mismo Worker sirve además un panel interno en `astrallab.dev/admin/downloads` (sección "Panel de administración").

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

## Panel de administración (`astrallab.dev/admin/downloads`)

Una página HTML autocontenida (CSS y JS en línea, sin CDNs ni fuentes externas, CSP estricta
con hashes, `no-store`, `noindex`) con descargas y actualizaciones por sistema, comprobaciones,
tabla por versión y gráfico diario en SVG con tabla alternativa, rango 7/30/90 días o todo, tema
claro/oscuro y apto para móvil. Su JSON es `GET /admin/api/stats?from&to` (mismo formato que
`/_stats`, mismo origen, sin CORS).

La ruta `astrallab.dev/admin/*` solo captura `/admin/*` (el `/admin` a secas no casa con ella y lo sirve el propio sitio; no se añade una ruta exacta `astrallab.dev/admin` porque no hace falta: el panel vive en `/admin/downloads`); el resto del sitio (Astro tras nginx)
no pasa por el Worker. `set-route.mjs` la incluye en las etapas `narrow` y `wide`.

**Acceso: solo nosotros, con Cloudflare Access.** Las dos rutas `/admin` exigen un JWT de
Access válido en `Cf-Access-Jwt-Assertion`, que el Worker verifica él mismo (RS256 con WebCrypto
contra `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/certs`, claves en caché 10 minutos):
firma, `aud` = `ACCESS_AUD`, `iss` = `https://<ACCESS_TEAM_DOMAIN>`, `exp` y `nbf`, y opcionalmente
el `email` contra `ADMIN_EMAILS`. Nunca se confía en `Cf-Access-Authenticated-User-Email`.
El Worker solo atiende `/admin` en el host `astrallab.dev` y `/_stats` solo en los dos hosts de descargas (`downloads.astrallab.dev` y `downloads.perseusoft.tech`, dominios personalizados del mismo bucket); en el otro host esas rutas pasan al origen como cualquier otra. Los reintentos de descarga de las claves de Access están limitados a uno por minuto, también si fallan.
Sin `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` configurados, `/admin` responde `404` (falla cerrado);
un token ausente o inválido responde `403`. El bearer `STATS_TOKEN` y `/_stats` siguen igual,
para scripts (`scripts/stats/downloads.sh`).

Crear la aplicación de Access (plan gratuito de Zero Trust, hasta 50 usuarios):

1. Cloudflare > Zero Trust (si es la primera vez, elige un nombre de equipo y el plan Free).
   El nombre de equipo da el dominio `<equipo>.cloudflareaccess.com` (Settings > Custom pages
   o Settings > General): ese es `ACCESS_TEAM_DOMAIN`.
2. Settings > Authentication > Login methods: deja **One-time PIN** (código por correo).
3. Access > Applications > Add an application > Self-hosted. Application domain:
   `astrallab.dev`, path `admin` (cubre `/admin` y subrutas). Session Duration: p. ej. 24 horas.
4. Policy: Action **Allow**, Include > Emails: los correos del equipo. Sin política de Allow
   nadie entra.
5. Guarda y abre la aplicación (Overview): copia el **Application Audience (AUD) Tag**:
   es `ACCESS_AUD`.
6. Pon los valores en `wrangler.toml` (`[vars]`: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y, para una
   segunda barrera, `ADMIN_EMAILS` separados por comas). No son secretos. Haz commit y vuelve a
   lanzar el workflow.
7. El token de API del workflow necesita además Zone > Workers Routes > Edit sobre la zona
   `astrallab.dev` (la ruta del panel está en esa zona).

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
   (`downloads.astrallab.dev/...` y `downloads.perseusoft.tech/...`). La ruta del panel `astrallab.dev/admin/*` se deja en
   **Fail closed**: si el Worker no puede ejecutarse, el panel no debe quedar abierto ni servirse
   sin Access (y si el script lanza, `passThroughOnException` envía la petición al sitio, que
   no tiene `/admin` y responde 404).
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
   - Panel (cuando `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` estén puestos): `curl -sI https://astrallab.dev/admin/downloads`
     sin sesión redirige (302) a la página de login de Access; en el navegador, tras entrar con el
     código por correo, se ve el panel; una petición directa al Worker sin el JWT (p. ej. con
     `curl -H 'Cf-Access-Authenticated-User-Email: x@y.z'`, que no vale) da `403`, o `404` si las
     variables siguen vacías. El resto de `astrallab.dev` (`/`, `/docs`) no cambia.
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

Las pruebas usan un `fetch` simulado como origen y un D1 en memoria. No hay prueba contra
Cloudflare real.
