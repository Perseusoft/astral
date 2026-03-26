# Astral — UI Design Spec

Documento de diseño para implementar en Pencil MCP. Define el sistema visual, los paneles flotantes, los modos de vista y el comportamiento del agente como presencia constante.

---

## Filosofía de diseño

Astral no es un browser con chat encima. Es un sistema de inteligencia que te acompaña. La pantalla completa es el canvas — el agente renderiza lo que necesitas, donde lo necesitas, en el formato que prefieras. Todo flota. Nada está fijo excepto la barra de input.

**Principios:**

- Todo es un panel flotante — reposicionable, redimensionable, minimizable
- El agente tiene presencia constante pero sutil — como Jarvis, no como un chatbot
- Cada panel puede verse de múltiples formas — el usuario elige su layout
- El chat no compite con el contenido — existe pero no estorba
- El color de acento es configurable por el usuario — el sistema se adapta a él
- Cada comportamiento del agente es activable/desactivable individualmente

---

## Sistema de color

### Base fija
```
background:        #080810   — negro profundo, casi azul
surface-1:         rgba(255,255,255,0.04)   — cards y panels
surface-2:         rgba(255,255,255,0.07)   — hover states
border-subtle:     rgba(255,255,255,0.06)   — bordes entre zonas
border-default:    rgba(255,255,255,0.10)   — bordes de componentes
text-primary:      rgba(255,255,255,0.85)
text-secondary:    rgba(255,255,255,0.50)
text-muted:        rgba(255,255,255,0.25)
text-ghost:        rgba(255,255,255,0.15)
```

### Acento configurable (--accent-*)
El usuario elige un color de acento en settings. Genera 4 tokens derivados:

| Variable | Uso |
|---|---|
| `--accent-color` | El color puro — orb, bordes activos, cursor streaming |
| `--accent-bg` | Fill de elementos activos — `color` al 12% opacity |
| `--accent-border` | Bordes de elementos activos — `color` al 30% opacity |
| `--accent-text` | Texto sobre `accent-bg` — tono claro del mismo ramp |

**Opciones de acento disponibles:**

| Nombre | `--accent-color` | `--accent-text` |
|---|---|---|
| Púrpura (default) | `#7F77DD` | `#AFA9EC` |
| Teal | `#1D9E75` | `#5DCAA5` |
| Azul | `#378ADD` | `#85B7EB` |
| Coral | `#D85A30` | `#F0997B` |
| Gris | `#888780` | `#B4B2A9` |

---

## Estructura base de la pantalla

Solo dos elementos son fijos en la pantalla. Todo lo demás flota.

```
┌─────────────────────────────────────────────────────────┐
│  Topbar (40px) — logo · contexto activo · settings      │
├─────────────────────────────────────────────────────────┤
│  Presence Strip (32px) — la "respiración" del agente    │
├─────────────────────────────────────────────────────────┤
│                                                         │
│                                                         │
│              CANVAS LIBRE                               │
│         (paneles flotantes aquí)                        │
│                                                         │
│                                                         │
├─────────────────────────────────────────────────────────┤
│  Input Bar (64px) — campo texto · mic · enviar          │
└─────────────────────────────────────────────────────────┘
```

### Topbar

Altura fija 40px. Fondo `#080810` con borde inferior `border-subtle`.

**Elementos:**
- Logo `astral` — 13px, weight 500, opacity 0.9
- Separador vertical 0.5px
- Contexto activo — indicador pulsante + nombre del contexto (`viendo: MKBHD · iPhone 17 Pro review`)
- Botón settings ⚙ — abre el panel de configuración global

**Sin las pills de capas de interacción** — escribir/hablar/diseño se maneja desde otro lugar, se define más adelante.

### Presence Strip

Altura fija 32px. La "respiración" del agente — siempre dice qué está haciendo.

**Anatomía:**
```
[orb pulsante]  Astral · analizando contenido del video  [dots animados]
```

