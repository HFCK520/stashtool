/* 打印一个源文件的顶层单元结构，供拆分规划用。用法：node tools/scan.mjs <file> [...] */
import { readFileSync } from 'node:fs';
import { analyze } from './analyze.mjs';

for (const file of process.argv.slice(2)) {
  const src = readFileSync(file, 'utf8');
  const a = analyze(src);
  console.log(`\n######## ${file}  (${src.split('\n').length} 行, IIFE 参数: ${a.params.join(', ') || '无'})`);
  console.log(`顶层单元 ${a.units.length} 个，声明 ${a.declared.size} 个名字`);
  for (const u of a.units) {
    const w = u.writes.length ? `  W[${u.writes.join(',')}]` : '';
    const r = u.reads.length > 6 ? u.reads.slice(0, 6).join(',') + `…(+${u.reads.length - 6})` : u.reads.join(',');
    console.log(
      `${String(u.firstLine).padStart(5)}-${String(u.lastLine).padStart(5)} ${(u.lastLine - u.firstLine + 1).toString().padStart(4)}行 ${u.kind.padEnd(8)} ${u.name.padEnd(38)} R[${r}]${w}`
    );
  }
}
