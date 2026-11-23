# Astral RenderLayer


Astral


Render Layer Architecture


ComponentConfig System  ·  Solid.js Engine  ·  User Profile Sync  ·  AI-Driven Rendering  —  v0.2


Astral Render Layer es la innovación real del proyecto — componentes como datos serializables, no como código


## 1.  La idea central


En todos los frameworks existentes — React, Vue, Solid, Angular — un componente es código. El developer escribe JSX o templates. El usuario nunca toca la definición del componente.


En Astral, un componente es datos. El usuario dice con voz cómo quiere ver su información. El agente traduce eso a un objeto JSON llamado ComponentConfig. Solid renderiza ese objeto. La config viaja en el perfil del usuario y se restaura en cualquier dispositivo al hacer login con passkey.


La distinción fundamental: en React el componente es código que el developer escribe una vez. En Astral el componente es configuración que el usuario define en tiempo de ejecución, persiste en su perfil, y se sincroniza entre dispositivos.


## 2.  Las tres capas del Render Layer


| Capa | Qué es | Quién la define | Cómo cambia |
| --- | --- | --- | --- |
| Primitivas Solid | createSignal, createEffect, JSX → DOM directo. Sin VDOM. | Solid.js (externo) | No cambia. Es el motor. |
| Componentes base | Un componente Solid por cada `layout` type. Timeline, VideoGallery, MusicPlayer... | Equipo de Astral | Nuevos layouts al agregar categorías UADP. |
| Composable Views (v3) | Vistas alternativas (tabla, chart, comparación, kanban) que la IA activa según intent del usuario. | El servicio via manifest | Se declaran en `rendering.composable_views`. La IA elige cuál activar. |
| Layout Fragments (v3) | Secciones independientes (header, main, sidebar, footer) que la IA puede reorganizar por dispositivo/contexto. | El servicio via manifest | Se declaran en `rendering.fragments`. La IA reordena/oculta según capabilities. |
| AI Render Hints (v3) | Reglas contextuales que la IA evalúa: cuándo agrupar, cuándo destacar, cuándo cambiar de vista. | El servicio via manifest | Se declaran en `rendering.ai_render_hints`. |
| AI Transform (v3) | Campos derivados (fórmulas o AI-computed) que se calculan antes del render. | El servicio via manifest | Se declaran en `rendering.ai_transform`. |
| UADP Rendering Hints (v2) | El servicio declara en `ai_hints.rendering` qué layout usar y cómo mapear campos. | El servicio via manifest | Se actualiza con el manifest. El browser lo lee directamente. |
| ComponentConfig | JSON que describe las preferencias del usuario sobre cómo personalizar la vista. | El usuario via el agente | Cambia por voz. Se guarda en perfil UADP. Override sobre rendering hints. |
| Render Capabilities (v3) | El browser declara qué puede renderizar (pantalla, touch, voz, charts, maps). El agente adapta el rendering. | El browser al iniciar sesión | Se envía al agente. El agente decide sin if/else en el browser. |


### 2.1  Flujo de decisión de rendering (v3)

```
Servicio publica manifest
  └─ ai_hints.rendering.layout = "video_gallery"
  └─ ai_hints.rendering.card = { title: "$.title", image: "$.thumbnail_url", ... }
  └─ ai_hints.rendering.detail = { media: "$.youtube_url", media_type: "video_embed" }
  └─ ai_hints.rendering.composable_views = [{ id: "stats", layout: "chart", ... }]  ← NEW v3
  └─ ai_hints.rendering.fragments = { header: {...}, main: {...}, sidebar: {...} }   ← NEW v3
  └─ ai_hints.rendering.ai_render_hints = { context_rules: [...], smart_grouping: {...} }  ← NEW v3
  └─ ai_hints.rendering.ai_transform = { derived_fields: [...] }  ← NEW v3
  └─ ai_hints.rendering.interaction_model = { tap: "open_detail", swipe_left: {...} }  ← NEW v3

Browser envía render_capabilities al agente  ← NEW v3
  └─ { screen: true, touch: false, max_columns: 3, platform: "desktop", ... }

Agente evalúa + decide
  └─ Lee context_rules → decide si cambiar layout o destacar items
  └─ Lee composable_views → ¿el intent del usuario pide una vista alternativa?
  └─ Lee fragments → ¿hay que ocultar/reorganizar secciones por capabilities?
  └─ Calcula ai_transform.derived_fields → campos calculados antes del render
  └─ Aplica adaptive_density → ajusta density según viewport/dataset
  └─ Selecciona interaction_model según platform (touch vs desktop)

Browser recibe datos + hints + decisiones del agente
  └─ Lee rendering.layout → selecciona el componente visual (VideoGallery)
  └─ Lee rendering.card → mapea campos del item a posiciones UI (con conditional fields)
  └─ Lee rendering.detail → configura la vista expandida
  └─ Aplica ComponentConfig del usuario (si existe) → overrides de tema, density, campos visibles
  └─ Renderiza AI pipes (| ai:summarize, | ai:sentiment_emoji) con fallback a raw value

Resultado: cero if/else en el browser. El servicio define, la IA adapta, el usuario personaliza, el browser ejecuta.
```

