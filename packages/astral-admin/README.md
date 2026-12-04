# @astral/admin

Panel de administración interno del equipo de Astral (#176): una SPA Vue 3 + PrimeVue 4 + Vite
y un servidor local (`server.mjs`) que la sirve. No es parte de la app de escritorio, no se publica
y solo corre en la máquina del dueño.

## Qué muestra

- **Overview**: descargas de 7 y 30 días, comprobaciones de actualización, instalaciones activas,
  grupos de error de los últimos 7 días y servicios arriba o caídos.
- **Downloads**: descargas por plataforma, versión y día (contadores del Worker de descargas, vía `_stats`, rango de fechas).
- **Errors**: informes de error agrupados por huella (fingerprint), con detalle del informe de muestra
  y un botón "Create GitHub issue" que abre un issue prellenado (marcador
  `<!-- astral-report-fingerprint: ... -->`, etiqueta `origen: informe`) y otro para buscar issues existentes.
- **Installs**: resumen de instalaciones activas por versión y SO, lista con filtro y paginación,
  y revocar o restaurar una instalación (con diálogo de confirmación).
- **Services**: estado de los servicios (comprobación hecha por el servidor local).

## Qué NO guarda ni muestra

Sin IP, sin user agent, sin identidad de persona. De cada instalación solo se ve el identificador
de instalación, las fechas de alta y última actividad, la versión de la app y la familia de SO.
El panel no persiste nada en el navegador: sin tokens, sin `localStorage`.

## Local, con datos de ejemplo

```bash
pnpm --filter @astral/admin dev      # http://localhost:5173/
```

`dev` arranca Vite en modo `mock`: un middleware (`mock-plugin.ts`) responde a `/api/*` con los
datos de `src/fixtures.ts`. Solo existe en el servidor de desarrollo; el build de producción no lo
incluye (se comprueba buscando una cadena de las fixtures en `dist/`). También se activa con
`VITE_ADMIN_MOCK=1 pnpm exec vite`.

## Pruebas y build

```bash
pnpm --filter @astral/admin type-check   # vue-tsc
pnpm --filter @astral/admin test         # vitest + jsdom (config propia; el vitest raíz lo excluye)
pnpm --filter @astral/admin build        # dist/, base /
```

`pnpm test` y `pnpm type-check` de la raíz también lo ejecutan.

## Ejecutarlo en local (con datos reales)

El panel **no se aloja en ningún sitio**: lo ejecuta el dueño en su Mac. `server.mjs` (Node, sin
dependencias) sirve `dist/` y hace de proxy de `/api` a los servicios reales, añadiendo los tokens en
el servidor; el navegador nunca ve un token.

```bash
pnpm --filter @astral/admin start            # vite build + node server.mjs
node packages/astral-admin/server.mjs --port 5000   # otro puerto (por defecto 4590), si dist/ ya existe
```

Imprime solo `Admin panel: http://127.0.0.1:4590/?k=<clave>` y, para cada token, `yes` o `no`. Abre
ese enlace: la clave se canjea por una cookie `astral_admin` (`HttpOnly`, `SameSite=Strict`) y el
navegador es redirigido a la misma ruta sin `k`. La clave es aleatoria (32 bytes) y nueva en cada
arranque; todo `/api/*` sin la cookie responde `401 {"error":"unauthorized"}` (el panel muestra
"Open the panel with the link printed in the terminal"), así que otro proceso local no puede usar
el proxy con tus tokens. Los ficheros estáticos se sirven sin cookie (no contienen datos).
`ASTRAL_ADMIN_LAUNCH_KEY` fija la clave y existe **solo para pruebas**; no la uses en un arranque normal.

Solo escucha en `127.0.0.1`. Rechaza (403) cualquier petición cuyo `Host` no sea `127.0.0.1:<puerto>` o
`localhost:<puerto>` (DNS rebinding), y los `POST` exigen `X-Astral-Admin: 1` y un `Origin` igual a
`http://127.0.0.1:<puerto>` o `http://localhost:<puerto>`.

### Tokens

Primero se lee el entorno (`ASTRAL_ADMIN_GATEWAY_TOKEN`, `ASTRAL_ADMIN_STATS_TOKEN`); si falta, en
macOS el llavero. Se leen una vez al arrancar, no se registran y no se envían al navegador. Mínimo 32
caracteres. Guárdalos en el llavero sin poner el valor en la línea de comandos (`-w` al final hace que
`security` lo pida):

```bash
security add-generic-password -s astral-admin -a gateway-admin-token -w
security add-generic-password -s astral-admin -a stats-token -w
```

Un elemento del llavero creado así, sin `-T`, puede leerlo en silencio cualquier proceso del mismo
usuario (igual que una variable de entorno). Alternativa más estricta: añade `-T ""` al crearlo
(`security add-generic-password -s astral-admin -a gateway-admin-token -T "" -w`) y macOS pedirá
confirmación en cada lectura, es decir, en cada arranque del panel. El comando por defecto se queda
como está.

| Token | Valor | Para qué |
|---|---|---|
| `gateway-admin-token` | el `GATEWAY_ADMIN_TOKEN` del gateway | Errors e Installs (y revocar/restaurar) |
| `stats-token` | el `STATS_TOKEN` del Worker de descargas | Downloads y los totales de descargas |

Services (`/api/health`) no necesita token. Sin un token, solo esa sección responde `503
not_configured` y el panel muestra "Not configured: ..." en esa tarjeta o página; el resto sigue
funcionando.

### Variables opcionales

| Variable | Por defecto |
|---|---|
| `ASTRAL_ADMIN_GATEWAY_URL` | `https://astral-gateway.perseusoft.tech` (solo https) |
| `ASTRAL_ADMIN_STATS_URL` | `https://downloads.astrallab.dev/astral-releases/_stats` (solo https) |
| `ASTRAL_ADMIN_SENTINEL_HEALTH_URL` | vacío: se omite la comprobación de Sentinel |

### Rutas

| Ruta | Destino |
|---|---|
| `GET /api/stats?from&to` | `_stats` del Worker, con `Authorization: Bearer` |
| `GET /api/health` | lista fija: gateway `/health`, Sentinel (opcional), landing, `latest.json` de releases (con `Range`, para que el contador no lo cuente) y de `astral-test` |
| `GET /api/gw/admin/...` | gateway `/v1/admin/...` con lista cerrada y parámetros validados |
| `POST /api/gw/install/revoke` y `/restore` | gateway; cuerpo validado (`install_id` UUID) |

Errores del servidor: 502 si el servicio no responde, redirige, devuelve algo que no es JSON o
rechaza el token (el cuerpo remoto nunca se reenvía). Los 4xx JSON legítimos del gateway (por ejemplo
`unknown_install`) sí pasan.

Las pruebas del servidor (`server.spec.mjs`) usan un `fetch` simulado y nunca leen el llavero real.
