# @astral/uadp-core

Tipos TypeScript y schemas Zod para el Universal Agentic Data Protocol (UADP) v0.3.

Este paquete es la fuente de verdad de tipos para todo el ecosistema Astral: el browser, el agente, el render engine, y cualquier servicio que implemente UADP.

## Instalacion

```bash
pnpm add @astral/uadp-core
```

## Modulos

### Tipos UADP Base (`types.ts`)

Objetos de datos del protocolo. Cada tipo tiene un schema Zod + tipo TypeScript inferido.

| Tipo | Descripcion | Categoria |
|------|-------------|-----------|
| `UadpObject` | Base — todos los objetos UADP heredan de este | Core |
| `UadpResponse` | Wrapper de respuesta con items + cursor | Core |
| `UadpPost` | Post de red social (Twitter, Reddit, Mastodon) | Text Social |
| `UadpArticle` | Articulo de noticias o blog | Informational |
| `UadpTransaction` | Transaccion bancaria | Banking |
| `UadpAccount` | Cuenta bancaria | Banking |
| `UadpProduct` | Producto de e-commerce | Commerce |
| `UadpMediaPost` | Post visual (Instagram, TikTok) | Visual Social |
| `UadpSearchResult` | Resultado de busqueda | Search |
| `UadpMediaItem` | Video, pelicula, episodio, serie, temporada… con `playback` (stream / embed / origin) | Streaming |
| `UadpChannel` | Un servicio que es un canal de TV: nombre, arte y *rails* | Streaming |
| `UadpScheduleEntry` | Un hueco de la guia (EPG): hora de emision y donde verlo | Streaming |

Tipos compartidos: `Author`, `Money`, `Merchant`, `Playback` (`playback.ts`: `PlaybackSchema`, `resolvePlayback`, `playbackFromLegacy`).

```typescript
import { UadpPostSchema, type UadpPost } from '@astral/uadp-core';

// Validar datos entrantes
const post = UadpPostSchema.parse(rawData);

// Tipo garantizado
console.log(post.author.handle); // string
console.log(post.likes);         // number
```

### Rendering AI-Driven (`rendering.ts`)

Sistema de renderizacion v3 — donde la IA tiene control total sobre como se presenta la informacion.

#### Layouts canonicos

12 layout types que el servicio declara en su manifest:

| Layout | Patron visual | Servicios tipicos |
|--------|--------------|-------------------|
| `timeline` | Feed vertical de cards | Twitter, Reddit, Mastodon |
| `media_grid` | Grid de imagenes/video | Instagram, TikTok, Pinterest |
| `finance_dashboard` | Cards de cuenta + lista de transacciones | Bancos, Revolut, PayPal |
| `video_gallery` | Thumbnails de video con info de canal | YouTube |
| `music_player` | Lista de tracks con controles de playback | Spotify |
| `product_catalog` | Cards de producto con precio y rating | Amazon, Allegro, Etsy |
| `article_reader` | Cards de articulo con vista de lectura | BBC, NYT, Medium |
| `email_inbox` | Filas de email con tabs de carpeta | Gmail |
| `chat_threads` | Lista de conversaciones con vista de chat | WhatsApp, Slack |
| `poster_grid` | Grid de posters con ratings | Netflix, Disney+ |
| `trip_list` | Cards origen-destino con tarifa | Uber, Ryanair |
| `calendar_agenda` | Vista agenda con eventos coloreados | Google Calendar |

#### Composable Views

Vistas alternativas que la IA activa segun el intent del usuario. Van mas alla de los 12 layouts canonicos.

```typescript
import type { ComposableView } from '@astral/uadp-core';

const compareView: ComposableView = {
  id: 'compare',
  layout: 'comparison',
  max_items: 5,
  fields: ['title', 'price', 'rating', 'review_count'],
  activate_when: 'user wants to compare products',
};
```

