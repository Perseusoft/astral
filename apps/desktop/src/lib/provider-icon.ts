import { vendorOf } from './model-vendor';

/**
 * Small colored letter badge for an OpenRouter model id (e.g. "openai/gpt-4o-mini"),
 * used in the compact model picker pill instead of the full model name.
 */
export interface ProviderBadge {
  letter: string;
  color: string;
}

const KNOWN: Record<string, ProviderBadge> = {
  openai: { letter: 'O', color: '#10A37F' },
  anthropic: { letter: 'A', color: '#D97757' },
  google: { letter: 'G', color: '#4285F4' },
  'meta-llama': { letter: 'L', color: '#0668E1' },
  meta: { letter: 'M', color: '#0668E1' },
  deepseek: { letter: 'D', color: '#536DFE' },
  xai: { letter: 'X', color: '#000000' },
  'x-ai': { letter: 'X', color: '#000000' },
  mistral: { letter: 'M', color: '#FF7000' },
  mistralai: { letter: 'M', color: '#FF7000' },
  qwen: { letter: 'Q', color: '#615CED' },
  cohere: { letter: 'C', color: '#39594D' },
  perplexity: { letter: 'P', color: '#1FB8CD' },
};

/** Deterministic fallback color for vendors we haven't hand-picked a brand color for. */
function hashColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 55%, 42%)`;
}

export function providerBadge(modelId: string): ProviderBadge {
  const vendor = vendorOf(modelId);
  if (KNOWN[vendor]) return KNOWN[vendor];
  return { letter: vendor.charAt(0).toUpperCase() || '?', color: hashColor(vendor || '?') };
}
