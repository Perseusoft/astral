import { createSignal } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';

export interface TauriCommandResult<T> {
  data: () => T | null;
  loading: () => boolean;
  error: () => string | null;
  execute: (args?: Record<string, unknown>) => Promise<T | null>;
}

export function useTauriCommand<T>(command: string): TauriCommandResult<T> {
  const [data, setData] = createSignal<T | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  async function execute(args?: Record<string, unknown>): Promise<T | null> {
    setLoading(true);
    setError(null);

    try {
      const result = await invoke<T>(command, args ?? {});
      setData(() => result);
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      return null;
    } finally {
      setLoading(false);
    }
  }

  return { data, loading, error, execute };
}
