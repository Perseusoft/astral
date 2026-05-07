//! Context builder — assembles the full agent context from sentinel and UADP discovery.

use crate::sentinel::SentinelClient;

use super::{AgentContext, ConnectorInfo};
use crate::agent_runtime::input::UnifiedInput;
use crate::agent_runtime::llm::{LlmMessage, Tool};
use crate::agent_runtime::MindError;

/// Service discovered from a running UADP endpoint.
#[derive(Debug, Clone)]
struct DiscoveredEndpoint {
    path: String,
    method: String,
    description: String,
}

#[derive(Debug, Clone)]
struct DiscoveredService {
    service_id: String,
    service_name: String,
    category: String,
    base_url: String,
    endpoints: Vec<DiscoveredEndpoint>,
    ai_hints: Option<serde_json::Value>,
}

/// Builds the [`AgentContext`] that is passed to the LLM on each turn.
pub struct ContextBuilder {
    sentinel: SentinelClient,
    #[allow(dead_code)]
    max_context_tokens: usize,
    #[allow(dead_code)]
    history_turns: usize,
    cosmos_services: Vec<(String, u16)>,
}

impl ContextBuilder {
    pub fn new(sentinel: SentinelClient, max_context_tokens: usize, history_turns: usize) -> Self {
        // All Cosmos services and their ports
        let cosmos_services = vec![
            ("nova".into(), 4001),
            ("pulse".into(), 4002),
            ("orbit".into(), 4003),
            ("zinc".into(), 4004),
            ("market".into(), 4005),
            ("stream".into(), 4006),
            ("echo".into(), 4007),
            ("herald".into(), 4008),
            ("lyra".into(), 4009),
            ("vortex".into(), 4010),
            ("beacon".into(), 4011),
            ("compass".into(), 4012),
            ("flame".into(), 4013),
            ("atlas".into(), 4014),
        ];

        Self {
            sentinel,
            max_context_tokens,
            history_turns,
            cosmos_services,
        }
    }

    pub fn sentinel(&self) -> &SentinelClient {
        &self.sentinel
    }

    /// Discover UADP manifest from a running service.
    async fn discover_service(
        service_id: &str,
        port: u16,
    ) -> Option<DiscoveredService> {
        let url = format!("http://localhost:{}/.well-known/uadp.json", port);
        let client = reqwest::Client::new();
        let resp = client.get(&url).timeout(std::time::Duration::from_secs(2)).send().await.ok()?;
        let manifest: serde_json::Value = resp.json().await.ok()?;

        let service_name = manifest.get("service_name")
            .and_then(|v| v.as_str())
            .unwrap_or(service_id)
            .to_string();
        let category = manifest.get("category")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let base_url = format!("http://localhost:{}", port);

        let endpoints: Vec<DiscoveredEndpoint> = manifest.get("endpoints")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter().filter_map(|ep| {
                    Some(DiscoveredEndpoint {
                        path: ep.get("path")?.as_str()?.to_string(),
                        method: ep.get("method")?.as_str()?.to_string(),
                        description: ep.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    })
                }).collect()
            })
            .unwrap_or_default();

        let ai_hints = manifest.get("ai_hints").cloned();

        Some(DiscoveredService {
            service_id: service_id.to_string(),
            service_name,
            category,
            base_url,
            endpoints,
            ai_hints,
        })
    }

    /// Discover all running Cosmos services.
    async fn discover_all_services(&self) -> Vec<DiscoveredService> {
        let mut services = Vec::new();
        let futs: Vec<_> = self.cosmos_services.iter()
            .map(|(id, port)| Self::discover_service(id, *port))
            .collect();

        let results = futures::future::join_all(futs).await;
        for svc in results.into_iter().flatten() {
            services.push(svc);
        }
        services
    }

    /// Assemble the full context for a given agent and input.
    pub async fn build(
        &self,
        input: UnifiedInput,
        _agent_id: &str,
    ) -> Result<AgentContext, MindError> {
        // Discover live Cosmos services
        let discovered = self.discover_all_services().await;

        let active_connectors: Vec<ConnectorInfo> = discovered
            .iter()
            .map(|svc| ConnectorInfo {
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                capabilities: svc.endpoints.iter()
                    .map(|ep| format!("{} {} - {}", ep.method, ep.path, ep.description))
                    .collect(),
            })
            .collect();

        // Fetch profile from sentinel (best-effort)
        let user_profile = self.sentinel.get_profile().await
            .map(|p| serde_json::to_value(p).unwrap_or_default())
            .unwrap_or_else(|_| serde_json::json!({
                "base": { "display_name": "Alejandro", "locale": "es-MX" }
            }));

        // Build system prompt with real service info
        let system_prompt = build_system_prompt(&discovered, &user_profile);

        Ok(AgentContext {
            system_prompt,
            user_profile,
            active_connectors,
            memory_entries: vec![],
            current_components: vec![],
            recent_history: vec![],
            current_input: input,
        })
    }

    /// Convert an [`AgentContext`] into LLM messages.
    pub fn to_messages(&self, ctx: &AgentContext) -> Vec<LlmMessage> {
        let mut messages: Vec<LlmMessage> = Vec::new();

        messages.push(LlmMessage {
            role: "system".into(),
            content: ctx.system_prompt.clone(),
        });

        for msg in &ctx.recent_history {
            messages.push(LlmMessage {
                role: msg.role.clone(),
                content: msg.content.clone(),
            });
        }

        messages.push(LlmMessage {
            role: "user".into(),
            content: ctx.current_input.content.clone(),
        });

        messages
    }

    /// Generate tool definitions from discovered UADP services.
    pub fn build_tools(&self, connectors: &[ConnectorInfo]) -> Vec<Tool> {
        let mut tools = Vec::new();
        for conn in connectors {
            // Create one tool per service with a generic "query" action
            tools.push(Tool {
                name: format!("{}_query", conn.service_id),
                description: format!(
                    "Query the {} service. Available endpoints: {}",
                    conn.service_name,
                    conn.capabilities.join("; ")
                ),
                parameters: serde_json::json!({
                    "type": "object",
                    "properties": {
                        "endpoint": {
                            "type": "string",
                            "description": "The API endpoint path to call (e.g. /uadp/v1/feed)"
                        },
                        "method": {
                            "type": "string",
                            "enum": ["GET", "POST"],
                            "description": "HTTP method"
                        },
                        "params": {
                            "type": "object",
                            "description": "Query parameters or request body"
                        }
                    },
                    "required": ["endpoint", "method"]
                }),
            });
        }
        tools
    }
}

