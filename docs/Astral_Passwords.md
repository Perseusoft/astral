# Gestor de contraseñas local — guardar y rellenar en las pestañas

> Issue #103. Backend en `apps/desktop/src-tauri/src/passwords/` (almacén, bóveda, captura, relleno) y `src/commands/passwords.rs` (IPC). El contrato TypeScript completo está en el doc del módulo `src/commands/passwords.rs`; este documento explica las decisiones.

## 1. Alcance

- **Local, sin cuenta.** Nada sale del equipo. No hay sincronización todavía; el modelo de datos ya está preparado (§7).
- **macOS primero.** La captura al enviar un formulario y el relleno solo funcionan en macOS. Windows y Linux compilan; allí el almacén y los comandos de gestión (listar, añadir, editar, borrar, lista "nunca guardar") funcionan, y `passwords_tab_state` responde `supported: false` y `passwords_save_from_tab` / `passwords_fill_tab` responden `passwords: not supported on this platform yet`. **Sin verificar en Windows ni en Linux**: se compilan y se prueban unitariamente en CI.
- `passwords_supported` dice si las pestañas pueden capturar y rellenar en esta plataforma: Ajustes → Contraseñas lo usa para no prometer "Astral pregunta si guardar" donde no es verdad. La interfaz (Ajustes → Contraseñas, el icono de llave y la pregunta "¿Guardar contraseña?") la construye el frontend. Ver/copiar una contraseña con autenticación del sistema queda para una segunda fase.

## 2. Qué se guarda y dónde

| Dato | Dónde |
|---|---|
| **La contraseña** | Llavero del sistema (`identity_broker::SecretStore`), ámbito `passwords`, clave = id de la entrada. |
| id (UUID v4), origen, usuario, `createdAt`, `updatedAt`, `lastUsedAt`, `deletedAt` | SQLite `<data dir>/astral/passwords.sqlite` (macOS: `~/Library/Application Support/astral/`), una conexión, modo WAL, `PRAGMA user_version`. |
| Lista "nunca guardar" (origen, fecha) | Misma base, tabla `never_save`. |
| Un login capturado a la espera de respuesta | **Solo en memoria**, por pestaña (§5). |

Reglas:

- **Ningún comando IPC devuelve una contraseña** ni la recibe de vuelta; solo `passwords_add` y `passwords_update` la reciben (escritura). `passwords` **no** está en `ALLOWED_SCOPES` de `commands/secret.rs`: el frontend no puede leerla por ahí.
- Orden de escritura: **primero el llavero, después SQLite**; si algo falla se deshace el llavero (también si `SecretStore::set` falla a medias, tras escribir el secreto y antes de su índice: se restaura el valor anterior o se borra el nuevo). Borrar es **primero el llavero, después el tombstone**: si el llavero falla no cambia nada y se puede reintentar; si falla el tombstone queda la entrada listada sin secreto y reintentar lo termina (borrar un tombstone vuelve a quitar el elemento del llavero, que es idempotente). Dos guardados simultáneos del mismo (origen, usuario): el segundo choca con el índice único y se reintenta como actualización.
- Un *tombstone* conserva solo el id y las fechas: origen y usuario se vacían, de modo que lo borrado no deja rastro de dónde estaba.
- Único por (origen, usuario) entre las entradas vivas; `passwords_add` hace *upsert* sobre ese par y conserva el id.
- El usuario es obligatorio (no vacío) y la contraseña también. Las entradas capturadas sin campo de usuario no se ofrecen.
- Nunca se escribe un usuario ni una contraseña en el log (solo ids y orígenes). Los errores no llevan valores.

## 3. Origen

Origen = esquema + host + puerto, **coincidencia exacta** (`https://example.com` ≠ `https://www.example.com` ≠ `https://example.com:8443`). Se aceptan `https` y `http` solo en `localhost`, `127.0.0.1` y `::1`; todo lo demás se rechaza (`passwords: only https origins (and http on localhost) are supported`). Rust normaliza el origen de lo que le llegue (URL completa u origen).

## 4. Pestañas elegibles

Una pestaña **no** es elegible si es:

- efímera (`TabProfile::Ephemeral`);
- `panel-chat-*` (las abre el chat) o `panel-mcp-*` (las abre un agente MCP);
- un servicio de streaming montado;
- una pestaña a la que un agente puede llegar ahora mismo (`devmcp::tab_reachable_by_agent`): Developer mode activo y la pestaña compartida o dentro del alcance, **o** una pestaña que el modo Browse del chat de Astral tiene en su concesión (`InProcess::holds_tab`; funciona con Developer mode apagado, y por eso no basta con mirar la marca de "compartida").

