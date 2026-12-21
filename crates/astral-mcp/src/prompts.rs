//! MCP prompts: ready-made requests a user can pick in their client.
//!
//! * `create-test-for-ticket` — turn a ticket into a saved, reproducible test
//!   the user can watch with ▶ Play in Astral (#32).
//! * `whats-new` — what this version of Astral added for agents (#167).
//! * `write-guide` — turn a real walkthrough of a web app into a user guide
//!   (Markdown + HTML, screenshots, a recording) in a requested language (#48).

use rmcp::model::{GetPromptResult, Prompt, PromptArgument, PromptMessage, Role};
use serde_json::{Map, Value};

pub const CREATE_TEST_FOR_TICKET: &str = "create-test-for-ticket";
pub const WRITE_GUIDE: &str = "write-guide";
pub const WHATS_NEW: &str = "whats-new";

#[must_use]
pub fn list() -> Vec<Prompt> {
    vec![
        Prompt::new(
            CREATE_TEST_FOR_TICKET,
            Some("Write and save a reproducible Astral test for a ticket, then open it in Astral so the user can watch it with ▶ Play"),
            Some(vec![
                PromptArgument::new("ticket").with_description("The ticket, e.g. Perseusoft/astral#31 or its URL").with_required(true),
                PromptArgument::new("flow").with_description("What to test, in words (optional: otherwise read it from the ticket)").with_required(false),
                PromptArgument::new("env").with_description("The env of .astral/config.json to use (optional)").with_required(false),
            ]),
        ),
        Prompt::new(
            WRITE_GUIDE,
            Some("Walk through a web app and write a user guide of it (Markdown and HTML, with screenshots and a recording) in a language"),
            Some(vec![
                PromptArgument::new("task").with_description("What the guide teaches, e.g. \"how to create an account\"").with_required(true),
                PromptArgument::new("lang").with_description("The guide's language as a code, e.g. es or en (default en)").with_required(false),
                PromptArgument::new("url").with_description("Where the walkthrough starts (optional: the current tab otherwise)").with_required(false),
                PromptArgument::new("audience").with_description("end-user (default: plain language) or internal (may name components, environments and test ids)").with_required(false),
            ]),
        ),
        Prompt::new(WHATS_NEW, Some("What is new in this version of Astral for agents: new tools and modes, one line each"), None),
    ]
}

/// The prompt's text for these arguments.
///
/// # Errors
///
/// An unknown prompt or a missing ticket.
pub fn get(name: &str, args: Option<&Map<String, Value>>) -> Result<GetPromptResult, String> {
    let arg = |k: &str| args.and_then(|a| a.get(k)).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(500).collect::<String>());
    if name == WHATS_NEW {
        let text = format!("{}\n\nUse what applies to the task, and tell the user about anything that changes how you work with their browser.", crate::whatsnew::block());
        return Ok(GetPromptResult::new(vec![PromptMessage::new_text(Role::User, text)]).with_description(format!("What is new in Astral {}", crate::whatsnew::version())));
    }
    if name == WRITE_GUIDE {
        return write_guide(&arg);
    }
    if name != CREATE_TEST_FOR_TICKET {
        return Err(format!("unknown prompt {:?}", name.chars().take(60).collect::<String>()));
    }
    let ticket = arg("ticket").ok_or("the ticket argument is required")?;
    let flow = arg("flow").map_or_else(|| "the flow the ticket describes (read the ticket first)".to_owned(), |f| format!("this flow: {f}"));
    let env = arg("env").map_or_else(String::new, |e| format!(" Use env {e:?}."));
    let text = format!(
        "Create a reproducible Astral test for ticket {ticket}, covering {flow}.{env}\n\
1. Call astral_project_info() to see the project's envs and credential names (never values). If a login needs a credential that is not declared, ask me to add it to .astral/config.json as a reference (keychain set in Astral, env ASTRAL_TEST_…, or local in a gitignored .astral/secrets.local.json). Never write a password anywhere.\n\
2. Open your own tab with open_tab at the env's base URL and pass its tabId to run_script; do not drive a tab you did not open unless I give it to you. Write the script with run_script: one astral.test(name, async () => {{…}}, {{record: 'actions'}}) with an astral.step per stage; navigate with astral.url('/path'); log in with astral.fill({{locator, credential: '<name>', field: 'username'|'password'|'otp'}}); check outcomes with astral.expect.visible/text/url/request/noErrors. Write the test name, step names, screenshot names and expectations in English, even if I, the ticket or the page use another language (locators keep the page's own text). Run it until it passes (or fails for the reason the ticket reports).\n\
3. Save it: test_save({{name, script, ticket: \"{ticket}\"}}) (temporary: true if I only need it for now).\n\
4. Call test_open_in_astral({{id}}) and tell me it is ready: I will press ▶ Play in Astral to watch it. Then, if I ask, post the run's markdown summary (test_run_get) as a comment on the ticket and attach the screenshots it lists (they are in the run folder). Close the tabs you opened with close_tab when you are done."
    );
    Ok(GetPromptResult::new(vec![PromptMessage::new_text(Role::User, text)]).with_description(format!("Reproducible Astral test for {ticket}")))
}

