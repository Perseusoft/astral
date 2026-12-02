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
| Ajustes del gestor (de momento, si se sugieren accesos al enfocar un campo) | Misma base, tabla `settings` (esquema v2). |
| Un login capturado a la espera de respuesta | **Solo en memoria**, por pestaña (§5). |

Reglas:

- **Ningún comando IPC devuelve una contraseña** ni la recibe de vuelta; solo `passwords_add` y `passwords_update` la reciben (escritura). `passwords` **no** está en `ALLOWED_SCOPES` de `commands/secret.rs`: el frontend no puede leerla por ahí.
- Orden de escritura: **primero el llavero, después SQLite**; si algo falla se deshace el llavero (también si `SecretStore::set` falla a medias, tras escribir el secreto y antes de su índice: se restaura el valor anterior o se borra el nuevo). Borrar es **primero el llavero, después el tombstone**: si el llavero falla no cambia nada y se puede reintentar; si falla el tombstone queda la entrada listada sin secreto y reintentar lo termina (borrar un tombstone vuelve a quitar el elemento del llavero, que es idempotente). Dos guardados simultáneos del mismo (origen, usuario): el segundo choca con el índice único y se reintenta como actualización.
- Un *tombstone* conserva solo el id y las fechas: origen y usuario se vacían, de modo que lo borrado no deja rastro de dónde estaba.
- Único por (origen, usuario) entre las entradas vivas; `passwords_add` hace *upsert* sobre ese par y conserva el id.
- El usuario es obligatorio (no vacío) y la contraseña también. Las entradas capturadas sin campo de usuario no se ofrecen.
- Nunca se escribe en el log un usuario, una contraseña ni un origen: solo ids de entrada y de pestaña. «Compartir registros» (`reports::redact`) conserva esquema, host y ruta de una URL, así que un origen en el log acabaría en el zip. Los errores no llevan valores.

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

- Solo con una acción explícita del usuario: `passwords_fill_tab` (la llave) o elegir un acceso en la lista de sugerencias (§6.1, `passwords_suggest_pick`, que usa el mismo camino). **Nunca automático**, ni al cargar la página ni solo por enfocar un campo. Solo marco principal.
- Justo antes de rellenar, Rust lee el origen de la pestaña **del motor** (`devmcp::engine::page_state`, la URL del webview, nunca la página) y se niega si difiere del de la entrada (salvo los dos caminos de §6.3, que lo permiten solo para un acceso elegido por el usuario). El propio script lo vuelve a comprobar desde dentro (`location.origin`).
- Se ejecuta en el **mundo JS propio del gestor** (`World::Passwords`, `astral-passwords`, el mismo de la captura), **no** en el mundo de Developer mode (`World::Isolated`, `astral-devmcp`), donde corre la herramienta MCP `evaluate`: el código que un agente dejara allí (un *setter* de `value`, `Object.getOwnPropertyDescriptor`, `JSON.stringify` sustituidos) podría ver el siguiente relleno. En el mundo propio nada más ejecuta código y además los nativos (*setter* de `value`, `dispatchEvent`, `JSON.stringify`…) se capturan una vez al inicio del documento. El e2e planta esos *hooks* en el mundo de la página y en el de Developer mode y comprueba que no ven nada. En Windows (WebView2) ese mundo aún no existe y el relleno devuelve "no disponible".
- **Qué campo se rellena**: un campo de contraseña con caja no vacía dentro del viewport, `opacity > 0` (él y sus ancestros), sin `visibility:hidden`, no deshabilitado ni de solo lectura. Si hay uno enfocado, ese; si no, el del formulario enfocado; si quedan varios sin foco se rechaza (`passwords: more than one password field; click into the one to fill`). Con uno solo, ese.
- La contraseña es un **argumento de la llamada**, nunca texto interpolado en el JS. Se asigna con el *setter* nativo de `HTMLInputElement.value` y se disparan `input` y `change`.
- Se actualiza `lastUsedAt`.
- `passwords:available { tabId, origin, count }`: al terminar de cargar una pestaña elegible con campo de contraseña y `count > 0` entradas para su origen. No lleva secretos ni usuarios.

### 6.1 Sugerencias al enfocar un campo de acceso (#116)

