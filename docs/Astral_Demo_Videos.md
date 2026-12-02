# Astral — Guía de producción de los cuatro vídeos de demostración

Documento de rodaje y de montaje. Está escrito para que puedas sentarte, pulsar
«grabar» y seguirlo sin improvisar, y para que un editor que no ha visto Astral
nunca sepa qué cortar y qué ampliar sin tener que preguntar.

Todo lo que aparece aquí se ha comprobado contra el código de este repositorio y
contra los servicios UADP en producción (`https://uadp.perseusoft.tech`) el
**2 de octubre de 2026**. Donde algo no funciona como el título del vídeo
sugiere, lo dice en vez de inventarlo: §1.4 y §5 son las dos correcciones
importantes.

| # | Vídeo | Duración objetivo | Lo que demuestra de verdad |
|---|-------|------------------|----------------------------|
| 1 | Cómo funciona Astral — ver vídeos y leer noticias | 95–110 s | Astral se explica a sí mismo vía UADP; `stream` con reproducción real de YouTube; `herald` con noticias reales |
| 2 | Comprar algo y mirar redes sociales | 85–100 s | `market` → «Añadir al carrito» → carrito agrupado por tienda; feeds sociales de `nova` y `pulse` |
| 3 | El navegador en dos paneles | 70–85 s | Dos webviews nativos vivos, lado a lado, dentro del lienzo. **No son dos ventanas del sistema** (§5) |
| 4 | Resúmenes y gráficos | 95–115 s | Selección múltiple → «Resumir» y «Gráfico» → panel de síntesis con SVG animado, cambio de tipo y exportación |

---

## 0. Antes de pulsar «grabar»

### 0.1 Los treinta segundos de verificación

Esto es lo que te ahorra una tarde perdida. Hazlo **con la app ya abierta y el
diálogo de bienvenida cerrado**, antes de la primera toma.

1. **¿Responde el host UADP?** En un terminal:

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://uadp.perseusoft.tech/herald/.well-known/uadp.json
   ```

   Tiene que devolver `200`. Si tarda más de 10 segundos, la app considerará el
   servicio inalcanzable (`MANIFEST_PROBE_TIMEOUT = 10 s` en
   `apps/desktop/src-tauri/src/agent_runtime/mind.rs`).

2. **¿Tiene Astral catálogo?** Escribe en la barra inferior:
   `¿Qué es Astral y cómo funciona?`
   - **Bien:** aparecen paneles en el lienzo en 3–8 segundos.
   - **Mal:** aparece exactamente esta frase en el chat:

     > «Ahora mismo no he podido conectar con ninguno de tus servicios de datos,
     > así que todavía no tengo con qué responder: la conexión se agotó, no es
     > que no hubiera resultados. Tu pregunta está bien; vuelve a enviarla y lo
     > intento de nuevo.»

     Esa frase significa que el registro está vacío. **Vuelve a enviar el mismo
     mensaje**: los dos primeros reintentos no tienen espera
     (`DISCOVERY_RETRY_BACKOFF` empieza en cero). Si a la tercera sigue igual, no
     grabes: el host no está.

3. **¿Funciona el modo Web?** Cambia la píldora de modo a **Web** y escribe
   `noticias de hoy sobre inteligencia artificial`.
   - **Bien:** salen tarjetas de resultados con dominio y favicon.
   - **Mal:** sale esta frase, y entonces el modo Web no se puede grabar:

     > «Ahora mismo no he podido conectar con el servicio de búsqueda de Astral,
     > así que no se ha buscado nada: no es que la web no tenga resultados, es
     > que la búsqueda no ha llegado a salir…»

4. **Vuelve a poner el modo en UADP.** El modo se guarda en `sessionStorage`, así
   que cada arranque vuelve a UADP solo; dentro de una misma sesión no.

5. **¿Queda cuota?** Si el chat responde con un aviso de cuota agotada o te
   sugiere añadir una clave, para y resuelve §0.3 antes de seguir.

### 0.2 Qué versión grabar

`apps/desktop/src-tauri/tauri.conf.json` declara **0.1.3**, y la última etiqueta
publicada es `v0.1.3`, que apunta a `993febb`.

Lo que v0.1.3 **sí** incluye (comprobado: son ancestros de la etiqueta):

- `86b20d2` — el reintento de descubrimiento. Sin él, un mal minuto al arrancar
  dejaba el registro vacío y convertía a Astral en un chatbot para el resto de la
  sesión, en silencio.
- `86666af` y `0db6680` — el aviso honesto de «no se pudo conectar», con su
  severidad declarada, en vez de un «Error» genérico o una respuesta de chat.

Lo que v0.1.3 **no** incluye, y estos vídeos necesitan:

- `26c2ab0` — *web mode searches the web*. Antes de este commit el modo Web
  pedía al gateway una herramienta que no existe (`web_search_20250305`,
  la búsqueda de servidor de Anthropic) y el gateway, que sirve OpenRouter,
  contestaba 503 o el modelo respondía de memoria **inventando paneles que no
  existían**. **Con v0.1.3 no se puede grabar nada en modo Web.** Afecta a la
  verificación de §0.1 y al plan B del vídeo 4.

**Graba con una build de `main` a partir de `2283bab`**, no con la 0.1.3
descargable. Si vas a publicar los vídeos junto a una release, etiqueta primero —
y comprueba que el rótulo de versión que pongas en pantalla (§9) se corresponde
con el binario que grabaste.

### 0.3 Ajustes de la aplicación

Todo esto en **Ajustes** (el engranaje del topbar), antes de la primera toma.

| Ajuste | Dónde | Valor para grabar | Por qué |
|--------|-------|-------------------|---------|
| Idioma | Ajustes → General → Idioma | **Español** | El valor por defecto es inglés (`DEFAULT_LANGUAGE = 'en'`). El idioma controla a la vez la interfaz, el idioma de la respuesta del agente y el `Accept-Language` que se envía a los servicios. Si no lo cambias, grabarás una app en inglés. |
| Modo demo | Ajustes → General | **Activado** (hay que activarlo: por defecto está desactivado desde el 27 nov 2026) | Sin él, los servicios ligados a una cuenta (banco, correo, calendario, social) se filtran y Astral te dice que conectes una cuenta que aún no se puede conectar. |
| Clave BYOK de OpenRouter | Ajustes → Claves API | **Ponla** | Es el ajuste más importante de toda la guía. Ver abajo. |
| Reducir movimiento | Ajustes → General | **Desactivado** | Con él activado se suprimen las animaciones de entrada de los paneles y el anillo del tour: justo los fotogramas que el montaje necesita. |
| Tema | Topbar, icono sol/luna | **Oscuro** | Ver §0.4. |

**Sobre la clave BYOK — esto es lo que hace que los prompts enruten.** El
enrutado de cada turno es una llamada a un modelo que debe contestar JSON
estricto (`ask_llm_for_plan` en `mind.rs`). Con una clave de OpenRouter guardada,
esa llamada usa `openai/gpt-4o-mini` y acierta el `service_id` casi siempre. Sin
clave, el turno cae al nivel gratuito del gateway, que hoy sirve
`meta-llama/llama-3.3-70b-instruct`, y ese modelo **tiende a devolver la
*categoría* del servicio («media:video») en vez de su *id* («stream»)**.
`resolve_services()` busca por id exacto; una categoría no resuelve nada, la
lista queda vacía y el turno se contesta como conversación: **texto en el chat y
ningún panel en el lienzo**. Es exactamente la toma que no sirve. Hay un arreglo
en curso, pero no está publicado.

Si grabas sin clave, cuenta con repetir tomas y con que algunas respuestas sean
solo texto.

### 0.4 Ajustes de captura

- **Resolución: 1920 × 1080, y la ventana de Astral maximizada.** No grabes una
  ventana pequeña ni recortes. Razones concretas:
  - Por debajo de **768 px de ancho** el lienzo deja de ser un gestor de
    ventanas: `index.css` fuerza `position: static` en los paneles flotantes y
    todo pasa a ser una lista vertical con scroll. Eso mata el vídeo 3 por
    completo.
  - Por debajo de **~480 px** el topbar se corta. El topbar es un único `flex`
    sin wrap construido con estilos inline (sin clase), así que ninguna
    *media query* lo alcanza: 78 px de hueco para los botones de macOS + 5
    iconos de 36 px + la píldora de URL de 240 px ya pasan de 480 px, y como la
    raíz es `width: 100vw; overflow: hidden`, el exceso se **recorta** en vez de
    generar scroll. Los iconos de la derecha simplemente desaparecen.
  - La ventana nace en 1200 × 800 con `minWidth: 800`. 1200 funciona para los
    vídeos 1, 2 y 4; **para el vídeo 3 necesitas 1920**.
- **Tema oscuro.** Es el valor por defecto (salvo que el sistema pida claro) y es
  donde está medido el contraste de la app (`styles/theme-contrast.test.ts`); el
  tema claro es un bloque de sobrescritura parcial y hay superficies que heredan
  tokens oscuros. Además el naranja de acento (`--accent`) y el cian del modo Web
  tienen muchísima más presencia sobre fondo oscuro, y las animaciones de los
  gráficos SVG llevan sombras de color que sobre blanco se pierden. **Aviso: el
  tema no se persiste** — no hay `localStorage`, `detectTheme()` se vuelve a
  ejecutar en cada arranque. Si lo cambias a mano, vuelve a oscuro al reabrir.
- **Cursor: visible.** Media demo consiste en gestos que no tienen otra señal:
  seleccionar elementos, arrastrar un panel, pulsar «Añadir al carrito». Sin
  cursor, el espectador no sabe quién hace qué. Activa también el resalte de
  clic si tu capturadora lo tiene; si no, el editor puede añadir un círculo
  suave en los clics clave (§7.1).
- **Nada personal en pantalla.** Antes de grabar: cierra todo lo demás, oculta
  la barra de menús y el Dock si puedes, quita notificaciones (modo
  concentración), y comprueba el nombre de usuario que aparece en cualquier
  ruta. Dos sitios específicos de Astral que hay que vigilar:
  - El **navegador embebido** (vídeo 3) es un webview real con su propia sesión;
    no comparte cookies con Safari, así que no vas a aparecer logueado en nada.
    Aun así, no escribas una URL de tu correo ni de un panel interno.
  - La barra de direcciones y el chat **recuerdan lo que escribiste antes** en la
    misma sesión. Si has probado algo, reinicia la app antes de la toma buena.
- **Audio.** Graba sin audio del sistema salvo en el momento en que el vídeo de
  YouTube empiece a sonar (vídeo 1). Decide antes: o lo dejas sonar 2 segundos y
  el editor lo baja bajo la música, o lo silencias en el reproductor. Mi
  recomendación: **dejar 1,5 s de audio real** — es la prueba de que el vídeo se
  está reproduciendo de verdad.

### 0.5 El primer arranque: tres cosas que se disparan solas

Hay **cuatro** mecanismos de bienvenida independientes, y dos de ellos van a
arruinar la primera toma si no los controlas.

| Mecanismo | Cuándo aparece | Llave | Cómo saltarlo | Cómo recuperarlo |
|-----------|----------------|-------|---------------|------------------|
| **Diálogo de bienvenida** (3 pasos, con chips sugerencia) | **En cada arranque de la app** | `sessionStorage['astral:welcome-dismissed']` | Pulsa «Saltar» | Botón **«?»** del topbar |
| **Tour guiado** (13 pasos con foco) | 450 ms después de cerrar la bienvenida, **una sola vez en la vida** | `localStorage['astral:tour:v1']` | «Saltar», o `Escape` desde cualquier paso | Botón «?» → **«Hacer el recorrido»** (ignora la llave) |
| **Panel de primer arranque** (`astrallab.dev` renderizado vía UADP) | Primer arranque con el lienzo vacío, **una sola vez** | `localStorage['astral:first-run:v1']` | — | Borrar la llave, o reproducirlo con un prompt (ver abajo) |
| **Burbuja «Tócame para ver ejemplos»** | 1,5 s tras arrancar, una sola vez | `localStorage['astral:examples-hint-dismissed']` | Pulsa el icono de destello | Borrar la llave |

**Cómo manejarlo en la práctica:**

- **Para la toma normal:** abre la app, pulsa **«Saltar»** en la bienvenida,
  y si aparece el tour, **`Escape`**. Espera 2 segundos a que el lienzo quede
  quieto. *Ahí* empieza la grabación.
- **Si quieres el tour en cámara** (es material excelente: 13 pasos con foco
  real, veladuras alrededor del objetivo, y botones «lo hago por ti» que de
  verdad ejecutan la acción — el paso del tema cambia toda la app en directo):
  botón **«?»** → **«Hacer el recorrido»**. Esa ruta ignora la llave, así que la
  puedes repetir todas las veces que quieras. No necesitas tocar
  `localStorage`.
  - Ojo: un paso cuyo objetivo no está en pantalla **se salta**, no se señala.
    Si el lienzo está vacío, los dos primeros pasos (panel y cabecera de panel)
    desaparecen y el contador dirá «Paso 1 de 11». **Deja un panel abierto antes
    de empezar el tour** si quieres los 13.
  - El tour bloquea los webviews del navegador mientras está activo (§5).
- **Si quieres el panel de primer arranque en cámara** (el argumento del
  producto en los primeros cinco segundos: el lienzo no está vacío, está la web
  de Astral llegando como datos): con la app **cerrada**, borra
  `~/Library/WebKit/tech.perseusoft.astral` en macOS. Eso resetea las cuatro
  llaves de golpe, y también borra la sesión guardada (paneles, chat, notas) y
  el carrito. La clave BYOK **no** se pierde: vive en el llavero del sistema.
  - Alternativa sin borrar nada, y la que recomiendo: **no lo reproduzcas, pídelo**.
    `¿Qué es Astral y cómo funciona?` enruta al servicio `astral` y dibuja los
    mismos componentes (`uadp:knowledge_panel`, `uadp:flow_step`, `uadp:feature`).
    Es el primer prompt del vídeo 1 por esta razón.

---

## 1. Qué hace Astral de verdad hoy

### 1.1 El catálogo de servicios

Quince servicios en el catálogo: los catorce «Cosmos» bajo
`https://uadp.perseusoft.tech/<id>` más el propio sitio de Astral, que publica su
manifiesto en `https://astrallab.dev/.well-known/uadp.json`. Los quince
respondían `200` al escribir esto.

