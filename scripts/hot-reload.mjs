#!/usr/bin/env node
/**
 * 零重启热更新脚本（前端原子替换 dist + 后端进程内热替换路由/处理器/业务仓库/配置）：
 *
 * 用法：
 *   npm run hot:reload                     # 同时热更前端与后端（默认先做类型检查）
 *   npm run hot:reload -- --pull           # 先 git pull --ff-only，再热更前后端
 *   npm run hot:reload -- --backend-only   # 仅热更后端代码与 server/config.json
 *   npm run hot:reload -- --frontend-only  # 仅热更前端 dist/
 *   npm run hot:reload -- --skip-typecheck # 跳过 tsc 检查，加快热更速度
 *   npm run hot:reload -- --port 8787      # 指定运行中的服务端端口
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { build as esbuild } from 'esbuild';

const ROOT = resolve(import.meta.dirname, '..');
const HOT_DIR = resolve(ROOT, 'dist-server', 'hot');
const KERNEL_FILES = new Set([
  'server/index.ts',
  'server/session.ts',
  'server/player/playerStore.ts',
  'server/player/player.ts',
  'server/db/mongo.ts',
  'package.json',
]);

function parseArgs(argv) {
  const opts = {
    pull: false,
    backendOnly: false,
    frontendOnly: false,
    skipTypecheck: false,
    host: '127.0.0.1',
    port: null,
    keepBundles: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--pull') opts.pull = true;
    else if (arg === '--backend-only') opts.backendOnly = true;
    else if (arg === '--frontend-only') opts.frontendOnly = true;
    else if (arg === '--skip-typecheck') opts.skipTypecheck = true;
    else if (arg === '--host' && argv[i + 1]) opts.host = argv[++i];
    else if (arg === '--port' && argv[i + 1]) opts.port = Number.parseInt(argv[++i], 10);
    else if (arg === '--help' || arg === '-h') {
      console.log(`用法: node scripts/hot-reload.mjs [选项]
  --pull            热更前先执行 git pull --ff-only
  --backend-only    仅热更后端（handlers / stores / protocol / config.json）
  --frontend-only   仅热更前端静态资源（dist/ 原子替换）
  --skip-typecheck  跳过 TypeScript 类型检查
  --host <host>     本机管理接口地址（默认 127.0.0.1）
  --port <port>     服务端端口（默认读取 PORT 环境变量或 server/config.json）`);
      process.exit(0);
    }
  }
  if (opts.backendOnly && opts.frontendOnly) {
    throw new Error('--backend-only 与 --frontend-only 不能同时指定');
  }
  return opts;
}

function run(cmd, args) {
  console.log(`\n▶ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
}

function runCapture(cmd, args) {
  try {
    return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function resolveServerPort(cliPort) {
  if (Number.isInteger(cliPort) && cliPort > 0) return cliPort;
  const envPort = Number.parseInt(process.env.PORT ?? '', 10);
  if (Number.isInteger(envPort) && envPort > 0) return envPort;
  const cfgPath = process.env.SERVER_CONFIG
    ? resolve(process.env.SERVER_CONFIG)
    : resolve(ROOT, 'server', 'config.json');
  if (existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
      if (typeof parsed.port === 'number' && Number.isInteger(parsed.port) && parsed.port > 0) {
        return parsed.port;
      }
    } catch {
      /* ignore */
    }
  }
  return 8787;
}

function checkKernelChanges(beforeSha, afterSha) {
  const changed = new Set();
  if (beforeSha && afterSha && beforeSha !== afterSha) {
    const out = runCapture('git', ['diff', '--name-only', `${beforeSha}..${afterSha}`]);
    for (const line of out.split('\n')) if (line.trim()) changed.add(line.trim());
  }
  const dirty = runCapture('git', ['status', '--porcelain']);
  for (const line of dirty.split('\n')) {
    const file = line.slice(3).trim();
    if (file) changed.add(file);
  }
  const hit = [...changed].filter((f) => KERNEL_FILES.has(f));
  if (hit.length) {
    console.warn(
      `\n⚠️  检测到内核壳文件存在改动: ${hit.join(', ')}\n   这些文件（HTTP/WS 监听、Session/PlayerStore/Mongo 连接层）无法进程内热更，如需生效请择机优雅重启服务。`,
    );
  }
}

