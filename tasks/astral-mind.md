# astral-mind

El núcleo de inteligencia de Astral. `astral-mind` es el paquete que integra las tres capas de interacción del usuario — escribir, hablar y diseño — en un único agente que percibe, razona y actúa. Es el puente entre la intención humana y el protocolo UADP.

---

## Resumen

| Campo | Valor |
|---|---|
| Nombre del paquete | `astral-mind` |
| Ubicación | `packages/astral-mind/` · `src-tauri/src/agent_runtime/` |
| Stack | Rust (`agent-runtime` crate) + TypeScript (bindings e IPC) |
| LLM por defecto | Nemotron-3 Super 120B-A12B (servidor) |
| LLM configurable | Sí — por instancia de agente, vía `AgentInstance.model` |
| Memoria | Persiste en `astral-sentinel` entre sesiones |
| Capas de input | Escribir · Hablar · Diseño — un solo agente, tres modalidades |

---

## Responsabilidades

`astral-mind` es responsable de:

- Recibir input normalizado desde las tres capas (texto, transcripción de voz, delta de diseño)
- Construir el contexto del agente: memoria persistente, conectores activos, perfil del usuario
- Llamar al LLM configurado y gestionar el streaming de respuesta
- Parsear la intención y generar un plan de ejecución (`IntentPlan`)
- Ejecutar acciones sobre servicios UADP a través de `uadp-client`
- Emitir `ComponentConfigPatch` cuando el agente modifica el layout visual
- Emitir audio de respuesta cuando la capa activa es voz
- Guardar memoria relevante en `astral-sentinel` al cerrar la sesión

---

## Arquitectura

```
┌──────────────────────────────────────────────────────────┐
│                     Capas de input                       │
│                                                          │
│   [Escribir]        [Hablar]           [Diseño]          │
│   texto plano   transcripción STT   ComponentConfigDelta │
│       │               │                    │             │
└───────┼───────────────┼────────────────────┼─────────────┘
        │               │                    │
        ▼               ▼                    ▼
┌──────────────────────────────────────────────────────────┐
│                   InputNormalizer                        │
│   Convierte cualquier input en un UnifiedInput estándar  │
└─────────────────────────┬────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│                   ContextBuilder                         │
│                                                          │
│   memoria (sentinel) + conectores activos + perfil       │
│   + historial reciente + ComponentConfig actual          │
└─────────────────────────┬────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│                   LLM Adapter                            │
│                                                          │
│   Nemotron-3 Super 120B  (default, servidor)             │
│   Nemotron-3 Nano 4B     (local, modo offline)           │
│   Cualquier modelo       (configurable por AgentInstance)│
│                                                          │
│   OpenAI-compatible API  →  streaming SSE                │
└─────────────────────────┬────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────┐
│                   IntentParser                           │
│   Extrae intent + entidades + acciones del output LLM    │
└──────┬──────────────────┬──────────────────┬─────────────┘
       │                  │                  │
       ▼                  ▼                  ▼
  ActionExecutor    ResponseEmitter    MemoryWriter
  (uadp-client)    texto/voz/diseño   (sentinel)
```

---

## Capas de input

Las tres capas son modalidades del mismo agente — no instancias separadas. El agente mantiene su estado, memoria y contexto independientemente de cómo llegue el input.

### Capa 1 — Escribir

El usuario escribe texto en el chat. Input directo, sin transformación.

```rust
UnifiedInput {
    modality: Modality::Text,
    content: "muéstrame mis últimas 5 transacciones de Orbit",
    layer_meta: None,
}
```

### Capa 2 — Hablar

El audio del micrófono pasa por el pipeline de voz antes de llegar al agente:

```
Micrófono
  → Nemotron-ASR-Streaming (chunks 80ms)
  → transcripción parcial (aparece en pantalla en tiempo real)
  → EndOfUtterance detectado (Parakeet-realtime-eou-120m)
  → UnifiedInput { modality: Voice, content: transcripción }
  → Agente procesa
  → LLM genera respuesta
  → MagpieTTS Multilingual sintetiza audio
  → reproduce por altavoz
```

```rust
UnifiedInput {
    modality: Modality::Voice,
    content: "muéstrame mis últimas cinco transacciones de Orbit",
    layer_meta: Some(LayerMeta::Voice {
        duration_ms: 2340,
        confidence: 0.97,
        language: "es-MX",
    }),
}
```

