# UADP — Canales y reproducción: `uadp:channel`, `playback`, `uadp:schedule_entry` (v3.9)

> Sección §25 de `UADP_Flexibility.md`, en documento propio por tamaño. En español, como §17–§19; nombres de campo y JSON en inglés. Normativa para Astral; un ejemplo trabajado para cualquier otro cliente. Implementación: `packages/uadp-core/src/playback.ts`, `packages/uadp-core/src/types.ts`; tests: `packages/uadp-core/tests/channel.test.ts`; servicio de referencia: `packages/uadp-anime-guide`.

## 0. La tesis, aplicada al vídeo

La tesis de Astral es que un servicio exponga datos estructurados en lugar de HTML y que un agente los presente. Aplicada al vídeo: **un servicio puede ser un canal de televisión publicando un manifest**, sin iframe y sin scraping. Un catálogo con sus filas, una lista de episodios, una guía de emisión, y para cada cosa una declaración de *cómo se ve*.

Esa última declaración es lo que faltaba. `uadp:media_item` existía en el registro desde v0.2 y `crates/prism` lo emite para cualquier página de vídeo (`tests/snapshots/youtube_video.json`: `type: "video"`, `embed_url`, `thumbnail_url`, `release_ts`), pero no tenía esquema en `uadp-core` y el único campo sobre reproducción era `embed_url` — lo que una página declara en `og:video`. Con eso un cliente no distingue un HLS en claro que puede reproducir en su propio `<video>`, de un iframe de proveedor que debe enmarcar, de un título que **solo se puede ver en el servicio de origen**. Ese tercer caso es el que motivó este trabajo (`Astral_Streaming_DRM.md`): Crunchyroll y Netflix. No es un error. "Ver en Crunchyroll" es un resultado correcto y completo del protocolo, y la interfaz debe poder decirlo sin adivinar.

Y una consecuencia pequeña que es barata ahora y cara después: el *picture-in-picture* real es una ventana aparte, siempre encima; una ventana aparte es un webview aparte; entregarle un vídeo en curso significa **recrear el reproductor y buscar la posición que llevaba**. Un ítem reproducible debe poder declarar si esa posición es recuperable, para que el cliente diga "esto se reiniciará" *antes* del clic.

## 1. Dónde está la línea — los mismos cuatro tests

Los cuatro tests de §20.1 admiten cada palabra de este vocabulario, y una que falle cualquiera queda fuera:

| Test | Aquí |
| --- | --- |
| **Nombrable desde la silla del lector** | "Se reproduce aquí", "se abre en un reproductor de YouTube", "se ve en Crunchyroll", "si lo sacas a una ventana, se reinicia". Nada que exija ver el reproductor para entenderlo |
| **Atado a un papel que el cliente ya dibuja** | El botón de *ver* de un ítem, el aviso de PiP, la fila de un catálogo, el hueco de una guía. No "el tercer póster" ni una capa |
| **Ejecutable con los números del cliente** | El cliente decide el reproductor, el CSP, el origen loopback (`embed.rs`), el tamaño. El servicio no manda un `<video>` configurado ni una URL de licencia DRM |
| **Perdible sin pérdida** | Si el cliente ignora todo lo que no sea `watch_on`, el usuario sigue teniendo un enlace a donde ver el ítem. Eso es el suelo (§3.4) |

## 2. El canal — `uadp:channel`

Lo que una tele muestra al cambiar a un canal: un nombre, arte y **rails** — las filas del catálogo, cada una una colección que se obtiene con un `GET` del mismo origen (§18.5).

```json
{
  "uadp_type": "uadp:channel", "uadp_version": "1.0",
  "id": "anime-guide", "ts": 1791830000, "label": "Anime Guide",
  "ext": { "anime_guide": { "source": "AniList" } },
  "name": "Anime Guide",
  "description": "What is airing, what is new this season, and where each title is licensed to stream.",
  "kind": "vod",
  "rails": [
    { "id": "airing", "label": "Airing today", "href": "/uadp/v1/schedule", "node": "schedule", "role": "schedule", "returns": ["uadp:schedule_entry"] },
    { "id": "season/2026-fall", "label": "Fall 2026", "href": "/uadp/v1/season?season=2026-fall", "node": "season", "role": "season", "returns": ["uadp:media_item"] },
    { "id": "search", "label": "Search", "href": "/uadp/v1/search", "role": "search" }
  ],
  "links": [{ "rel": "canonical", "href": "https://anilist.co/search/anime" }]
}
```