Evolución:
- v1: browser adivinaba layout con `if (category.includes('banking'))` — 15 ramas.
- v2: servicio dice `layout: "finance_dashboard"` — el browser renderiza directamente.
- v3: servicio declara opciones, la IA decide cuál usar según contexto + capabilities — el browser solo ejecuta.


## 3.  Render Capabilities — Negociación Browser-Agente (v3)


El browser declara qué puede renderizar. El agente usa esto para tomar decisiones de rendering sin que el browser tenga lógica condicional.


Detección de capabilities — al iniciar sesión

```typescript
// apps/desktop/src/lib/capabilities.ts

import type { RenderCapabilities } from '@astral/uadp-core';

export function detectCapabilities(): RenderCapabilities {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return {
    screen: true,
    touch,
    voice_output: 'speechSynthesis' in window,
    voice_input: 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window,
    max_columns: vw >= 1200 ? 3 : vw >= 768 ? 2 : 1,
    viewport_width: vw,
    viewport_height: vh,
    supports_video_embed: true,
    supports_charts: true,
    supports_maps: true,
    dark_mode: window.matchMedia('(prefers-color-scheme: dark)').matches,
    accessibility_level: 'wcag_aa',
    animation_support: reduced ? 'reduced' : 'full',
    platform: touch ? (vw < 768 ? 'mobile' : 'tablet') : 'desktop',
  };
}
```

El agente recibe esto al inicio y lo usa en todas las decisiones de rendering. El browser no necesita if/else por dispositivo — el agente ya tomó esas decisiones.


## 4.  Cross-Service View — Vistas Unificadas (v3)


El usuario puede crear vistas que mezclan datos de múltiples servicios. Esto se configura en el perfil del usuario, no en los manifests individuales.


Ejemplo: vista financiera unificada

```typescript
// El usuario dice: "quiero ver todos mis gastos juntos — PKO, Revolut y PayPal"
// El agente genera este CrossServiceView en el perfil:

const financialView: CrossServiceView = {
  id: 'all_finances',
  name: 'Mi resumen financiero',
  sources: [
    { service: 'pkobp', action: 'transactions.list', uadp_type: 'uadp:transaction' },
    { service: 'revolut', action: 'transactions.list', uadp_type: 'uadp:transaction',
      field_mapping: { 'ext.revolut.category': 'category' } },
    { service: 'paypal', action: 'transactions.list', uadp_type: 'uadp:transaction' },
  ],
  unified_layout: 'finance_dashboard',
  merge_strategy: 'interleave_by_ts',
  ai_instructions: 'Group by category, sum totals per service, highlight any transaction > 500 PLN',
};
```

El browser llama a los 3 servicios en paralelo, el agente aplica field_mapping para normalizar campos, los mezcla según merge_strategy, y los renderiza con un solo layout.


## 5.  ComponentConfig — el schema


ComponentConfig es el corazón de la innovación. Es un objeto JSON puro, sin código ejecutable, que describe completamente cómo renderizar un tipo UADP. Se puede serializar, guardar, sincronizar, versionar, y compartir.


ComponentConfig — schema TypeScript completo

