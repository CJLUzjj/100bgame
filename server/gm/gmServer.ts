import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createLogger } from '../logger.js';
import type { GmStore, LeaderboardScope } from './gmStore.js';

const log = createLogger('gm-http');

export const GM_PORT = 8864;
const GM_PASSWORD = process.env.GM_PASSWORD || 'zjjammjjp';
const SESSION_COOKIE = 'gm_sid';
const SESSION_TTL_MS = 24 * 3600 * 1000;

type RequestHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

const gmGlobal = globalThis as typeof globalThis & {
  __gmHttpServer?: Server;
  __gmRequestHandler?: RequestHandler;
  __gmSessions?: Map<string, number>;
  __gmStore?: GmStore;
};

export function getGmStore(): GmStore | undefined {
  return gmGlobal.__gmStore;
}

const sessions: Map<string, number> = (gmGlobal.__gmSessions ??= new Map<string, number>());

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isAuthed(req: IncomingMessage): boolean {
  const cookies = parseCookies(req.headers.cookie);
  let token = cookies[SESSION_COOKIE] ?? '';
  if (!token) {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) token = auth.slice(7).trim();
  }
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp) return false;
  if (exp <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(data);
}

function readJsonBody(req: IncomingMessage, maxBytes = 65_536): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {},
        );
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const GM_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>1000亿分之一 · GM 管理后台</title>
<style>
  :root {
    --bg: #0f131a;
    --card: #171d27;
    --border: #283244;
    --text: #edf2f7;
    --muted: #93a1b5;
    --accent: #f2b750;
    --accent-ink: #221706;
    --danger: #e45858;
    --ok: #38c172;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background: radial-gradient(circle at top right, #1b2434, var(--bg) 55%);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    padding: 24px 16px 48px;
  }
  .wrap { max-width: 820px; margin: 0 auto; }
  .topbar {
    display: flex; align-items: center; justify-content: space-between;
    margin-bottom: 20px; gap: 12px;
  }
  .brand { font-size: 20px; font-weight: 700; letter-spacing: 0.02em; }
  .brand span { color: var(--accent); }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 20px;
    margin-bottom: 18px;
    box-shadow: 0 12px 30px rgba(0,0,0,0.28);
  }
  .card h2 { margin: 0 0 14px; font-size: 17px; }
  label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 6px; }
  input[type="password"], input[type="text"], input[type="number"], textarea, select {
    width: 100%;
    background: #10151e;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    font-size: 14px;
    outline: none;
  }
  input:focus, textarea:focus, select:focus { border-color: var(--accent); }
  textarea { min-height: 140px; resize: vertical; line-height: 1.55; }
  .row { margin-bottom: 14px; }
  .inline { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; color: var(--text); }
  .switch input { width: 17px; height: 17px; accent-color: var(--accent); }
  button {
    border: 0; border-radius: 10px; padding: 10px 16px;
    font-size: 14px; font-weight: 600; cursor: pointer;
    background: var(--accent); color: var(--accent-ink);
  }
  button.secondary { background: #263042; color: var(--text); }
  button.danger { background: var(--danger); color: #fff; }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .msg { margin-top: 10px; font-size: 13px; min-height: 18px; color: var(--muted); }
  .msg.ok { color: var(--ok); }
  .msg.err { color: var(--danger); }
  .stat-box {
    margin-top: 14px; padding: 12px 14px; border-radius: 10px;
    background: #111722; border: 1px solid var(--border); font-size: 13px; line-height: 1.7;
  }
  .hidden { display: none !important; }
  .login-box { max-width: 400px; margin: 72px auto 0; }
</style>
</head>
<body>
<div class="wrap">
  <div id="loginView" class="card login-box">
    <h2>GM 管理后台登录</h2>
    <form id="loginForm">
      <div class="row">
        <label for="gmPass">管理员密码</label>
        <input id="gmPass" type="password" placeholder="请输入 GM 密码" required autofocus>
      </div>
      <button type="submit" style="width:100%">登录</button>
      <div id="loginMsg" class="msg"></div>
    </form>
  </div>

  <div id="dashView" class="hidden">
    <div class="topbar">
      <div class="brand"><span>1000亿分之一</span> · GM 控制台</div>
      <button id="logoutBtn" class="secondary" type="button">退出登录</button>
    </div>

    <div class="card">
      <h2>全服登录公告配置</h2>
      <form id="annForm">
        <div class="row">
          <label class="switch">
            <input id="annEnabled" type="checkbox">
            <span>启用公告（玩家每次登录游戏时自动弹窗展示）</span>
          </label>
        </div>
        <div class="row">
          <label for="annTitle">公告标题</label>
          <input id="annTitle" type="text" maxlength="100" placeholder="例如：版本更新公告">
        </div>
        <div class="row">
          <label for="annContent">公告正文（支持换行）</label>
          <textarea id="annContent" maxlength="4000" placeholder="输入公告正文内容…"></textarea>
        </div>
        <div class="inline">
          <button type="submit">保存公告配置</button>
          <span id="annMeta" style="font-size:12px;color:var(--muted)"></span>
        </div>
        <div id="annMsg" class="msg"></div>
      </form>
    </div>

    <div class="card">
      <h2>按用户名 / 角色名查询 UID</h2>
      <div class="row">
        <label for="searchName">输入账号名或游戏角色名（支持模糊匹配）</label>
        <div class="inline">
          <input id="searchName" type="text" maxlength="64" placeholder="例如：SecQA_A 或 我是张晓文" style="max-width:300px">
          <button id="searchBtn" class="secondary" type="button">搜索 UID</button>
        </div>
      </div>
      <div id="searchMsg" class="msg"></div>
      <div id="searchResults" class="stat-box hidden"></div>
    </div>

    <div class="card">
      <h2>玩家排行榜下榜工具</h2>
      <div class="row">
        <label for="targetUid">目标玩家 UID</label>
        <div class="inline">
          <input id="targetUid" type="number" min="1" step="1" placeholder="输入玩家 UID，例如 10001" style="max-width:240px">
          <button id="inspectBtn" class="secondary" type="button">查询玩家当前榜单</button>
        </div>
      </div>
      <div id="playerInfo" class="stat-box hidden"></div>
      <div class="row" style="margin-top:14px">
        <label for="removeScope">下榜范围</label>
        <div class="inline">
          <select id="removeScope" style="max-width:240px">
            <option value="all">全部榜单（竞技场 + 时空之塔）</option>
            <option value="arena">仅竞技场排行榜</option>
            <option value="tower">仅时空之塔排行榜</option>
          </select>
          <button id="removeBtn" class="danger" type="button">执行下榜清除</button>
        </div>
      </div>
      <div id="rankMsg" class="msg"></div>
    </div>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);
async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}
function setMsg(el, text, cls = '') {
  el.textContent = text;
  el.className = 'msg' + (cls ? ' ' + cls : '');
}
function renderPlayerInfo(p) {
  const box = $('playerInfo');
  if (!p) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.innerHTML =
    '<div><b>玩家：</b>' + p.name + ' (UID: ' + p.uid + ') · ' + (p.online ? '<span style="color:#38c172">在线</span>' : '离线') + '</div>' +
    '<div><b>竞技场榜：</b>' + (p.arena.listed ? ('已上榜 · 积分 ' + p.arena.rating + ' (' + p.arena.wins + '胜/' + p.arena.losses + '负)') : '未上榜') + '</div>' +
    '<div><b>时空之塔：</b>' + (p.tower.listed ? ('已上榜 · 最高第 ' + p.tower.bestFloor + ' 层 (胜' + p.tower.totalWins + '场 / Boss ' + p.tower.bossesDefeated + ')') : '未上榜') + '</div>';
}
async function loadDashboard() {
  const ann = await api('/api/announcement');
  $('annEnabled').checked = !!ann.enabled;
  $('annTitle').value = ann.title || '';
  $('annContent').value = ann.content || '';
  $('annMeta').textContent = ann.updatedAt ? ('上次更新：' + new Date(ann.updatedAt).toLocaleString()) : '尚未配置';
}
async function boot() {
  try {
    const me = await api('/api/me');
    if (me.authed) {
      $('loginView').classList.add('hidden');
      $('dashView').classList.remove('hidden');
      await loadDashboard();
    }
  } catch {}
}
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  setMsg($('loginMsg'), '');
  try {
    await api('/api/login', { method: 'POST', body: JSON.stringify({ password: $('gmPass').value }) });
    $('gmPass').value = '';
    $('loginView').classList.add('hidden');
    $('dashView').classList.remove('hidden');
    await loadDashboard();
  } catch (err) {
    setMsg($('loginMsg'), err.message || '登录失败', 'err');
  }
});
$('logoutBtn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST', body: '{}' }).catch(() => {});
  $('dashView').classList.add('hidden');
  $('loginView').classList.remove('hidden');
});
$('annForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  setMsg($('annMsg'), '保存中…');
  try {
    const saved = await api('/api/announcement', {
      method: 'POST',
      body: JSON.stringify({
        enabled: $('annEnabled').checked,
        title: $('annTitle').value,
        content: $('annContent').value,
      }),
    });
    $('annMeta').textContent = '上次更新：' + new Date(saved.updatedAt).toLocaleString();
    setMsg($('annMsg'), '公告已保存，玩家下次登录即可看到最新弹窗。', 'ok');
  } catch (err) {
    setMsg($('annMsg'), err.message || '保存失败', 'err');
  }
});
async function doSearch() {
  const q = $('searchName').value.trim();
  if (!q) {
    setMsg($('searchMsg'), '请输入要查询的用户名或角色名', 'err');
    return;
  }
  setMsg($('searchMsg'), '查询中…');
  const box = $('searchResults');
  try {
    const data = await api('/api/player/search?q=' + encodeURIComponent(q));
    const list = data.results || [];
    if (!list.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      setMsg($('searchMsg'), '未找到匹配的玩家', 'err');
      return;
    }
    setMsg($('searchMsg'), '找到 ' + list.length + ' 条结果（点击“填入”可直接选入下榜工具）', 'ok');
    box.classList.remove('hidden');
    box.innerHTML = list.map((item) => {
      const accText = item.username ? (' / 账号: ' + item.username) : '';
      const arenaText = item.arenaRating !== null ? (' · 竞技场 ' + item.arenaRating) : '';
      const towerText = item.towerBestFloor > 0 ? (' · 爬塔 ' + item.towerBestFloor + '层') : '';
      const onText = item.online ? ' <span style="color:#38c172">[在线]</span>' : '';
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid #222c3d">' +
        '<div><b>UID ' + item.uid + '</b> · ' + item.name + accText + onText + '<span style="color:#93a1b5">' + arenaText + towerText + '</span></div>' +
        '<button type="button" class="secondary" style="padding:5px 10px;font-size:12px" data-pick-uid="' + item.uid + '">填入</button>' +
        '</div>';
    }).join('');
  } catch (err) {
    box.classList.add('hidden');
    setMsg($('searchMsg'), err.message || '查询失败', 'err');
  }
}
$('searchBtn').addEventListener('click', doSearch);
$('searchName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
$('searchResults').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-uid]');
  if (!btn) return;
  $('targetUid').value = btn.getAttribute('data-pick-uid');
  $('inspectBtn').click();
});
$('inspectBtn').addEventListener('click', async () => {
  const uid = Number($('targetUid').value);
  if (!Number.isSafeInteger(uid) || uid <= 0) {
    setMsg($('rankMsg'), '请输入有效的正整数 UID', 'err');
    return;
  }
  setMsg($('rankMsg'), '查询中…');
  try {
    const data = await api('/api/player?uid=' + uid);
    renderPlayerInfo(data.player);
    setMsg($('rankMsg'), '查询完成', 'ok');
  } catch (err) {
    renderPlayerInfo(null);
    setMsg($('rankMsg'), err.message || '查询失败', 'err');
  }
});
$('removeBtn').addEventListener('click', async () => {
  const uid = Number($('targetUid').value);
  const scope = $('removeScope').value;
  if (!Number.isSafeInteger(uid) || uid <= 0) {
    setMsg($('rankMsg'), '请输入有效的正整数 UID', 'err');
    return;
  }
  if (!confirm('确认要将 UID=' + uid + ' 从所选排行榜清除吗？')) return;
  setMsg($('rankMsg'), '执行中…');
  try {
    const res = await api('/api/leaderboard/remove', {
      method: 'POST',
      body: JSON.stringify({ uid, scope }),
    });
    renderPlayerInfo(res.summary);
    setMsg($('rankMsg'), '已下榜：竞技场清除=' + (res.arenaDeleted ? '是' : '否/未上榜') + '，时空之塔清除=' + (res.towerCleared ? '是' : '否'), 'ok');
  } catch (err) {
    setMsg($('rankMsg'), err.message || '操作失败', 'err');
  }
});
boot();
</script>
</body>
</html>`;

function buildRequestHandler(gm: GmStore): RequestHandler {
  return async (req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${GM_PORT}`);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(GM_HTML);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/me') {
      sendJson(res, 200, { authed: isAuthed(req) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/login') {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: '请求格式错误' });
        return;
      }
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password || !safeCompare(password, GM_PASSWORD)) {
        sendJson(res, 401, { error: '密码错误' });
        return;
      }
      const token = randomBytes(24).toString('hex');
      sessions.set(token, Date.now() + SESSION_TTL_MS);
      sendJson(
        res,
        200,
        { ok: true },
        {
          'set-cookie': `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
        },
      );
      return;
    }

    if (req.method === 'POST' && pathname === '/api/logout') {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE];
      if (token) sessions.delete(token);
      sendJson(
        res,
        200,
        { ok: true },
        {
          'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
        },
      );
      return;
    }

    if (!isAuthed(req)) {
      sendJson(res, 401, { error: '未登录或会话已过期' });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/announcement') {
      const ann = await gm.getAnnouncement();
      sendJson(res, 200, ann);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/announcement') {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: '请求体过大或格式错误' });
        return;
      }
      const saved = await gm.setAnnouncement({
        enabled: body.enabled === true,
        title: typeof body.title === 'string' ? body.title : '',
        content: typeof body.content === 'string' ? body.content : '',
      });
      sendJson(res, 200, saved);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/player/search') {
      const q = (url.searchParams.get('q') ?? '').trim();
      if (!q) {
        sendJson(res, 400, { error: '请输入查询关键词' });
        return;
      }
      const results = await gm.searchPlayersByName(q);
      sendJson(res, 200, { results });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/player') {
      const uid = Number(url.searchParams.get('uid'));
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        sendJson(res, 400, { error: '无效 UID' });
        return;
      }
      const summary = await gm.inspectPlayerRankings(uid);
      if (!summary) {
        sendJson(res, 404, { error: `未找到 UID=${uid} 的玩家` });
        return;
      }
      sendJson(res, 200, { player: summary });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/leaderboard/remove') {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: '请求格式错误' });
        return;
      }
      const uid = typeof body.uid === 'number' ? body.uid : Number(body.uid);
      const scope = body.scope;
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        sendJson(res, 400, { error: '无效 UID' });
        return;
      }
      if (scope !== 'all' && scope !== 'arena' && scope !== 'tower') {
        sendJson(res, 400, { error: '无效的下榜范围' });
        return;
      }
      const result = await gm.removeFromLeaderboard(uid, scope as LeaderboardScope);
      if (!result.found) {
        sendJson(res, 404, { error: `未找到 UID=${uid} 的玩家` });
        return;
      }
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  };
}

export function ensureGmHttpServer(gm: GmStore): void {
  gmGlobal.__gmStore = gm;
  gmGlobal.__gmRequestHandler = buildRequestHandler(gm);
  if (gmGlobal.__gmHttpServer) return;

  const srv = createServer((req, res) => {
    const handler = gmGlobal.__gmRequestHandler;
    if (!handler) {
      res.writeHead(503).end('GM service initializing');
      return;
    }
    Promise.resolve(handler(req, res)).catch((err) => {
      log.error('GM HTTP request failed', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal Server Error' });
      }
    });
  });

  srv.on('error', (err) => {
    log.error(`GM HTTP server on :${GM_PORT} error`, err);
  });

  srv.listen(GM_PORT, '0.0.0.0', () => {
    log.info(`GM HTTP server listening on http://0.0.0.0:${GM_PORT}`);
  });

  gmGlobal.__gmHttpServer = srv;
}
