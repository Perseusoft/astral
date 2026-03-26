//! Action planner that converts intents into executable action sequences.
//!
//! Given a detected intent and a service manifest, the planner produces
//! an ordered list of actions the agent should take.

use crate::intent::Intent;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// A single action the agent should execute.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Action {
    /// Type of action to execute.
    pub action_type: ActionType,
    /// Target service domain, if applicable.
    pub service: Option<String>,
    /// The UADP action name, if applicable.
    pub action_name: Option<String>,
    /// Parameters for the action.
    pub params: HashMap<String, serde_json::Value>,
}

/// The type of action the agent can take.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ActionType {
    /// Call a UADP service endpoint.
    UadpCall,
    /// Respond with text to the user.
    TextResponse,
    /// Apply a configuration change.
    ConfigUpdate,
    /// Read text aloud via audio.
    AudioResponse,
}

/// A simplified manifest view used by the planner.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlannerManifest {
    /// Service domain.
    pub domain: String,
    /// Available action names.
    pub available_actions: Vec<String>,
}

/// Planner that converts intents into action sequences.
///
/// In production, this will use the LLM to generate multi-step plans.
/// For M1, it uses simple direct mapping.
pub struct Planner;

impl Planner {
    /// Create a new planner.
    pub fn new() -> Self {
        Self
    }

    /// Plan a sequence of actions for the given intent.
    ///
    /// Returns an ordered vec of actions to execute. The agent runtime
    /// executes these sequentially, passing results between steps.
    pub fn plan(
        &self,
        intent: &Intent,
        manifest: Option<&PlannerManifest>,
    ) -> Vec<Action> {
        match intent {
            Intent::FetchData {
                service,
                action,
                params,
            } => {
                let mut actions = Vec::new();

                // Verify the action is available in the manifest
                let action_available = manifest
                    .map(|m| m.available_actions.contains(action))
                    .unwrap_or(true); // optimistic if no manifest

                if action_available {
                    actions.push(Action {
                        action_type: ActionType::UadpCall,
                        service: Some(service.clone()),
                        action_name: Some(action.clone()),
                        params: params.clone(),
                    });
                } else {
                    actions.push(Action {
                        action_type: ActionType::TextResponse,
                        service: None,
                        action_name: None,
                        params: HashMap::from([(
                            "text".to_string(),
                            serde_json::Value::String(format!(
                                "The action '{}' is not available for {}.",
                                action, service
                            )),
                        )]),
                    });
                }

                actions
            }
            Intent::ConfigChange { command } => {
                vec![Action {
                    action_type: ActionType::ConfigUpdate,
                    service: None,
                    action_name: None,
                    params: HashMap::from([(
                        "command".to_string(),
                        serde_json::Value::String(command.clone()),
                    )]),
                }]
            }
            Intent::Chat { message } => {
                vec![Action {
                    action_type: ActionType::TextResponse,
                    service: None,
                    action_name: None,
                    params: HashMap::from([(
                        "message".to_string(),
                        serde_json::Value::String(message.clone()),
                    )]),
                }]
            }
        }
    }
}

impl Default for Planner {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_plan_fetch_data() {
        let planner = Planner::new();
        let intent = Intent::FetchData {
            service: "twitter.com".to_string(),
            action: "get_feed".to_string(),
            params: HashMap::new(),
        };
        let actions = planner.plan(&intent, None);
        assert_eq!(actions.len(), 1);
        assert!(matches!(actions[0].action_type, ActionType::UadpCall));
    }

    #[test]
    fn test_plan_config_change() {
        let planner = Planner::new();
        let intent = Intent::ConfigChange {
            command: "set_theme dark".to_string(),
        };
        let actions = planner.plan(&intent, None);
        assert_eq!(actions.len(), 1);
        assert!(matches!(actions[0].action_type, ActionType::ConfigUpdate));
    }

    #[test]
    fn test_plan_unavailable_action() {
        let planner = Planner::new();
        let manifest = PlannerManifest {
            domain: "twitter.com".to_string(),
            available_actions: vec!["get_profile".to_string()],
        };
        let intent = Intent::FetchData {
            service: "twitter.com".to_string(),
            action: "delete_account".to_string(),
            params: HashMap::new(),
        };
        let actions = planner.plan(&intent, Some(&manifest));
        assert_eq!(actions.len(), 1);
        assert!(matches!(actions[0].action_type, ActionType::TextResponse));
    }
}