Al poner el cursor en el campo de usuario o de contraseña de un formulario de acceso, en una pestaña cuyo origen exacto tiene accesos guardados, Astral muestra la lista de esos accesos. **No se rellena nada hasta que el usuario elige uno.** Solo macOS; sin verificar en Windows ni en Linux (allí no hay captura ni relleno todavía).

**Qué hace la página y qué decide Rust.**

- `js/focus.js` va en el mismo *user script* que la captura (mundo `astral-passwords`, solo marco principal, idempotente) y envía **una palabra** a un segundo manejador registrado solo en ese mundo (`astralPasswordsFocus`): `focus`, `blur`, `dismiss` o `down`. No recibe respuesta. Los scripts de la página no pueden escribir a ese manejador.
- `focus` solo sale de un **gesto real**, y cada gesto sirve una vez:
  - un `pointerdown` de confianza (`isTrusted`) sobre el campo, o sobre un `<label>` del campo que el usuario puede ver y pulsar (la misma prueba de visibilidad y de impacto que el campo), en el segundo anterior al `focusin`;
  - un Tab (o Mayús+Tab) de confianza, si el campo que recibe el foco es **el siguiente (o el anterior) en el orden de tabulación nativo** desde el elemento donde se pulsó. Las páginas con algún `tabindex` positivo no se modelan: ahí Tab no abre la lista;
  - una pulsación sobre el campo que ya tiene el foco (reabre la lista).

  Un `focus()` lanzado por un script no abre la lista, tampoco justo después de un Tab si el campo no es el siguiente en el orden nativo. Lo que sí puede hacer una página es enfocar ella misma el campo que de todos modos iba a recibir el foco con ese Tab: el resultado es el mismo que el del Tab.
- Al perder el foco el campo (o la ventana) se olvida la pulsación pendiente, para que el foco que vuelve tras elegir o tras Escape no reabra la lista.
- **Campo válido** (`AP.usableLoginField`): de acceso (contraseña, o el campo de usuario de una contraseña visible del mismo formulario), habilitado y editable, y que el usuario puede ver y pulsar (`AP.seenAndHit`): caja de al menos 8×8 dentro del viewport, opacidad acumulada (la suya por la de todos sus ancestros) de al menos 0,5, y `document.elementFromPoint` en su centro devuelve el propio campo o un descendiente (nativo capturado en `common.js`). Así no cuentan un campo casi transparente puesto sobre toda la página ni un campo tapado por otro elemento.
- `blur` al perder el foco; `dismiss` con Escape en el campo o al teclear el primer carácter; `down` con Flecha abajo.
- El manejador comprueba, como en la captura, que el mensaje viene del marco principal y del origen que muestra el webview (`capture::accept_message`). Un campo dentro de un iframe nunca llega aquí. También anota la señal **en el orden de llegada**, antes de cualquier trabajo asíncrono: `blur` y `dismiss` suben un contador por pestaña (`suggest::Generations`), y una lista que se estaba preparando cuando llegó un Escape o un `blur` se descarta.
- Rust (`passwords/suggest.rs`) limita las señales por pestaña (como mucho 8 `focus` y 40 señales en total cada 10 s, y 250 ms entre dos `focus`), y después decide (`suggest::decide`, función pura con pruebas): el ajuste está activo, la pestaña es elegible (§4, leído de nuevo al final), el motor sigue mostrando el mismo origen que el mensaje, el elemento enfocado **releído desde el mundo propio** (`js/focused.js`) es un campo válido del documento principal, y hay accesos para ese origen exacto. Solo entonces emite `passwords:suggest { kind: "show", tabId, suggestionId, origin, entries }` a la ventana principal. `suggestionId` es de un solo uso y las entradas no llevan contraseña.
- `blur`, `dismiss` y `down` solo se reenvían si la pestaña tiene una lista abierta. Con `down`, Rust da el foco del teclado a la ventana de Astral antes de avisar.

