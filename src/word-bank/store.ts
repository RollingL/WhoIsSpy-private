/**
 * 在线词库：存在房间对象的 SQLite 里，词库管理后台改的就是这里。
 *
 * - 第一次启动时把 data/*.json 里的初始词库导入数据库；之后以数据库为准。
 * - 每次修改都在一个事务里完成，并把改完后的整份词库存成一个历史版本，
 *   改错了可以一键恢复到任何一个保留下来的版本。
 * - 游戏开局时读取「可用词库」：不常见的词组不出现，按分类权重抽取。
 */
import {
  pairId,
  splitLine,
  WORD_RULES,
  wordProblem,
  type AdminBank,
  type AdminCategory,
  type AdminOp,
  type AdminPair,
  type HistoryEntry,
  type Skipped,
} from "../shared/admin";
import { SEED_CATEGORIES } from "./index";
import type { PlayableCategory, WordPair } from "./pick";

/** 默认权重：所有分类一样 */
export const DEFAULT_WEIGHT = 10;

/** 历史快照格式：c = [分类名, 权重][]，p = [词A, 词B, 分类下标, 不常见][] */
interface Snapshot {
  c: [string, number][];
  p: [string, string, number, 0 | 1][];
}

export class OpError extends Error {
  constructor(
    readonly code: "invalid" | "not_found",
    message: string,
  ) {
    super(message);
  }
}

export interface OpOutcome {
  message: string;
  skipped?: Skipped[];
}

type Row = Record<string, SqlStorageValue>;

export class WordStore {
  private playableCache: PlayableCategory[] | null = null;