| Composable Layout | Uso |
|-------------------|-----|
| `table` | Filas/columnas ordenables — export, filtrado |
| `chart` | Bar, line, pie, area, scatter — tendencias, metricas |
| `card_single` | Card unica con contenido AI — recomendaciones |
| `comparison` | Cards lado a lado con campos alineados |
| `kanban` | Columnas drag-and-drop por status |
| `map` | Pins geograficos con popups |
| `calendar` | Grid de calendario con marcadores |
| `stats_row` | Fila horizontal de metricas clave |

#### Layout Fragments

Secciones independientes dentro de un layout que la IA puede reorganizar, colapsar u ocultar segun el dispositivo y contexto.

```typescript
import type { LayoutFragments } from '@astral/uadp-core';

const fragments: LayoutFragments = {
  header: { type: 'balance_summary', fields: ['$.balance', '$.currency'] },
  main: { type: 'transaction_list', card: { title: '$.label', meta: ['$.amount | money'] } },
  sidebar: { type: 'budget_chart', data: '$.budgets', collapsible: true },
  footer: { type: 'quick_actions', actions: ['transfer.initiate'] },
  ai_can_rearrange: true,
  ai_can_hide_fragments: true,
};
```

#### AI Render Hints

Reglas contextuales que la IA evalua para adaptar el rendering.

```typescript
import type { AiRenderHints } from '@astral/uadp-core';

const hints: AiRenderHints = {
  context_rules: [
    { when: 'items.length > 20', suggest: 'compact', reason: 'Large feeds benefit from density' },
    { when: 'item.amount.value > 1000', highlight: true, style: 'warning', reason: 'Large transactions' },
  ],
  smart_grouping: {
    enabled: true,
    group_by: ['$.category', '$.ts | date_group_day'],
    collapse_after: 5,
  },
  ai_summary_position: 'before_list',
  allow_ai_reorder: true,
};
```

#### Conditional Fields

Campos que solo aparecen cuando se cumple una condicion sobre los datos.

```typescript
import type { ConditionalField } from '@astral/uadp-core';

const field: ConditionalField = {
  field: '$.balance_after | money',
  show_when: "$.direction == 'out' && $.amount.value > 500",
  badge: false,
  style: 'warning',
};
```

#### AI Transform

Campos derivados calculados antes del rendering — formulas deterministas o valores AI-computed.

```typescript
import type { AiTransform } from '@astral/uadp-core';

const transform: AiTransform = {
  derived_fields: [
    {
      name: 'budget_pct',
      type: 'formula',
      formula: '($.amount.value / context.monthly_budget) * 100',
      format: 'percent',
      label: '% del presupuesto',
    },
    {
      name: 'trend',
      type: 'ai_computed',
      prompt: 'Compare this transaction to user average for this merchant',
      label: 'Tendencia de gasto',
      cache_ttl: 300,
    },
  ],
};
```

#### Adaptive Density

Densidad automatica segun viewport, dataset, u hora del dia.

```typescript
import type { AdaptiveDensity } from '@astral/uadp-core';

const density: AdaptiveDensity = {
  default: 'comfortable',
  rules: [
    { when: 'viewport.width < 768', use: 'compact', reason: 'Mobile viewport' },
    { when: 'items.length > 50', use: 'compact', reason: 'Large dataset' },
  ],
};
```

#### Interaction Model

Mapeo de gestos e interacciones por plataforma.

```typescript
import type { InteractionModel } from '@astral/uadp-core';

const interactions: InteractionModel = {
  tap: 'open_detail',
  long_press: 'show_actions_menu',
  swipe_left: { action: 'archive', confirm: false },
  swipe_right: { action: 'bookmark', confirm: false },
  hover: 'preview_detail',
  double_tap: { action: 'post.like', animation: 'heart_burst' },
  ai_contextual: {
    enabled: true,
    rules: ['If item has video, tap plays inline instead of opening detail'],
  },
};
```

#### Render Capabilities

