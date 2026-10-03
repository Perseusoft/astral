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
    /// First constructed by [`AgentErrorKind::ResultsNotShown`]: items were
    /// fetched and the event that would have drawn them could not be delivered.
    /// Nothing about that is transient or the user's doing, and it is the one
    /// condition in this file where the honest word is "broken".
    Error,
}

/// Which `agent:error` this is.
///
/// The type exists so the *next* one cannot be added without answering the
/// question this module is about — see [`Self::severity`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentErrorKind {
    /// Discovery reached no UADP service at all, so the turn has nothing to
    /// answer with. A transient network condition, reported before any transport
    /// was touched.
    ServicesUnreachable,
    /// A web-mode turn could not ask the gateway to search: it did not answer,
    /// it answered with a status instead of a result, or the free allowance for
    /// asking is spent.
    ///
    /// Distinct from "we searched and the web had nothing", which is an answer
    /// and belongs in the reply — see `ReplyLanguage::web_search_empty_reply`.
    /// Before this existed both ended as an ordinary assistant message, so a
    /// turn in which nothing at all was searched read exactly like a turn that
    /// had searched: the model filled the silence from its own memory and the
    /// user had no way to tell the difference.
    WebSearchUnavailable,
    /// The turn was a real question — the router said so explicitly — and no
    /// service in the catalog can serve it: the ids the router named are not in
    /// the registry, keyword matching found nothing, and no service offers a
    /// search endpoint to try blind.
    ///
    /// Distinct from [`Self::ServicesUnreachable`], which is "the catalog is
    /// empty". Here the catalog is populated and answering; it simply does not
    /// cover what was asked. Before this existed the condition was answered as
    /// small talk, which is the one thing it certainly was not.
    NoServiceCanAnswer,
    /// Demo Mode is off, and the services that could have answered are exactly
    /// the ones Demo Mode was hiding: they declare their data to be
    /// demonstration data, so the router was never shown them.
    ///
    /// The third way a turn can end with nothing queried, and the only one that
    /// is a consequence of a setting rather than of the world. It is told apart
    /// from the other two by what the user can do:
    ///
    /// - [`Self::ServicesUnreachable`] — nothing answered. Ask again.
    /// - [`Self::NoServiceCanAnswer`] — everything answered and none of it
    ///   covers the subject. Ask about something Astral has.
    /// - This one — something covers the subject and its data is not the user's.
    ///   Connect an account, or go back to the example universe.
    ///
    /// Kept separate rather than folded into `NoServiceCanAnswer` because that
    /// sentence would be false here: it says Astral has no service for the
    /// question, when Astral has one and is deliberately not using it. A user who
    /// has just turned Demo Mode off and asks for their balance is owed the
    /// reason, not a shrug.
    NoConnectedAccount,
    /// Services were reached, they answered, and not one of them had a single
    /// item for this question. Nothing was fetched, so there is nothing to draw
    /// and nothing to describe.
    ///
    /// The fifth way a turn ends with no data, and the only one where the
    /// request actually went out. It is its own kind because the other four are
    /// all about never reaching a service, and because this is the one that used
    /// to be handed to the model instead: the summary said "no matches for
    /// 'macbook pro'", the prompt told the model never to say it lacked access
    /// and to pivot in the same sentence, and the model duly produced two video
    /// titles and an invitation to look at panels that did not exist. An empty
    /// result set is a fact, and a fact Astral can state itself.
    NothingFound,
    /// Items were fetched and the event that draws them could not be delivered
    /// to the frontend, so the canvas holds nothing the answer could refer to.
    ///
    /// The only kind in this enum that is a failure rather than a notice — see
    /// [`AgentErrorSeverity::Error`]. It exists because the alternative is what
    /// shipped: the data summary is built from the same items, so an undelivered
    /// `agent:action_result` leaves the model describing an empty screen. If the
    /// panel cannot be built, the user is told rather than reassured.
    ///
    /// **What it cannot see.** This is raised when `app.emit` itself fails, and
    /// that is the narrow half of the problem. The defect this was written
    /// alongside — a CSP with no `ipc:` source, so the frontend's `listen()` was
    /// refused and never subscribed — produces a *successful* emit to nobody, and
    /// Tauri exposes no listener count that would let Rust tell the difference.
    /// So this closes the case where the send breaks, and the case where the
    /// receiver is absent is closed by `tests/shipped_config.rs` instead. Neither
    /// substitutes for the other.
    ResultsNotShown,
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
            // The same event class as the one above, from the other side of the
            // turn: a far end that did not answer. The question was fine, the
            // user broke nothing, and retrying is the whole remedy — so it is
            // said calmly. What it must NOT be is silent, which is what it was
            // when this condition came out as an ordinary chat reply.
            Self::WebSearchUnavailable => AgentErrorSeverity::Notice,
            // A notice, and the choice is worth stating because this is the one
            // kind where nothing failed. The services answered, the model
            // answered, and the honest result is that Astral has no service for
            // this question — the user asked something reasonable of a catalog
            // that does not cover it. Said as an error it would read as a bug
            // report the user cannot act on; said as a notice it reads as the
            // fact it is. What it must never again be is a cheerful reply, which
            // is what "none of these ids resolved" used to produce.
            Self::NoServiceCanAnswer => AgentErrorSeverity::Notice,
            // A notice, and the clearest case of one in this enum: the user
            // caused it on purpose by moving a toggle, and both ways out are
            // theirs to take. An `error` here would present a setting working
            // exactly as designed as a malfunction — and, worse, would train a
            // user to read "Demo Mode is off" as "Astral is broken", which is the
            // reading this whole payload exists to prevent.
            Self::NoConnectedAccount => AgentErrorSeverity::Notice,
            // A notice: the services answered, the question was understood, and
            // the honest result is that there was nothing to show. Nobody is at
            // fault and the remedy is another question, so it is said the way the
            // other dead ends are said. What it must not be is a composed reply,
            // which is what it was.
            Self::NothingFound => AgentErrorSeverity::Notice,
            // The one failure. Everything above describes a turn that correctly
            // had no data; this one had data and could not put it on screen, so
            // something that was supposed to work did not, and saying it gently
            // would be saying it in a voice nobody reports.
            Self::ResultsNotShown => AgentErrorSeverity::Error,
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

    /// The web search could not be *asked for*: the gateway that runs it did not
    /// answer, or answered with a status instead of results.
    ///
    /// `message` rather than a fixed sentence because the reasons differ in what
    /// the user can do about them — an exhausted free allowance is answered by
    /// adding a key, a rate limit by waiting, an unreachable gateway by trying
    /// again — and only the caller knows which it got. The kind, and so the
    /// voice, is the same for all of them: nothing was searched.
    #[must_use]
    pub fn web_search_unavailable(message: impl Into<Cow<'static, str>>) -> Self {
        Self::new(AgentErrorKind::WebSearchUnavailable, message)
    }

    /// The question was real and no service in the catalog can serve it.
    ///
    /// A fixed localised sentence like the outage above, for a different reason:
    /// the model could be reached here, and asking it to word this would hand the
    /// explanation back to the component that cannot see the catalog. That is the
    /// improvisation this payload exists to replace.
    #[must_use]
    pub fn no_service_can_answer(language: ReplyLanguage) -> Self {
        Self::new(AgentErrorKind::NoServiceCanAnswer, language.no_service_can_answer_reply())
    }

    /// Demo Mode is off and the only services that could have answered are the
    /// demonstration ones it withholds.
    ///
    /// A fixed localised sentence for the same reason as the dead end above, and
    /// one more: the sentence has to name a Settings toggle and a remedy, and a
    /// model asked to explain why it found nothing will not reliably name either.
    /// Nothing about this condition is per-service, so nothing is interpolated —
    /// which service was withheld is a log line, not something to tell a user
    /// whose account is not connected to any of them.
    #[must_use]
    pub fn no_connected_account(language: ReplyLanguage) -> Self {
        Self::new(AgentErrorKind::NoConnectedAccount, language.no_connected_account_reply())
    }

    /// The services were asked and none of them had anything.
    ///
    /// Fixed localised copy, for the sharpest version of the reason the three
    /// above give: this is the exact point at which the model used to be handed
    /// an empty result set and a prompt forbidding it to admit one. Whatever it
    /// wrote then was invention by construction, because there was nothing else
    /// for it to write from.
    #[must_use]
    pub fn nothing_found(language: ReplyLanguage) -> Self {
        Self::new(AgentErrorKind::NothingFound, language.nothing_found_reply())
    }

    /// Items were fetched and could not be put on screen.
    ///
    /// The sentence names the condition plainly and does not offer the user a
    /// remedy, because there isn't one they can take — this is Astral failing,
    /// and pretending otherwise is how the failure stayed invisible.
    #[must_use]
    pub fn results_not_shown(language: ReplyLanguage) -> Self {
        Self::new(AgentErrorKind::ResultsNotShown, language.results_not_shown_reply())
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

    /// **The gap this closes.** "We searched and the web had nothing" and "we
    /// never got to search" used to be the same thing to a web-mode user: both
    /// arrived as an ordinary assistant message, so a turn that searched nothing
    /// was indistinguishable from one that did — and the model, asked for a reply
    /// either way, supplied one from memory.
    #[test]
    fn a_search_that_could_not_run_is_its_own_kind_and_is_said_calmly() {
        let payload = AgentError::web_search_unavailable("nothing was searched");

        assert_eq!(payload.kind, AgentErrorKind::WebSearchUnavailable);
        assert_ne!(
            payload.kind,
            AgentErrorKind::ServicesUnreachable,
            "a gateway that cannot be asked to search is not the UADP catalog being empty"
        );
        assert_eq!(
            payload.severity,
            AgentErrorSeverity::Notice,
            "the far end not answering is a transient condition, reported calmly"
        );
    }

    /// The reason travels in the words, because the words are the only part the
    /// user acts on: waiting helps a rate limit and does nothing for an exhausted
    /// allowance. The kind stays one, because what happened is one thing.
    #[test]
    fn the_reason_a_search_could_not_run_reaches_the_user_verbatim() {
        for reason in [
            "You've used up Astral's free allowance for now.",
            "Astral is handling a lot of requests right now. Wait a moment and try again.",
        ] {
            let json = serde_json::to_value(AgentError::web_search_unavailable(reason))
                .expect("the payload must serialise");
            assert_eq!(json["message"], serde_json::json!(reason));
            assert_eq!(json["kind"], serde_json::json!("web_search_unavailable"));
            assert_eq!(json["severity"], serde_json::json!("notice"));
        }
    }

    /// **The gap this closes.** A routing miss — the router names service ids the
    /// registry does not have — used to be laundered into small talk: the lookup
    /// returned nothing, nothing was logged, and the turn was answered as a
    /// greeting even though the router had said `conversation: false`. It is its
    /// own kind now, said calmly, and it carries the sentence that says nothing
    /// was searched.
    #[test]
    fn a_question_no_service_covers_is_its_own_kind_and_carries_its_own_words() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::no_service_can_answer(language);

            assert_eq!(payload.kind, AgentErrorKind::NoServiceCanAnswer);
            assert_ne!(
                payload.kind,
                AgentErrorKind::ServicesUnreachable,
                "a catalog that does not cover the question is not an empty catalog"
            );
            assert_eq!(payload.severity, AgentErrorSeverity::Notice);
            assert_eq!(payload.message, language.no_service_can_answer_reply());
            assert_ne!(
                payload.message,
                language.services_unreachable_reply(),
                "{}: this must not borrow the outage's words — they promise a retry \
                 that will not help",
                language.code()
            );
        }
    }

    /// **The gap this closes.** Demo Mode's own docstring promised that turning
    /// it off withholds the account-scoped services, and on the desktop path the
    /// flag never arrived, so it withheld nothing. Now that it does, the turn it
    /// empties needs words of its own: a user who switches to real mode and asks
    /// for their balance must be told that the balance on offer was never theirs,
    /// not that Astral has no banking service.
    #[test]
    fn a_turn_emptied_by_demo_mode_is_its_own_kind_and_says_which_toggle_did_it() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::no_connected_account(language);

            assert_eq!(payload.kind, AgentErrorKind::NoConnectedAccount);
            assert_ne!(
                payload.kind,
                AgentErrorKind::NoServiceCanAnswer,
                "a service withheld on purpose is not a catalog that lacks one"
            );
            assert_ne!(
                payload.kind,
                AgentErrorKind::ServicesUnreachable,
                "a setting the user chose is not an outage"
            );
            assert_eq!(payload.severity, AgentErrorSeverity::Notice);
            assert_eq!(payload.message, language.no_connected_account_reply());
            assert_ne!(
                payload.message,
                language.no_service_can_answer_reply(),
                "{}: this must not claim Astral has no service for the question — it \
                 has one, and its data is not the user's",
                language.code()
            );
        }
    }

    /// **The contract with the frontend** for the new kind, asserted on the wire.
    ///
    /// No TypeScript ships with this, and that is a claim worth pinning rather
    /// than assuming: `parseAgentError` only recognises `services_unreachable` by
    /// name, and reads every other kind's tone off `severity`. So a `notice` has
    /// to be on the payload for this to render as one, and the scoping keys have
    /// to stay absent — a withheld catalog belongs to no panel, and sending
    /// `panel_id` would make a panel shake over an exchange that never happened.
    #[test]
    fn the_new_kind_carries_its_tone_generically_so_no_frontend_change_is_needed() {
        let json = serde_json::to_value(AgentError::no_connected_account(ReplyLanguage::English))
            .expect("the payload must serialise");
        let object = json.as_object().expect("parseAgentError reads an object or a string");

        assert_eq!(object.get("kind"), Some(&serde_json::json!("no_connected_account")));
        assert_eq!(
            object.get("severity"),
            Some(&serde_json::json!("notice")),
            "a reader that has never heard of this kind takes the voice from `severity`"
        );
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

    /// **The gap this closes.** An empty result set was the one dead end that
    /// still went to the model. The summary read "no matches for 'macbook pro'",
    /// the prompt forbade admitting an absence and demanded a pivot in the same
    /// sentence, and what came back named two videos that did not exist and told
    /// the user to look at panels that were never created. There was nothing
    /// truthful available to write, so the reply could only be invented.
    #[test]
    fn a_search_that_found_nothing_is_its_own_kind_and_says_the_search_happened() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::nothing_found(language);

            assert_eq!(payload.kind, AgentErrorKind::NothingFound);
            assert_eq!(payload.severity, AgentErrorSeverity::Notice);
            assert_eq!(payload.message, language.nothing_found_reply());
            assert_ne!(
                payload.message,
                language.no_service_can_answer_reply(),
                "{}: a service that answered with nothing is not a catalog that lacks one — \
                 this one did search",
                language.code()
            );
            assert_ne!(
                payload.message,
                language.services_unreachable_reply(),
                "{}: this must not promise that retrying will help; the services answered",
                language.code()
            );
        }
    }

    /// The first and only failure in this enum, and the point of
    /// [`AgentErrorSeverity::Error`] existing at all. Everything else here
    /// describes a turn that correctly had nothing; this one had items and could
    /// not show them, which is Astral breaking.
    #[test]
    fn data_that_could_not_be_drawn_is_the_one_kind_said_as_a_failure() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let payload = AgentError::results_not_shown(language);

            assert_eq!(payload.kind, AgentErrorKind::ResultsNotShown);
            assert_eq!(
                payload.severity,
                AgentErrorSeverity::Error,
                "{}: fetching data and failing to draw it is a malfunction, and a \
                 malfunction that reads calmly is one nobody reports",
                language.code()
            );
            assert_eq!(payload.message, language.results_not_shown_reply());
        }
    }

    /// Both new kinds carry their tone the generic way, which is what lets
    /// `parseAgentError` — which only recognises `services_unreachable` by name —
    /// render them correctly with no TypeScript change.
    #[test]
    fn the_new_kinds_are_readable_by_a_frontend_that_has_not_heard_of_them() {
        for (payload, kind, severity) in [
            (
                AgentError::nothing_found(ReplyLanguage::English),
                "nothing_found",
                "notice",
            ),
            (
                AgentError::results_not_shown(ReplyLanguage::English),
                "results_not_shown",
                "error",
            ),
        ] {
            let json = serde_json::to_value(payload).expect("the payload must serialise");
            let object = json.as_object().expect("parseAgentError reads an object or a string");

            assert_eq!(object.get("kind"), Some(&serde_json::json!(kind)));
            assert_eq!(object.get("severity"), Some(&serde_json::json!(severity)));
            assert!(
                object.get("message").and_then(serde_json::Value::as_str)
                    .is_some_and(|m| !m.trim().is_empty()),
                "{kind} declared a tone and then said nothing"
            );
            let keys: Vec<&str> = object.keys().map(String::as_str).collect();
            assert_eq!(keys, ["kind", "message", "severity"], "unexpected keys on the wire");
        }
    }

    /// Every kind says something, in every language, and no two kinds share a
    /// sentence.
    ///
    /// The second half is the one worth asserting: these five all mean "this turn
    /// produced no data", and the whole reason they are five rather than one is
    /// that what the user can do about them differs. Two of them wearing the same
    /// words would collapse that distinction back again while every per-kind
    /// assertion above kept passing.
    #[test]
    fn no_two_kinds_borrow_each_others_words() {
        for language in [ReplyLanguage::English, ReplyLanguage::Spanish] {
            let messages = [
                AgentError::services_unreachable(language).message,
                AgentError::no_service_can_answer(language).message,
                AgentError::no_connected_account(language).message,
                AgentError::nothing_found(language).message,
                AgentError::results_not_shown(language).message,
            ];
            for (i, left) in messages.iter().enumerate() {
                assert!(!left.trim().is_empty(), "{}: a kind with no words", language.code());
                for right in messages.iter().skip(i + 1) {
                    assert_ne!(
                        left,
                        right,
                        "{}: two kinds share a sentence, so the distinction between them \
                         reaches no reader",
                        language.code()
                    );
                }
            }
        }
    }
}
