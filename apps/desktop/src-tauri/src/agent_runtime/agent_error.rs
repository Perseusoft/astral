//! What goes out on `agent:error`, and how loudly it asks to be said.
//!
//! ## Why the payload declares a tone
//!
//! `agent:error` carries two different things. One is a failure: a fetch broke,
//! a service answered with nonsense, something was reached and went wrong. The
//! other is an outage: discovery reached no UADP service at all, so the turn has
//! nothing to answer with and the user is owed a calm sentence saying so. Those
//! should be told in different voices, and only the emitter knows which it is
//! sending.
//!
//! Until now the payload was a bare sentence, so the frontend inferred the voice
//! from circumstance — it asked whether the turn's thought trace already held a
//! transport phase, because the outage fires from routing (before
//! `agent:searching`) while a mid-fetch failure fires after it. That reading is
//! correct for everything emitted today, and it has a blind spot it cannot close
//! on its own: *a real failure emitted before the first transport event would
//! render calm*. Nothing emits that now, but a census of emitters is not a
//! contract, and the next person to add an early `agent:error` would be choosing
//! a tone without being told they were choosing anything.
//!
//! So the tone is declared here instead. `apps/desktop/src/lib/agent-error.ts`
//! already prefers a declared tone over its own inference (`declaredTone` wins in
//! `agentErrorTone`), so this costs the TypeScript side nothing.
//!
//! ## The shape, and why this one
//!
//! `parseAgentError` accepts a bare string or an object, and reads a declared
//! tone from either a `kind` it recognises or a `severity`/`tone` field. This
//! emits all three of the keys it understands:
//!
//! ```json
//! { "kind": "services_unreachable", "severity": "notice", "message": "…" }
//! ```
//!
//! - `message`, because that is the key the sentence has to arrive under: it is
//!   what `parseAgentError` reads into `detail`, and what `FloatingPanel`
//!   independently declares. Without it this would be a failure that said
//!   nothing, which the frontend rightly renders as an error.
//! - `kind`, because it names *what happened* rather than how to feel about it,
//!   and that is the part which stays true if the product later decides an outage
//!   deserves its own surface.
//! - `severity`, because it is the generic field: a reader that has never heard of
//!   this particular `kind` still gets the voice right.
//!
//! No third shape was invented — those are exactly the keys the frontend parser
//! already looks for, so no TypeScript change ships with this.
//!
//! ## What this does to a reader expecting a string
//!
//! An object is not a string, so this is a payload change, and it was checked
//! listener by listener rather than assumed:
//!
//! - `ChatPanel` and `Canvas` go through `parseAgentError`, which reads both
//!   shapes. They take the sentence from `message`, and `ChatPanel` now has its
//!   tone declared instead of inferred — the same outcome for this case, now for
//!   the stated reason.
//! - `InputBar` and `Topbar` never look at the payload; they use the event only as
//!   "the turn ended".
//! - `FloatingPanel` already declares the object shape. It reads `panel_id` /
//!   `service_id`, finds neither here, and so does not claim the turn — exactly
//!   what it did when the payload was a string and those keys were also absent.
//! - `ChatContainer` and `AgentPanel` do interpolate the payload into
//!   `` `Error: ${e.payload}` ``, which an object renders as `[object Object]`.
//!   Neither component is imported anywhere in the app — both are unmounted
//!   leftovers, named only in comments and in one test's prose — so no surface a
//!   user reads is reached that way.
//! - `packages/astral-mind`'s `onError` bridge declares `string` and hands the
//!   payload straight to a callback. It has no callers.
//!
//! The bare string remains a shape the frontend reads, so nothing that still
//! sends or consumes one has to change. This type is for emitters that want the
//! voice to be their decision rather than the reader's guess.

use std::borrow::Cow;

use super::language::ReplyLanguage;

/// How loudly the reader should be told.
///
/// Mirrors `AgentErrorTone` in `apps/desktop/src/lib/agent-error.ts`; the serde
/// renaming is what makes the two one vocabulary rather than two.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentErrorSeverity {
    /// A condition worth mentioning in the agent's own calm words — usually
    /// transient, never the user's fault. The reader is told, not alarmed.
    Notice,
    /// Something that was supposed to work did not. Said as a failure, because a
    /// failure that reads gently is a failure nobody reports.
    ///
    /// Unconstructed so far: every `agent:error` emitted today is the outage
    /// below. Kept named anyway, because the point of this enum is that an
    /// emitter picks one of two words, and that is not a choice if only one of
    /// them exists.
    #[allow(dead_code)]
    Error,
}

/// Which `agent:error` this is.
///
/// One variant today. The type exists so the *next* one cannot be added without
/// answering the question this module is about — see [`Self::severity`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentErrorKind {
    /// Discovery reached no UADP service at all, so the turn has nothing to
    /// answer with. A transient network condition, reported before any transport
    /// was touched.
    ServicesUnreachable,
}

impl AgentErrorKind {
    /// The voice this kind is said in.
    ///
    /// An exhaustive `match` on purpose, and the structural half of the change:
    /// adding a variant above stops the crate compiling until someone writes down
    /// whether it is a notice or a failure. A default would let the next early
    /// emitter inherit "calm" in silence — which is the blind spot this module
    /// exists to close, moved out of the frontend's inference and into a compiler
    /// error.
    const fn severity(self) -> AgentErrorSeverity {
        match self {
            Self::ServicesUnreachable => AgentErrorSeverity::Notice,
        }
    }
}

