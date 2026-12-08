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

Login de prueba (tarjeta «Session» de la home): usuario `demo`, contraseña `demo`.
Flujos de cuenta completos (páginas propias): `demo@devlab.test` / `Demo1234!`.

Tests del servidor (flujos + fallos), sin dependencias:

```bash
node --test tools/devlab/test/*.test.mjs
```

## Escenarios (botones)

| Botón | Petición | Resultado esperado |
|-------|----------|--------------------|
| Sign in | `POST /api/login` | 200 + cookie HttpOnly `devlab_session`, claves en localStorage/sessionStorage, IndexedDB `devlab-db` |
| Sign out | `POST /api/logout` | borra cookie y claves de sesión |
| Save order | `POST /api/orders` | 201 (~120 ms), envía `Authorization: Bearer fake-token-…` (debe aparecer redactado) |
| Search (slow) | `GET /api/search?q=` | 200 en ~2,5 s |
| Pay | `POST /api/checkout` | 500 JSON y luego `TypeError` no capturado |
| View profile | `GET /api/profile` | 401 sin sesión, 200 con sesión |
| Load report | `GET /api/report` | ~1,5 MB en streaming (chunked, ~1,2 s) |
| Flaky call | `GET /api/flaky` | 200 o 503 (`Retry-After: 2`) al 50 % |
| XHR request | `GET /api/products?source=xhr` | vía `XMLHttpRequest` |
| Load config (cached) | `GET /api/config` | `max-age=3600` + `ETag`, 304 al revalidar |
| Console error | — | `console.error(Error)` + `console.warn` |
| Rejected promise | — | `unhandledrejection` |
| Open modal | — | `<dialog>` modal accesible "Shipping details" |
| Go to order details | `GET /orders/42` | navegación real a otra página |
| Go to settings (SPA) | — | `history.pushState('/settings')` |

La insignia `asset: …` de la cabecera viene de `/assets/version.js` (`max-age=3600`, sin
validadores): una recarga normal mantiene la hora antigua; una recarga forzada la cambia.

## Flujos de autenticación

Páginas reales (navegación completa, no SPA), enlazadas desde la tarjeta «User
accounts» de la home. Todo vive en memoria: reiniciar el servidor o llamar a
`POST /__devlab/reset` lo deja todo como al principio.