- Orb: círculo 18px con borde `accent-border`, punto interior 7px `accent-color`, animación scale 1→0.5 loop 2.4s
- Texto: 11px, muted. El nombre `Astral` usa `accent-text`. El resto `text-muted`.
- Dots: tres puntos 3px `accent-color`, animación fade escalonada

**Estados del presence text** (el agente rota entre estos según lo que hace):
- `Astral · listo — dime qué necesitas`
- `Astral · analizando contenido del video`
- `Astral · detectó mención de precio en el video`
- `Astral · buscando en Twitter...`
- `Astral · renderizando resultados`
- `Astral · monitoreando tweets nuevos`
- `Astral · escuchando — modo voz activo`
- `Astral · modo diseño — toca cualquier panel`

**Desactivable** desde settings — si está off, el espacio de 32px desaparece (el canvas crece).

### Input Bar

Altura fija 64px. Pegada al fondo. Fondo `rgba(8,8,16,0.95)` con borde superior `border-subtle`.

**Elementos de izquierda a derecha:**
- Campo de texto — pill redondeado, flex-grow, placeholder contextual según modo
- Botón micrófono — círculo 36px, activo cambia a `accent-color`
- Botón enviar — círculo 36px, fill `accent-color`

**Placeholder contextual:**
- Modo texto: `"Pregunta algo o dile qué renderizar..."`
- Modo voz activo: `"Escuchando..."`
- Modo diseño: `"Toca un panel para editarlo..."`

---

## Sistema de paneles flotantes

El canvas es un espacio libre donde el agente deposita paneles. El usuario puede moverlos, redimensionarlos, minimizarlos y cambiar su modo de vista.

### Anatomía de un panel flotante

```
┌─── Panel Header ──────────────────────────── [_][⊞][×] ┐
│  [icono tipo]  Título del panel                          │
│  subtítulo o metadato                                    │
├──────────────────────────────────────────────────────────┤
│                                                          │
│              Contenido                                   │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

**Panel header:**
- Fondo `surface-1`, borde inferior `border-subtle`, altura 36px
- Icono del tipo de panel (12px, `text-muted`)
- Título 12px weight 500 `text-secondary`
- Subtítulo 10px `text-ghost`
- Controles derecha: minimizar `_` · cambiar vista `⊞` · cerrar `×`

**Comportamiento de arrastre:**
- Drag desde el header para mover
- Resize desde esquinas y bordes
- Al soltar cerca de otro panel, opción de agrupar como tabs
- Doble clic en header: minimiza a solo el header (pill compacto)

**Snap grid:**
- Soft snap a grid de 8px al soltar
- Snap a bordes del canvas (márgenes de 12px)
- Snap a otros paneles (alineación de bordes)

### Tipos de panel

Cada tipo tiene un icono propio, un nombre canónico y uno o más modos de vista disponibles.

---

## Modos de vista por tipo de panel

Esta es la característica central del sistema. Cada panel tiene un selector de vista — el usuario elige cómo quiere ver la información.

### Panel: Tweets / Social posts

**Modos disponibles:**

| Modo | Descripción | Cuándo usarlo |
|---|---|---|
| `list` | Lista vertical compacta, un tweet por fila | Default, muchos tweets |
| `cards` | Cards más grandes con más contexto | Pocos tweets importantes |
| `carousel` | Slides horizontales, un tweet a la vez | Explorar casualmente |
| `minimal` | Solo texto y handle, sin stats ni avatar | Máxima densidad |
| `media` | Prioriza imágenes y videos adjuntos | Tweets con media |

**Selector de vista:** botón `⊞` en el header abre un popover con los 5 modos como iconos seleccionables. El modo activo queda resaltado con `accent-color`.

**Anatomía de un tweet en modo `list` (default):**
```
[avatar 22px] [nombre weight 500] [handle muted] [tiempo ghost]
[texto del tweet — 11px, secondary, line-height 1.55]
[♡ count]  [RT count]
```

**Anatomía en modo `carousel`:**
```
← [tweet individual centrado, más grande] →
[indicador de posición: ● ○ ○ ○]
```
- Navegación con swipe o flechas
- El tweet activo tiene borde `accent-border`
- Transición: slide horizontal 200ms ease

**Anatomía en modo `cards`:**
- Grid 2 columnas
- Card con fondo `surface-1`, borde `border-default`, border-radius 10px
- Más espacio, avatar más grande (32px), texto completo sin truncar

---

### Panel: Productos / E-commerce

**Modos disponibles:**

| Modo | Descripción |
|---|---|
| `list` | Lista vertical con imagen, nombre, precio, rating |
| `grid` | Grid 2×N de cards cuadradas |
| `carousel` | Productos en slider horizontal |
| `compare` | Tabla de comparación lado a lado |
| `minimal` | Solo nombre y precio, sin imagen |

**Anatomía en modo `list`:**
```
[imagen 48px] [nombre 11px weight 500]
              [precio 13px accent-text]
              [rating · prime · entrega muted]