Esto se vuelve a comprobar en cada operación (estado, guardar, rellenar, captura), porque el modo desarrollador puede activarse después de abrir la pestaña. Una pestaña no elegible devuelve `eligible: false` con la razón, y guardar/rellenar se niegan (`passwords: this tab is not eligible (ephemeral)`). Los agentes y los tests nunca leen ni rellenan contraseñas guardadas.

La captura se instala al abrir cualquier pestaña que pueda llegar a ser elegible (no efímera, no de chat/MCP/streaming); la elegibilidad dinámica se comprueba cuando llega un mensaje.

## 5. Captura (macOS)

- Un `WKUserScript` en un **mundo de contenido aislado propio** (`astral-passwords`) y un `WKScriptMessageHandler` registrado **en ese mismo mundo** (`addScriptMessageHandler:contentWorld:name:`): los scripts de la página no ven `webkit.messageHandlers.astralPasswords` ni pueden escribirle.
- Engancha el evento `submit` de un formulario, **Enter** en un campo de contraseña y el **clic** en un botón de envío de un formulario con contraseña rellena (estos dos últimos solo si `isTrusted`). Campo de usuario = el campo de texto, correo o teléfono visible más cercano antes de la contraseña, en el mismo formulario. Con varias contraseñas rellenas se toma la última (alta y cambio de contraseña).
- En el manejador: solo marco principal, el origen se toma del `securityOrigin` del marco que envía el mensaje y debe ser igual al origen que muestra el webview; se descartan los orígenes de la lista "nunca guardar" y una credencial idéntica a la ya guardada.
- El login pendiente vive en memoria, **por pestaña**, caduca a los **120 s**, una captura nueva lo sobrescribe y se borra al cerrar la pestaña y al resolverse. La contraseña va en `Zeroizing<String>` (se borra al soltarla); las copias que hacen WebKit y el paso de mensajes quedan fuera del alcance de Rust (mejor esfuerzo).
- Después se emite `passwords:offer-save { tabId, origin, username, isUpdate, offerId }` a la ventana principal (`isUpdate`: mismo origen y usuario ya guardados con otra contraseña). `offerId` es un id aleatorio de un solo uso: `passwords_pending_resolve({ tabId, action, offerId })` lo exige y rechaza una respuesta con otro (`passwords: this offer is no longer current`) sin tocar el login pendiente. Así una página que envía otro formulario entre la oferta y el clic no puede cambiar lo que se guarda: la captura nueva sustituye a la anterior, recibe un `offerId` nuevo y un evento nuevo que actualiza el aviso.
- El `submit` también exige `isTrusted`, igual que Enter y el clic.
- El login pendiente se borra además cuando termina de cargar una página de **otro origen** en la pestaña (`PendingStore::clear_unless_origin`), y caduca por un temporizador a los 120 s sin esperar al siguiente acceso. Si guardar falla por el llavero o el almacén, el login se devuelve con su hora original (se puede reintentar hasta los 120 s).
- Tras guardar (aviso o llave) se emite `passwords:changed { tabId }`; el icono de llave se actualiza con él.
- La captura se instala como `WKUserScript` (todo documento posterior) **y** se inyecta, de forma idempotente, en el documento ya cargado, porque el primer documento puede haber empezado a cargarse antes de añadir el script. El e2e lo comprueba con la primera carga de una pestaña nueva.
- Convive con los scripts de Developer mode: este no empieza por `astral_mcp::scripts::SCRIPT_MARKER`, así que `strip_ours` no lo toca (lo cubre `examples/passwords_e2e.rs`).
- `passwords_save_from_tab` (icono de llave) lee ahora lo escrito en la pestaña y lo guarda; el origen sale del motor, no de la página.

`passwords_pending_resolve({ tabId, action })`:

| acción | con login pendiente | sin nada pendiente (caducó o se limpió) |
|---|---|---|
| `save` | guarda (upsert) y devuelve la entrada | error `passwords: nothing to save (the login expired)` |
| `never` | añade el origen a "nunca guardar", devuelve `null` | si se conoce el origen actual de una pestaña elegible, lo añade; devuelve `null` |
| `dismiss` | lo olvida, devuelve `null` | `null` |

## 6. Relleno

