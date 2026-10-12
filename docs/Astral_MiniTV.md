# El Mini TV — una ventana en la que el vídeo se queda

> Documento de arquitectura e implementación. Cubre la ventana flotante del canvas, el reproductor, la ventana *picture-in-picture* aparte, el árbitro de reproducción en Rust y el origen loopback que enmarca los *embeds*. En español, como el resto de `docs/`; nombres de tipos, campos, comandos y eventos en inglés, porque son los identificadores reales del código.
>
> **Protocolo:** `docs/UADP_Channel.md` define `uadp:channel` y el bloque `playback` que decide *qué* se puede reproducir. Este documento es el lado del cliente: *cómo* se reproduce. **Restricciones de DRM:** `docs/Astral_Streaming_DRM.md` explica por qué Crunchyroll y Netflix no se reproducen dentro de Astral; aquí no se repite, se referencia.
>
> Cada afirmación empírica lleva etiqueta, como en `Astral_Streaming_DRM.md`: **[medido]** — comprobado en esta máquina o contra el servicio real; **[documentado]** — lo dice la especificación o el fabricante; **[inferido]** — se sigue de lo anterior.
>
> Fecha de redacción: 2026-10-12. Plataforma de referencia: macOS 27, Tauri 2.x sobre WKWebView.
>
> **Implementación.** Ventana: `apps/desktop/src/components/canvas/MiniTv.tsx`, `src/store/minitv.ts`, `src/lib/minitv-geometry.ts`, `src/lib/minitv-source.ts`, `src/lib/minitv-player-contract.ts`. Reproductor: `apps/desktop/src/components/video/`. Ventana PiP: `apps/desktop/src/pip/`, `src/lib/playback-handoff.ts`, `src/lib/minitv-popout.ts`. Rust: `apps/desktop/src-tauri/src/pip.rs`, `src-tauri/src/embed.rs`, `crates/prism/src/video.rs`.

---

## 1. La promesa, y de dónde sale todo lo demás

El Mini TV hace una sola promesa: **el vídeo sigue sonando mientras usas Astral**. Abres un panel, cierras otro, ordenas tres en cuadrícula, cambias a la barra lateral del espacio de trabajo — y el vídeo no se entera.

Casi todo lo raro de este subsistema se deduce de esa frase. Un `<video>` que se destruye y se vuelve a crear empieza de cero; un `<video>` que cambia de padre en el DOM también. Así que la posición y el tamaño del marco **no pueden ser estructurales**: son `left`/`top`/`width`/`height` sobre un elemento que ya existe. Mover el Mini TV nunca lo mueve en el DOM, ni siquiera a pantalla completa, ni siquiera a través de un `<Portal>`.

De ahí sale el invariante que `store/minitv.ts` existe para proteger:

> **`minitvChannel` es la única señal por encima del reproductor.** `MiniTv.tsx` tiene exactamente un `<Show>` estructural y su condición es esa señal. El elemento se crea cuando empieza un vídeo y se destruye cuando se cierra, y en ningún otro momento.

Eso hay que escribirlo como invariante y no dejarlo como propiedad del código actual, porque está a un `import` de romperse por accidente. En el momento en que algo por encima del reproductor lea `dataStore.panels`, la llegada de un panel vuelve a ejecutar el componente, se recrea un `<video>` y una película de dos horas se reinicia. `store/minitv.test.ts` cuenta los montajes a través de cien mutaciones de paneles exactamente por eso, y `components/canvas/minitv-structure.test.ts` lee el `.tsx` como texto para comprobar que el reproductor sigue colgando de esa señal — una prueba de reactividad no puede ver una edición estructural.

Las tres regresiones concretas que ese test vigila son todas de una línea y parecen inofensivas en revisión: envolver el marco en un `<Show when={!workspaceOpen()}>` para quitarlo de en medio de una barra lateral; mover el montaje dentro de `Canvas` para tenerlo "con las otras cosas del canvas"; dibujar la pantalla completa a través de un `<Portal>` para escapar de un `overflow: hidden`.

---

## 2. Las cuatro superficies

| Superficie | Quién es | Qué posee | Qué no posee |
| --- | --- | --- | --- |
| `components/canvas/MiniTv.tsx` | La ventana flotante dentro del canvas | Un rectángulo, una esquina, un tamaño, un z-index | Nada de reproducción |
| `components/video/MiniTvPlayer.tsx` | El reproductor | `<video>`, el iframe, hls.js, la barra de controles, los atajos de teclado, todos los estados de error | Ninguna posición |
| `src/pip/` | La ventana PiP aparte, sin bordes, siempre encima | Un segundo webview, y por tanto un segundo `<video>` | La decisión de quién suena |
| `src-tauri/src/pip.rs` | El árbitro | Quién puede reproducir | Qué se reproduce (el *handoff* es opaco para él) |

Lo único en lo que las cuatro tienen que estar de acuerdo vive en `src/lib/minitv-player-contract.ts`, y nada más. La ventana no importa las interioridades del reproductor, el reproductor no importa el store de la ventana, y la ventana PiP no importa ninguno de los dos.

### 2.1 Un contrato, una declaración por tipo

Esto costó un error que merece quedar escrito, porque es el tipo de error que un compilador *debería* haber cazado y no cazó.

Las tres superficies se escribieron en paralelo y cada una declaró su propio `MiniTvSource` y su propio `MiniTvPlayerProps`. El contrato de la ventana reflejaba (`MIRROR`) los tipos del reproductor campo a campo, porque un `import type` de un módulo que todavía no existe rompe `tsc`. Y la ventana recogía el componente con `import.meta.glob` más **un** `as`:

```ts
const module = (await PLAYER_MODULES[playerPath]!()) as {
  default: Component<MiniTvPlayerProps>;
};
```

**[medido]** Con ese `as` puesto y los dos contratos genuinamente incompatibles, `npx tsc --noEmit -p apps/desktop` daba **cero errores**. Afirmar los mismos dos tipos a través de un `import` *estático* da:

```
error TS2719: Two different types with this name exist, but they are unrelated.
  Types of property 'source' are incompatible.
    Type '"embed"' is not assignable to type '"file"'.
```

Lo único que había entre una rotura silenciosa en ejecución y un error de compilación era la palabra `as`.

Hoy el contrato **reexporta** en lugar de reflejar, y la ventana hace un `import('../video')` dentro de `lazy` — especificador estático dentro de importación dinámica, así que el *code-splitting* se conserva (el reproductor y hls.js se quedan fuera del *chunk* principal) y el compilador comprueba los props de verdad. **No queda ningún `as` en `MiniTv.tsx`.** Verificado metiendo un prop inexistente a mano y viendo fallar la compilación.

Dos consecuencias que no son obvias:

- **Los reexports son `export type`**, que se borra en compilación. Importa: `store/minitv.ts` importa el contrato *de forma eager* y el reproductor se carga *lazy*; una arista de ejecución desde el contrato al componente desharía el *code-splitting* sin que nadie se diera cuenta. La única importación de ejecución es `sameSource`, desde `components/video/source.ts`, que no importa nada.
- **El coste del espejo se pagó mientras duró.** El tipo de error reflejado declaraba `message: string`; el real, `MiniTvPlayerError`, lleva **`messageKey`** — una clave de i18n — más `detail`, `retryable` y `fatal`. Una ventana construida contra el espejo habría resuelto la frase en el momento de lanzarla y la habría congelado en el idioma que estuviera activo. La unificación estructural de TypeScript no caza eso: `{ message: string }` y `{ messageKey: string }` son dos tipos válidos que describen objetos distintos.

### 2.2 Los dos ejes que chocaron en una palabra

Esto va a intentar volver. Hay **dos ejes ortogonales** y las dos ramas llamaron `presentation` al suyo:

| Eje | Tipo | Valores | De quién es | Qué significa |
| --- | --- | --- | --- | --- |
| Densidad | `MiniTvPresentation` | `full`, `compact`, `bare` | Del reproductor | **Cuántos controles caben** |
| Localización | `MiniTvSurface` | `inline`, `native-pip`, `pip-window` | De la ventana | **Dónde salen los píxeles** |

Una palabra para dos cosas sin relación es una mala lectura esperando a ocurrir, y la cabecera del contrato los pone uno al lado del otro por eso.

