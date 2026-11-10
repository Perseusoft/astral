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
