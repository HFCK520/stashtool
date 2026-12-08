/*
 * 构建：把 src/<id>/main.js（ESM 模块树）打包成 dist/<dist>（单文件 IIFE，
 * 可整份粘进 SJP「个性化管理」的一条 customjs）。
 *
 * 用法：
 *   node build.mjs                 构建 entries.json 里全部条目
 *   node build.mjs avdb-boot ...   只构建指定条目
 *
 * 关键选项（都跟「产物必须与原文件行为一致」有关）：
 *   treeShaking: false  —— 导出没被 import 的函数也不允许被摇掉
 *   keepNames:    true  —— 保留函数名（日志/@font 无关，但便于排查栈）
 *   minify:       false —— 产物要能直接读、直接改
 *   legalComments:'inline' —— 保留 /*! 产源横幅
 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)));
const entriesDir = join(root, 'entries');
const distDir = join(root, 'dist');

function loadPlans(ids) {
  const all = readdirSync(entriesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(entriesDir, f), 'utf8')));
  if (!ids.length) return all;
  return ids.map((id) => {
    const plan = all.find((p) => p.id === id);
    if (!plan) throw new Error(`entries/${id}.json 不存在`);
    return plan;
  });
}

const ids = process.argv.slice(2);
mkdirSync(distDir, { recursive: true });

const manifest = [];
for (const plan of loadPlans(ids)) {
  const outfile = join(distDir, plan.dist);
  const banner = `/*! ${plan.title} | 由 webclient-jscss/src/${plan.id} 构建，勿手改本文件 | ${plan.dist} */`;
  const result = await build({
    entryPoints: [join(root, 'src', plan.id, 'main.js')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2018'],
    charset: 'utf8',
    minify: false,
    treeShaking: false,
    keepNames: false,
    legalComments: 'inline',
    banner: { js: banner },
    logLevel: 'warning',
    metafile: true,
  });

  const code = readFileSync(outfile, 'utf8');
  const leftovers = /^\s*(import|export)\s/m.test(code);
  if (leftovers) throw new Error(`${plan.dist} 里仍有 import/export —— 打包没闭合`);
  const sha = createHash('sha256').update(code).digest('hex');
  writeFileSync(outfile + '.sha256', sha + '  ' + plan.dist + '\n');

  const lines = code.split('\n').length;
  manifest.push({
    id: plan.id,
    dist: plan.dist,
    entryName: plan.entryName,
    description: plan.description,
    bytes: Buffer.byteLength(code),
    lines,
    sha256: sha,
    source: plan.source,
    inputs: Object.keys(result.metafile.inputs).length,
  });
  console.log(`✓ ${plan.dist.padEnd(42)} ${String(lines).padStart(5)} 行  ${(Buffer.byteLength(code) / 1024).toFixed(1)} KB  (${manifest.at(-1).inputs} 个模块)`);
}

if (existsSync(join(distDir, 'manifest.json'))) {
  const old = JSON.parse(readFileSync(join(distDir, 'manifest.json'), 'utf8'));
  const merged = new Map(old.map((m) => [m.id, m]));
  for (const m of manifest) merged.set(m.id, m);
  writeFileSync(join(distDir, 'manifest.json'), JSON.stringify([...merged.values()], null, 2) + '\n');
} else {
  writeFileSync(join(distDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}