**Atención: la tabla de `docs/Astral_Dual_Mode.md` está desactualizada.** Cuatro
servicios no son lo que ahí dice. Esta tabla viene de los manifiestos en vivo:

| id | Categoría declarada | Qué es realmente | Contenido |
|----|---------------------|------------------|-----------|
| `nova` | `uadp:reading_social` | Twitter/X | 1.927 `uadp:post` |
| `pulse` | `uadp:visual_social` | Instagram/TikTok | 601 `uadp:media_post` |
| `orbit` | `uadp:banking` | Banca principal | 2 cuentas + 1.510 transacciones |
| `zinc` | `uadp:banking` | Neobanco en USD, con FX y cashback | 498 transacciones + 2 tarjetas |
| `market` | `uadp:commerce` | Amazon | 100 productos + 102 pedidos |
| `stream` | `media:video` | YouTube | 560 `uadp:video` |
| `echo` | `messaging` | **WhatsApp, no correo** | 57 conversaciones + 1.000 mensajes |
| `herald` | `news` | Portal de noticias | 500 `uadp:article` |
| `lyra` | `media:music` | Spotify | 420 pistas + 80 listas |
| `vortex` | `media:vod` | **Netflix, no almacenamiento** | 500 `uadp:title` |
| `beacon` | `communication:email` | **Gmail, no notificaciones** | 517 `uadp:email` |
| `compass` | `transport:rideshare` | **Uber, no mapas** | 500 viajes |
| `flame` | `food:delivery` | Rappi / Uber Eats | 350 pedidos + 150 restaurantes |
| `atlas` | `productivity:calendar` | Google Calendar | 500 eventos |
| `astral` | `uadp:informational` | La web de Astral, como servicio UADP | 11 páginas |

### 1.2 Qué dibuja cada panel

El renderizador tiene dos sistemas. El registro de `packages/uadp-renderer`
cubre 34 tipos `uadp:*` con tarjetas genéricas, pero para los tipos con vista de
detalle la app **lo puentea a propósito** y usa sus propios *layouts* en
`apps/desktop/src/components/canvas/FloatingPanel.tsx`. Ahí está lo que se ve
bien en cámara:

- **`VideoLayout`** — reproductor de YouTube **real**, `iframe` de
  `youtube-nocookie.com` con `autoplay`, 16/9. Antes de darle play: miniatura con
  scrim y un círculo naranja de 48 px con un ▶ que escala al pasar el ratón.
- **`ArticleLayout`** — lector con barra de herramientas, cuerpo markdown, y una
  casilla de selección de 18 px en cada fila de la lista.
- **`ProductLayout`** — imagen, estrellas, precio grande en monoespaciada, estado
  de stock y **«Añadir al carrito»** (y un «+ Al carrito» rápido en cada tarjeta
  de la cuadrícula).
- **`FinanceLayout`** — tres pestañas, tarjeta de saldo con degradado y un
  *sparkline* SVG. Lee §1.3: en producción hoy sus gráficos salen degenerados.
- **`MusicLayout`** — reproductor con barra de progreso pulsable y un `iframe` de
  SoundCloud **invisible** (1 px, opacidad 0) que **suena de verdad**. Exporta un
  mini reproductor al topbar.
- **`PulseLayout`** — cuadrícula de medios; **`SocialLayout`** — timeline con
  hilos y contadores; **`VodLayout`** — rejilla de pósters;
  **`RidesLayout`** — mapa de OpenStreetMap en `iframe` filtrado a oscuro;
  **`EmailLayout`**, **`ChatLayout`**, **`CalendarLayout`**, **`FoodLayout`**.
- **El servicio `astral`** se dibuja con `AstralSectionsView`: una sección *hero*
  (`KnowledgePanel`: logo, título de 26 px, rejilla de datos en dos columnas), un
  *stepper* de cinco pasos (`FlowStep`), una rejilla de características
  (`Feature`), prosa (`ContentSection`) y tarjetas de descarga (`Download`).
- **El motor de gráficos** (`ChartView` + `SvgBarChart` / `SvgLineChart` /
  `SvgPieChart`) está escrito a mano en SVG, sin librería. Barras que crecen
  desde cero con un *overshoot* de 800 ms escalonado 50 ms; líneas que se dibujan
  con `stroke-dashoffset` en 1.000 ms; la tarta entra girando 180° y escalando.
  Conmutador de cuatro tipos, tooltip al pasar el ratón, exportación a
  PNG/SVG/JSON/CSV, y un chat debajo para modificar el gráfico hablando.

**No filmes** `packages/uadp-renderer/src/composable/ChartView.tsx`,
`TableView`, `StatsRow`, `CalendarGrid` ni `EmailCompose`: son código real pero
**nada en la app los importa**. Tampoco `CommandBar` (⌘K no hace nada, el
componente no está montado), `NavRail`, `PresenceStrip` ni `AgentPanel`.

### 1.3 Dónde el contenido es real y dónde es de relleno

**Esto condiciona todo el montaje.** Los servicios Cosmos son simuladores, y la
mayoría están poblados con datos sintéticos generados por *faker*: los
**títulos** suelen ser plausibles, pero los **cuerpos de texto son latín
macarrónico** y las **imágenes son fotos aleatorias de `picsum.photos`**.
Comprobado endpoint por endpoint:

| Servicio | Texto | Imágenes | ¿Aguanta un zoom? |
|----------|-------|----------|-------------------|
| `herald` | **Real.** Noticias raspadas de verdad (Deadline, Variety, Rolling Stone), con `body_markdown` de 2–4 KB, autores reales y fechas de este mes | **Reales**, de los medios originales | **Sí.** Es el único Cosmos que aguanta un primer plano del cuerpo |
| `astral` | **Real.** Prosa escrita a mano sobre el producto | Logo propio | **Sí** |
| Modo Web | **Real.** Resultados de DuckDuckGo con dominio y extracto | Favicons reales | **Sí** |
| `stream` | Títulos **reales** para consultas de MacBook (MKBHD, Dave2D, Max Tech…); descripciones en latín | Miniaturas de `picsum`, no fotogramas del vídeo | Sí en el título, el canal y el **reproductor**. **No** en la descripción |
| `market` | Títulos **reales** («Clean Code – Special Edition», «Rust in Action», «KeyMax Mechanical Keyboard»); descripciones absurdas («Experience the magenta brilliance of our Cheese») | `picsum`: la foto no tiene nada que ver con el producto | Sí en título, precio, estrellas y botón. **No** en la descripción ni en la foto |
| `orbit` / `zinc` | Comercios **reales-plausibles** («Aroma Central», «Netflix»), categorías, importes en USD | — | Sí en saldos, importes y nombres |
| `nova` / `pulse` | **Latín macarrónico al 100 %.** Todos los posts, de todos los endpoints, incluido el buscador | `picsum` | **No.** Ver §4 |
| `vortex` | Títulos aceptables («The Encoder»), sinopsis en latín. **Tráilers de YouTube reales** | Pósters de `picsum` | Solo el tráiler |
| `lyra` | El buscador devuelve **0 resultados para todo**; solo funcionan los endpoints de navegación | — | No |

**Dos consecuencias prácticas:**

1. **El buscador de varios servicios está vacío o roto en producción.**
   `herald/uadp/v1/search` y `herald/uadp/v1/feed/category/:cat` devuelven 0 para
   cualquier consulta; solo `feed/latest` tiene contenido. `lyra/search`
   devuelve 0 para todo. Esto no rompe la toma: `mind.rs` cae al endpoint de
   *feed* cuando una búsqueda específica no encuentra nada, y marca el resultado
   para que el modelo diga «sin coincidencias exactas, te muestro lo último». Un
   prompt mal traducido produce contenido correcto con una frase explicativa, no
   un panel vacío.
   **Excepción importante:** en `market` el orden de endpoints hace que el
   repliegue caiga en `/uadp/v1/orders`, así que una búsqueda de producto que no
   encuentra nada **muestra tu historial de pedidos en vez de productos**. Por eso
   el prompt del vídeo 2 usa una palabra que existe literalmente en el catálogo.

2. **Las consultas en español devuelven cero en todos los servicios.** Los
   índices son solo en inglés (`ai_hints.language: "en"`). «auriculares» → 0,
   «headphones» → 1. «libros» → 0, «books» → 18. El enrutador tiene la
   instrucción de traducir los términos de búsqueda al inglés, pero es
   precisamente la instrucción que el modelo gratuito se salta más.
   **Regla: cuando el prompt nombre un sujeto concreto, usa una palabra que
   funcione igual en los dos idiomas** («monitor», «macbook pro», «iPhone») **o
   pide navegación** («enséñame mi feed», «quiero leer tweets»), que no usa el
   buscador.

### 1.4 Lo que NO existe — no lo prometas ante la cámara

- **No hay pago.** El carrito es real (agrupa por tienda, suma, permite cambiar
  cantidades), pero el botón **«Pagar (N artículos)»** no tiene `onClick`. No
  hace nada. No hay comando Tauri, ni ruta en el gateway, ni acción del agente
  para comprar. `uadp:order` existe solo como lectura.
- **No hay segunda ventana del sistema, ni vista partida, ni tiras de pestañas.**
  Ver §5.
- **No hay modo voz.** `TALK_MODE_ENABLED = false` en `lib/features.ts`; el botón
  de micrófono no se renderiza.
- **No hay paleta de comandos.** ⌘K no está conectado.
- **El tema no se persiste** entre arranques.
- **Las notificaciones son fixtures**, y solo con el modo demo activado.
- **No hay passkeys de verdad todavía.** El diálogo de bienvenida menciona
  passkeys de hardware; lo que hay hoy en `mind.rs` es un secreto compartido en
  texto plano que el servidor de desarrollo llama «passkey». `crates/identity-broker`
  existe pero el agente aún no lo usa. **No pongas «passkeys» en un rótulo.**
- **`echo`, `beacon`, `compass` y `vortex` no son lo que dice la documentación
  antigua.** Si improvisas un prompt sobre «mi Drive» o «mis notificaciones»,
  vas a enrutar mal.

---

## 2. Cómo escribir los prompts para que enruten

Merece la pena entender esto en treinta segundos, porque explica por qué los
prompts de abajo están escritos así y no de otra forma.

Cada turno en modo UADP hace una llamada a un modelo con el catálogo completo de
servicios y le pide un JSON:
`{"conversation":false,"services":["stream"],"query":"macbook pro"}`.
Después, `resolve_services()` busca esos ids en el registro. Las reglas que el
modelo recibe (constante `ROUTING_RULES` en `mind.rs`) dicen, entre otras cosas:

- **`query` es solo el tema, nunca el formato.** Palabras como *vídeos,
  artículos, música, fotos, posts, noticias, correos, tweets, compras, tienda,
  feed, listas, transacciones, saldo, pedidos, calendario, bandeja* identifican
  **qué tipo** de contenido es, no de qué va.
- **Si nombras un tipo de contenido y ningún sujeto, es navegación** y `query`
  pasa a ser `'latest'`. Eso evita el buscador y va directo al *feed*: es la ruta
  más fiable que tiene la app.
- **Las preguntas sobre Astral mismo no son charla**: van al servicio `astral`.
- **El historial solo se reutiliza en continuaciones explícitas.** Un mensaje
  nuevo es una petición nueva.

**Tres reglas de oro para tus prompts:**

1. **Navegación antes que búsqueda.** «Quiero leer tweets» es más seguro que
   «busca tweets sobre startups», porque el primero no depende del buscador ni de
   una traducción.
2. **Si nombras un sujeto, que sea una palabra que exista en el catálogo y
   funcione en inglés.** `macbook pro` es la mejor de todas: aparece literalmente
   como ejemplo dentro de `ROUTING_RULES`, así que el modelo la enruta casi
   siempre bien.
3. **Un servicio por mensaje.** Pedir dos cosas a la vez («tweets y compras»)
   envía la *misma* `query` a los dos servicios y suele acabar en `'latest'` para
   ambos. Funciona, pero pierdes el control de lo que se ve.

**Qué hacer cuando una toma enruta mal.** Se nota al instante: aparece texto en
el chat y **ningún panel** en el lienzo. No lo arregles reformulando sobre la
marcha dentro de la toma — corta, y vuelve a lanzar la toma con el prompt tal
como está escrito aquí. Dos o tres intentos del *mismo* prompt son normales sin
clave BYOK.

---

## 3. Vídeo 1 — Cómo funciona Astral: ver vídeos y leer noticias

**Objetivo narrativo:** un navegador que, en vez de pintar HTML, pide datos y
compone la interfaz. Se demuestra con tres pasos: Astral se explica a sí mismo
por el mismo protocolo que usa para todo lo demás; luego un vídeo que se
reproduce de verdad; luego noticias reales con su imagen y su cuerpo.

**Duración objetivo: 95–110 s.** Ritmo: un compás lento al principio (hay que
dejar leer el panel de conocimiento), dos compases rápidos después.

**Estado inicial:** app recién abierta, bienvenida saltada, tour saltado, lienzo
vacío, modo **UADP**, idioma español, chat visible en la derecha.

### Compases

**① 0:00 – 0:08 · El lienzo vacío**

No toques nada. El lienzo muestra la marca de Astral flotando (animación
`logoFloat`, 6 s, con halo naranja) y una línea de saludo. El topbar dice
`Astral · listo — pregúntame lo que quieras`.

> Qué hacer: nada. Mano quieta, cursor fuera del centro. Ocho segundos de quietud
> son el «antes» que el editor va a necesitar.

**② 0:08 – 0:30 · Astral se explica a sí mismo**

Pausa un segundo con el cursor sobre la barra inferior **antes** de empezar a
escribir — esa pausa es la marca que el editor busca para el zoom (§7.1). Luego
escribe, a velocidad normal y sin corregir:

```
¿Qué es Astral y cómo funciona?
```

Pulsa Intro.

> **Qué debe aparecer:** el topbar cambia a `analizando "..."`, con tres puntos
> rebotando y el orbe de presencia pulsando en naranja. Luego
> `obteniendo datos de los servicios`. Entre 3 y 8 segundos después, en el lienzo
> aparece un panel con la cabecera **«De Astral astrallab.dev · Con
> estilo de Astral»** y dentro: el logo, un título grande, una rejilla de datos
> en dos columnas, y debajo un *stepper* de cinco pasos con su línea de conexión.
> En el chat de la derecha, la respuesta en español.
>
> **Qué hacer mientras carga:** **nada**. Suelta el ratón, no muevas el cursor y
> no hagas scroll. El panel entra con una animación propia y luego arranca un
> bucle ambiental; cualquier clic durante esos segundos genera un fotograma que
> hay que cortar. Si en 10 segundos no hay panel, corta la toma.
>
> Cuando el panel esté quieto, haz **scroll suave** dentro de él, una sola vez,
> para que se vea que hay más (características, prosa, descargas). Sin volver
> arriba.

**③ 0:30 – 0:55 · Un vídeo que se reproduce de verdad**

Pausa. Escribe **exactamente esto**, sin acento en «videos»:

```
Quiero ver videos de macbook pro
```

El acento importa: esa frase es, letra por letra, el ejemplo que lleva la
constante `ROUTING_RULES` (`'quiero ver videos de macbook pro' → stream,
query:'macbook pro'`). Es el prompt con la probabilidad de enrutado más alta de
toda la guía.

