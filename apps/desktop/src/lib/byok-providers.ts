/**
 * The BYOK provider table — one copy, two readers.
 *
 * ## Why this is not in `ByokSettings.tsx` any more
 *
 * It was, as a `const PROVIDERS` beside the component that drew it, and that
 * was correct while exactly one screen listed providers. The Conectores menu is
 * the second, and the first thing it needed was this array. Copying it would
 * have produced the defect `components/video/embed-providers.ts` was written to
 * prevent, one layer up: two lists of the same ten providers, drifting the
 * moment anyone adds an eleventh — and drifting *quietly*, because a menu
 * missing a provider looks exactly like a menu.
 *
 * So the table moved here and both read it. `ByokProvider` itself still lives
 * in `lib/commands.ts`, next to the `invoke` calls that take it, because it is
 * the IPC alphabet: Rust's `byok_llm_complete` accepts those ten strings and
 * nothing else.
 *
 * ## What is NOT here
 *
 * No key, ever. Keys go to the OS keychain through `secret_set` and are
 * write-only from TypeScript — `byokLlmHasKey` returns a boolean and there is
 * no command that hands one back. Nothing in this module should ever grow a
 * field that holds one.
 */

import type { ByokProvider } from './commands';

export interface ByokProviderMeta {
  id: ByokProvider;
  /** Brand name — never translated. */
  name: string;
  /** i18n key for the one-line description. */
  descKey: string;
  /**
   * The model the "Test" button pings — and nothing else.
   *
   * Not the model any chat turn uses. That is the user's pick from the model
   * picker, or the mind's own default. Worth stating because OpenRouter's
   * entry here is `meta-llama/llama-3.3-70b-instruct`, which is also what the
   * Astral gateway's own OpenRouter provider is configured with, so a status
   * line reading that model looks like it came from this table and did not.
   */
  defaultModel: string;
  docsUrl: string;
}

/**
 * Every provider a user can bring a key for.
 *
 * Order is the order both the settings dropdown and the Conectores menu show
 * them in. The ids must stay in step with `ByokProvider` in `lib/commands.ts`
 * and with the Rust match in `commands/byok.rs`; `byok-providers.test.ts`
 * asserts the first of those two, which is the one TypeScript can see.
 */
export const BYOK_PROVIDERS: readonly ByokProviderMeta[] = [
  { id: 'groq',       name: 'Groq',       descKey: 'byok.provider.groq.desc',       defaultModel: 'llama-3.3-70b-versatile',           docsUrl: 'https://console.groq.com/keys' },
  { id: 'cerebras',   name: 'Cerebras',   descKey: 'byok.provider.cerebras.desc',   defaultModel: 'llama3.1-8b',                       docsUrl: 'https://cloud.cerebras.ai' },
  { id: 'gemini',     name: 'Gemini',     descKey: 'byok.provider.gemini.desc',     defaultModel: 'gemini-2.5-flash',                  docsUrl: 'https://aistudio.google.com/app/apikey' },
  { id: 'openai',     name: 'OpenAI',     descKey: 'byok.provider.openai.desc',     defaultModel: 'gpt-4o-mini',                       docsUrl: 'https://platform.openai.com/api-keys' },
  { id: 'mistral',    name: 'Mistral',    descKey: 'byok.provider.mistral.desc',    defaultModel: 'mistral-small-latest',              docsUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'deepseek',   name: 'DeepSeek',   descKey: 'byok.provider.deepseek.desc',   defaultModel: 'deepseek-chat',                     docsUrl: 'https://platform.deepseek.com' },
  { id: 'xai',        name: 'xAI',        descKey: 'byok.provider.xai.desc',        defaultModel: 'grok-2-latest',                     docsUrl: 'https://console.x.ai' },
  { id: 'openrouter', name: 'OpenRouter', descKey: 'byok.provider.openrouter.desc', defaultModel: 'meta-llama/llama-3.3-70b-instruct', docsUrl: 'https://openrouter.ai/keys' },
  { id: 'anthropic',  name: 'Anthropic',  descKey: 'byok.provider.anthropic.desc',  defaultModel: 'claude-haiku-4-5',                  docsUrl: 'https://console.anthropic.com/api-keys' },
  { id: 'nvidia',     name: 'NVIDIA NIM', descKey: 'byok.provider.nvidia.desc',     defaultModel: 'meta/llama-3.3-70b-instruct',       docsUrl: 'https://build.nvidia.com/nim' },
];

/** One provider's metadata, or `null` — the caller has a sentence for a miss. */
export function byokProvider(id: string): ByokProviderMeta | null {
  return BYOK_PROVIDERS.find((p) => p.id === id) ?? null;
}
