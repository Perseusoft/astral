import { describe, expect, it, vi } from 'vitest';
import { applyModelSwitch, type ModelSwitchDeps } from './model-switch';

/**
 * The reported bug, as a test.
 *
 * A user stored an OpenRouter key, opened the model picker, chose "DeepSeek:
 * DeepSeek Flash Latest" (`~deepseek/deepseek-flash-latest`), and asked a
 * question. The picker showed the model ticked. The status line under the
 * answer read `Openrouter · meta-llama/llama-3.3-70b-instruct`.
 *
 * The picker was wrong and the status line was right: `agent_set_model`
 * refused the `~` in the id, the frontend swallowed the rejection into
 * `console.error`, and the mind went on using its default model. Nothing the
 * user could see said so.
 */

const PICKED = '~deepseek/deepseek-flash-latest';

function deps(over: Partial<ModelSwitchDeps> = {}): ModelSwitchDeps & {
  committed: string[];
  refusals: { id: string; reason: string }[];
  cleared: number;
} {
  const committed: string[] = [];
  const refusals: { id: string; reason: string }[] = [];
  let cleared = 0;
  const base = {
    isTauri: () => true,
    setModel: vi.fn(async () => {}),
    commit: (id: string) => void committed.push(id),
    clearSession: () => void (cleared += 1),
    onRefused: (r: { id: string; reason: string }) => void refusals.push(r),
    ...over,
  };
  return {
    ...base,
    committed,
    refusals,
    get cleared() {
      return cleared;
    },
  } as ModelSwitchDeps & { committed: string[]; refusals: { id: string; reason: string }[]; cleared: number };
}

describe('applyModelSwitch', () => {
  it('sends the model the user picked, with the id exactly as the catalogue names it', async () => {
    const d = deps();

    await applyModelSwitch(PICKED, false, d);

    // The assertion the bug would have failed: the chosen id has to reach the
    // backend at all, and reach it unmangled. OpenRouter's `~vendor/model`
    // namespace is a floating alias for the vendor's current model, so the
    // tilde is part of the name and not decoration.
    expect(d.setModel).toHaveBeenCalledWith(PICKED);
    expect(d.committed).toEqual([PICKED]);
  });

  it('does not commit a model the backend refused', async () => {
    const d = deps({
      setModel: vi.fn(async () => {
        throw 'model id contains invalid characters';
      }),
    });

    const ok = await applyModelSwitch(PICKED, false, d);

    expect(ok).toBe(false);
    expect(d.committed).toEqual([]);
    expect(d.refusals).toEqual([
      { id: PICKED, reason: 'model id contains invalid characters' },
    ]);
  });

  it('tells the user when a model is refused, instead of only the console', async () => {
    const d = deps({
      setModel: vi.fn(async () => {
        throw new Error('model id is too long');
      }),
    });

    await applyModelSwitch(PICKED, false, d);

    expect(d.refusals).toHaveLength(1);
    expect(d.refusals[0].reason).toBe('model id is too long');
  });

  it('keeps the conversation when the switch it was cleared for never happened', async () => {
    const d = deps({
      setModel: vi.fn(async () => {
        throw 'model id contains invalid characters';
      }),
    });

    // "Start fresh" — the destructive branch of the confirm dialog.
    await applyModelSwitch(PICKED, true, d);

    expect(d.cleared).toBe(0);
    // Losing the chat AND staying on the old model is the worst of both: the
    // user paid the price of the switch and did not get it.
    expect(d.committed).toEqual([]);
  });

  it('clears the session only after the backend has taken the model', async () => {
    const order: string[] = [];
    const d = deps({
      setModel: vi.fn(async () => void order.push('setModel')),
      clearSession: () => void order.push('clearSession'),
      commit: () => void order.push('commit'),
    });

    await applyModelSwitch(PICKED, true, d);

    expect(order).toEqual(['setModel', 'clearSession', 'commit']);
  });

  it('still switches in the browser build, which has no backend to ask', async () => {
    const d = deps({ isTauri: () => false });

    const ok = await applyModelSwitch('deepseek/deepseek-chat', false, d);

    expect(ok).toBe(true);
    expect(d.setModel).not.toHaveBeenCalled();
    expect(d.committed).toEqual(['deepseek/deepseek-chat']);
  });

  it('resets to Auto through the same gate', async () => {
    const d = deps();

    await applyModelSwitch('', false, d);

    expect(d.setModel).toHaveBeenCalledWith('');
    expect(d.committed).toEqual(['']);
  });
});