> **Qué debe aparecer:** un panel de vídeo con **tres** tarjetas: miniatura 16/9,
> scrim oscuro, círculo naranja con ▶ y la duración abajo a la derecha. Los
> títulos son reales: *«M5 Max MacBook Pro (2026): OVERKILL?»* (MKBHD),
> *«2026 MacBook Pro with M5 Pro & M5 Max — Big EXPECTATIONS!»* (Max Tech),
> *«MacBook Pro M5 Review»* (Wylsacom).
>
> **Comprobado:** para la consulta `macbook pro`, **los tres** resultados tienen
> `youtube_url`, así que los tres se reproducen. Para `apple` y `m5` son cinco de
> cinco y cinco de dieciséis. Para `rust`, `ai`, `tesla` o `iphone` **ninguno**
> se reproduce: sale un icono de ojo y «Solo vista previa». No cambies la
> consulta.
>
> **Qué hacer mientras:** deja el panel quieto 2 segundos. Luego pasa el ratón
> por encima de la primera miniatura (el ▶ escala a 1.1 — buen fotograma) y
> haz clic.
>
> **Qué debe aparecer entonces:** la miniatura se sustituye por el reproductor de
> YouTube, 16/9, y **el vídeo empieza a reproducirse con sonido**. Debajo, la
> tira de «ahora reproduciendo» con título, canal y visualizaciones.
>
> Déjalo correr **4–5 segundos**. No hagas nada. Luego cierra el reproductor con
> el botón redondo de la esquina, o simplemente deja que siga mientras pasas al
> compás siguiente (mejor: deja que siga, y que el editor decida).

**④ 0:55 – 1:25 · Noticias de verdad**

Pausa. Escribe:

```
Enséñame las noticias de hoy
```

«noticias» es palabra de tipo de contenido y no hay sujeto, así que el enrutador
debe producir `herald` con `query: 'latest'`, que es exactamente lo que queremos:
va a `/uadp/v1/feed/latest`, el único endpoint de `herald` con contenido.

> **Qué debe aparecer:** un panel de artículos con imagen de portada real,
> píldora de fuente en mayúsculas, titular a dos líneas, extracto, autor y
> «N min de lectura». Los titulares son noticias auténticas y recientes, de
> medios reales. **Este es el único panel de la demo cuyo cuerpo de texto aguanta
> un primer plano.**
>
> **Qué hacer mientras carga:** quieto. Cuando esté, haz clic en el **titular**
> de un artículo (no en la casilla de la derecha) para abrir el lector. El cuerpo
> markdown se renderiza completo.
>
> **Posible añadido, si el contenido llega en inglés:** en la cabecera del panel
> verás la píldora **«En inglés»** y un botón **«Traducir»**. Un clic y el panel
> se traduce. Es un compás honesto y muy vendible — el contenido es de un medio
> en inglés y Astral lo pone en tu idioma sin salir del panel. Cuesta una llamada
> al modelo; si vas justo de cuota, sáltalo.

**⑤ 1:25 – 1:40 · Cierre**

Arrastra el panel de noticias para que los tres paneles (Astral, vídeos,
noticias) queden visibles a la vez. Despacio, un solo arrastre, suelta y no
toques más. Dos segundos de quietud y corta.

> Si un panel tapa a otro, no pasa nada: estos paneles son HTML, no webviews. La
> regla de oclusión de §5 solo afecta a los paneles de navegador.

### Riesgos de este vídeo

- **Prompt ②**: si el modelo decide que es charla, obtendrás una respuesta de
  texto sin panel. Repite el prompt literal.
- **Prompt ③**: si el enrutador devuelve `media:video` en vez de `stream`, no hay
  panel. Alternativa con el mismo contenido:
  `Busca vídeos sobre el macbook pro m5` (el sujeto sigue siendo inglés).
- **Prompt ④**: si el enrutador devuelve una `query` específica (p. ej. `hoy`),
  el buscador de `herald` devolverá 0 y caerá al *feed* con una nota de «sin
  coincidencias exactas». La toma sigue siendo válida; solo la frase del chat
  cambia. Si prefieres evitarlo: `Quiero leer noticias`.

---

## 4. Vídeo 2 — Comprar algo y mirar redes sociales

**Objetivo narrativo:** un carrito que no pertenece a ninguna tienda. Astral
busca el producto, lo mete en *tu* carrito, y el carrito agrupa por tienda porque
las tiendas son varias. Luego, un paseo por los feeds sociales.

**Duración objetivo: 85–100 s.**

**Advertencia de honestidad que condiciona el guion:** el botón de pago no
funciona (§1.4) y el texto de `nova` y `pulse` es latín macarrónico (§1.3). Las
dos cosas se pueden rodar bien, pero hay que rodarlas a sabiendas.

**Estado inicial:** igual que el vídeo 1. Carrito vacío (se vacía en cada
arranque: no se persiste).

### Compases

**① 0:00 – 0:05 · Arranque**

Lienzo vacío, cursor quieto.

**② 0:05 – 0:30 · Buscar el producto**

Pausa, y escribe:

```
Busca un monitor en la tienda
```

«monitor» se escribe igual en español y en inglés, así que esta consulta funciona
**traduzca el enrutador o no**. Es la razón exacta de que sea esta palabra y no
«auriculares» ni «libros»: comprobado, `auriculares` → 0 resultados,
`headphones` → 1; `libros` → 0, `books` → 18. Si un prompt de producto devuelve
cero, el repliegue de `market` muestra tu **historial de pedidos**, no productos
— y eso es una toma perdida.

> **Qué debe aparecer:** un panel de productos con la tarjeta de
> **«UltraView 27" Monitor»**: foto, estrellas (4,9), precio en monoespaciada
> grande (`$387.35`), y un botón pequeño **«+ Al carrito»**.
>
> **Qué hacer mientras carga:** quieto, 2 segundos tras la aparición. Luego haz
> clic en la tarjeta para abrir el detalle: imagen grande, estrellas con el
> número de reseñas, precio a 22 px, **«En stock»** en verde, y el botón ancho
> **«Añadir al carrito»**.
>
> **No amplíes la descripción del producto.** Es texto generado sin sentido
> («Experience the magenta brilliance of our Cheese, perfect for right
> environments»). Tampoco la foto: `market` sirve fotos aleatorias de
> `picsum.photos`, así que el monitor puede ser cualquier cosa. El plano bueno es
> **título + estrellas + precio + botón**, recortando por debajo de la
> descripción.

**③ 0:30 – 0:50 · Al carrito**

Haz clic en **«Añadir al carrito»**. Una sola vez, con intención.

> **Qué debe aparecer, inmediatamente:** en el topbar, el icono del carrito gana
> una **insignia ámbar con «1»**. No hay animación de vuelo ni *toast*: el único
> acuse es esa insignia, así que **espera un segundo entero con el cursor quieto
> sobre el botón** para que el editor tenga fotogramas donde la insignia ya está
> y el cursor todavía no se ha ido.
>
> Vuelve atrás («← Volver a los productos»), añade un segundo producto distinto
> con el **«+ Al carrito»** de la tarjeta, para que la insignia marque «2».
>
> Ahora haz clic en el icono del carrito del topbar.
>
> **Qué debe aparecer:** una hoja de 360 px entrando desde la derecha
> (`slide-in-right`, 200 ms) con fondo oscurecido detrás. Cabecera «Carrito» con
> el contador y «Vaciar». Cuerpo **agrupado por tienda**, con la cabecera de
> tienda en su color. Cada línea: miniatura de 48 px, nombre, precio, los
> controles `− 1 +` y «Quitar». Pie con el total y el botón naranja
> **«Pagar (2 artículos)»**.
>
> **Qué hacer:** usa el `+` para subir una cantidad a 2 y deja que el total se
> recalcule. **No pulses «Pagar».** No hace nada, y un clic que no hace nada es
> el fotograma más caro del vídeo. Si quieres mostrar el botón, basta con que el
> cursor pase por encima.
>
> Cierra el carrito con la ✕.

**④ 0:50 – 1:20 · Redes sociales**

Pausa, y escribe:

```
Quiero leer tweets
```

Literalmente otro de los ejemplos de `ROUTING_RULES` (`'quiero leer tweets' →
nova, query:'latest'`). Va al *feed*, no al buscador.

> **Qué debe aparecer:** un timeline: avatar redondo de 32 px, nombre, `@handle`,
> marca de tiempo relativa, cuerpo del post, etiquetas en naranja y una fila con
> corazón, repost y respuestas con sus contadores.
>
> **Aquí está la limitación grande, y hay que rodarla a propósito:** el cuerpo de
> todos los posts de `nova` es latín macarrónico («Arbustum voluntarius succurro
> vereor subseco…»). La estructura es perfecta; el texto no se puede leer. Dos
> formas honestas de resolverlo, elige una **antes** de grabar:
>
> - **Plano general y corto (recomendado).** Deja el panel 3 segundos en plano
>   ancho, sin tocar nada, y pasa al siguiente compás. A tamaño de pantalla
>   completa el espectador lee «un timeline», no las palabras. **Dile al editor
>   explícitamente que este panel no se amplía nunca.**
> - **Decirlo.** Un rótulo: «Los servicios de demostración usan datos sintéticos».
>   Es la opción más limpia si el público es técnico (§7.2).
>
> Luego escribe:
>
> ```
> Enséñame mi feed de fotos
> ```
>
> Esto enruta a `pulse` con `query: 'latest'` → `/uadp/v1/feed`, 20 posts
> visuales.
>
> **Qué debe aparecer:** una cuadrícula de medios de tres columnas, imágenes
> cuadradas a sangre, con la tira de pie (avatar, autor, pie de foto a dos
> líneas, corazón y comentarios).
>
> **Este panel sí se puede ampliar**, siempre que el zoom se quede en las
> imágenes y no caiga sobre un pie de foto. Las imágenes son fotos reales (de
> `picsum.photos`), así que la cuadrícula se ve bien de verdad.

**⑤ 1:20 – 1:35 · Cierre**

Coloca el panel de productos y el de fotos uno al lado del otro. Un arrastre
suave. Quieto. Corta.

### Riesgos de este vídeo

- `Busca un monitor en la tienda` podría enrutar a `flame` (comida) si el modelo
  se despista con «tienda». Alternativa: `Quiero comprar un monitor`.
- Si la insignia del carrito no aparece tras «Añadir al carrito», el producto
  venía marcado como agotado (`in_stock: false`) y el botón estaba deshabilitado.
  Comprobado: los productos de `market` no declaran `in_stock`, y el código trata
  la ausencia como disponible (`d.in_stock !== false`), así que no debería pasar.
- El carrito **no se persiste**: si reinicias la app entre tomas, vuelve a estar
  vacío. Ventaja para repetir tomas, inconveniente si parte la grabación por la
  mitad.

---

## 5. Vídeo 3 — El navegador en dos paneles

### Corrección necesaria antes de guionizar