**Dónde se dibuja.** La lista se dibuja **en la fila de la barra de direcciones del panel, junto al campo de dirección**, que sigue visible y se puede pulsar. Nunca se dibuja encima de la página. El patrón de oclusión nativa (`store/native-occlusion.ts`) no sirve aquí: un menú sobre el webview nativo lo oculta (`webview.hide()`), la página lo nota (`visibilitychange`) y sabría que hay accesos guardados, y además el usuario perdería el formulario mientras elige. La fila no cambia la geometría del webview, así que mostrar la lista no cambia nada que la página pueda medir. Con poco ancho, los accesos se desplazan dentro de la lista y el botón de cerrar sigue a la vista. Una ventana emergente nativa junto al campo, como en otros navegadores, queda para más adelante.

**Qué puede deducir la página (limitación aceptada).** Mostrar la lista no se nota en la página, pero **usarla sí**: con Flecha abajo, o al pulsar un acceso o el botón de cerrar, el foco pasa a la ventana de Astral y el campo de la página recibe `blur`. Una página que vigile ese `blur` justo después de una Flecha abajo puede deducir que había una lista, es decir, que el usuario tiene accesos guardados en el sitio. Solo ocurre por una acción del usuario, nunca porque la página lo provoque, y un clic en cualquier otra parte de la ventana de Astral produce el mismo `blur`. Se acepta: llevar el teclado a la lista exige quitárselo a la página. Quien no lo quiera puede usar solo el ratón (aun así, el clic también quita el foco) o apagar las sugerencias.

**Elegir.** Un clic en un acceso (o Intro/Espacio con el foco en él) llama a `passwords_suggest_pick({ tabId, suggestionId, id })`. Rust exige que la lista sea la mostrada ahora, que no haya caducado (5 min) y que `id` estuviera en ella. Después usa **el mismo camino que la llave** (`tabs::fill_tab_suggested`, que además admite el grupo de bucle local de §6.3: elegibilidad, origen del motor justo antes de rellenar, comprobación de `location.origin` desde el mundo propio), con una condición más: solo rellena el acceso del **campo que el usuario enfocó**, tal como `focus.js` lo anotó en el mundo propio (`__astralPwReported`). Ese campo debe seguir en el documento, seguir siendo válido y tener el foco él o su formulario; si no, se rechaza (`passwords: no password field found on this page`). Tras elegir, también si la elección falla, Rust devuelve el teclado a la página. Una segunda elección de la misma lista se rechaza.

Un clic de puntero solo cuenta si el puntero se ha movido dentro de la lista después de aparecer y han pasado 500 ms. Así, una página que mueve el foco justo cuando el usuario va a pulsar no convierte ese clic en un relleno. Intro y Espacio no esperan.

**Cerrar.** La lista se cierra con:

- Escape, en el campo o en la lista (desde la lista devuelve el teclado a la página);
- teclear en el campo o perder el foco hacia la página;
- navegar (`browser:page-loaded`; Rust también olvida la lista al cargar una página);
- un clic en otro sitio de la ventana de Astral o el botón de cerrar;
- minimizar el panel o cerrar la pestaña.

Un `blur` provocado por pulsar dentro de la lista no la cierra. Un `blur` seguido de una lista nueva (Tab al campo siguiente) tampoco cierra la nueva. `passwords_suggest_close({ tabId, suggestionId, refocus })` avisa a Rust para que una elección tardía de esa lista se rechace.

**Ajuste.** Ajustes → Contraseñas → «Sugerir accesos guardados al hacer clic en un campo de inicio de sesión», activo por defecto (`passwords_suggest_get` / `passwords_suggest_set`, tabla `settings` de `passwords.sqlite`, esquema v2). Apagado, la página sigue enviando las señales, pero Rust no hace nada. La llave funciona igual.

**Registro.** Las sugerencias y el relleno se registran a nivel `debug` y sin el origen (§2): «Compartir registros» (`reports::redact`) solo quita usuario, consulta y fragmento de una URL, y conserva esquema, host y ruta.

### 6.3 Accesos guardados para otro origen (#170)

Quien levanta la misma app en varios contenedores (`localhost:3000`, `localhost:3001`, `127.0.0.1:8013`) tiene el acceso guardado para un origen y ninguno para el siguiente. Hay dos caminos, **los dos con una elección explícita de un acceso concreto**; nada se rellena ni se preselecciona solo. Solo macOS (en Linux no hay relleno hoy); sin verificar en Windows.

