# Marcadores locales — guardar, importar y exportar sin cuenta

> Issue #35. Backend en `apps/desktop/src-tauri/src/bookmarks/` (modelo, almacén, importadores) y `src/commands/bookmarks.rs` (IPC). El contrato TypeScript completo —tipos, comandos, evento y códigos de error— está en el doc del módulo `src/bookmarks/mod.rs`; este documento explica las decisiones.

## 1. Alcance

- **Local primero.** Todo vive en el dispositivo: no hay red, ni cuenta, ni dominio. Nada sale de la máquina.
- **Preparado para sync futuro.** IDs estables (UUID v4), `updatedAt` en cada cambio y borrados como *tombstones* (`deletedAt`). Cuando exista cuenta, un sync solo necesita pedir `bookmarks_list({ sinceUpdatedAt })`.
- **Importar** desde Chrome, Edge, Brave, Arc, Opera, Opera GX, Vivaldi, Firefox, Safari y archivos HTML Netscape. **Exportar** a HTML Netscape.
- La UI está descrita en §8. Pendiente: una herramienta de solo lectura para agentes.

## 2. Almacenamiento: SQLite

Archivo `<data dir>/astral/bookmarks.sqlite` (macOS: `~/Library/Application Support/astral/`), junto al resto de datos de la app, vía `sqlx` (ya compilado en el binario para la caché de sentinel).

Por qué SQLite y no un JSON con escritura atómica como `whats-new.json` o `browser-profiles.json`:

- La issue lo pide explícitamente.
- Las consultas que importan son indexadas: `isBookmarked(url)` en cada navegación, "cambios desde T" para el sync, búsqueda. Un JSON obliga a cargar y reescribir todo en cada estrella.
- Una importación de miles de marcadores es **una transacción**: o entra completa o no entra.
- Para leer `places.sqlite` de Firefox hace falta SQLite de todas formas.

Una sola tabla `bookmarks` (carpetas y marcadores, tombstones incluidos) con dos columnas derivadas: `url_key` (URL normalizada) y `search_key` (título y URL en minúsculas y sin acentos). Una conexión, modo WAL. Los tombstones se purgan a los 90 días al abrir.

## 3. Modelo

| Campo | Notas |
|---|---|
| `id` | UUID v4. Las dos raíces tienen IDs fijos: "Bookmarks bar" `00000000-0000-4000-8000-000000000001` y "Other bookmarks" `…0002`. No se pueden editar, mover ni borrar. |
| `parentId` | `null` solo en las raíces. |
| `kind` | `bookmark` o `folder`. |
| `position` | Clave fraccionaria entre hermanos: insertar en un índice toma el punto medio de los vecinos (un solo registro cambia); si el hueco se agota se renumeran los hermanos. |
| `createdAt` / `updatedAt` / `deletedAt` | Epoch ms. Cada escritura usa un reloj estrictamente creciente, así que `sinceUpdatedAt` (exclusivo) nunca pierde un cambio del mismo milisegundo. |
| `source` | `astral` si se creó aquí; si no, el navegador o `html`. |
| `faviconUrl` | Solo `http(s)`; los iconos `data:` de los exports no se guardan. |

**URL normalizada** (para `isBookmarked`, `byUrl` y deduplicar): esquema y host en minúsculas (IDN en punycode), sin puerto por defecto, sin fragmento, sin barras finales, sin `?` vacío. La query se respeta y `http`/`https` son distintos. Solo se aceptan `http`, `https`, `file` y `ftp`: los bookmarklets `javascript:` y las consultas `place:` se descartan.

**Búsqueda**: cada palabra de la consulta debe aparecer en el título o la URL, sin distinguir mayúsculas ni acentos ("cafe manana" encuentra "Café de la Mañana").

## 4. Importación

`bookmarks_import_sources()` detecta navegadores y perfiles y devuelve **etiquetas, nunca rutas**, con un recuento y, si no se puede leer, un motivo. La importación se pide por **id opaco** (`brave:Default`) y Rust vuelve a detectar la fuente, así que el webview no puede apuntar a un archivo arbitrario por esta vía.