Pediste «usar el navegador en dos ventanas». **Astral no tiene dos ventanas.** No
hay una segunda ventana del sistema operativo, ni vista partida, ni divisor, ni
tira de pestañas: he buscado `WebviewWindow`, `WebviewWindowBuilder`,
`new_window`, *split*, *pane*, *tile*, *snap* en `apps/`, `crates/` y `packages/`
y no existe ninguna de las dos cosas.

**Lo que sí existe, y es mejor historia:** el lienzo de Astral **es** un gestor
de ventanas. Cada panel flotante es una pseudo-ventana arrastrable,
redimensionable y con orden Z. Un panel de tipo `browser` está respaldado por un
**webview nativo hijo de la ventana principal**, creado por Rust
(`main_window.add_child(...)` en `apps/desktop/src-tauri/src/commands/browser.rs`),
y colocado al píxel exacto sobre un `div` transparente del panel. Puedes tener
**N** de esos paneles abiertos a la vez, cada uno con su URL, su historial y su
barra de direcciones.

No es un `iframe`: la versión con `iframe` se eliminó a propósito. Y la *user
agent* se declara como Safari 17.6, no Chrome, porque el motor es WebKit de
verdad y mentir ahí dispara las verificaciones antibot.

**Así que el vídeo se llama «el navegador en dos paneles», y lo que demuestra es
que un navegador de verdad es una ventana más dentro del lienzo.**

### Tres trampas que arruinan la toma — presupuéstalas

**(a) Los dos paneles nacen exactamente en el mismo sitio.**
`spawnBrowserPanel` fija `900 × 650` centrado, **sin desplazamiento en cascada**.
Pulsa `⌘T` dos veces y el segundo panel cae píxel a píxel encima del primero.
Hay que arrastrar uno **antes** de abrir el segundo.

**(b) Un panel de navegador tapado se queda en blanco** (hasta #166; en macOS
desde #166 el panel tapado sigue vivo y solo se recorta donde está el de
delante, así que esta trampa ya no aplica allí). Como los webviews
nativos se pintan siempre por encima del HTML, `isOccludedBySiblingPanel()`
esconde el webview de cualquier panel que esté solapado por otro de Z mayor. El
tapado muestra entonces una tarjeta con la inicial del dominio y el texto
**`Preview paused — bring to front to resume`** — que, además, **está en inglés
sin traducir**. Con los paneles bien separados los dos se ven vivos. **Si se
solapan un píxel de más, uno es una tarjeta muerta: esa es la toma fallida más
probable del vídeo.**

**(c) Cualquier superposición apaga TODOS los webviews.** Las notificaciones, el
carrito, el diálogo de bienvenida, el tour, la hoja de ajustes y el selector de
modelo se registran como bloqueadores: mientras uno esté abierto, todos los
paneles de navegador se mueven fuera de pantalla. **Durante este vídeo no abras
ajustes, ni el carrito, ni las notificaciones, ni el selector de modelo.** Y si
una barra lateral fuese a recortar horizontalmente un panel de navegador, el
webview se esconde entero en vez de estrecharse (estrecharlo reflowaría la página
y se vería roto).

### Compases

**Duración objetivo: 70–85 s.**

**Estado inicial:** **ventana maximizada a 1920 × 1080**. Lienzo vacío. Chat
visible todavía.

**① 0:00 – 0:08 · Hacer sitio**

En la cabecera del panel de chat, pulsa **«Ocultar el chat»**. El lienzo se
extiende a todo el ancho y aparece un botón flotante («Abrir el chat») abajo a la
derecha.

> Esto no es opcional. Dos paneles de 900 px son 1800 px; con el chat abierto
> (320 px) el lienzo útil baja a ~1600 y no caben sin solaparse — y solaparse es
> la trampa (b).

**② 0:08 – 0:28 · El primer navegador**

Pulsa **`⌘L`**. La píldora de URL del topbar se expande a un campo de 240 px con
borde naranja. Escribe y pulsa Intro:

```
astrallab.dev
```

> **Qué debe aparecer:** un panel de 900 × 650 en el centro, con su propia barra
> de navegación (‹ › ↻, campo de dirección, `‹/›`) y, debajo, **la web real de
> Astral cargando dentro del panel**. El título del panel pasa a ser el dominio
> sin `www.`.
>
> **Qué hacer mientras carga:** absolutamente nada, y menos mover el panel. El
> webview se mantiene pegado al `div` del panel mediante un `ResizeObserver` y,
> durante arrastres, un bucle de `requestAnimationFrame`; moverlo mientras la
> página carga produce medio segundo de desajuste muy visible. Espera a que la
> página esté pintada y el *spinner* de recarga haya vuelto a ↻.
>
> Ahora **arrastra el panel por su cabecera hasta la mitad izquierda**: hazlo en
> un solo movimiento, lento y recto, y suelta cerca del borde izquierdo
> (x ≈ 10 px). Luego usa el **tirador de la esquina inferior derecha** para
> ajustar el ancho a unos 900 px si hace falta.

**③ 0:28 – 0:48 · El segundo navegador**

Pulsa **`⌘L`** otra vez y escribe:

```
uadp.perseusoft.tech/herald/.well-known/uadp.json
```

Esa es la elección de contenido que convierte el vídeo en un argumento: a la
izquierda, una web para humanos; a la derecha, **el manifiesto que un servicio
publica para que un agente lo entienda**. Los dos en el mismo navegador, dentro
del mismo lienzo.

> **Qué debe aparecer:** un segundo panel, **otra vez centrado**, por tanto
> solapando parcialmente al primero. Es normal. **Arrástralo inmediatamente a la
> derecha** (x ≈ 1000 px) hasta que no toque al primero.
>
> **Comprueba en cámara que la toma es buena:** los **dos** paneles deben mostrar
> contenido vivo. Si uno muestra una tarjeta con una letra grande y
> `Preview paused…`, siguen solapados: sepáralos más. Mejor todavía: haz la
> comprobación, y si falla, **corta y repite**; no intentes salvarlo moviendo
> cosas dentro de la toma.
>
> Con los dos vivos, deja **3 segundos de quietud**. Es el plano clave del vídeo.

**④ 0:48 – 1:10 · Que se vea que son navegadores de verdad**

Elige **uno** de estos dos remates, no los dos:

- **Navegar.** En el panel de la izquierda, haz clic en un enlace de la web de
  Astral. La página cambia, el campo de dirección se actualiza, el botón ‹ se
  activa. Pulsa ‹ para volver. Es breve y prueba que hay historial real.
- **Leer en modo agéntico.** Si en una toma anterior tienes resultados de modo
  Web en pantalla, cada tarjeta lleva un botón pequeño **«Read»** (está en inglés,
  sin traducir: no lo amplíes) que descarga la
  página desde tu máquina, la pasa por `/v1/agent/readability` del gateway y
  **abre un panel de artículo limpio**: la misma página, sin anuncios, como datos
  estructurados. Es el mejor remate conceptual que tiene la app, pero obliga a
  haber hecho una búsqueda web antes, así que encaja mejor como compás extra del
  vídeo 1.

**⑤ 1:10 – 1:20 · Cierre**

Vuelve a mostrar el chat (botón flotante) y deja que el lienzo se reacomode. Dos
segundos y corta.

> Ojo: al reaparecer el chat, si un panel de navegador queda recortado
> horizontalmente, su webview se esconde. Es un buen momento para cortar
> **antes** de que eso se vea.

---

## 6. Vídeo 4 — Resúmenes y gráficos

**Objetivo narrativo:** los datos que tienes en pantalla son material, no una
página. Eliges piezas de cualquier panel y le pides al agente que las convierta
en algo nuevo: un informe, una comparación, un gráfico que puedes editar
hablando.

**Duración objetivo: 95–115 s.** Es el vídeo con más densidad; no lo acortes.

### Lo que hay que saber antes de guionizarlo

- La selección es **global y cruzada entre paneles**: eliges elementos de
  cualquier panel y la barra de acciones aparece abajo, centrada, en una píldora
  flotante con desenfoque de fondo.
- Los botones son: **Resumir · Comparar · Unir · Gráfico · Traducir · Voz ·
  Preguntar · Crear doc**. «Comparar» exige 2 o más elementos.
- Cada acción abre un panel de síntesis nuevo y **el texto se escribe en
  streaming** dentro de él. Eso es oro para el montaje: hay movimiento continuo
  en vez de un salto.
- **El gráfico se construye a partir del TEXTO de lo que seleccionaste, no de sus
  campos.** El cliente envía al gateway solo `{id, title, body, source}`, y
  `body` sale de `body_md / body_markdown / body / content / summary /
  description`. **Los precios, importes y valoraciones no viajan.** Consecuencia
  práctica y no negociable: **para que salga un gráfico con números de verdad,
  selecciona contenido cuyo texto contenga cifras.** Los artículos de `herald`
  son la mejor fuente con diferencia: son noticias reales con porcentajes,
  millones y dinero dentro del cuerpo.
- **No uses la pestaña «Analytics» del panel de banca como demo de gráficos.**
  Tiene *sparkline*, barra apilada por categoría y gráfico de tendencia, todo
  real… pero con los datos que `orbit` sirve hoy sale degenerado: el código
  agrupa por `tx.category` o `tx.merchant_category`, y el servicio pone la
  categoría en `tx.merchant.category` (anidada), así que **todo cae en «Otros» y
  la barra es un único segmento al 100 %**; y como las transacciones no traen
  campo de fecha (solo `ts`), el *sparkline* necesita dos puntos y solo tiene
  uno, así que **no se dibuja**. La tarjeta de saldo y los importes sí están
  bien. Es un error de datos, no de la interfaz, pero hoy no se puede grabar.

### Compases

**Estado inicial:** app abierta, bienvenida saltada, modo UADP, idioma español.

**① 0:00 – 0:20 · Traer material**

Escribe:

```
Enséñame las noticias de hoy
```