function buildFrontendAtomic() {
  const distDir = resolve(ROOT, 'dist');
  const nextDir = resolve(ROOT, 'dist.next');
  const prevDir = resolve(ROOT, 'dist.prev');

  rmSync(nextDir, { recursive: true, force: true });
  rmSync(prevDir, { recursive: true, force: true });

  run('npx', ['vite', 'build', '--outDir', 'dist.next']);

  // 原子目录切换：若替换过程异常则自动回滚 dist.prev -> dist
  let movedOld = false;
  try {
    if (existsSync(distDir)) {
      renameSync(distDir, prevDir);
      movedOld = true;
    }
    renameSync(nextDir, distDir);
    if (movedOld) rmSync(prevDir, { recursive: true, force: true });
    console.log('✅ 前端静态资源已零停机原子更新至 dist/');
  } catch (err) {
    if (movedOld && !existsSync(distDir) && existsSync(prevDir)) {
      renameSync(prevDir, distDir);
    }
    throw err;
  }
}

async function buildAndReloadBackend(opts) {
  mkdirSync(HOT_DIR, { recursive: true });
  const shortSha = runCapture('git', ['rev-parse', '--short', 'HEAD']) || 'local';
  const stamp = Date.now();
  const version = `${shortSha}-${stamp}`;
  const bundlePath = resolve(HOT_DIR, `bundle-${version}.mjs`);

  console.log(`\n▶ 使用 esbuild 打包服务端热更模块 -> ${bundlePath}`);
  await esbuild({
    entryPoints: [resolve(ROOT, 'server', 'hotEntry.ts')],
    outfile: bundlePath,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    packages: 'external',
    sourcemap: 'inline',
  });

  writeFileSync(
    resolve(HOT_DIR, 'latest.json'),
    JSON.stringify({ bundlePath, version, builtAt: stamp }, null, 2) + '\n',
    'utf8',
  );

  // 清理旧的热更产物，仅保留最近 N 份
  const files = readdirSync(HOT_DIR)
    .filter((f) => f.startsWith('bundle-') && f.endsWith('.mjs'))
    .map((f) => ({ name: f, full: resolve(HOT_DIR, f), mtime: statSync(resolve(HOT_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of files.slice(opts.keepBundles)) {
    rmSync(old.full, { force: true });
  }

  const port = resolveServerPort(opts.port);
  const url = `http://${opts.host}:${port}/__admin/hot-reload`;
  const headers = { 'content-type': 'application/json' };
  if (process.env.HOT_RELOAD_TOKEN) {
    headers['x-hot-reload-token'] = process.env.HOT_RELOAD_TOKEN;
  }

  console.log(`▶ 触发服务端进程内热更新: POST ${url}`);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ bundlePath, version }),
    });
  } catch (err) {
    console.warn(
      `⚠️  未能连接到运行中的服务端 (${url}): ${err instanceof Error ? err.message : String(err)}\n   热更产物已写入 ${bundlePath}；如果服务尚未启动，直接启动服务即可加载最新代码。`,
    );
    return;
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) {
    throw new Error(`服务端热更新失败 (HTTP ${res.status}): ${body.error || JSON.stringify(body)}`);
  }

  console.log(
    `✅ 后端进程内热更新成功！version=${body.version}, 在线玩家=${body.players}/${body.maxOnlinePlayers}, 会话数=${body.sessions}（未断开任何在线连接）`,
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const beforeSha = runCapture('git', ['rev-parse', 'HEAD']);

  if (opts.pull) {
    run('git', ['pull', '--ff-only']);
  }

  const afterSha = runCapture('git', ['rev-parse', 'HEAD']);
  checkKernelChanges(beforeSha, afterSha);

  const doFrontend = !opts.backendOnly;
  const doBackend = !opts.frontendOnly;

  if (!opts.skipTypecheck) {
    if (doFrontend) run('npm', ['run', 'typecheck']);
    if (doBackend) run('npm', ['run', 'server:typecheck']);
  }

  if (doFrontend) {
    buildFrontendAtomic();
  }
  if (doBackend) {
    await buildAndReloadBackend(opts);
  }

  console.log('\n🎉 热更新流程全部完成！');
}

main().catch((err) => {
  console.error(`\n❌ 热更新中止: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