Lo que el browser/dispositivo puede renderizar. Se envia al agente al iniciar sesion.

```typescript
import type { RenderCapabilities } from '@astral/uadp-core';

const caps: RenderCapabilities = {
  screen: true,
  touch: false,
  voice_output: true,
  max_columns: 3,
  viewport_width: 1920,
  supports_video_embed: true,
  supports_charts: true,
  dark_mode: true,
  accessibility_level: 'wcag_aa',
  animation_support: 'full',
  platform: 'desktop',
};
```

#### AI Format Pipes

Pipes de formato — deterministas + AI-powered:

| Pipe | Tipo | Descripcion |
|------|------|-------------|
| `number` | Determinista | 1234567 -> "1.2M" o "1,234,567" |
| `money` | Determinista | `.value` + `.currency` -> "$1,234.56" |
| `duration` | Determinista | seconds -> "3:42" |
| `date` | Determinista | unix -> "2h ago" |
| `date_abs` | Determinista | unix -> "Mar 29, 2026" |
| `stars` | Determinista | number -> estrella visual |
| `initials` | Determinista | "John Doe" -> "JD" |
| `percent` | Determinista | 0.85 -> "85%" |
| `ai:summarize` | AI | Resumen inteligente al espacio disponible |
| `ai:sentiment_emoji` | AI | Sentiment del contenido como emoji |
| `ai:top_relevant` | AI | Selecciona los N items mas relevantes |
| `ai:relative_context` | AI | "2x mas que tu promedio" |
| `ai:translate` | AI | Traduce al idioma del usuario |

#### Cross-Service Views

Vistas unificadas que mezclan datos de multiples servicios.

```typescript
import type { CrossServiceView } from '@astral/uadp-core';

const financialView: CrossServiceView = {
  id: 'all_finances',
  name: 'Mi resumen financiero',
  sources: [
    { service: 'pkobp', action: 'transactions.list', uadp_type: 'uadp:transaction' },
    { service: 'revolut', action: 'transactions.list', uadp_type: 'uadp:transaction',
      field_mapping: { 'ext.revolut.category': 'category' } },
  ],
  unified_layout: 'finance_dashboard',
  merge_strategy: 'interleave_by_ts',
  ai_instructions: 'Group by category, highlight transactions > 500 PLN',
};
```

### Manifest (`manifest.ts`)

Schema del autodiscovery manifest `/.well-known/uadp.json`.

```typescript
import { UadpManifestSchema, type UadpManifest } from '@astral/uadp-core';

const manifest = UadpManifestSchema.parse(rawManifest);
// manifest.ai_hints?.rendering?.composable_views
// manifest.ai_hints?.rendering?.ai_render_hints?.context_rules
// manifest.ai_hints?.rendering?.fragments
```

Incluye:
- `AiHints` — instrucciones del servicio al agente (persona, rendering, key_concepts, safety_rules)
- `PrescriptiveRendering` — spec completa v3 (layout + card + composable_views + fragments + ai_render_hints + ai_transform + interaction_model + adaptive_density)
- `PaginationConfig` — cursor/offset/page strategy
- `AuthConfig` — webauthn/oauth2/api_key/national_eid
- `RealtimeConfig` — SSE/WebSocket/polling

### Compatibilidad hacia delante (`compat.ts`)

Un vocabulario, dos lectores (UADP_Flexibility.md §23). Todos los objetos de `navigation`, `theme`, `languages`, `i18n` y `translation` son **cerrados** (`closed()`): las claves que nombra la spec más `$comment`. Lo que cambia es quién lee:

```typescript
import { readBlock, lintBlock, NavigationSchema } from '@astral/uadp-core';

// Un cliente en campo: una clave que no conoce se descarta y se registra; el bloque sobrevive.
const r = readBlock(NavigationSchema, manifest.navigation);
if (r.ok) render(r.data, r.ignored); // r.ignored: [{ path: ['nodes', 3], key: 'short_lable' }]

// Quien publica un manifest: una clave fuera del vocabulario es un error, con nombre y sitio.
const lint = lintBlock(NavigationSchema, manifest.navigation);
if (!lint.ok) fail(lint.unknown); // "nodes[3].short_lable no es un campo"
```