1. **Grupo de bucle local, sugerido.** Si el origen de la página es de bucle local (`localhost`, `127.0.0.1` o `[::1]`, con `http` o `https` y cualquier puerto; los tres son un solo grupo), la lista de §6.1 incluye también los accesos guardados para cualquier otro origen de bucle local, **después** de los del origen exacto y con su origen visible («ana · de localhost:3000»). `suggest::decide` filtra con `cross::rank`: `Exact`, `Loopback` u `Other`; `Other` no entra nunca en la lista automática. Una página pública no recibe ningún acceso de otro origen, y tampoco una página de bucle local recibe los de un sitio público.
2. **Selector «Usar un acceso de otro sitio…», bajo demanda.** En el menú de la llave (y con el chip «Otro sitio…» al final de la lista de sugerencias, que abre ese menú) hay un buscador (por sitio y usuario) sobre todos los accesos guardados, sin los del propio origen, que ya están arriba. El encabezado dice «Rellenar en <sitio>» y cada fila «<usuario> · guardado para <sitio>». Un clic de puntero en una fila cuenta solo tras mover el puntero dentro del menú y pasados 500 ms (`PICK_GUARD_MS`, como en la lista); Intro y Espacio no esperan. Elegir uno llama a `passwords_fill_other_tab({ tabId, id, pageOrigin })` (`tabs::fill_tab_other`), donde `pageOrigin` es el origen que mostró el selector: **Rust se niega si el motor informa de otro ahora**. La lista sale de `passwords_list`: origen y usuario, nunca un secreto.

   **Confirmación nativa.** Si el acceso es de otro sitio que **no** pertenece al grupo de bucle local (`cross::Relation::Other`, p. ej. `paypal.com` hacia `paypa1.com`), Rust muestra él mismo un diálogo nativo (`commands::secret::confirm_with`, plugin de diálogo) con los dos hosts y el usuario: «Fill the login for paypal.com (ana) into paypa1.com?», con «Fill» y «Cancel». No hay ficha desde TypeScript que lo sustituya: la webview no puede pulsar ni responder ese diálogo. Cancelar, Escape, cerrarlo o que falle son un rechazo. El plugin no permite marcar «Cancel» como botón por defecto; se compensa porque todo lo que no sea pulsar «Fill» rechaza. Tras la respuesta, Rust vuelve a leer el origen del motor y se niega si la página cambió mientras tanto. Los rellenos dentro del grupo de bucle local no preguntan. En compilaciones de depuración los ejemplos pueden fijar la respuesta (`tabs::CONFIRM_ANSWER_FOR_EXAMPLES`); no existe en release.

**Emparejado.** Siempre por el **origen parseado** (`url::Url`), nunca por prefijo ni subcadena: `localhost.evil.com`, `127.0.0.1.nip.io`, `foo.localhost` o `localhost@evil.com` no son bucle local, ni como página ni como origen guardado (pruebas en `cross::tests` y `suggest::tests`).

**Relleno.** Mismo camino que la llave (§6.2): elegibilidad, origen leído del motor justo antes, reglas de seguridad del formulario. Cambia una sola comprobación: en lugar de exigir que el origen del acceso sea el de la pestaña, `tabs::Reach` decide qué relación se admite: la llave y las sugerencias de origen exacto solo `Exact`; elegir de la lista de sugerencias, también `Loopback`; el selector, cualquiera (con la confirmación nativa de arriba si es de otro sitio fuera del grupo de bucle local). Al script de relleno se le pasa el origen **de la página** (que él comprueba contra `location.origin`), y la contraseña sigue sin salir de Rust ni llegar a TypeScript ni a ningún agente MCP. Se mantiene la regla de §6.2 de no rellenar nunca en `http` plano (salvo bucle local).