```

**Anatomía en modo `compare`:**
- Columnas = productos
- Filas = atributos (precio, rating, entrega, storage, color)
- Diferencias resaltadas con `accent-bg`
- Header de columna con la imagen del producto

**Producto destacado (top pick del agente):**
- Borde izquierdo 2px `accent-color`
- Badge pequeño `mejor opción` en `accent-bg`/`accent-text`

---

### Panel: Video / Media

**Modos disponibles:**

| Modo | Descripción |
|---|---|
| `player` | Reproductor con controles completos |
| `mini` | Miniplayer 160×90px, esquina del canvas |
| `focus` | Ocupa 60-70% del canvas, sin chrome extra |
| `pip` | Picture-in-picture, siempre encima de otros paneles |

**Overlay del agente sobre el video:**
- Badge top-left: `[dot pulsante] Astral está viendo contigo`
- Fondo `rgba(8,8,16,0.75)`, borde `border-default`, border-radius 8px
- 10px `text-ghost`, no estorba
- Desactivable desde settings

**Barra de progreso:**
- 2px de altura, fondo `rgba(255,255,255,0.08)`
- Fill con `accent-color`

---

### Panel: Chat / Conversación

El chat es un panel más — no tiene posición fija. Por default aparece anclado a la derecha pero el usuario puede moverlo a cualquier lado o minimizarlo.

**Modos disponibles:**

| Modo | Descripción |
|---|---|
| `sidebar` | Columna vertical 280px, default |
| `bubble` | Minimizado, solo los últimos 2 mensajes visibles, semi-transparente |
| `floating` | Panel libre sin anclaje, redimensionable |
| `hidden` | Completamente oculto — el input sigue funcionando |

**Anatomía de mensajes:**

```
Mensaje usuario:
  alineado derecha · borde 10px 10px 2px 10px
  fondo surface-1, borde border-default
  texto 11px text-primary

Mensaje agente normal:
  alineado izquierda · borde 2px 10px 10px 10px
  fondo surface-1, borde border-subtle
  texto 11px text-secondary

Mensaje agente proactivo (habló primero):
  alineado izquierda
  borde izquierdo 2px accent-color
  borde radius 2px 8px 8px 2px
  fondo surface-1, borde accent-border
  texto 11px — nombre del agente en accent-text

Acción en curso:
  pill pequeño con dots animados y texto de la acción
  fondo accent-bg, borde accent-border
  "buscando en Twitter · Nova" / "renderizando..."

Context pill (separador):
  centrado · borde radius 20px
  fondo surface-1 · texto 9px ghost
  "video detectado · contexto activo"
  "tip: dile compra el de 256GB para continuar"
