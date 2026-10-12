# Astral — Task Board

> Última actualización: Marzo 2026  
> Stack: Tauri 2 · Rust · Solid.js · TypeScript · UADP Protocol

---

## Cómo usar este archivo

- `[ ]` = pendiente
- `[x]` = completado  
- `[~]` = en progreso
- Cada tarea tiene un prefijo de área: `[RUST]` `[TS]` `[PROTO]` `[INFRA]` `[DOC]`

---

## M1 — Shell básico
> **Meta:** La ventana de Astral abre, muestra una interfaz de chat básica, Tauri IPC funciona.

- [ ] `[INFRA]` Inicializar monorepo con `pnpm workspaces` + `Cargo workspace`
- [ ] `[INFRA]` Configurar `apps/desktop` con Tauri 2 + Solid.js + Vite
- [ ] `[INFRA]` Configurar `apps/mobile` con Tauri 2 mobile (Android target)
- [ ] `[INFRA]` Configurar `packages/uadp-core` como paquete TypeScript compartido
- [ ] `[INFRA]` Configurar `packages/uadp-renderer` como paquete Solid compartido
- [ ] `[INFRA]` Configurar `crates/uadp-client` como crate Rust compartido
- [ ] `[INFRA]` Configurar `crates/identity-broker` como crate Rust compartido
- [ ] `[INFRA]` Configurar `crates/agent-runtime` como crate Rust compartido
- [ ] `[TS]` Ventana básica con chat input + área de mensajes en Solid.js
- [ ] `[TS]` Tailwind CSS configurado con dark mode
- [ ] `[RUST]` Comando Tauri básico `ping` que responde desde Rust
- [ ] `[TS]` Hook `useTauriCommand` tipado para todos los invoke()
- [ ] `[INFRA]` GitHub Actions: CI que compila en Ubuntu
- [ ] `[DOC]` `README.md` con descripción del proyecto y link a docs/

---

## M2 — Identity Broker (passkeys)
> **Meta:** Usuario puede registrar un passkey y usarlo para "login". Token UADP se genera y loggea.

- [ ] `[RUST]` Agregar `webauthn-rs` y `passkey-rs` al crate `identity-broker`
- [ ] `[RUST]` `keystore.rs`: guardar/cargar passkeys en SQLite local (sqlx)
- [ ] `[RUST]` `webauthn.rs`: registro de passkey (`register_begin` + `register_complete`)
- [ ] `[RUST]` `webauthn.rs`: assertion de passkey (`authenticate_begin` + `authenticate_complete`)
- [ ] `[RUST]` `token.rs`: construir y firmar UADP token con el passkey
- [ ] `[RUST]` Comandos Tauri: `passkey_register`, `passkey_authenticate`, `token_generate`
- [ ] `[TS]` Hook `usePasskey` que llama los comandos Tauri
- [ ] `[TS]` Pantalla de login: "Crear passkey" + "Login con passkey"
- [ ] `[TS]` Mostrar token UADP generado en consola (debug mode)
- [ ] `[RUST]` Test unitario: registro + autenticación completos

---

## M3 — Autodiscovery + Manifest
> **Meta:** App fetchea `/.well-known/uadp.json` de un servidor mock, parsea ai_hints, loggea capacidades.

- [ ] `[PROTO]` Crear servidor mock Node.js con manifest UADP para Twitter (datos fake)
- [ ] `[PROTO]` Crear servidor mock con manifest UADP para un banco demo
- [ ] `[RUST]` `manifest.rs`: fetch + parse de `/.well-known/uadp.json`
- [ ] `[RUST]` `manifest.rs`: validación de schema (campos requeridos)
- [ ] `[RUST]` `manifest.rs`: caché de manifests en SQLite con TTL
- [ ] `[RUST]` `manifest.rs`: verificación de `hints_version` y refresh
- [ ] `[TS]` Parsear `ai_hints` y exponerlos al agente via Tauri IPC
- [ ] `[TS]` UI: panel "Servicios conectados" que muestra capacidades del manifest
- [ ] `[RUST]` Test: fetch + parse de manifest válido e inválido

