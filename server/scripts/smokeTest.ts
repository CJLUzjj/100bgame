/**
 * 端到端冒烟测试：需先启动 MongoDB 与服务器（npm run server:dev），再执行 npm run server:smoke
 * 可通过 SERVER_URL 指定地址，默认 ws://localhost:8787/ws
 */
import { WebSocket } from 'ws';
import type { ClientMessageType, ClientPayloadMap, ServerEnvelope } from '../protocol.js';

const url = process.env.SERVER_URL ?? 'ws://localhost:8787/ws';

class TestClient {
  private seq = 0;
  private readonly inbox: ServerEnvelope[] = [];
  private waiters: Array<(m: ServerEnvelope) => boolean> = [];
  closeCode: number | null = null;

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString()) as ServerEnvelope;
      const idx = this.waiters.findIndex((w) => w(msg));
      if (idx >= 0) this.waiters.splice(idx, 1);
      else this.inbox.push(msg);
    });
    ws.on('close', (code) => {
      this.closeCode = code;
    });
  }

  static open(): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const c = new TestClient(ws);
      ws.once('open', () => resolve(c));
      ws.once('error', reject);
    });
  }

  next(pred: (m: ServerEnvelope) => boolean, timeoutMs = 5000): Promise<ServerEnvelope> {
    const i = this.inbox.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout waiting for message')), timeoutMs);
      this.waiters.push((m) => {
        if (!pred(m)) return false;
        clearTimeout(t);
        resolve(m);
        return true;
      });
    });
  }

  req<K extends ClientMessageType>(
    type: K,
    payload: ClientPayloadMap[K],
    baseRev?: number,
  ): Promise<ServerEnvelope> {
    const reqId = `t${++this.seq}`;
    this.ws.send(
      JSON.stringify({ type, reqId, ...(baseRev !== undefined ? { baseRev } : {}), payload }),
    );
    return this.next((m) => m.reqId === reqId);
  }

  close(): void {
    this.ws.close();
  }
}