```
// packages/uadp-core/src/component-config.ts
```
```
export interface ComponentConfig {
  // Identidad
  uadp_type: string;           // 'uadp:post' | 'uadp:transaction' | ...
  config_version: string;      // para migraciones futuras
```
```
  // Layout
  layout: 'card' | 'row' | 'compact' | 'expanded' | 'minimal';
  columns?: 1 | 2 | 3;        // columnas del grid cuando hay multiples items
  density: 'comfortable' | 'compact' | 'spacious';
```
```
  // Campos visibles
  fields: FieldConfig[];
```
```
  // Tema visual
  theme: ThemeConfig;
```
```
  // Comportamiento
  on_tap: 'expand' | 'open_detail' | 'nothing';
  show_actions: boolean;       // like, reply, share buttons
  media_autoplay: boolean;
```
```
  // Extensiones del servicio (de ai_hints)
  ext_display?: Record<string, ExtFieldDisplay>;

  // --- New in v2 ---

  // Interaction model (#9) — gesture and interaction mapping
  interaction_model?: InteractionModel;

  // Adaptive density (#6) — auto-adjust density based on context
  adaptive_density?: AdaptiveDensity;

  // Active composable view — which alternative view is currently active
  active_view?: string;  // composable_view id or null for default
}
```
```
export interface FieldConfig {
  field: string;               // nombre del campo UADP (ej: 'body', 'author', 'ts')
  visible: boolean;
  position: 'header' | 'body' | 'footer' | 'meta';
  style?: 'normal' | 'muted' | 'bold' | 'accent';
  format?: string;             // ej: 'relative_time', 'currency_pln', 'truncate_120'
                               // AI pipes: 'ai:summarize', 'ai:sentiment_emoji', 'ai:translate'
  show_when?: string;          // conditional visibility: "$.direction == 'out'"  (v3)
}
```
```
export interface ThemeConfig {
  accent: string;              // color hex, ej: '#7F77DD'
  surface: 'default' | 'elevated' | 'flat';
  border_radius: 'none' | 'small' | 'medium' | 'large' | 'pill';
  font_size: 'small' | 'normal' | 'large';
  dark_mode: 'auto' | 'always' | 'never';
}
```

`ThemeConfig` es la capa del **usuario**: su acento, su radio, su tamaño de letra. La identidad del **servicio** — paleta por esquema, tipografía, forma y movimiento — se declara en `ai_hints.rendering.theme` (UADP_Flexibility.md §17) en un vocabulario cerrado. El orden de resolución es: preferencias del usuario (`UserPreferences.service_theme`, `ComponentConfig.theme`) → suelo del cliente (`THEME_FLOOR`, *reduced motion*, límite del panel) → `rendering.theme` → `rendering.accent` → tema base. El suelo no es negociable en ningún nivel: el usuario puede pedir menos identidad, nunca menos contraste.

**Tamaño del texto (`preferences.font_size`).** Es el tamaño base de la escala tipográfica del contenido UADP, y se elige en Ajustes, General, "Tamaño del texto" (XS, S, M, L, XL, con vista previa). `small | normal | large` siguen siendo los valores originales del protocolo; `x-small` y `x-large` los amplían y solo los lee el cliente (ningún servicio ve `UserPreferences`; un valor desconocido se trata como `normal`). El renderer lo aplica en los paneles de servicio, dentro de `ServiceThemedRegion` (prop `textSize`): la región define `--uadp-text-scale` (`base / 14`, 1 en `normal`) y su propio `font-size`, cada tamaño en px de los componentes es `calc(Npx * var(--uadp-text-scale, 1))` (un test impide añadir tamaños sueltos), y los tokens `--font-*` se reescalan acotados a 10 a 34 px. Por eso el chrome de la aplicación no cambia y el cambio es inmediato, sin recargar. `normal` no emite nada y es idéntico al comportamiento anterior. La `typography.scale` que declara un servicio sigue eligiendo solo la razón entre pasos y se aplica sobre esta base. No se escalan los paneles de plugins ni los portales (fuera de la región). En el escritorio la preferencia se guarda en local (`astral:text-size`), como `service_theme` y `reduce_motion`; el `font_size` por componente de `ThemeConfig` conserva sus tres valores.

```
export interface ExtFieldDisplay {
  visible: boolean;
  label: string;               // label que ve el usuario
  position: 'body' | 'footer';
  format?: string;
}
```

