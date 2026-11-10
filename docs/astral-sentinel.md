# astral-sentinel

Paquete de identidad, cuenta y sincronización de Astral. Sentinel es el guardián de todo lo que pertenece al usuario: su perfil, conectores, configuraciones visuales, agentes e historial. Implementa el protocolo UADP de forma nativa — Astral es su propio proveedor UADP.

---

## Resumen

| Campo | Valor |
|---|---|
| Nombre del paquete | `astral-sentinel` |
| Ubicación | `packages/astral-sentinel/` |
| Stack | Bun + Elysia (servidor) · Rust (cliente nativo en `src-tauri`) |
| Protocolo | UADP nativo · `uadp://account.astral.app` |
| Auth | WebAuthn passkeys (hardware-backed, nunca sale del dispositivo) |
| Puerto local (dev) | `4009` |

---

## Responsabilidades

Sentinel tiene una sola responsabilidad central: **ser la fuente de verdad del usuario dentro del ecosistema Astral**. Todo lo que el usuario configura, conecta o personaliza vive aquí y puede restaurarse en cualquier dispositivo con un solo login biométrico.

Las responsabilidades concretas son:

- Registro y login de usuarios via passkey (WebAuthn)
- Almacenamiento cifrado de conectores a servicios externos
- Sincronización de `ComponentConfig` entre dispositivos
- Gestión de instancias de agentes, sus prompts y memoria
- Historial de conversaciones y acciones del agente
- Atajos y comandos personalizados por usuario
- Exposición de todos estos datos vía endpoints UADP estándar

---

## Arquitectura

Sentinel es un microservicio UADP. Desde el punto de vista del protocolo, es idéntico a cualquier otro servicio del ecosistema Astral (Nova, Orbit, Market) — la diferencia es que los datos que sirve son del propio sistema, no de un tercero.

```
┌─────────────────────────────────────────────────┐
│                 Astral (Tauri)                  │
│                                                 │
│   identity-broker ──── sentinel-client (Rust)  │
│         │                      │               │
│         │ passkey auth         │ UADP fetch     │
└─────────┼──────────────────────┼───────────────┘
          │                      │
          ▼                      ▼
┌─────────────────────────────────────────────────┐
│              astral-sentinel (Bun)              │
│                                                 │
│   /auth/*        WebAuthn challenge + verify    │
│   /profile       GET · PATCH  (datos del user)  │
│   /connectors    GET · PUT · DELETE             │
│   /config        GET · PUT  (ComponentConfig)   │
│   /agents        GET · POST · PATCH · DELETE    │
│   /shortcuts     GET · POST · DELETE            │
│   /history       GET · POST                     │
│   /.well-known/uadp.json   autodiscovery        │
└─────────────────────────────────────────────────┘
          │
          ▼
     SQLite (local dev)  /  PostgreSQL (producción)
```

### Flujo de login y restore

```
1. Usuario abre Astral en dispositivo nuevo
2. identity-broker genera WebAuthn challenge
3. Usuario hace biometric (Face ID / Touch ID / Windows Hello)
4. identity-broker verifica la firma con la clave pública almacenada
5. sentinel emite JWT con TTL 1h
6. agent-runtime llama GET /profile → restaura configuración completa
7. Render engine aplica ComponentConfig guardados
8. Conectores disponibles — el usuario puede usar sus servicios inmediatamente
```

---

## Esquema de datos

### `AstralProfile` (tipo UADP: `uadp:astral_profile`)

```typescript
interface AstralProfile {
  // Campos base — siempre presentes
  base: {
    user_id: string          // UUID v7
    display_name: string
    locale: string           // "es-MX" | "en-US" | ...
    avatar_seed: string      // para generar avatar determinista
    created_at: number       // unix timestamp
    updated_at: number
  }

  // Extensiones Astral
  ext: {
    "astral.voice": VoiceConfig
    "astral.connectors": ConnectorEntry[]
    "astral.components": ComponentConfig[]
    "astral.agents": AgentInstance[]
    "astral.shortcuts": ShortcutEntry[]
    "astral.input_layer": "text" | "voice" | "design"
  }

  // Hints para el agente
  ai_hints: {
    persona: string          // "El usuario prefiere respuestas cortas"
    key_concepts: string[]
    user_goals: string[]
  }
}
```

### `VoiceConfig`

```typescript
interface VoiceConfig {
  tts_model: string          // "magpie-tts-multilingual"
  tts_voice: string          // "Magpie-Multilingual.ES-MX.Sofia"
  stt_model: string          // "nemotron-asr-streaming"
  stt_language: string       // "es-MX"
  speaking_speed: number     // 0.5 – 2.0, default 1.0
  wake_word_enabled: boolean
}
```