let failures = 0;
function check(name: string, cond: boolean, detail?: unknown): void {
  if (cond) console.log(`  ✔ ${name}`);
  else {
    failures++;
    console.log(`  ✘ ${name}`, detail ?? '');
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(): Promise<void> {
  const suffix = Date.now().toString(36);
  const username = `smoke_${suffix}`;
  const username2 = `smoke2_${suffix}`;
  const password = 'secret123';
  console.log(`smoke test against ${url} (users ${username}, ${username2})`);

  const a = await TestClient.open();
  const welcome = await a.next((m) => m.type === 'session.welcome');
  check('welcome with sessionId', welcome.type === 'session.welcome' && !!welcome.payload.sessionId);

  const pong = await a.req('session.ping', { clientTime: 123 });
  check('ping -> pong', pong.type === 'session.pong' && pong.payload.clientTime === 123, pong);

  const unauth = await a.req('auth.logout', {});
  check('logout before login -> UNAUTHORIZED', unauth.type === 'error' && unauth.payload.code === 'UNAUTHORIZED', unauth);

  const badInput = await a.req('auth.register', { username: 'x', password: '1' });
  check('invalid register -> INVALID_INPUT', badInput.type === 'error' && badInput.payload.code === 'INVALID_INPUT', badInput);

  const reg = await a.req('auth.register', { username, password, playerName: '  Alice  ' });
  const uid1 = reg.type === 'auth.ok' ? reg.payload.uid : 0;
  check(
    'register -> auth.ok with auto-increment uid & null saveData',
    reg.type === 'auth.ok' &&
      Number.isInteger(uid1) &&
      uid1 > 0 &&
      reg.payload.player.uid === uid1 &&
      reg.payload.player.name === 'Alice' &&
      reg.payload.player.saveData === null,
    reg,
  );

  // 在线全量初始化 + 增量 RPC 同步验证
  const synced = await a.req('player.sync', {
    saveData: { draws: 6, keys: ['1:24'], favorites: [], packs: { 'base:1': 5 }, level: { lv: 2, charge: 2, tints: [1, 1] }, chests: 0 },
  });
  check('player.sync -> player.synced', synced.type === 'player.synced' && synced.payload.updatedAt > 0, synced);

  const openRes = await a.req(
    'pack.open',
    {
      packKey: 'base:1',
      remainingPackCount: 4,
      currentPack: 'base:1',
      addedKeys: ['99:120'],
      cardWishesDelta: { '99:120': 12 },
      wishHistory: [12],
      draws: 7,
      drama: { left: [3], targets: [1], queue: [] },
      pity: { off: false, boost: 0.1 },
      pitySR: { off: false, boost: 0 },
      urPity: 1,
      level: { lv: 2, charge: 3, tints: [1, 1, 1] },
      chests: 0,
    },
    1,
  );
  check(
    'pack.open -> player.synced (incremental rev=2)',
    openRes.type === 'player.synced' && openRes.payload.action === 'pack.open' && openRes.payload.rev === 2,
    openRes,
  );

  const conflict = await a.req('card.favorite', { key: '99:120', favorite: true }, 0);
  check(
    'stale baseRev -> VERSION_CONFLICT with serverRev=2',
    conflict.type === 'error' &&
      conflict.payload.code === 'VERSION_CONFLICT' &&
      conflict.payload.serverRev === 2,
    conflict,
  );

  const favRes = await a.req('card.favorite', { key: '99:120', favorite: true }, 2);
  check(
    'card.favorite -> player.synced (incremental rev=3)',
    favRes.type === 'player.synced' && favRes.payload.action === 'card.favorite' && favRes.payload.rev === 3,
    favRes,
  );

  // 第二个账号注册：验证 uid 自增
  const a2 = await TestClient.open();
  await a2.next((m) => m.type === 'session.welcome');
  const reg2 = await a2.req('auth.register', { username: username2, password });
  check(
    'second register -> uid strictly increments (+1)',
    reg2.type === 'auth.ok' && reg2.payload.uid === uid1 + 1,
    reg2,
  );
  a2.close();

  const b = await TestClient.open();
  await b.next((m) => m.type === 'session.welcome');
  const dup = await b.req('auth.register', { username: username.toUpperCase(), password });
  check('duplicate register -> USERNAME_TAKEN', dup.type === 'error' && dup.payload.code === 'USERNAME_TAKEN', dup);

  const wrong = await b.req('auth.login', { username, password: 'wrongpass' });
  check('wrong password -> INVALID_CREDENTIALS', wrong.type === 'error' && wrong.payload.code === 'INVALID_CREDENTIALS', wrong);

  // 顶号登录：旧连接先下线存档，新连接登录读档应读到 draws=7
  const login = await b.req('auth.login', { username, password });
  check(
    'login -> auth.ok loads persisted saveData (draws=7)',
    login.type === 'auth.ok' &&
      login.payload.uid === uid1 &&
      login.payload.player.name === 'Alice' &&
      login.payload.player.saveData?.draws === 7,
    login,
  );

  const kicked = await a.next((m) => m.type === 'session.kicked');
  check('old session receives session.kicked', kicked.type === 'session.kicked');
  await sleep(200);
  check('old session closed with 4001', a.closeCode === 4001, a.closeCode);

  // 登出携带最新存档（draws=15），验证登出存档与恢复登录读档
  const out = await b.req('auth.logout', {
    saveData: { draws: 15, keys: ['1:24', '2:36'], level: { lv: 3, charge: 0, tints: [] } },
  });
  check('logout -> auth.loggedOut', out.type === 'auth.loggedOut', out);

  const regToken = reg.type === 'auth.ok' ? reg.payload.resumeToken : '';
  const loginToken = login.type === 'auth.ok' ? login.payload.resumeToken : '';
  const revoked = await b.req('auth.resume', { token: loginToken });
  check('resume with logged-out token -> INVALID_CREDENTIALS', revoked.type === 'error' && revoked.payload.code === 'INVALID_CREDENTIALS', revoked);

  const resumed = await b.req('auth.resume', { token: regToken });
  check(
    'resume with token -> loads updated saveData (draws=15)',
    resumed.type === 'auth.ok' &&
      resumed.payload.uid === uid1 &&
      resumed.payload.player.saveData?.draws === 15,
    resumed,
  );
  check(
    'resume rotates token',
    resumed.type === 'auth.ok' && !!resumed.payload.resumeToken && resumed.payload.resumeToken !== regToken,
  );

  // 模拟直接断线（关闭浏览器标签页）：发送同步后立即关闭连接，重连登录检查下线存档
  await b.req('player.sync', { saveData: { draws: 28, keys: ['1:24', '2:36', '3:48'] } });
  b.close();
  await sleep(250);

  const c = await TestClient.open();
  await c.next((m) => m.type === 'session.welcome');
  const relogin = await c.req('auth.login', { username, password });
  check(
    'disconnect offline save -> next login loads draws=28',
    relogin.type === 'auth.ok' && relogin.payload.player.saveData?.draws === 28,
    relogin,
  );
  c.close();

  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
