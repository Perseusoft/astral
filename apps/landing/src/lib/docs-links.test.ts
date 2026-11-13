import { describe, expect, it } from "vitest";
import { absolutizeHref, siteUrl } from "./docs-links";

describe("absolutizeHref", () => {
  it("points a docs page at its Markdown twin", () => {
    expect(absolutizeHref("/docs")).toBe("https://astrallab.dev/docs.md");
    expect(absolutizeHref("/docs/connect")).toBe("https://astrallab.dev/docs/connect.md");
    expect(absolutizeHref("/es/docs/tools#group-read")).toBe("https://astrallab.dev/es/docs/tools.md#group-read");
  });

  it("makes other site paths absolute and leaves the rest alone", () => {
    expect(absolutizeHref("/#download")).toBe("https://astrallab.dev/#download");
    expect(absolutizeHref("/llms.txt")).toBe("https://astrallab.dev/llms.txt");
    expect(absolutizeHref("/docs.md")).toBe("https://astrallab.dev/docs.md");
    expect(absolutizeHref("#install")).toBe("#install");
    expect(absolutizeHref("https://example.com/docs")).toBe("https://example.com/docs");
  });

  it("builds site URLs", () => {
    expect(siteUrl("/docs")).toBe("https://astrallab.dev/docs");
  });
});
