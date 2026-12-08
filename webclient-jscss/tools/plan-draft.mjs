/*
 * 规划草稿生成器：按「行数预算 + 可变绑定同组」把顶层单元切成模块，写出
 * entries/<id>.json 草稿。之后人工调整模块边界 / 中文标题 / summary。
 *
 * 用法：node tools/plan-draft.mjs <id> <source> [预算行数=200] [--keep]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [id, source, budgetArg, flag] = process.argv.slice(2);
if (!id || !source) {
  console.error('用法：node tools/plan-draft.mjs <id> <source> [预算行数] [--force]');
  process.exit(1);
}
const target = join(root, 'entries', id + '.json');
if (existsSync(target) && flag !== '--force') {
  console.error(`✗ ${target} 已存在（加 --force 覆盖）`);
  process.exit(1);
}
const budget = Number(budgetArg) || 200;

const a = analyze(readFileSync(resolve(root, source), 'utf8'));
const units = a.units;

// ---- 并查集：跨单元写同一个顶层绑定 → 必须同模块 ----
const parent = new Map(units.map((u) => [u.name, u.name]));
const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
const union = (x, y) => {
  const rx = find(x), ry = find(y);
  if (rx !== ry) parent.set(rx, ry);
};
for (const [name, writerSet] of a.writers) for (const w of writerSet) union(name, w);

// ---- 尾部匿名语句留在 main.js ----
let lastDecl = -1;
units.forEach((u, i) => { if (u.kind !== 'stmt') lastDecl = i; });

const isUseStrict = (u) =>
  u.kind === 'stmt' &&
  u.node.type === 'ExpressionStatement' &&
  u.node.expression.type === 'Literal' &&
  u.node.expression.value === 'use strict';

const inline = units
  .map((u, i) => ({ u, i }))
  .filter(({ u, i }) => i <= lastDecl && !isUseStrict(u));

// 按并查集根分组，保持原顺序
const groups = [];
const groupIndex = new Map();
for (const { u, i } of inline) {
  const r = find(u.name);
  if (!groupIndex.has(r)) {
    groupIndex.set(r, groups.length);
    groups.push([]);
  }
  groups[groupIndex.get(r)].push({ u, i });
}

// 组按原始顺序排好，再按预算打包成块（组不可拆，块可跨组）
const groupLines = (g) => g.reduce((s, it) => s + it.u.lastLine - it.u.firstLine + 1, 0);
const chunks = [];
let current = [];
let currentLines = 0;
for (const g of groups) {
  const lines = groupLines(g);
  if (current.length && currentLines + lines > budget) {
    chunks.push(current);
    current = [];
    currentLines = 0;
  }
  // 单组超预算：组内再切
  if (lines > budget) {
    for (const item of g) {
      const itemLines = item.u.lastLine - item.u.firstLine + 1;
      if (current.length && currentLines + itemLines > budget) {
        chunks.push(current);
        current = [];
        currentLines = 0;
      }
      current.push(item);
      currentLines += itemLines;
    }
    continue;
  }
  current.push(...g);
  currentLines += lines;
}
if (current.length) chunks.push(current);

const modules = chunks.map((chunk, idx) => {
  const first = chunk[0].u;
  const last = chunk[chunk.length - 1].u;
  const slug = first.name.replace(/^«|»$/g, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '') || `part${idx + 1}`;
  return {
    file: `${String(idx + 1).padStart(2, '0')}-${slug}.js`,
    title: `${first.name} …（L${first.firstLine}-L${last.lastLine}，${chunk.reduce((s, c) => s + c.u.lastLine - c.u.firstLine + 1, 0)} 行）`,
    summary: '',
    units: chunk.map((c) => c.u.name),
  };
});

const draft = {
  id,
  title: id,
  source,
  dist: source.split('/').pop(),
  entryName: '',
  description: '',
  global: (() => {
    const src = readFileSync(resolve(root, source), 'utf8');
    const callArg = src.slice(a.iife.args[0].start, a.iife.args[0].end).trim();
    return callArg === 'window' ? 'window' : callArg;
  })(),
  drop: units.filter(isUseStrict).map((u) => u.name),
  modules,
};
writeFileSync(target, JSON.stringify(draft, null, 2) + '\n');
console.log(`✓ 草稿写入 entries/${id}.json：${modules.length} 个模块`);
for (const m of modules) console.log(`  ${m.file.padEnd(42)} ${m.units.length} 单元  ${m.title.slice(0, 60)}`);