Quién decide la densidad también es deliberado: **la ventana**, que la entrega ya calculada. Es el lado correcto, porque la ventana es la que cambia el ancho y sabe la respuesta antes de que el *resize* haya pintado; un reproductor que se midiera a sí mismo mostraría el juego completo de controles durante un fotograma en cada arrastre de una esquina. `bare` se usa cuando el canvas aprieta el marco por debajo de `MINITV_MIN_WIDTH` (256), donde incluso la barra compacta se corta.

`native-pip` merece su propia nota, porque es la que se dibuja mal con más facilidad: el sistema ha levantado **nuestro propio** `<video>` a una ventana suya. El elemento sigue en nuestro documento y sigue siendo nuestro; solo se movieron los píxeles. Así que la ventana **no debe desmontarlo ni ocultarlo** — `display: none`, `visibility: hidden` y desconectar el subárbol pueden terminar el PiP en WebKit, y terminarlo es precisamente el fallo del que esto es el respaldo. Redimensionar sí es seguro: una vez levantado el elemento, su caja de maquetación no es lo que se está dibujando.

### 2.3 Identidad, y por qué no es un campo

`MiniTvChannel` es un sobre de dos campos:

```ts
export interface MiniTvChannel {
  source: MiniTvSource;
  pageUrl?: string | undefined;
}
```

Existe por un solo campo. `EmbedSource` lleva un *slug* de proveedor y un id de vídeo y **ninguna URL**, porque el reproductor construye la URL él mismo con la tabla de proveedores (§4). Así que no hay otro sitio donde guardar la página de la que vino el enlace, y todos los estados en los que el reproductor puede fallar necesitan una salida que no sea "no pasa nada": "ábrelo donde vive de verdad" es la única que existe siempre. La ventana la dibuja en su estado de error, en su estado sin reproductor y en su estado demasiado-pequeño.

La identidad se **deriva**, con `sameMiniTvSource` (que es el `sameSource` del reproductor): proveedor más id de vídeo para un `embed`, la URL para lo demás. Hubo un `id: string` sintético en cada fuente y se quitó, porque un id que viaja al lado de los campos que lo determinan es una cosa más que puede contradecirlos, y el reproductor ya tenía que responder la misma pregunta para decidir si un cambio de prop significaba "recargar".

Para qué sirve: volver a abrir el vídeo **que ya está sonando** no debe hacer absolutamente nada. `minitvChannel` es la señal de la que pende la existencia del reproductor, y escribir en ella un valor igual-pero-nuevo lo destruiría y lo reconstruiría. Quien pulsara "Ver en el Mini TV" dos veces vería su película reiniciarse, que es la versión más pequeña posible del error que todo este diseño existe para evitar.

Nota: `hls` y `file` sobre una misma URL son fuentes **distintas** a propósito. Son rutas de reproducción distintas, y pasar de una a otra es una recarga.

### 2.4 Tirar en lugar de empujar, y lo que eso cuesta

El reproductor expone la reproducción **por lectura**: `onReady` entrega un `MiniTvPlayerApi` con un `snapshot()` **sincrónico**. Sincrónico por contrato y no por casualidad: es lo que la ruta de *pop-out* captura en el instante del clic, y cualquier `await` dentro dejaría al usuario buscar entre dos de las lecturas, produciendo una posición que nunca existió.

No hay empuje y no hay temporizador. `minitv-structure.test.ts` afirma que `setInterval` no aparece en ninguna parte, porque un tic aquí significaría una escritura en el store por segundo para un número que nadie lee.

**El coste hay que decirlo claro, y está anotado en `rememberMiniTvPlayback`:** si la ventana PiP muere sin decir nada, lo mejor desde lo que esta ventana puede reanudar es la última captura que le tocó tomar — el momento en que la reproducción *se fue* — no donde la ventana PiP había llegado. `playback:granted` de Rust lleva solo un propietario, sin posición, así que eso es todo lo que hay disponible. Es una reanudación peor que la que daría un empuje, y muy mejor que el silencio.

---

## 3. El árbitro de reproducción

### 3.1 Por qué arbitra Rust

Tres superficies pueden mostrar el mismo vídeo: esta ventana, el PiP nativo del sistema y la ventana Tauri aparte siempre encima. La última es **un segundo webview con un segundo `<video>`**, y dos webviews no pueden confiar en ponerse de acuerdo entre ellos sobre cuál está sonando: no comparten memoria, no comparten reloj de eventos, y cada uno puede morirse sin avisar al otro. Un acuerdo entre pares necesita un árbitro o una elección, y aquí ya hay un proceso que está por encima de los dos.

Así que Rust tiene el propietario canónico — `Main` / `Pip` / `None` — en `Referee`, dentro de `pip.rs`. El trabajo del store es ser **un perdedor obediente y un ganador dispuesto**.

### 3.2 La máquina de estados

Tres estados, `Main` / `Pip` / `None`, y un solo camino entre los dos primeros.
El caso interesante es el relevo, porque es el que tiene dos pasos:

```
estado: Main es propietario.   La ventana PiP quiere reproducir.

1.  Pip   → playback_claim { surface: "pip" }
    Rust  → Claim::AwaitingYield { from: Main, generation: N }
            (y emite `playback:yield` { to: "pip", generation: N } A MAIN)

    La propiedad sigue siendo de Main. Nadie ha cambiado todavia.

2.  Main  recibe `playback:yield`, guarda N,
          desmonta su reproductor y hace `await api.teardown()`
    Main  → playback_yielded { surface: "main", generation: N }
    Rust  → Yielded::Transferred(Pip)
            (y emite `playback:granted` { owner: "pip" } A PIP)

    Ahora si. Un solo <video> ha sonado en todo momento.
```

Si el paso 2 no llega nunca, §3.5. Si llega con una generación vieja, §3.4.

Un `claim` nunca toma la reproducción de quien la tiene. Devuelve una de dos respuestas y **la respuesta obliga a quien llama**:

| Respuesta | Qué significa | Qué debe hacer quien llama |
| --- | --- | --- |
| `Claim::Granted` | Nadie la tenía, o el que la tenía ya no está | Reproducir |
| `Claim::AwaitingYield { from, generation }` | La tiene otro y se le ha pedido que pare | Esperar `playback:granted`, que puede no llegar |

### 3.3 Por qué la transferencia solo se completa cuando el perdedor confirma

Esta es la parte caro-de-aprender. La propiedad **no** cambia cuando se pide el relevo; cambia cuando el perdedor dice que ha parado.

Confirmar antes de tiempo es exactamente cómo se consiguen **dos flujos de audio sobre un mismo vídeo**. El elemento no se puede mover entre webviews: solo se puede destruir en uno y construir en el otro. Si la ventana PiP empieza a sonar en cuanto se le concede la propiedad, y la ventana principal todavía tiene su `<video>` decodificando — porque un `<video>` en pausa pero montado sigue teniendo un decodificador y una sesión de audio, y porque `teardown()` tiene que destruir una instancia de hls.js que no se destruye sola — el usuario oye las dos. Un hls.js filtrado no es una fuga lenta aquí: es audio doble.

Por eso `MiniTvPlayerApi.teardown()` es **esperable** e **idempotente**, y por eso el orden en el store es: tomar la captura mientras todavía existe un reproductor → `await api.teardown()` → anular el canal. `applyMiniTvOwner('pip')` hace `void releaseMiniTvToPipWindow().then(confirmRelease)`, y hay un test que afirma que la promesa sigue sin resolverse después de un `await Promise.resolve()` mientras el *teardown* está en curso.

### 3.4 La generación, y por qué una respuesta tardía debe ignorarse

`playback:yield` lleva la `generation` de la pregunta, y `playback_yielded` la devuelve tal cual. `Referee::yielded` solo transfiere si **tanto el remitente como la generación** coinciden con la petición pendiente; si no, `Yielded::Ignored`.

Sin eso, una confirmación que llega tarde — después de que la pregunta a la que responde haya sido superada — transferiría la reproducción *fuera* de una ventana a la que ya se le había devuelto. La secuencia es real y no exótica: se le pide a Main que ceda; Main tarda; el usuario cierra la ventana PiP; `surface_gone(Pip)` devuelve la propiedad a Main; Main termina su *teardown* y confirma la pregunta vieja. Sin la generación, Main acaba de silenciarse para nadie.

