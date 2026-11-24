import DOMPurify from 'dompurify';

/**
 * Sanitizer for publisher HTML shown in the reader (`FloatingPanel`).
 *
 * Strict allowlist: text formatting, headings, lists, links, images, tables,
 * blockquote, code/pre and figure/figcaption. Nothing else survives: no
 * `style` attribute or element, no forms, no SVG/MathML, no embeds, no `on*`.
 * Links may only be http, https or mailto and always get
 * `rel="noopener noreferrer"`; `target` is dropped (the click is intercepted
 * by the reader anyway).
 */

const ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'dd', 'del',
  'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's',
  'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
  'thead', 'tr', 'u', 'ul',
];

const ALLOWED_ATTR = [
  'href', 'src', 'alt', 'title', 'width', 'height', 'colspan', 'rowspan',
  'loading', 'decoding', 'rel', 'referrerpolicy',
];

const FORBID_TAGS = [
  'style', 'meta', 'base', 'link', 'form', 'input', 'button', 'svg', 'math',
  'iframe', 'object', 'embed', 'script', 'noscript', 'textarea', 'select',
];

const FORBID_ATTR = ['style', 'srcset', 'sizes', 'target'];

/** The scheme of a URL value, after stripping whitespace/control chars browsers ignore. */
function schemeOf(value: string): string | null {
  // eslint-disable-next-line no-control-regex
  const compact = value.replace(/[\u0000-  ]+/g, '');
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  return m ? m[1].toLowerCase() : null;
}

let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier(): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;
  const p = DOMPurify(window);
  // DOMPurify has already decoded entities in attribute values here, so the
  // scheme check sees what the browser would see.
  p.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href');
      if (href !== null) {
        const scheme = schemeOf(href);
        if (scheme && !['http', 'https', 'mailto'].includes(scheme)) node.removeAttribute('href');
      }
      node.setAttribute('rel', 'noopener noreferrer');
      node.setAttribute('referrerpolicy', 'no-referrer');
    }
    if (node.tagName === 'IMG') {
      const src = node.getAttribute('src');
      if (src !== null) {
        const scheme = schemeOf(src);
        if (scheme && !['http', 'https'].includes(scheme)) node.removeAttribute('src');
      }
      node.setAttribute('referrerpolicy', 'no-referrer');
      node.setAttribute('loading', 'lazy');
      node.setAttribute('decoding', 'async');
    }
  });
  purifier = p;
  return p;
}

const cache = new Map<string, string>();
const CACHE_MAX = 32;

/** Sanitize article HTML. Memoized by input, so a re-render does not redo the work. */
export function sanitizeArticleHtml(html: string): string {
  if (!html) return '';
  const hit = cache.get(html);
  if (hit !== undefined) return hit;
  const clean = getPurifier().sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS,
    FORBID_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  }) as string;
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(html, clean);
  return clean;
}
