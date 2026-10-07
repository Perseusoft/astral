/**
 * Who makes the model, read off its id.
 *
 * OpenRouter ids are `vendor/model`, except for one namespace: a leading `~`
 * marks a *floating alias* that always points at the vendor's current model of
 * a tier. `~deepseek/deepseek-flash-latest` resolves to
 * `deepseek/deepseek-v4.1-flash`; `~anthropic/claude-sonnet-latest` to whatever
 * Sonnet is today. Eighteen catalogue entries are named that way and they are
 * the most useful ones to pick, because they do not go stale.
 *
 * The `~` is a property of the pointer, not of the vendor, and splitting on `/`
 * without removing it invents a vendor called `~deepseek`. That is visible: the
 * model picker grouped `~deepseek/deepseek-flash-latest` under a heading
 * reading `~DEEPSEEK`, directly above a separate `DEEPSEEK` group holding
 * `deepseek/deepseek-chat` — two groups for one company, the alias group with a
 * `~` in a circle where the DeepSeek logo should be, which is exactly how a
 * real id came to look like something Astral had made up.
 *
 * The id itself is never rewritten. It is what the provider is asked for, and
 * `~deepseek/deepseek-flash-latest` is the right thing to ask for.
 */
export function vendorOf(modelId: string): string {
  const slug = modelId.startsWith('~') ? modelId.slice(1) : modelId;
  return (slug.split('/')[0] ?? '').toLowerCase();
}

/** Whether this id is one of OpenRouter's floating `~vendor/model-latest` aliases. */
export function isAliasModelId(modelId: string): boolean {
  return modelId.startsWith('~');
}