**Guardar para este origen (solo entre orígenes de bucle local).** Tras rellenar con un acceso de otro puerto local, Rust emite `passwords:offer-copy { tabId, offerId, origin, fromOrigin, username }` y la interfaz (`PasswordCopyBanner`, sobre la página como el aviso de guardar) pregunta «¿Guardar también el acceso de ana, de localhost:3000, para localhost:3001?», nombrando los dos hosts y sin resaltar «Guardar». **No se ofrece nunca** si el acceso o la página no son de bucle local (`cross::copy_allowed`): copiar para un sitio público convertiría una elección puntual en un acceso permanente allí. `passwords_copy_resolve({ tabId, action: "save" | "dismiss", offerId })` lo resuelve: `offerId` es de un solo uso y caduca a los 2 min; Rust exige pestaña elegible, que la pestaña siga en el origen de la oferta, que el origen no esté en la lista «nunca guardar» (se vuelve a comprobar al responder) y que ambos sean de bucle local, y copia el secreto **de llavero a llavero** (`Vault::copy_to_origin`) como entrada nueva. La copia es **solo de inserción**: un id nuevo y el índice único deciden; si ya existe un acceso de ese usuario para ese origen, falla con conflicto en vez de reemplazar su contraseña, y un fallo retira el elemento nuevo del llavero.

**Qué es bucle local.** Una sola función de host (`is_loopback_host`) sirve a `normalize_origin`, `is_secure_origin` y `cross::is_loopback`. Como el analizador de URL normaliza el host, `HTTP://LOCALHOST`, `http://2130706433` y `http://0x7f.1` **sí** son `127.0.0.1` (y se guardan como tal); `localhost.`, `127.0.0.2`, `0.0.0.0`, `127.1.0.1` y `[::ffff:127.0.0.1]` **no** lo son (pruebas en `cross::tests`).

**Compromiso de seguridad aceptado.** Dentro del grupo de bucle local, una página de otro puerto recibe un acceso guardado para el primero cuando el usuario lo elige. Es el mismo riesgo que ya describe §9 («`http` en localhost»: el origen incluye el puerto y otra app local puede compartirlo), ampliado a «cualquier puerto local»; por eso la lista siempre rotula el origen de procedencia y el aviso de copiar nombra ambos. En una página pública el acceso de otro sitio solo se ve al abrir el selector, por una acción del usuario, que además ve de qué sitio viene cada uno; además, Rust pide una confirmación nativa que nombra los dos sitios antes de rellenar. El riesgo que queda es que el usuario la acepte sin leerla (suplantación).

### 6.2 Reglas de seguridad del relleno (#117)

Valen para la llave, para elegir una sugerencia y para el selector de otro sitio (mismo camino, `tabs::fill_with`). Solo macOS; sin verificar en Windows ni en Linux.

| Regla | Dónde se aplica | Resultado |
|---|---|---|
| Solo el marco principal: nunca se rellena un marco, ni de otro origen ni del mismo (los scripts solo corren en el principal y `window !== window.top` los corta) | `fill.js`, `focused.js`, `focus.js` | sin campo / `frame` |
| Origen exacto: el de la entrada, el del motor y `location.origin` coinciden | `tabs::fill_tab_bound`, `fill.js`, `suggest::decide` | `the tab is on a different site…` |
| Origen del `action` del formulario: si el formulario tiene `action` (leído del atributo, resuelto contra la base del documento, incluida una `<base>` inyectada; solo se quitan los espacios ASCII antes de decidir que está vacío, de modo que un espacio de no separación es una ruta; vacío = la propia página), su origen debe ser el de la página. Lo mismo para el `formaction` de cada botón que pueda enviar el formulario (`<button>` de tipo submit, `input type=submit|image`, también los de fuera del formulario con `form="id"`). Un formulario con `method="get"` explícito, o un botón con `formmethod="get"`, también se rechaza (`not filled: the form would send the login in the address (GET)`); un formulario sin `method` (típico de un acceso por script) no se toca `javascript:`, `data:` o un `action` que no se pueda leer cuentan como otro origen | `AP.actionOrigin` y `AP.passwordVeto` (`common.js`) | `not filled: the form sends the login to another site`; sin lista de sugerencias |
| Nada en `http` plano. **Decisión: se admite solo el bucle local** (`localhost`, `127.0.0.1`, `::1`), para servidores de desarrollo como DevLab; cualquier otro `http` se rechaza. Ya no se guarda nada en esos orígenes (§3); la comprobación se repite al rellenar y al sugerir | `is_secure_origin` (`mod.rs`), `tabs::fill_tab_bound`, `suggest::decide` | `BadOrigin` / sin lista |
| `maxlength`: un acceso más largo que el `maxlength` del campo (contraseña o usuario) no se rellena, no se recorta | `fill.js` | `not filled: the login is longer than the field allows` |
| `autocomplete="new-password"` en el campo de contraseña: es de alta o de cambio de clave | `AP.newPassword` | `not filled: the field expects a new password`; sin lista |
| El campo ya no es de contraseña (`type` cambiado tras el foco) | `focus.js` anota `reported.pw`; `fill.js` | rechazado |
| Nunca sobrescribir una contraseña ya presente en el campo | `AP.passwordVeto` | `not filled: the field already holds a password`; sin lista |
| Nunca sobrescribir un usuario ya escrito (por el usuario o por el sitio) si es distinto del acceso; se compara con el campo de usuario aunque sea de solo lectura, esté deshabilitado o fuera de la vista; si es el mismo, el usuario se vuelve a escribir con el mismo valor (si se puede escribir) y se pone la contraseña | `fill.js` | `not filled: another username is already typed` |
| Varios accesos para el sitio: **nunca se elige uno solo**. Astral no rellena nunca por sí mismo (ni al cargar ni al enfocar); con varios accesos solo se ofrece la lista y el usuario elige. La llave rellena el acceso que la interfaz le indica | `suggest::decide` (devuelve todos), `suggest::pick` (único camino al relleno desde sugerencias) | lista con todos |

