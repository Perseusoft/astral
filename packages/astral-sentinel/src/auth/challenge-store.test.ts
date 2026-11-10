import { describe, expect, test } from "bun:test";
import { ChallengeStore, checkClientData } from "./challenge-store.js";

describe("ChallengeStore", () => {
  test("is single-use", () => {
    const s = new ChallengeStore();
    s.put("a", "c1");
    expect(s.take("a")?.challenge).toBe("c1");
    expect(s.take("a")).toBeUndefined();
  });
  test("expired entries do not validate", () => {
    const s = new ChallengeStore(10, 1000);
    s.put("a", "c1", undefined, 0);
    expect(s.take("a", 1001)).toBeUndefined();
  });
  test("is bounded by size, dropping the oldest", () => {
    const s = new ChallengeStore(3, 60_000);
    for (let i = 0; i < 10; i++) s.put(`k${i}`, "c", undefined, i);
    expect(s.size).toBe(3);
    expect(s.take("k0", 11)).toBeUndefined();
    expect(s.take("k9", 11)).toBeDefined();
  });
});

describe("ChallengeStore per-client cap", () => {
  test("a client at its cap evicts its own oldest challenge", () => {
    const s = new ChallengeStore(100, 60_000, 2);
    s.put("a1", "c", undefined, 1, "A");
    s.put("a2", "c", undefined, 2, "A");
    s.put("a3", "c", undefined, 3, "A");
    expect(s.take("a1", 4)).toBeUndefined();
    expect(s.take("a2", 4)).toBeDefined();
    expect(s.take("a3", 4)).toBeDefined();
  });
  test("one client cannot evict another client's challenge", () => {
    const s = new ChallengeStore(100, 60_000, 2);
    s.put("b1", "c", undefined, 0, "B");
    for (let i = 0; i < 50; i++) s.put(`a${i}`, "c", undefined, i + 1, "A");
    expect(s.take("b1", 100)).toBeDefined();
    expect(s.size).toBe(2);
  });
  test("expired challenges do not count against the cap", () => {
    const s = new ChallengeStore(100, 1000, 2);
    s.put("a1", "c", undefined, 0, "A");
    s.put("a2", "c", undefined, 0, "A");
    s.put("a3", "c", undefined, 2000, "A");
    s.put("a4", "c", undefined, 2001, "A");
    expect(s.take("a3", 2002)).toBeDefined();
    expect(s.take("a4", 2002)).toBeDefined();
    expect(s.take("a1", 2002)).toBeUndefined();
  });
  test("expiry still applies to capped entries", () => {
    const s = new ChallengeStore(100, 1000, 5);
    s.put("a1", "c", undefined, 0, "A");
    expect(s.take("a1", 1000)).toBeUndefined();
  });
});

describe("checkClientData", () => {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = { type: "webauthn.create" as const, challenge: "abc", origin: "https://a.example" };
  test("accepts matching data", () => {
    expect(checkClientData(enc({ type: "webauthn.create", challenge: "abc", origin: "https://a.example" }), exp)).toBe(true);
  });
  test("rejects wrong origin, challenge, type and garbage", () => {
    expect(checkClientData(enc({ type: "webauthn.create", challenge: "abc", origin: "https://evil" }), exp)).toBe(false);
    expect(checkClientData(enc({ type: "webauthn.create", challenge: "zzz", origin: "https://a.example" }), exp)).toBe(false);
    expect(checkClientData(enc({ type: "webauthn.get", challenge: "abc", origin: "https://a.example" }), exp)).toBe(false);
    expect(checkClientData("!!!", exp)).toBe(false);
  });
});