La respuesta del agente también se emite como audio si la capa activa es voz. Si el agente necesita mostrar datos (una tabla de transacciones), emite tanto audio ("aquí están tus últimas cinco transacciones") como los componentes visuales correspondientes.

### Capa 3 — Diseño

El usuario manipula `ComponentConfig` directamente en la UI — mueve campos, cambia layouts, ajusta temas. Cada cambio genera un delta que el agente observa y puede interpretar.

```rust
UnifiedInput {
    modality: Modality::Design,
    content: "el usuario ocultó el campo 'merchant_logo' en uadp:transaction",
    layer_meta: Some(LayerMeta::Design {
        component_type: "uadp:transaction",
        delta: ComponentConfigDelta {
            field_changes: vec![
                FieldChange { field: "merchant_logo", visible: false }
            ],
        },
    }),
}
```

El agente puede responder de tres formas a un input de diseño:
- Aplicar el cambio silenciosamente (sin respuesta de texto)
- Preguntar si desea propagarlo a otros componentes del mismo tipo
- Sugerir cambios relacionados: "veo que simplificaste las transacciones, ¿quieres hacer lo mismo con el resumen de cuenta?"

---

## Pipeline interno

### 1. InputNormalizer

Convierte los tres tipos de input en `UnifiedInput`. Para voz, espera a que `EndOfUtterance` sea detectado antes de emitir. Para diseño, agrupa deltas rápidos (debounce 300ms) para no generar un evento por cada pixel arrastrado.

```rust
pub struct InputNormalizer {
    voice_buffer: VoiceBuffer,
    design_debouncer: Debouncer<ComponentConfigDelta>,
}

impl InputNormalizer {
    pub async fn normalize(&self, raw: RawInput) -> UnifiedInput { ... }
}
```

### 2. ContextBuilder

Construye el contexto completo que se enviará al LLM. Agrega en este orden:

```
1. System prompt del AgentInstance activo
2. Perfil del usuario (nombre, idioma, preferencias)
3. Conectores activos y sus capacidades UADP
4. Memoria persistente relevante (recuperada por similaridad)
5. ComponentConfig actual (para que el agente sepa qué ve el usuario)
6. Historial reciente de la sesión (últimos N turnos)
7. Input actual normalizado
```

El contexto total respeta el límite de tokens del modelo. Si el historial es demasiado largo, se comprime usando el propio LLM (summarization) antes de agregar.

```rust
pub struct ContextBuilder {
    sentinel_client: SentinelClient,
    memory_retriever: MemoryRetriever,
    max_context_tokens: usize,
}
```

### 3. LLM Adapter

Abstracción sobre cualquier modelo OpenAI-compatible. Gestiona el streaming y expone un `Stream<Token>` al pipeline.

```rust
pub struct LlmAdapter {
    endpoint: String,        // "https://integrate.api.nvidia.com/v1"
    model: String,           // "nvidia/nemotron-3-super-120b-a12b"
    api_key: Option<String>, // None si es local (NIM local no requiere key)
}

impl LlmAdapter {
    pub async fn stream(
        &self,
        messages: Vec<Message>,
        tools: Vec<Tool>,
    ) -> impl Stream<Item = Token> { ... }
}
```

#### Modelos soportados

| Modelo | Cuándo usarlo | VRAM requerida |
|---|---|---|
| `nvidia/nemotron-3-super-120b-a12b` | Default — servidor con GPU | 8× H100 |
| `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-FP8` | Servidor con GPU mediana | A100 80GB |
| `nvidia/NVIDIA-Nemotron-3-Nano-4B` | Local en dispositivo del usuario | RTX 4070+ |
| Cualquier modelo OpenAI-compatible | Configurable por el usuario | — |

El usuario puede configurar el modelo por `AgentInstance`. Astral detecta automáticamente si hay GPU local disponible y sugiere `Nano-4B` como opción offline.

### 4. IntentParser

Analiza el output del LLM y extrae la estructura de intención:

```rust
pub struct IntentPlan {
    pub intent: Intent,           // QUÉ quiere hacer el usuario
    pub entities: Vec<Entity>,    // sobre QUÉ (servicio, dato, elemento)
    pub actions: Vec<Action>,     // pasos concretos a ejecutar
    pub response_text: String,    // qué decirle al usuario
    pub response_modality: Modality, // texto, voz, o ambos
    pub component_patch: Option<ComponentConfigPatch>, // si hay cambios visuales
}

pub enum Intent {
    FetchData { service: String, page_type: String, params: Value },
    WriteData { service: String, action: String, payload: Value },
    ConfigureComponent { component_type: String, patch: ComponentConfigPatch },
    Navigate { destination: String },
    Conversation,
}
```

