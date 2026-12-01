/**
 * 端到端冒烟测试：需先启动服务器（npm run server:dev），再执行 npm run server:smoke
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

  req<K extends ClientMessageType>(type: K, payload: ClientPayloadMap[K]): Promise<ServerEnvelope> {
    const reqId = `t${++this.seq}`;
    this.ws.send(JSON.stringify({ type, reqId, payload }));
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
  const username = `smoke_${Date.now().toString(36)}`;
  const password = 'secret123';
  console.log(`smoke test against ${url} (user ${username})`);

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
  check(
    'register -> auth.ok with player',
    reg.type === 'auth.ok' && reg.payload.player.name === 'Alice' && reg.payload.username === username,
    reg,
  );

  const b = await TestClient.open();
  await b.next((m) => m.type === 'session.welcome');
  const dup = await b.req('auth.register', { username: username.toUpperCase(), password });
  check('duplicate register -> USERNAME_TAKEN', dup.type === 'error' && dup.payload.code === 'USERNAME_TAKEN', dup);

  const wrong = await b.req('auth.login', { username, password: 'wrongpass' });
  check('wrong password -> INVALID_CREDENTIALS', wrong.type === 'error' && wrong.payload.code === 'INVALID_CREDENTIALS', wrong);

  const login = await b.req('auth.login', { username, password });
  check('login -> auth.ok loads player', login.type === 'auth.ok' && login.payload.player.name === 'Alice', login);

  const kicked = await a.next((m) => m.type === 'session.kicked');
  check('old session receives session.kicked', kicked.type === 'session.kicked');
  await sleep(200);
  check('old session closed with 4001', a.closeCode === 4001, a.closeCode);

  const out = await b.req('auth.logout', {});
  check('logout -> auth.loggedOut', out.type === 'auth.loggedOut', out);
  const pong2 = await b.req('session.ping', { clientTime: 1 });
  check('session survives logout', pong2.type === 'session.pong');

  // 免密凭证：注册时签发的凭证可恢复登录，使用后轮换，登出后吊销
  const regToken = reg.type === 'auth.ok' ? reg.payload.resumeToken : '';
  const loginToken = login.type === 'auth.ok' ? login.payload.resumeToken : '';
  const revoked = await b.req('auth.resume', { token: loginToken });
  check('resume with logged-out token -> INVALID_CREDENTIALS', revoked.type === 'error' && revoked.payload.code === 'INVALID_CREDENTIALS', revoked);
  const resumed = await b.req('auth.resume', { token: regToken });
  check('resume with token -> auth.ok', resumed.type === 'auth.ok' && resumed.payload.player.name === 'Alice', resumed);
  check(
    'resume rotates token',
    resumed.type === 'auth.ok' && !!resumed.payload.resumeToken && resumed.payload.resumeToken !== regToken,
  );
  const c = await TestClient.open();
  await c.next((m) => m.type === 'session.welcome');
  const reused = await c.req('auth.resume', { token: regToken });
  check('reused token -> INVALID_CREDENTIALS', reused.type === 'error' && reused.payload.code === 'INVALID_CREDENTIALS', reused);
  const forged = await c.req('auth.resume', { token: 'garbage' });
  check('forged token -> INVALID_CREDENTIALS', forged.type === 'error' && forged.payload.code === 'INVALID_CREDENTIALS', forged);
  c.close();

  const unknown = await b.req('nope' as ClientMessageType, {} as never);
  check('unknown type -> UNKNOWN_TYPE', unknown.type === 'error' && unknown.payload.code === 'UNKNOWN_TYPE', unknown);

  b.close();
  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