Una generación es un entero que crece y se guarda con la petición pendiente. Es la pieza que el protocolo inventado por el frontend (§3.6) no podía expresar.

### 3.5 Vivacidad sin latido

Dos mecanismos cubren las dos formas de dejar de responder, y **no hay un tercero** a propósito:

- **Ida.** La ventana se destruye, por cualquier vía — el usuario, el gestor de ventanas, un *crash* del renderer, cerrar Astral. `WindowEvent::Destroyed` dispara, corre `surface_gone(Pip)` y se le dice a la ventana principal que vuelve a ser la propietaria. Un `claim` posterior comprueba además si la ventana sigue existiendo, así que la concesión no depende de que el evento se haya entregado primero.
- **Colgada.** La ventana existe pero su renderer está atascado, así que el relevo que se le pidió no vuelve nunca. Un segundo `claim` pasados `YIELD_TIMEOUT_MS` (**1500 ms**) se concede igual y la ventana PiP se cierra a la fuerza — un renderer que no puede contestar no es de fiar para haberse callado. Por eso un `claim` es barato de repetir y por eso el frontend vuelve a reclamar en lugar de esperar indefinidamente.

Un latido sería un tercer mecanismo que no cubre nada que los dos primeros no cubran, y una cosa más que hacer mal.

### 3.6 Los nombres: el frontend hablaba un protocolo que no existe

Para que nadie lo vuelva a hacer. La ventana se escribió contra un protocolo inventado: un evento `minitv:playback-owner` con `{ owner, source?, playback? }` y dos comandos sin argumentos, `minitv_request_playback` y `minitv_confirm_release`. **Ninguno de los tres existe.**

Nada podía cazarlo: `invoke()` toma una cadena. Cada llamada habría sido rechazada con "command not found", los `catch` se lo habrían tragado, y el Mini TV habría funcionado perfectamente hasta el momento en que una segunda superficie quisiera sonar.

Se cambió **la ventana**, no Rust, por tres razones:

1. El protocolo de Rust está implementado, probado, y ya lo habla la ventana PiP (`src/pip/transport.ts`, `src/pip/playback-surface.ts`).
2. Sus comandos están protegidos por capacidades a través de ficheros autogenerados que están en el repositorio (`permissions/autogenerated/playback_*.toml`, `gen/schemas/*.json`). Renombrarlos obliga a regenerar todo eso para decir lo mismo.
3. Su forma es mejor: un `claim` tiene **respuesta**, y un relevo va **emparejado a una generación**. El protocolo inventado no podía expresar ninguna de las dos.

Los nombres reales, que son los que hay que usar:

| Nombre | Forma | Dirección |
| --- | --- | --- |
| `playback_claim` | comando, `{ surface }` → `Claim` | la ventana invoca |
| `playback_yielded` | comando, `{ surface, generation }` | la ventana invoca |
| `playback_release` | comando, `{ surface }` | la ventana invoca |
| `playback_owner` | comando → `'none' \| 'main' \| 'pip'` | la ventana invoca |
| `playback:granted` | evento, `{ owner }` | Rust emite al ganador |
| `playback:yield` | evento, `{ to, generation }` | Rust emite al perdedor |
| `pip:closed` | evento | Rust emite a Main |
| `astral:minitv-popout` | `CustomEvent` del DOM, detalle `MiniTvHandoff` | el store despacha, `App.tsx` enruta |

`surface` se pasa explícitamente en lugar de deducirse de la etiqueta del webview: el árbitro media entre exactamente dos superficies con nombre, y un comando que adivinara cuál le está llamando sería un comando que puede equivocarse.

### 3.7 La captura se pide, no se envía

El *handoff* cruza como un *blob* JSON opaco cuya forma pertenece a `apps/desktop/src/lib/playback-handoff.ts`. Rust lo guarda y la ventana PiP **lo pide** al arrancar (`pip_handoff_take`) en lugar de recibirlo en un evento.

Un evento emitido justo después de que `WebviewWindowBuilder::build` retorne es una carrera que el webview nuevo pierde casi siempre: no ha ejecutado su primera línea de JavaScript, mucho menos registrado un *listener*. Y mantener el *blob* opaco significa que el esquema de la captura vive en exactamente un lenguaje. Se consume al leerlo, porque una recarga del webview no debe reanudar desde una posición que ya tiene minutos.

### 3.8 Abrir la ventana no es que la ventana funcione

`pip_open` resolviendo significa que **la ventana se construyó**. No significa que el webview arrancara: un *bundle* malo, un rechazo de CSP o una entrada fallida dejan una ventana real, visible y vacía — y a esas alturas la ventana principal ya ha entregado su audio, así que el usuario tiene un rectángulo en blanco y silencio.

`openPipWindowVerified()` usa `measureCapability()` y confirma contra `playback_owner() === 'pip'`, porque la ventana PiP solo es propietaria después de que su *gate* haya reclamado, y eso solo puede ocurrir si su JavaScript está corriendo. **[medido]** 140 ms desde la construcción de la ventana hasta webview arrancado, propiedad reclamada y página de *embed* pedida, en macOS. El tiempo de espera es de 4000 ms, que no es un presupuesto sino un veredicto: un webview que no ha ejecutado una línea de JavaScript para entonces no va a hacerlo.

**[inferido]** Y hay una razón de forma para no construir esa ventana desde cualquier sitio: en macOS, construir una ventana fuera del hilo principal **se cuelga** en lugar de fallar. Un fallo que cuelga es peor que uno que grita.

---

## 4. El origen loopback: dos trabajos en un solo sitio

`src-tauri/src/embed.rs` sirve un *listener* en `127.0.0.1` que devuelve exactamente un tipo de documento: una página cuyo único contenido es el iframe del reproductor de un proveedor. Hace **dos trabajos independientes** y es muy fácil confundirlos, porque viven en el mismo fichero y en la misma URL.

### 4.1 Trabajo uno: darle un `Referer` al embed (el error 153)

**[medido]** YouTube se niega a reproducir un *embed* que llega sin cabecera `Referer`: devuelve `PLAYABILITY_ERROR_CODE_EMBEDDER_IDENTITY_MISSING_REFERRER`, que el usuario ve como **"Video player configuration error — Error 153"**. Una petición sin `Referer` da ese error; una con *cualquier* `Referer` no vacío, no.

**[documentado]** Y WKWebView no pone `Referer` en ninguna petición hecha desde un documento cuya URL no es de la familia HTTP: `SecurityPolicy::generateReferrerHeader()` devuelve cadena vacía en `if (!referrer.protocolIsInHTTPFamily())` *antes* de mirar la política, y `shouldHideReferrer()` devuelve true independientemente para `!referrerIsWebURL`. **[medido]** En el webview que enviamos, un documento `tauri://localhost` no manda `Referer` bajo `strict-origin-when-cross-origin`, `no-referrer-when-downgrade`, `origin` *ni* `unsafe-url`.

Así que ningún valor de `referrerpolicy` lo arregla. El *embed* necesita un documento padre que esté él mismo en un origen http(s), y este módulo es ese origen: YouTube ve `Referer: http://127.0.0.1:<port>/` y reproduce.

**El `origin=` no tiene nada que ver con esto.** **[medido]** El *embed* sigue dando el error 153 con `origin=` puesto. Es el trabajo dos.

### 4.2 Trabajo dos: alojar el relé

`origin=` (con `enablejsapi=1`) es lo que hace falta para hablar con el reproductor de YouTube, y **no sirve de nada para el `Referer`**. Esa distinción ya está en los comentarios de `embed.rs` y merece sobrevivir en prosa, porque las dos cosas se pisan en la misma línea de la misma URL.

**[medido]** YouTube valida el parámetro `origin` contra el documento que enmarca al reproductor — este envoltorio — no contra quien pregunta. Con control negativo: envoltorio en `:54018` con un `origin` coincidente, el *handshake* se completó y `currentTime` avanzó a lo largo de 57 muestras, con un `seekTo(42)` que aterrizó; la misma página en `:54607` diciéndole al reproductor `origin=…:1` recibió **cero** mensajes entrantes. No hay modo degradado.

Por tanto la aplicación **no puede** hablar con el reproductor directamente, y algo dentro de este documento tiene que llevar la conversación. Eso es exactamente lo que el *picture-in-picture* necesita: entregar un vídeo en curso a una segunda ventana significa preguntarle a la primera por dónde iba.