Ejemplo de config generada por el agente cuando el usuario dice 'quiero ver los tweets compactos, sin likes, con mi color morado':


ComponentConfig generado por el agente — ejemplo real

```
{
  "uadp_type": "uadp:post",
  "config_version": "1.0",
  "layout": "compact",
  "columns": 1,
  "density": "compact",
  "fields": [
    { "field": "body",   "visible": true,  "position": "body",   "style": "normal" },
    { "field": "author", "visible": true,  "position": "header", "style": "bold" },
    { "field": "ts",     "visible": true,  "position": "footer", "format": "relative_time" },
    { "field": "likes",  "visible": false, "position": "footer" },
    { "field": "reposts","visible": false, "position": "footer" }
  ],
  "theme": {
    "accent": "#7F77DD",
    "surface": "elevated",
    "border_radius": "medium",
    "font_size": "normal",
    "dark_mode": "auto"
  },
  "on_tap": "expand",
  "show_actions": false,
  "media_autoplay": false
}
```

## 4.  El motor Solid — cómo se integra


Solid.js es el motor de reactividad. Cuando el ComponentConfig del usuario cambia (el agente modifica un campo), Solid actualiza exactamente los nodos del DOM afectados — sin re-renderizar el componente entero. Esto es crítico para feeds con 100+ items en tiempo real.


Post.tsx — componente Solid base

```
// packages/uadp-renderer/src/components/Post.tsx
// Componente base para uadp:post — acepta data + config como signals
```
```
import { Component, Show, For } from 'solid-js';
import type { UadpPost, ComponentConfig } from '@astral/uadp-core';
```
```
interface Props {
  data: UadpPost;
  config: ComponentConfig;   // este es un Signal de Solid — reactivo
}
```
```
export const PostComponent: Component<Props> = (props) => {
  // Solid NO re-ejecuta esta función cuando config cambia.
  // Solo actualiza los nodos DOM que leen el signal directamente.
```
```
  const visibleFields = () =>
    props.config.fields.filter(f => f.visible);
```
```
  const headerFields = () =>
    visibleFields().filter(f => f.position === 'header');
```
```
  const bodyFields = () =>
    visibleFields().filter(f => f.position === 'body');
```
```
  const footerFields = () =>
    visibleFields().filter(f => f.position === 'footer');
```
```
  return (
    <div
      class="astral-component"
      data-layout={props.config.layout}
      data-density={props.config.density}
      style={{ '--accent': props.config.theme.accent }}
    >
      <div class="component-header">
        <For each={headerFields()}>
          {(field) => <FieldRenderer field={field} data={props.data} />}
        </For>
      </div>
```
```
      <div class="component-body">
        <For each={bodyFields()}>
          {(field) => <FieldRenderer field={field} data={props.data} />}
        </For>
      </div>
```
```
      <Show when={props.config.show_actions}>
        <ActionBar data={props.data} config={props.config} />
      </Show>
```
```
      <div class="component-footer">
        <For each={footerFields()}>
          {(field) => <FieldRenderer field={field} data={props.data} />}
        </For>
      </div>
    </div>
  );
};
```

Auto-dispatch de tipos UADP

```
// packages/uadp-renderer/src/index.ts
// Auto-dispatch: uadp_type → componente correcto
```
```
import { PostComponent }        from './components/Post';
import { TransactionComponent } from './components/Transaction';
import { ArticleComponent }     from './components/Article';
import { ProductComponent }     from './components/Product';
import { UnknownComponent }     from './components/Unknown';
```
```
const REGISTRY: Record<string, Component<any>> = {
  'uadp:post':        PostComponent,
  'uadp:transaction': TransactionComponent,
  'uadp:article':     ArticleComponent,
  'uadp:product':     ProductComponent,
  // Se agrega un nuevo tipo UADP → se registra aquí
};
```
```
export const AstralComponent: Component<{ data: any; config: ComponentConfig }> = (props) => {
  const Renderer = () => REGISTRY[props.data.uadp_type] ?? UnknownComponent;
  return <Dynamic component={Renderer()} data={props.data} config={props.config} />;
};
```

## 5.  Streaming en tiempo real — SSE → Solid