### 5. ActionExecutor

Ejecuta las acciones del `IntentPlan` usando `uadp-client`. Cada acción es una llamada UADP a un conector del usuario.

```rust
pub struct ActionExecutor {
    uadp_client: UadpClient,
    sentinel_client: SentinelClient, // para obtener tokens descifrados
}

impl ActionExecutor {
    pub async fn execute(&self, actions: Vec<Action>) -> Vec<ActionResult> {
        // Para cada acción:
        // 1. Obtener token descifrado del conector desde sentinel
        // 2. Llamar al endpoint UADP correspondiente
        // 3. Retornar resultado o error con sugerencia de recuperación
    }
}
```

Las acciones se ejecutan en paralelo cuando no tienen dependencias entre sí. Si una falla, el agente informa al usuario con lenguaje natural y sugiere alternativas.

### 6. ResponseEmitter

Emite la respuesta al usuario según la modalidad activa:

```rust
pub enum ResponseOutput {
    Text(String),
    Voice {
        text: String,
        audio_stream: AudioStream, // MagpieTTS streaming
    },
    Components(Vec<RenderedComponent>),
    ComponentPatch(ComponentConfigPatch),
    Composite {
        voice: Option<AudioStream>,
        components: Vec<RenderedComponent>,
    },
}
```

Para voz, el texto de respuesta se envía a MagpieTTS en streaming — el audio empieza a reproducirse antes de que el LLM termine de generar la respuesta completa.

### 7. MemoryWriter

Al finalizar cada turno, el agente decide qué merece guardarse en memoria persistente:

```rust
pub struct MemoryEntry {
    pub content: String,       // el hecho o preferencia a recordar
    pub importance: f32,       // 0.0 – 1.0
    pub source: MemorySource,  // User | Agent | Observation
    pub tags: Vec<String>,     // para recuperación por similaridad
    pub created_at: i64,
    pub expires_at: Option<i64>, // None = permanente
}
```

El agente no guarda todo — solo lo que cambia el comportamiento futuro: preferencias expresadas, hechos importantes del usuario, patrones de uso, contexto de tareas en curso.

---

## Tool calling

El agente usa tool calling para interactuar con los servicios UADP del usuario. Las tools se generan dinámicamente a partir de los conectores activos en `astral-sentinel`.

```typescript
// Generación automática de tools desde conectores
function buildToolsFromConnectors(connectors: ConnectorEntry[]): Tool[] {
  return connectors.flatMap(connector => {
    const discovery = await fetchUadpDiscovery(connector.uadp_endpoint)
    return discovery.actions.map(action => ({
      name: `${connector.service_id}__${action.id}`,
      description: action.description,
      parameters: action.parameters_schema,
    }))
  })
}
```

Ejemplo de tools generadas automáticamente para un usuario con Nova y Orbit conectados:

```json
[
  {
    "name": "nova__get_feed",
    "description": "Obtiene el feed de publicaciones de Nova",
    "parameters": { "limit": "number", "cursor": "string?" }
  },
  {
    "name": "nova__create_post",
    "description": "Publica un nuevo post en Nova",
    "parameters": { "content": "string", "media_ids": "string[]?" }
  },
  {
    "name": "orbit__get_transactions",
    "description": "Obtiene transacciones bancarias de Orbit",
    "parameters": { "limit": "number", "from_date": "string?", "to_date": "string?" }
  }
]
```

---

## Pipeline de voz completo

```
┌─────────┐    PCM 16kHz     ┌──────────────────────────┐
│  Mic    │ ──────────────→  │  Nemotron-ASR-Streaming  │
└─────────┘                  │  chunk: 80ms             │
                             │  cache-aware RNNT        │
                             └────────────┬─────────────┘
                                          │ transcripción parcial
                                          ▼
                             ┌──────────────────────────┐
                             │  Parakeet-EOU-120m       │
                             │  detecta fin de frase    │
                             └────────────┬─────────────┘
                                          │ UnifiedInput
                                          ▼
                             ┌──────────────────────────┐
                             │     astral-mind          │
                             │  (pipeline completo)     │
                             └────────────┬─────────────┘
                                          │ response_text (streaming)
                                          ▼
                             ┌──────────────────────────┐
                             │  MagpieTTS Multilingual  │
                             │  voz: ES-MX.Sofia        │
                             │  streaming chunks        │
                             └────────────┬─────────────┘
                                          │ audio PCM
                                          ▼
                                      Altavoz
```