**[medido]** De extremo a extremo, desde una página *cross-origin* y a través del envoltorio real servido por Rust:

| | ACK / `ready` | muestras | `seek` aterrizado |
| --- | --- | --- | --- |
| YouTube | 3251 ms | 81 | **11 ms** |
| Vimeo | 2329 ms | 63, avanzando hasta 107,9 s | **479 ms** |

Las escalas difieren y los puentes normalizan: YouTube informa el volumen de 0 a 100, Vimeo de 0 a 1, y una captura usa el 0–1.

### 4.2.1 El relé ya no es solo de YouTube, y eso es correcto

`needs_relay` es hoy **"tiene `time_api`"**, lo que cubre YouTube **y** Vimeo. Es un cambio deliberado contra la instrucción inicial de mantener el relé solo para YouTube, y la razón es que la alternativa era peor: una tabla de proveedores anunciando `time_api: "vimeo-player-js"` para un reproductor que está a dos saltos es **o una mentira sobre la que el puente actúa, o un Vimeo que cae en silencio a `restarts`**. Si alguien quiere volver atrás, es una línea en un sitio (`needs_relay` en `embed.rs`), y lo que hay que arreglar entonces está en §4.6.

Vimeo no necesita el envoltorio **para sí mismo** — ni por el `Referer` ni por su API — pero lo atraviesa porque el reproductor enmarca *todos* los proveedores por él (`MiniTvPlayer.tsx` → `embedUrl(base, provider.slug, …)`). Una sola vía de enmarcado es la propiedad que hace que el CSP por respuesta de §4.3 sea el único que importa.

### 4.3 Por qué el relé usa un hash SHA-256 y no `'unsafe-inline'`

El script del relé es **libre de interpolación a propósito**: el id y los orígenes que necesita se leen de atributos `data-`. Por eso su texto es una constante, y por eso `relay_script_hash()` puede ser una constante también — un `sha256-<base64>` sobre el texto del script, calculado una vez.

Eso es lo que permite que el CSP nombre un **hash** en lugar de abrir el documento con `'unsafe-inline'`, que cambiaría un agujero permanente por una comodidad. El test `the_relay_scripts_csp_hash_is_the_hash_of_the_script_it_ships` recalcula el hash de forma independiente y afirma que cabecera y cuerpo coinciden: editar el script sin recalcular bloquearía el relé en silencio, que es el fallo que ese test existe para convertir en rojo.

El CSP que el envoltorio emite por respuesta nombra **un solo origen**, el del proveedor pedido:

```
default-src 'none'; frame-src <frame_origin del proveedor>;
script-src 'sha256-…'; style-src 'unsafe-inline';
form-action 'none'; base-uri 'none'
```

(El `'unsafe-inline'` que queda es de `style-src`, no de `script-src`. Un atributo `style` no ejecuta nada.)

**Y por eso no hace falta tocar `tauri.conf.json` para nada que se enmarque a través del envoltorio.** Como *todo* se enmarca por él (§4.2.1), **el único `frame-src` que importa es el del propio envoltorio**, que nombra exactamente un host por respuesta. No hay, ni se quiere, una lista de orígenes en el documento de la aplicación: ampliar `frame-src` allí sería permanente, y PeerTube no podría estar en ella de todos modos — su origen es por instancia, así que enmarcarlo directamente exigiría `frame-src https:`, demasiado ancho para ser aceptable. El envoltorio ya es obligatorio para PeerTube, así que una lista no lo eliminaría: solo añadiría una segunda vía a su lado.

### 4.4 Por qué un relé de dos orígenes no es un *confused deputy*

Este documento es alcanzable por cualquier cosa que corra en el webview de la aplicación, y un relé que reenvía lo que le den entre dos orígenes es un agujero con API de `postMessage`. Las tres defensas, y las tres son necesarias:

- **Los dos saltos están comprobados por origen.** Un mensaje del reproductor se lee solo si vino de la ventana del reproductor **y** su origen es el del proveedor; un mensaje de la aplicación se lee solo si su origen está en `APP_ORIGINS`, y las respuestas van a ese origen exacto, nunca a `*`.
- **El vocabulario es cerrado.** Dos tipos de mensaje de entrada (`subscribe`, `cmd`), tres de salida (`subscribed`, `ready`, `info`), ocho comandos y seis claves de información. Cualquier otra cosa se descarta donde llega.
- **Nada de un mensaje llega a un nombre de propiedad ni de función.** El comando reenviado es la entrada **encontrada en** la lista blanca, no la cadena que llegó; las claves de información copiadas son las de la lista, no las del reproductor; los argumentos tienen que ser números o booleanos, dos como máximo. No hay `eval`, no hay indexado `[d.algo]`, y no hay camino desde aquí a la aplicación.

**[medido]** Y se midió, ahora con las dos gramáticas en el relé:

- Seis mensajes hostiles contra el camino de YouTube: el cabezal no se movió nada.
- Cinco mensajes hostiles contra el de Vimeo: tampoco.
- El sobre de YouTube (`{astral:'cmd',…}`) enviado a un marco de Vimeo: nada.
- Control negativo con los `APP_ORIGINS` que se envían: **no recibió nada, ni siquiera `ready`**.

Ese último es el que confirma que la comprobación de origen es la que hace el trabajo y no una coincidencia de forma de los mensajes.

### 4.5 La tabla de proveedores, y por qué TypeScript no guarda copia

`video_embed_providers` es un comando sincrónico e infalible que devuelve un array de filas en snake_case. La fila real de YouTube:

```json
{ "slug": "youtube", "name": "YouTube", "aspect_ratio": 1.7777777777777777,
  "live_capable": true, "audio_only": false,
  "allow": "autoplay; encrypted-media; fullscreen; picture-in-picture",
  "time_api": "youtube-iframe-api", "frame_origin": "https://www.youtube-nocookie.com",
  "id_parts": ["video_id"], "id_patterns": ["^[A-Za-z0-9_-]{11}$"] }
```

Cosas de esa forma que hay que saber:

- **`id_patterns` están ancladas y son compatibles con JS**, y un test en Rust prueba que ninguna rechaza un id que la ruta sí serviría. Así que **TypeScript no guarda ninguna segunda gramática**. La expresión regular de once caracteres que `lib/video-embed.ts` llevaba para YouTube se borró por eso: dos copias de una gramática es una copia que deriva, y aquí la deriva es invisible — un id que el registro serviría y la regex rechazaba se mostraba como "este vídeo no se puede reproducir", que manda a quien lo depure a mirar el vídeo. La validación que queda en TypeScript es solo de seguridad de ruta (ni barras, ni `..`, nada que el *percent-encoding* tuviera que rescatar); la autoritativa es la de Rust, donde el id se interpola de verdad en HTML.
- **Exactamente uno de `aspect_ratio` o `fixed_height_px`** por fila. SoundCloud es `fixed_height_px: 400` y no tiene forma que preservar. El parser deja `aspectRatio` con el 16:9 por defecto para que todo consumidor tenga *un* número con el que maquetar, y `fixedHeightPx` es la señal de que ese número es un contenedor y no una promesa. **Hoy se parsea y no se honra** (§7).
- **Twitch son dos filas**, `twitch` (canal en vivo) y `twitch_vod`, separadas a propósito: un login de Twitch puede ser todo dígitos, así que el tipo no se puede recuperar del id y adivinarlo sería un error. La forma de la URL es lo que desambigua, y eso se sabe en `lib/minitv-source.ts` y en ningún sitio posterior.
- **`id_parts` puede tener varios segmentos** (Odysee es nombre + claimId; PeerTube es instancia + uuid), así que nada puede suponer un solo id.

### 4.6 Dos hechos del reproductor de Vimeo que hacen que el código parezca mal

Esta sección existe porque el código que la implementa **parece equivocado y es correcto**, y lo primero que hace alguien con código que parece equivocado es arreglarlo. Las dos mediciones son contra `player.vimeo.com` directamente, sin envoltorio, así que son comportamiento de Vimeo y no nuestro.