| Navegador | Archivo | Cómo se lee |
|---|---|---|
| Chrome, Edge, Brave, Arc, Vivaldi | `<User Data>/<Default \| Profile N>/Bookmarks` (JSON) | Directo. Nombres de perfil desde `Local State`. Arc guarda su barra lateral fuera de este archivo, así que puede traer poco. |
| Opera, Opera GX | `<carpeta de datos>/Bookmarks` (JSON, sin subcarpeta de perfil; id `opera:root`) y, si existen, `Default` / `Profile N` | Igual que Chromium. Opera: macOS `com.operasoftware.Opera`, Windows `%APPDATA%\Opera Software\Opera Stable` (Roaming), Linux `~/.config/opera`. GX: `com.operasoftware.OperaGX` / `Opera GX Stable`, sin Linux. Vivaldi: macOS `Vivaldi`, Windows `%LOCALAPPDATA%\Vivaldi\User Data`, Linux `~/.config/vivaldi`. El Speed Dial de Opera (`custom_root`) **no** se importa: solo las raíces normales (barra, otros, móvil). |
| Firefox | `profiles.ini` → `<perfil>/places.sqlite` | Se copian `places.sqlite` y su `-wal` a un directorio temporal privado y **solo la copia** se abre (solo lectura); se borra al terminar. `moz_bookmarks` ⨝ `moz_places`; se omiten etiquetas y separadores. |
| Safari | `~/Library/Safari/Bookmarks.plist` | Requiere Full Disk Access. |
| HTML Netscape | elegido con el diálogo | Parser tolerante (DL/DT/H3/A sin cerrar, `ADD_DATE`, entidades), máximo 50 MB. |

Rutas por sistema: macOS completo; Windows y Linux en modo "mejor esfuerzo" (tabla en `sources.rs`).

**Nunca se escribe en los archivos de otro navegador.**

**Permisos de macOS.** Safari siempre, y en macOS recientes también las carpetas de datos de otras apps (Chrome, Edge, Brave…), están protegidas por TCC: sin permiso la lectura falla con `EPERM`. La fuente aparece entonces con `available: false, reason: 'needs_full_disk_access'` (y una carpeta que ni siquiera se puede listar aparece como `<navegador>:*`, sin perfil). La UI debe explicar que puede conceder *Acceso total al disco* en Ajustes del Sistema → Privacidad y seguridad, o exportar los marcadores a HTML desde ese navegador e importar el archivo. macOS puede mostrar su propio aviso ("Astral quiere acceder a datos de otras apps") la primera vez.

**Resultado.** Todo entra en una carpeta nueva "Imported from <Navegador> (<perfil>)" dentro de *Other bookmarks*, conservando la estructura. Se omiten las URLs que ya están (vivas, por URL normalizada) y las repetidas dentro del propio import; las carpetas que quedan vacías no se crean y, si no se añade nada, no se crea ni la carpeta (`folderId: null`). Reimportar lo mismo no duplica.

## 5. Exportación

`bookmarks_export_html(path)` escribe HTML Netscape como Chrome: la barra como `<H3 PERSONAL_TOOLBAR_FOLDER="true">` y el contenido de *Other bookmarks* en el nivel superior. Escritura atómica (temporal + rename). El frontend elige la ruta con el diálogo nativo (`dialog:allow-save`).

## 6. Seguridad

- Todos los comandos son solo para la ventana principal (capability `default.json` y comprobación de la etiqueta en cada comando).
- Los dos comandos que reciben rutas (`bookmarks_import { htmlPath }` y `bookmarks_export_html`) solo aceptan rutas absolutas `.html`/`.htm`: lo peor que puede hacer un webview comprometido es leer un HTML o escribir un archivo de marcadores.
- Ninguna respuesta incluye rutas del sistema de archivos.

## 7. Pruebas

`cargo test -p astral-desktop --lib bookmarks`: normalización de URL, parser Chromium (fixture), Firefox (se construye un `places.sqlite` mínimo en el test y se comprueba que el original queda intacto byte a byte), Safari (plist), HTML Netscape (anidado, roto, profundidad, entidades) e ida y vuelta export→import, deduplicación, tombstones y purga, movimientos y orden, detección de perfiles sobre un árbol temporal. Comprobación manual (solo lectura, imprime recuentos) contra los navegadores reales de la máquina: `cargo test -p astral-desktop --lib real_sources -- --ignored --nocapture`.

