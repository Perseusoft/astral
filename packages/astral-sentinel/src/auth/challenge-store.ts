export interface ChallengeEntry {
  challenge: string;
  userId?: string;
  expiresAt: number;
}

/**
 * In-memory challenge store bounded by size and TTL. Entries are single-use
 * (`take`) and expired entries never validate even if the sweep has not run.
 * When full, expired entries are dropped first, then the oldest.
 */
export class ChallengeStore {
  private readonly map = new Map<string, ChallengeEntry>();

  constructor(
    private readonly maxEntries = 10_000,
    private readonly ttlMs = 5 * 60 * 1000
  ) {}

  get size(): number {
    return this.map.size;
  }

  put(id: string, challenge: string, userId?: string, now = Date.now()): ChallengeEntry {
    if (this.map.size >= this.maxEntries) this.sweep(now);
    while (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
    const entry = { challenge, userId, expiresAt: now + this.ttlMs };
    this.map.set(id, entry);
    return entry;
  }

  /** Remove and return a live entry; undefined if unknown or expired. */
  take(id: string, now = Date.now()): ChallengeEntry | undefined {
    const entry = this.map.get(id);
    if (!entry) return undefined;
    this.map.delete(id);
    return now >= entry.expiresAt ? undefined : entry;
  }

  sweep(now = Date.now()): void {
    for (const [key, entry] of this.map) {
      if (now >= entry.expiresAt) this.map.delete(key);
    }
  }
}

/**
 * Check a WebAuthn `clientDataJSON` (base64url) against what the server
 * issued: type, challenge, origin.
 */
export function checkClientData(
  clientDataB64: string,
  expected: { type: "webauthn.create" | "webauthn.get"; challenge: string; origin: string }
): boolean {
  try {
    const json = JSON.parse(Buffer.from(clientDataB64, "base64url").toString("utf8")) as {
      type?: unknown;
      challenge?: unknown;
      origin?: unknown;
    };
    return (
      json.type === expected.type &&
      json.challenge === expected.challenge &&
      json.origin === expected.origin
    );
  } catch {
    return false;
  }
}
