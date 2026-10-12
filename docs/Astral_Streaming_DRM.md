# Por qué Crunchyroll y Netflix no se reproducen dentro de Astral

> Documento de restricción. Existe para que nadie vuelva a litigar esto dentro de seis meses y para que el razonamiento sea inspeccionable en lugar de recordado. Cada afirmación lleva una etiqueta: **[medido]** — lo comprobamos en esta máquina o contra el servicio real, con la fecha; **[documentado]** — lo dice la documentación del fabricante o del servicio, con la fuente; **[inferido]** — se sigue de lo anterior y de cómo está construido Astral.
>
> Fecha de redacción: 2026-10-12. Plataforma de referencia: macOS 27, Tauri 2.x sobre WKWebView.

## 1. Resumen en una frase

Astral no puede reproducir Crunchyroll ni Netflix dentro de la aplicación por **dos razones independientes**, cualquiera de las cuales bastaría sola: el módulo de descifrado que exige su vídeo (Widevine) no existe en el webview del sistema que Tauri usa, y ninguno de los dos servicios ofrece una vía documentada de reproducción a terceros. La primera es técnica y no tiene solución desde nuestro lado. La segunda es comercial: **es una puerta a la que se puede llamar, no un muro**.

Lo que Astral sí puede hacer, y hace, es ser una guía: saber qué existe, cuándo se emite y dónde está licenciado, y mandar al usuario allí (`packages/uadp-anime-guide`, `docs/UADP_Channel.md`).

## 2. El mecanismo: Widevine y el CDM

### 2.1 Qué es

Los dos servicios entregan vídeo cifrado. Para reproducirlo, el navegador necesita un **CDM** (*Content Decryption Module*), un binario cerrado que recibe las claves del titular de los derechos y descifra dentro de un entorno que la página no puede inspeccionar. La API web que conecta un reproductor con el CDM es **EME** (*Encrypted Media Extensions*, W3C). Los CDM relevantes son tres:

| CDM | Sistema de claves EME | De quién es | Dónde está |
| --- | --- | --- | --- |
| Widevine | `com.widevine.alpha` | Google | Dentro de Chrome / Chromium con licencia, Firefox (descargado de Google), Android, Chromecast y Smart TVs |
| PlayReady | `com.microsoft.playready` | Microsoft | Edge en Windows, Xbox |
| FairPlay | `com.apple.fps` (`com.apple.fps.1_0`) | Apple | Safari y WKWebView en plataformas Apple |

**[documentado]** Widevine no forma parte de macOS. Se distribuye como componente de Chrome (y de los navegadores que Google licencia). Apple ofrece únicamente FairPlay en sus plataformas. Fuente: Google Widevine *Supported Platforms*; Apple *FairPlay Streaming Programming Guide*.

### 2.2 El webview que Tauri usa

Tauri no incluye un motor de navegador: usa el del sistema operativo. **[documentado]** (Tauri 2 *Architecture / Webview versions*):

| Plataforma | Webview | CDM disponible |
| --- | --- | --- |
| macOS, iOS | WKWebView (WebKit de Apple) | Solo FairPlay |
| Windows | WebView2 (Chromium de Microsoft Edge) | Widevine y PlayReady, con matices (§2.4) |
| Linux | WebKitGTK | Ninguno en la práctica |
| Android | Android System WebView (Chromium) | Widevine |

Así que en macOS, la plataforma de desarrollo y la primera de referencia, no hay Widevine por ningún sitio al que Astral pueda llegar.

### 2.3 El detalle que importa: `createMediaKeys()`, no `requestMediaKeySystemAccess()`

Es fácil sondear mal esta capacidad y creer que existe cuando no existe. La secuencia EME tiene dos pasos:

1. `navigator.requestMediaKeySystemAccess('com.widevine.alpha', configs)` — pregunta al navegador si *conoce* el sistema de claves y si alguna configuración es aceptable. Devuelve un objeto `MediaKeySystemAccess`.
2. `access.createMediaKeys()` — **carga de verdad el CDM** y lo inicializa.

**[documentado]** La especificación EME permite que el paso 1 resuelva sin que el CDM esté cargado; la carga ocurre en el paso 2, y es en el paso 2 donde falla si el binario no está, no se puede verificar o el sandbox lo rechaza. **[inferido]** Un sondeo que se detiene en el paso 1 puede responder "sí" en un webview que luego muestra un rectángulo negro. Por eso el sondeo de capacidad del cliente (`apps/desktop/src/lib/drm-capability.ts`, en construcción en paralelo) debe llegar hasta `createMediaKeys()` y reportar solo los sistemas para los que *eso* tuvo éxito, y por eso `PlaybackCapabilities.drm` en `packages/uadp-core/src/playback.ts` se define como "sistemas para los que este cliente ha **creado** `MediaKeys`, no para los que meramente obtuvo acceso".

**[inferido]** En una aplicación macOS firmada con *hardened runtime* hay un segundo bloqueo independiente: la validación de bibliotecas (*library validation*) impide cargar un binario que no esté firmado por el mismo equipo o por Apple. Aunque un CDM de Google estuviera en disco, el proceso no podría cargarlo sin desactivar esa protección, lo que a su vez compromete la notarización. No es una vía.