---

## M4 — UADP Client + Scraping Adapter
> **Meta:** App pide el feed de Twitter (scraping), recibe `uadp:post[]`, loggea los objetos.

- [ ] `[RUST]` `client.rs`: HTTP client con UADP token en header Authorization
- [ ] `[RUST]` `client.rs`: lógica de routing: native UADP vs scraping fallback
- [x] `[RUST]` `crates/prism`: transformación HTML → UADP (JSON-LD / OpenGraph / estructura), paralela con `rayon`, cada objeto marcado con `derived` (Flexibility §24)
- [x] `[RUST]` `crates/prism`: fixtures de 17 páginas reales + snapshots; 9/17 tipadas por declaración, 1/17 por estructura, 7/17 al suelo (`uadp:web_page`) sin adivinar
- [x] `[PROTO]` `derived` en el contrato base + `uadp:web_page` en el registro; `DerivedSchema` en `uadp-core`
- [x] `[RUST]` Comando Tauri `prism_refract(url, html)`; `App.tsx` lo consulta antes del Readability del gateway
- [x] `[RUST]` `crates/prism-service`: prism en el servidor — fetch con el guard SSRF compartido (`uadp_client::browse` + resolver que fija direcciones), derivación en el pool de `rayon`, caché compartida en Valkey (clave = URL normalizada + `Accept-Language` + versión del motor; TTL por tipo; nunca URLs con secretos). Ruta del gateway `POST /v1/prism/refract`; el desktop la consulta primero y cae al camino local ante cualquier respuesta que no sea un objeto tipado
- [x] `[PROTO]` `derived.by: "gateway"` (Flexibility §24.8): tercera palabra para lo que deriva un servidor de Astral; se elimina en ingesta junto con `client`; la antigüedad se lee de `derived.ts`
- [x] `[INFRA]` `astral-valkey` + `astral-prism` en `packages/astral-gateway/docker-compose.yml` y en `deploy.sh`; `PRISM_SERVICE_URL` en el gateway (vacío = la ruta responde `unavailable` y el desktop deriva en local)
- [ ] `[RUST]` `scraping.rs`: integrar `scraper` crate para HTML extraction — **superseded**: la transformación vive en `prism`; aquí queda la navegación por servicio (fetch + ruta)
- [ ] `[PROTO]` Escribir `adapters/twitter.yaml`: reglas de extracción del feed — en el modelo de `prism` un adapter es el peldaño `structure` con una señal que nombra el conjunto de reglas
- [ ] `[RUST]` `scraping.rs`: aplicar reglas YAML y normalizar a `uadp:post` — ídem; `infer_uadp_type` (adivinar el tipo por el nombre del servicio) es exactamente lo que `prism` prohíbe y debe desaparecer
- [ ] `[RUST]` Comando Tauri: `uadp_fetch` con service + action + params
- [ ] `[TS]` Hook `useUADPFetch` que llama `uadp_fetch`
- [ ] `[RUST]` Test: extracción de HTML fijo → `uadp:post[]` correcto
- [ ] `[RUST]` Test: objeto normalizado tiene todos los campos base requeridos

---

## M5 — Render Engine (ComponentConfig + Solid)
> **Meta:** `uadp:post[]` se renderiza en pantalla. El usuario puede cambiar config con texto.

