# Astral como navegador predeterminado

Astral puede ser el navegador predeterminado del sistema en macOS, Windows y Linux (issue #83). Los enlaces `http`/`https` que abre el sistema aterrizan en una pestaña nueva de la instancia de Astral que ya está en marcha. Esas pestañas son pestañas normales (perfil por defecto): un agente MCP puede alcanzarlas bajo el scope `browser`/`browser_and_streaming` igual que una URL escrita a mano.

Astral **no** se registra para archivos `.html`/`.htm`: rechaza los archivos locales (ver abajo) y no debe reclamar lo que no abre.

## Registro por sistema operativo

| SO | Mecanismo | Archivo |
|---|---|---|
| macOS | `CFBundleURLTypes` (`http`, `https`), y `CFBundleDocumentTypes` con `public.html` solo como `LSHandlerRank` `Alternate`, que Tauri fusiona en el `Info.plist` del `.app` | `apps/desktop/src-tauri/Info.plist` |
| Windows | Claves de "aplicación registrada": `Software\Clients\StartMenuInternet\Astral\Capabilities` (URLAssociations `http`/`https` a `AstralURL`), `Software\RegisteredApplications` y el ProgID `AstralURL` con `shell\open\command` = `"<exe>" --astral-url "%1"`. Las escribe el instalador NSIS (hook) y el MSI (fragmento WiX) y se borran al desinstalar | `src-tauri/windows/installer-hooks.nsh`, `src-tauri/windows/default-browser.wxs` |
| Linux | El `.desktop` lleva `MimeType=x-scheme-handler/http;x-scheme-handler/https;` y `Exec=... %u` (deb y AppImage, por `bundle.linux.deb.desktopTemplate`; `scripts/ci/check-linux-bundles.sh` lo comprueba dentro de ambos paquetes) | `src-tauri/linux/astral.desktop` |

## Recibir enlaces

- macOS: Apple Events, `RunEvent::Opened` en `main.rs` (como máximo 16 URL por evento).
- Windows y Linux: el sistema lanza el programa con la URL como argumento. En Windows el comando registrado es `"<exe>" --astral-url "%1"` y solo se lee el argumento que sigue al marcador; en Linux llega por `Exec=... %u`. Un segundo arranque se reenvía a la instancia en marcha con `tauri-plugin-single-instance` (solo en builds de release y no en macOS, donde el sistema ya enruta el enlace a la app abierta; un build de debug es de un desarrollador y varios deben poder convivir). La instancia secundaria sale antes de tocar `astral.log` o el estado de "what's new": ese arranque (`boot` en `main.rs`) es un plugin que va después del de instancia única.
- `src/default_browser.rs` valida cada valor: solo URL absolutas `http`/`https` con host, hasta 8192 bytes, sin caracteres de control ni espacios. Todo lo demás (`javascript:`, `data:`, `file:`, esquemas propios, rutas) se rechaza y se registra solo como recuento, nunca el valor; nunca se ejecuta ni se evalúa. Además hay un límite de 5 enlaces por segundo: el resto se descarta con un aviso que solo lleva el recuento.
- **`file:` se rechaza a propósito.** Un panel del navegador solo carga `http(s)` y no existe una vía segura que abra un archivo local en un panel; añadirla ampliaría lo que un panel puede leer del disco y es una decisión aparte. Por eso Astral no se registra para `.html`.
- Los enlaces que llegan antes de que el frontend se suscriba se encolan (máximo 64) en `LinkQueue`. La ventana principal llama a `default_browser_subscribe` pasando un `Channel`: recibe lo encolado y, a partir de ahí, cada enlace llega por ese canal (un solo paso bajo un mismo cerrojo: un enlace o está en la lista o llega por el canal, nunca se pierde ni se duplica). No se usa un evento global porque la ventana PiP puede emitir eventos (`core:default`) y podría falsificarlo; solo la ventana principal puede obtener el canal. Cada enlace abre un panel de navegador con `dataStore.spawnBrowserPanel` y la ventana principal se enfoca.

## Comandos (solo ventana principal)

| Comando | Devuelve |
|---|---|
| `default_browser_status` | `{ isDefault: bool \| null, canSetDirectly, platform }` |
| `default_browser_set` | `{ requested, openedSettings }` |
| `default_browser_subscribe` | las URL en cola (y guarda el canal para las siguientes) |

- macOS: `NSWorkspace setDefaultApplicationAtURL:toOpenURLsWithScheme:` para `http` y `https` (macOS 12 o posterior; el mínimo de la app es 10.15, así que se comprueba con `respondsToSelector:` y, si falta, el comando devuelve un error claro y la fila de Ajustes pide elegir Astral en Ajustes del Sistema); el sistema muestra su propia confirmación. El estado usa `URLForApplicationToOpenURL:` y compara el bundle id. Solo un `.app` instalado puede ser el predeterminado, no un binario de desarrollo.
- Windows 10/11: el sistema no permite fijarlo desde código. `default_browser_set` abre `ms-settings:defaultapps?registeredAppUser=Astral` (`registeredAppMachine=Astral` si el registro es por máquina: está en HKLM y no en HKCU) y devuelve `openedSettings: true`. El estado lee el ProgId de `HKCU\...\UrlAssociations\{http,https}\UserChoice`.
- Linux: `xdg-settings set|get default-web-browser <archivo.desktop>` sin shell. Sin `xdg-settings`, `isDefault` es `null`. Un AppImage no integrado en el escritorio no tiene `.desktop` instalado y el comando lo dice.

La UI es la fila "Default browser" de Ajustes, General (`DefaultBrowserRow.tsx`). En Windows el botón dice que abre la configuración de Windows; donde el sistema no permite cambiarlo (macOS anterior a 12, Linux sin `xdg-settings`) no hay botón y la fila lo explica.

## Qué está verificado

Verificado en macOS: pruebas unitarias de validación, `argv`, cola, límite de ritmo y comparaciones de estado; `shipped_config`; el `Info.plist` del `.app` construido. El flujo `.github/workflows/windows-bundle-check.yml` construye el MSI y el NSIS en un PR y comprueba la tabla `Registry` del MSI, pero no los instala ni los ejecuta. **Windows: no verificado** (se compila y se prueba en CI, #34; ni el hook NSIS ni el fragmento WiX se han ejecutado). **Linux:** no se ejecutó ningún paquete deb ni AppImage.