**1. Un *listener* pedido antes de que el reproductor esté listo no registra nada — y la petición idéntica después se descarta por duplicada.** El reproductor hace ACK en los dos casos, así que desde fuera no se observa nada. **[medido]** `{method:'addEventListener',value:'timeupdate'}` repetido cada 300 ms desde la carga de la página produjo **0 eventos en 14 s** mientras el vídeo estaba demostrablemente reproduciéndose (`currentTime` 10,81, `readyState` 4). Enviado **una vez, después de `{event:'ready'}`** → **41 eventos**. Un control con `new Vimeo.Player(...)` obtuvo 43.

Consecuencia incómoda: el bucle de repetir-hasta-listo de `vimeoBridge` — que es lo honesto de escribir cuando no puedes ver dentro del reproductor — **nunca podría haber funcionado**, con envoltorio o sin él.

**2. El reproductor moderno ignora una cadena JSON.** **[medido]** Stringificado: 0 muestras. Enviado como objeto: 63. La API de YouTube exige la cadena; el SDK de Vimeo solo stringifica para IE 8–9. Los dos proveedores están en desacuerdo, y por eso **los dos puentes no deben uniformarse**.

**Qué absorbe eso hoy.** El relé guarda lo que la aplicación pidió, lo registra cuando el reproductor dice que está listo (`{event:'ready'}` o un eco de `{method:'ping'}`), y nunca registra un evento dos veces. Así el puente repetitivo funciona sin cambios.

> **Advertencia, y está también en `playback-handoff.ts` junto al código que protege.** Las dos propiedades se invierten si alguien vuelve a enmarcar Vimeo directamente. En ese caso `vimeoBridge` tiene que mandar `addEventListener` **exactamente una vez, después de `{event:'ready'}`, y como objeto**; y su `peerOrigin` — que hoy es `originOf(embedUrl)`, es decir **el origen del envoltorio** y ya no un origen de Vimeo — tendría que volver a apuntar a `player.vimeo.com`. Hoy es correcto tal como está y debe quedarse así.

### 4.7 La base es una plantilla, no un prefijo

`video_embed_base()` devuelve:

```
http://127.0.0.1:<port>/embed/{provider}/<token>
```

Una **plantilla**. La ruta es `/embed/<provider>/<token>/<id…>` y el token de un solo uso va **entre** el *slug* y el id, así que no existe ninguna cadena a la que se le pueda añadir un id y salga la ruta. El lado TS tiene que sustituir `{provider}` y luego añadir `/` y el id, con las partes unidas por `/` en el orden que nombra `id_parts`.

Esto rompió de verdad: el código que había hacía `` `${base}/${videoId}` ``, que contra la plantilla produce una URL con un segmento literal `{provider}` dentro y un 404 garantizado en un origen que nadie está mirando. Hoy hay **un solo constructor**, `embedUrl()` en `components/video/embed-providers.ts`, y `youtubeEmbedUrl()` delega en él.

El parser de la tabla es deliberadamente tolerante (snake_case y camelCase, array suelto o envuelto en `{providers:[…]}`, aspecto como `1.777` / `"16:9"` / `"16/9"`) y lanza un `ProviderTableError` **nombrando el campo ofensor** en lugar de fallar al pintar. Esa tolerancia hay que conservarla; también hizo que el parser ignorara en silencio los campos que fueron apareciendo (`name`, `time_api`, `audio_only`, `fixed_height_px`, `id_parts`, `id_patterns`) hasta que se leyeron explícitamente — con `name` sin leer, el nombre visible de cada proveedor caía a su propio *slug* y la interfaz decía "youtube".

### 4.8 El `time_api` y una degradación que parecía honesta

`time_api` declara un **protocolo**, no un proveedor: `"youtube-iframe-api"`, `"vimeo-player-js"`, o ausente. Ausente significa que no hay forma de leer el cabezal, así que un *pop-out* **se reinicia desde el principio** — un resultado aceptable y una sorpresa inaceptable, que es la razón de que `handoffFidelity()` exista y esté pensado para pintarse *antes* de que el usuario pulse.

Merece una advertencia porque ya falló una vez de la peor manera posible. `TIME_BRIDGES` estaba indexado por el *slug* desnudo (`"youtube"`), así que `hasTimeBridge("youtube-iframe-api")` era `false`, la rama declarada de `resolveTimeBridge()` devolvía `null` antes de poder caer al *slug*, y **todos los pop-out de YouTube habrían dicho que iban a reiniciarse** — para el proveedor con el mejor puente de los dos (14 ms). Una degradación que parece honesta es el error más difícil de ver, porque en pantalla no hay nada roto. Hoy el mapa registra los nombres de protocolo y los *slugs* a la vez.

---

## 5. La ventana: geometría, arrastre y la aritmética del recorte

### 5.1 Coordenadas de canvas, no de ventana

La geometría vive en las mismas coordenadas que los paneles: relativas a `.astral-canvas`, la región entre la barra superior y la barra de entrada y entre las barras laterales que estén abiertas.

No es indirección por gusto. "Pégate a la esquina inferior izquierda" tiene que significar la esquina del **canvas**: pegarse a la de la *ventana* aparca el marco debajo de la barra de entrada, y la superior izquierda lo pone detrás de la barra de arriba. El canvas es además la región que cambia cuando se abre una barra lateral, y un marco que vive en coordenadas de canvas sigue ese cambio gratis.

### 5.2 El recorte: tamaño primero, posición después

El fallo que importa aquí es el que nombra el módulo `panel-layout.ts`: **un límite calculado a partir de un tamaño que nadie comprobó contra el espacio disponible**. Para un marco toma esta forma — recorta la *posición* antes del *tamaño* y te queda un marco colgando del canvas por lo mucho que se pasaba de grande.

Desarrollado, en una ventana baja:

```
canvas 960×300   →  region = {x:10, y:10, w:940, h:280}
frame  720×405   (el preset grande, restaurado de una sesión más ancha)

posición primero:  maxY = 10 + 280 − 405 = −115  →  y = −115
tamaño primero:    height = min(405, 280) = 280 → maxY = 10 + 280 − 280 = 10  →  y = 10
```

Con `y = −115`, el borde superior del marco — que es **donde está el botón de cerrar** — queda 115 px por encima del canvas. El canvas empieza unos 80 px más abajo de la ventana, así que el botón de cerrar está 35 px fuera del borde superior de la pantalla. El Mini TV queda **imposible de cerrar**, lo que rompe la única promesa que hace: ser siempre visiblemente cerrable.

Con tamaño primero: `y = 10`, pegado, visible, cerrable.

Así que `clampToCanvas` recorta **siempre el tamaño primero**, y la posición contra el tamaño ya recortado. Y hay que ver lo que eso implica, porque es deliberado: **en un canvas más pequeño que `MINITV_MIN_WIDTH`, el marco baja por debajo de su propio mínimo en lugar de salirse del borde**. `fitCell` de `panel-layout.ts` tomó la misma decisión por la misma razón — un panel más ancho que el canvas es peor que uno apretado, porque su esquina de redimensionar y la mitad derecha de su cabecera quedarían fuera de alcance.

### 5.3 Arrastrar desde cualquier sitio sin robarle los clics al reproductor

El marco se puede coger por cualquier punto, incluido encima del vídeo, que en casi todos los reproductores es también el objetivo de play/pausa — y la barra de búsqueda y el *slider* de volumen son ellos mismos arrastres. Dos cosas lo resuelven, y las dos están en el contrato porque son contrato y no detalle:

- Una pulsación dentro de `MINITV_NO_DRAG_SELECTOR` nunca inicia un arrastre de ventana.
- En cualquier otro sitio, una pulsación solo se convierte en arrastre después de `MINITV_DRAG_THRESHOLD` píxeles de recorrido. Por debajo del umbral era un clic y se deja completamente en paz.

**El riesgo señalado como el más alto entre las dos ramas era este**, y la comprobación salió bien: la barra de búsqueda del reproductor es un `role="slider"` con su propio `onPointerDown`, el volumen es un `<input type="range">`, y todos los demás controles son `<button>`. Los tres ya estaban en el selector, así que el reproductor no tenía que hacer nada y `data-minitv-controls` queda **degradado de término de contrato a gancho de compatibilidad futura**: está puesto en la barra y en el menú (que es *hermano* de la barra, no hijo, así que necesita el suyo) para que un control que no sea ninguno de esos tres elementos tampoco pueda mover la ventana. Hay un test de deriva que avisa si esos controles dejan de ser esos elementos.