- [ ] `[TS]` Definir `ComponentConfig` schema completo en `packages/uadp-core`
- [ ] `[TS]` Definir `UserProfile` schema en `packages/uadp-core`
- [ ] `[TS]` Configs por defecto para todos los tipos base en `uadp-renderer/defaults/`
- [ ] `[TS]` `Post.tsx`: componente Solid para `uadp:post`
- [ ] `[TS]` `Transaction.tsx`: componente Solid para `uadp:transaction`
- [ ] `[TS]` `Article.tsx`: componente Solid para `uadp:article`
- [ ] `[TS]` `Unknown.tsx`: fallback que muestra `label` del objeto
- [ ] `[TS]` `FieldRenderer.tsx`: renderiza un campo según `FieldConfig`
- [ ] `[TS]` `AstralComponent`: auto-dispatch `uadp_type` → componente correcto
- [ ] `[TS]` `useUserProfile`: hook con `getConfig` y `updateConfig`
- [ ] `[TS]` `ServiceView`: renderiza lista de objetos UADP con su config
- [ ] `[TS]` CSS base: layouts (`card`, `row`, `compact`, `expanded`), tokens de color
- [ ] `[TS]` Test: `<Post>` renderiza con config por defecto sin errores
- [ ] `[TS]` Test: cambiar `theme.accent` actualiza solo el nodo de color (no re-render completo)

---

## M6 — Agent Runtime
> **Meta:** Usuario escribe "muéstrame mi feed", agente llama la acción correcta y renderiza el resultado. Usuario dice "ponlo en dos columnas" y la config cambia.

- [ ] `[RUST]` `llm.rs`: cliente para Anthropic API (`claude-sonnet-4-6`)
- [ ] `[RUST]` `intent.rs`: detectar intención del usuario (fetch_data vs config_change vs chat)
- [ ] `[RUST]` `planner.rs`: dado intent + manifest, decidir qué acción UADP llamar
- [ ] `[RUST]` `config_command.rs`: convertir comando de voz a `ComponentConfigPatch`
- [ ] `[RUST]` `context.rs`: gestionar historial de conversación (últimos N mensajes)
- [ ] `[RUST]` Comando Tauri: `agent_process` (message + context → AgentResponse)
- [ ] `[RUST]` Comando Tauri: `agent_config_command` (command + type + config → patch)
- [ ] `[TS]` Hook `useAgent` que llama `agent_process` y maneja la respuesta
- [ ] `[TS]` Chat UI: mensajes del usuario + respuestas del agente + datos renderizados
- [ ] `[TS]` Integrar `applyVoiceCommand` en el chat flow

---

## M7 — Streaming en tiempo real
> **Meta:** Los items del feed aparecen uno a uno mientras llegan, como tokens de LLM.

- [ ] `[RUST]` `client.rs`: soporte SSE en el UADP client
- [ ] `[RUST]` Emitir evento Tauri `uadp:item` por cada objeto que llega del stream
- [ ] `[RUST]` Emitir `uadp:stream_end` y `uadp:stream_error`
- [ ] `[TS]` Hook `useUADPStream` que escucha eventos Tauri
- [ ] `[TS]` `ServiceView` actualizado para usar stream en lugar de fetch único
- [ ] `[TS]` `LoadingSkeleton` animado mientras el stream no termina
- [ ] `[TS]` Test: 50 items streameados uno a uno sin degradación de FPS

---

## M8 — Sincronización de perfil entre dispositivos
> **Meta:** Usuario cambia config en desktop, abre Astral en el móvil, ve la misma config.

- [ ] `[RUST]` Servidor UADP de perfil (simple, puede ser un endpoint en el mock server)
- [ ] `[RUST]` `profile_load`: descarga perfil post-login con UADP token
- [ ] `[RUST]` `profile_sync`: sube perfil modificado (debounced, cada 3 segundos)
- [ ] `[RUST]` Merge de conflictos: `last_write_wins` por campo
- [ ] `[TS]` `useUserProfile` completo con load + sync
- [ ] `[TS]` Indicador visual "sincronizando..." cuando hay cambios pendientes
- [ ] `[TS]` Test: cambio en desktop aparece en segunda instancia (simula móvil)

---

## M9 — Adapter de banco demo
> **Meta:** Usuario dice "muéstrame mi balance", agente fetchea y renderiza `uadp:account` + `uadp:transaction[]`.

