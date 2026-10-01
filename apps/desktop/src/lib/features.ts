/**
 * Build-time feature switches.
 *
 * A switch belongs here when working code has to be withheld from a release
 * without being deleted. Deleting is the other option and it is worse: the
 * feature comes back as a re-implementation, the fixes it already received are
 * lost, and the translations that were written for it have to be written
 * again. A constant costs one import.
 *
 * These are compile-time constants, not user settings and not reactive
 * signals. They do not appear in Settings, they are not persisted, and nothing
 * at runtime can flip one. Read them directly at the call site.
 */

/**
 * Talk mode — the hands-free conversational loop.
 *
 * OFF for v0.1.2. What is withheld is the loop, not voice in general: the mic
 * stays always-listening, every final utterance auto-submits to the agent, and
 * the agent's reply is spoken back. Turning this constant back to `true`
 * restores all of it — the mic button in the input bar, the greeting on
 * activation, the echo guard that mutes the mic while Astral speaks, the queue
 * that holds an utterance spoken while the agent is still answering, the
 * recognizer restart on a language change, and the `agent:response` → speech
 * bridge in `store/voice.ts`. No other edit is required.
 *
 * It is off because the loop is not polished enough to ship, not because it is
 * broken in a way anybody has pinned down: barge-in is unreliable, a dropped
 * recognizer session is hard to tell from a silence, and the listening /
 * speaking / waiting states read ambiguously on screen.
 *
 * What this does NOT turn off, and must not be extended to:
 *   - read-aloud in a panel (`speakInline` in `canvas/FloatingPanel.tsx`),
 *     which is a separate feature with its own controls;
 *   - the language, voice and TTS-provider settings, which read-aloud uses;
 *   - `speak()` / `stopSpeaking()` / `isSpeaking()` in `store/voice.ts`, which
 *     are the single owner of speech for every caller.
 */
export const TALK_MODE_ENABLED = false;