Límites de estas reglas, a propósito:

- Las comprobaciones son **en el momento de rellenar** (y de mostrar la lista). Después la página puede cambiar `action`, `formaction`, `method` o la `<base>` antes de enviar.
- No se puede impedir que un script de la propia página lea el campo y lo envíe con `fetch` o XHR a su mismo origen o a otro, ni que un script del mismo origen lea el valor. La regla del `action` apunta a **HTML inyectado** (un formulario o un botón colado en una página legítima), no a una página hostil.
- Los campos dentro de un *shadow DOM* no se soportan: no se ofrece lista y no se rellenan.
- Los accesos a `form.elements`, `document.querySelectorAll`, `activeElement` y `baseURI` usan los nativos capturados al inicio, así que un elemento con ese `name` no los sustituye.

Las reglas de campo (`action`, `new-password`, valor presente) se leen desde el mundo propio también para decidir si se muestra la lista (`js/focused.js`), así que un campo vetado no la abre. `maxlength` y el usuario ya escrito dependen del acceso concreto: se comprueban al elegir.

## 7. Sincronización futura (no implementada)

El modelo está listo: ids estables, `updatedAt` en cada cambio y *tombstones*. El servicio de sync **solo recibirá blobs cifrados en el dispositivo** (E2E): el cliente cifraría cada entrada (metadatos + contraseña) con una clave que nunca sale del equipo y subiría el texto cifrado con el id y `updatedAt`; el servidor no podría leer nada. Los *tombstones* viajan como id + fecha. No hay código de sync todavía.

## 8. Pruebas