- [ ] `[PROTO]` Servidor mock bancario con endpoints UADP nativos (no scraping)
- [ ] `[PROTO]` Manifest bancario con `security_tier: elevated`
- [ ] `[RUST]` Soporte para tokens de corta vida (15 min) en servicios elevated
- [ ] `[RUST]` Re-autenticación automática cuando el token expira
- [ ] `[TS]` `Transaction.tsx` completo: monto, dirección, merchant, estado
- [ ] `[TS]` Formato de moneda respetando `locale` del ai_hints
- [ ] `[TS]` `Account.tsx`: balance prominente + IBAN mascarado

---

## M10 — Audio (voz in + voz out)
> **Meta:** Usuario habla, el agente responde en voz. "Léeme los titulares de hoy."

- [ ] `[RUST]` Integrar `tauri-plugin-audio` o equivalente
- [ ] `[RUST]` Speech-to-text: capturar audio del micrófono y transcribir
- [ ] `[RUST]` Text-to-speech: sintetizar respuestas del agente
- [ ] `[TS]` Botón de micrófono en la UI del chat
- [ ] `[TS]` Indicador de "escuchando..." animado
- [ ] `[TS]` Configuración de voz en preferencias del usuario

---

## M11 — Demo video
> **Meta:** Video de 3 minutos que muestra todo funcionando. Login → feed → banco → personalización por voz.

- [ ] `[DOC]` Guión del demo
- [ ] `[DOC]` Preparar datos de prueba realistas
- [ ] Grabar demo: login con passkey (Face ID / Windows Hello)
- [ ] Grabar demo: "muéstrame mi feed de Twitter"
- [ ] Grabar demo: "ponlo en dos columnas con color verde"
- [ ] Grabar demo: "cuánto tengo en mi cuenta"
- [ ] Grabar demo: abrir en móvil → misma configuración
- [ ] Editar y publicar

---

## Backlog — Para después del demo

- [ ] `[TS]` Editor visual de ComponentConfig (drag & drop de campos)
- [ ] `[PROTO]` Adapter Amazon: búsqueda + detalle de producto + órdenes
- [ ] `[PROTO]` Adapter YouTube: feed de suscripciones + historial
- [ ] `[RUST]` Soporte para múltiples cuentas del mismo servicio
- [ ] `[PROTO]` Spec pública UADP v1.0 (IETF Internet-Draft)
- [ ] `[INFRA]` Builds de release automatizados para todas las plataformas
- [ ] `[INFRA]` Auto-update via Tauri updater plugin
- [ ] `[TS]` Modo offline: cache de últimos datos con IndexedDB
- [ ] `[TS]` Notificaciones push via SSE persistente
- [ ] `[TS]` Compartir layouts entre usuarios
- [ ] `[TS]` Renderer `uadp:channel` / `poster_grid` con `resolvePlayback()`: boton "Ver en X" para `origin`, aviso "se reiniciara" antes de PiP cuando `resumable` sea `false` (docs/UADP_Channel.md)
- [ ] `[TS]` Sondeo DRM hasta `createMediaKeys()` y volcado de resultados por plataforma en docs/Astral_Streaming_DRM.md §2.3
- [ ] `[INFRA]` Desplegar `packages/uadp-anime-guide` (Bun, puerto 4015) junto al gateway

---

## Mini TV — huecos abiertos

> Contexto completo en `docs/Astral_MiniTV.md`. Cada item apunta a su seccion.
> El subsistema esta verificado por compilacion y tests y **no se ha ejecutado
> nunca**, asi que el primer item es el que desbloquea el resto.

