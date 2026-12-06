#!/usr/bin/env node
/**
 * 架构边界与文件体积检查脚本：
 * - 强制执行单向依赖规则，防止新增跨层/反向引用；
 * - 对超过 800 行的代码文件输出体积告警（不阻断）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const LINE_BUDGET = 800;

/**
 * 已知的历史边界违例（随 P1~P4 重构逐步清零，严禁新增）。
 * 格式: "sourceRelPath -> targetRelPath"
 */
const KNOWN_VIOLATIONS = new Set([]);

function walkTs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === 'node_modules' || entry.startsWith('dist')) continue;
      walkTs(full, out);
    } else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

function toPosix(p) {
  return p.replaceAll('\\', '/');
}

function extractImports(content) {
  const specs = [];
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    specs.push(m[1]);
  }
  return specs;
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return { external: spec };
  const base = resolve(dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    base.replace(/\.js$/, '.ts'),
    resolve(base, 'index.ts'),
  ];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) {
      return { rel: toPosix(relative(ROOT, c)) };
    }
  }
  return { rel: toPosix(relative(ROOT, base)) };
}

function layerOf(rel) {
  if (rel.startsWith('shared/')) return 'shared';
  if (rel.startsWith('src/data/')) return 'src/data';
  if (rel.startsWith('src/core/')) return 'src/core';
  if (rel.startsWith('src/render/')) return 'src/render';
  if (rel.startsWith('src/net/')) return 'src/net';
  if (rel.startsWith('src/ui/')) return 'src/ui';
  if (rel.startsWith('src/')) return 'src';
  if (rel.startsWith('server/db/')) return 'server/db';
  if (rel.startsWith('server/')) return 'server';
  return 'other';
}

function checkRule(fromRel, toRel, external) {
  const fromLayer = layerOf(fromRel);
  if (fromLayer === 'shared') {
    if (external?.startsWith('node:')) return `shared 不得依赖 Node 内置模块 (${external})`;
    if (toRel && !toRel.startsWith('shared/')) return `shared 不得依赖 ${toRel}`;
    return null;
  }
  if (!toRel) return null;
  const toLayer = layerOf(toRel);

  if (fromLayer === 'src/data') {
    if (toLayer !== 'src/data' && toRel !== 'src/types.ts') {
      return `src/data 不得依赖 ${toRel}`;
    }
  }
  if (fromLayer === 'src/core') {
    if (['src/render', 'src/ui', 'src/net', 'server', 'server/db'].includes(toLayer)) {
      return `src/core 不得反向依赖 ${toRel}`;
    }
  }
  if (fromLayer === 'src/render') {
    if (['src/ui', 'src/net', 'server', 'server/db'].includes(toLayer)) {
      return `src/render 不得反向依赖 ${toRel}`;
    }
    if (toRel === 'src/core/save.ts') {
      return `src/render 不得直接依赖全局存档 ${toRel}`;
    }
  }
  if (fromLayer === 'src/ui' || fromLayer === 'src/net' || fromLayer === 'src') {
    if (toLayer === 'server' || toLayer === 'server/db') {
      return `前端模块不得直接依赖服务端目录 ${toRel}（应迁入 shared/protocol）`;
    }
  }
  if (fromLayer === 'server/db') {
    if (toLayer === 'server' && toRel !== 'server/config.ts' && toRel !== 'server/logger.ts' && toRel !== 'server/protocol.ts') {
      return `server/db 基础设施层不得依赖业务模块 ${toRel}`;
    }
  }
  return null;
}

const files = [
  ...walkTs(resolve(ROOT, 'shared')),
  ...walkTs(resolve(ROOT, 'src')),
  ...walkTs(resolve(ROOT, 'server')),
];

const violations = [];
const oversized = [];
let knownHit = 0;

for (const file of files) {
  const rel = toPosix(relative(ROOT, file));
  const content = readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/).length;
  if (lines > LINE_BUDGET && !rel.startsWith('src/data/') && !rel.startsWith('shared/data/')) {
    oversized.push({ rel, lines });
  }
  for (const spec of extractImports(content)) {
    const { rel: toRel, external } = resolveImport(file, spec);
    const err = checkRule(rel, toRel, external);
    if (!err) continue;
    const key = `${rel} -> ${toRel ?? external}`;
    if (KNOWN_VIOLATIONS.has(key)) {
      knownHit++;
    } else {
      violations.push(`${key}: ${err}`);
    }
  }
}

oversized.sort((a, b) => b.lines - a.lines);
console.log(`检查文件数: ${files.length} | 已知历史违例: ${knownHit}/${KNOWN_VIOLATIONS.size} | 超 ${LINE_BUDGET} 行文件: ${oversized.length}`);
for (const { rel, lines } of oversized) {
  console.log(`  [SIZE] ${rel} (${lines} 行)`);
}

if (violations.length > 0) {
  console.error(`\n❌ 发现 ${violations.length} 处新增架构边界违例:`);
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log('✅ 未发现新增架构边界违例。');
