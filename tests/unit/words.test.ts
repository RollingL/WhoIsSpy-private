import { describe, expect, it } from "vitest";
import { WORD_PAIRS } from "../../src/word-bank";

describe("词库", () => {
  it("不少于 1000 组，且没有相同词、重复词对（正反顺序视为相同）", () => {
    expect(WORD_PAIRS.length).toBeGreaterThanOrEqual(1000);
    const seen = new Set<string>();
    for (const [a, b] of WORD_PAIRS) {
      expect(a).toBeTruthy();
      expect(b).toBeTruthy();
      expect(a).not.toBe(b);
      const key = [a, b].sort().join("|");
      expect(seen.has(key), `重复词对 ${key}`).toBe(false);
      seen.add(key);
    }
  });
});
