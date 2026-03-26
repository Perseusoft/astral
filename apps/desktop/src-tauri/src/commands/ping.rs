//! Ping command for verifying Tauri IPC is working.

/// Returns "pong" — used to verify that Rust-to-frontend IPC is operational.
#[tauri::command]
pub fn ping() -> String {
    "pong".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ping_returns_pong() {
        assert_eq!(ping(), "pong");
    }
}
