# @astral/admin

Panel de administración interno del equipo de Astral (#176, entrega 3): una SPA
Vue 3 + PrimeVue 4 + Vite. No es parte de la app de escritorio ni se publica.

## Qué muestra

- **Overview**: descargas de 7 y 30 días, comprobaciones de actualización, instalaciones activas,
  grupos de error de los últimos 7 días y servicios arriba o caídos.
- **Downloads**: descargas por plataforma, versión y día (contadores propios del Worker, rango de fechas).
- **Errors**: informes de error agrupados por huella (fingerprint), con detalle del informe de muestra
  y un botón "Create GitHub issue" que abre un issue prellenado (marcador
  `<!-- astral-report-fingerprint: ... -->`, etiqueta `origen: informe`) y otro para buscar issues existentes.
- **Installs**: resumen de instalaciones activas por versión y SO, lista con filtro y paginación,
  y revocar o restaurar una instalación (con diálogo de confirmación).
- **Services**: estado de los servicios (comprobación hecha por el Worker).

## Qué NO guarda ni muestra

Sin IP, sin user agent, sin identidad de persona. De cada instalación solo se ve el identificador
de instalación, las fechas de alta y última actividad, la versión de la app y la familia de SO.
El panel no persiste nada en el navegador: sin tokens, sin `localStorage`.

## Local, con datos de ejemplo

```bash
pnpm --filter @astral/admin dev      # http://localhost:5173/admin/
```

`dev` arranca Vite en modo `mock`: un middleware (`mock-plugin.ts`) responde a `/admin/api/*` con los
datos de `src/fixtures.ts`. Solo existe en el servidor de desarrollo; el build de producción no lo
incluye (se comprueba buscando una cadena de las fixtures en `dist/`). También se activa con
`VITE_ADMIN_MOCK=1 pnpm exec vite`.

## Pruebas y build

```bash
pnpm --filter @astral/admin type-check   # vue-tsc
pnpm --filter @astral/admin test         # vitest + jsdom (config propia; el vitest raíz lo excluye)
pnpm --filter @astral/admin build        # dist/, base /admin/
```

`pnpm test` y `pnpm type-check` de la raíz también lo ejecutan.

## Dónde se despliega

El Worker de `infra/downloads-counter` sirve `dist/` en `https://admin.astrallab.dev/admin/` detrás de
Cloudflare Access (entrega 4). Todas las llamadas son relativas al mismo origen y solo usan cookies:

| Ruta | Origen |
|---|---|
| `GET /admin/api/stats?from&to` | contadores D1 del Worker |
| `GET /admin/api/health` | comprobaciones del Worker |
| `GET /admin/api/gw/admin/...` | proxy al gateway (el Worker añade `GATEWAY_ADMIN_TOKEN`) |
| `POST /admin/api/gw/install/revoke` y `/restore` | proxy; llevan la cabecera `X-Astral-Admin: 1` |

Errores: 401 o 403 significa que caducó la sesión de Access; 404 en `/gw/*` significa que el gateway no
tiene `GATEWAY_ADMIN_TOKEN`.

## Pendiente de la entrega 4

El servicio de estos endpoints en el Worker. El cliente tipado está en `src/api.ts`.
