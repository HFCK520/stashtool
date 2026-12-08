/*
 * 拆分器：把一个原样 IIFE 源文件按 entries/<id>.json 的规划，写成
 * src/<id>/ 下的 ESM 模块（代码逐字搬移，只加 import / export 头）。
 *
 * 用法：node tools/split.mjs <id> [<id> ...]
 *
 * 规划文件字段：
 *   id          目录名
 *   title       条目中文名
 *   source      原始 IIFE 文件（相对 jscss 根目录）
 *   dist        dist/ 下的产物文件名（= 线上 customjs 条目的脚本名）
 *   entryName   线上 customcssjs.json 里的条目名（导入脚本用）
 *   description 条目描述（写回 customcssjs.json 的 description）
 *   global      原文件 IIFE 实参表达式；给了就生成 env.js 并把 global 变 import
 *   drop        需要丢掉的顶层单元（例如 'use strict' 指令语句）
 *   modules     [{ file, title, summary, units: [...] }]
 *   未列进任何 modules 的单元 + 原文件尾部代码 → src/<id>/main.js（按原顺序）
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const DEDENT = 4;

function dedent(text) {
  return text
    .split('\n')
    .map((line) => {
      let i = 0;
      while (i < DEDENT && line[i] === ' ') i++;
      return line.slice(i);
    })
    .join('\n');
}

/** 拼单元块：去缩进、压缩连续空行、去掉首尾空行 */
function tidy(blocks) {
  const text = dedent(blocks.join('')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return text.replace(/^\n+/, '').replace(/\s+$/, '') + '\n';
}

/** 一段注释块的横幅：/* ---- 形式的标题 */
function banner(title, sub) {
  const line = ' * ' + '-'.repeat(72);
  return ['/*', ' * ' + title, line, ...(sub ? sub.split('\n').filter((s) => s !== undefined).map((s) => (s ? ' * ' + s : ' *')) : []), ' */'].join('\n');
}

export function splitEntry(id) {
  const planPath = join(root, 'entries', id + '.json');
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  const sourcePath = resolve(root, plan.source);
  const src = readFileSync(sourcePath, 'utf8');
  const a = analyze(src);

  const byName = new Map(a.units.map((u) => [u.name, u]));
  // 'use strict' 指令：ESM 天生严格模式，拆模块后必然丢弃（等价性校验里已放行）
  const drop = new Set(plan.drop || []);
  for (const u of a.units) {
    if (u.kind === 'stmt' && u.node.type === 'ExpressionStatement' &&
        u.node.expression.type === 'Literal' && u.node.expression.value === 'use strict') {
      drop.add(u.name);
    }
  }

  // 原文件的文件头注释（第一个单元的前导注释）默认搬进 main.js，让产物保持溯源信息
  let sourceHeader = '';
  if (plan.headerInMain !== false && a.units.length) {
    const first = a.units[0];
    const lead = first.leading;
    if (/^\s*\/\*/.test(lead)) {
      const end = lead.lastIndexOf('*/');
      if (end >= 0) {
        sourceHeader = lead.slice(0, end + 2).trim();
        first.leading = lead.slice(end + 2);
      }
    }
  }

  // ---- 规划校验 -----------------------------------------------------------
  const problems = [];
  // 规划里的单元名支持 * 通配（例：«proto:EmbeddedClientAdapter.*»）
  const expand = (pattern) => {
    if (!pattern.includes('*')) return byName.has(pattern) ? [pattern] : [];
    const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    return a.units.map((u) => u.name).filter((n) => re.test(n));
  };
  for (const mod of plan.modules || []) {
    const expanded = [];
    for (const pattern of mod.units) {
      const hit = expand(pattern);
      if (!hit.length) problems.push(`模块 ${mod.file} 的单元匹配不到任何东西：${pattern}`);
      expanded.push(...hit);
    }
    mod.unitNames = expanded;
  }

  const assigned = new Map(); // unit name -> module file
  for (const mod of plan.modules || []) {
    for (const name of mod.unitNames) {
      if (!byName.has(name)) problems.push(`模块 ${mod.file} 里的单元不存在：${name}`);
      if (assigned.has(name)) problems.push(`单元被重复分配：${name}`);
      assigned.set(name, mod.file);
    }
  }
  // 可变绑定必须与声明同模块（ESM import 是只读绑定）
  for (const [name, writerSet] of a.writers) {
    const owner = byName.get(name);
    const ownerMod = assigned.get(owner.name) || 'main.js';
    for (const writer of writerSet) {
      const writerMod = assigned.get(writer) || 'main.js';
      if (writerMod !== ownerMod) {
        problems.push(`顶层可变绑定 ${name} 在 ${ownerMod} 声明，却被 ${writer}（${writerMod}）重新赋值 —— 必须同模块`);
      }
    }
  }
  if (problems.length) {
    console.error(`✗ ${id} 规划有问题：`);
    for (const p of problems) console.error('  - ' + p);
    return false;
  }

  // ---- 生成模块 -----------------------------------------------------------
  // src/ 一旦建好就是「源码」本身：以后改代码改 src，别再来跑 split（会整目录重建）。
  const outDir = join(root, 'src', id);
  if (existsSync(outDir) && !process.argv.includes('--force')) {
    console.log(`– ${id}: src/${id}/ 已存在，跳过（要按原文件重新拆一遍加 --force，会覆盖手改内容）`);
    return true;
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // 外层 IIFE 的形参（vendor 文件里叫 root 之类，我们的叫 global）——原文件靠
  // 形参拿到 window，拆成模块后没有外层函数了，改为 env.js 里的模块级同名常量。
  const envNames = a.params.filter((p) => p && !p.startsWith('«'));
  const callArgs = a.iife.args || [];
  const envMap = new Map();
  envNames.forEach((name, i) => {
    const arg = callArgs[i] ? src.slice(callArgs[i].start, callArgs[i].end).trim() : 'undefined';
    envMap.set(name, arg);
  });
  const envReadNames = new Set(a.units.flatMap((u) => u.rawReads));
  const usedEnv = [...envMap.keys()].filter((n) => envReadNames.has(n) && !a.declared.has(n));
  const needsGlobal = usedEnv.length > 0;

  if (needsGlobal) {
    writeFileSync(
      join(outDir, 'env.js'),
      [
        banner(
          '运行环境',
          [
            `原文件外层 IIFE 的形参：${usedEnv.join(', ')}`,
            `调用实参：})(${usedEnv.map((n) => envMap.get(n)).join(', ')})`,
            '拆成模块后没有外层函数作用域，这里用模块级常量提供同名绑定（值不变）。',
          ].join('\n')
        ),
        '',
        ...usedEnv.map((n) => `export const ${n} = ${envMap.get(n)};`),
        '',
      ].join('\n')
    );
  }

  const providers = new Map(); // 顶层名字 -> 模块文件
  for (const [name, mod] of assigned) providers.set(name, mod);

  const moduleFiles = [];
  for (const mod of plan.modules || []) {
    const units = mod.unitNames.map((n) => byName.get(n));
    const own = new Set(units.flatMap((u) => u.declares));
    const imports = new Map(); // from -> Set(names)
    const addImport = (from, names) => {
      if (!imports.has(from)) imports.set(from, new Set());
      for (const n of names) imports.get(from).add(n);
    };
    for (const u of units) {
      const fromEnv = usedEnv.filter((n) => u.rawReads.includes(n) && !own.has(n));
      if (fromEnv.length) addImport('./env.js', fromEnv);
      for (const r of u.reads) {
        if (own.has(r)) continue;
        const from = providers.get(r);
        if (from && from !== mod.file) addImport('./' + from, [r]);
      }
    }
    const firstLine = Math.min(...units.map((u) => u.firstLine));
    const lastLine = Math.max(...units.map((u) => u.lastLine));
    const body = tidy(units.map((u) => u.leading + src.slice(u.start, u.end)));
    const head = [
      banner(
        mod.title || mod.file,
        [
          mod.summary || '',
          '',
          `原始位置：${plan.source.replace(/^\.\.\//, '')} L${firstLine}-L${lastLine}`,
          `导出：${[...own].join(', ') || '（无）'}`,
        ]
          .filter((x) => x !== '')
          .join('\n')
      ),
      '',
      ...[...imports.entries()].map(([from, names]) => `import { ${[...names].sort().join(', ')} } from '${from}';`),
      imports.size ? '' : '',
      body,
      ...[
        [...own].filter((n) => n && !n.startsWith('«')).length
          ? `export { ${[...own].filter((n) => n && !n.startsWith('«')).join(', ')} };`
          : '',
      ],
      '',
    ];
    writeFileSync(join(outDir, mod.file), head.join('\n'));
    moduleFiles.push(mod.file);
  }

  // ---- main.js（未分配的单元按原顺序）-------------------------------------
  const leftover = a.units.filter((u) => !assigned.has(u.name) && !drop.has(u.name));
  const leftoverReads = new Set(leftover.flatMap((u) => u.reads));
  const mainImports = moduleFiles.map((f) => {
    const names = [...(plan.modules.find((m) => m.file === f)?.unitNames || [])]
      .flatMap((n) => byName.get(n).declares)
      .filter((n) => leftoverReads.has(n));
    return names.length
      ? `import { ${[...new Set(names)].sort().join(', ')} } from './${f}';`
      : `import './${f}';`;
  });
  const mainEnv = usedEnv.filter((n) => leftover.some((u) => u.rawReads.includes(n)));
  if (mainEnv.length) mainImports.unshift(`import { ${mainEnv.join(', ')} } from './env.js';`);
  const leftoverBody = tidy(leftover.map((u) => u.leading + src.slice(u.start, u.end)));
  writeFileSync(
    join(outDir, 'main.js'),
    [
      sourceHeader || '',
      banner(
        `${plan.title} —— 入口`,
        [
          `构建：node build.mjs ${id}  →  dist/${plan.dist}`,
          '',
          'import 顺序 = 模块体执行顺序；原文件里没有归入任何模块的语句',
          '（' + (leftover.length ? leftover.map((u) => u.name).join(', ') : '无') + '）按原顺序留在本文件末尾。',
        ].join('\n')
      ),
      '',
      ...mainImports,
      '',
      leftoverBody || '',
      '',
    ].join('\n')
  );

  console.log(`✓ ${id}: ${moduleFiles.length + 1} 个文件，${a.units.length - drop.size - leftover.length} 个单元归入模块，${leftover.length} 个留在 main.js`);
  if (needsGlobal) console.log(`  · 已生成 env.js（${usedEnv.join(', ')} 走 import）`);
  return true;
}

const ids = process.argv.slice(2);
if (!ids.length) {
  console.error('用法：node tools/split.mjs <id> [...]');
  process.exit(1);
}
let ok = true;
for (const id of ids) ok = splitEntry(id) && ok;
process.exit(ok ? 0 : 1);
