//! Fakes for the two foreign traits, so the policy can be tested without a
//! network and without a keychain.
//!
//! Scripted rather than mocked: a test states the exchanges it expects and the
//! fake records what it was actually asked for, which is how "the request we
//! would have sent" becomes assertable.

#![allow(clippy::unnecessary_wraps)]

use std::collections::HashMap;
use std::sync::Mutex;

use crate::error::CoreError;
use crate::transport::{HttpHeader, HttpRequest, HttpResponse, HttpTransport};
use crate::vault::SecretVault;

/// A transport that answers from a script and remembers what it was asked.
pub struct ScriptedTransport {
    /// Answers in order. Each is either a response or an error.
    script: Mutex<Vec<Result<HttpResponse, CoreError>>>,
    pub seen: Mutex<Vec<HttpRequest>>,
}

impl ScriptedTransport {
    pub fn new(script: Vec<Result<HttpResponse, CoreError>>) -> Self {
        ScriptedTransport {
            script: Mutex::new(script),
            seen: Mutex::new(Vec::new()),
        }
    }

    pub fn ok(body: &str) -> Result<HttpResponse, CoreError> {
        Ok(HttpResponse {
            status: 200,
            headers: Vec::new(),
            body: body.as_bytes().to_vec(),
            final_url: String::new(),
        })
    }

    pub fn requests(&self) -> Vec<HttpRequest> {
        self.seen.lock().expect("not poisoned").clone()
    }
}

#[async_trait::async_trait]
impl HttpTransport for ScriptedTransport {
    async fn send(&self, request: HttpRequest) -> Result<HttpResponse, CoreError> {
        let url = request.url.clone();
        self.seen.lock().expect("not poisoned").push(request);
        let next = {
            let mut script = self.script.lock().expect("not poisoned");
            if script.is_empty() {
                return Err(CoreError::transport("the script ran out"));
            }
            script.remove(0)
        };
        // A well-behaved implementation always reports where the bytes came
        // from; a script that did not bother is treated as having obeyed.
        next.map(|mut response| {
            if response.final_url.is_empty() {
                response.final_url = url;
            }
            response
        })
    }
}

/// An in-memory vault. Stands in for the iOS keychain and the Android keystore.
#[derive(Default)]
pub struct MemoryVault {
    items: Mutex<HashMap<(String, String), String>>,
    /// When set, every operation fails — the device-locked case.
    pub locked: bool,
}

impl MemoryVault {
    pub fn with(scope: &str, key: &str, value: &str) -> Self {
        let vault = MemoryVault::default();
        vault
            .items
            .lock()
            .expect("not poisoned")
            .insert((scope.to_string(), key.to_string()), value.to_string());
        vault
    }

    pub fn locked() -> Self {
        MemoryVault {
            locked: true,
            ..MemoryVault::default()
        }
    }

    fn check(&self) -> Result<(), CoreError> {
        if self.locked {
            Err(CoreError::Vault {
                reason: "device is locked".to_string(),
            })
        } else {
            Ok(())
        }
    }
}

impl SecretVault for MemoryVault {
    fn set(&self, scope: String, key: String, value: String) -> Result<(), CoreError> {
        self.check()?;
        self.items
            .lock()
            .expect("not poisoned")
            .insert((scope, key), value);
        Ok(())
    }

    fn get(&self, scope: String, key: String) -> Result<Option<String>, CoreError> {
        self.check()?;
        Ok(self
            .items
            .lock()
            .expect("not poisoned")
            .get(&(scope, key))
            .cloned())
    }

    fn delete(&self, scope: String, key: String) -> Result<(), CoreError> {
        self.check()?;
        self.items
            .lock()
            .expect("not poisoned")
            .remove(&(scope, key));
        Ok(())
    }
}

/// The value of a header a request carried, case-insensitively.
pub fn header_of(request: &HttpRequest, name: &str) -> Option<String> {
    request
        .headers
        .iter()
        .find(|h: &&HttpHeader| h.name.eq_ignore_ascii_case(name))
        .map(|h| h.value.clone())
}