| Página | Qué hace |
|--------|----------|
| `/login` | Correo + contraseña + «Remember me». Éxito → `/account` (o `?next=`). Si ya hay sesión, redirige a `/account`. |
| `/register` | Nombre, correo, contraseña y confirmación. Requisitos de la contraseña en vivo. Éxito → sesión iniciada y `/account`. |
| `/forgot-password` | Siempre responde «If that email is registered, we've sent you a link…». Si la cuenta existe, deja un correo en el buzón. |
| `/reset-password?token=…` | Valida el token en el servidor. Válido → formulario de nueva contraseña. Inválido → página «Invalid link». |
| `/account` | Protegida. Sin sesión → `302 /login?next=%2Faccount`. Con sesión → «Hi, <nombre>». |
| `/logout` | `GET` o `POST` → borra la sesión y `303 /login?logged_out=1` («You have signed out.»). |
| `/__devlab/mailbox` | Buzón falso (HTML). Filtro `?to=correo`. Botón «Empty mailbox». |
| `/__devlab/ads/page.html` | Página para el bloqueador de anuncios (#19): carga `/__devlab/ads/ad.js`, que si se ejecuta pone `window.__adRan = true` y añade `<div class="devlab-ad">`. `/__devlab/ads/hits` cuenta cuántas veces el servidor sirvió `ad.js`. |

### Usuarios semilla

| Correo | Contraseña | Nombre |
|--------|-----------|--------|
| `demo@devlab.test` | `Demo1234!` | Demo User |

El login antiguo `demo`/`demo` (`POST /api/login`) sigue funcionando y abre sesión sobre
esa misma cuenta, así que `/account` también muestra «Hi, Demo User».

### Reglas

- **Contraseña**: al menos 8 caracteres, una mayúscula, una minúscula y un número
  (máx. 128). También en `GET /api/auth/password-rules`.
- **Login**: credenciales erróneas → `401 invalid_credentials` «Incorrect email or
  password. N attempts left.». Al 5.º fallo → `423 account_locked` durante
  60 s (`Retry-After: 60`); mientras dura, ni la contraseña correcta entra. Los correos
  inexistentes se comportan igual (no se filtra qué cuentas existen).
- **Sesión**: cookie `devlab_session` `HttpOnly; SameSite=Lax`. Sin «Remember me» es
  de sesión del navegador; con «Remember me» lleva `Max-Age` de 30 días.
- **Registro**: `422 validation_failed` con `error.fields` por campo; correo
  duplicado → `409 email_taken`; éxito → `201` + cookie de sesión.
- **Recuperación**: el token es de un solo uso y caduca a los 15 min. Usado o caducado →
  `410`; desconocido → `404`; ausente → `400` (en la página y en la API). Tras el
  restablecimiento la contraseña antigua falla, la nueva funciona y se cierran todas
  las sesiones de esa cuenta.

### API

| Método y ruta | Respuestas |
|---------------|-----------|
| `POST /api/auth/login` `{email, password, remember?, next?}` | 200 `{user, redirect}` · 400 · 401 · 423 |
| `POST /api/auth/register` `{name, email, password, confirm}` | 201 · 409 · 422 |
| `POST /api/auth/forgot` `{email}` | 200 genérico · 422 si el formato del correo no es válido |
| `GET /api/auth/reset?token=` | 200 `{email (enmascarado), expiresAt}` · 400/404/410 |
| `POST /api/auth/reset` `{token, password, confirm}` | 200 · 400/404/410 · 422 · 500 (fallo) |
| `POST /api/auth/logout` | 200 |
| `GET /api/auth/me` | 200 `{user, session}` · 401 |
| `GET /api/account` | 200 `{name, email, …, preferences}` · 401 |

## Buzón falso

- `GET /__devlab/mailbox` — HTML, el más reciente primero. Cada correo es un
  `listitem` (`data-testid="mail-item"`, `data-to`) con asunto (`mail-subject`),
  destinatario (`mail-to`), cuerpo (`mail-body`) y el enlace **«Reset password»**
  (`mail-reset-link`). Vacío → `mailbox-empty`.
- `GET /__devlab/mailbox.json[?to=correo]` — `{total, messages:[{id, to, subject, text, link, path, token, sentAt, expiresAt}]}`.
- `POST /__devlab/mailbox/clear` — vacía el buzón.

## Fallos inyectables

Sirven para demostrar que una prueba **detecta** un bug. Se activan de dos formas:

- Global: `POST /__devlab/faults` con `{"reset-500": "on", "login-slow": "off"}`
  (también `true`/`false`, y `{"all": "off"}`). `GET /__devlab/faults` lista el estado.
- Por petición: `?fault=nombre` (o `?fault=a,b`, o cabecera `X-DevLab-Fault`). Las
  páginas de cuenta reenvían el `?fault=` de su URL a sus llamadas a la API, así que
  basta con abrir p. ej. `/forgot-password?fault=mail-missing`.

| Fallo | Efecto |
|-------|--------|
| `reset-500` | `POST /api/auth/reset` responde 500 (el token no se consume). |
| `login-slow` | `POST /api/auth/login` tarda 2,5 s más. |
| `mail-missing` | `POST /api/auth/forgot` responde lo mismo pero no llega ningún correo. |
| `reset-ignores-password` | El restablecimiento «funciona» (200) pero la contraseña no cambia. |
| `console-error-on-account` | `/api/account` omite `preferences`; `/account` emite `console.error` con un `TypeError`. |

## Endpoints de administración

- `GET /__devlab/state` — contadores en JSON (incluye `auth` y `authState`: usuarios,
  bloqueos, tamaño del buzón, fallos activos y desfase del reloj).
- `POST /__devlab/reset` — reinicia contadores, sesiones, usuarios (vuelve a sembrar),
  buzón, bloqueos, tokens, fallos y reloj.
- `GET|POST /__devlab/clock` — reloj falso para no esperar: `{"advanceMs": 61000}`
  salta el bloqueo de 60 s; `{"advanceMs": 901000}` caduca los tokens de 15 min;
  `{"offsetMs": 0}` lo devuelve a la hora real.
- `GET|POST /__devlab/faults` y el buzón (ver arriba).

## Localizadores (para scripts vía MCP)

Etiquetas visibles; en las páginas con dos campos de contraseña usa coincidencia exacta
(`Password` también está contenido en «Confirm password»).

- **/login** — encabezado «Sign in»; campos «Email»
  (`login-email`), «Password» (`login-password`), casilla «Remember me»
  (`login-remember`); botón «Sign in» (`login-submit`); alerta `login-error`
  (`role=alert`, `data-code` = código de error); aviso `login-notice` (`role=status`);
  enlaces «Forgot your password?» y «Create an account».
- **/register** — encabezado «Create account»; «Name» (`register-name`), «Email»
  (`register-email`), «Password» (`register-password`), «Confirm password»
  (`register-confirm`); lista «Password requirements»
  (`password-rules`, ítems `rule-length|upper|lower|digit` con `data-met="true|false"`);
  `confirm-status` («Passwords match / Passwords do not match»); errores por campo
  `error-name|email|password|confirm`; alerta resumen `register-error`; botón «Create
  account» (`register-submit`).
- **/forgot-password** — encabezado «Forgot your password?»; «Email»
  (`forgot-email`); botón «Send link» (`forgot-submit`); estado `forgot-status`
  (`role=status`); alerta `forgot-error`.
- **/reset-password** — encabezado «Reset password»; «New password»
  (`reset-password`), «Confirm password» (`reset-confirm`); mismas reglas y
  `confirm-status`; botón «Save password» (`reset-submit`); alerta `reset-error`;
  éxito `reset-success` (`role=status`) + enlace «Go to sign in»
  (`reset-login-link`). Token inválido → encabezado «Invalid link», sección
  `reset-invalid` con `data-reason="missing|unknown|used|expired"`, alerta
  `reset-invalid-message`, enlace «Request a new link».
- **/account** — encabezado «Hi, <nombre>» (`account-greeting`); `account-email`,
  `account-session`, `account-language`, `account-newsletter` (la sección de
  preferencias pasa a `aria-busy="false"` al terminar de cargar); botón «Sign
  out» (`logout-submit`).

## Páginas de layout (#39)

`/layout/broken.html` tiene fallos responsive a propósito (un titular que
desborda, una insignia encima del botón «Pay now», un botón de 16 px y texto de
10 px); `/layout/clean.html` es su gemelo sin fallos en `mobile`, `tablet` y
`desktop`. Las usan el validador de layout de Astral (`layout_check`,
`astral.expect.layout`) y la colección `layout` de
`crates/astral-test/fixtures/devlab-ci`.

## Página de subida de archivos (#151)

`/upload` tiene dos `<input type=file>`: uno visible (`single-input`, solo
imágenes) y otro oculto con `display:none` (`attach-input`, `multiple`) que se
abre con la etiqueta «Attach files» (`attach-button`) o con «Browse…». No envía
nada: lista lo que la página recibió (`received-file`: nombre, tamaño, tipo y
SHA-256 de los bytes) y cuenta los eventos `input` y `change` (`events`). La usa
la herramienta `upload` de Astral en los e2e.

## Consola de API (#173)

`/api-console.html` es un formulario mínimo que llama a la propia API con
`fetch`, como haría una página de Swagger: `POST /api/orders` con un cuerpo JSON
(`order-form`, `order-body`, `order-send`; el token Bearer es opcional,
`order-token`), `GET` del último pedido (`order-get`) y `GET /api/products`
(`products-get`). Muestra el estado y el cuerpo (`api-status`, `api-body`). Sirve
para ver cómo Astral recuerda las llamadas recientes por endpoint
(`request_list({recent:true})`) en `requests_e2e`.

## Documentación de la API (Swagger UI / Scalar) (#175)

| URL | Qué es |
|-----|--------|
| `/openapi.json` | Especificación OpenAPI 3.1 de la API («DevLab Store API»), en `openapi.mjs` |
| `/docs` | Swagger UI (Try it out activado, la autorización persiste, muestra la duración) |
| `/scalar` | Scalar API Reference |

Escenario: un desarrollador de backend prueba su API local desde Swagger o Scalar,
solo o con su agente, dentro de Astral. Astral registra las llamadas: aparecen en
Network, en los recientes de Requests (`request_list({recent:true})`) y se pueden
guardar con «Save as request». El servidor es el mismo origen (`servers: [{url: "/"}]`),
así que Try it out funciona en cualquier puerto. La sesión es la cookie
`devlab_session`: haz primero `POST /api/login` o `POST /api/auth/login` y el navegador
la envía sola.

Las páginas cargan Swagger UI (`swagger-ui-dist@5.36.0`) y Scalar
(`@scalar/api-reference@1.86.2`) desde `cdn.jsdelivr.net`, con versión fija y SRI, así
que **necesitan conexión** (el resto de DevLab funciona sin ella). Sin conexión
muestran un aviso y la especificación sigue en `/openapi.json`. La especificación
no describe `/__devlab/*`, las páginas HTML ni `GET /api/streams/sse` y
`/api/streams/open` (no terminan). `test/openapi.test.mjs` llama a cada operación con
sus ejemplos y comprueba que el estado está declarado.

## Página de conexiones en streaming (#161)

`/streams.html` abre al cargar un WebSocket (`/ws`), un EventSource
(`/api/streams/sse`) y, con el botón «Start the stream», un fetch con el cuerpo en
streaming (`/api/streams/ndjson`: tres líneas NDJSON separadas 300 ms). El servidor
implementa el apretón de manos y las tramas del WebSocket a mano (RFC 6455: texto,
binario, ping, cierre; sin dependencias).

- `/ws` saluda con `{"event":"welcome"}`, devuelve cada mensaje como
  `{"event":"echo","echo":…}` y entiende `{"cmd":"burst","n":3}` (tres mensajes
  seguidos) y `{"cmd":"close"}` (cierra con 4000). Sólo acepta `Origin` local.
- `/api/streams/sse` envía `sse-hello`, un evento con nombre `price` y lo que se empuje.
- `POST /api/streams/push {"text": "…"}` lo envía a todos los WebSocket y clientes SSE
  abiertos (`GET /api/streams/state` cuenta cuántos hay).

La usan las herramientas `streams_list`, `stream_messages`, `stream_wait` y `stream_send`
de Astral en `agent_tools_e2e` y las pruebas `streams-watch` y `streams-send` de
`crates/astral-test/fixtures/devlab-ci` (colección `streams`).

## Escenarios de prueba de ejemplo

Empieza siempre con `POST /__devlab/reset`.

**(a) Login correcto y fallido**

1. Abrir `/account` → la URL termina en `/login?next=%2Faccount`.
2. Rellenar «Email» = `demo@devlab.test`, «Password» = `mala`, pulsar
   «Sign in» → la alerta dice «Incorrect email or password. 4 attempts
   left.» y la red muestra `401`.
3. Rellenar «Password» = `Demo1234!` y enviar → URL `/account`, encabezado «Hi,
   Demo User». La cookie `devlab_session` es `HttpOnly`.
4. Variante: 5 contraseñas erróneas → alerta «Account temporarily locked…» (`423`).
   `POST /__devlab/clock {"advanceMs": 61000}` y vuelve a entrar.
5. Prueba de detección: con `login-slow` activo la petición tarda > 2,5 s.

**(b) Olvidé mi contraseña, de principio a fin, vía buzón**

1. Abrir `/forgot-password`, rellenar «Email» = `demo@devlab.test`, pulsar
   «Send link» → estado «If that email is registered, we've sent you a link…».
2. Abrir `/__devlab/mailbox`, pulsar el primer «Reset password».
3. Rellenar «New password» = `Nueva5678` y «Confirm password» igual (las 4 reglas
   en `data-met="true"`), pulsar «Save password» → «Password updated…».
4. En `/login`: `Demo1234!` falla (401) y `Nueva5678` entra.
5. Volver a abrir el mismo enlace → «Invalid link», `data-reason="used"` (410).
6. Pruebas de detección: `reset-ignores-password` (el paso 4 debe fallar),
   `mail-missing` (el buzón queda vacío), `reset-500` (alerta de error en el paso 3).

**(c) Registro nuevo + logout + login**

1. Abrir `/register`; con «Email» = `demo@devlab.test` → error «An account with
   that email already exists» (409).
2. Rellenar «Name» = `Ana Pruebas`, correo `ana@devlab.test`, contraseña y
   confirmación `Valida123`, pulsar «Create account» → `/account` con «Hi, Ana Pruebas».
3. Pulsar «Sign out» → `/login?logged_out=1` con «You have signed out.»; `/account`
   vuelve a redirigir a `/login`.
4. Iniciar sesión con `ana@devlab.test` / `Valida123` → «Hi, Ana Pruebas».
5. Prueba de detección: `/account?fault=console-error-on-account` deja un
   `console.error` («Could not display the account preferences…»).

## Proyecto Astral de ejemplo

`tools/devlab` es también un proyecto Astral (ver `docs/Astral_Tests.md`): su carpeta
`.astral/` define el entorno `local` (`http://127.0.0.1:4555`), la credencial
`devlab.demo` (usuario `demo@devlab.test`; la contraseña es una referencia al llavero
`devlab.demo.password`, sin secretos en el repo) y la prueba guardada
`.astral/tests/login-demo.astral.js` (login con la credencial, comprobación de
«Hi, Demo User» y cierre de sesión). Para usarla: añade `tools/devlab` en Ajustes →
Desarrollador → Proyectos, guarda la contraseña `Demo1234!` de `devlab.demo` desde la UI
de Astral (nunca en `config.json`), arranca DevLab y pulsa ▶ Play en el panel de Pruebas
(o `test_run` desde un agente). `.astral/.gitignore` excluye `secrets.local.json`.