Eventos de puntero, no *drag-and-drop* del sistema: `tauri.conf.json` pone `dragDropEnabled: false`, así que no hay eventos nativos que escuchar, y `touch-action: none` es lo que hace que el mismo gesto funcione bajo un dedo.

### 5.4 Las regiones reservadas

| Constante | Valor | Qué reserva |
| --- | --- | --- |
| `MINITV_RESERVED_TOP` | `MINIMIZED_HEIGHT` (36) | La franja de arriba, para la cromática de la ventana. **Se come los eventos de puntero**, así que un control del reproductor ahí estaría dibujado y no se podría pulsar — el peor de los tres resultados posibles |
| `MINITV_CONTROL_BAR_HEIGHT` | `MINIMIZED_HEIGHT` (36) | La barra del reproductor, que por lo anterior va **abajo** |
| `MINITV_GRIP_SIZE` | 12 | Las cuatro esquinas de redimensionar. Invisibles, y pintadas por encima de todo, porque un *resize* que funciona desde dos de cuatro esquinas se siente roto |

`MINIMIZED_HEIGHT` se importa de `panel-layout.ts` en lugar de ser un literal nuevo: esa constante es la respuesta de esta aplicación a "cuánto mide una franja de controles que todavía se puede pulsar", es a lo que colapsa un panel minimizado, y la barra del Mini TV es el mismo tipo de objeto. Reusarla significa además que los núcleos móviles que afirman contra los valores de `panel-layout` están afirmando contra este.

La reserva de las esquinas es un término de contrato, y se incumplía: la barra de controles tenía 6 px de *padding* horizontal e inferior, así que los 6×6 px exteriores de los botones de los extremos eran un asa de redimensionar — un botón de play que a veces redimensiona la ventana. Se arregla con un prop `controlInset` que **la ventana** suministra (`controlInset={MINITV_GRIP_SIZE}`), porque la ventana es la que tiene asas y sabe cuánto miden; la ventana PiP no tiene ninguna y no pasa nada. Un reproductor que importara la constante de la ventana flotante se llevaría los muebles de esa ventana a todos los demás sitios donde se usa.

### 5.5 Un botón, dos mecanismos

La ventana dibuja **un** botón de "flotar sobre todo". `floatOverEverything()` intenta `api.requestNativePip()` y solo despacha `astral:minitv-popout` cuando el resultado **verificado** es `ok: false`. Por eso se le pasa `nativePip={false}` al reproductor: dos botones de PiP serían dos respuestas a una pregunta, y el peor de los dos tiene la peor historia de respaldo. La ventana PiP llegó por su cuenta a la misma decisión.

Verificado, no asumido, y eso es la parte importante: **[documentado]** `webkitSetPresentationMode('picture-in-picture')` de WKWebView puede resolver y disparar su evento de éxito **sin que aparezca ninguna ventana**. Una ventana que se creyera el evento cambiaría un vídeo que está sonando por una tarjeta que dice "reproduciéndose en Picture in Picture" y nada más. Cuando la petición no se puede verificar, la ruta correcta es `requestMiniTvFallback()` y quedarse `inline`.

---

## 6. El `pop-out`: las dos mitades que no se tocaban

Esto es el hallazgo que más justifica escribir este documento, porque las dos mitades estaban construidas, las dos estaban probadas, y la función era **imposible**.

`store/minitv.ts` despachaba `astral:minitv-popout`. `pip/transport.ts` exponía `openPipWindowVerified`. En el momento de la integración, **el evento no tenía ningún oyente en ninguna parte y la función no tenía ninguna llamada en ninguna parte**. Pulsar "flotar sobre todo" despachaba a una habitación vacía y no registraba nada, porque desde el lado del store el despacho había salido bien.

`src/lib/minitv-popout.ts` es la mitad que faltaba, instalada desde `App.tsx` junto a los otros eventos que cruzan una frontera de módulo por la misma razón: el store **no debe** importar `@tauri-apps/api`, porque el Mini TV tiene que funcionar en modo web, donde no hay Rust que abra una segunda ventana. Ese es el patrón establecido del repositorio — `astral:read-agentic` hace exactamente lo mismo para el *pipeline* de derivación de UADP.

También unifica los dos sobres que se escribieron por separado, sin cambiar ninguno de los dos lados:

| | Sobre de la ventana | Sobre del cable |
| --- | --- | --- |
| Tipo | `MiniTvHandoff` | `PipHandoff` |
| Fuente | `channel: MiniTvChannel` | `source: MiniTvSource` |
| Captura | `snapshot: MiniTvPlaybackSnapshot \| null` | `snapshot: MiniTvPlaybackSnapshot` |
| Versión | — | `v: 1` |
| Fidelidad | — | `timeIsKnown: boolean` |

`pageUrl` se cae (es una salida que dibuja **la ventana**, y la ventana PiP no tiene uso para ella), `v: 1` se añade para que un *blob* dejado por una versión anterior se descarte en lugar de leerse mal, y `timeIsKnown` se calcula: siempre `true` para `hls` y `file`; para un `embed`, `true` solo si el proveedor declara un `time_api` que tenemos implementado **y** se informó de una posición. Es el campo que `handoffFidelity()` necesita para poder decir "esto se reiniciará" antes del clic.

**El fallo es seguro sin hacer nada, y eso es por construcción.** Esta ruta nunca desmonta el reproductor *inline*. La propiedad se mueve solo cuando lo dice Rust, y Rust lo dice solo cuando la *gate* de la ventana PiP ha **reclamado** la reproducción, lo que solo puede ocurrir si su JavaScript está corriendo. Así que una ventana PiP que no arranca no produce ningún `playback:yield`, al reproductor *inline* nunca se le pide que pare, y el vídeo sigue sonando donde estaba. El usuario ve que el *pop-out* no ocurre, que es el resultado correcto y el que no necesita ninguna ruta de recuperación.

---

## 7. Lo que está medido y lo que está supuesto sobre DRM y PiP

Las afirmaciones de fondo sobre DRM viven en **`docs/Astral_Streaming_DRM.md`** y no se repiten aquí. Lo que sigue es el resumen del lado cliente, con sus etiquetas, y cada fila remite allí.

| Afirmación | Etiqueta | Dónde |
| --- | --- | --- |
| Widevine no existe en WKWebView, luego no hay vía para él en macOS/iOS | **[documentado]** | `Astral_Streaming_DRM.md` §2.1–§2.2 |
| Hay que sondear hasta `createMediaKeys()`, no hasta `requestMediaKeySystemAccess()` | **[documentado]** | `Astral_Streaming_DRM.md` §2.3 |
| **FairPlay es usable: `createMediaKeys()` probado** | **[medido]** | `apps/desktop/src/lib/drm-capability.ts` |
| El intercambio de licencia FairPlay **no está probado** | **[gap]** | §8 |

> El sondeo de `drm-capability.ts` mide en ejecución y no deja rastro en el repositorio. El volcado por plataforma, con fecha, va en `Astral_Streaming_DRM.md` §2.3 — que lo pide explícitamente — y sigue pendiente (§10). Hasta que esté, la fila de FairPlay se sostiene en una medición que no es reproducible desde el árbol, y eso es una diferencia que importa.

| `requestPictureInPicture` estándar presente, mientras `webkitSupportsPresentationMode` responde `false` | **[medido]** | `components/video/pip.ts` |
| El PiP nativo exige activación real del usuario y rechaza sin ella | **[documentado]** | `components/video/pip.ts` |
| `webkitSetPresentationMode` puede resolver con éxito sin abrir ventana | **[documentado]** | §5.5 |

La última es la que da forma al código: la capacidad de PiP se **mide**, no se declara. `measureCapability()` en `components/video/measured.ts` existe para la familia de fallos "anunciado pero inutilizable", y se usa en dos sitios por dos razones distintas — para el PiP nativo (§5.5) y para la ventana PiP (§3.8).

Un detalle de interfaz que se sigue de la medición: el botón de PiP nativo se dibuja **solo cuando una API de PiP está genuinamente presente**, nunca visible-pero-deshabilitado. Y `PlaybackCapabilities.drm` en `packages/uadp-core/src/playback.ts` se define como "sistemas para los que este cliente ha **creado** `MediaKeys`", no para los que meramente obtuvo acceso.

