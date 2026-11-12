import { describe, expect, it } from "vitest";
import { groups, paramRows, prompts, tools, toolsInGroup, typeLabel } from "./mcp-tools";

describe("mcp-tools catalogue", () => {
  it("assigns every tool to a known group", () => {
    const ids = new Set(groups.map((g) => g.id));
    for (const t of tools) expect(ids.has(t.group), t.name).toBe(true);
  });

  it("lists every tool under exactly one group", () => {
    const total = groups.reduce((n, g) => n + toolsInGroup(g.id).length, 0);
    expect(total).toBe(tools.length);
  });

  it("has prompts with a name and a description", () => {
    expect(prompts.length).toBeGreaterThan(0);
    for (const p of prompts) expect(p.description.length).toBeGreaterThan(0);
  });
});

describe("paramRows", () => {
  it("marks required parameters and keeps descriptions", () => {
    const click = tools.find((t) => t.name === "click")!;
    const rows = paramRows(click.inputSchema);
    const tab = rows.find((r) => r.name === "tabId")!;
    expect(tab.required).toBe(true);
    expect(tab.type).toBe("string");
    expect(rows.find((r) => r.name === "doubleClick")?.required).toBe(false);
  });

  it("flattens nested objects with dotted names", () => {
    const rows = paramRows(tools.find((t) => t.name === "click")!.inputSchema);
    expect(rows.some((r) => r.name === "locator.role")).toBe(true);
  });

  it("flattens arrays of objects and anyOf branches", () => {
    const batch = paramRows(tools.find((t) => t.name === "batch")!.inputSchema);
    expect(batch.find((r) => r.name === "steps[].tool")?.required).toBe(true);
    const layout = paramRows(tools.find((t) => t.name === "layout_check")!.inputSchema);
    expect(layout.find((r) => r.name === "viewport.width")?.required).toBe(true);
    expect(layout.find((r) => r.name === "viewport")?.type).toContain("object");
  });

  it("describes enums and ranges", () => {
    const layout = paramRows(tools.find((t) => t.name === "layout_check")!.inputSchema);
    expect(layout.find((r) => r.name === "rules")?.description).toContain("horizontal-overflow");
    expect(layout.find((r) => r.name === "rules")?.type).toBe("string[]");
    expect(layout.find((r) => r.name === "maxFindings")?.description).toContain("Range 1 to 200");
  });
});

describe("description punctuation", () => {
  it("separates appended notes from the description with a full stop", () => {
    const layout = paramRows(tools.find((t) => t.name === "layout_check")!.inputSchema);
    expect(layout.find((r) => r.name === "ignore")?.description).toMatch(/widgets\. At most 100 items\.$/);
    expect(layout.find((r) => r.name === "maxFindings")?.description).toMatch(/\(default 50\)\. Range 1 to 200\.$/);
  });

  it("does not add a second full stop when the description already ends in punctuation", () => {
    const rows = paramRows({ type: "object", properties: { a: { type: "integer", description: "Count.", minimum: 1 } } });
    expect(rows[0]!.description).toBe("Count. Minimum 1.");
  });
});

describe("typeLabel", () => {
  it("labels arrays and enums", () => {
    expect(typeLabel({ type: "array", items: { type: "string" } })).toBe("string[]");
    expect(typeLabel({ type: "string", enum: ["a", "b"] })).toBe('"a" | "b"');
  });
});
