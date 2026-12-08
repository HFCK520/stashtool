/*
 * 等价性校验（两道关）
 *
 * 第一道 · 拆分无损：把 src/<id>/ 下的模块按执行顺序拼回一段代码（剥掉
 *   import / export 样板），跟原始 IIFE 源文件比「标识符 / 字面量 / 声明」
 *   的多重集合。这一关专抓拆分时的漏搬、错搬、重复搬。
 *   已放行的必然差异：
 *     - 'use strict' 指令（ESM 天然严格模式）
 *     - global：原文件是 IIFE 形参，拆完是 env.js 里的 `const global`
 *
 * 第二道 · 产物完整：dist/<dist> 必须能解析、不含任何 import/export
 *   （跑 esbuild 之前第一道已把语义锁死；esbuild 只负责拼装，它对相邻字符串
 *   常量折叠、`typeof globalThis !== "undefined" ? X : Y` 化简都属预期）。
 *
 * 用法：node tools/equivalence.mjs [id ...]   不带参数 = 全部条目
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import * as walk from 'acorn-walk';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const IGNORED_LITERALS = new Set(['string:use strict']);

function inventory(src) {
  const ast = parse(src, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  const ids = new Map();
  const lits = new Map();
  const counts = { functions: 0, classes: 0, declarators: 0 };
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  walk.simple(ast, {
    Identifier: (n) => bump(ids, n.name),
    PrivateIdentifier: (n) => bump(ids, '#' + n.name),
    Literal(n) {
      if (n.regex) bump(lits, 'regexp:' + n.regex.pattern);
      else if (n.value === null) bump(lits, 'null');
      else bump(lits, typeof n.value + ':' + String(n.value));
    },
    TemplateElement: (n) => bump(lits, 'template:' + n.value.cooked),
    FunctionDeclaration: () => counts.functions++,
    FunctionExpression: () => counts.functions++,
    ArrowFunctionExpression: () => counts.functions++,
    ClassDeclaration: () => counts.classes++,
    ClassExpression: () => counts.classes++,
    VariableDeclarator: () => counts.declarators++,
  });
  return { ids, lits, counts };
}

function diffMaps(a, b) {
  const out = [];
  for (const [k, v] of a) {
    const w = b.get(k) || 0;
    if (w !== v) out.push({ key: k, source: v, split: w });
  }
  for (const [k, v] of b) if (!a.has(k)) out.push({ key: k, source: 0, split: v });
  return out.sort((x, y) => Math.abs(y.split - y.source) - Math.abs(x.split - x.source) || x.key.localeCompare(y.key));
}

/** 把模块拼回一段代码：去掉 import/export 样板行 */
function concatModules(plan) {
  const dir = join(root, 'src', plan.id);
  const files = [...plan.modules.map((m) => m.file), 'env.js', 'main.js'].filter((f) => existsSync(join(dir, f)));
  // env.js 提前（其余模块依赖它）
  const ordered = ['env.js', ...plan.modules.map((m) => m.file), 'main.js'].filter((f) => files.includes(f));
  return ordered
    .map((f) =>
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(import\s|export\s*\{)/.test(line))
        .join('\n')
    )
    .join('\n;\n');
}

function loadPlans(ids) {
  const all = readdirSync(join(root, 'entries'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(root, 'entries', f), 'utf8')));
  return ids.length ? all.filter((p) => ids.includes(p.id)) : all;
}

const ids = process.argv.slice(2);
let failed = 0;

for (const plan of loadPlans(ids)) {
  const problems = [];
  const sourcePath = resolve(root, plan.source);
  if (!existsSync(join(root, 'src', plan.id, 'main.js'))) {
    console.log(`– ${plan.id}: 跳过（还没拆分）`);
    continue;
  }
  const sourceCode = readFileSync(sourcePath, 'utf8');
  const a = inventory(sourceCode);
  const b = inventory(concatModules(plan));

  for (const d of diffMaps(a.ids, b.ids)) {
    // global：原形参 → env.js 的 const global，两边都是 1 个标识符，无需豁免
    problems.push(`标识符 ${d.key}: 原 ${d.source} → 拆分后 ${d.split}`);
  }
  for (const d of diffMaps(a.lits, b.lits)) {
    if (IGNORED_LITERALS.has(d.key)) continue;
    problems.push(`字面量 ${d.key}: 原 ${d.source} → 拆分后 ${d.split}`);
  }
  // 原文件最外层那个 IIFE 本身也是一个函数，拆完（esbuild 会补回一层薄壳，但
  // 拆分产物这边没有），所以允许差 1
  if (a.counts.functions - 1 !== b.counts.functions) {
    problems.push(`函数数量 ${a.counts.functions - 1}（去掉外层 IIFE）→ ${b.counts.functions}`);
  }
  if (a.counts.classes !== b.counts.classes) problems.push(`类数量 ${a.counts.classes} → ${b.counts.classes}`);
  // env.js 把 IIFE 形参变成模块级 const 声明符（每个形参一个）。
  // 基线文件若已同步成「产物形态」（最外层是箭头函数、没有形参），
  // 两边声明符数量本来就该相等，不再豁免。
  const sourceHasIifeParams = /^\(function\s*\(\s*\w+/.test(
    sourceCode.replace(/^\/\*[\s\S]*?\*\/\s*/, '').trimStart());
  const envPath = join(root, 'src', plan.id, 'env.js');
  const allowedDeclarators = sourceHasIifeParams && existsSync(envPath)
    ? (readFileSync(envPath, 'utf8').match(/^export const /gm) || []).length
    : 0;
  if (a.counts.declarators + allowedDeclarators !== b.counts.declarators) {
    problems.push(`var 声明符 ${a.counts.declarators} → ${b.counts.declarators}（允许 +${allowedDeclarators}）`);
  }

  // 第二道：产物
  const distPath = join(root, 'dist', plan.dist);
  if (existsSync(distPath)) {
    const code = readFileSync(distPath, 'utf8');
    try {
      parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
    } catch (error) {
      problems.push(`产物解析失败：${error.message}`);
    }
    if (/^\s*(import|export)\s/m.test(code)) problems.push('产物里还有 import/export');
  } else {
    problems.push('还没构建（dist 缺文件）');
  }

  if (!problems.length) {
    console.log(`✓ ${plan.id.padEnd(18)} 拆分无损 + 产物完整（标识符 ${a.ids.size} 种 / 字面量 ${a.lits.size} 种）`);
  } else {
    failed++;
    console.log(`✗ ${plan.id}: ${problems.length} 处差异`);
    for (const p of problems.slice(0, 20)) console.log('    ' + p);
    if (problems.length > 20) console.log(`    …还有 ${problems.length - 20} 处`);
  }
}

process.exit(failed ? 1 : 0);