Un ítem con `drm` que este cliente no puede descifrar **degrada a `origin`** en lugar de mostrar un rectángulo negro; la decisión se toma antes de crear el reproductor, con `resolvePlayback()` (`docs/UADP_Channel.md` §3).

### 7.1 Arranque por clic: SoundCloud y Odysee

**[medido]** SoundCloud y Odysee ignoran el *autoplay* desde un marco frío. Los dos pintan su reproductor correctamente y arrancan con un clic, y **no existe ningún elemento `<video>`/`<audio>` hasta entonces**. Cualquier interfaz que espere a un elemento de medios sonando esperaría para siempre.

Verificado: ni el reproductor ni la ventana esperan. El reproductor pone `status = 'ready'` en el instante en que fija el `src` del iframe, con un comentario que dice que no hay ningún evento *cross-origin* que signifique "el vídeo empezó", y la barra de controles está condicionada a `source.kind !== 'embed'`. Así que ninguno de los dos proveedores puede colgar la interfaz: el usuario pulsa el reproductor del proveedor.

---

## 8. Los huecos honestos

Esto es la sección que no debe convertirse en una lista de tareas enterrada. Son huecos, no pendientes: cosas que hoy no sabemos o no funcionan, escritas para que nadie las descubra creyendo que era un error nuevo.

- **Nadie ha lanzado la aplicación.** Todo lo de este documento está verificado por compilación y por tests, más un *bundle* de producción que emite las dos entradas de webview. Ninguna ruta se ha recorrido con un ratón. Las dos primeras que habría que pulsar son el *pop-out* (§6 — el camino que estaba muerto, y en macOS una ventana construida fuera del hilo principal **se cuelga** en lugar de fallar) y un VOD de Twitch (el id doblemente prefijado, §4.5).
- **El puente de Vimeo hablaba al envoltorio y el envoltorio no le contestaba.** *Resuelto en `feat/minitv-registry-followup`; se deja escrito porque el diagnóstico que circuló primero era otro.* La primera lectura fue que el CSP bloqueaba un iframe de Vimeo enmarcado directamente. **Era falso**: el frontend integrado ya enmarca *todos* los proveedores por el envoltorio, así que nada estaba bloqueado y `tauri.conf.json` no necesitaba ningún cambio. La rotura estaba una capa más adentro — `vimeoBridge` publica Player.js en `originOf(embedUrl)`, que es el origen **del envoltorio**, y el envoltorio, que entonces era solo de YouTube, descartaba todo lo que le decía. Así que `handoffFidelity()` devolvía `exact` mientras el puente muestreaba **cero**: una degradación que informa de éxito, que es la peor forma que puede tomar un fallo. El arreglo fue extender el relé a cualquier proveedor con `time_api` (§4.2.1) y absorber en él las dos rarezas del reproductor de Vimeo (§4.6).

  Lo que queda de aquí es una lección sobre el método, no sobre Vimeo: **el síntoma era "no hay posición" y la causa estaba a dos capas de la primera hipótesis plausible.** Un CSP que rechaza un marco deja rastro en la consola; un envoltorio que descarta un `postMessage` por protocolo no deja ninguno.
- **Internet Archive está retenido, no borrado.** **[medido]** La ruta devuelve 200, no manda `X-Frame-Options`, y la gramática del identificador es la suya. Sigue sin montar reproductor: el documento del *embed* lanza el `TypeError: Cannot read properties of null (reading 'categories')` **de archive.org** y para, lo que se reproduce cargado como documento principal, sin envoltorio y sin nada de nuestro CSP, mientras `/details/<el mismo identificador>` carga limpio. archive.org además contestaba 502 intermitentes, incluso desde `/metadata/`.

  Un proveedor que pinta un marco permanentemente en blanco es indistinguible, para quien lea un informe de error, de un fallo nuestro. Así que la fila vive en `WITHHELD` dentro de `prism::video` **con la medición adjunta**, no borrada: volver a ofrecerla es mover una entrada a `PROVIDERS`. Y los tests de corrección de filas **siguen iterando las retenidas a propósito**, porque una fila que está mal mientras espera se enviaría mal el día que se ofrezca. Lo que tendría que cambiar primero es que la propia página de *embed* de archive.org monte un reproductor; se verifica con `cargo test -p astral-desktop -- --ignored serve_for_a_browser`.
- **Dailymotion funciona con un *player id* prestado, y la fila lo dice.** No existe forma de *embed* sin cuenta; la forma `geo.dailymotion.com/player.html?video=<id>` está **muerta — 403** con cualquier `Referer`, aunque su propia API siga anunciándola. Se envía `DAILYMOTION_PLAYER_ID = "x8lr5"`, el id del ejemplo de su documentación, medido reproduciendo un vídeo público de un tercero. Pueden retirarlo cuando quieran.

  La fila lleva ahora `borrowed_player_id: true`, con un test que ata la bandera a la constante para que las dos no puedan separarse. Lo que **sigue abierto es la redacción en la interfaz**: el fallo, el día que llegue, es un 403 dentro de un iframe que el reproductor **no puede ver** por ser *cross-origin* — `status` ya está en `'ready'`, así que el usuario tendría un marco vacío y silencioso. La bandera es el dato; qué decirle al usuario es una decisión del producto, no del código.
- **`fixed_height_px` se parsea y no se honra.** La geometría de la ventana es 16:9 de principio a fin y deriva `MINITV_MIN_WIDTH` de `h = w/(16/9)`. Un reproductor de audio de 400 px dentro de un marco 16:9 queda con bandas — visualmente mal, no roto, y para `audio_only` un rectángulo negro es discutiblemente el dibujo correcto porque no hay nada que mostrar. Hacer que el aspecto dependa del proveedor toca `minitv-geometry.ts`, su test de 397 líneas y los invariantes de maquetación móviles.
- **El PiP que no roba el foco no está implementado en macOS**, y si se implementa **cuesta toda la entrada de teclado**. Una ventana `NSPanel` no activante no recibe eventos de teclado, así que los atajos del reproductor dejarían de existir dentro de ella. Es un intercambio, no una mejora, y hay que decidirlo a la vista de eso.
- **Windows y Linux están completamente sin probar** para la ventana PiP. El código de elevación por encima de espacios de pantalla completa es específico de AppKit (`NSWindowCollectionBehaviorFullScreenAuxiliary`, que no lo pone nada en Tauri) y no tiene equivalente escrito en las otras dos plataformas.
- **El intercambio de licencia FairPlay no está probado.** `createMediaKeys()` sí (§7); pedir una licencia a un servidor real y descifrar con ella, no.

---

## 9. El peligro de los tests vacíos

Esto se mide, y los números son del árbol integrado. Merece su sección porque es una trampa de infraestructura compartida que ya hizo perder tiempo a dos personas por separado, y porque la que viene es peor de lo que parecía.

### 9.1 Qué hace de verdad la build SSR

El `vitest.config.ts` de la raíz no tiene plugin de Solid ni condiciones de resolución de navegador, así que `solid-js` resuelve a su build de **servidor**. Sonda, misma sonda bajo las dos configuraciones:

| | config compartida (SSR) | build de cliente |
| --- | --- | --- |
| el cuerpo de `createEffect` se ejecuta | **0 veces** | 1 |
| el cuerpo de `createComputed` se ejecuta | 1 | 1 |
| `createMemo` recalcula tras `setN(5)` | **no — devolvió el primer valor, obsoleto** | sí |

**[medido]** Así que es peor de lo que se creía: los efectos no corren nunca **y los memos no recalculan nunca**. Las dos cosas, en silencio. Un test que afirme "el efecto no volvió a correr" pasa sea verdad o no.

### 9.2 Cuánto está expuesto

Dos mediciones, porque una sola no bastaría:

**Ejecución A/B.** Los mismos 63 ficheros de test de `apps/desktop`, cambiando *solo* la resolución de Solid: línea base 1090 pasados; build de cliente 998 pasados, y **0 tests cambiaron de pasar a fallar**. Cinco ficheros (92 tests) no llegaron ni a recolectarse, todos con `TypeError: The URL must be of scheme file` — son tests que leen el código fuente y cuyo `import.meta.url` deja de ser una URL de fichero bajo condiciones de navegador. Nada que ver con los efectos.