/// The `agent:error` payload, with its tone stated rather than left to be read
/// off the circumstances it arrived in.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentError {
    /// What happened, as a name the frontend can switch on.
    pub kind: AgentErrorKind,
    /// How loudly to say it. Derived from `kind`, never passed in.
    pub severity: AgentErrorSeverity,
    /// The words the user reads. Already localised and already final — the
    /// frontend shows a notice verbatim rather than wrapping it in copy of its
    /// own.
    ///
    /// A [`Cow`] because today's only message is the `&'static str` of a
    /// localised constant, while a failure scoped to one service would carry an
    /// owned sentence. Borrowing the constant costs nothing and the owned case
    /// still fits.
    pub message: Cow<'static, str>,
}

impl AgentError {
    /// Build the payload for `kind`, with `message` as the words the user reads.
    ///
    /// Severity is deliberately not a parameter. A declared tone is a claim about
    /// severity, not a dial an emitter turns down to make bad news land softly, so
    /// the claim belongs to the kind and every emitter of that kind makes the same
    /// one.
    #[must_use]
    pub fn new(kind: AgentErrorKind, message: impl Into<Cow<'static, str>>) -> Self {
        Self { kind, severity: kind.severity(), message: message.into() }
    }

    /// Nothing answered: discovery reached no UADP service, so this turn has no
    /// data to work from.
    ///
    /// A notice, not an error. The network is expected to come back, the question
    /// was fine, and `language` already holds a sentence that says both.
    #[must_use]
    pub fn services_unreachable(language: ReplyLanguage) -> Self {
        Self::new(AgentErrorKind::ServicesUnreachable, language.services_unreachable_reply())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// **The gap this closes.** The payload used to carry no severity, so the
    /// frontend worked the tone out from whether the turn had reached a transport
    /// yet. That inference is right for this case and blind to a real failure
    /// raised early. Here the outage says what it is, in its own payload.
    #[test]
    fn the_outage_declares_itself_a_notice() {
        let payload = AgentError::services_unreachable(ReplyLanguage::English);

        assert_eq!(payload.kind, AgentErrorKind::ServicesUnreachable);
        assert_eq!(
            payload.severity,
            AgentErrorSeverity::Notice,
            "an outage is a transient condition reported calmly, not a failure to shout about"
        );
    }

    /// A tone is worth nothing without the sentence: a declared `notice` with no
    /// words is a calm blank, and `agentErrorTone` rightly refuses to treat a
    /// wordless report as anything but an error.
    #[test]
    fn the_outage_carries_the_localised_sentence_for_every_language() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::services_unreachable(language);

            assert_eq!(
                payload.message,
                language.services_unreachable_reply(),
                "{} must send its own copy, not another language's",
                language.code()
            );
            assert!(
                !payload.message.trim().is_empty(),
                "{} declared a tone and then said nothing",
                language.code()
            );
        }
    }

    /// **The contract with the frontend**, asserted as JSON because JSON is what
    /// crosses the IPC boundary.
    ///
    /// These three keys and these two values are exactly what `parseAgentError`
    /// reads: `kind === 'services_unreachable'` and `severity === 'notice'` each
    /// independently yield a `declaredTone` of `notice`, and `message` is what
    /// becomes `detail`. If a rename on either side breaks the pairing, this is
    /// where it is caught, rather than in a user's chat window.
    #[test]
    fn the_wire_shape_is_the_one_the_frontend_parser_accepts() {
        let json = serde_json::to_value(AgentError::services_unreachable(ReplyLanguage::English))
            .expect("the payload must serialise");
        let object = json.as_object().expect("parseAgentError reads an object or a string");

        assert_eq!(object.get("kind"), Some(&serde_json::json!("services_unreachable")));
        assert_eq!(object.get("severity"), Some(&serde_json::json!("notice")));
        assert_eq!(
            object.get("message"),
            Some(&serde_json::json!(ReplyLanguage::English.services_unreachable_reply())),
            "the sentence must arrive under `message` — the key both `parseAgentError` \
             and `FloatingPanel` read"
        );

        // Nothing else. `panel_id` and `service_id` are how `FloatingPanel` decides
        // an error belongs to one panel, and an outage belongs to no panel; sending
        // them would make it shake over an exchange that never happened.
        //
        // Compared in the map's own order — `serde_json` keys a `Map` with a
        // `BTreeMap` here, so this is alphabetical, and the order is no part of the
        // contract either way. What matters is the set.
        let keys: Vec<&str> = object.keys().map(String::as_str).collect();
        assert_eq!(keys, ["kind", "message", "severity"], "unexpected keys on the wire");
    }

    /// Severity is the kind's claim, not the caller's preference. Were it a
    /// parameter, `notice` would be available to any emitter that wanted its bad
    /// news to read softly — the opposite of declaring a tone.
    #[test]
    fn severity_follows_the_kind_rather_than_the_caller() {
        let built = AgentError::new(AgentErrorKind::ServicesUnreachable, "anything at all");

        assert_eq!(built.severity, AgentErrorKind::ServicesUnreachable.severity());
    }
}