### `ConnectorEntry`

Los tokens de servicios externos se almacenan **cifrados con la clave derivada del passkey del usuario**. El servidor nunca tiene acceso al token en claro.

```typescript
interface ConnectorEntry {
  service_id: string         // "nova" | "orbit" | "market" | ...
  service_name: string       // display name
  uadp_endpoint: string      // "uadp://nova.cosmos.local"
  encrypted_token: string    // AES-256-GCM, llave = derivada del passkey
  token_iv: string           // initialization vector
  scopes: string[]           // ["feed:read", "post:write"]
  connected_at: number
  expires_at: number | null
}
```

### `AgentInstance`

```typescript
interface AgentInstance {
  id: string
  name: string               // "Mi agente de finanzas"
  system_prompt: string
  model: string              // "claude-sonnet-4-6" | "nemotron-3-nano-4b"
  memory: MemoryEntry[]      // contexto persistente
  tools_enabled: string[]    // qué conectores puede usar
  created_at: number
  last_active: number
}
```

### `ShortcutEntry`

```typescript
interface ShortcutEntry {
  trigger: string            // "/finanzas" | "@orbit"
  action: string             // plantilla de prompt o acción
  description: string
  icon: string               // nombre de icono del sistema de diseño
}
```

---

## API UADP

Sentinel implementa el contrato UADP completo. Todos los endpoints están bajo `/v1/`.

### Autodiscovery

```
GET /.well-known/uadp.json
```

```json
{
  "uadp_version": "1.0",
  "service_name": "Astral Sentinel",
  "service_type": "identity",
  "base_url": "https://account.astral.app/v1",
  "auth": {
    "type": "webauthn",
    "challenge_endpoint": "/auth/challenge",
    "verify_endpoint": "/auth/verify"
  },
  "pages": ["uadp:astral_profile"],
  "ai_hints": {
    "persona": "Sistema de identidad y cuenta del usuario de Astral",
    "safety_rules": ["Nunca exponer tokens en claro", "Requerir biometric para operaciones write"]
  }
}
```

### Auth

```
POST /v1/auth/challenge      → { challenge, session_id }
POST /v1/auth/verify         → { jwt, expires_at }
POST /v1/auth/register       → { user_id, passkey_id }
DELETE /v1/auth/session      → logout
```

### Perfil

```
GET    /v1/profile                    → AstralProfile
PATCH  /v1/profile                    → AstralProfile (campos parciales)
GET    /v1/profile/voice              → VoiceConfig
PATCH  /v1/profile/voice              → VoiceConfig
```

### Conectores

```
GET    /v1/connectors                 → ConnectorEntry[]
PUT    /v1/connectors/:service_id     → ConnectorEntry
DELETE /v1/connectors/:service_id     → 204
```

### Configuración visual

```
GET    /v1/config/components          → ComponentConfig[]
PUT    /v1/config/components          → ComponentConfig[] (reemplaza todo)
PATCH  /v1/config/components/:type    → ComponentConfig (patch por tipo UADP)
```

### Agentes

```
GET    /v1/agents                     → AgentInstance[]
POST   /v1/agents                     → AgentInstance
PATCH  /v1/agents/:id                 → AgentInstance
DELETE /v1/agents/:id                 → 204
POST   /v1/agents/:id/memory          → MemoryEntry
DELETE /v1/agents/:id/memory          → 204 (limpia memoria)
```

### Atajos

```
GET    /v1/shortcuts                  → ShortcutEntry[]
POST   /v1/shortcuts                  → ShortcutEntry
DELETE /v1/shortcuts/:trigger         → 204
```

### Historial

```
GET    /v1/history?limit=50&cursor=   → { items: HistoryEntry[], next_cursor }
POST   /v1/history                    → HistoryEntry
DELETE /v1/history                    → 204 (borra todo)
```

---

## Seguridad

### Modelo de confianza

Sentinel asume que el servidor puede ser comprometido. Por eso:

- Los tokens de conectores se cifran en el cliente antes de enviarse. El servidor almacena `encrypted_token` + `token_iv`, nunca el token en claro.
- La llave de cifrado se deriva del secreto del passkey usando HKDF-SHA256. Solo el dispositivo con el passkey puede derivar la llave.
- Todas las operaciones de escritura (`PUT`, `PATCH`, `POST`, `DELETE`) requieren un JWT fresco — máximo 1 hora de vida.
- El historial de conversaciones se puede cifrar end-to-end opcionalmente (configuración del usuario).

### Scopes de token JWT

```
sentinel:read          GET en todos los endpoints
sentinel:write         operaciones de escritura en perfil y config
sentinel:connectors    lectura/escritura de conectores (scope elevado)
sentinel:agents        gestión de instancias de agentes
sentinel:history       acceso al historial
```

