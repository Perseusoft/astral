/**
 * Request size limits that have to agree with each other, in one place so a test
 * can prove they do.
 *
 * The server-wide body cap is in BYTES; the one large legitimate body,
 * `POST /v1/agent/readability` with client-fetched `html`, is capped by its
 * schema in CHARACTERS. JSON can spend up to six bytes on one character
 * (a control character is written `\u00XX`), so the schema cap alone says
 * nothing about bytes. The default byte cap must cover the worst case.
 *
 * Worst case for the largest schema-legal body:
 *
 *   html  READABILITY_HTML_MAX_CHARS x 6 bytes   = 6,000,000
 *   url   READABILITY_URL_MAX_CHARS  x 6 bytes   =    12,288
 *   keys, quotes, braces, comma (generous)       =     1,024
 *   total                                        = 6,013,312  <  6 MiB (6,291,456)
 *
 * Multi-byte text is no worse: a BMP character is at most 3 bytes in UTF-8 and a
 * character outside the BMP is two UTF-16 units at 4 bytes, so 6 per unit bounds it.
 */
export const READABILITY_HTML_MAX_CHARS = 1_000_000;
export const READABILITY_URL_MAX_CHARS = 2048;
export const JSON_MAX_BYTES_PER_CHAR = 6;
export const BODY_ENVELOPE_BYTES = 1024;

export const DEFAULT_MAX_BODY_BYTES = 6 * 1024 * 1024;

/** The largest body the readability schema accepts, in bytes. */
export const READABILITY_WORST_CASE_BODY_BYTES =
  (READABILITY_HTML_MAX_CHARS + READABILITY_URL_MAX_CHARS) * JSON_MAX_BYTES_PER_CHAR + BODY_ENVELOPE_BYTES;
