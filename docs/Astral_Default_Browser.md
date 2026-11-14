# Astral como navegador predeterminado

Astral puede ser el navegador predeterminado del sistema en macOS, Windows y Linux (issue #83). Los enlaces `http`/`https` que abre el sistema aterrizan en una pestaña nueva de la instancia de Astral que ya está en marcha.

## Registro por sistema operativo

| SO | Mecanismo | Archivo |
|---|---|---|
| macOS | `CFBundleURLTypes` (`http`, `https`) y `CFBundleDocumentTypes` (`public.html`), que Tauri fusiona en el `Info.plist` del `.app` | `apps/desktop/src-tauri/Info.plist` |
| Windows | Claves de "aplicación registrada": `Software\Clients\StartMenuInternet\Astral\Capabilities` (URLAssociations `http`/`https` a `AstralURL`, FileAssociations `.htm`/`.html` a `AstralHTML`), `Software\RegisteredApplications` y los ProgID con `shell\open\command` = `"<exe>" "%1"`. Las escribe el instalador NSIS (hook) y el MSI (fragmento WiX) y se borran al desinstalar | `src-tauri/windows/installer-hooks.nsh`, `src-tauri/windows/default-browser.wxs` |
| Linux | El `.desktop` lleva `MimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;...` y `Exec=... %u` (deb y AppImage, por `bundle.linux.deb.desktopTemplate`) | `src-tauri/linux/astral.desktop` |

## Recibir enlaces

- macOS: Apple Events, `RunEvent::Opened` en `main.rs`.
- Windows y Linux: el sistema lanza el programa con la URL como argumento. Un segundo arranque se reenvía a la instancia en marcha con `tauri-plugin-single-instance` (solo en builds de release: un build de debug es de un desarrollador y varios deben poder convivir). El primer arranque lee `argv` en `setup`.
- `src/default_browser.rs` valida cada valor: solo URL absolutas `http`/`https` con host, hasta 8192 bytes, sin caracteres de control ni espacios. Todo lo demás (`javascript:`, `data:`, `file:`, esquemas propios, rutas) se rechaza y se registra; nunca se ejecuta ni se evalúa.
- **`file:` se rechaza a propósito.** Un panel del navegador solo carga `http(s)` y no existe una vía segura que abra un archivo local en un panel; añadirla ampliaría lo que un panel puede leer del disco y es una decisión aparte. Astral se registra para `.html` para que el sistema lo liste como navegador, pero un `.html` local que se le entregue se rechaza por ahora.
- Los enlaces que llegan antes de que el frontend escuche se encolan (máximo 64) en `LinkQueue`. El frontend escucha `default-browser:open-url` y después llama a `default_browser_take_pending`, de modo que un enlace o está en esa lista o llega como evento, nunca se pierde. Cada enlace abre un panel de navegador con `dataStore.spawnBrowserPanel` y la ventana principal se enfoca.

## Comandos (solo ventana principal)

| Comando | Devuelve |
|---|---|
| `default_browser_status` | `{ isDefault: bool \| null, canSetDirectly, platform }` |
| `default_browser_set` | `{ requested, openedSettings }` |
| `default_browser_take_pending` | las URL en cola |

- macOS (12+): `NSWorkspace setDefaultApplicationAtURL:toOpenURLsWithScheme:` para `http` y `https`; el sistema muestra su propia confirmación. El estado usa `URLForApplicationToOpenURL:` y compara el bundle id. Solo un `.app` instalado puede ser el predeterminado, no un binario de desarrollo.
- Windows 10/11: el sistema no permite fijarlo desde código. `default_browser_set` abre `ms-settings:defaultapps?registeredAppUser=Astral` y devuelve `openedSettings: true`. El estado lee el ProgId de `HKCU\...\UrlAssociations\{http,https}\UserChoice`.
- Linux: `xdg-settings set|get default-web-browser <archivo.desktop>` sin shell. Sin `xdg-settings`, `isDefault` es `null`. Un AppImage no integrado en el escritorio no tiene `.desktop` instalado y el comando lo dice.

La UI es la fila "Default browser" de Ajustes, General (`DefaultBrowserRow.tsx`). En Windows el botón dice que abre la configuración de Windows.

## Qué está verificado

Verificado en macOS: pruebas unitarias de validación, `argv`, cola y comparaciones de estado; `shipped_config`; el `Info.plist` del `.app` construido. **Windows: no verificado** (se compila y se prueba en CI, #34; ni el hook NSIS ni el fragmento WiX se han ejecutado). **Linux:** no se ejecutó ningún paquete deb ni AppImage.