  constructor(
    private readonly sql: SqlStorage,
    private readonly transaction: <T>(fn: () => T) => T,
  ) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS wb_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, weight INTEGER NOT NULL, sort INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS wb_pairs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, a TEXT NOT NULL, b TEXT NOT NULL, k TEXT NOT NULL UNIQUE,
        cat INTEGER NOT NULL, rare INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS wb_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, summary TEXT NOT NULL, total INTEGER NOT NULL, snapshot TEXT NOT NULL);
    `);
    const seeded = sql.exec("SELECT 1 FROM wb_history LIMIT 1").toArray().length > 0;
    if (!seeded) {
      this.transaction(() => {
        this.load({
          c: SEED_CATEGORIES.map((c) => [c.name, DEFAULT_WEIGHT]),
          p: SEED_CATEGORIES.flatMap((c, i) => c.pairs.map(([a, b]) => [a, b, i, 0] as [string, string, number, 0])),
        });
        this.record("导入初始词库");
      });
    }
  }

  // ================= 读取 =================

  /** 游戏用的词库：不常见的不出现；结果缓存在内存里，词库一改就失效 */
  playable(): readonly PlayableCategory[] {
    if (this.playableCache) return this.playableCache;
    const cats = this.categories();
    const byCat = new Map<number, WordPair[]>(cats.map((c) => [c.id, []]));
    for (const r of this.sql.exec("SELECT a, b, cat FROM wb_pairs WHERE rare = 0 ORDER BY id")) {
      byCat.get(r.cat as number)?.push([r.a as string, r.b as string]);
    }
    this.playableCache = cats.map((c) => ({ weight: c.weight, pairs: byCat.get(c.id)! }));
    return this.playableCache;
  }

  version(): number {
    return (this.sql.exec("SELECT MAX(id) AS v FROM wb_history").one().v as number | null) ?? 0;
  }

  bank(): AdminBank {
    const pairs = (this.sql.exec("SELECT id, a, b, cat, rare FROM wb_pairs ORDER BY id").toArray() as Row[]).map(
      (r): AdminPair => [r.id as number, r.a as string, r.b as string, r.cat as number, r.rare ? 1 : 0],
    );
    const history = (
      this.sql.exec("SELECT id, at, summary, total FROM wb_history ORDER BY id DESC LIMIT ?", WORD_RULES.historyKeep).toArray() as Row[]
    ).map((r): HistoryEntry => ({ id: r.id as number, at: r.at as number, summary: r.summary as string, total: r.total as number }));
    return { version: this.version(), categories: this.categories(), pairs, history };
  }

  private categories(): AdminCategory[] {
    return (this.sql.exec("SELECT id, name, weight FROM wb_categories ORDER BY sort, id").toArray() as Row[]).map((r) => ({
      id: r.id as number,
      name: r.name as string,
      weight: r.weight as number,
    }));
  }

  // ================= 修改 =================

  /** 执行一次修改：成功则存一个新的历史版本；出错则整个修改都不生效 */
  apply(op: AdminOp): OpOutcome {
    const out = this.transaction(() => {
      const res = this.run(op);
      if (res.changed) this.record(res.summary);
      return res;
    });
    this.playableCache = null;
    return { message: out.message, skipped: out.skipped };
  }

  private run(op: AdminOp): { changed: boolean; summary: string; message: string; skipped?: Skipped[] } {
    const done = (summary: string, message = `已保存：${summary}`) => ({ changed: true, summary, message });
    switch (op.op) {
      case "add": {
        const cat = this.category(op.cat);
        if (op.lines.length > WORD_RULES.maxImportLines) throw new OpError("invalid", `一次最多导入 ${WORD_RULES.maxImportLines} 行`);
        const skipped: Skipped[] = [];
        let added = 0;
        for (const raw of op.lines) {
          const line = raw.trim();
          if (!line) continue;
          const words = splitLine(line);
          if (!words) {
            skipped.push({ line, reason: "要正好两个词，用空格、逗号或 | 隔开" });
            continue;
          }
          const [a, b] = words;
          const problem = wordProblem(a) ?? wordProblem(b) ?? (a === b ? "两个词一样" : null);
          if (problem) {
            skipped.push({ line, reason: problem });
            continue;
          }
          const dup = this.sql.exec("SELECT c.name FROM wb_pairs p JOIN wb_categories c ON c.id = p.cat WHERE p.k = ?", pairId(a, b)).toArray()[0];
          if (dup) {
            skipped.push({ line, reason: `已经有了（在「${dup.name as string}」）` });
            continue;
          }
          this.sql.exec("INSERT INTO wb_pairs (a, b, k, cat) VALUES (?, ?, ?, ?)", a, b, pairId(a, b), cat.id);
          added++;
        }
        const skipNote = skipped.length ? `，跳过 ${skipped.length} 行` : "";
        if (!added) return { changed: false, summary: "", message: `没有新增词组${skipNote}`, skipped };
        return { ...done(`「${cat.name}」新增 ${added} 组`, `已新增 ${added} 组${skipNote}`), skipped };
      }
      case "edit": {
        const old = this.sql.exec("SELECT a, b, cat, rare FROM wb_pairs WHERE id = ?", op.id).toArray()[0];
        if (!old) throw new OpError("not_found", "这组词已经不存在了");
        const a = op.a.trim();
        const b = op.b.trim();
        const problem = wordProblem(a) ?? wordProblem(b) ?? (a === b ? "两个词不能一样" : null);
        if (problem) throw new OpError("invalid", problem);
        const cat = this.category(op.cat);
        const dup = this.sql.exec("SELECT id FROM wb_pairs WHERE k = ? AND id != ?", pairId(a, b), op.id).toArray()[0];
        if (dup) throw new OpError("invalid", "词库里已经有这组词了");
        if (old.a === a && old.b === b && old.cat === cat.id && Boolean(old.rare) === op.rare) {
          return { changed: false, summary: "", message: "没有改动" };
        }
        this.sql.exec("UPDATE wb_pairs SET a = ?, b = ?, k = ?, cat = ?, rare = ? WHERE id = ?", a, b, pairId(a, b), cat.id, op.rare ? 1 : 0, op.id);
        const before = `${old.a as string}|${old.b as string}`;
        return done(before === `${a}|${b}` ? `修改「${a}|${b}」` : `「${before}」改为「${a}|${b}」`);
      }
      case "delete": {
        const ids = this.existing(op.ids);
        const sample = this.describe(ids);
        this.sql.exec(`DELETE FROM wb_pairs WHERE id IN (${ids.join(",")})`);
        return done(`删除 ${ids.length} 组${sample}`);
      }
      case "move": {
        const ids = this.existing(op.ids);
        const cat = this.category(op.cat);
        this.sql.exec(`UPDATE wb_pairs SET cat = ? WHERE id IN (${ids.join(",")})`, cat.id);
        return done(`${ids.length} 组移到「${cat.name}」${this.describe(ids)}`);
      }
      case "rare": {
        const ids = this.existing(op.ids);
        this.sql.exec(`UPDATE wb_pairs SET rare = ? WHERE id IN (${ids.join(",")})`, op.rare ? 1 : 0);
        return done(`${ids.length} 组${op.rare ? "标为不常见" : "取消不常见"}${this.describe(ids)}`);
      }
      case "cat_add": {
        const name = this.categoryName(op.name);
        const weight = clampWeight(op.weight);
        const sort = (this.sql.exec("SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM wb_categories").one().s as number) ?? 1;
        this.sql.exec("INSERT INTO wb_categories (name, weight, sort) VALUES (?, ?, ?)", name, weight, sort);
        return done(`新建分类「${name}」`);
      }
      case "cat_rename": {
        const cat = this.category(op.id);
        const name = this.categoryName(op.name, cat.id);
        if (name === cat.name) return { changed: false, summary: "", message: "没有改动" };
        this.sql.exec("UPDATE wb_categories SET name = ? WHERE id = ?", name, cat.id);
        return done(`分类「${cat.name}」改名为「${name}」`);
      }
      case "weights": {
        const changes: string[] = [];
        for (const { id, weight } of op.weights) {
          const cat = this.category(id);
          const w = clampWeight(weight);
          if (w === cat.weight) continue;
          this.sql.exec("UPDATE wb_categories SET weight = ? WHERE id = ?", w, cat.id);
          changes.push(`${cat.name} ${cat.weight}→${w}`);
        }
        if (!changes.length) return { changed: false, summary: "", message: "没有改动" };
        return done(`调整出现概率（${changes.join("，")}）`);
      }
      case "cat_delete": {
        const cat = this.category(op.id);
        const count = this.sql.exec("SELECT COUNT(*) AS n FROM wb_pairs WHERE cat = ?", cat.id).one().n as number;
        if (op.moveTo !== null) {
          if (op.moveTo === cat.id) throw new OpError("invalid", "不能移到要删除的分类里");
          const to = this.category(op.moveTo);
          this.sql.exec("UPDATE wb_pairs SET cat = ? WHERE cat = ?", to.id, cat.id);
          this.sql.exec("DELETE FROM wb_categories WHERE id = ?", cat.id);
          return done(`删除分类「${cat.name}」，${count} 组移到「${to.name}」`);
        }
        this.sql.exec("DELETE FROM wb_pairs WHERE cat = ?", cat.id);
        this.sql.exec("DELETE FROM wb_categories WHERE id = ?", cat.id);
        return done(`删除分类「${cat.name}」及其中 ${count} 组`);
      }
      case "restore": {
        const row = this.sql.exec("SELECT snapshot, at FROM wb_history WHERE id = ?", op.version).toArray()[0];
        if (!row) throw new OpError("not_found", "这个历史版本已经不在了");
        this.load(JSON.parse(row.snapshot as string) as Snapshot);
        return done(`恢复到版本 #${op.version}`, `已恢复到版本 #${op.version}`);
      }
    }
  }

  // ================= 辅助 =================

  private category(id: number): AdminCategory {
    const c = this.categories().find((x) => x.id === id);
    if (!c) throw new OpError("not_found", "这个分类已经不存在了");
    return c;
  }

  private categoryName(raw: string, selfId = 0): string {
    const name = raw.trim();
    if (!name || [...name].length > WORD_RULES.maxCategoryName) throw new OpError("invalid", `分类名要 1～${WORD_RULES.maxCategoryName} 个字`);
    if (this.sql.exec("SELECT 1 FROM wb_categories WHERE name = ? AND id != ?", name, selfId).toArray().length) {
      throw new OpError("invalid", "已经有同名的分类了");
    }
    return name;
  }

  /** 只保留确实存在的编号（都是整数，可以安全拼进 SQL） */
  private existing(ids: number[]): number[] {
    const wanted = [...new Set(ids.filter((n) => Number.isSafeInteger(n) && n > 0))];
    if (!wanted.length) throw new OpError("invalid", "没有选中任何词组");
    const found = (this.sql.exec(`SELECT id FROM wb_pairs WHERE id IN (${wanted.join(",")})`).toArray() as Row[]).map((r) => r.id as number);
    if (!found.length) throw new OpError("not_found", "选中的词组已经不存在了");
    return found;
  }

  /** 历史记录里列出前几组，方便认出是哪次修改 */
  private describe(ids: number[]): string {
    const rows = this.sql.exec(`SELECT a, b FROM wb_pairs WHERE id IN (${ids.slice(0, 3).join(",")})`).toArray() as Row[];
    const list = rows.map((r) => `${r.a as string}|${r.b as string}`).join("、");
    return list ? `（${list}${ids.length > 3 ? " 等" : ""}）` : "";
  }

  /** 用一份快照整体替换当前词库 */
  private load(snap: Snapshot): void {
    this.sql.exec("DELETE FROM wb_pairs");
    this.sql.exec("DELETE FROM wb_categories");
    const ids = snap.c.map(([name, weight], i) =>
      this.sql.exec("INSERT INTO wb_categories (name, weight, sort) VALUES (?, ?, ?) RETURNING id", name, weight, i + 1).one().id as number,
    );
    for (const [a, b, ci, rare] of snap.p) {
      this.sql.exec("INSERT OR IGNORE INTO wb_pairs (a, b, k, cat, rare) VALUES (?, ?, ?, ?, ?)", a, b, pairId(a, b), ids[ci]!, rare);
    }
  }

  private snapshot(): Snapshot {
    const cats = this.categories();
    const index = new Map(cats.map((c, i) => [c.id, i]));
    const p = (this.sql.exec("SELECT a, b, cat, rare FROM wb_pairs ORDER BY id").toArray() as Row[]).map(
      (r) => [r.a as string, r.b as string, index.get(r.cat as number)!, r.rare ? 1 : 0] as [string, string, number, 0 | 1],
    );
    return { c: cats.map((c) => [c.name, c.weight]), p };
  }

  /** 把当前词库存成一个新的历史版本，并清理太旧的版本 */
  private record(summary: string): void {
    const snap = this.snapshot();
    this.sql.exec(
      "INSERT INTO wb_history (at, summary, total, snapshot) VALUES (?, ?, ?, ?)",
      Date.now(),
      summary.slice(0, 300),
      snap.p.length,
      JSON.stringify(snap),
    );
    this.sql.exec(
      "DELETE FROM wb_history WHERE id <= (SELECT id FROM wb_history ORDER BY id DESC LIMIT 1 OFFSET ?)",
      WORD_RULES.historyKeep,
    );
  }
}

function clampWeight(n: number): number {
  if (!Number.isFinite(n)) throw new OpError("invalid", "概率要填数字");
  return Math.max(0, Math.min(WORD_RULES.maxWeight, Math.round(n)));
}