- Unitarias en `passwords/` (CRUD, upsert, tombstones, restauración ante fallo, tabla de orígenes, elegibilidad, caducidad y sobrescritura del login pendiente, decisión de captura): `cargo test -p astral-desktop passwords`.
- `keychain_round_trip` (ignorada, a mano): el llavero real.
- Sugerencias (#116): `suggest::tests` (decisión, origen exacto, pestañas excluidas, campo oculto o en iframe, límite de señales, elección de la lista vigente), `PasswordSuggest.client-spec.tsx` (la lista, elegir, Escape, `blur`, clic fuera) y la parte 9 del e2e. Lo que comprueba:

  - clic nativo en el campo de DevLab → `show` → elegir → relleno;
  - nada con: `focus()` de un script, un campo invisible, un campo con opacidad 0,01 sobre todo el viewport, un campo tapado por otro elemento, un iframe, `focus()` de la página justo tras un Tab fuera del orden nativo, y el ajuste apagado;
  - una elección después de que la página sustituya el campo enfocado se rechaza;
  - Tab → `blur` y `show`.
- Reglas de relleno (#117): `passwords::tests` (`is_secure_origin`), `suggest::tests` (http plano y bucle local, campo vetado, varios accesos), `page::tests` (respuestas del script y reglas presentes) y la parte 10 del e2e: `action` a otro origen y `javascript:`, `new-password`, `maxlength` de contraseña y de usuario, contraseña ya escrita, usuario distinto ya escrito (y el mismo, que sí rellena), tipo cambiado tras el foco, campo solo dentro de un iframe, y dos accesos (lista con ambos, nada rellenado). Los casos se montan cambiando el DOM vivo de la página de acceso de DevLab.
- Otros orígenes (#170): `cross::tests` (grupo de bucle local, hosts parecidos, copia de un solo uso), `suggest::tests` (orden exacto primero, página pública sin otros orígenes), `tabs::tests` (qué alcanza cada camino), `vault::tests` (`copy_to_origin` copia sin sobrescribir), `PasswordSuggest`, `PasswordsKey` y `PasswordCopyBanner` (`*.client-spec.tsx`) y, en el e2e, la parte 7b con un segundo DevLab (`PASSWORDS_E2E_URL2`).
- e2e en macOS contra DevLab: `examples/passwords_e2e.rs` (cabecera con el comando; DevLab en un puerto distinto de 4555, `HOME` temporal). Usa un llavero en memoria porque bajo un `HOME` temporal macOS no tiene llavero por defecto.

## 9. Limitaciones conocidas y Developer mode

- **Envío sin gesto del usuario.** `form.requestSubmit()` desde un script de la página dispara un `submit` con `isTrusted` verdadero, así que una página puede provocar una oferta de "¿Guardar contraseña?" sin que el usuario pulse nada. Solo puede ofrecer lo que ella misma ya tiene en sus campos, la oferta es siempre una pregunta y lleva `offerId` de un solo uso.
- **`http` en localhost.** Se acepta porque ahí se desarrolla; pero el origen es esquema + host + puerto, así que otro servicio local que escuche en el mismo puerto (otra app en `localhost:3000`) comparte origen y puede recibir un relleno. No se distingue. Con §6.3, además, una página de otro puerto local se ofrece los accesos de los demás puertos (por elección del usuario).
- Lo que el relleno deja en el DOM lo puede leer la página, como con cualquier gestor.
- **La elegibilidad se comprueba al rellenar, no después.** Una pestaña elegible se rellena y, más tarde, el usuario puede compartirla con un agente, vincularla a un chat en modo Browse o activar Developer mode con alcance de navegador. Lo rellenado sigue en el DOM: el usuario siempre, y la contraseña también en un sitio con botón de "mostrar contraseña" (el campo pasa a `type=text`, que la instantánea no trata como sensible, ver abajo). En cuanto el agente puede llegar a la pestaña, puede leerlo. El gestor no lo evita: no vuelve a vaciar los campos ni cierra la pestaña al cambiar su elegibilidad. Para trabajar con un agente en una pestaña ya rellenada, recarga la página antes de compartirla.

- **Servicios locales (#172).** «Abrir» en el panel de Servicios locales abre una pestaña `browser` del usuario. Una pestaña con alcance `browser` (a la que un agente puede llegar) no es elegible para rellenar (§4), así que en ella no hay relleno aunque haya un acceso guardado para ese puerto; el panel lo indica en la ayuda del distintivo.

### Developer mode y valores de contraseña

Revisado al construir esto (no se corrige aquí):

- La instantánea del DOM (`valueOf` en `crates/astral-mcp/js/agent.js`) omite el valor de los `input[type=password]` y de los campos con `autocomplete` sensible; `html()` los vacía; `verify` se niega a leerlos.
- **Lagunas**: un campo que la página cambia a `type=text` ("mostrar contraseña") y no tiene `autocomplete` sensible sí entra con su valor en la instantánea; el grupo `evaluate` (JS arbitrario, desactivado por defecto) puede leer `.value`; las capturas de pantalla y el vídeo muestran el texto si la página lo está mostrando; la redacción de cuerpos de red depende del nombre de la clave.
- El gestor no amplía esa superficie: no rellena pestañas a las que un agente puede llegar (§4) y su JS no corre en el mundo donde corre `evaluate` (§6).
