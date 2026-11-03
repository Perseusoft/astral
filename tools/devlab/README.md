# DevLab

App web + API falsas, locales y sin dependencias, para probar a mano (o en e2e) las
herramientas de desarrollo de Astral: captura de red, tiempos y cabeceras, errores de
consola, correlación botón → petición → error, cookies/almacenamiento por perfil,
borrar datos del sitio, recarga forzada y navegación/locators/capturas vía MCP.

## Uso

```bash
node tools/devlab/server.mjs              # http://127.0.0.1:4555/
node tools/devlab/server.mjs --port 4600
```

Requiere Node >= 20. No usa npm ni forma parte del workspace de pnpm. Solo escucha en
`127.0.0.1`. Funciona sin conexión (sin CDNs ni fuentes externas). Cada petición se
registra en stdout: `MÉTODO ruta estado ms`.

Login de prueba: usuario `demo`, contraseña `demo`.

## Escenarios (botones)

| Botón | Petición | Resultado esperado |
|-------|----------|--------------------|
| Iniciar sesión | `POST /api/login` | 200 + cookie HttpOnly `devlab_session`, claves en localStorage/sessionStorage, IndexedDB `devlab-db` |
| Cerrar sesión | `POST /api/logout` | borra cookie y claves de sesión |
| Guardar pedido | `POST /api/orders` | 201 (~120 ms), envía `Authorization: Bearer fake-token-…` (debe aparecer redactado) |
| Buscar (lento) | `GET /api/search?q=` | 200 en ~2,5 s |
| Pagar | `POST /api/checkout` | 500 JSON y luego `TypeError` no capturado |
| Ver perfil | `GET /api/profile` | 401 sin sesión, 200 con sesión |
| Cargar reporte | `GET /api/report` | ~1,5 MB en streaming (chunked, ~1,2 s) |
| Llamada inestable | `GET /api/flaky` | 200 o 503 (`Retry-After: 2`) al 50 % |
| Petición XHR | `GET /api/products?source=xhr` | vía `XMLHttpRequest` |
| Cargar configuración (caché) | `GET /api/config` | `max-age=3600` + `ETag`, 304 al revalidar |
| Error en consola | — | `console.error(Error)` + `console.warn` |
| Promesa rechazada | — | `unhandledrejection` |
| Abrir modal | — | `<dialog>` modal accesible "Datos de envío" |
| Navegar a detalle | `GET /orders/42` | navegación real a otra página |
| Ir a ajustes (SPA) | — | `history.pushState('/settings')` |

La insignia `asset: …` de la cabecera viene de `/assets/version.js` (`max-age=3600`, sin
validadores): una recarga normal mantiene la hora antigua; una recarga forzada la cambia.

## Endpoints de administración

- `GET /__devlab/state` — contadores en JSON.
- `POST /__devlab/reset` — reinicia contadores y sesiones.