## 8. UI

Frontend en `apps/desktop/src/`: envoltorios tipados en `lib/commands.ts`, ayudantes puros en `lib/bookmarks.ts`, estado en `store/bookmarks.ts` y componentes en `components/bookmarks/`.

- **Estado.** El árbol se vuelve a leer con cada `bookmarks:changed` (y tras cada escritura propia); las lecturas concurrentes se agrupan. "¿Está guardada esta URL?" se pregunta a Rust (`bookmarks_is_bookmarked`), que es quien sabe normalizar, y se cachea por URL; con cada cambio las respuestas pasan a *viejas* (no desaparecen), así la estrella no parpadea mientras llega la nueva.
- **Estrella ☆/★** en la barra de direcciones de cada panel del navegador, junto a `<>`. ☆ guarda la página en la *Barra de marcadores* y abre un popover para renombrar, cambiar de carpeta o quitar; ★ abre el mismo popover. ⌘D / Ctrl+D hace lo mismo con el panel del navegador de delante. El popover es `position: fixed` + `role="dialog"`, así que `store/native-occlusion.ts` oculta solo los webviews que tapa. Listo, Enter o un clic fuera guardan; Escape cierra sin guardar.
- **Sección MARCADORES** en el Workspace (con Notas/Tareas/Portapapeles): árbol plegable con favicon guardado o un globo (no se pide ningún favicon a la red para dibujar la lista), clic abre en un panel nuevo (`spawnBrowserPanel`), búsqueda con `bookmarks_search`. Como en Astral no hay clic derecho, cada fila tiene un menú "⋯" (`role="menu"`): abrir, renombrar, mover a…, eliminar (una carpeta con contenido pide confirmación). El "⋯" de la cabecera: nueva carpeta e importar/exportar. Sin arrastrar y soltar: "Mover a…" añade al final.
- **Importar / exportar** (diálogo modal, desde el "⋯" de la sección, su estado vacío o Ajustes → General): fuentes detectadas con recuento y botón; las que macOS bloquea explican el acceso total al disco, abren directamente Ajustes del Sistema → Privacidad y seguridad → Acceso total al disco (`x-apple.systempreferences:…Privacy_AllFiles`, el único esquema extra que la capability concede al plugin opener) y ofrecen la vía HTML, con instrucciones de exportación para Safari, Chrome/Edge/Brave y Firefox. Cada importación termina con un resumen (añadidos, duplicados y no compatibles omitidos). Exportar usa el diálogo de guardar.
- **Pruebas.** `lib/bookmarks.test.ts`, `store/bookmarks.test.ts` (suite raíz) y `components/bookmarks/*.client-spec.tsx` (`vitest -c apps/desktop/vitest.solid.config.ts`).

## Historial

Astral guarda un historial local de las páginas que visitas, solo para sugerirlas en la barra de direcciones (junto con tus marcadores, antes que las sugerencias del buscador). Ver #132.

