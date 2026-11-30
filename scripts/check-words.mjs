// 词库质量检查：npm run words:check
// 检查项：格式、数量、完全相同的词、重复词对（正反顺序视为相同）、长度、非法字符、单个词被过度复用。
import { readFileSync, readdirSync } from "node:fs";

const DIR = "src/word-bank/data";
const MIN_TOTAL = 1000;
const MAX_WORD_LENGTH = 7;
const MAX_REUSE = 6;
const VALID = /^[\p{Script=Han}A-Za-z0-9]+$/u;

const errors = [];
const warnings = [];
const seen = new Map();
const usage = new Map();
const stats = [];

for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(`${DIR}/${file}`, "utf8"));
  if (!data.category || !Array.isArray(data.pairs)) {
    errors.push(`${file}: 缺少 category 或 pairs`);
    continue;
  }
  stats.push([data.category, data.pairs.length]);
  for (const line of data.pairs) {
    const where = `${file}「${line}」`;
    const parts = String(line).split("|");
    if (parts.length !== 2) {
      errors.push(`${where}: 格式应为 "词语A|词语B"`);
      continue;
    }
    const [a, b] = parts;
    for (const w of parts) {
      if (!VALID.test(w)) errors.push(`${where}: 「${w}」为空或含非法字符`);
      if ([...w].length > MAX_WORD_LENGTH) errors.push(`${where}: 「${w}」超过 ${MAX_WORD_LENGTH} 个字`);
      usage.set(w, (usage.get(w) ?? 0) + 1);
    }
    if (a === b) errors.push(`${where}: 两个词完全相同`);
    const key = [a, b].sort().join("|");
    if (seen.has(key)) errors.push(`${where}: 与 ${seen.get(key)} 重复`);
    else seen.set(key, where);
  }
}

for (const [word, n] of usage) if (n > MAX_REUSE) warnings.push(`「${word}」出现在 ${n} 个词对中，建议不超过 ${MAX_REUSE}`);
if (seen.size < MIN_TOTAL) errors.push(`词对总数 ${seen.size}，少于要求的 ${MIN_TOTAL}`);

for (const [category, n] of stats) console.log(`${category.padEnd(8, "　")} ${n}`);
console.log(`合计 ${seen.size} 组词对，${usage.size} 个不同的词`);
for (const w of warnings) console.warn(`警告：${w}`);
for (const e of errors) console.error(`错误：${e}`);
if (errors.length) {
  console.error(`\n未通过：${errors.length} 个错误`);
  process.exit(1);
}
console.log("词库检查通过");