`readBlock` nunca lanza, nunca muta el documento, y sigue rechazando lo que ningún lector puede leer: un tipo incorrecto en una clave conocida, un suelo superado, una regla cruzada rota. La clave ignorada no llega a `data` ni su valor al informe (§23.4).

### ComponentConfig (`component-config.ts`)

Configuracion del usuario para personalizar el rendering. JSON puro, serializable, sincronizable entre dispositivos.

```typescript
import type { ComponentConfig } from '@astral/uadp-core';

const config: ComponentConfig = {
  uadp_type: 'uadp:post',
  config_version: '2.0',
  layout: 'compact',
  columns: 1,
  density: 'compact',
  fields: [
    { field: 'body', visible: true, position: 'body', style: 'normal' },
    { field: 'author', visible: true, position: 'header', style: 'bold' },
    { field: 'likes', visible: false, position: 'footer', show_when: "$.likes > 100" },
  ],
  theme: {
    accent: '#7F77DD',
    surface: 'elevated',
    border_radius: 'medium',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'expand',
  show_actions: false,
  media_autoplay: false,
  // v2 fields
  interaction_model: { tap: 'open_detail', swipe_left: { action: 'archive' } },
  active_view: null,
};
```

### UserProfile (`component-config.ts`)

Perfil completo del usuario con configs, layouts, preferencias y vistas cross-service.

```typescript
import type { UserProfile } from '@astral/uadp-core';

const profile: UserProfile = {
  user_id: 'user:sha256:abc123',
  profile_version: '2.0',
  last_synced: 1743400000,
  configs: { 'uadp:post': postConfig, 'uadp:transaction': txConfig },
  layouts: [{ id: 'work', name: 'Layout trabajo', sections: [...], created_at: 1743000000 }],
  active_layout: 'work',
  preferences: { language: 'es', theme: 'auto', audio_enabled: true },
  services: [{ service_id: 'twitter', domain: 'twitter.com', connected_at: 1743000000 }],
  cross_service_views: [financialView],
  render_capabilities: desktopCaps,
};
```

## Orden de precedencia en rendering

Cuando hay conflictos entre capas, el orden de precedencia es (de menor a mayor):

| Prioridad | Fuente |
|-----------|--------|
| 1 (lowest) | Defaults del tipo UADP |
| 2 | Service manifest `ai_hints.rendering` |
| 3 | AI context decisions (`adaptive_density`, `context_rules`) |
| 4 | AI render hints (composable view activation) |
| 5 (highest) | User `ComponentConfig` — el usuario siempre gana |

## Pipeline de rendering v3

```
1. CAPABILITIES    browser -> agent      RenderCapabilities (screen, touch, viewport)
2. MANIFEST        service -> agent      PrescriptiveRendering (layout, card, views, fragments)
3. AI DECISIONS    agent evaluates       context_rules, composable_views, ai_transform, density
4. USER OVERRIDES  profile -> agent      ComponentConfig (user always wins)
5. RENDER          browser executes      Solid.js fine-grained reactivity
6. CROSS-SERVICE   if applicable         merge N services -> unified layout
```

## Especificacion completa

| Documento | Contenido |
|-----------|-----------|
| `docs/UADP_Architecture.md` | Protocolo, autenticacion WebAuthn, autodiscovery, formato de datos |
| `docs/UADP_Flexibility.md` | Modelo de flexibilidad, ai_hints, composable views, AI pipes, interaction model |
| `docs/UADP_Schema_Registry.md` | 10 categorias, 52 tipos, 12 layouts, 8 composable views |
| `docs/Astral_RenderLayer.md` | ComponentConfig, Solid.js engine, render capabilities, cross-service views |
