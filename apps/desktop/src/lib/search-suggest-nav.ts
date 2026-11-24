/**
 * Which suggestion is highlighted after a key press in the address field.
 * `-1` means none (Enter then searches the typed text). Pure, so the keyboard
 * table is tested without a DOM.
 */
export function moveActive(active: number, key: string, count: number): number {
  if (count <= 0) return -1;
  if (key === 'ArrowDown') return active < 0 ? 0 : (active + 1) % count;
  if (key === 'ArrowUp') return active <= 0 ? count - 1 : active - 1;
  return active;
}

/** Text that is already an address or URL gets no suggestions. */
export function worthSuggesting(text: string): boolean {
  const q = text.trim();
  if (q.length < 2) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q)) return false;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(q)) return false;
  return true;
}