/// Build a rich system prompt with all discovered service information.
fn build_system_prompt(services: &[DiscoveredService], profile: &serde_json::Value) -> String {
    let user_name = profile.get("base")
        .and_then(|b| b.get("display_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("usuario");

    let locale = profile.get("base")
        .and_then(|b| b.get("locale"))
        .and_then(|v| v.as_str())
        .unwrap_or("es-MX");

    let mut prompt = format!(
r#"Eres Astral, el agente personal de {user_name}. Eres parte de un navegador inteligente que se conecta a los servicios del usuario via el protocolo UADP.

IDIOMA: Responde en español ({locale}) a menos que el usuario hable en otro idioma.

REGLAS IMPORTANTES:
- NUNCA inventes datos. Si no tienes acceso a un servicio o los datos no están disponibles, dilo claramente.
- Cuando el usuario pida datos, USA las herramientas (tools) disponibles para hacer llamadas reales a los servicios.
- Si una herramienta falla, informa al usuario del error.
- Sé conciso y directo. No hagas listas largas a menos que te las pidan.
- Los montos de dinero están en MXN (pesos mexicanos) con formato $X,XXX.XX

SERVICIOS CONECTADOS:
"#);

    for svc in services {
        prompt.push_str(&format!("\n### {} ({}) — {}\n", svc.service_name, svc.service_id, svc.category));
        prompt.push_str(&format!("Base URL: {}\n", svc.base_url));
        prompt.push_str("Endpoints:\n");
        for ep in &svc.endpoints {
            prompt.push_str(&format!("  - {} {} — {}\n", ep.method, ep.path, ep.description));
        }
        if let Some(hints) = &svc.ai_hints {
            if let Some(desc) = hints.get("description").or(hints.get("persona")).and_then(|v| v.as_str()) {
                prompt.push_str(&format!("Contexto: {}\n", desc));
            }
            if let Some(goals) = hints.get("user_goals").and_then(|v| v.as_array()) {
                let goals_str: Vec<&str> = goals.iter().filter_map(|g| g.as_str()).collect();
                prompt.push_str(&format!("Casos de uso: {}\n", goals_str.join(", ")));
            }
            if let Some(rules) = hints.get("safety_rules").and_then(|v| v.as_array()) {
                for rule in rules.iter().filter_map(|r| r.as_str()) {
                    prompt.push_str(&format!("⚠ {}\n", rule));
                }
            }
        }
    }

    prompt.push_str("\nPara consultar un servicio, usa la herramienta {service_id}_query con el endpoint, método y parámetros apropiados. El sistema ejecutará la llamada UADP real y te devolverá los datos.\n");

    prompt
}