Latencia objetivo para el pipeline de voz completo (STT → LLM → TTS → primer audio):
- STT chunk inicial: ~80ms
- Detección EOU: ~120ms
- TTFT del LLM: ~300ms (Nemotron Super en servidor)
- Primer chunk TTS: ~150ms
- **Total hasta primer audio: < 700ms**

---

## IPC con Tauri

`astral-mind` vive en `src-tauri` como crate Rust. El frontend Solid.js se comunica con él via Tauri IPC:

```typescript
// Frontend — iniciar conversación
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

// Enviar input de texto
await invoke('agent_send_text', {
  content: 'muéstrame mis transacciones',
  agentId: 'default',
})

// Enviar delta de diseño
await invoke('agent_send_design_delta', {
  componentType: 'uadp:transaction',
  delta: { field_changes: [{ field: 'logo', visible: false }] },
})

// Escuchar tokens de respuesta (streaming)
await listen('agent:token', (event) => {
  appendToken(event.payload.token)
})

// Escuchar acciones completadas
await listen('agent:action_result', (event) => {
  renderComponents(event.payload.components)
})

// Escuchar patches de ComponentConfig
await listen('agent:component_patch', (event) => {
  applyConfigPatch(event.payload.patch)
})
```

```rust
// src-tauri/src/agent_runtime/commands.rs

#[tauri::command]
pub async fn agent_send_text(
    content: String,
    agent_id: String,
    state: State<'_, AgentState>,
    app: AppHandle,
) -> Result<(), String> {
    let input = UnifiedInput::text(content);
    state.mind.process(input, agent_id, app).await
}

#[tauri::command]
pub async fn agent_send_design_delta(
    component_type: String,
    delta: ComponentConfigDelta,
    state: State<'_, AgentState>,
    app: AppHandle,
) -> Result<(), String> {
    let input = UnifiedInput::design(component_type, delta);
    state.mind.process(input, "default".into(), app).await
}
```

---

## Configuración del agente

Cada `AgentInstance` en `astral-sentinel` puede sobrescribir el modelo y el comportamiento:

```typescript
// Agente default — usa Nemotron Super en servidor
{
  id: "default",
  name: "Astral",
  model: "nvidia/nemotron-3-super-120b-a12b",
  system_prompt: "Eres Astral, el agente personal del usuario...",
  tools_enabled: ["nova", "orbit", "market"],
  memory: [...],
}

// Agente offline — usa Nano 4B en el dispositivo
{
  id: "offline",
  name: "Astral (local)",
  model: "nvidia/NVIDIA-Nemotron-3-Nano-4B",
  system_prompt: "Eres Astral en modo local...",
  tools_enabled: ["orbit"],    // solo servicios con cache local
  memory: [...],
}

// Agente personalizado del usuario
{
  id: "finance-agent",
  name: "Mi agente de finanzas",
  model: "nvidia/nemotron-3-super-120b-a12b",
  system_prompt: "Eres un asistente financiero especializado...",
  tools_enabled: ["orbit", "zinc"],
  memory: [...],
}
```

---

## Estructura de archivos

```
packages/astral-mind/
├── src/
│   ├── index.ts                  # exports públicos
│   ├── types.ts                  # UnifiedInput, IntentPlan, etc.
│   └── ipc/
│       └── bridge.ts             # bindings TypeScript ↔ Rust

src-tauri/src/agent_runtime/
├── mod.rs
├── mind.rs                       # orquestador principal
├── input/
│   ├── mod.rs
│   ├── normalizer.rs             # InputNormalizer
│   ├── voice_pipeline.rs         # STT + EOU integration
│   └── design_debouncer.rs
├── context/
│   ├── mod.rs
│   └── builder.rs                # ContextBuilder
├── llm/
│   ├── mod.rs
│   ├── adapter.rs                # LlmAdapter (OpenAI-compatible)
│   ├── streaming.rs              # gestión de SSE stream
│   └── models.rs                 # catálogo de modelos soportados
├── intent/
│   ├── mod.rs
│   └── parser.rs                 # IntentParser
├── execution/
│   ├── mod.rs
│   └── executor.rs               # ActionExecutor
├── output/
│   ├── mod.rs
│   ├── emitter.rs                # ResponseEmitter
│   └── tts_pipeline.rs           # TTS + audio streaming
├── memory/
│   ├── mod.rs
│   ├── writer.rs                 # MemoryWriter
│   └── retriever.rs              # búsqueda por similaridad
└── commands.rs                   # Tauri IPC commands
```