| Campo | Obligatorio | Significado | El cliente DEBE | El cliente PUEDE |
| --- | --- | --- | --- | --- |
| `name` | Sí | Nombre del canal | Mostrarlo | — |
| `description` | No | Una línea | — | Ponerla bajo el nombre |
| `kind` | No | `vod` (catálogo que se elige), `live` (emisión a la que se entra, con guía), `hybrid` (emisión con *catch-up*). **Ausente = `vod`** | — | Dibujar `live` como un reproductor con guía debajo |
| `logo_url`, `poster_url`, `backdrop_url` | No | Arte del canal | — | Usarlos en el selector de canales |
| `rails[]` | Sí, ≥ 1 | Las filas. `id` es un slug (`season/2026-fall`), único en el canal; `label` el título de la fila; `href` sigue las reglas de `links[].href` (ruta en el servicio o su propio origen, nunca otro); `node` lo ata al mapa (§18.2); `role` dice *para qué* es la fila; `returns` qué tipos trae | Obtener solo `href` del mismo origen; aplicar `CHANNEL_FLOOR.rails_max` (32) | Precargar la primera fila |
| `rails[].role` | No | `featured`, `continue_watching`, `schedule`, `season`, `catalog`, `search`. Ausente = fila normal | Tratar `continue_watching` como fila que exige token (es del usuario) y `schedule` como una línea de tiempo | Reordenar por rol: *continue watching* primero |
| `playback` | No | La emisión del propio canal, en `live`/`hybrid`. Mismo bloque que §3 | — | — |

**Por qué `rails` y no `links[rel=collection]`.** `links` ya dice "hay más aquí" y un canal *también* lo lleva. Pero una tele necesita saber qué fila es cuál sin leer la etiqueta — cuál va primero, cuál se dibuja como calendario, cuál pide token — y `LinkSchema` es un vocabulario cerrado (§18.4) donde un `role` no tiene sitio sin reabrir §18. `rails[]` es ese vocabulario, en el tipo que lo necesita; `href` y `node` conservan exactamente la semántica de `links`.

**Por qué `kind` es opcional con valor por defecto.** §23.7: una lista cerrada que quiera crecer debe crecer sobre una clave opcional. Un cliente que lea un `kind` que no conoce dibuja un `vod`, que es lo que dibujaría si el servicio no hubiera dicho nada.

**Una colisión de nombre, resuelta.** El registro listaba en la categoría 08 (Chat & Messaging) un `uadp:channel` de Slack/Discord (`workspace_id`, `topic`, `pinned_messages[]`) que ningún código del repositorio ni del universo de referencia emite (`ref/uadp-protocol/services/echo` emite `uadp:conversation` y `uadp:message`). Un `uadp_type` no puede significar dos cosas; "canal" en el sentido de emisión es el sentido primario de la palabra y el que este trabajo necesita. La entrada de mensajería pasa a llamarse **`uadp:chat_channel`** en el registro, sin cambio de campos. Quien lo implemente algún día lo hará con ese nombre.

## 3. La reproducción — `playback`

Un bloque, cerrado (`closed()`, §23), en `uadp:media_item`, en `uadp:channel` (emisión en vivo) y en `uadp:schedule_entry` (dónde ver el hueco cuando llegue). Tres modos y un invariante.

### 3.1 Los tres modos