Los datos UADP llegan por Server-Sent Events desde el crate uadp-client en Rust. Tauri los emite como eventos IPC al frontend. Solid los consume como un signal que se actualiza item a item. El usuario ve los datos aparecer progresivamente — como los tokens de un LLM, pero como cards.


Hook de streaming — SSE a través de Tauri IPC

```
// apps/desktop/src/hooks/useUADPStream.ts
```
```
import { createSignal, onCleanup } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import type { UadpObject } from '@astral/uadp-core';
```
```
export function useUADPStream(service: string, action: string) {
  const [items, setItems] = createSignal<UadpObject[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError]   = createSignal<string | null>(null);
```
```
  // Inicia el stream en Rust via Tauri IPC
  invoke('uadp_stream_start', { service, action });
```
```
  // Escucha cada objeto que llega del stream
  const unlisten = listen<UadpObject>('uadp:item', (event) => {
    setItems(prev => [...prev, event.payload]);
  });
```
```
  listen('uadp:stream_end', () => setLoading(false));
  listen('uadp:stream_error', (e) => setError(e.payload as string));
```
```
  // Cleanup al desmontar
  onCleanup(async () => {
    (await unlisten)();
    invoke('uadp_stream_stop', { service, action });
  });
```
```
  return { items, loading, error };
}
```

ServiceView — renderiza el stream

```
// apps/desktop/src/components/ServiceView.tsx
// Vista de un servicio — renderiza el stream en tiempo real
```
```
import { For, Show } from 'solid-js';
import { useUADPStream } from '../hooks/useUADPStream';
import { AstralComponent } from '@astral/uadp-renderer';
import { useUserProfile }  from '../hooks/useUserProfile';
```
```
export const ServiceView = (props: { service: string; action: string }) => {
  const { items, loading } = useUADPStream(props.service, props.action);
  const { getConfig }      = useUserProfile();
```
```
  return (
    <div class="service-view">
      <For each={items()}>
        {(item) => (
          <AstralComponent
            data={item}
            config={getConfig(item.uadp_type)}  // config del perfil del usuario
          />
        )}
      </For>
      <Show when={loading()}>
        <LoadingSkeleton />
      </Show>
    </div>
  );
};
```

## 6.  Perfil del usuario — ComponentConfigs entre dispositivos


El perfil del usuario es un documento JSON que vive en el servidor UADP del usuario. Contiene todos sus ComponentConfigs, preferencias de layout, colores, y configuraciones de servicios. Se descarga al hacer login con passkey y se sube cada vez que el usuario hace un cambio.


UserProfile schema

```
// packages/uadp-core/src/user-profile.ts
```
```
export interface UserProfile {
  user_id: string;
  profile_version: string;
  last_synced: number;           // unix timestamp
```
```
  // Un ComponentConfig por tipo UADP
  // Si no existe para un tipo, se usa el default del tipo
  component_configs: Record<string, ComponentConfig>;
```
```
  // Layouts guardados (el usuario puede tener varios)
  layouts: SavedLayout[];
  active_layout: string;         // ID del layout activo
```
```
  // Preferencias globales
  preferences: {
    language: string;
    theme: 'light' | 'dark' | 'auto';
    font_size: 'x-small' | 'small' | 'normal' | 'large' | 'x-large';
    reduce_motion: boolean;
    audio_enabled: boolean;
    audio_voice: string;
  };
```
```
  // Servicios conectados
  services: ServiceConnection[];

  // --- New in v3 ---

  // Cross-service views — unified rendering from multiple services
  cross_service_views?: CrossServiceView[];

  // Render capabilities — device/browser capabilities (detected at session start)
  render_capabilities?: RenderCapabilities;
}
```
```
export interface SavedLayout {
  id: string;
  name: string;               // 'Mi layout del trabajo', 'Layout móvil'
  sections: LayoutSection[];  // qué servicios y en qué posición
  created_at: number;
}
```
```
export interface LayoutSection {
  service: string;
  action: string;
  position: { col: number; row: number; width: number; height: number };
}
```

useUserProfile — sincronización entre dispositivos

