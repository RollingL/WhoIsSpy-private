/**
 * 词库管理后台的前后端共享协议。只有登录后的管理员才能拿到这些数据。
 */

export const WORD_RULES = {
  /** 每个词最多几个字 */
  maxLength: 7,
  /** 一次最多导入多少行 */
  maxImportLines: 3000,
  /** 分类名最多几个字 */
  maxCategoryName: 8,
  /** 分类权重上限 */
  maxWeight: 100,
  /** 最多保留多少个历史版本 */
  historyKeep: 100,
} as const;

/** 只允许汉字、字母、数字 */
export const VALID_WORD = /^[\p{Script=Han}A-Za-z0-9]+$/u;

export interface AdminCategory {
  id: number;
  name: string;
  /** 相对权重：数字越大越容易被抽到，0 表示不出现在游戏里 */
  weight: number;
}

/** [编号, 词A, 词B, 分类编号, 是否不常见(1/0)] —— 用数组省流量 */
export type AdminPair = [id: number, a: string, b: string, cat: number, rare: 0 | 1];

export interface HistoryEntry {
  /** 版本号 */
  id: number;
  at: number;
  summary: string;
  /** 这个版本的词组总数 */
  total: number;
}

export interface AdminBank {
  /** 当前版本号（每保存一次加一） */
  version: number;
  categories: AdminCategory[];
  pairs: AdminPair[];
  /** 最近的历史版本，新的在前 */
  history: HistoryEntry[];
}

export type AdminOp =
  /** 添加 / 批量导入：每行一组，两个词用空格、逗号、顿号、斜杠或 | 隔开 */
  | { op: "add"; cat: number; lines: string[] }
  | { op: "edit"; id: number; a: string; b: string; cat: number; rare: boolean }
  | { op: "delete"; ids: number[] }
  | { op: "move"; ids: number[]; cat: number }
  | { op: "rare"; ids: number[]; rare: boolean }
  | { op: "cat_add"; name: string; weight: number }
  | { op: "cat_rename"; id: number; name: string }
  /** 一次保存所有分类的权重 */
  | { op: "weights"; weights: { id: number; weight: number }[] }
  /** 删除分类：moveTo 为另一个分类时把词组移过去；为 null 时连同词组一起删除 */
  | { op: "cat_delete"; id: number; moveTo: number | null }
  | { op: "restore"; version: number };

/** 请求体：base 是客户端看到的版本号，和服务器不一致说明别处改过了，需要先刷新 */
export type AdminRequest = AdminOp & { base: number };

export interface Skipped {
  line: string;
  reason: string;
}

export type AdminResponse =
  | { ok: true; bank: AdminBank; message: string; skipped?: Skipped[] }
  | { ok: false; error: AdminError; message: string; bank?: AdminBank };

export type AdminError =
  | "unauthorized"
  | "disabled"
  | "rate_limited"
  | "password_invalid"
  | "stale"
  | "invalid"
  | "not_found"
  | "bad_request";

/** 把一行文字拆成两个词；拆不出正好两个词返回 null */
export function splitLine(line: string): [string, string] | null {
  const parts = line
    .trim()
    .split(/[\s|｜,，、/／;；]+/u)
    .filter(Boolean);
  return parts.length === 2 ? [parts[0]!, parts[1]!] : null;
}

/** 检查一个词是否合格，合格返回 null，否则返回原因 */
export function wordProblem(w: string): string | null {
  if (!w) return "词语为空";
  if (!VALID_WORD.test(w)) return `「${w}」只能包含汉字、字母和数字`;
  if ([...w].length > WORD_RULES.maxLength) return `「${w}」超过 ${WORD_RULES.maxLength} 个字`;
  return null;
}

/** 词组的唯一标识（正反顺序视为同一组） */
export const pairId = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
