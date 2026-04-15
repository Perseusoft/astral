/**
 * Shared mapping: public provider id → human label shown in the UI.
 * Keep this in one place so the InputBar picker and any future surface
 * (settings, debug panels) stay consistent.
 */
export const MODEL_LABELS: Record<string, string> = {
  gemini:   'Gemini',
  qwen:     'Qwen',
  llama:    'Llama',
  gptoss:   'GPT-OSS',
  nemotron: 'Nemotron',
  deepseek: 'DeepSeek',
  turbo:    'Local', // legacy alias
  openai:   'OpenAI',
  groq:     'Groq',
};

export function labelForProvider(id: string): string {
  if (MODEL_LABELS[id]) return MODEL_LABELS[id];
  return id.charAt(0).toUpperCase() + id.slice(1);
}