```
// apps/desktop/src/hooks/useUserProfile.ts
// Gestiona el perfil del usuario con sincronización entre dispositivos
```
```
import { createStore } from 'solid-js/store';
import { invoke } from '@tauri-apps/api/core';
import type { UserProfile, ComponentConfig } from '@astral/uadp-core';
```
```
const DEFAULT_CONFIGS = await import('@astral/uadp-renderer/defaults');
```
```
export function useUserProfile() {
  const [profile, setProfile] = createStore<UserProfile | null>(null);
```
```
  // Carga el perfil desde el servidor UADP (post-login)
  async function load() {
    const data = await invoke<UserProfile>('profile_load');
    setProfile(data);
  }
```
```
  // Obtiene la config para un tipo UADP
  // Si el usuario no la personalizó, usa el default del tipo
  function getConfig(uadpType: string): ComponentConfig {
    return profile?.component_configs[uadpType]
      ?? DEFAULT_CONFIGS[uadpType]
      ?? DEFAULT_CONFIGS['uadp:unknown'];
  }
```
```
  // Actualiza una config (llamado por el agente)
  async function updateConfig(uadpType: string, patch: Partial<ComponentConfig>) {
    setProfile('component_configs', uadpType, prev => ({ ...prev, ...patch }));
    // Sincroniza con el servidor en background
    await invoke('profile_sync', { profile });
  }
```
```
  // El agente llama esto cuando el usuario dice
  // 'pon los tweets en dos columnas con fondo oscuro'
  async function applyVoiceCommand(command: string, uadpType: string) {
    // El agente convierte el comando a un patch de ComponentConfig
    const patch = await invoke<Partial<ComponentConfig>>('agent_config_command', {
      command,
      uadp_type: uadpType,
      current_config: getConfig(uadpType),
    });
    await updateConfig(uadpType, patch);
  }
```
```
  return { profile, load, getConfig, updateConfig, applyVoiceCommand };
}
```

## 7.  El agente → ComponentConfig bridge


Cuando el usuario habla o escribe para cambiar cómo ve algo, el agente no genera HTML ni JSX. Genera un patch de ComponentConfig. Este es el puente entre el lenguaje natural y el render engine.


Rust: agent_config_command — voz a patch JSON

```
// crates/agent-runtime/src/config_command.rs
// Convierte un comando de voz a un patch de ComponentConfig
```
```
#[tauri::command]
pub async fn agent_config_command(
    command: String,
    uadp_type: String,
    current_config: ComponentConfig,
) -> Result<ComponentConfigPatch, Error> {
```
```
    let prompt = format!(r#"
        El usuario quiere cambiar cómo ve '{uadp_type}'.
        Config actual: {}
        Comando del usuario: "{command}"
```
```
        Genera un patch JSON con SOLO los campos que cambian.
        Campos válidos: layout, columns, density, fields, theme, on_tap, show_actions.
        Responde SOLO con JSON válido, sin explicaciones.
    "#, serde_json::to_string(&current_config)?);
```
```
    let response = llm_client.complete(&prompt).await?;
    let patch: ComponentConfigPatch = serde_json::from_str(&response)?;
    Ok(patch)
}
```

Ejemplo de conversación completa:


Flujo completo: voz → patch → render → sync

```
Usuario:  'Quiero ver los tweets más grandes, con mi color verde, sin mostrar fecha'
```
```
Agente genera este patch:
{
  "layout": "expanded",
  "theme": { "accent": "#639922", "font_size": "large" },
  "fields": [
    { "field": "ts", "visible": false }
  ]
}
```
```
Solid actualiza solo los nodos DOM afectados.
El perfil se sincroniza en background.
En el teléfono del usuario, la misma config aparece al abrir Astral.
```

## 8.  Estructura de archivos del Render Layer


Estructura de archivos