---

## Variables de entorno

```bash
# .env (desarrollo)
MIND_LLM_ENDPOINT=https://integrate.api.nvidia.com/v1
MIND_LLM_MODEL=nvidia/nemotron-3-super-120b-a12b
MIND_LLM_API_KEY=nvapi-...
MIND_LLM_MAX_TOKENS=4096
MIND_LLM_TEMPERATURE=0.7

# Voz
MIND_ASR_ENDPOINT=http://localhost:9001    # NIM local
MIND_TTS_ENDPOINT=http://localhost:9002    # NIM local
MIND_TTS_VOICE=Magpie-Multilingual.ES-MX.Sofia
MIND_STT_CHUNK_MS=80
MIND_EOU_SENSITIVITY=0.85

# Memoria
MIND_MEMORY_MAX_ENTRIES=1000
MIND_MEMORY_RETRIEVAL_TOP_K=10
MIND_CONTEXT_MAX_TOKENS=32768
MIND_HISTORY_TURNS=20
```

---

## Tareas de desarrollo (M1 → M11)

| Milestone | Tarea | Tag |
|---|---|---|
| M3 | Tipos `UnifiedInput`, `IntentPlan`, `Action` | `[RUST]` |
| M3 | `InputNormalizer` — capa texto | `[RUST]` |
| M3 | `LlmAdapter` — llamada básica sin streaming | `[RUST]` |
| M3 | Tauri commands `agent_send_text` | `[RUST]` |
| M4 | `ContextBuilder` — perfil + conectores desde sentinel | `[RUST]` |
| M4 | `IntentParser` — intents básicos (fetch, conversation) | `[RUST]` |
| M4 | `ActionExecutor` — tool calls a uadp-client | `[RUST]` |
| M4 | Streaming SSE de tokens al frontend | `[RUST]` `[TS]` |
| M5 | `LlmAdapter` — streaming completo | `[RUST]` |
| M5 | `ResponseEmitter` — texto y componentes | `[RUST]` |
| M5 | `ComponentConfigPatch` emitido al render engine | `[RUST]` `[TS]` |
| M6 | `InputNormalizer` — capa diseño + debouncer | `[RUST]` |
| M6 | Intents de diseño en `IntentParser` | `[RUST]` |
| M7 | Pipeline de voz — STT (Nemotron-ASR-Streaming) | `[RUST]` |
| M7 | Detección EOU (Parakeet-realtime-eou-120m) | `[RUST]` |
| M7 | `tts_pipeline.rs` — MagpieTTS streaming | `[RUST]` |
| M7 | Tauri command `agent_send_voice_chunk` | `[RUST]` |
| M8 | `MemoryWriter` + `MemoryRetriever` | `[RUST]` |
| M8 | Integración memoria ↔ sentinel | `[RUST]` |
| M9 | Generación dinámica de tools desde conectores | `[RUST]` `[TS]` |
| M9 | Cambio de modelo en caliente (sin reiniciar) | `[RUST]` |
| M10 | Detección automática de GPU local → sugerir Nano-4B | `[RUST]` |
| M10 | Modo offline con caché de herramientas | `[RUST]` |
| M11 | Tests de integración completos | `[RUST]` `[TS]` |

---

## Relaciones con otros paquetes

```
astral-mind
  ← identity-broker      (token de sesión para llamadas autenticadas)
  ← astral-sentinel      (perfil, memoria, conectores, AgentInstance)
  → uadp-client          (ejecuta acciones sobre servicios externos)
  → render-engine        (emite ComponentConfigPatch y componentes)
  → NVIDIA ASR NIM       (Nemotron-ASR-Streaming, Parakeet-EOU)
  → NVIDIA TTS NIM       (MagpieTTS Multilingual)
  → LLM endpoint         (Nemotron Super / Nano / configurable)
```

---

*Parte del ecosistema Astral · protocolo UADP v1.0*