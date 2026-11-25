/**
 * Splits an agent status line into the part that always stays ("listo") and the
 * hint that can be dropped when the top bar is short ("pregúntame lo que
 * quieras"). Both locales write the hint after an em dash; a line without one
 * (analysing, fetching…) has no hint.
 */
export function splitStatusText(text: string): { head: string; hint: string } {
  const i = text.indexOf(' — ');
  if (i < 0) return { head: text, hint: '' };
  return { head: text.slice(0, i), hint: text.slice(i + 3) };
}