```
packages/
├── uadp-core/                        # Tipos compartidos
│   └── src/
│       ├── component-config.ts           # ComponentConfig schema
│       ├── user-profile.ts               # UserProfile schema
│       ├── uadp-types.ts                 # Todos los tipos UADP
│       ├── manifest.ts                   # Autodiscovery parser
│       └── index.ts
│
├── uadp-renderer/                    # Solid components
│   └── src/
│       ├── index.ts                      # AstralComponent + registry
│       ├── components/
│       │   ├── Post.tsx                  # uadp:post
│       │   ├── Transaction.tsx           # uadp:transaction
│       │   ├── Article.tsx               # uadp:article
│       │   ├── Product.tsx               # uadp:product
│       │   ├── MediaPost.tsx             # uadp:media_post
│       │   ├── SearchResult.tsx          # uadp:search_result
│       │   └── Unknown.tsx               # fallback: muestra label
│       ├── primitives/                   # átomos reutilizables
│       │   ├── FieldRenderer.tsx         # renderiza un campo según config
│       │   ├── ActionBar.tsx             # botones de acción
│       │   ├── MediaRenderer.tsx         # imagen/video lazy
│       │   └── LoadingSkeleton.tsx       # skeleton mientras carga
│       ├── defaults/                     # ComponentConfig por defecto
│       │   ├── post.default.ts
│       │   ├── transaction.default.ts
│       │   └── index.ts
│       └── styles/
│           ├── base.css                  # variables CSS, tokens
│           └── layouts.css               # card, row, compact, expanded
│
└── astral-ui/                        # Design system
    └── src/
        ├── tokens.ts                     # colores, spacing, tipografía
        └── primitives/                   # Button, Input, Card, etc.
```

## 9.  Camino a un framework propio


Cuando Solid empiece a ser un límite — que pasará en algún momento — la migración es clara porque la Astral Layer está desacoplada de Solid. Los componentes hablan con la Astral Layer a través de interfaces TypeScript. El motor debajo puede cambiarse.


| Versión | Motor | Cuándo migrar |
| --- | --- | --- |
| v1 (ahora) | Solid.js | Demo a primeros usuarios. Validar el protocolo UADP. |
| v2 | Solid.js + partes propias | Cuando encuentres que Solid hace algo que Astral no necesita, reemplaza ESA parte. |
| v3 | Astral Runtime propio | Cuando tengas usuarios reales, edge cases documentados, y sabes exactamente qué construir. |


Solid es el motor que te lleva al demo. La Astral Render Layer — ComponentConfig, serializable, voice-driven, cross-device — es la innovación que nadie más tiene. Eso se construye ahora.


## 10.  AI-Driven Rendering Pipeline (v3)


La nueva pipeline de rendering tiene 6 etapas. Cada etapa es independiente — si falla, la siguiente usa valores por defecto.


Pipeline completo v3

```
1. CAPABILITIES (browser → agent)
   Browser detecta: screen, touch, viewport, charts support, accessibility
   Envía RenderCapabilities al agente via Tauri IPC

2. MANIFEST (service → agent)
   Agente lee ai_hints.rendering del manifest
   Extrae: layout, card, detail, composable_views, fragments,
           ai_render_hints, ai_transform, interaction_model, adaptive_density

3. AI DECISIONS (agent evaluates)
   - Evalúa context_rules contra datos + capabilities
   - ¿El intent del usuario pide un composable_view? → activa vista alternativa
   - ¿Hay fragments? → reorganiza según platform (hide sidebar on mobile)
   - Calcula derived_fields de ai_transform
   - Evalúa adaptive_density rules → selecciona density
   - Selecciona interaction_model gestures según touch/platform
   - Aplica AI pipes (| ai:summarize) con timeout + fallback

4. USER OVERRIDES (profile → agent)
   ComponentConfig del usuario se aplica sobre las decisiones del agente
   El usuario SIEMPRE tiene la última palabra:
   - density explícito override adaptive_density
   - active_view override composable_view selection
   - fields visibility override conditional fields
   - theme override service accent

5. RENDER (browser executes)
   Browser recibe la config final (merged hints + AI decisions + user overrides)
   Solid renderiza con fine-grained reactivity
   Cada cambio del agente actualiza solo los DOM nodes afectados

6. CROSS-SERVICE (if applicable)
   Si hay un CrossServiceView activo:
   - Fetch datos de N servicios en paralelo
   - Aplicar field_mapping para normalizar
   - Merge según merge_strategy
   - Renderizar con unified_layout + unified card mapping
```


### 10.1  Orden de precedencia

Cuando hay conflictos entre capas, el orden de precedencia es (de menor a mayor):