```json
// stream — el cliente lo reproduce él mismo
{ "mode": "stream", "url": "https://cdn.example.tv/vod/ep1.mpd", "format": "dash",
  "drm": { "systems": ["widevine", "playready"] },
  "watch_on": [{ "url": "https://example.tv/ep1", "name": "Example TV" }] }

// embed — un iframe de un proveedor que el cliente conoce
{ "mode": "embed", "embed_url": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  "provider": "youtube", "playhead": "readable",
  "watch_on": [{ "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "name": "YouTube" }] }

// origin — solo se ve en el servicio de origen. El caso Crunchyroll / Netflix.
{ "mode": "origin", "reason": "licensing",
  "watch_on": [
    { "url": "https://www.crunchyroll.com/watch/G2XU04E88/the-journeys-end", "name": "Crunchyroll" },
    { "url": "https://www.netflix.com/title/81726714", "name": "Netflix" } ] }
```

| Campo | Modo | Obligatorio | Significado |
| --- | --- | --- | --- |
| `mode` | — | **No**. Ausente = `origin` | `stream` \| `embed` \| `origin` |
| `url` | `stream` | Sí en `stream` | Lo que el cliente reproduce: HLS, DASH o archivo. `http(s)` absoluto |
| `format` | `stream` | No | `hls` \| `dash` \| `file`. Ausente: el cliente lo deduce de la URL y del `Content-Type` |
| `drm` | `stream` | No | `{ "systems": [token…] }`. Presente = cifrado. Tokens registrados: `widevine`, `playready`, `fairplay`, `clearkey`; la lista es **abierta** (§3.3) |
| `live` | `stream` | No | Emisión en directo: sin duración, sin buscar más allá del borde |
| `embed_url` | `embed` | Sí en `embed` | Lo que el cliente enmarca |
| `provider` | `embed` | No | Token del proveedor (`youtube`, `vimeo`): decide si se enmarca y con qué dialecto se le habla. Ausente: la tabla de hosts del cliente decide; sin tabla, no se enmarca |
| `playhead` | `embed` | No | `readable` \| `opaque`. Ausente = `opaque`. Véase §3.5 |
| `reason` | `origin` | No | `drm` \| `licensing` \| `no_embed`. Por qué solo en origen, cuando el servicio quiere decirlo |
| `watch_on[]` | **todos** | **Sí, ≥ 1** | Dónde lo ve un humano: `{ url, name }`. El primero es el preferido. Máximo `PLAYBACK_FLOOR.watch_on_max` (8) |

Las dos únicas reglas cruzadas que ambos lectores rechazan: `stream` sin `url` y `embed` sin `embed_url`. Un modo y la URL que necesita son una sola afirmación; un cliente que enmarcase `watch_on[0].url` en su lugar estaría adivinando. Toda otra combinación tiene una lectura (§23.1): `drm` fuera de `stream` o `playhead` fuera de `embed` se ignoran, no invalidan.

### 3.2 El servicio declara, el cliente decide — `resolvePlayback()`

El bloque es la afirmación del servicio. El cliente tiene la suya — `PlaybackCapabilities` — y en cada fila gana la del cliente, porque el servicio no sabe con qué webview habla:

| Capacidad | Qué es | De dónde sale en Astral |
| --- | --- | --- |
| `drm[]` | Sistemas para los que el cliente **ha creado `MediaKeys`**, no para los que meramente obtuvo acceso (`requestMediaKeySystemAccess()` resuelve sin cargar el CDM; `createMediaKeys()` es la prueba — `Astral_Streaming_DRM.md` §2.3) | `apps/desktop/src/lib/drm-capability.ts`. Vacío en todo WKWebView hoy |
| `providers[]` | Proveedores que el cliente puede enmarcar (tiene entrada en `frame-src` y, donde hace falta, un origen http para el *referer*) | La tabla de proveedores de `embed.rs` |
| `playhead_providers[]` | Subconjunto cuyo reproductor sabe leer y restaurar por `postMessage` | Idem |
| `providerFor(url)` | Nombra el proveedor de un `embed_url` sin etiqueta, por host | Idem |

La resolución es pura y da un `ResolvedPlayback`:

| Bloque | Cliente | Resultado |
| --- | --- | --- |
| `stream` sin `drm` | cualquiera | `stream`, `resumable: true` |
| `stream` con `drm` | algún sistema de `drm.systems` está en `caps.drm` | `stream`, `resumable: true` |
| `stream` con `drm` | ninguno | `origin`, `reason: "drm"`, `downgraded: true` — **nunca un rectángulo negro** |
| `embed` | `provider` (declarado o por `providerFor`) está en `caps.providers` | `embed`; `resumable` = `playhead === "readable"` **y** `provider ∈ caps.playhead_providers` |
| `embed` | proveedor desconocido o sin tabla | `origin`, `reason: "no_embed"`, `downgraded: true` |
| `origin`, o `mode` ausente | cualquiera | `origin`, `downgraded: false`, `reason` del servicio si lo dio |

`downgraded` es para la frase de la interfaz: "este vídeo necesita un módulo DRM que Astral no tiene; míralo en Example TV" es distinto de "este título se ve en Crunchyroll", y el cliente debe poder decir cada una.

### 3.3 Por qué `drm.systems` y `provider` son tokens abiertos y no listas cerradas

Dos razones, y las dos son de §23. Primera: la autoridad es el sondeo del cliente, y un token que el cliente no reconoce simplemente *no coincide* — el ítem cae al suelo, que es exactamente el resultado correcto para un CDM o un proveedor que este cliente no tiene. Una lista cerrada añadiría un día de bandera por cada sistema nuevo sin añadir seguridad. Segunda: `readBlock` no puede leer más allá de una palabra desconocida **dentro de un array** (una lista de palabras es la única forma que deja en paz, `compat.ts`); una lista cerrada en `drm.systems` haría que un sistema nuevo costase el bloque entero. Un token es `^[a-z0-9][a-z0-9_-]*$`, corto, sin puntos: `widevine`, no `com.widevine.alpha` — el id EME es cosa del sondeo, no del protocolo.

### 3.4 El suelo — `watch_on`

Todo bloque, en todo modo, lleva al menos una página humana donde ver el ítem. Es el invariante que hace el resto seguro: un `mode` que el cliente no conoce (§23.7 lo convierte en ausente → `origin`), un `drm` que no puede descifrar, un `provider` sin tabla — todos terminan en "Ver en X", que es lo que §23 pide a todo vocabulario: una clave o una palabra desconocida cuesta esa palabra, nunca el objeto. `watch_on[].url` es `http(s)` absoluto; otro esquema (`crunchyroll://`, `javascript:`) no valida. Un `href` de otro origen se muestra como enlace saliente y no se obtiene por iniciativa propia (§18.5); un cliente **no enmarca** nunca `watch_on`.

### 3.5 La posición — `playhead` y el PiP

Para `stream` la posición es del cliente (`<video>.currentTime`) y siempre se puede recuperar. Para `origin` no hay reproductor aquí. Para `embed` depende de dos cosas que ninguna de las dos partes puede afirmar sola: que el reproductor del proveedor exponga su posición por `postMessage` (YouTube IFrame Player API, Vimeo Player.js) — lo dice el servicio con `playhead: "readable"` — y que este cliente hable ese dialecto — lo dice `caps.playhead_providers`. Solo cuando ambas coinciden `resumable` es `true` y el cliente promete que sacar el vídeo a una ventana continuará donde iba. En cualquier otro caso la interfaz dice **antes del clic** "al sacarlo se reiniciará". Ausente = `opaque`: el valor honesto para un reproductor que nadie ha descrito.

### 3.6 El puente con lo que prism ya emite

`crates/prism` no cambia (es de otro agente, y lee lo que una página declara, no lo que este documento quisiera). Un `uadp:media_item` con solo `embed_url` y un `links[rel=canonical]` lo eleva el cliente con `playbackFromLegacy()` a `{ mode: "embed", embed_url, watch_on: [{ url: canonical, name: host }] }` sin `provider` (lo decide la tabla de hosts del cliente) y sin `playhead` (prism no puede saberlo; `opaque`). `playbackOf(item)` devuelve el bloque publicado cuando existe y el elevado si no: la afirmación del servicio gana siempre sobre el campo de prism.

### 3.7 Lo que queda fuera, y por qué

