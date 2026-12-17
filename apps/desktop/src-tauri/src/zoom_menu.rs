//! View → Zoom In / Zoom Out / Actual Size for browser tabs.
//!
//! A tab is a native child webview. While it has keyboard focus the main
//! window's JavaScript never sees a key, so the zoom shortcuts are native menu
//! accelerators that emit `browser:zoom-shortcut` `{ action: 'in' | 'out' |
//! 'reset' }` to the main window; the frontend decides the new factor and calls
//! `browser_tab_set_zoom`.
//!
//! Find in page (#156) rides the same menu: Edit → Find (Cmd+F), Find Next
//! (Cmd+G) and Find Previous (Shift+Cmd+G) emit `browser:find-shortcut`
//! `{ action: 'open' | 'next' | 'prev' }`. The app does not know which panel is
//! focused, so the frontend picks the panel. The default menu has no other
//! item on those keys (View → Enter Full Screen is Ctrl+Cmd+F).
//!
//! Reload (#169): View → Reload (Cmd+R) and Hard Reload (Shift+Cmd+R) emit
//! `browser:reload-shortcut` `{ action: 'reload' | 'hard' }` the same way. The
//! default menu has no Reload item, so the key is free, and with the menu
//! owning it a Cmd+R can never reach the main webview's own reload.
//!
//! New private window (#213): File → New Private Window (Shift+Cmd+N) emits
//! `browser:private-window-shortcut` to the main window, which opens the panel
//! (a page webview with focus never lets the main window's keydown see the key).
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

#[cfg(target_os = "macos")]
const FIND: &str = "astral-find";
#[cfg(target_os = "macos")]
const FIND_NEXT: &str = "astral-find-next";
#[cfg(target_os = "macos")]
const FIND_PREV: &str = "astral-find-prev";

#[cfg(target_os = "macos")]
const PRIVATE_WINDOW: &str = "astral-private-window";
/// Tabs inside a browser panel (#214): the menu owns ⌘T / ⌘W / ⌘⇧] / ⌘⇧[ so that ⌘W closes a tab, not the
/// whole Astral window (the default menu's "Close Window" did), and the keys work while a page has focus.
#[cfg(target_os = "macos")]
const TAB_NEW: &str = "astral-tab-new";
#[cfg(target_os = "macos")]
const TAB_CLOSE: &str = "astral-tab-close";
#[cfg(target_os = "macos")]
const TAB_NEXT: &str = "astral-tab-next";
#[cfg(target_os = "macos")]
const TAB_PREV: &str = "astral-tab-prev";

#[cfg(target_os = "macos")]
const RELOAD: &str = "astral-reload";
#[cfg(target_os = "macos")]
const HARD_RELOAD: &str = "astral-hard-reload";

/// The reload action a menu item id stands for (#169).
#[cfg(target_os = "macos")]
fn reload_action_for(id: &str) -> Option<&'static str> {
    match id {
        RELOAD => Some("reload"),
        HARD_RELOAD => Some("hard"),
        _ => None,
    }
}

/// The find action a menu item id stands for.
#[cfg(target_os = "macos")]
fn find_action_for(id: &str) -> Option<&'static str> {
    match id {
        FIND => Some("open"),
        FIND_NEXT => Some("next"),
        FIND_PREV => Some("prev"),
        _ => None,
    }
}