```

**Modo `bubble`:**
- Solo los últimos 2 mensajes visibles
- Opacidad decreciente hacia arriba (el más viejo al 35%, el reciente al 75%)
- Sin borde de panel, flota directamente sobre el canvas
- Click para expandir a modo `sidebar`

---

### Panel: Mapa / Ubicación

**Modos disponibles:** `map` · `list` · `cards` · `mini`

En modo `map`: render del mapa ocupa todo el panel. Pins con `accent-color`. Info card aparece al hacer clic en un pin.

---

### Panel: Datos / Dashboard

Para cuando el agente renderiza información financiera, métricas, etc.

**Modos disponibles:** `cards` · `table` · `chart` · `minimal`

**Cards de métricas:**
- Fondo `surface-1`, borde-radius md, padding 14px
- Label 11px `text-ghost` arriba
- Valor 18px weight 500 `text-primary` abajo
- Cambio +/- en verde `#1D9E75` o rojo `#E24B4A`

---

## Panel de configuración (Settings)

Abre desde el botón ⚙ en el topbar. Aparece como panel flotante anclado arriba-derecha. No es modal — el usuario puede seguir usando la app mientras está abierto.

### Sección: Acento de color
5 círculos de color seleccionables. El activo tiene borde `rgba(255,255,255,0.5)`. Al cambiar, toda la UI actualiza en tiempo real sin recarga.

### Sección: Comportamiento del agente

Cada opción es un toggle independiente:

| Toggle | Default | Descripción |
|---|---|---|
| Responde mientras piensa | ON | El agente emite tokens antes de terminar de razonar |
| Habla primero si detecta algo | ON | El agente envía mensaje proactivo al detectar contexto relevante |
| Animaciones de procesando | ON | Dots animados y states de acción visibles |
| Feedback visual en tiempo real | ON | Presence strip muestra qué hace el agente |
| Voz del agente (TTS) | OFF | El agente responde también por audio |
| Presence strip | ON | La barra de presencia debajo del topbar |
| Overlay en video | ON | "Astral está viendo contigo" sobre el video |

### Sección: Layout de paneles

| Toggle | Descripción |
|---|---|
| Snap a grid | Paneles se alinean al soltar |
| Snap entre paneles | Alineación automática entre paneles |
| Guardar layout | Persiste posiciones en astral-sentinel |

---

## Comportamiento proactivo del agente

Cuando `"Habla primero si detecta algo"` está ON, el agente puede iniciar mensajes sin que el usuario pregunte. Estos mensajes tienen diseño distinto (borde izquierdo de acento) para que sea claro que el agente tomó la iniciativa.

**Triggers de mensajes proactivos:**

| Trigger | Mensaje ejemplo |
|---|---|
| Video detectado | `"Estoy viendo el review contigo. ¿Buscamos tweets o precios?"` |
| Producto mencionado en video | `"Detecté el iPhone 17 Pro. ¿Lo buscamos en Amazon?"` |
| Precio mencionado | `"El precio que mencionó es $1,199. ¿Quieres ver alternativas?"` |
| Lugar mencionado | `"Mencionaron CDMX. ¿Muestro el mapa?"` |
| Notificación de servicio | `"Orbit: nueva transacción de $156 hace 5 min."` |
| Tendencia detectada | `"Este producto está trending en Twitter ahora mismo."` |

Estos mensajes son silenciosos en el chat si el usuario está en modo voz — se emiten como audio directamente.

---

## Animaciones y transiciones

### Principios
- Duración máxima: 300ms para transiciones de UI, 2.4s para animaciones de loop
- Easing: `ease` para la mayoría, `ease-in-out` para loops
- Solo `transform` y `opacity` — nunca animar `width`, `height` o `color` directamente
- Todas las animaciones de loop respetan `prefers-reduced-motion`

### Animaciones definidas

