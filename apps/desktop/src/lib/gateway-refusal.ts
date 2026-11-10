/**
 * What the user is told when the gateway turns an install away.
 *
 * `gatewayFetch` handles the recoverable 401s itself (clock resync, one
 * re-enrolment). What reaches a caller is the 401 that stayed: a revoked install,
 * an enrolment the gateway would not grant, a signature it could not verify.
 * Each caller used to show raw JSON, a generic "unreachable" or a bare status;
 * this gives them one sentence.
 *
 * The body is read from a clone, so the caller can still read the response.
 */
import { t } from '../i18n';

const INSTALL_ERRORS = new Set(['install_required', 'install_invalid']);
const MAX_MESSAGE_CHARS = 400;

/**
 * A user-facing sentence for a gateway refusal of the install or its signature,
 * or null for any other response (including a 401 that is not one of these).
 */
export async function gatewayRefusalMessage(res: Response): Promise<string | null> {
  if (res.status !== 401) return null;
  let body: unknown;
  try {
    body = await res.clone().json();
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  const { error, message } = body as { error?: unknown; message?: unknown };
  if (typeof error !== 'string') return null;
  const isInstall = INSTALL_ERRORS.has(error);
  if (!isInstall && error !== 'bad_signature') return null;
  if (typeof message === 'string' && message.trim()) {
    return message.trim().slice(0, MAX_MESSAGE_CHARS);
  }
  return t(isInstall ? 'gateway.refused.install' : 'gateway.refused.signature');
}