> Mismo panel que el compás ④ del vídeo 1. Espera a que esté quieto.
>
> **Antes de seguir, lee los titulares en pantalla y elige.** Necesitas dos o
> tres artículos cuyo **extracto contenga cifras**: porcentajes, millones,
> dinero, audiencias, puntuaciones. El feed es noticia real y cambia cada día, así
> que no puedo darte los titulares exactos; cuando escribí esto, el feed traía
> por ejemplo *«MS NOW And CNN Show Uptick In September Ratings; Fox News Still
> On Top»*, cuyo cuerpo dice «averaged 1.72 million viewers, down 32 %… MS NOW
> averaged 839,000, up 3.6 %… CNN posted 539,000, down 0.7 %». Ese artículo
> produce un gráfico de barras real y correcto.
>
> **Si ningún titular del día trae cifras**, haz solo el compás de «Resumir» y
> consigue los números por modo Web (ver «Plan B» al final de esta sección).

**② 0:20 – 0:35 · Seleccionar**

En la lista de artículos, cada fila tiene a la derecha una **casilla de 18 px**.
Pulsa la de **tres** artículos, uno a uno, con un ritmo claro (no a ráfagas).

> **Qué debe aparecer:** cada casilla se rellena con el color del servicio y un
> ✓ blanco. Al primer clic, abajo en el centro del lienzo aparece la **barra de
> acciones** con una animación de 200 ms, y a la izquierda el contador
> **«1 seleccionados»**, luego «2», luego «3».
>
> **Qué hacer mientras:** deja un segundo entre clics. La barra crece el
> contador, y ese cambio de número es el detalle que vende «esto es una
> selección, no un clic».

**③ 0:35 – 1:00 · Resumir**

Pasa el ratón por la barra (sale el tooltip «Un resumen breve de todo lo
seleccionado»; todos los tooltips de la app los dibuja Astral, no el sistema) y
pulsa **«Resumir»**.

> **Qué debe aparecer:** el botón entra en estado ocupado con su icono girando.
> Casi al instante se abre un **panel de síntesis** nuevo con cabecera «Resumen» y
> «3 fuentes», y el texto empieza a **escribirse en streaming**: dos o tres
> frases de apertura, luego una lista de 3–5 viñetas con nombres, cifras y
> fechas, y al final una frase en **negrita** con la conclusión. Al terminar
> aparece el recuento de palabras y la lista de fuentes, en las que se puede
> hacer clic.
>
> **Qué hacer mientras se escribe:** **nada, y es importante.** Esta es la única
> parte del vídeo donde «esperar» es el contenido: el texto apareciendo es la
> acción. No muevas el cursor sobre el panel, no hagas scroll. Si el panel se
> queda corto de alto y el texto se sale, espera a que termine y **entonces**
> haz scroll una vez.
>
> La selección se limpia sola al acabar: la barra de acciones desaparece. Es
> normal.

**④ 1:00 – 1:35 · Gráfico**

Vuelve al panel de noticias y selecciona **solo** el artículo con cifras (una
casilla). Pulsa **«Gráfico»**.

> **Qué debe aparecer:** un panel de síntesis que primero muestra texto en crudo
> durante un instante y luego **se convierte en un gráfico**, porque el cliente
> detecta el bloque JSON en el markdown y cambia de vista. Entonces:
> - Título corto arriba a la izquierda.
> - A la derecha, un **conmutador de cuatro iconos**: barras, líneas, tarta,
>   anillo.
> - El gráfico, dibujado en SVG a mano: **las barras crecen desde cero** con un
>   rebote de 800 ms escalonado 50 ms por barra, con degradado vertical, esquinas
>   superiores redondeadas, halo de color y el valor impreso encima. Ejes con
>   rejilla y etiquetas.
> - Debajo, **una frase de conclusión**.
> - Debajo de todo, un **cuadro de chat**.
> - Y un menú **«Exportar»** con PNG / SVG / JSON / CSV.
>
> **Qué hacer mientras se dibuja:** quieto durante la animación completa —
> cuenta hasta dos. Esa animación es el plano estrella del vídeo y cualquier
> movimiento de cursor por encima la contamina.
>
> Luego, **tres gestos, en este orden y con una pausa entre cada uno**:
> 1. Pasa el ratón por una barra: aparece un **tooltip** con el nombre de la
>    serie y el valor, con borde del color de la barra.
> 2. Pulsa el icono de **tarta** en el conmutador. La tarta **entra girando
>    180° y escalando desde 0.6** en 800 ms y los sectores aparecen escalonados a
>    80 ms. Vuelve a **líneas**: la línea **se dibuja** de izquierda a derecha en
>    1.000 ms. Esos dos cambios de tipo son dos segundos de vídeo que valen la
>    mitad del montaje.
> 3. En el cuadro de chat de debajo, escribe y pulsa Intro:
>
>    ```
>    Ponlo en barras horizontales y ordena de mayor a menor
>    ```
>
>    Aparecen burbujas de chat (la tuya teñida de acento), un indicador de tres
>    puntos pulsando, y **el gráfico se modifica en el sitio**. El estado se
>    guarda solo en el panel.

**⑤ 1:35 – 1:50 · Cierre**

Abre **«Exportar»** y deja el menú abierto un segundo sin elegir nada (prueba de
que el gráfico es un objeto, no una imagen). **Ciérralo pulsando otra vez el mismo
botón**: ese menú no se cierra con `Escape` ni al hacer clic fuera, así que si
mueves el cursor a otro sitio se queda abierto en el plano. Luego coloca el panel
de resumen y el de gráfico juntos. Quieto. Corta.

### Plan B si el feed de noticias del día no trae cifras

Cambia a modo **Web** y escribe:

```
Compara el precio del bitcoin y del oro en los últimos seis meses en un gráfico
```

El gateway tiene una herramienta `visualize` que busca en la web, extrae números
con una segunda llamada al modelo y devuelve un `uadp:chart` que el cliente abre
directamente como panel de gráfico. Funciona y produce gráficos de línea
multiserie preciosos. **Dos advertencias:**

- `visualize` está en `EXPENSIVE_TOOLS` y **se retira del nivel gratuito**:
  si estás en el nivel gratuito del gateway, el modelo no llega a ver la
  herramienta y te contestará en prosa. Con una clave BYOK configurada (§0.3)
  no hay problema.
- El *prompt* interno de esa herramienta permite al modelo **estimar** números
  cuando no los encuentra en los extractos («use REASONABLE ESTIMATES»). No
  presentes ese gráfico como dato verificado, ni en el rótulo ni en la voz en
  off. La ruta de «selecciona artículos y haz un gráfico» es la honesta, porque
  los números salen del texto que el espectador acaba de ver.

---

## 7. Brief de edición

### 7.1 Zooms: dónde y cómo encontrarlos en el material

La petición es «zoom cuando escribo y zoom cuando se renderiza». Para que el
editor pueda localizar esos momentos sin ver la app, cada uno necesita una
**marca visual**. Estas son las marcas reales de Astral:

| Momento | Marca visual para localizarlo | Movimiento |
|---------|------------------------------|------------|
| **Empiezo a escribir** | La barra inferior está vacía y el **botón de enviar es un círculo apagado**. En la primera pulsación aparece texto y **el círculo se rellena con color** (naranja en UADP, cian en Web) y gana halo | Entrada suave a la píldora de entrada en 0,6 s, aguantar mientras se escribe, salir al pulsar Intro |
| **Envío** | El texto desaparece de la barra y, en el topbar, la línea de estado pasa a **`analizando "…"`** con tres puntos rebotando, y el orbe de presencia pulsa en naranja | Salir del zoom al plano general en 0,4 s, para enseñar el lienzo vacío que está a punto de llenarse |
| **El agente está trabajando** | La línea del topbar cambia de texto: `analizando "…"` → **`obteniendo datos de los servicios`** → `generando respuesta`. Si además hubo descubrimiento, aparece `descubriendo servicios UADP...` y el orbe se pone **turquesa** | Es el único sitio donde conviene un zoom al topbar: cortito, 0,8 s, sobre el cambio de texto |
| **Aparece un panel** | El lienzo pasa de tener N paneles a N+1, y el panel nuevo tiene **animación de entrada propia** (escala + opacidad). En los paneles de servicio, lo primero legible es la cabecera **«De <Servicio> <dominio> · Con estilo de <Servicio>»** | Zoom de acompañamiento: entrar durante la animación y quedarse 1,5–2 s |
| **Empieza a reproducirse el vídeo** | La miniatura estática con el ▶ naranja **desaparece** y el fotograma cambia: a partir de ahí hay movimiento continuo en ese rectángulo | Entrar al reproductor justo cuando la miniatura desaparece, aguantar 3 s |
| **La barra de acciones aparece** | De la nada, en el **centro inferior del lienzo**, surge una píldora oscura con desenfoque y el texto **«1 seleccionados»** | Zoom corto a la píldora, 1 s, y volver |
| **El resumen se escribe** | Texto que **crece línea a línea** dentro de un panel nuevo. Inconfundible al hacer *scrubbing* | **No zoom.** Plano fijo al panel, y si acaso un reencuadre lento de 4 s; el movimiento ya lo pone el texto |
| **El gráfico se dibuja** | **Barras que suben desde el eje** (o una línea que se traza, o una tarta que gira). Es el momento más fácil de localizar de todo el material | El zoom más fuerte del montaje: entrar justo antes del primer fotograma de animación y aguantar hasta que la última barra termine de rebotar |
| **Cambio de tipo de gráfico** | El gráfico **cambia de forma por completo** entre dos fotogramas consecutivos | Mantener el zoom, no moverlo |
| **La insignia del carrito** | En el topbar, el icono del carrito pasa de no tener nada a tener un **círculo ámbar con un número** | Zoom muy corto, 0,8 s |

**Cómo facilitarle la vida al editor mientras grabas** — tres hábitos que
multiplican la calidad del montaje y no cuestan nada:

1. **Pausa un segundo entero antes de cada pulsación de tecla inicial.** Cursor
   quieto sobre la barra, un segundo, y entonces escribe. Ese segundo de quietud
   es el punto de entrada del zoom; sin él, el editor tiene que empezar el
   movimiento sobre un cursor ya en marcha y se nota.
2. **No muevas el ratón mientras algo carga o se anima.** Suelta el ratón
   físicamente. Un cursor parado durante una animación permite ampliar; un cursor
   vagando obliga a plano general.
3. **Deja dos segundos de quietud después de cada acción**, antes de la
   siguiente. Son los fotogramas de salida. Un vídeo de 100 s con diez acciones
   necesita unos 20 s de quietud repartidos; grábalos a propósito.