| Nombre | Elemento | Descripción |
|---|---|---|
| `orb-pulse` | Presence orb | Scale 1→0.5, opacity 1→0.4, loop 2.4s |
| `ctx-pulse` | Dot de contexto activo | Scale 1→0.8, opacity 1→0.5, loop 2s |
| `act-dots` | Dots de acción | Fade escalonado 0.2s delay entre cada dot |
| `stream-cursor` | Cursor streaming | Blink `▋` step-end 0.7s |
| `panel-appear` | Panel nuevo | FadeUp translateY(8px)→0, opacity 0→1, 200ms |
| `panel-minimize` | Panel minimizado | Scale 1→0.95, opacity 1→0, 150ms |
| `carousel-slide` | Cambio de item | TranslateX ±100%→0, 200ms ease |
| `tab-switch` | Cambio de tab en panel | Opacity 0→1, 150ms |

---

## Layout inicial por defecto

Cuando el usuario abre Astral por primera vez (o con un contexto vacío), el canvas está vacío excepto por:

1. La barra de input invitando a escribir
2. Un mensaje proactivo del agente flotando en el centro-inferior: `"Hola. Dime qué quieres ver o activa el micrófono."`

Cuando hay un contexto activo (video, documento, etc.), el agente sugiere un layout inicial:

**Ejemplo con video activo:**
```
┌─────────────────────────────────────────┬─────────────────┐
│                                         │                 │
│   Panel Video (modo focus)              │  Panel Chat     │
│   ~60% del canvas                       │  (modo sidebar) │
│                                         │  ~280px         │
│                                         │                 │
├─────────────────────────────────────────┴─────────────────┤
│   Panel Resultados (tweets/productos)                     │
│   ~35% altura, ancho completo                             │
│   con tabs y selector de vista                            │
└───────────────────────────────────────────────────────────┘
```

El usuario puede reorganizar todo desde el primer segundo. El layout se guarda automáticamente en `astral-sentinel` si `"Guardar layout"` está ON.

---

## Tokens de tipografía

| Uso | Size | Weight | Color |
|---|---|---|---|
| Logo | 13px | 500 | text-primary |
| Título de panel | 12px | 500 | text-secondary |
| Contexto topbar | 11px | 400 | text-muted |
| Presence text | 11px | 400 | text-muted |
| Nombre en tweet | 11px | 500 | text-secondary |
| Cuerpo de tweet | 11px | 400 | text-secondary |
| Handle / tiempo | 10px | 400 | text-ghost |
| Stats de tweet | 10px | 400 | text-ghost |
| Nombre de producto | 11px | 500 | text-secondary |
| Precio | 13px | 500 | accent-text |
| Badge / pill | 9-10px | 400 | depende del contexto |
| Mensaje usuario | 11px | 400 | text-primary |
| Mensaje agente | 11px | 400 | text-secondary |
| Input field | 12px | 400 | text-primary |

---

## Relaciones con otros paquetes

```
astral-ui (Solid.js + render-engine)
  ← astral-mind         ComponentConfigPatch · mensajes proactivos
  ← astral-sentinel     layout guardado · preferencias de color y toggles
  → ComponentConfig     cada panel = ComponentConfig con mode seleccionado
  → UADP schema         tipo de panel determina qué data schema renderiza
```

El modo de vista seleccionado (`list`, `carousel`, `cards`, etc.) se guarda como parte del `ComponentConfig` del panel en `astral-sentinel`. Al reconectar desde otro dispositivo, los paneles reaparecen en la misma posición y con el mismo modo de vista.

---

## Pendiente — para definir con Pencil MCP

- Gestos táctiles en mobile (Tauri Android/iOS)
- Comportamiento de paneles en pantalla pequeña — ¿stack automático?
- Transición entre capa texto ↔ capa voz ↔ capa diseño
- Micro-interacciones: hover states, focus rings, ripple en botones
- Modo dark/light — actualmente solo dark, ¿habrá light?
- Tipografía custom de Astral vs system font

---

*Parte del ecosistema Astral · para diseñar en Pencil MCP*