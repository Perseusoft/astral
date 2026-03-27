import { describe, expect, it } from "bun:test";
import { checkTopic } from "../src/middleware/topic-filter.js";

describe("topic-filter", () => {
  describe("on-topic messages (should pass)", () => {
    const onTopic = [
      "What is Astral?",
      "How does UADP work?",
      "How do I install Astral on macOS?",
      "What services does Nova provide?",
      "Explain the UADP manifest format",
      "How do passkeys work in Sentinel?",
      "Can I download Astral for Windows?",
      "What is the agent runtime?",
      "How does the Tauri IPC bridge work?",
      "Como configuro el playground?",
      "Que es el protocol UADP?",
    ];

    for (const msg of onTopic) {
      it(`allows: "${msg}"`, () => {
        expect(checkTopic(msg)).toBeNull();
      });
    }
  });

  describe("off-topic messages (should reject)", () => {
    const offTopic = [
      "Write me a story about dragons",
      "What is the capital of France?",
      "Solve this math homework: 2x + 3 = 7",
      "Give me a recipe for chocolate cake",
      "What is the weather forecast for tomorrow?",
      "Tell me a joke",
    ];

    for (const msg of offTopic) {
      it(`rejects: "${msg}"`, () => {
        expect(checkTopic(msg)).not.toBeNull();
      });
    }
  });

  describe("ambiguous short messages (pass to LLM)", () => {
    const ambiguous = [
      "hello",
      "hi there",
      "thanks",
    ];

    for (const msg of ambiguous) {
      it(`allows ambiguous: "${msg}"`, () => {
        expect(checkTopic(msg)).toBeNull();
      });
    }
  });
});
