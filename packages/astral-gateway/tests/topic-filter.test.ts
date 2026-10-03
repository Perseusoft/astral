import { describe, expect, it } from "bun:test";
import { checkTopic } from "../src/middleware/topic-filter.js";

/**
 * `checkTopic` is not a topicality judge, despite the name. It has exactly one
 * rejection band, and all three conditions must hold at once:
 *
 *   1. the message is at least 50 characters, AND
 *   2. it names no Astral/UADP service (`ON_TOPIC_KEYWORDS`), AND
 *   3. it matches an `OFF_TOPIC_PATTERNS` entry — a pasted code fence, or
 *      "debug this" / "fix this code" / "refactor" / "homework" / "essay" /
 *      "write me a story" / "solve this equation".
 *
 * Everything else is allowed. That band exists as a cost guard, not as a taste
 * judgement: `/v1/chat` serves anonymous traffic against the operator's budget,
 * so the one form of abuse worth paying a middleware to stop is "be my free
 * coding assistant". Ordinary questions — the weather, a recipe, a joke, the
 * capital of France — are answered, because an agentic browser with web search
 * refusing to look things up would be refusing its own purpose, and a
 * hard-coded brush-off reads as hostile.
 *
 * Tests are grouped by which of the three conditions governs them, so that
 * changing one condition shows you which tests are about it.
 */
describe("topic-filter", () => {
  /**
   * The 50-char floor is checked first and short-circuits, so it does not mean
   * "short messages are a privileged category" — the keyword branch and the
   * final fallthrough both return null anyway. It means the floor decides
   * whether `OFF_TOPIC_PATTERNS` is consulted at all. It is the only threshold
   * in the function, so it is asserted on the boundary rather than on a list of
   * phrases that happen to sit under it.
   */
  describe("the 50-character floor gates the off-topic pattern list", () => {
    // One off-topic request, padded to an exact length. The wording and the
    // matching pattern are identical in both cases; only the length differs, so
    // a difference in outcome can only be the floor.
    const OFF_TOPIC_REQUEST = "refactor my login page, it is a mess";
    const atLength = (length: number) => OFF_TOPIC_REQUEST.padEnd(length, " .");

    it("allows an off-topic request one character under the floor", () => {
      const message = atLength(49);
      expect(message).toHaveLength(49);
      expect(checkTopic(message)).toBeNull();
    });

    it("rejects the same request once it reaches the floor", () => {
      const message = atLength(50);
      expect(message).toHaveLength(50);
      expect(checkTopic(message)).not.toBeNull();
    });
  });

  /**
   * Condition 1 failing on its own. These two phrases DO match
   * `OFF_TOPIC_PATTERNS` ("write me a story", "homework"); they are allowed
   * purely because they land under the floor, and they would be rejected
   * verbatim at 50 characters. They are here to record that the floor
   * out-ranks the pattern list, which is the surprising half of the function.
   */
  describe("under the floor, a pattern match is never even examined", () => {
    const underFloorButPatternMatching = [
      "Write me a story about dragons",
      "Solve this math homework: 2x + 3 = 7",
    ];

    for (const message of underFloorButPatternMatching) {
      it(`allows (under floor, would be rejected if longer): "${message}"`, () => {
        expect(message.length).toBeLessThan(50);
        expect(checkTopic(message)).toBeNull();
      });
    }
  });

  /**
   * Condition 3 failing. These match no off-topic pattern, so their length is
   * irrelevant — they are allowed at any length. Each is written past the
   * 50-char floor on purpose: if the floor were lowered to zero tomorrow these
   * tests would still pass, which is what distinguishes them from the group
   * above. These are the questions Astral is supposed to answer.
   */
  describe("no pattern match — allowed at any length", () => {
    const ordinaryQuestions = [
      "What is the capital of France, and of Germany, and also of Spain again?",
      "What is the weather forecast for tomorrow in Madrid and also in Lisbon?",
      "Tell me a joke about a penguin, a lawyer, and a very long walk to work.",
      "Give me a recipe for a chocolate cake that serves eight hungry people.",
    ];

    for (const message of ordinaryQuestions) {
      it(`allows: "${message}"`, () => {
        expect(message.length).toBeGreaterThanOrEqual(50);
        expect(checkTopic(message)).toBeNull();
      });
    }
  });

  /**
   * Condition 2 failing. A service keyword is checked before the pattern list
   * and wins, so naming a service buys you a coding question — "debug this
   * Astral manifest parser" is support for our own product, not freeloading.
   */
  describe("a service keyword overrides the pattern list", () => {
    it("allows a coding request that names a service", () => {
      const message = "Can you debug this Astral manifest parser? The IPC call never returns.";
      expect(message.length).toBeGreaterThanOrEqual(50);
      expect(checkTopic(message)).toBeNull();
    });

    it("rejects the same shape of request with the service name removed", () => {
      const message = "Can you debug this manifest parser? The IPC call never returns here.";
      expect(message.length).toBeGreaterThanOrEqual(50);
      expect(checkTopic(message)).not.toBeNull();
    });
  });

  /** All three conditions holding — the filter's entire reason to exist. */
  describe("the rejection band: a substantial coding or homework request naming no service", () => {
    const freeloading = [
      "Can you debug this function for me? I cannot see what is wrong.",
      "Please fix this code, the login button does nothing when I click it.",
      "Here is my homework assignment, please solve every question in it.",
      "Write me a story about dragons who run a small bakery in the hills.",
      "```python\nprint('hello')\n```\nwhy does this not work the way I expect?",
    ];

    for (const message of freeloading) {
      it(`rejects: "${message.slice(0, 40)}…"`, () => {
        expect(checkTopic(message)).not.toBeNull();
      });
    }

    it("explains itself in terms of the band it actually fires on", () => {
      const rejection = checkTopic(freeloading[0]!);
      // The copy names coding and homework. If the pattern list ever grows
      // beyond those two ideas, this assertion is the reminder to reword it.
      expect(rejection).toContain("coding");
      expect(rejection).toContain("homework");
    });
  });

  /**
   * On-topic traffic. Worth knowing when reading these: most real questions
   * about Astral are short, so they are passed by the floor and never reach the
   * keyword list at all. The last two are over the floor deliberately, so that
   * something in this group actually exercises the keyword branch.
   */
  describe("on-topic messages", () => {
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
      // Over the floor, so these pass on the keyword and nothing else.
      "Como configuro el playground de Astral en mi maquina local?",
      "Que es el protocol UADP y como se publica un manifest nuevo?",
    ];

    for (const message of onTopic) {
      it(`allows: "${message}"`, () => {
        expect(checkTopic(message)).toBeNull();
      });
    }
  });

  /** Greetings and acknowledgements: short, so the floor passes them. */
  describe("greetings", () => {
    for (const message of ["hello", "hi there", "thanks"]) {
      it(`allows: "${message}"`, () => {
        expect(checkTopic(message)).toBeNull();
      });
    }
  });

  describe("degenerate input", () => {
    it("allows an empty message", () => {
      expect(checkTopic("")).toBeNull();
    });
  });
});