| Prioridad | Fuente | Ejemplo |
| --- | --- | --- |
| 1 (lowest) | Defaults del tipo UADP | `density: "comfortable"` |
| 2 | Service manifest `ai_hints.rendering` | `density: "compact"` |
| 3 | AI context decisions | `adaptive_density` → `"compact"` por viewport |
| 4 | AI render hints | `context_rules` → cambiar a vista compare |
| 5 (highest) | User ComponentConfig | `density: "spacious"` — user wins |


### 10.2  Graceful degradation por nivel

| Nivel | Qué tiene el servicio | Qué hace el browser |
| --- | --- | --- |
| Full v3 | layout + card + composable_views + fragments + ai_render_hints + ai_transform | Experiencia completa: AI adapta todo |
| v2 | layout + card + detail | Rendering directo sin AI adaptations |
| v1 | category string | Fallback a layout heuristics |
| Level 0 | Nada (scraping) | Agent infiere estructura → renderiza como uadp:article |


## 11.  Estructura de archivos del Render Layer (v3)


Estructura de archivos

```
packages/
├── uadp-core/                        # Tipos compartidos
│   └── src/
│       ├── rendering.ts                  # NEW: all v3 rendering types
│       │   ├── LayoutType, FormatPipe
│       │   ├── ConditionalField, CardMapping, DetailView
│       │   ├── ComposableView, LayoutFragments
│       │   ├── AiRenderHints, ContextRule, SmartGrouping
│       │   ├── AiTransform, DerivedField
│       │   ├── AdaptiveDensity, InteractionModel
│       │   ├── RenderCapabilities, CrossServiceView
│       │   └── PrescriptiveRendering (full spec)
│       ├── component-config.ts           # ComponentConfig v2 + UserProfile v2
│       ├── manifest.ts                   # UadpManifest v3 + AiHints v3
│       ├── types.ts                      # Base UADP object types
│       ├── services.ts                   # Service registry
│       ├── actions.ts                    # Agent response types
│       └── index.ts                      # Re-exports everything
│
├── uadp-renderer/                    # Solid components
│   └── src/
│       ├── index.ts                      # AstralComponent + registry
│       ├── components/
│       │   ├── Post.tsx                  # uadp:post
│       │   ├── Transaction.tsx           # uadp:transaction
│       │   ├── Article.tsx               # uadp:article
│       │   ├── Product.tsx               # uadp:product
│       │   ├── MediaPost.tsx             # uadp:media_post
│       │   ├── SearchResult.tsx          # uadp:search_result
│       │   └── Unknown.tsx               # fallback: muestra label
│       ├── composable/                   # NEW: composable view components
│       │   ├── TableView.tsx             # table layout
│       │   ├── ChartView.tsx             # chart layout (bar, line, pie)
│       │   ├── ComparisonView.tsx        # side-by-side comparison
│       │   ├── KanbanView.tsx            # kanban board
│       │   ├── StatsRow.tsx              # horizontal metrics row
│       │   └── MapView.tsx               # geographic view
│       ├── fragments/                    # NEW: layout fragment components
│       │   ├── FragmentRenderer.tsx       # dispatches fragment by type
│       │   ├── BalanceSummary.tsx         # finance header fragment
│       │   ├── QuickActions.tsx           # action bar fragment
│       │   └── BudgetChart.tsx            # budget visualization
│       ├── primitives/                   # átomos reutilizables
│       │   ├── FieldRenderer.tsx         # renderiza un campo según config
│       │   ├── ConditionalField.tsx       # NEW: field with show_when
│       │   ├── AiPipeRenderer.tsx         # NEW: renders AI pipe results
│       │   ├── ActionBar.tsx             # botones de acción
│       │   ├── MediaRenderer.tsx         # imagen/video lazy
│       │   └── LoadingSkeleton.tsx       # skeleton mientras carga
│       ├── defaults/                     # ComponentConfig por defecto
│       │   ├── post.default.ts
│       │   ├── transaction.default.ts
│       │   └── index.ts
│       └── styles/
│           ├── base.css                  # variables CSS, tokens
│           └── layouts.css               # card, row, compact, expanded
│
└── astral-ui/                        # Design system
    └── src/
        ├── tokens.ts                     # colores, spacing, tipografía
        └── primitives/                   # Button, Input, Card, etc.
```


— End of Astral Render Layer Architecture v0.2 —