| Ausente | Motivo |
| --- | --- |
| URL de licencia DRM, cabeceras, tokens de reproducción | El intercambio de licencia es entre el reproductor y el titular; un campo aquí sería una promesa que este cliente no puede cumplir en las plataformas en que se distribuye (`Astral_Streaming_DRM.md`). Cuando un acuerdo exista, es una versión nueva, no un campo abierto |
| Un `uadp_type` distinto por modo (`uadp:stream`, `uadp:embed`) | Es *un* ítem con *una* forma de verse; tres tipos obligarían a tres tarjetas para el mismo póster |
| Posición en segundos dentro de `playback` | Es del usuario, no del ítem: va en `progress` de `uadp:media_item` y exige token |
| Región, restricciones geográficas | Sin caso de uso hoy; `watch_on` ya puede listar varias páginas y el servicio elige el orden |
| `mode: "download"` | Lo que §24.3 llama *write-through* al revés: un archivo en disco es una acción con confirmación, no un modo de ver |

## 4. La guía — `uadp:schedule_entry`

Un hueco de la guía: una emisión a una hora. "El episodio 3 sale a las 21:00 en Crunchyroll".

```json
{
  "uadp_type": "uadp:schedule_entry", "uadp_version": "1.0",
  "id": "anilist:195516/airing/3", "ts": 1792159200,
  "label": "The Apothecary Diaries Season 3 — Episode 3", "ext": { "anime_guide": { "anilist_id": 195516, "episode": 3 } },
  "start_ts": 1792159200, "end_ts": 1792160640,
  "title": "The Apothecary Diaries Season 3", "episode_number": 3,
  "item_id": "anilist:195516", "channel_id": "anime-guide",
  "links": [{ "rel": "item", "href": "/uadp/v1/series/195516", "id": "anilist:195516" }],
  "playback": { "mode": "origin", "reason": "licensing", "watch_on": [{ "url": "https://www.crunchyroll.com/series/G3KHEVDJ7/the-apothecary-diaries", "name": "Crunchyroll" }] }
}
```

| Campo | Obligatorio | Significado |
| --- | --- | --- |
| `start_ts` | Sí | Hora de emisión. **`ts` del objeto base = `start_ts`**: el evento primario, para que un cliente que no conozca el tipo lo ordene bien. El esquema lo exige |
| `end_ts` | No | Fin, cuando se sabe. Un servicio bajo demanda con calendario sabe cuándo *sale* un episodio y no cuándo "termina" |
| `title` | Sí | Qué se emite |
| `item_id`, `channel_id` | No | El `uadp:media_item` que este hueco reproduce y el `uadp:channel` al que pertenece, en el mismo servicio |
| `episode_number`, `thumbnail_url` | No | — |
| `playback` | No | Dónde verlo cuando llegue la hora. Ausente: solo información |

Un canal `live` lleva una fila con `role: "schedule"` que devuelve estas entradas, y el cliente dibuja la línea de tiempo con *ahora* marcado. Un canal `vod` con calendario (el anime de temporada) devuelve lo mismo con `playback` en `origin`.

## 5. El ítem — `uadp:media_item`, ahora con esquema

Lo que el registro listaba desde v0.2 más lo que una tele necesita, en `UadpMediaItemSchema`:

- `type`: `video` \| `movie` \| `episode` \| `series` \| `season` \| `track` \| `podcast` \| `game`. Los contenedores (`series`, `season`) son el mismo tipo: un catálogo es *un* tipo y no tres, y sus hijos se alcanzan por `links[rel=collection]`. `type` es obligatorio y una palabra nueva rompe el objeto que la usa (§23.7): correcto, porque un cliente no puede dibujar una clase de cosa para la que no tiene tarjeta, y la fila del registro es donde se añade.
- `series { id, title }`, `season_number`, `episode_number` en una hoja; `episodes_total`, `seasons_total` en un contenedor.
- `poster_url` (vertical, para `poster_grid`) y `backdrop_url` (ancho, detrás del detalle), además de `thumbnail_url`.
- `progress { position_s, ts }`: lo que *este usuario* ha visto. Solo a un agente autenticado, nunca en un catálogo público.
- `embed_url`: se conserva como el campo de prism (§3.6).
- `playback`: §3.

