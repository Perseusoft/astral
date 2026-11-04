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

Login de prueba (tarjeta «Sesión» de la home): usuario `demo`, contraseña `demo`.
Flujos de cuenta completos (páginas propias): `demo@devlab.test` / `Demo1234!`.

Tests del servidor (flujos + fallos), sin dependencias:

```bash
node --test tools/devlab/test/*.test.mjs
```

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

## Flujos de autenticación

Páginas reales (navegación completa, no SPA), enlazadas desde la tarjeta «Cuentas de
usuario» de la home. Todo vive en memoria: reiniciar el servidor o llamar a
`POST /__devlab/reset` lo deja todo como al principio.

| Página | Qué hace |
|--------|----------|
| `/login` | Correo + contraseña + «Recordarme». Éxito → `/account` (o `?next=`). Si ya hay sesión, redirige a `/account`. |
| `/register` | Nombre, correo, contraseña y confirmación. Requisitos de la contraseña en vivo. Éxito → sesión iniciada y `/account`. |
| `/forgot-password` | Siempre responde «Si el correo existe, te enviamos un enlace…». Si la cuenta existe, deja un correo en el buzón. |
| `/reset-password?token=…` | Valida el token en el servidor. Válido → formulario de nueva contraseña. Inválido → página «Enlace no válido». |
| `/account` | Protegida. Sin sesión → `302 /login?next=%2Faccount`. Con sesión → «Hola, <nombre>». |
| `/logout` | `GET` o `POST` → borra la sesión y `303 /login?logged_out=1` («Has cerrado sesión.»). |
| `/__devlab/mailbox` | Buzón falso (HTML). Filtro `?to=correo`. Botón «Vaciar buzón». |

### Usuarios semilla

| Correo | Contraseña | Nombre |
|--------|-----------|--------|
| `demo@devlab.test` | `Demo1234!` | Usuaria Demo |

El login antiguo `demo`/`demo` (`POST /api/login`) sigue funcionando y abre sesión sobre
esa misma cuenta, así que `/account` también muestra «Hola, Usuaria Demo».

### Reglas

- **Contraseña**: al menos 8 caracteres, una mayúscula, una minúscula y un número
  (máx. 128). También en `GET /api/auth/password-rules`.
- **Login**: credenciales erróneas → `401 invalid_credentials` «Correo o contraseña
  incorrectos. Te quedan N intentos.». Al 5.º fallo → `423 account_locked` durante
  60 s (`Retry-After: 60`); mientras dura, ni la contraseña correcta entra. Los correos
  inexistentes se comportan igual (no se filtra qué cuentas existen).
- **Sesión**: cookie `devlab_session` `HttpOnly; SameSite=Lax`. Sin «Recordarme» es
  de sesión del navegador; con «Recordarme» lleva `Max-Age` de 30 días.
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
  destinatario (`mail-to`), cuerpo (`mail-body`) y el enlace **«Restablecer contraseña»**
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
(`Contraseña` también está contenido en «Confirmar contraseña»).

- **/login** — encabezado «Iniciar sesión»; campos «Correo electrónico»
  (`login-email`), «Contraseña» (`login-password`), casilla «Recordarme»
  (`login-remember`); botón «Iniciar sesión» (`login-submit`); alerta `login-error`
  (`role=alert`, `data-code` = código de error); aviso `login-notice` (`role=status`);
  enlaces «¿Olvidaste tu contraseña?» y «Crear una cuenta».
- **/register** — encabezado «Crear cuenta»; «Nombre» (`register-name`), «Correo
  electrónico» (`register-email`), «Contraseña» (`register-password`), «Confirmar
  contraseña» (`register-confirm`); lista «Requisitos de la contraseña»
  (`password-rules`, ítems `rule-length|upper|lower|digit` con `data-met="true|false"`);
  `confirm-status` («Las contraseñas coinciden / no coinciden»); errores por campo
  `error-name|email|password|confirm`; alerta resumen `register-error`; botón «Crear
  cuenta» (`register-submit`).
- **/forgot-password** — encabezado «Recuperar contraseña»; «Correo electrónico»
  (`forgot-email`); botón «Enviar enlace» (`forgot-submit`); estado `forgot-status`
  (`role=status`); alerta `forgot-error`.