### Headers requeridos

```
Authorization: Bearer <jwt>
X-Astral-Device-ID: <device_id>    // para auditoría de sesiones
X-Astral-Client-Version: <semver>
```

### Firma de la app (`X-Gateway-Sig`)

Toda petición que cambia estado (cualquier método salvo GET, HEAD y OPTIONS)
exige una firma, salvo una lista explícita de rutas que ya autentican con el JWT
de la cuenta (`OPEN_ROUTES` en `src/middleware/app-sig.ts`: perfil, conectores,
configuración, agentes, atajos, historial y cierre de sesión). Las rutas con
puerta son, en la práctica, `POST /v1/auth/register`, `/v1/auth/challenge` y
`/v1/auth/verify`, y son las únicas que firma el escritorio; no son la lista
abierta. Una ruta nueva queda con puerta por defecto. La decisión se toma con la ruta que el
framework resolvió, no con la ruta en bruto, y una petición sin cabecera se
rechaza sin leer su cuerpo (el tope es `SENTINEL_MAX_BODY_BYTES`). La firma que demuestra que la petición viene de un build de Astral, y no de
cualquiera que conozca la URL:

```
X-Gateway-Sig: v2.<kid>.<unix_ms>.<hex HMAC-SHA256(clave de la app para ese kid, canónico)>
canónico = astral-sentinel/2 \n MÉTODO \n ruta+query \n unix_ms \n sha256(cuerpo en bruto) \n ""
```

El último campo (id de instalación) va vacío: quien llama a Sentinel todavía no
tiene credencial del gateway. Es el mismo formato que usa el gateway, salvo la
primera línea, que es la etiqueta del servicio (`astral-sentinel/2` aquí y
`astral-gw/2` en el gateway): el escritorio firma ambos con la misma clave de la
app, y sin etiqueta una firma hecha para uno valdría en el otro. Los vectores de
prueba son los mismos (`sentinelCases` y `cases`), y se acepta con ±120 s de reloj; fuera de esa
ventana la respuesta es `401 {"error":"bad_signature","reason":"clock_skew","server_time":<ms>}`
para que el cliente reintente una vez con el reloj corregido. Otros motivos:
`missing`, `malformed`, `unknown_kid`, `mismatch`.

Límite, dicho sin adornos: una clave compilada en un binario de escritorio se
puede extraer. Lo que da esta firma es que la URL sola no sirve para crear
cuentas ni retos, que cada instalación queda medida en el gateway (el operador puede
revocarla, y una instalación revocada no puede volver a inscribirse con la misma
clave; reinstalar genera otra clave y cuenta como instalación nueva, acotada por
los topes de inscripción) y que las claves rotan en cada release (se aceptan varios `kid` a la vez durante el
solape). No es autenticación del usuario: eso lo hace el JWT.

---

## Cliente Rust (`sentinel-client`)

El crate Rust dentro de `src-tauri` que el agente y el identity-broker usan para comunicarse con el servidor sentinel.

```
src-tauri/
  src/
    sentinel/
      mod.rs
      client.rs        // HTTP client (reqwest)
      crypto.rs        // cifrado/descifrado de tokens con passkey
      cache.rs         // SQLite local — caché offline de configuración
      sync.rs          // diff + merge al reconectar
      types.rs         // tipos Rust espejados de los TypeScript
```

### Caché offline

Sentinel-client mantiene una copia local de la configuración en SQLite. Si el servidor no está disponible (sin internet, primera carga), Astral funciona con los datos en caché. Cuando se reconecta, `sync.rs` hace un diff y aplica solo los cambios.

```rust
// Ejemplo de uso desde el agent-runtime
let profile = sentinel_client.get_profile().await?;
let components = sentinel_client.get_components().await?;
let connectors = sentinel_client.get_connectors_decrypted(&passkey_secret).await?;
```

---

## Estructura de archivos

```
packages/astral-sentinel/
├── src/
│   ├── index.ts               # entry point Elysia
│   ├── routes/
│   │   ├── auth.ts
│   │   ├── profile.ts
│   │   ├── connectors.ts
│   │   ├── config.ts
│   │   ├── agents.ts
│   │   ├── shortcuts.ts
│   │   └── history.ts
│   ├── middleware/
│   │   ├── auth.ts            # validación JWT
│   │   └── ratelimit.ts
│   ├── db/
│   │   ├── schema.ts          # Drizzle ORM schema
│   │   ├── migrations/
│   │   └── seed.ts            # datos de prueba (dev)
│   ├── crypto/
│   │   └── connectors.ts      # helpers de cifrado AES-256-GCM
│   ├── uadp/
│   │   └── discovery.ts       # genera /.well-known/uadp.json
│   └── types.ts               # tipos compartidos
├── package.json
├── tsconfig.json
└── README.md
```