/// The `write_guide` prompt.
fn write_guide(arg: &dyn Fn(&str) -> Option<String>) -> Result<GetPromptResult, String> {
    let task = arg("task").ok_or("the task argument is required")?;
    let lang = arg("lang").unwrap_or_else(|| "en".to_owned());
    let start = arg("url").map_or_else(|| "the tab I have open (list_tabs)".to_owned(), |u| format!("{u} (open it in your own tab with open_tab and pass that tabId to run_script)"));
    let audience = match arg("audience").map(|a| a.to_ascii_lowercase()).as_deref() {
        None | Some("end-user") => "Audience: end users. Write in plain language: no internal jargon, selectors, element ids, component names, environments or test ids anywhere in the guide (step names, title, intro).",
        Some("internal") => "Audience: the internal team. The guide may mention components, environments and test ids where that helps a colleague reproduce or maintain the flow.",
        Some(other) => return Err(format!("audience must be end-user or internal, got {other:?}")),
    };
    let text = format!(
        "Write a user guide: {task}. Language of the guide: {lang}. Start from {start}. {audience}\n\
1. Plan the flow as the steps a user takes, in user-facing words (\"Open the sign-up page\", \"Fill in your details\", \"Confirm\"), not as test stages. Explore the app first if you do not know it (snapshot, find). Use a throwaway or demo account, never a real person's data, and never write a password anywhere: use astral.fill with a credential if one is declared (astral_project_info()).\n\
2. Run it once with run_script and timeoutMs 120000: return await astral.test('<name>', async () => {{ await astral.step('<user-facing step name in {lang}>', async () => {{ … }}); … }}, {{record: 'video', guide: {{lang: '{lang}', title: '<guide title in {lang}>', intro: '<one or two sentences in {lang}: who the guide is for and what it achieves>'}}}}). Write the step names, the title and the intro in {lang}. Where a step is easy to miss (a small icon, one of several similar buttons), also call astral.screenshot({{name: '<name>', annotate: [{{shape: 'arrow', to: {{role: 'button', name: '<label>'}}, text: '<short text in {lang}>'}}]}}) inside that step to mark it (shapes: arrow, circle, rect, text, step, highlight; astral.help('test') lists them). Annotate sparingly: most steps need no marks. Astral writes each action's instruction and screenshot, and the captions drawn on the page, in that language.\n\
3. Check the result: if status is 'failed' the guide carries a warning, so fix the flow and run again; never hand over a guide with that warning. Read guide.md in the run folder (the result's dir) and check the screenshots show what the text says (read a few of them).\n\
4. Improve the prose if it helps: you may edit the copy of guide.md you give me (clearer wording, a short note before a tricky step), but never add a step or an action the run did not do, and keep the image links. guide.html is the same guide as a self-contained page; tell me if you edited only the Markdown.\n\
5. Report the files: guide.md, guide.html, report.html and the recording (recording.mp4 where Astral could encode one, otherwise recording.png), all in the run folder, with their absolute paths.\n\
6. Documenting is also a review: report the problems you noticed, even ones you worked around. Look for errors (a failed step, console or network errors from test_run_get, a broken flow), visual defects in the screenshots (overlapping, clipped or misaligned elements, broken images, low contrast), language problems in {lang} (typos, untranslated or mixed-language strings, inconsistent terms) and responsive problems (call layout_check with viewport 'mobile' and 'tablet' on each page of the guide; status skipped is not a pass). After the files, give a Findings list, one line each: page or step, kind (error, visual, language or responsive), what you saw, the evidence path, and a fix if it is obvious. Write findings in English and quote page text as it is. Keep findings out of the guide itself. If this work has a task session, also add a short summary to its notes: read them with task_get, then task_update with the old notes plus the summary (notes replaces the old text)."
    );
    Ok(GetPromptResult::new(vec![PromptMessage::new_text(Role::User, text)]).with_description(format!("User guide: {task}")))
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

    #[test]
    fn the_whats_new_prompt() {
        assert!(list().iter().any(|p| p.name == WHATS_NEW));
        let v = serde_json::to_value(get(WHATS_NEW, None).unwrap()).unwrap().to_string();
        assert!(v.contains("New in ") && v.contains("request_scenario") && v.contains("request_run"), "{v}");
    }

    #[test]
    fn the_guide_prompt() {
        assert!(list().iter().any(|p| p.name == WRITE_GUIDE));
        let mut a = Map::new();
        a.insert("task".into(), Value::String("how to create an account".into()));
        a.insert("lang".into(), Value::String("es".into()));
        let v = serde_json::to_value(get(WRITE_GUIDE, Some(&a)).unwrap()).unwrap().to_string();
        assert!(v.contains("guide: {lang: 'es'") && v.contains("record: 'video'") && v.contains("guide.md") && v.contains("never add a step"), "{v}");
        assert!(v.contains("Findings") && v.contains("layout_check") && v.contains("Keep findings out of the guide"), "{v}");
        assert!(get(WRITE_GUIDE, None).is_err());
        assert!(v.contains("Audience: end users") && !v.contains("Audience: the internal team"), "{v}");
        a.insert("audience".into(), Value::String("Internal".into()));
        let v = serde_json::to_value(get(WRITE_GUIDE, Some(&a)).unwrap()).unwrap().to_string();
        assert!(v.contains("Audience: the internal team") && v.contains("never add a step"), "{v}");
        a.insert("audience".into(), Value::String("press".into()));
        assert!(get(WRITE_GUIDE, Some(&a)).is_err());
    }
}