- Solo con el comando explícito `passwords_fill_tab` (el clic del usuario). **Nunca automático.** Solo marco principal.
- Justo antes de rellenar, Rust lee el origen de la pestaña **del motor** (`devmcp::engine::page_state`, la URL del webview, nunca la página) y se niega si difiere del de la entrada. El propio script lo vuelve a comprobar desde dentro (`location.origin`).
- Se ejecuta en el **mundo JS propio del gestor** (`World::Passwords`, `astral-passwords`, el mismo de la captura), **no** en el mundo de Developer mode (`World::Isolated`, `astral-devmcp`), donde corre la herramienta MCP `evaluate`: el código que un agente dejara allí (un *setter* de `value`, `Object.getOwnPropertyDescriptor`, `JSON.stringify` sustituidos) podría ver el siguiente relleno. En el mundo propio nada más ejecuta código y además los nativos (*setter* de `value`, `dispatchEvent`, `JSON.stringify`…) se capturan una vez al inicio del documento. El e2e planta esos *hooks* en el mundo de la página y en el de Developer mode y comprueba que no ven nada. En Windows (WebView2) ese mundo aún no existe y el relleno devuelve "no disponible".
- **Qué campo se rellena**: un campo de contraseña con caja no vacía dentro del viewport, `opacity > 0` (él y sus ancestros), sin `visibility:hidden`, no deshabilitado ni de solo lectura. Si hay uno enfocado, ese; si no, el del formulario enfocado; si quedan varios sin foco se rechaza (`passwords: more than one password field; click into the one to fill`). Con uno solo, ese.
- La contraseña es un **argumento de la llamada**, nunca texto interpolado en el JS. Se asigna con el *setter* nativo de `HTMLInputElement.value` y se disparan `input` y `change`.
- Se actualiza `lastUsedAt`.
- `passwords:available { tabId, origin, count }`: al terminar de cargar una pestaña elegible con campo de contraseña y `count > 0` entradas para su origen. No lleva secretos ni usuarios.

## 7. Sincronización futura (no implementada)

El modelo está listo: ids estables, `updatedAt` en cada cambio y *tombstones*. El servicio de sync **solo recibirá blobs cifrados en el dispositivo** (E2E): el cliente cifraría cada entrada (metadatos + contraseña) con una clave que nunca sale del equipo y subiría el texto cifrado con el id y `updatedAt`; el servidor no podría leer nada. Los *tombstones* viajan como id + fecha. No hay código de sync todavía.

## 8. Pruebas

- Unitarias en `passwords/` (CRUD, upsert, tombstones, restauración ante fallo, tabla de orígenes, elegibilidad, caducidad y sobrescritura del login pendiente, decisión de captura): `cargo test -p astral-desktop passwords`.
- `keychain_round_trip` (ignorada, a mano): el llavero real.
- e2e en macOS contra DevLab: `examples/passwords_e2e.rs` (cabecera con el comando; DevLab en un puerto distinto de 4555, `HOME` temporal). Usa un llavero en memoria porque bajo un `HOME` temporal macOS no tiene llavero por defecto.

## 9. Limitaciones conocidas y Developer mode

- **Envío sin gesto del usuario.** `form.requestSubmit()` desde un script de la página dispara un `submit` con `isTrusted` verdadero, así que una página puede provocar una oferta de "¿Guardar contraseña?" sin que el usuario pulse nada. Solo puede ofrecer lo que ella misma ya tiene en sus campos, la oferta es siempre una pregunta y lleva `offerId` de un solo uso.
- **`http` en localhost.** Se acepta porque ahí se desarrolla; pero el origen es esquema + host + puerto, así que otro servicio local que escuche en el mismo puerto (otra app en `localhost:3000`) comparte origen y puede recibir un relleno. No se distingue.
- Lo que el relleno deja en el DOM lo puede leer la página, como con cualquier gestor.
- **La elegibilidad se comprueba al rellenar, no después.** Una pestaña elegible se rellena y, más tarde, el usuario puede compartirla con un agente, vincularla a un chat en modo Browse o activar Developer mode con alcance de navegador. Lo rellenado sigue en el DOM: el usuario siempre, y la contraseña también en un sitio con botón de "mostrar contraseña" (el campo pasa a `type=text`, que la instantánea no trata como sensible, ver abajo). En cuanto el agente puede llegar a la pestaña, puede leerlo. El gestor no lo evita: no vuelve a vaciar los campos ni cierra la pestaña al cambiar su elegibilidad. Para trabajar con un agente en una pestaña ya rellenada, recarga la página antes de compartirla.

### Developer mode y valores de contraseña

Revisado al construir esto (no se corrige aquí):

- La instantánea del DOM (`valueOf` en `crates/astral-mcp/js/agent.js`) omite el valor de los `input[type=password]` y de los campos con `autocomplete` sensible; `html()` los vacía; `verify` se niega a leerlos.
- **Lagunas**: un campo que la página cambia a `type=text` ("mostrar contraseña") y no tiene `autocomplete` sensible sí entra con su valor en la instantánea; el grupo `evaluate` (JS arbitrario, desactivado por defecto) puede leer `.value`; las capturas de pantalla y el vídeo muestran el texto si la página lo está mostrando; la redacción de cuerpos de red depende del nombre de la clave.
- El gestor no amplía esa superficie: no rellena pestañas a las que un agente puede llegar (§4) y su JS no corre en el mundo donde corre `evaluate` (§6).