---

## Docker Compose (integración con Cosmos)

```yaml
# En cosmos/docker-compose.yml
sentinel:
  build: ../packages/astral-sentinel
  ports:
    - "4009:4009"
  environment:
    - DATABASE_URL=sqlite:./data/sentinel.db
    - JWT_SECRET=${JWT_SECRET}
    - SENTINEL_PORT=4009
  volumes:
    - sentinel-data:/app/data
  networks:
    - cosmos-net

volumes:
  sentinel-data:
```

---

## Variables de entorno

```bash
# .env (desarrollo)
SENTINEL_PORT=4009
DATABASE_URL=sqlite:./data/sentinel.db
JWT_SECRET=dev-secret-change-in-production
JWT_TTL=3600                     # segundos
WEBAUTHN_RP_ID=localhost
WEBAUTHN_RP_NAME="Astral Sentinel (dev)"
WEBAUTHN_ORIGIN=http://localhost:1420
HISTORY_ENCRYPTION=false         # true para e2e en producción
MAX_CONNECTORS_PER_USER=50
MAX_AGENTS_PER_USER=20
MAX_SHORTCUTS_PER_USER=100
SENTINEL_MAX_CHALLENGES_PER_CLIENT=5   # retos de login pendientes por cliente; al llegar al tope, un cliente reemplaza su propio reto más antiguo, nunca el de otro
```

```bash
SENTINEL_APP_KEYS=k1:<secreto de 32+ caracteres>[,k2:<secreto>]   # claves de la firma de la app; sin definir, la comprobación está apagada
SENTINEL_MAX_BODY_BYTES=1048576   # tope del cuerpo (413); la puerta de firma no lee más
SENTINEL_SIG_MODE=required       # por defecto "required" si hay clave; "optional" deja pasar la cabecera ausente (solo para el despliegue gradual)
```

En producción (`NODE_ENV=production`) Sentinel avisa al arrancar, sin negarse a
arrancar, si `SENTINEL_APP_KEYS` no está definida, si `SENTINEL_SIG_MODE` no es
`required`, o si `JWT_REQUIRE_ISS_AUD` o `SENTINEL_STRICT_REGISTRATION` no están
en `true`. Postura recomendada: todas activas (`JWT_REQUIRE_ISS_AUD` cuando
Sentinel y el gateway ya fijan `JWT_ISSUER` y `JWT_AUDIENCE`; `SENTINEL_SIG_MODE=required`
solo cuando el build de escritorio que firma ya está en circulación). Una clave
mal formada (`kid` inválido o secreto de menos de 32 caracteres) impide arrancar.
La rotación y el resto del gate están en `CLAUDE.md` (sección "App signature and
install proof").

---

## Tareas de desarrollo (M1 → M11)

| Milestone | Tarea | Tag |
|---|---|---|
| M2 | Schema DB + migraciones Drizzle | `[TS]` |
| M2 | Endpoints de auth (challenge/verify/register) | `[TS]` |
| M2 | JWT middleware | `[TS]` |
| M3 | CRUD perfil y VoiceConfig | `[TS]` |
| M3 | Endpoint autodiscovery `/.well-known/uadp.json` | `[PROTO]` |
| M4 | CRUD conectores + cifrado AES-256-GCM | `[TS]` |
| M4 | `sentinel-client` crate Rust — HTTP + tipos | `[RUST]` |
| M4 | `crypto.rs` — derivación de llave desde passkey (HKDF) | `[RUST]` |
| M5 | CRUD ComponentConfig | `[TS]` |
| M5 | Caché SQLite offline en `sentinel-client` | `[RUST]` |
| M6 | CRUD agentes e instancias | `[TS]` |
| M6 | `sync.rs` — diff + merge al reconectar | `[RUST]` |
| M7 | Atajos e historial | `[TS]` |
| M8 | Integración con identity-broker (passkey real) | `[RUST]` |
| M9 | Rate limiting + auditoría de sesiones | `[TS]` |
| M10 | Cifrado e2e de historial (opt-in) | `[TS]` |
| M11 | Tests de integración completos | `[TS]` `[RUST]` |

---

## Relaciones con otros paquetes

```
astral-sentinel
  ← identity-broker    (passkey auth, emite JWTs)
  ← agent-runtime      (lee perfil, conectores, agentes al iniciar)
  ← render-engine      (lee ComponentConfig para restaurar layouts)
  ← uadp-client        (usa ConnectorEntry para conectar a servicios)
  → cosmos/*           (mismo protocolo UADP, servicios hermanos)
```

---

*Parte del ecosistema Astral · protocolo UADP v1.0*