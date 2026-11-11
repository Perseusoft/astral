//! MCP prompts: ready-made requests a user can pick in their client.
//!
//! * `create-test-for-ticket` — turn a ticket into a saved, reproducible test
//!   the user can watch with ▶ Play in Astral (#32).

use rmcp::model::{GetPromptResult, Prompt, PromptArgument, PromptMessage, Role};
use serde_json::{Map, Value};

pub const CREATE_TEST_FOR_TICKET: &str = "create-test-for-ticket";

#[must_use]
pub fn list() -> Vec<Prompt> {
    vec![Prompt::new(
        CREATE_TEST_FOR_TICKET,
        Some("Write and save a reproducible Astral test for a ticket, then open it in Astral so the user can watch it with ▶ Play"),
        Some(vec![
            PromptArgument::new("ticket").with_description("The ticket, e.g. Perseusoft/astral#31 or its URL").with_required(true),
            PromptArgument::new("flow").with_description("What to test, in words (optional: otherwise read it from the ticket)").with_required(false),
            PromptArgument::new("env").with_description("The env of .astral/config.json to use (optional)").with_required(false),
        ]),
    )]
}

/// The prompt's text for these arguments.
///
/// # Errors
///
/// An unknown prompt or a missing ticket.
pub fn get(name: &str, args: Option<&Map<String, Value>>) -> Result<GetPromptResult, String> {
    if name != CREATE_TEST_FOR_TICKET {
        return Err(format!("unknown prompt {:?}", name.chars().take(60).collect::<String>()));
    }
    let arg = |k: &str| args.and_then(|a| a.get(k)).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(500).collect::<String>());
    let ticket = arg("ticket").ok_or("the ticket argument is required")?;
    let flow = arg("flow").map_or_else(|| "the flow the ticket describes (read the ticket first)".to_owned(), |f| format!("this flow: {f}"));
    let env = arg("env").map_or_else(String::new, |e| format!(" Use env {e:?}."));
    let text = format!(
        "Create a reproducible Astral test for ticket {ticket}, covering {flow}.{env}\n\
1. Call astral_project_info() to see the project's envs and credential names (never values). If a login needs a credential that is not declared, ask me to add it to .astral/config.json as a reference (keychain set in Astral, env ASTRAL_TEST_…, or local in a gitignored .astral/secrets.local.json). Never write a password anywhere.\n\
2. Write the script with run_script: one astral.test(name, async () => {{…}}, {{record: 'actions'}}) with an astral.step per stage; navigate with astral.url('/path'); log in with astral.fill({{locator, credential: '<name>', field: 'username'|'password'|'otp'}}); check outcomes with astral.expect.visible/text/url/request/noErrors. Write the test name, step names, screenshot names and expectations in English, even if I, the ticket or the page use another language (locators keep the page's own text). Run it until it passes (or fails for the reason the ticket reports).\n\
3. Save it: test_save({{name, script, ticket: \"{ticket}\"}}) (temporary: true if I only need it for now).\n\
4. Call test_open_in_astral({{id}}) and tell me it is ready: I will press ▶ Play in Astral to watch it. Then, if I ask, post the run's markdown summary (test_run_get) as a comment on the ticket and attach the screenshots it lists (they are in the run folder)."
    );
    Ok(GetPromptResult::new(vec![PromptMessage::new_text(Role::User, text)]).with_description(format!("Reproducible Astral test for {ticket}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ticket_prompt() {
        assert_eq!(list()[0].name, CREATE_TEST_FOR_TICKET);
        let mut a = Map::new();
        a.insert("ticket".into(), Value::String("Perseusoft/astral#31".into()));
        let r = get(CREATE_TEST_FOR_TICKET, Some(&a)).unwrap();
        let v = serde_json::to_value(&r).unwrap().to_string();
        assert!(v.contains("test_save") && v.contains("test_open_in_astral") && v.contains("Perseusoft/astral#31") && v.contains("credential") && v.contains("in English"), "{v}");
        assert!(get(CREATE_TEST_FOR_TICKET, None).is_err());
        assert!(get("nope", Some(&a)).is_err());
    }
}