/// The tab action a menu item id stands for (#214).
#[cfg(target_os = "macos")]
fn tab_action_for(id: &str) -> Option<&'static str> {
    match id {
        TAB_NEW => Some("new"),
        TAB_CLOSE => Some("close"),
        TAB_NEXT => Some("next"),
        TAB_PREV => Some("prev"),
        _ => None,
    }
}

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
    let edit = menu.items()?.into_iter().find_map(|item| match item {
        MenuItemKind::Submenu(sub) if sub.text().is_ok_and(|t| t == "Edit") => Some(sub),
        _ => None,
    });
    if let Some(edit) = edit {
        edit.append_items(&[
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, FIND, "Find in Page", true, Some("CmdOrCtrl+F"))?,
            &MenuItem::with_id(app, FIND_NEXT, "Find Next", true, Some("CmdOrCtrl+G"))?,
            &MenuItem::with_id(app, FIND_PREV, "Find Previous", true, Some("CmdOrCtrl+Shift+G"))?,
        ])?;
    }
    let file = menu.items()?.into_iter().find_map(|item| match item {
        MenuItemKind::Submenu(sub) if sub.text().is_ok_and(|t| t == "File") => Some(sub),
        _ => None,
    });
    if let Some(file) = file {
        // The default "Close Window" (⌘W) would close Astral itself; "Close Tab" takes the key instead.
        for item in file.items()? {
            if let MenuItemKind::Predefined(p) = &item {
                if p.text().is_ok_and(|t| t.starts_with("Close")) {
                    file.remove(&item)?;
                }
            }
        }
        file.prepend_items(&[
            &MenuItem::with_id(app, TAB_NEW, "New Tab", true, Some("CmdOrCtrl+T"))?,
            &MenuItem::with_id(app, TAB_CLOSE, "Close Tab", true, Some("CmdOrCtrl+W"))?,
            &MenuItem::with_id(app, TAB_NEXT, "Show Next Tab", true, Some("CmdOrCtrl+Shift+]"))?,
            &MenuItem::with_id(app, TAB_PREV, "Show Previous Tab", true, Some("CmdOrCtrl+Shift+["))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, PRIVATE_WINDOW, "New Private Window", true, Some("CmdOrCtrl+Shift+N"))?,
            &PredefinedMenuItem::separator(app)?,
        ])?;
    }
    let Some(view) = view else {
        app.set_menu(menu)?;
        return Ok(());
    };
    // Cmd+= is what the key produces; Cmd+Plus is the label people expect, so
    // both are offered (the second as its own item: one item holds one key).
    view.prepend_items(&[
        &MenuItem::with_id(app, RELOAD, "Reload", true, Some("CmdOrCtrl+R"))?,
        &MenuItem::with_id(app, HARD_RELOAD, "Hard Reload", true, Some("CmdOrCtrl+Shift+R"))?,
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, IN, "Zoom In", true, Some("CmdOrCtrl+="))?,
        &MenuItem::with_id(app, IN_PLUS, "Zoom In (Plus)", true, Some("CmdOrCtrl+Plus"))?,
        &MenuItem::with_id(app, OUT, "Zoom Out", true, Some("CmdOrCtrl+-"))?,
        &MenuItem::with_id(app, RESET, "Actual Size", true, Some("CmdOrCtrl+0"))?,
        &PredefinedMenuItem::separator(app)?,
    ])?;
    app.set_menu(menu)?;
    Ok(())
}

/// The label of the focused webview window, whichever kind it is.
#[cfg(target_os = "macos")]
fn focused_window_label(app: &AppHandle) -> Option<String> {
    tauri::Manager::webview_windows(app).into_iter().find(|(_, w)| w.is_focused().unwrap_or(false)).map(|(label, _)| label)
}

/// What a tab key (New Tab, Close Tab, next, previous) does for the focused window.
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, PartialEq, Eq)]
enum TabKeyRoute {
    /// Tell the main window's chrome (it owns the tabs of its panels).
    MainChrome,
    /// Close this window: ⌘W on a window that has no tabs of its own.
    CloseWindow(String),
    Ignore,
}

/// Route a tab key by the focused window (`None`: none reported, so the main window, as before).
#[cfg(any(target_os = "macos", test))]
fn tab_key_route(focused: Option<&str>, action: &str) -> TabKeyRoute {
    match focused {
        None | Some(crate::commands::browser::MAIN_WINDOW) => TabKeyRoute::MainChrome,
        Some(label) if action == "close" => TabKeyRoute::CloseWindow(label.to_owned()),
        Some(_) => TabKeyRoute::Ignore,
    }
}

