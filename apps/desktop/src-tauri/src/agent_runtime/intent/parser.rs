//! Intent parser — extracts structured intent plans from LLM responses.
//!
//! Maps tool calls to UADP actions and text content to conversational
//! responses, producing an [`IntentPlan`] that drives the execution step.

use crate::agent_runtime::input::Modality;
use crate::agent_runtime::llm::LlmResponse;

use super::{Action, ActionType, ComponentConfigPatch, Entity, Intent, IntentPlan};

/// Stateless parser that converts LLM output into an executable plan.
pub struct IntentParser;

impl IntentParser {
    /// Parse an [`LlmResponse`] into an [`IntentPlan`].
    ///
    /// If the response contains tool calls, each is mapped to a concrete
    /// action.  If no tool calls are present, the intent defaults to
    /// [`Intent::Conversation`].
    pub fn parse_from_llm_response(response: &LlmResponse) -> IntentPlan {
        if response.tool_calls.is_empty() {
            return IntentPlan {
                intent: Intent::Conversation,
                entities: Vec::new(),
                actions: Vec::new(),
                response_text: response.content.clone(),
                response_modality: Modality::Text,
                component_patch: None,
            };
        }

        let mut actions: Vec<Action> = Vec::new();
        let mut entities: Vec<Entity> = Vec::new();
        let mut primary_intent: Option<Intent> = None;
        let mut component_patch: Option<ComponentConfigPatch> = None;

        for tc in &response.tool_calls {
            let (service_id, action_name) = split_tool_name(&tc.name);

            // Classify intent from the first tool call.
            if primary_intent.is_none() {
                primary_intent = Some(classify_intent(
                    &service_id,
                    &action_name,
                    &tc.arguments,
                ));
            }

            // Extract entities from arguments.
            if let Some(obj) = tc.arguments.as_object() {
                for (key, val) in obj {
                    entities.push(Entity {
                        name: key.clone(),
                        entity_type: infer_entity_type(val),
                        value: val.clone(),
                    });
                }
            }

            // Determine action type.
            let action_type = if action_name.starts_with("configure_") {
                let patch = ComponentConfigPatch {
                    uadp_type: service_id.clone(),
                    changes: tc.arguments.clone(),
                };
                component_patch = Some(patch);
                ActionType::ConfigUpdate
            } else {
                ActionType::UadpCall
            };

            actions.push(Action {
                action_type,
                service_id: Some(service_id),
                action_name,
                params: tc.arguments.clone(),
            });
        }

        IntentPlan {
            intent: primary_intent.unwrap_or(Intent::Conversation),
            entities,
            actions,
            response_text: response.content.clone(),
            response_modality: Modality::Text,
            component_patch,
        }
    }
}

/// Split a tool name like `nova__get_feed` or `nova_get_feed` into
/// (service_id, action_name).
fn split_tool_name(name: &str) -> (String, String) {
    // Try double-underscore first (convention from the spec).
    if let Some((service, action)) = name.split_once("__") {
        return (service.to_string(), action.to_string());
    }
    // Fall back to first underscore.
    if let Some((service, action)) = name.split_once('_') {
        return (service.to_string(), action.to_string());
    }
    (String::new(), name.to_string())
}

/// Classify the intent based on the tool call information.
fn classify_intent(
    service: &str,
    action: &str,
    params: &serde_json::Value,
) -> Intent {
    if action.starts_with("get_") || action.starts_with("list_") || action.starts_with("fetch_") {
        let page_type = params
            .get("page_type")
            .and_then(|v| v.as_str())
            .unwrap_or("default")
            .to_string();
        Intent::FetchData {
            service: service.to_string(),
            page_type,
            params: params.clone(),
        }
    } else if action.starts_with("create_")
        || action.starts_with("update_")
        || action.starts_with("delete_")
        || action.starts_with("post_")
    {
        Intent::WriteData {
            service: service.to_string(),
            action: action.to_string(),
            payload: params.clone(),
        }
    } else if action.starts_with("configure_") {
        Intent::ConfigureComponent {
            component_type: service.to_string(),
            patch: ComponentConfigPatch {
                uadp_type: service.to_string(),
                changes: params.clone(),
            },
        }
    } else if action == "navigate" || action.starts_with("go_to") {
        let destination = params
            .get("destination")
            .and_then(|v| v.as_str())
            .unwrap_or("home")
            .to_string();
        Intent::Navigate { destination }
    } else {
        Intent::FetchData {
            service: service.to_string(),
            page_type: "default".into(),
            params: params.clone(),
        }
    }
}

/// Infer a simple entity type label from a JSON value.
fn infer_entity_type(val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::String(_) => "string".into(),
        serde_json::Value::Number(_) => "number".into(),
        serde_json::Value::Bool(_) => "boolean".into(),
        serde_json::Value::Array(_) => "array".into(),
        serde_json::Value::Object(_) => "object".into(),
        serde_json::Value::Null => "null".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_runtime::llm::{LlmResponse, TokenUsage, ToolCall};

    #[test]
    fn test_conversation_intent_when_no_tool_calls() {
        let resp = LlmResponse {
            content: "Hello, how can I help?".into(),
            tool_calls: vec![],
            usage: TokenUsage::default(),
        };
        let plan = IntentParser::parse_from_llm_response(&resp);
        assert!(matches!(plan.intent, Intent::Conversation));
        assert_eq!(plan.response_text, "Hello, how can I help?");
        assert!(plan.actions.is_empty());
    }

    #[test]
    fn test_fetch_data_intent_from_tool_call() {
        let resp = LlmResponse {
            content: "Let me fetch that.".into(),
            tool_calls: vec![ToolCall {
                id: "call_1".into(),
                name: "nova__get_feed".into(),
                arguments: serde_json::json!({"limit": 5}),
            }],
            usage: TokenUsage::default(),
        };
        let plan = IntentParser::parse_from_llm_response(&resp);
        assert!(matches!(plan.intent, Intent::FetchData { .. }));
        assert_eq!(plan.actions.len(), 1);
        assert_eq!(plan.actions[0].action_name, "get_feed");
    }
}