**Lo que no hemos medido.** No hemos ejecutado el sondeo completo dentro del binario empaquetado de Astral; ese es el trabajo de `drm-capability.ts`. Lo que afirma este documento sobre WKWebView se sostiene en la documentación de Apple y de Widevine, no en una medición propia, y queda marcado así. Cuando el sondeo exista, su resultado en cada plataforma debe anotarse aquí con fecha.

### 2.4 Y en Windows y Android

**[documentado]** WebView2 incluye Widevine y PlayReady, pero el vídeo de los grandes servicios exige *security level* L1 / SL3000 (descifrado en hardware) para resoluciones altas, y las políticas de cada servicio deciden qué nivel aceptan de un cliente que no es un navegador conocido. **[inferido]** Que el CDM exista no significa que Netflix entregue una licencia a un `User-Agent` de WebView2 dentro de una app de terceros; véase §3. Esta vía no se ha medido y no debe darse por buena sin medirla.

## 3. La razón independiente: no hay vía autorizada de reproducción

Aunque el CDM existiera en todas las plataformas, seguiría faltando la otra mitad.

### 3.1 Crunchyroll

**[documentado]** Crunchyroll **no publica ninguna API oficial ni documentada**. Todo lo que circula (los "clientes" y "APIs" de Crunchyroll en repositorios públicos) es ingeniería inversa de su aplicación Android, requiere las credenciales del propio usuario y viola sus condiciones de uso. **[inferido]** Un cliente construido sobre eso es frágil (se rompe con cada despliegue de Crunchyroll), expone la cuenta del usuario a un riesgo que no es el nuestro de asumir, y no es algo que Astral pueda publicar.

**Pero la incrustación por terceros no está categóricamente prohibida.** MyAnimeList llegó a incrustar más de 20 000 episodios de Crunchyroll en sus páginas bajo un **acuerdo de licencia** entre ambas compañías. Es decir: Crunchyroll sí ha permitido que un tercero reproduzca su catálogo, cuando ese tercero firmó un acuerdo. **[inferido]** El bloqueo para Astral es por tanto **comercial, no técnico**: no hay API porque no hay acuerdo, y un acuerdo es algo que se puede negociar. Si algún día existe, el protocolo ya tiene el hueco (`playback.mode: "embed"` con `provider: "crunchyroll"`, o `stream` con `drm`), y la parte del cliente que haría falta es la misma tabla de proveedores que hoy conoce YouTube.

**[medido]** El repositorio que el usuario señaló como referencia (`siwachs/Crunchyroll-Anime-Streaming`) no es un cliente de Crunchyroll: es un clon *inspirado* en Crunchyroll que sirve contenido transcodificado desde su propio *bucket*. No demuestra nada sobre reproducir Crunchyroll.

### 3.2 Netflix

**[documentado]** Netflix no ofrece API de reproducción ni de incrustación a terceros (su programa de API pública cerró en 2014). Sus condiciones de uso prohíben el acceso automatizado y el uso del servicio fuera de los clientes que Netflix controla; el servicio además exige niveles de seguridad del CDM y certificación de dispositivo (*Netflix Ready Device*). **[inferido]** No hay puerta a la que llamar al nivel de Astral; Netflix negocia con fabricantes de dispositivos, no con aplicaciones.

### 3.3 Qué cambia y qué no

| | Crunchyroll | Netflix |
| --- | --- | --- |
| CDM en WKWebView | No (Widevine ausente) | No (Widevine ausente) |
| API de reproducción documentada | No existe | No existe |
| Incrustación por terceros | Posible **con acuerdo de licencia** (precedente: MyAnimeList) | No para aplicaciones |
| Lo que Astral hace hoy | Guía + enlace profundo a la página del episodio | Guía + enlace profundo al título |
| Lo que desbloquearía reproducción | Un acuerdo comercial, y luego el CDM o un reproductor incrustable suyo | Nada a nuestro alcance |

## 4. Lo que esto decide en el protocolo

Estas restricciones son la razón de que `playback` tenga **tres modos y no dos** (`UADP_Channel.md` §3):

- `stream` para lo que Astral puede reproducir en su propio `<video>` (HLS/DASH/archivo en claro; con `drm` declarado, solo si el sondeo creó `MediaKeys` para alguno de los sistemas).
- `embed` para lo que un proveedor deja incrustar (YouTube, Vimeo), y solo para proveedores que el cliente conoce.
- `origin` para lo que **solo se ve en el servicio de origen**. Es un resultado correcto del protocolo, no un error: la interfaz dice "Ver en Crunchyroll" sin adivinar, y el canal de anime lo emite así para cada título.

Y de que un ítem con `drm` que este cliente no puede descifrar **degrade a `origin`** en lugar de mostrar un rectángulo negro: la decisión se toma antes de crear el reproductor, con `resolvePlayback()`, y el usuario ve un enlace y una frase, no un fallo.

## 5. Qué habría que medir para reabrir esto

Si alguien quiere reabrir la cuestión, estos son los experimentos que cambiarían una fila de la tabla, y ninguno de ellos es "probar otra librería de scraping":

1. Ejecutar el sondeo de `drm-capability.ts` hasta `createMediaKeys()` en el binario firmado de cada plataforma y anotar aquí el resultado con fecha.
2. Obtener por escrito de Crunchyroll las condiciones de un acuerdo de incrustación o de API para terceros.
3. En Windows, medir si un título con licencia entrega su licencia a WebView2 dentro de una app firmada, con el acuerdo anterior en la mano.

Hasta entonces, la guía es la respuesta honesta, y es una respuesta útil.
