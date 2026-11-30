/**
 * 服务端词库。仅允许被 src/server 引用——不得从 src/client 引入，
 * 否则完整词库会被打包进浏览器可下载的静态资源（测试会检查这一点）。
 *
 * 数据文件格式：{ "category": "分类名", "pairs": ["词语A|词语B", ...] }
 *
 * 这些文件是「初始词库」：线上第一次启动时导入数据库，之后以词库管理后台里的为准
 * （见 store.ts）。数据库里一个可用词组都没有时，也会退回用这里的词。
 */
import type { WordPair } from "./pick";
import abstract from "./data/abstract.json";
import animals from "./data/animals.json";
import daily from "./data/daily.json";
import entertainment from "./data/entertainment.json";
import food from "./data/food.json";
import jobs from "./data/jobs.json";
import places from "./data/places.json";
import sports from "./data/sports.json";
import tech from "./data/tech.json";
import transport from "./data/transport.json";

const FILES = [daily, food, animals, jobs, transport, tech, sports, entertainment, places, abstract];

export interface SeedCategory {
  name: string;
  pairs: readonly WordPair[];
}

export const SEED_CATEGORIES: readonly SeedCategory[] = FILES.map((file) => ({
  name: file.category,
  pairs: file.pairs.map((line) => {
    const [a, b] = line.split("|");
    return [a!, b!] as const;
  }),
}));

export const WORD_PAIRS: readonly WordPair[] = SEED_CATEGORIES.flatMap((c) => c.pairs);
