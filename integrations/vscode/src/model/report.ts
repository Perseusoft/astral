// Preparing a run's report.html for a webview: its own CSP is replaced by a
// stricter one that allows only the webview's local resources (the run's
// --out folder), the report's own inline styles, and scripts carrying our
// nonce (the report's frame player, and a click handler that hands links to
// the extension instead of navigating the webview).

export interface ReportWebviewContext {
  /** `webview.cspSource`. */
  cspSource: string;
  /** `webview.asWebviewUri(reportDir)` + '/'. */
  baseHref: string;
  nonce: string;
}

const CSP_META_RE = /<meta\s+http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi;

function attr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function reportCsp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `img-src ${cspSource} data:`,
    `media-src ${cspSource}`,
    "style-src 'unsafe-inline'",
    `script-src 'nonce-${nonce}'`,
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    `base-uri ${cspSource}`,
  ].join('; ');
}

const LINK_SCRIPT = `(function(){var vs=acquireVsCodeApi();document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;e.preventDefault();vs.postMessage({type:'open',href:a.getAttribute('href')});},true);})();`;

/** The report's HTML with our CSP, base href and nonce'd scripts. */
export function prepareReportHtml(html: string, ctx: ReportWebviewContext): string {
  let out = html.replace(CSP_META_RE, '');
  // Only literal <script> tags written by the report generator; page and test
  // content in the report is HTML-escaped (&lt;script&gt;) and stays inert.
  out = out.replace(/<script>/gi, `<script nonce="${attr(ctx.nonce)}">`);
  const head = `<meta http-equiv="Content-Security-Policy" content="${attr(reportCsp(ctx.cspSource, ctx.nonce))}"><base href="${attr(ctx.baseHref)}">`;
  const tail = `<script nonce="${attr(ctx.nonce)}">${LINK_SCRIPT}</script>`;
  out = /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (m) => `${m}${head}`) : head + out;
  out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, `${tail}</body>`) : out + tail;
  return out;
}

/**
 * A link clicked in the report → a file inside the report folder, or
 * undefined when it points elsewhere (absolute, scheme, `..`).
 */
export function resolveReportLink(reportDir: string, href: string): string | undefined {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/') || href.startsWith('\\') || href.startsWith('#')) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(href.split(/[?#]/)[0]);
  } catch {
    return undefined;
  }
  const parts = decoded.split(/[\\/]/);
  if (parts.some((p) => p === '..' || p === '')) return undefined;
  const sep = reportDir.includes('\\') && !reportDir.includes('/') ? '\\' : '/';
  return [reportDir.replace(/[\\/]+$/, ''), ...parts].join(sep);
}

/** External links (http/https) the report may contain, e.g. the tested URL. */
export function isExternalLink(href: string): boolean {
  return /^https?:\/\//i.test(href);
}