- **Dónde vive**: `<directorio de datos>/astral/history.sqlite`, un archivo SQLite en tu equipo, aparte de los marcadores. No se envía a ningún servidor ni al gateway, y no entra en las sugerencias del buscador. Máximo 10 000 direcciones: al pasarse se descartan las menos recientes.
- **Qué guarda**: por dirección, el título, el dominio, cuántas veces la visitaste, cuántas veces la escribiste a mano y la fecha de la última visita. Las visitas se registran en Rust cuando una pestaña de navegador termina de cargar.
- **Qué no se guarda nunca**: pestañas privadas (perfil efímero), de proyecto, abiertas por el chat, y abiertas o compartidas con un agente (Modo desarrollador o Browse del chat); direcciones que no sean `http`/`https`; direcciones con usuario o contraseña (`user:pass@`) o con tokens en la query (`access_token`, `code` junto con `state`, `password`, `api_key`, `sig`, `session`, etc.), que se descartan enteras; y el fragmento `#...`. Con "Guardar historial" apagado no se registra nada (lo ya guardado se conserva hasta que lo borres). Máximo 30 páginas nuevas por pestaña y minuto. La lista atrás/adelante de las pestañas abiertas no se ve afectada.
- **Quién puede leerlo**: ninguna herramienta de Astral ni comando MCP lo devuelve; solo la ventana principal lo consulta. Es un archivo de tu perfil (permisos 0600 en macOS y Linux) que cualquier programa que se ejecute con tu usuario podría leer.
- **Orden**: "frecencia" (visitas recientes y frecuentes primero; lo que escribiste a mano pesa el doble). Coincide con el dominio (también sin `www.`), la URL o las palabras del título.
- **Cómo borrarlo**: `history_remove` quita una dirección, `history_clear` borra todo de forma segura: borrado seguro de SQLite, compactación y vaciado del registro WAL (en Ajustes → General → Historial: "Borrar historial"). También puedes borrar `history.sqlite` con Astral cerrado.

Sin verificar en Windows ni en Linux. En Windows el título de la página no se lee (se guarda vacío y la interfaz muestra el dominio).

## Navegación privada

"Nueva ventana privada" abre un panel del navegador con el perfil efímero (`TabProfile::Ephemeral`): un almacén de cookies propio y no persistente, que Rust descarta al cerrar el panel. Ver #213.

- **Cómo se abre**: botón con la máscara en la barra superior, ⌘⇧N / Ctrl+Mayús+N (en macOS funciona también con el foco en una página, por el menú Archivo; en Windows y Linux, solo con el foco en la interfaz de Astral, igual que Ctrl+T) o, como antes, el selector de perfil de la barra de direcciones y el menú de desarrollador del panel.
- **Cómo se reconoce**: marco, cabecera y barra de direcciones en violeta (`--private*` en `index.css`, con valores para tema claro y oscuro), el icono `PrivateIcon` (sombrero y gafas, dibujo propio) con la etiqueta "Privado" y el tooltip "Privado: no se guarda nada al cerrarlo". No depende solo del color. Un panel privado nuevo muestra un aviso breve (qué se conserva y qué no) que se cierra una vez para siempre.
- **Qué no deja**: historial (Rust, `history.rs`), sitios visitados del menú Conectores (`store/browser.ts`), sugerencias del buscador, contraseñas (la pestaña no es elegible), restauración de sesión, zoom por sitio y direcciones escritas a mano para el ranking.
- **Qué sí se conserva**: las descargas y los marcadores que guardes tú (la estrella sigue siendo un clic explícito; nada se guarda solo). Tu red, tu empresa o tu centro aún pueden ver tu tráfico.
- **Pestañas emergentes**: comparten el almacén privado de la pestaña que las abrió.

Sin verificar en un webview real ni en Windows ni en Linux (solo macOS tiene el almacén no persistente por pestaña).

## Pestañas en un panel

Un panel del navegador puede tener varias pestañas, como un navegador tradicional. Cada pestaña es su propio webview nativo con su propio id (el que usan el modo desarrollador, DevTools, zoom, buscar, marcadores y ventanas propias). Ver #214.

