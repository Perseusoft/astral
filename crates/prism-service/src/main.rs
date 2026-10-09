//! `prism-service` — the HTTP face of [`prism_service::Service`].
//!
//! Two routes, both for the gateway, neither for the public:
//!
//!     POST /refract   { "url": "...", "language": "es-ES" }   → Outcome
//!     GET  /health                                           → { status, store, engine }
//!
//! It binds to `PRISM_BIND` (default `0.0.0.0:47894`) because inside the
//! compose network the gateway reaches it by container name; the compose file
//! publishes nothing from it to the host. There is no authentication here on
//! purpose: the gateway is the only caller, and the gateway carries the
//! signature check, the rate limit and the CORS policy for this route. A
//! deployment that exposed this port directly would be handing out a fetcher.
//!
//! Environment:
//!
//!     PRISM_BIND    address:port to listen on        default 0.0.0.0:47894
//!     VALKEY_URL    redis://host:6379/0 | memory | unset (no cache)

use std::sync::Arc;

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use prism_service::store::Store;
use prism_service::{Outcome, Refusal, Service};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct RefractBody {
    url: String,
    language: Option<String>,
}

async fn refract(State(svc): State<Arc<Service>>, body: Result<Json<RefractBody>, axum::extract::rejection::JsonRejection>) -> Json<Outcome> {
    let Json(body) = match body {
        Ok(b) => b,
        Err(e) => {
            return Json(Outcome::Refused { reason: Refusal::Blocked, detail: format!("bad request: {e}") });
        }
    };
    if body.url.len() > 2048 {
        return Json(Outcome::Refused { reason: Refusal::Blocked, detail: "URL longer than 2048 bytes".into() });
    }
    Json(svc.refract(&body.url, body.language.as_deref()).await)
}

async fn health(State(svc): State<Arc<Service>>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "prism-service",
        "engine": prism::Mark::ENGINE,
        "store": svc.store().health().await,
    }))
}

#[tokio::main]
async fn main() {
    let bind = std::env::var("PRISM_BIND").unwrap_or_else(|_| "0.0.0.0:47894".into());
    let valkey = std::env::var("VALKEY_URL").ok();

    let store = Store::from_env(valkey.as_deref()).await;
    let store_word = store.health().await;
    let service = Arc::new(Service::new(store).expect("HTTP client builds"));

    let app = Router::new()
        .route("/refract", post(refract))
        .route("/health", get(health))
        .with_state(service);

    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind PRISM_BIND");
    println!(
        "[prism-service] {} listening on {bind} · store: {store_word} · rayon threads: {}",
        prism::Mark::ENGINE,
        rayon::current_num_threads()
    );
    axum::serve(listener, app).await.expect("serve");
}