### 7.2 Textos en pantalla

Escritos para poner, tal cual. Tipografía: una sans geométrica de peso medio
(Inter, Satoshi o similar), blanco a 92 % de opacidad, con una sombra suave para
despegarla del fondo. **Nunca encima de un panel**: en el margen, o en la
inferior izquierda sobre el fondo del lienzo. Entrada y salida en 300 ms con un
desplazamiento de 8 px. Máximo **dos líneas**, y nunca dos rótulos a la vez.

**Vídeo 1**

| Cuándo | Texto | Dónde |
|--------|-------|-------|
| 0:02 | **Astral no renderiza páginas web.** <br> Pide datos y compone la interfaz. | Centro, sobre el lienzo vacío |
| 0:20, al aparecer el panel | Esto es la web de Astral, llegando como datos UADP. | Inferior izquierda |
| 0:35 | Un servicio de vídeo. El reproductor es real. | Inferior izquierda |
| 1:00 | Noticias reales, sin anuncios ni banners de cookies. | Inferior izquierda |
| 1:30, cierre | **Un servicio publica un manifiesto. Astral lo lee y dibuja.** | Centro |

**Vídeo 2**

| Cuándo | Texto | Dónde |
|--------|-------|-------|
| 0:05 | Un carrito que no pertenece a ninguna tienda. | Inferior izquierda |
| 0:40, al abrir el carrito | Varias tiendas, un solo carrito. | Inferior izquierda |
| 0:55 | Los feeds sociales llegan como datos estructurados. | Inferior izquierda |
| 1:25, cierre | **Pre-alfa. Los servicios de esta demo son simuladores propios con datos sintéticos.** | Centro, 3 s |

**Vídeo 3**

| Cuándo | Texto | Dónde |
|--------|-------|-------|
| 0:10 | ⌘L para abrir una dirección. | Inferior izquierda |
| 0:20 | Un navegador de verdad, dentro del lienzo. | Inferior izquierda |
| 0:40, con los dos vivos | **Dos páginas a la vez. Dos webviews nativos.** | Centro |
| 0:50 | Izquierda: una web para personas. Derecha: el manifiesto que lee el agente. | Inferior, dos líneas |

**Vídeo 4**

| Cuándo | Texto | Dónde |
|--------|-------|-------|
| 0:22, al aparecer la barra | Elige lo que te interesa, de cualquier panel. | Inferior izquierda |
| 0:38 | Un informe, escrito desde las fuentes que acabas de ver. | Inferior izquierda |
| 1:05, cuando arranca la animación | **Un gráfico, a partir de las cifras del propio texto.** | Inferior izquierda |
| 1:25 | Y se puede cambiar hablando. | Inferior izquierda |
| 1:45, cierre | PNG · SVG · JSON · CSV | Inferior derecha, pequeño |

**Lo que estos rótulos NO pueden decir.** El público objetivo es técnico y un
rótulo exagerado se detecta antes que cualquier otra cosa:

- Nada de **«passkeys»**, «cifrado de extremo a extremo», «tus claves nunca
  salen del dispositivo» **aplicado al agente**. Hoy la autenticación UADP es un
  secreto compartido en texto plano; el broker de identidad real existe pero el
  agente no lo usa.
- Nada de **«comprar»**, «pagar», «pedido realizado», «compra con un clic». El
  carrito es local y el botón de pago no hace nada.
- Nada de **«dos ventanas»**, «vista partida», «pestañas». Son dos paneles.
- Nada de **«busca en toda la web»** sobre el modo UADP: el modo UADP consulta
  quince servicios concretos. El modo Web busca en DuckDuckGo y devuelve como
  máximo diez resultados.
- Nada de **«tus datos»**, «tu banco», «tu correo» sin matiz. Son cuentas de
  demostración de simuladores. Si quieres usar los posesivos (y leen bien), el
  rótulo de cierre de «pre-alfa / simuladores» es obligatorio.
- Nada de **«sin alucinaciones»** ni «siempre datos reales». El agente redacta la
  prosa con un modelo de lenguaje; los paneles vienen de los servicios, la frase
  del chat no.
- Nada de números de rendimiento («10× más rápido», «90 % menos datos») que no
  hayas medido.
- Nada de **«disponible ya»** si no hay release etiquetada con los commits de
  §0.2.

Una línea de pie que puedes dejar fija, pequeña, en todos los vídeos, y que
resuelve la mayoría de estos problemas de golpe:

> `Astral · pre-alfa · servicios de demostración`

### 7.3 Música

**Dirección, no una canción.** Lo que la música tiene que hacer en cada vídeo:

- **Vídeo 1 — explicativo.** Electrónica cálida, tempo 90–100 BPM, un *pad*
  sostenido y un pulso suave. Que empiece casi sin nada sobre el lienzo vacío,
  entre un elemento nuevo cuando aparece el primer panel, y suba un escalón —
  no un estallido — cuando el vídeo empieza a reproducirse. **Debe bajar 10–12 dB
  durante los 1,5 s de audio real de YouTube**: ahí el protagonista es el sonido
  del vídeo, porque es la prueba de que es real.
- **Vídeo 2 — ligero, con ritmo.** 105–115 BPM, percusión seca, algo más
  juguetón. Cada «Añadir al carrito» debería caer cerca de un acento. Si el
  editor puede, que la apertura del carrito coincida con un cambio de sección.
- **Vídeo 3 — el más contenido de los cuatro.** Casi ambiental, 80–90 BPM, sin
  percusión marcada. Este vídeo trata de espacio y de dos cosas quietas una al
  lado de la otra; una música con ritmo pelea con eso. Entra un acorde cuando el
  segundo panel queda colocado y los dos están vivos, y nada más.
- **Vídeo 4 — el único con arco.** 100–110 BPM, construcción progresiva.
  Minimalista durante la selección, un elemento melódico cuando el resumen
  empieza a escribirse, y **el clímax exactamente sobre la animación de las
  barras** — es el único momento de los cuatro vídeos que aguanta un clímax
  musical. Después, baja a casi nada para el cierre.

**Reglas transversales:** nada de *drops* de EDM, nada de piano «corporativo de
startup», nada con voz. Mezcla la música a −18 a −22 LUFS por debajo de
cualquier audio de interfaz. Que el último segundo acabe resuelto, no cortado:
estos vídeos se van a reproducir en bucle en una web.

**Licencias — esto no es opcional si se publican.** Cualquier cosa que se
publique necesita una licencia que cubra uso comercial y la plataforma concreta.
Tipos de fuente que son seguros:

- **Bibliotecas de suscripción con licencia comercial**: Artlist, Musicbed,
  Epidemic Sound, Soundstripe. Es el camino más limpio: pagas, descargas el
  certificado de licencia y lo archivas junto al proyecto.
- **Creative Commons con atribución explícita**: Free Music Archive, ccMixter.
  Lee la variante: `CC BY` sirve, **`CC BY-NC` no sirve** para un vídeo de
  producto. Guarda el enlace a la licencia y pon la atribución en la descripción.
- **Dominio público** (obras cuyos derechos han expirado) — pero cuidado: la
  **grabación** concreta puede tener derechos propios aunque la composición no.
- **Composición a medida**, o generada con una herramienta cuyos términos cedan
  explícitamente los derechos comerciales de la salida. Si usas un generador, lee
  los términos: varios no ceden uso comercial en el plan gratuito.

Lo que **no** vale: audio extraído de otro vídeo, un *lo-fi* de YouTube «sin
copyright» sin licencia verificable, ni librerías cuya licencia solo cubra
YouTube si el vídeo va a ir en la web del producto. **Guarda el justificante de
licencia en el repo del proyecto de vídeo, no en un correo.**

### 7.4 Qué cortar, sin excepciones

Lista para el editor. Si aparece alguna de estas cosas en el material, se corta:

1. **Cualquier plano donde se amplíe el cuerpo de un post de `nova` o `pulse`, o
   la descripción de un producto de `market`.** Es texto generado sin sentido
   (latín macarrónico). Planos generales sí; primeros planos de ese texto, nunca.
2. **Cualquier plano donde se amplíe la foto de un producto.** Las imágenes de
   `market` son fotos aleatorias de un servicio de *placeholders*: no
   corresponden al producto.
3. **Un panel de navegador que muestre una tarjeta con una letra grande y el
   texto `Preview paused — bring to front to resume`.** Es un panel tapado, está
   en inglés sin traducir, y es la toma fallida típica del vídeo 3.
4. **Un clic sobre «Pagar».** No hace nada.
5. **Cualquier turno que acabe en texto en el chat sin panel en el lienzo.** Es
   un enrutado fallido, no una respuesta.
6. **Las frases de error**: «no he podido conectar con ninguno de tus servicios»,
   «no he podido conectar con el servicio de búsqueda», avisos de cuota. Son
   mensajes honestos y bien escritos, pero no son este vídeo.
7. **El diálogo de bienvenida y el tour**, salvo que se haya grabado una toma del
   tour a propósito.
8. **Cualquier movimiento de cursor durante la animación de un gráfico o la
   entrada de un panel.**
9. **El momento en que se abren los ajustes, el carrito o las notificaciones
   mientras hay un panel de navegador abierto** — todos los webviews se apagan de
   golpe y parece un fallo.
10. **El menú del sistema, el Dock, notificaciones del sistema, nombres de
    usuario en rutas, pestañas de otras apps.**

---

## 8. Checklist de rodaje

Imprímela. Las cinco primeras antes de cada **sesión**; las demás antes de cada
**toma**.

**Sesión**

- [ ] Build de `main` posterior a `2283bab` (§0.2)
- [ ] `curl` al manifiesto de `herald` devuelve `200` (§0.1)
- [ ] Idioma = Español, Modo demo = activado (actívalo a mano, viene desactivado), Reducir movimiento = desactivado
- [ ] Clave BYOK de OpenRouter guardada en Ajustes → Claves API
- [ ] Tema oscuro, 1920 × 1080, ventana maximizada, cursor visible
- [ ] Modo concentración activado, Dock oculto, nada personal en pantalla
- [ ] «¿Qué es Astral y cómo funciona?» produce paneles, no solo texto
- [ ] El modo Web devuelve tarjetas de resultados; **vuelto a poner en UADP**

