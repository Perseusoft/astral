import { describe, expect, test } from "bun:test";
import { publicErrorBody } from "./errors.js";

describe("publicErrorBody", () => {
  test("5xx hides the internal detail", () => {
    const r = publicErrorBody(new Error("connect ECONNREFUSED 10.0.0.5:5432"), "UNKNOWN", undefined);
    expect(r.status).toBe(500);
    expect(r.body.error).toBe("Internal Server Error");
  });
  test("validation errors return a fixed message", () => {
    const r = publicErrorBody(new Error('{"schema":"..."}'), "VALIDATION", 422);
    expect(r.body).toEqual({ error: "Invalid request" });
  });
  test("4xx handler messages are kept", () => {
    const r = publicErrorBody(new Error("Invalid or expired token"), "UNKNOWN", undefined, 401);
    expect(r).toEqual({ status: 401, body: { error: "Invalid or expired token" } });
  });
});