- **Modelo**: `FloatingPanel.browserTabs` (`{ id, url }` en orden) y `activeTabId`; se leen con `lib/browser-tabs.ts` (`panelTabs`, `activeTabOf`, `findPanelOfTab`). Un panel sin `browserTabs` (todas las sesiones anteriores) es una pestaña cuyo id es el del panel. Las operaciones están en `store/browser-tabs.ts`.
- **Barra de pestañas**: aparece bajo la cabecera con dos pestañas o más (título de la página, si no el dominio, un monograma del sitio y ×). Con una sola pestaña, el "+" está en la barra de direcciones. Clic muestra, clic central o × cierra, arrastrar reordena, arrastrar fuera de la barra (más de 24 px) abre la pestaña en su propio panel donde se suelta. Menú contextual: "Mover a un panel nuevo", "Cerrar las otras pestañas", "Cerrar pestaña". Las pestañas se encogen hasta 72 px y luego la barra se desplaza.
- **Teclado**: ⌘T (Ctrl+T en Windows y Linux) pestaña nueva en el panel del navegador con foco (sin él, un panel nuevo, como antes); ⌘W (Ctrl+W) cierra la pestaña visible (la última cierra el panel); ⌘⇧] / ⌘⇧[ y Ctrl+Tab / Ctrl+Mayús+Tab cambian de pestaña. En macOS solo vale ⌘ (Ctrl+T y Ctrl+W son teclas de edición de texto) y las teclas llegan por el menú nativo Archivo (Nueva pestaña, Cerrar pestaña, Mostrar pestaña siguiente / anterior), así que funcionan también con el foco en una página. En Windows y Linux solo funcionan con el foco en la interfaz de Astral, no en la página. Un panel cuya pestaña visible está en su propia ventana no recibe estas teclas.
- **Agrupar**: soltar un panel del navegador sobre otro mueve sus pestañas al de destino sin recargarlas y cierra el de origen. Se rechaza si los perfiles son distintos (privado y normal, o dos proyectos), con el aviso en la capa de soltar. Soltar un panel con datos sobre otro panel con datos pregunta "¿Combinar estos paneles con IA?" (Combinar / Solo moverla) y solo entonces lanza la fusión con IA; soltar un panel del navegador sobre uno de otro tipo solo lo mueve.
- **Pestañas ocultas**: solo se ve el webview de la pestaña visible; las demás se aparcan fuera de pantalla (`browser_tab_hide`) sin destruirse, así que conservan estado, scroll y sesiones. Al restaurar una sesión se crean todas aparcadas, para que `list_tabs` las liste.
- **Perfil**: es del panel. Una pestaña nueva en un panel privado también es privada (su propio almacén efímero) y mantiene el aspecto violeta.
- **Agentes (MCP)**: `open_tab` de un agente sigue creando su propio panel; `activate_tab` muestra la pestaña dentro de su panel y `close_tab` cierra solo esa pestaña. "Abrir en ventana nueva" o arrastrar el panel fuera de la ventana actúa sobre la pestaña visible: primero pasa a su propio panel.
- **Sesión**: se guardan las pestañas de cada panel en orden, cada una en la URL en la que está, y la visible; `browserUrl` es la de la primera, para que una versión anterior abra el panel en una página que tenía. Los paneles privados no se guardan.
- **Nombre**: la cabecera del panel y la fila de la lista del Espacio de trabajo usan el mismo nombre (`panelDisplayTitle`): el título de la página de la pestaña visible, si no su dominio sin `www.`; el filtro de la lista busca por ese nombre y la fila muestra cuántas pestañas tiene.
- **Favicon y metadatos**: tras cada carga, Rust lee en una sola evaluación (mundo aislado, `commands/page_meta.rs`) el título, los iconos (`icon`, `apple-touch-icon`, `mask-icon`), `description`, `og:*`, `theme-color`, la URL canónica, `lang` y `application-name`, y emite `browser:page-meta`. Todo se trata como texto no confiable: longitudes acotadas, sin caracteres de control, solo URLs `http(s)`. Como la CSP de la ventana principal no se relaja, el icono lo descarga Rust (el más cercano a 32 px, sin cookies, 3 s, 3 redirecciones, 100 KB, `image/*` con firma PNG/ICO/JPEG/GIF/WebP, solo direcciones públicas; una página local solo puede pedir su propio origen) y llega como URL `data:`. El SVG se rechaza (no hay rasterizador y es un documento): esa página muestra el monograma. La caché es en memoria (LRU de 64) y una pestaña privada no la lee ni la escribe. `panelMeta(panel)` / `tabMeta(tabId)` (`store/browser-tabs.ts`) dan esos datos a la barra de pestañas, la cabecera y la lista del Espacio de trabajo; marcadores e historial pueden usarlos más adelante. Windows no lee metadatos (queda el monograma): sin verificar en Windows.

Sin verificar en la app en ejecución (webviews reales, arrastre sobre una página) ni en Windows ni en Linux. En macOS, ⌘W ya no llega a "Close Window": el menú Archivo lo toma como Cerrar pestaña.