Todo lo que prism emite hoy valida sin cambios (`channel.test.ts`, primer test).

## 6. El suelo — `PLAYBACK_FLOOR`, `CHANNEL_FLOOR`

| Constante | Valor | Aplica a |
| --- | --- | --- |
| `PLAYBACK_FLOOR.watch_on_max` | 8 | Páginas por bloque |
| `PLAYBACK_FLOOR.drm_systems_max` | 8 | Sistemas por `drm` |
| `PLAYBACK_FLOOR.url_chars_max` / `name_chars_max` / `token_chars_max` | 2048 / 64 / 32 | Longitudes |
| `CHANNEL_FLOOR.rails_max` | 32 | Filas por canal |
| `CHANNEL_FLOOR.rail_id_chars_max` / `rail_label_chars_max` | 64 / 120 | Longitudes |

Un cliente PUEDE ser más estricto; NO PUEDE ser más laxo.

## 7. Degradación

§23 aplica a cada bloque de este documento: una clave desconocida se descarta y se registra, una palabra desconocida sobre una clave opcional cuesta la palabra. Lo que eso significa aquí, fila por fila:

| Llega | Un cliente de hoy ve |
| --- | --- |
| `mode: "multicast"` (un cuarto modo) | `mode` ausente → `origin` → "Ver en X". El ítem sobrevive |
| `drm.systems: ["nextgen-cdm"]` | Token válido que no coincide con nada → `origin`, `reason: "drm"`, `downgraded` |
| `provider: "dailymotion"` sin tabla | `origin`, `reason: "no_embed"`, `downgraded` |
| `playhead: "partial"` | `playhead` ausente → `opaque` → "se reiniciará" |
| `rails[].role: "binge"` | Fila normal, sin rol |
| `kind: "radio"` | `vod` |
| `playback.license_url` (clave futura) | Descartada, registrada, el bloque sigue |
| `stream` sin `url`, `embed` sin `embed_url`, `watch_on: []`, una URL `javascript:` | **Falla el bloque** `playback`; el ítem se muestra sin botón de ver. No se adivina un destino |
| Un `uadp:media_item` con `type` desconocido | Falla el objeto (§5). El registro es donde se añade la palabra |

Lo que el cliente nunca hace: enmarcar un `watch_on`, reproducir un `stream` con `drm` sin haber creado `MediaKeys`, prometer continuidad en PiP sin que ambas partes la hayan afirmado.

## 8. La implementación de referencia

- `packages/uadp-core/src/playback.ts`: `PlaybackSchema` (`closed()`, con las dos reglas cruzadas), `WatchOnSchema`, `DrmSchema`, `resolvePlayback()`, `playbackFromLegacy()`, `playbackOf()`, `PLAYBACK_FLOOR`, `DRM_SYSTEMS`.
- `packages/uadp-core/src/types.ts`: `UadpMediaItemSchema`, `UadpChannelSchema` (ids de rail únicos), `UadpScheduleEntrySchema` (`ts === start_ts`, `end_ts ≥ start_ts`), `CHANNEL_FLOOR`.
- `packages/uadp-core/tests/channel.test.ts`: cada fila de §3.2 y §7, el puente con el snapshot real de prism, y que un servicio no puede colar un esquema que ejecute.
- `packages/uadp-anime-guide`: el primer canal real. Un servicio UADP (manifest, navegación, cursores, 503 con `Retry-After` cuando AniList limita) que publica `uadp:channel`, `uadp:media_item` (`series`, `episode`) y `uadp:schedule_entry`, todos en `origin` con `reason: "licensing"`, con `watch_on` solo hacia distribuidores con licencia (`src/licensed.ts`) y `derived.by: "service"` apuntando a la página de AniList. Por qué es un servicio y no un adaptador YAML: su `README.md`.
- Lo que falta y está anotado en `TASKS.md`: el componente de `uadp-renderer` para `uadp:channel` / `poster_grid` que llame a `resolvePlayback()`, y el sondeo DRM hasta `createMediaKeys()`.
