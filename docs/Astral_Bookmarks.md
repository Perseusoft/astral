# Marcadores locales — guardar, importar y exportar sin cuenta

> Issue #35. Backend en `apps/desktop/src-tauri/src/bookmarks/` (modelo, almacén, importadores) y `src/commands/bookmarks.rs` (IPC). El contrato TypeScript completo —tipos, comandos, evento y códigos de error— está en el doc del módulo `src/bookmarks/mod.rs`; este documento explica las decisiones.

## 1. Alcance

- **Local primero.** Todo vive en el dispositivo: no hay red, ni cuenta, ni dominio. Nada sale de la máquina.
- **Preparado para sync futuro.** IDs estables (UUID v4), `updatedAt` en cada cambio y borrados como *tombstones* (`deletedAt`). Cuando exista cuenta, un sync solo necesita pedir `bookmarks_list({ sinceUpdatedAt })`.
- **Importar** desde Chrome, Edge, Brave, Arc, Firefox, Safari y archivos HTML Netscape. **Exportar** a HTML Netscape.
- Pendiente (fuera de este backend): la UI (estrella en la barra de URL, sección en el Workspace, búsqueda, edición) y una herramienta de solo lectura para agentes.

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
| Chrome, Edge, Brave, Arc | `<User Data>/<Default \| Profile N>/Bookmarks` (JSON) | Directo. Nombres de perfil desde `Local State`. Arc guarda su barra lateral fuera de este archivo, así que puede traer poco. |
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
