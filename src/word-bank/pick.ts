/**
 * 按分类权重抽词。纯函数，不依赖存储，方便单元测试。
 *
 * 规则：
 * 1. 先按分类权重抽一个分类（权重为 0 或没有可用词组的分类不参与）；
 * 2. 再在这个分类里随机抽一组，尽量避开最近用过的词组；这个分类全都用过了就不再避开。
 */
import { pairId } from "../shared/admin";

export type WordPair = readonly [string, string];

export interface PlayableCategory {
  /** 相对权重：数字越大越容易被抽到，0 表示不出现 */
  weight: number;
  pairs: readonly WordPair[];
}

/** 词组的唯一标识（正反顺序视为同一组），用于「最近用过」记录 */
export const pairKey = ([a, b]: WordPair): string => pairId(a, b);

export function totalPairs(bank: readonly PlayableCategory[]): number {
  return bank.reduce((n, c) => n + (c.weight > 0 ? c.pairs.length : 0), 0);
}

/** 词库里没有任何可抽的词组时返回 null，由调用方兜底 */
export function drawPair(bank: readonly PlayableCategory[], random: () => number, recent: ReadonlySet<string>): WordPair | null {
  const usable = bank.filter((c) => c.weight > 0 && c.pairs.length > 0);
  const total = usable.reduce((n, c) => n + c.weight, 0);
  if (total <= 0) return null;
  let r = random() * total;
  let cat = usable[usable.length - 1]!;
  for (const c of usable) {
    if (r < c.weight) {
      cat = c;
      break;
    }
    r -= c.weight;
  }
  const fresh = cat.pairs.filter((p) => !recent.has(pairKey(p)));
  const from = fresh.length ? fresh : cat.pairs;
  return from[Math.floor(random() * from.length)] ?? from[0]!;
}
