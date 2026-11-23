//! View → Zoom In / Zoom Out / Actual Size for browser tabs.
//!
//! A tab is a native child webview. While it has keyboard focus the main
//! window's JavaScript never sees a key, so the zoom shortcuts are native menu
//! accelerators that emit `browser:zoom-shortcut` `{ action: 'in' | 'out' |
//! 'reset' }` to the main window; the frontend decides the new factor and calls
//! `browser_tab_set_zoom`.
//!
//! Labels are English: the app has no Rust-side locale (the UI language lives in
//! the frontend).
//!
//! Only macOS has an application menu today (Tauri installs its default one
//! there; Windows and Linux have none). The items are appended to that default
//! menu's View submenu, so the app, Edit (copy/paste inside webviews) and
//! Window menus are untouched. Not wired on Windows or Linux: a menu bar there
//! would be a visible UI change that is a design decision.

#[cfg(target_os = "macos")]
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem},
    AppHandle, Emitter,
};

#[cfg(target_os = "macos")]
const IN: &str = "astral-zoom-in";
#[cfg(target_os = "macos")]
const IN_PLUS: &str = "astral-zoom-in-plus";
#[cfg(target_os = "macos")]
const OUT: &str = "astral-zoom-out";
#[cfg(target_os = "macos")]
const RESET: &str = "astral-zoom-reset";

/// The shortcut action a menu item id stands for.
#[cfg(target_os = "macos")]
fn action_for(id: &str) -> Option<&'static str> {
    match id {
        IN | IN_PLUS => Some("in"),
        OUT => Some("out"),
        RESET => Some("reset"),
        _ => None,
    }
}

/// Install the app menu with the zoom items. Failure leaves the default menu.
#[cfg(target_os = "macos")]
pub fn install(app: &AppHandle) {
    if let Err(e) = try_install(app) {
        tracing::warn!(error = %e, "could not add the zoom items to the View menu");
    }
}

#[cfg(target_os = "macos")]
fn try_install(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::default(app)?;
    let view = menu.items()?.into_iter().find_map(|item| match item {
        MenuItemKind::Submenu(sub) if sub.text().is_ok_and(|t| t == "View") => Some(sub),
        _ => None,
    });
    let Some(view) = view else {
        return Ok(());
    };
    // Cmd+= is what the key produces; Cmd+Plus is the label people expect, so
    // both are offered (the second as its own item: one item holds one key).
    view.prepend_items(&[
        &MenuItem::with_id(app, IN, "Zoom In", true, Some("CmdOrCtrl+="))?,
        &MenuItem::with_id(app, IN_PLUS, "Zoom In (Plus)", true, Some("CmdOrCtrl+Plus"))?,
        &MenuItem::with_id(app, OUT, "Zoom Out", true, Some("CmdOrCtrl+-"))?,
        &MenuItem::with_id(app, RESET, "Actual Size", true, Some("CmdOrCtrl+0"))?,
        &PredefinedMenuItem::separator(app)?,
    ])?;
    app.set_menu(menu)?;
    Ok(())
}

/// Forward a zoom menu click to the main window.
#[cfg(target_os = "macos")]
pub fn on_menu_event(app: &AppHandle, event: &MenuEvent) {
    if let Some(action) = action_for(event.id().as_ref()) {
        let _ = app.emit_to(
            tauri::EventTarget::webview(crate::commands::browser::MAIN_WINDOW),
            "browser:zoom-shortcut",
            serde_json::json!({ "action": action }),
        );
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn both_zoom_in_keys_map_to_in() {
        assert_eq!(action_for(IN), Some("in"));
        assert_eq!(action_for(IN_PLUS), Some("in"));
        assert_eq!(action_for(OUT), Some("out"));
        assert_eq!(action_for(RESET), Some("reset"));
        assert_eq!(action_for("something-else"), None);
    }
}