- **/reset-password** — encabezado «Restablecer contraseña»; «Nueva contraseña»
  (`reset-password`), «Confirmar contraseña» (`reset-confirm`); mismas reglas y
  `confirm-status`; botón «Guardar contraseña» (`reset-submit`); alerta `reset-error`;
  éxito `reset-success` (`role=status`) + enlace «Ir a iniciar sesión»
  (`reset-login-link`). Token inválido → encabezado «Enlace no válido», sección
  `reset-invalid` con `data-reason="missing|unknown|used|expired"`, alerta
  `reset-invalid-message`, enlace «Solicitar un nuevo enlace».
- **/account** — encabezado «Hola, <nombre>» (`account-greeting`); `account-email`,
  `account-session`, `account-language`, `account-newsletter` (la sección de
  preferencias pasa a `aria-busy="false"` al terminar de cargar); botón «Cerrar
  sesión» (`logout-submit`).

## Escenarios de prueba de ejemplo

Empieza siempre con `POST /__devlab/reset`.

**(a) Login correcto y fallido**

1. Abrir `/account` → la URL termina en `/login?next=%2Faccount`.
2. Rellenar «Correo electrónico» = `demo@devlab.test`, «Contraseña» = `mala`, pulsar
   «Iniciar sesión» → la alerta dice «Correo o contraseña incorrectos. Te quedan 4
   intentos.» y la red muestra `401`.
3. Rellenar «Contraseña» = `Demo1234!` y enviar → URL `/account`, encabezado «Hola,
   Usuaria Demo». La cookie `devlab_session` es `HttpOnly`.
4. Variante: 5 contraseñas erróneas → alerta «Cuenta bloqueada temporalmente…» (`423`).
   `POST /__devlab/clock {"advanceMs": 61000}` y vuelve a entrar.
5. Prueba de detección: con `login-slow` activo la petición tarda > 2,5 s.

**(b) Olvidé mi contraseña, de principio a fin, vía buzón**

1. Abrir `/forgot-password`, rellenar «Correo electrónico» = `demo@devlab.test`, pulsar
   «Enviar enlace» → estado «Si el correo existe, te enviamos un enlace…».
2. Abrir `/__devlab/mailbox`, pulsar el primer «Restablecer contraseña».
3. Rellenar «Nueva contraseña» = `Nueva5678` y «Confirmar contraseña» igual (las 4 reglas
   en `data-met="true"`), pulsar «Guardar contraseña» → «Contraseña actualizada…».
4. En `/login`: `Demo1234!` falla (401) y `Nueva5678` entra.
5. Volver a abrir el mismo enlace → «Enlace no válido», `data-reason="used"` (410).
6. Pruebas de detección: `reset-ignores-password` (el paso 4 debe fallar),
   `mail-missing` (el buzón queda vacío), `reset-500` (alerta de error en el paso 3).

**(c) Registro nuevo + logout + login**

1. Abrir `/register`; con «Correo electrónico» = `demo@devlab.test` → error «Ya existe
   una cuenta con ese correo electrónico» (409).
2. Rellenar «Nombre» = `Ana Pruebas`, correo `ana@devlab.test`, contraseña y
   confirmación `Valida123`, pulsar «Crear cuenta» → `/account` con «Hola, Ana Pruebas».
3. Pulsar «Cerrar sesión» → `/login?logged_out=1` con «Has cerrado sesión.»; `/account`
   vuelve a redirigir a `/login`.
4. Iniciar sesión con `ana@devlab.test` / `Valida123` → «Hola, Ana Pruebas».
5. Prueba de detección: `/account?fault=console-error-on-account` deja un
   `console.error` («No se pudieron mostrar las preferencias…»).

## Proyecto Astral de ejemplo

`tools/devlab` es también un proyecto Astral (ver `docs/Astral_Tests.md`): su carpeta
`.astral/` define el entorno `local` (`http://127.0.0.1:4555`), la credencial
`devlab.demo` (usuario `demo@devlab.test`; la contraseña es una referencia al llavero
`devlab.demo.password`, sin secretos en el repo) y la prueba guardada
`.astral/tests/login-demo.astral.js` (login con la credencial, comprobación de
«Hola, Usuaria Demo» y cierre de sesión). Para usarla: añade `tools/devlab` en Ajustes →
Desarrollador → Proyectos, guarda la contraseña `Demo1234!` de `devlab.demo` desde la UI
de Astral (nunca en `config.json`), arranca DevLab y pulsa ▶ Play en el panel de Pruebas
(o `test_run` desde un agente). `.astral/.gitignore` excluye `secrets.local.json`.