/// Forward a zoom or find menu click to the key tab window, else the main window.
#[cfg(target_os = "macos")]
pub fn on_menu_event(app: &AppHandle, event: &MenuEvent) {
    // A tab window being the key window gets the shortcut instead of the main
    // window: its chrome acts on that window's active tab (#165).
    let target = crate::tabwin::focused_tabwin_label(app)
        .unwrap_or_else(|| crate::commands::browser::MAIN_WINDOW.to_string());
    if event.id().as_ref() == PRIVATE_WINDOW {
        // The new panel lives on the canvas, so the main window is the target, and comes forward.
        if let Some(main) = tauri::Manager::get_webview_window(app, crate::commands::browser::MAIN_WINDOW) {
            let _ = main.set_focus();
        }
        let _ = app.emit_to(tauri::EventTarget::webview(crate::commands::browser::MAIN_WINDOW), "browser:private-window-shortcut", serde_json::json!({}));
        return;
    }
    if let Some(action) = tab_action_for(event.id().as_ref()) {
        // These keys act by the window that is focused, whichever it is (Mini TV, a streaming app window, a
        // tab window, the main window): the predefined "Close Window" they replaced closed any of them.
        let focused = focused_window_label(app);
        match tab_key_route(focused.as_deref(), action) {
            TabKeyRoute::MainChrome => {
                let _ = app.emit_to(
                    tauri::EventTarget::webview(crate::commands::browser::MAIN_WINDOW),
                    "browser:tab-shortcut",
                    serde_json::json!({ "action": action }),
                );
            }
            TabKeyRoute::CloseWindow(label) => {
                if let Some(w) = tauri::Manager::get_webview_window(app, &label) {
                    let _ = w.close();
                }
            }
            TabKeyRoute::Ignore => {}
        }
        return;
    }
    if let Some(action) = find_action_for(event.id().as_ref()) {
        let _ = app.emit_to(
            tauri::EventTarget::webview(&target),
            "browser:find-shortcut",
            serde_json::json!({ "action": action }),
        );
    }
    if let Some(action) = reload_action_for(event.id().as_ref()) {
        let _ = app.emit_to(
            tauri::EventTarget::webview(&target),
            "browser:reload-shortcut",
            serde_json::json!({ "action": action }),
        );
    }
    if let Some(action) = action_for(event.id().as_ref()) {
        let _ = app.emit_to(
            tauri::EventTarget::webview(&target),
            "browser:zoom-shortcut",
            serde_json::json!({ "action": action }),
        );
    }
}

#[cfg(test)]
mod route_tests {
    use super::{tab_key_route, TabKeyRoute};

    #[test]
    fn tab_keys_act_by_the_focused_window() {
        let main = crate::commands::browser::MAIN_WINDOW;
        for action in ["new", "close", "next", "prev"] {
            assert_eq!(tab_key_route(Some(main), action), TabKeyRoute::MainChrome, "{action}");
            assert_eq!(tab_key_route(None, action), TabKeyRoute::MainChrome, "{action}: no window reported");
        }
        // A tab window, Mini TV and a streaming app window: Close Tab closes the window, the rest does nothing.
        for label in ["astral-tabwin-3", "pip", "astral-app-netflix", "settings"] {
            assert_eq!(tab_key_route(Some(label), "close"), TabKeyRoute::CloseWindow(label.to_owned()), "{label}");
            for action in ["new", "next", "prev"] {
                assert_eq!(tab_key_route(Some(label), action), TabKeyRoute::Ignore, "{label} {action}");
            }
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn the_tab_items_map_to_their_actions_and_nothing_else() {
        assert_eq!(tab_action_for(TAB_NEW), Some("new"));
        assert_eq!(tab_action_for(TAB_CLOSE), Some("close"));
        assert_eq!(tab_action_for(TAB_NEXT), Some("next"));
        assert_eq!(tab_action_for(TAB_PREV), Some("prev"));
        assert_eq!(tab_action_for(PRIVATE_WINDOW), None);
        assert_eq!(action_for(TAB_CLOSE), None);
        assert_eq!(find_action_for(TAB_CLOSE), None);
    }

    #[test]
    fn both_zoom_in_keys_map_to_in() {
        assert_eq!(action_for(IN), Some("in"));
        assert_eq!(action_for(IN_PLUS), Some("in"));
        assert_eq!(action_for(OUT), Some("out"));
        assert_eq!(action_for(RESET), Some("reset"));
        assert_eq!(action_for("something-else"), None);
    }

    #[test]
    fn reload_items_map_to_reload_and_hard() {
        assert_eq!(reload_action_for(RELOAD), Some("reload"));
        assert_eq!(reload_action_for(HARD_RELOAD), Some("hard"));
        assert_eq!(reload_action_for(FIND), None);
        assert_eq!(action_for(RELOAD), None);
        assert_eq!(find_action_for(HARD_RELOAD), None);
    }

    #[test]
    fn the_private_window_item_is_not_a_zoom_find_or_reload_action() {
        assert_eq!(action_for(PRIVATE_WINDOW), None);
        assert_eq!(find_action_for(PRIVATE_WINDOW), None);
        assert_eq!(reload_action_for(PRIVATE_WINDOW), None);
    }

    #[test]
    fn find_items_map_to_open_next_prev() {
        assert_eq!(find_action_for(FIND), Some("open"));
        assert_eq!(find_action_for(FIND_NEXT), Some("next"));
        assert_eq!(find_action_for(FIND_PREV), Some("prev"));
        assert_eq!(find_action_for(IN), None);
        assert_eq!(action_for(FIND), None);
    }
}
