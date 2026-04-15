import { createSignal } from 'solid-js';

/**
 * Selected LLM provider alias sent to the gateway as `provider`.
 * Empty string = "Auto" (gateway decides via fallback chain).
 * The backend maps public aliases (e.g. "turbo") to real internal ids.
 */
export type ModelChoice = string;

const STORAGE_KEY = 'astral:model-choice';

function readPersisted(): ModelChoice {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(STORAGE_KEY) ?? '';
}

const [modelChoice, setModelChoiceSignal] = createSignal<ModelChoice>(readPersisted());

export function setModelChoice(choice: ModelChoice) {
  setModelChoiceSignal(choice);
  if (typeof window !== 'undefined') {
    if (choice) localStorage.setItem(STORAGE_KEY, choice);
    else localStorage.removeItem(STORAGE_KEY);
  }
}

export { modelChoice };
