# Modo Desarrollador y pruebas con agentes

Punto de entrada para probar páginas con agentes de IA en Astral. Cada sección
resume una pieza y enlaza a su documento o código de referencia.

> **Plataforma**: el modo Desarrollador (servidor MCP, DevTools, test runs,
> pruebas guardadas, colecciones) funciona en **macOS** (WebKit), **Linux**
> (WebKitGTK 2.40 o posterior; verificado en X11, Wayland no verificado) y **Windows** (WebView2; pendiente de
> verificar en una máquina real). `platformSupported` es falso en otros
> sistemas y en Linux con un WebKitGTK anterior a 2.40. La grabación en MP4
> usa AVFoundation y es sólo macOS; en el resto queda el PNG animado. Detalle
> por sistema en [Astral_Tests.md](Astral_Tests.md#plataformas-34).

## 1. Conectar un agente

1. Ajustes → Desarrollador → activar el modo Desarrollador.
2. Copiar el comando de conexión que muestra la tarjeta *Connection*, p. ej.:
   `claude mcp add --scope user astral -- "/Applications/Astral.app/Contents/MacOS/astral-mcp"`.
   Hay configuración en un clic para los clientes MCP más usados.
3. Compartir con la IA las pestañas que el agente puede ver («Share with AI»
   en la cabecera del panel). El alcance (`shared`, `browser`,
   `browser_and_streaming`) se elige en la misma pantalla.

`astral-mcp` es un puente stdio que habla con la app por un socket local. Lo
que hace cada agente aparece en el feed de actividad y en el log de auditoría.
Código: `crates/astral-mcp` (motor) y `apps/desktop/src-tauri/src/devmcp/`
(lado plataforma).

## 2. Grupos de herramientas y permisos

Cada herramienta pertenece a un grupo que se activa en Ajustes → Desarrollador.
Fuente de verdad: `crates/astral-mcp/src/policy.rs`.

| Grupo | Por defecto | Qué permite |
|---|---|---|
| `read` | sí | Snapshots y lectura de la página |
| `navigate` | sí | Abrir pestañas y navegar |
| `interact` | sí | Clicks, escritura, formularios |
| `network` | sí | Peticiones de red, `page_performance` |
| `console` | sí | Mensajes de consola |
| `screenshot` | sí | Capturas |
| `evaluate` | no | Ejecutar JavaScript en la página |
| `passwordFields` | no | Escribir en campos de contraseña |
| `script` | no | `run_script` (modo código, sandbox QuickJS) |
| `tests` | sí | Test runs y pruebas guardadas; **sólo efectivo con `script` activo** |

El Error Inbox (`errors`, `error_detail`) se ve cuando `console` o `network`
están activos. Con *compact tools* el agente ve sólo `run_script` y unas pocas
herramientas esenciales.

## 3. Cajón de DevTools

El botón `</>` del navegador (u Option+Cmd+I) abre un cajón bajo la pestaña con
**Problems**, **Network** (con desglose de tiempos por petición), **Console** y
**Performance**. El historial sobrevive a las recargas. La barra de IA permite
«Ask AI about this tab» y «Copy summary for AI»; los agentes leen la misma
captura por MCP (`network_requests`, `console_messages`, `errors`,
`page_performance`). El Web Inspector de Safari sigue disponible desde el
cajón y se abre en su propia ventana.

Código: `apps/desktop/src/components/dev/DevtoolsDrawer.tsx`.

## 4. Test runs (#31)

Dentro de `run_script`, `astral.test` / `astral.step` / `astral.expect`
convierten un script en una prueba. Cada ejecución deja una carpeta en
`<data_dir>/astral/test-runs/<id>/` con `report.html` (legible),
`report.json`, una captura por paso, errores de red y consola, y una sección
de rendimiento. Con `record: 'video'` se graba además `recording.mp4` (macOS).
El agente las consulta con `test_runs_list` y `test_run_get`. Ajustes →
Desarrollador permite apagar los test runs y fijar cuántos se conservan
(`testRunsKeep`, por defecto 50).

Todo lo que genera una prueba (nombres, pasos, informes) va en inglés.

Para probar sin una app real: DevLab (`node tools/devlab/server.mjs`), con
flujos de login, registro y recuperación de contraseña y fallos activables.
Ver `tools/devlab/README.md`.

## 5. Pruebas guardadas y `.astral/`

Un flujo probado se guarda como prueba reproducible ligada a un ticket
(`test_save`), en `<proyecto>/.astral/tests/` o como temporal. El agente
puede abrirla en el panel de Pruebas (`test_open_in_astral`), pero sólo el
usuario la inicia con **▶ Play** (cámara lenta, pausa, paso a paso, detener).
`.astral/config.json` declara entornos y credenciales **por nombre**; los
secretos viven en el llavero del sistema o en variables de entorno, el agente
nunca los ve y los informes los enmascaran. Una prueba guardada por un agente
no puede marcarse a sí misma como `readOnly` para un entorno protegido: la
cabecera `readOnly` es sólo una declaración, y el usuario aprueba esa versión
exacta de la prueba con **Aprobar como solo lectura** en el panel de Pruebas
(diálogo nativo de Astral). La aprobación se guarda fuera del proyecto y se
pierde si la prueba se edita. Ver «`readOnly`» en [Astral_Tests.md](Astral_Tests.md).

Detalle completo: [Astral_Tests.md](Astral_Tests.md). Proyecto de ejemplo:
`tools/devlab/.astral`.

## 6. Rendimiento (#33)

Tiempos de carga y renderizado por documento (TTFB, FCP, LCP, INP, timeline,
peso por tipo de recurso, historial de las últimas cargas). Lo que WebKit no
expone (CLS, tareas largas, memoria) se marca como «no soportado», nunca como
0. Los agentes lo leen con `page_performance`.

Detalle: [Astral_Tests.md → Rendimiento de las páginas](Astral_Tests.md#rendimiento-de-las-páginas-33).

## 7. Modo Browse del chat (#17, preview)

El chat lateral puede manejar una pestaña sin agente externo: activar
**Browse** en el composer. El bucle de herramientas corre en el dispositivo
con las mismas herramientas del MCP (no necesita el modo Desarrollador
encendido). Antes de dar ciertos pasos, el chat pide confirmación al usuario
y no los da hasta que la da: aparece un aviso en la conversación con el
resumen de la acción, el sitio y los botones **Rechazar** (el enfocado) y
**Permitir**; sin respuesta en 120 s se rechaza. Los pasos que preguntan están
en [Astral_Tests.md](Astral_Tests.md#readonly); la lista (etiquetas normalizadas, elementos de menú y con manejador de clic,
Intro en cualquier área de texto o región editable) no es exhaustiva, así
que esto no garantiza que el chat nunca haga algo sin preguntar. Requiere una clave propia de **OpenRouter** (BYOK). Una pestaña y
un origen por chat, límite de 25 llamadas o 5 minutos por mensaje, pasos en
vivo con Stop, y auditoría como `astral-chat:<id>`. Las pestañas del chat no
se comparten con agentes MCP.

Código: `apps/desktop/src-tauri/src/agent_runtime/browser_agent.rs` y
`crates/astral-mcp/src/inprocess.rs`.

## 8. Plugins (#30, preview)

Apps locales (primero un reproductor de música) que se emparejan con Astral
con un código de un solo uso; el token queda en el llavero. Ajustes → Plugins,
panel propio y píldora en la barra superior.

- Diseño: [Astral_Plugins.md](Astral_Plugins.md)
- Guía para autores, contrato `astral-plugin/1` y suite de conformidad:
  [Astral_Plugins_SDK.md](Astral_Plugins_SDK.md)