**Toma**

- [ ] Bienvenida saltada; tour saltado con `Escape`
- [ ] Lienzo en el estado que pide el guion (vacío, o con el panel que haga falta)
- [ ] Modo correcto (UADP salvo en el plan B del vídeo 4)
- [ ] Para el vídeo 3: chat oculto, y **nada** de ajustes / carrito /
      notificaciones durante la toma
- [ ] Prompt copiado literal de esta guía, no de memoria
- [ ] Un segundo de quietud antes de la primera tecla
- [ ] Mano fuera del ratón mientras algo carga
- [ ] Dos segundos de quietud al final antes de cortar

---

## 9. Qué entregarle al editor

Junto al material en bruto:

1. **Este documento**, o al menos §7 completo.
2. **Una lista de tomas** con, por cada clip: número de vídeo, compás (①–⑤), si
   es la toma buena, y el prompt que se escribió. Treinta segundos por clip y
   ahorras horas.
3. **Las marcas de descarte**: si una toma se fue al traste a mitad, dilo en la
   lista en vez de dejar que el editor lo descubra.
4. **Los rótulos de §7.2 en un archivo de texto plano**, para que no se
   transcriban a mano y aparezcan erratas en pantalla.
5. **El justificante de licencia de la música.**
6. **La versión exacta grabada** (hash del commit), para que el rótulo de
   «pre-alfa» sea verdad y para poder volver a grabar un plano idéntico más
   adelante.

---

## Apéndice — Todos los prompts, juntos

Para copiar y pegar. En orden de aparición.

```text
# Verificación (§0.1)
¿Qué es Astral y cómo funciona?
noticias de hoy sobre inteligencia artificial          ← en modo Web

# Vídeo 1
¿Qué es Astral y cómo funciona?
Quiero ver videos de macbook pro                       ← sin acento, a propósito
Enséñame las noticias de hoy
  Alternativas si enruta mal:
  Busca vídeos sobre el macbook pro m5
  Quiero leer noticias

# Vídeo 2
Busca un monitor en la tienda
Quiero leer tweets
Enséñame mi feed de fotos
  Alternativa si enruta mal:
  Quiero comprar un monitor

# Vídeo 3 (barra de direcciones, ⌘L — no son prompts del agente)
astrallab.dev
uadp.perseusoft.tech/herald/.well-known/uadp.json

# Vídeo 4
Enséñame las noticias de hoy
Ponlo en barras horizontales y ordena de mayor a menor  ← en el chat del gráfico
  Plan B, en modo Web:
  Compara el precio del bitcoin y del oro en los últimos seis meses en un gráfico
```

**Atajos de teclado que existen de verdad** (no hay más):
`⌘T` / `Ctrl+T` panel de navegador nuevo · `⌘L` / `Ctrl+L` barra de direcciones ·
`Escape` cierra la barra de direcciones y sale del tour · `Intro` enviar.
No hay atajo para el modo, el tema, el carrito, los ajustes, las notificaciones
ni la barra lateral: todo eso es ratón.

---

## 8. Capturas reales para el carrusel (automáticas)

Las cuatro capturas de pantalla de la app que necesita un carrusel (guardar contraseña, Ajustes → Contraseñas, Ajustes → Desarrollador con la skill instalada, una página con zoom 125 %) se generan sin intervención, en español y en inglés, con un solo comando (solo macOS):

```bash
scripts/media/capture-astral.sh [CARPETA_FOOTAGE]
```

`CARPETA_FOOTAGE` es, por ejemplo, la carpeta `footage/` de la unidad de perseu-studio (`build.mjs` lee `footage/<nombre>.png`, un solo idioma por slide). Resultado:

| Archivo | Qué muestra |
|---|---|
| `01-guardar.png` | Tras entrar en DevLab, el aviso «¿Guardar la contraseña…?» con Guardar / Nunca para este sitio / Ahora no |
| `02-contrasenas.png` | Ajustes → Contraseñas con la entrada de DevLab ya guardada (Astral nunca muestra la contraseña, ni siquiera oculta) |
| `03-developer.png` | Ajustes → Desarrollador → «Conecta tu herramienta de IA», fila de Claude Code con la línea verde de skill y subagente instalados |
| `04-zoom.png` | `https://astrallab.dev` al 125 % con el indicador de zoom en la barra de direcciones |

Los ficheros salen en `CARPETA/es/` y `CARPETA/en/` (la ruta que lee `build.mjs`): `01-guardar.png`… son los recortes (≈4:3, para los slides) y `full-01-guardar.png`… la ventana entera.

Densidad: en una pantalla 1× se emula Retina con zoom 2× del shell y de las páginas (3× en Ajustes, para que el texto llene el slide). Se puede cambiar con `STUDIO_CAPTURE_ZOOM`, `STUDIO_CAPTURE_SETTINGS_ZOOM` y `STUDIO_CAPTURE_WINDOW`.

Auditoría de interfaz (`--audit`): el mismo ejemplo y las mismas garantías (`HOME` temporal, almacenes en memoria, puertos libres, solo interfaz en español) con otro guion, `STUDIO_CAPTURE_MODE=ui-audit`. Genera capturas de la ventana entera de cada pantalla principal en tema claro y oscuro, para criticar el diseño antes de cambiarlo:

```bash
scripts/media/capture-astral.sh --audit [SALIDA]     # por defecto <repo>/target/ui-audit
```

Salen en `SALIDA/light/NN-<nombre>.png` y `SALIDA/dark/NN-<nombre>.png`: página de inicio, shell con DevLab abierto con y sin el chat, el espacio de trabajo expandido y con sus grupos contraídos, y cada sección de Ajustes desde arriba más una captura por cada página que haya que desplazar. El tema se cambia con el propio botón de la barra superior, así que no importa la apariencia del sistema (en este modo el script no la exige clara) y la ventana se captura a 1600×1000 lógicos con zoom 1 (`STUDIO_CAPTURE_ZOOM=1.0` por defecto aquí; en una pantalla más pequeña macOS recorta la ventana).

Cómo funciona y qué garantiza:

- Es el ejemplo `apps/desktop/src-tauri/examples/studio_capture.rs`: arranca la app real (frontend Solid y pestañas reales) en el propio proceso y la maneja desde dentro. El clic de «Entrar» es una entrada nativa de confianza, las demás acciones son los eventos y botones de la propia interfaz. Cada captura es `screencapture -l <ventana>`: una sola ventana, sin sombra, al tamaño nativo de la pantalla.
- Un `HOME` temporal (`/tmp/astral-demo`, también `CFFIXED_USER_HOME` para que WebKit no escriba en el real), un `ASTRAL_DEV_DIR` corto, almacén de secretos en memoria y un llavero en memoria para el gestor de contraseñas: no toca tu Astral, su carpeta `Application Support` ni el llavero, y no pide permisos de llavero. La skill se instala bajo ese `HOME` temporal, nunca en tu `~/.claude`.
- DevLab y el servidor de desarrollo de la interfaz arrancan en puertos libres (nunca 4555 ni 1420). Al terminar se borra todo y el script comprueba que `passwords.sqlite`, `devmcp-settings.json`, `projects.json` y los informes de tests de tu carpeta real no cambiaron.
- La ventana de la app (1600×1000 lógicos, tema claro) pasa a primer plano unos 60 s por idioma: WebKit deja de pintar una ventana tapada y la captura saldría con píxeles viejos. Mientras corre, no uses el ratón sobre ella.
- Requisitos: Grabación de pantalla concedida al terminal, apariencia del sistema en claro, red para `astrallab.dev`, `pnpm` y `node`. Con zoom 2× en una pantalla 1× la ventana completa sale de 1600×~1000 píxeles; el texto es el de una Retina, el recorte final del slide se sirve a 2×.
- El contenido es solo de demostración: la cuenta `demo@devlab.test` de DevLab (su contraseña pública de fixture) y la web de Astral.

### Toma de vídeo del día 2 (contraseñas)

```bash
scripts/media/capture-astral.sh --video dia2 [SALIDA.mov]
```

Graba, sin nadie al teclado, una sola toma de unos 40 s (ventana 1600×900, tema claro, español, panel del navegador ampliado con su propio control y UI a 1,5× para que se lea en el móvil; `STUDIO_VIDEO_ZOOM` lo cambia) del flujo del gestor de contraseñas: iniciar sesión en DevLab con el usuario demo, «Guardar», cerrar sesión, rellenar desde la llave de la barra de direcciones y Ajustes → Contraseñas. Por defecto escribe `~/Desktop/ASTRAL_SERIE_0.2.8/dia-2/studio/contrasenas-llavero.mov`. La versión inglesa de la película reutiliza este mismo fichero (solo cambian los rótulos).

- Graba la región de la ventana con `screencapture -v -R`; la ventana debe caber en la pantalla (1920×1080 sirve) y el terminal necesita Grabación de pantalla. Si el sistema está en oscuro, el ejemplo pulsa el propio botón «Modo claro» de la app, y DevLab usa su preferencia `devlab:theme`.
- Con **Accesibilidad** concedida al terminal, el puntero y las teclas son eventos HID reales (`CGEventPost`): se ve el cursor y los clics. Sin ella, el ejemplo lo avisa y usa la entrada nativa del motor (clics y teclas de confianza dentro de la webview, sin cursor visible, y sin `-C`, para que no salga el puntero del dueño). `STUDIO_CAPTURE_INPUT=native` fuerza ese modo.
- El aviso rojo «3» de la campana se apaga con el propio ajuste Demo Mode de la app (preferencia `astral:session:demoMode`), no con datos sembrados. Al final se cierra Ajustes para que la toma acabe en una página clara (la tarjeta final entra con una cortina clara). Hay unos 6 s de login quieto, la escritura a unos 10 caracteres por segundo y 4 s de colchón al final; los tiempos reales salen como líneas `mark` en la salida. Mientras graba, no uses el ratón sobre la ventana.
- Igual que las capturas: `HOME` temporal, llavero en memoria, puertos libres y comprobación de que tu carpeta real no cambió. No se probó en Windows ni Linux (el ejemplo solo corre en macOS).
