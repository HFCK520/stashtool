/*
 * 文档生成：从 entries/<id>.json + 实际 src/ 产物，生成 docs/<id>.md 的
 * 「条目信息 + 模块表」。手写的补充说明放在 docs/_notes/<id>.md，会追加在末尾。
 *
 * 用法：node tools/gen-docs.mjs
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = join(root, 'docs');
mkdirSync(docsDir, { recursive: true });

const plans = readdirSync(join(root, 'entries'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(root, 'entries', f), 'utf8')));

const MANIFEST = existsSync(join(root, 'dist', 'manifest.json'))
  ? JSON.parse(readFileSync(join(root, 'dist', 'manifest.json'), 'utf8'))
  : [];

function countLines(text) {
  return text.split('\n').length;
}

for (const plan of plans) {
  const source = readFileSync(resolve(root, plan.source), 'utf8');
  // 基线不是外层 IIFE 的条目（例如 stash-gesture 的 AMD 插件）没法按函数边界统计，
  // 这类条目的 docs/<id>.md 是手工维护的，直接跳过，别让一次 gen-docs 把全文覆盖掉。
  let analysis;
  try {
    analysis = analyze(source);
  } catch (err) {
    console.log(`· 跳过 docs/${plan.id}.md：基线不是 IIFE（${err.message}）`);
    continue;
  }
  const byName = new Map(analysis.units.map((u) => [u.name, u]));

  const expand = (pattern) => {
    if (!pattern.includes('*')) return byName.has(pattern) ? [pattern] : [];
    const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    return analysis.units.map((u) => u.name).filter((n) => re.test(n));
  };

  const rows = [];
  let moduleLines = 0;
  let moduleCount = 0;
  for (const mod of plan.modules) {
    const path = join(root, 'src', plan.id, mod.file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    const units = mod.units.flatMap(expand);
    const bodyLines = units.reduce((sum, n) => {
      const u = byName.get(n);
      return u ? sum + (u.lastLine - u.firstLine + 1) : sum;
    }, 0);
    const declares = [...new Set(units.flatMap((n) => byName.get(n)?.declares || []))];
    moduleLines += bodyLines;
    moduleCount++;
    rows.push(
      `| \`${mod.file}\` | ${mod.title} | ${bodyLines} | ${declares.length} | ${(mod.summary || '').replace(/\|/g, '\\|')} |`
    );
  }
  const entry = MANIFEST.find((m) => m.id === plan.id);
  const mainLines = countLines(readFileSync(join(root, 'src', plan.id, 'main.js'), 'utf8'));
  rows.push(`| \`main.js\` | 入口（import 各模块 + 原文件尾部语句） | ${mainLines} | – | 构建入口，等价于原文件的收尾部分 |`);
  if (existsSync(join(root, 'src', plan.id, 'env.js'))) {
    rows.push(`| \`env.js\` | 运行环境 | 4 | 1 | 原外层 IIFE 的 window 形参，改成模块级常量 |`);
  }

  const notesPath = join(docsDir, '_notes', plan.id + '.md');
  const notes = existsSync(notesPath) ? readFileSync(notesPath, 'utf8').trim() : '';

  const md = [
    `# ${plan.title}`,
    '',
    `> 由 \`node tools/gen-docs.mjs\` 从 \`entries/${plan.id}.json\` 生成，别手改本文件；`,
    `> 要补说明就改 \`entries/${plan.id}.json\` 的 summary，或写 \`docs/_notes/${plan.id}.md\`。`,
    '',
    '## 条目信息',
    '',
    '| 项 | 值 |',
    '|---|---|',
    `| 线上条目名 | \`${plan.entryName}\`（「个性化管理」里按名字匹配） |`,
    `| 产物文件 | \`dist/${plan.dist}\`${entry ? ` · ${countLines(readFileSync(join(root, 'dist', plan.dist), 'utf8'))} 行 / ${(entry.bytes / 1024).toFixed(1)} KB` : ''} |`,
    `| 源文件 | \`${plan.source.replace(/^\.\.\//, '')}\`（${countLines(source)} 行） |`,
    `| 模块 | ${moduleCount + 1 + (existsSync(join(root, 'src', plan.id, 'env.js')) ? 1 : 0)} 个文件 / 源码共 ${moduleLines} 行 |`,
    `| 加载顺序 | 「个性化管理」按数组顺序拼成一份 \`/web/custom-cssjs.js\`，本条目依赖的全局见下 |`,
    `| 构建 | \`node tools/split.mjs ${plan.id} && node build.mjs ${plan.id}\` |`,
    '',
    '## 模块表',
    '',
    '| 文件 | 标题 | 行数 | 导出 | 职责 |',
    '|---|---|---|---|---|',
    ...rows,
    '',
    notes,
    '',
  ].join('\n');

  writeFileSync(join(docsDir, plan.id + '.md'), md);
  console.log(`✓ docs/${plan.id}.md`);
}
