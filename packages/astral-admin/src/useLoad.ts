import { onMounted, ref, type Ref } from "vue";
import { ApiError } from "./api";

export interface Loader<T> {
  data: Ref<T | null>;
  error: Ref<ApiError | null>;
  loading: Ref<boolean>;
  reload: () => Promise<void>;
}

/** Runs `fn` on mount and on `reload`, keeping the last good data while it retries. */
export function useLoad<T>(fn: () => Promise<T>, immediate = true): Loader<T> {
  const data = ref<T | null>(null) as Ref<T | null>;
  const error = ref<ApiError | null>(null);
  const loading = ref(false);
  let seq = 0;
  async function reload() {
    const mine = ++seq;
    loading.value = true;
    try {
      const v = await fn();
      if (mine !== seq) return;
      data.value = v;
      error.value = null;
    } catch (e) {
      if (mine !== seq) return;
      error.value = e instanceof ApiError ? e : new ApiError(String(e), "other", 0);
    } finally {
      if (mine === seq) loading.value = false;
    }
  }
  if (immediate) onMounted(reload);
  return { data, error, loading, reload };
}
