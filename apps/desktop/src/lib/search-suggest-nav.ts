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

/**
 * Whether text may be sent to an engine for suggestions. Anything that could
 * be an address, a credential or a local host is refused, because the typed
 * text leaves the device: a scheme or `host:port`, an `@`, an IP address, a
 * domain, `localhost`, a domain followed by `?` or `#`. Text with spaces is a
 * phrase, not an address.
 */
export function worthSuggesting(text: string): boolean {
  const q = text.trim();
  if (q.length < 2) return false;
  if (/\s/.test(q)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(q)) return false; // any scheme, host:port, about:, data:, javascript:
  if (q.includes('@')) return false;
  if (/^localhost(?![\w-])/i.test(q)) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}(?![\d.])/.test(q)) return false; // IPv4, with or without port or path
  if (/^[\w-]+(\.[\w-]+)+(?:[:/?#]|$)/.test(q)) return false; // a domain, then a port, path, query or fragment
  return true;
}