- [ ] `[TS]` `[RUST]` Lanzar `cargo tauri dev` y recorrer las rutas del Mini TV con raton: tarjeta `minitv` del selector de enlaces, "Ver en el Mini TV" del panel de video, boton de flotar en sus dos ramas, cerrar la ventana PiP con su cruz, y matar el proceso de la ventana PiP para ejercitar `surface_gone` (Astral_MiniTV.md §8, §10.1)
- [ ] `[TS]` Volcar el sondeo de `drm-capability.ts` hasta `createMediaKeys()` por plataforma en el binario firmado y anotarlo con fecha en `Astral_Streaming_DRM.md` §2.3 (Astral_MiniTV.md §7)
- [ ] `[TS]` Decidir el aspecto por proveedor: honrar `fixed_height_px` en `minitv-geometry.ts`, o declarar por escrito que el marco es siempre 16:9 y que un proveedor `audio_only` se dibuja con bandas. Toca el test de 397 lineas y los invariantes de maquetacion moviles (Astral_MiniTV.md §4.5, §8)
- [ ] `[TS]` Decidir y aplicar la redaccion de Dailymotion en la interfaz. El dato ya existe (`borrowed_player_id: true` en la fila, con test que lo ata a `DAILYMOTION_PLAYER_ID`); falta que decirle al usuario el dia que el player id prestado deje de servir, porque el 403 llega dentro de un iframe que el reproductor no puede inspeccionar (Astral_MiniTV.md §8)
- [ ] `[RUST]` Reofrecer Internet Archive **solo** cuando su pagina de embed monte un reproductor. La fila esta en `WITHHELD` con la medicion adjunta; reofrecerla es mover una entrada a `PROVIDERS`. Verificar antes con `cargo test -p astral-desktop -- --ignored serve_for_a_browser` (Astral_MiniTV.md §8)
- [ ] `[DOC]` Si alguien revierte `needs_relay` a "solo YouTube" (una linea en `embed.rs`), arreglar a la vez `vimeoBridge`: `addEventListener` una sola vez tras `{event:'ready'}` y como objeto, y `peerOrigin` apuntando a `player.vimeo.com`. Hoy las dos cosas son correctas como estan (Astral_MiniTV.md §4.2.1, §4.6)
- [ ] `[RUST]` Probar la ventana PiP en Windows y Linux, empezando por si `always_on_top` basta sin el equivalente de `NSWindowCollectionBehaviorFullScreenAuxiliary` (Astral_MiniTV.md §8)
- [ ] `[RUST]` Medir el coste del PiP no activante en macOS **antes** de implementarlo: una `NSPanel` no activante no recibe teclado, asi que los atajos del reproductor dejarian de existir dentro de ella. Es un intercambio, no una mejora (Astral_MiniTV.md §8)
- [ ] `[TS]` Probar el intercambio de licencia FairPlay contra un servidor real; `createMediaKeys()` ya esta probado, pedir y usar una licencia no (Astral_MiniTV.md §7)
- [ ] `[INFRA]` Decidir si `vitest.config.ts` de la raiz adopta el plugin de Solid y las condiciones de navegador. Coste medido: 92 tests en 5 ficheros se rompen por `import.meta.url`. Y las condiciones **sustituyen** los valores por defecto de Vite, asi que hacen falta `['browser','development','module','import','default']` o `solid-js` deja de resolver (Astral_MiniTV.md §9.3)
- [ ] `[DOC]` Anotar en `Astral_MiniTV.md` §9.1 si la build de cliente cambia alguna vez el resultado de los 33 tests que alcanzan `createEffect`; hoy son 0 vacios con 33 de superficie expuesta

---

## Notas de arquitectura

Ver los documentos en `docs/` para contexto completo:

| Documento | Qué cubre |
|---|---|
| `UADP_Architecture_v0.1.docx` | Protocolo base, autenticación, autodiscovery |
| `UADP_Schema_Registry_v0.1.docx` | Tipos canónicos y common actions por categoría |
| `UADP_Flexibility_v0.1.docx` | ext.*, ai_hints, degradación graceful |
| `Astral_Repo_Guide_v0.1.docx` | Stack, estructura del repo, milestones |
| `Astral_RenderLayer_v0.1.docx` | ComponentConfig, Solid engine, sincronización |
| `Astral_MiniTV.md` | Mini TV: arbitro de reproduccion, origen loopback, relé, geometria, PiP |
| `UADP_Channel.md` | `uadp:channel`, bloque `playback`, `uadp:schedule_entry` |
| `Astral_Streaming_DRM.md` | Por que Crunchyroll y Netflix no se reproducen dentro de Astral |
