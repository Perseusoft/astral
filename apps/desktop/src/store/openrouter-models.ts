import { createSignal } from 'solid-js';
import { isProviderEnabled } from './provider-toggles';

/**
 * Which OpenRouter models the user has chosen to show in the model picker.
 * Configured from Settings → API Keys (BYOK) → OpenRouter.
 */
export interface OpenRouterModel {
  id: string;
  name: string;
}

const STORAGE_KEY = 'astral:openrouter-enabled-models';

/**
 * Fallback catalogue shown inside the picker in Settings if the live
 * OpenRouter fetch fails — NOT auto-enabled. The chat picker itself starts
 * empty (just "Auto") until the user explicitly picks models here.
 */
export const DEFAULT_MODELS: OpenRouterModel[] = [
  { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini' },
  { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5' },
  { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
  { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B' },
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
];

function readPersisted(): OpenRouterModel[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const [enabledModels, setEnabledModelsSignal] = createSignal<OpenRouterModel[]>(readPersisted());

export function setEnabledModels(models: OpenRouterModel[]) {
  setEnabledModelsSignal(models);
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(models));
  }
}

export { enabledModels };

/** What the model picker should actually show — empty while the provider is disabled. */
export const visibleModels = (): OpenRouterModel[] => (isProviderEnabled('openrouter') ? enabledModels() : []);
