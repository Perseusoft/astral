import { describe, expect, it, vi } from 'vitest';
import { restoreModelChoice } from './model-restore';

/**
 * The half of the model pick that never survived a restart.
 *
 * `store/model-choice.ts` persists the pick and reads it back into the signal,
 * which lights up the tick. Nothing told Rust. So on the build the user
 * installed, the picker said DeepSeek and `AstralMind::model_override` was
 * `None`: every BYOK turn went to the default model, and web mode could not
 * report a substitution because it did not know a pick existed.
 *
 * *"aún pide llama a pesar que tengo seleccionado deepseek."* Both times he
 * said it, he had just restarted.
 */
describe('restoreModelChoice', () => {
  const base = {
    isTauri: () => true,
    setModel: vi.fn(async () => {}),
    clear: vi.fn(),
  };

  it('pushes a persisted pick into the agent on launch', async () => {
    const setModel = vi.fn(async () => {});
    const outcome = await restoreModelChoice({
      ...base,
      setModel,
      stored: () => '~deepseek/deepseek-flash-latest',
    });

    expect(outcome).toBe('restored');
    // THE ASSERTION THIS FILE IS FOR. Without this call, the picker and the
    // mind describe different models for the rest of the session.
    expect(setModel).toHaveBeenCalledWith('~deepseek/deepseek-flash-latest');
  });

  it('makes no IPC call for Auto, because there is nothing to say', async () => {
    const setModel = vi.fn(async () => {});
    for (const stored of ['', '   ']) {
      const outcome = await restoreModelChoice({ ...base, setModel, stored: () => stored });
      expect(outcome).toBe('auto');
    }
    expect(setModel).not.toHaveBeenCalled();
  });

  it('does nothing at all in the browser build, where there is no agent', async () => {
    const setModel = vi.fn(async () => {});
    const outcome = await restoreModelChoice({
      ...base,
      isTauri: () => false,
      setModel,
      stored: () => 'deepseek/deepseek-chat',
    });
    expect(outcome).toBe('not_tauri');
    expect(setModel).not.toHaveBeenCalled();
  });

  it('resets a refused pick to Auto rather than leaving a tick the mind has not got', async () => {
    const clear = vi.fn();
    const onRefused = vi.fn();
    const outcome = await restoreModelChoice({
      ...base,
      clear,
      onRefused,
      stored: () => 'withdrawn/model',
      setModel: async () => {
        throw new Error('model id contains invalid characters');
      },
    });

    expect(outcome).toBe('refused');
    expect(clear, 'a stale pick the mind refused must not keep its tick').toHaveBeenCalled();
    expect(onRefused).toHaveBeenCalledWith({
      id: 'withdrawn/model',
      reason: 'model id contains invalid characters',
    });
  });

  it('reports a Tauri string rejection as the sentence it is', async () => {
    const onRefused = vi.fn();
    await restoreModelChoice({
      ...base,
      onRefused,
      stored: () => 'x',
      // Tauri rejects an invoke with the command's own Err string.
      setModel: async () => {
        throw 'model id is too long';
      },
    });
    expect(onRefused).toHaveBeenCalledWith({ id: 'x', reason: 'model id is too long' });
  });

  it('never throws, so a bad stored value cannot take the launch with it', async () => {
    await expect(
      restoreModelChoice({
        ...base,
        stored: () => 'boom',
        setModel: async () => {
          throw new Error('whatever');
        },
      }),
    ).resolves.toBe('refused');
  });
});
