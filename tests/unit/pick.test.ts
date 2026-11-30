import { describe, expect, it } from "vitest";
import { drawPair, pairKey, totalPairs, type PlayableCategory } from "../../src/word-bank/pick";
import { splitLine, wordProblem } from "../../src/shared/admin";

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const food: PlayableCategory = { weight: 30, pairs: [["可乐", "雪碧"], ["包子", "饺子"]] };
const animals: PlayableCategory = { weight: 10, pairs: [["猫", "狗"], ["老虎", "狮子"], ["狼", "狐狸"]] };
const off: PlayableCategory = { weight: 0, pairs: [["北京", "上海"]] };

describe("按分类权重抽词", () => {
  it("抽中各分类的比例接近权重比例，权重 0 的分类不出现", () => {
    const random = seeded(7);
    const hits = { food: 0, animals: 0, off: 0 };
    const foodKeys = new Set(food.pairs.map(pairKey));
    const offKeys = new Set(off.pairs.map(pairKey));
    for (let i = 0; i < 4000; i++) {
      const p = drawPair([food, animals, off], random, new Set())!;
      if (foodKeys.has(pairKey(p))) hits.food++;
      else if (offKeys.has(pairKey(p))) hits.off++;
      else hits.animals++;
    }
    expect(hits.off).toBe(0);
    expect(hits.food / 4000).toBeGreaterThan(0.71);
    expect(hits.food / 4000).toBeLessThan(0.79);
  });

  it("避开最近用过的词组；分类里全用过时不再避开", () => {
    const random = seeded(3);
    const recent = new Set([pairKey(["猫", "狗"]), pairKey(["狮子", "老虎"])]);
    for (let i = 0; i < 50; i++) expect(drawPair([animals], random, recent)).toEqual(["狼", "狐狸"]);
    const all = new Set(animals.pairs.map(pairKey));
    expect(drawPair([animals], random, all)).not.toBeNull();
  });

  it("没有可抽的词组时返回 null；可用总数不算权重 0 的分类", () => {
    expect(drawPair([off, { weight: 5, pairs: [] }], Math.random, new Set())).toBeNull();
    expect(totalPairs([food, animals, off])).toBe(5);
  });

  it("词组标识与正反顺序无关", () => {
    expect(pairKey(["猫", "狗"])).toBe(pairKey(["狗", "猫"]));
  });
});

describe("词语格式", () => {
  it("一行能用多种分隔符拆成两个词", () => {
    for (const line of ["猫|狗", "猫 狗", "猫，狗", "猫、狗", " 猫 / 狗 ", "猫｜狗"]) expect(splitLine(line)).toEqual(["猫", "狗"]);
    expect(splitLine("猫")).toBeNull();
    expect(splitLine("猫 狗 鸡")).toBeNull();
  });
  it("检查非法字符和长度", () => {
    expect(wordProblem("可乐")).toBeNull();
    expect(wordProblem("可乐!")).not.toBeNull();
    expect(wordProblem("一二三四五六七八")).not.toBeNull();
  });
});