**Alcanzabilidad estática.** De **75 ficheros de test / 1284 bloques `it()`**, solo **3 ficheros / 33 tests** importan transitivamente algún módulo que llame a `createEffect`, y **0** llegan a `createMemo` — todas las llamadas a `createMemo` están dentro de componentes `.tsx` que ningún test importa. Los tres son `lib/deferred-visibility.test.ts` (12), `store/render-prefs.test.ts` (7) y `packages/astral-ui/src/primitives/tooltip.test.ts` (14), y los tres prueban solo las partes puras, sin framework. Dos lo dicen en comentarios; `deferred-visibility.ts` es explícito:

> *"in this repo's Vitest setup it would not even run — `solid-js` resolves to the SSR build there, where `createEffect` is a no-op."*

**Conclusión: hoy hay 0 tests vacíos, con una superficie de exposición de 33.** El peligro es real pero latente: muerde a la siguiente persona que escriba un test basado en efectos, que es exactamente lo que ya pasó una vez — un primer test de "no se vuelve a montar" que *leía cero en todos los casos, incluidos los que sí se remontaban, y por tanto pasaba todas las aserciones*. Un test que no puede fallar. Se reescribió como un contador sincrónico en el store (`minitvMountGeneration`), que es por qué ese contador vive en el código y no en el test.

### 9.3 La corrección que ahorra una tarde mala

El arreglo que se suele citar para esto es:

```ts
resolve: { conditions: ['browser', 'development'] }
```

**[medido] Eso no funciona.** `conditions` **sustituye** los valores por defecto de Vite en lugar de extenderlos, y al quitar `import`/`default` el mapa de `exports` de `solid-js` deja de resolver: 42 errores de `Failed to resolve import "solid-js"` medidos en este árbol. Hace falta:

```ts
resolve: { conditions: ['browser', 'development', 'module', 'import', 'default'] }
```

### 9.4 La configuración aparte

`vitest.config.ts` de la raíz **no se ha tocado**, a propósito: varios `store/*.test.ts` corren hoy contra la build de servidor y pasan, y cambiar toda la suite es un cambio con su propio riesgo y su propia revisión, que no debe viajar dentro de una integración de funcionalidad. El coste de hacerlo, medido, es 92 tests en 5 ficheros que se rompen por `import.meta.url`.

En su lugar hay una segunda configuración, `apps/desktop/vitest.solid.config.ts`, con plugin de Solid y las condiciones correctas, y detrás de ella los 27 tests de componente que no podían correr (`MiniTvPlayer.client-spec.tsx`, 27/27 pasando).

Dos detalles que no son obvios:

- **Se llama `.client-spec.tsx` y no `.client.test.tsx`.** El `include` de la configuración raíz recoge todo `.test.tsx`, así que un fichero con ese nombre se recolectaría también en la ejecución compartida, donde el JSX de Solid no se puede compilar, y `pnpm vitest run` se pondría rojo. El renombrado es cómo estos tests se quedan fuera de la ejecución compartida **sin editar la configuración compartida**.
- **Eran dos problemas, y solo uno era de resolución.** El otro es el **transform de JSX**: el JSX de Solid necesita `babel-preset-solid`; esbuild emite en su lugar la factoría clásica de React y el fichero muere con "React is not defined", que es una cosa muy confusa de leer en un repositorio sin React. Ningún `vi.mock` podía arreglar eso. El fichero aparcado llevaba un par de `vi.mock('solid-js', …)` apuntando a `dist/dev.js`, y se han borrado: la configuración lo hace bien para todo el grafo, y además esos *mocks* eran la mitad más peligrosa del apaño — un renderizador de cliente sobre un núcleo reactivo de servidor da efectos **silenciosamente inertes** en lugar de un error.

### 9.5 Lo que encontraron los tests al poder correr

Que un fichero esté aparcado significa que tampoco se compila. Al desaparcarlo aparecieron tres cosas, y una era del reproductor:

- **`applyMediaState` perdía el silencio recordado.** `video.volume = …` encola un `volumechange`, y el *handler* de este componente adopta el estado del elemento a propósito (para que el *slider* de la propia ventana PiP del sistema no se sobrescriba). Cuando ese despacho es sincrónico, el *handler* lee el `muted` **aún no asignado** y devuelve el valor viejo a la señal; la línea siguiente asigna entonces la señal pisada. `changeVolume` tenía la misma forma, donde importa más: **subir el volumen estando en silencio producía un silencio más alto**. Las dos funciones deciden ahora la intención una vez y la reafirman después, que no puede perder ni con despacho sincrónico ni encolado. **Matiz honesto:** jsdom despacha `volumechange` de forma sincrónica mientras la especificación hace que los navegadores **encolen una tarea**, así que esto probablemente **no** se reproduce en WebKit. Se arregló igual, porque la corrección de un ajuste recordado no debería depender de que un evento sea lento.
- El propio test de rangos *buffered* nunca disparaba `loadedmetadata`, así que el componente tenía una duración no finita y no dibujaba ninguna barra — afirmaba contra una función que no había encendido.
- Su doble de hls tipaba `loadSource` sin argumentos, algo que `tsc` nunca había visto.

---

## 10. Qué habría que medir o decidir para cerrar los huecos

Ninguno de estos es "probar otra librería". Cada uno cambia una fila de §8.

1. **Lanzar la aplicación y recorrer las rutas.** `cd apps/desktop && cargo tauri dev`, y pulsar: la tercera tarjeta del selector de enlaces, "Ver en el Mini TV" del panel de vídeo, el botón de flotar (las dos ramas: PiP nativo concedido y PiP nativo denegado), cerrar la ventana PiP con su propia cruz, y matar el proceso de la ventana PiP para ejercitar `surface_gone`.
2. **Volcar el sondeo de DRM por plataforma**, hasta `createMediaKeys()`, en el binario firmado, y anotarlo con fecha en `Astral_Streaming_DRM.md` §2.3.
3. **Decidir el aspecto por proveedor** (`fixed_height_px`), o decidir explícitamente que el marco es siempre 16:9 y que un proveedor de solo audio se dibuja con bandas. Las dos son respuestas; no tener ninguna escrita no lo es.
4. **Decidir la redacción de Dailymotion en la interfaz.** El dato ya existe (`borrowed_player_id` en la fila); lo que falta es qué se le dice al usuario el día que el *player id* prestado deje de servir, porque el 403 llega dentro de un iframe que el reproductor no puede inspeccionar.
5. **Probar la ventana PiP en Windows y Linux**, empezando por si `always_on_top` basta sin el equivalente de `NSWindowCollectionBehaviorFullScreenAuxiliary`.
6. **Medir el coste real del PiP no activante en macOS** antes de implementarlo: si cuesta todo el teclado, probablemente no se quiere.

---

## 11. Mapa de ficheros

| Fichero | Qué hay dentro |
| --- | --- |
| `src/lib/minitv-player-contract.ts` | El contrato único: reexports del reproductor + lo que añade la ventana |
| `src/components/canvas/MiniTv.tsx` | La ventana: marco, cromática, arrastre, asas, pantalla completa, la unión con el reproductor |
| `src/store/minitv.ts` | El invariante de una sola señal, geometría, el puente con el árbitro |
| `src/lib/minitv-geometry.ts` | Presets, esquinas, el recorte de §5.2 |
| `src/lib/minitv-source.ts` | Qué URLs son reproducibles, y con qué *slug* de proveedor |
| `src/lib/minitv-popout.ts` | La mitad que faltaba del *pop-out* (§6) |
| `src/components/video/` | El reproductor: `MiniTvPlayer.tsx` y sus módulos hoja |
| `src/components/video/embed-providers.ts` | La tabla de proveedores y el **único** constructor de URL de *embed* |
| `src/components/video/measured.ts` | `measureCapability()` — anunciado frente a utilizable |
| `src/lib/playback-handoff.ts` | El sobre del cable, los puentes de tiempo, `handoffFidelity()` |
| `src/pip/` | La ventana PiP: entrada aparte, `PipApp`, la *gate* de reproducción, el transporte |
| `src/pip/pip.css` | Hoja de estilos propia, a propósito (ver su cabecera) |
| `src-tauri/src/pip.rs` | El árbitro, la ventana, la geometría recordada, la relación de aspecto |
| `src-tauri/src/embed.rs` | El origen loopback, el envoltorio, el relé, el CSP por respuesta |
| `crates/prism/src/video.rs` | Las filas de proveedor y la gramática de ids |
