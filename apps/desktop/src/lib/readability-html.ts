/**
 * The page HTML the webview hands the gateway's readability route.
 *
 * The gateway accepts at most READABILITY_HTML_MAX_CHARS characters of `html`
 * (packages/astral-gateway/src/limits.ts, which also shows why that fits under
 * its 6 MiB request cap even when every character is a JSON control escape).
 * Keep the two numbers equal. A page over the limit is cut, never sent whole: an
 * oversized body would be answered 413 and the reader would show nothing.
 */
export const READABILITY_HTML_MAX_CHARS = 1_000_000;

export function capReadabilityHtml(html: string): string {
  if (html.length <= READABILITY_HTML_MAX_CHARS) return html;
  let end = READABILITY_HTML_MAX_CHARS;
  // Do not leave half of a surrogate pair at the cut.
  const last = html.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return html.slice(0, end);
}
