# 服务器与网络通信模块详解（`server/` · `src/net/`）

本项目采用「客户端 + WebSocket 游戏服务器 + MongoDB」架构，同时保留离线单机模式。本文档描述服务器模块结构、自增 `uid` 账号体系以及在线读档/下线存档机制。

> 当前架构：
> - **单机模式**：与纯前端版本完全一致，读写浏览器本地 `localStorage`；
> - **在线模式**：注册时由 MongoDB `counters` 集合原子生成持久化自增 `uid`，服务器以 `uid` 唯一索引玩家；登录/恢复会话时从 MongoDB `players` 集合读档，下线（断线 / 登出 / 顶号 / 关服）时自动将最新进度写回 MongoDB。

---

## 一、目录结构

```text
server/
├── index.ts                  # 入口：加载账号库、创建 HTTP + WebSocket 服务、注册路由、心跳与优雅关闭
├── config.ts                 # 运行配置（端口、WS 路径、数据目录、心跳、限流等，均可用环境变量覆盖）
├── logger.ts                 # 带作用域前缀的简易日志器（LOG_LEVEL 控制）
├── protocol.ts               # Client <-> Server 消息协议（类型定义 + 客户端消息解析），前后端共享
├── session.ts                # Session（一个连接一个会话）与 SessionManager（会话表 + 账号单点登录绑定）
├── router.ts                 # 消息路由：按 type 分发、鉴权（requireAuth）、统一异常处理
├── handlers/
│   ├── session.ts            # session.ping 心跳
│   └── auth.ts               # auth.register / auth.login / auth.logout
├── account/
│   ├── accountStore.ts       # 账号仓库：JSON 文件持久化（原子写入），内存索引
│   ├── accountService.ts     # 账号业务：输入校验、注册、登录
│   └── password.ts           # scrypt 密码哈希与常数时间校验
├── player/
│   └── player.ts             # Player 运行时对象（阶段一：仅 name）
├── scripts/
│   └── smokeTest.ts          # 端到端冒烟测试
├── data/                     # 运行时数据目录（accounts.json，已加入 .gitignore）
└── tsconfig.json             # 服务器独立 TS 配置（NodeNext 模块，输出 dist-server/）

src/net/
└── gameClient.ts             # 浏览器端 WebSocket 客户端（请求-响应配对、事件订阅、登录/注册封装）
```

---

## 二、整体流程

```mermaid
sequenceDiagram
    participant C as Client (GameClient)
    participant S as Server (index.ts)
    participant SM as SessionManager
    participant A as AccountService/Store

    C->>S: WebSocket 连接 /ws
    S->>SM: create(socket) → Session(state=connected)
    S-->>C: session.welcome { sessionId }
    C->>S: auth.register / auth.login { username, password }
    S->>A: 校验 → 哈希/验证密码 → 创建或读取账号
    A-->>S: AccountRecord
    S->>S: Player.fromAccount(account)
    S->>SM: bindPlayer(session, player)（同账号旧会话被顶下线）
    S-->>C: auth.ok { sessionId, username, player }
    C->>S: auth.logout
    S->>SM: unbindPlayer(session)（连接与 Session 保留）
    S-->>C: auth.loggedOut
```

### Session 状态机

```mermaid
stateDiagram-v2
    [*] --> connected: WebSocket 建立
    connected --> authenticated: 登录/注册成功（绑定 Player）
    authenticated --> connected: auth.logout / 被同账号顶下线
    connected --> closed: 断开 / 未登录超时 / 心跳超时
    authenticated --> closed: 断开 / 心跳超时
    closed --> [*]
```

- **一个连接 = 一个 Session**，连接建立即创建，断开即销毁。
- **同账号单点登录**：`SessionManager.byAccount` 维护 `accountId → Session`；新会话登录时，旧会话收到 `session.kicked` 并以关闭码 `4001` 断开。
- **未登录超时**：连接后 `AUTH_TIMEOUT_MS`（默认 5 分钟）内未登录则以 `4002` 断开。
- **心跳**：协议层每 `WS_HEARTBEAT_MS`（默认 30s）发送 ping，一个周期内未收到 pong 即 terminate；另提供应用层 `session.ping` 用于测延迟。
- **消息串行**：同一 Session 的消息按到达顺序串行处理，避免并发竞态。

---

## 三、通信协议（`server/protocol.ts`）

所有消息为 JSON 文本帧，统一信封：

```ts
{ type: string; reqId?: string; payload: object }
```

客户端请求可带 `reqId`，服务端对应响应（含 `error`）原样回传；服务端主动推送（`session.welcome`、`session.kicked`）不含 `reqId`。

### Client → Server

| type | payload | 需登录 | 说明 |
| :--- | :--- | :---: | :--- |
| `session.ping` | `{ clientTime }` | 否 | 应用层心跳 |
| `auth.register` | `{ username, password, playerName? }` | 否 | 注册并创建 Player；`playerName` 缺省为用户名 |
| `auth.login` | `{ username, password }` | 否 | 登录并加载 Player |
| `auth.logout` | `{}` | 是 | 解绑 Player，保留连接 |

### Server → Client

| type | payload | 说明 |
| :--- | :--- | :--- |
| `session.welcome` | `{ sessionId, serverTime }` | 连接建立后立即推送 |
| `session.pong` | `{ clientTime, serverTime }` | 心跳响应 |
| `session.kicked` | `{ reason }` | 同账号在其他连接登录 |
| `auth.ok` | `{ sessionId, username, player: { name } }` | 登录/注册成功 |
| `auth.loggedOut` | `{ sessionId }` | 登出成功 |
| `error` | `{ code, message }` | 统一错误 |

### 错误码

| code | 含义 |
| :--- | :--- |
| `BAD_MESSAGE` | 非 JSON / 二进制帧 / 信封格式错误 |
| `UNKNOWN_TYPE` | 未知消息类型 |
| `INVALID_INPUT` | 参数校验失败（或同会话已有进行中的认证请求） |
| `USERNAME_TAKEN` | 用户名已存在（大小写不敏感） |
| `INVALID_CREDENTIALS` | 用户名或密码错误（不区分两者，防止账号枚举） |
| `UNAUTHORIZED` | 需要登录 |
| `RATE_LIMITED` | 登录/注册失败次数过多 |
| `INTERNAL_ERROR` | 服务器内部错误 |

### WebSocket 关闭码

| code | 含义 |
| :--- | :--- |
| `4001` | 被同账号顶下线 |
| `4002` | 未登录超时 |
| `4003` | 服务器关闭 |

---

## 四、账号与 Player

### 账号规则（`accountService.ts`）
- 用户名：`^[A-Za-z0-9_]{3,20}$`，唯一性按小写比较，存储保留原始大小写。
- 密码：6–64 字符。
- 玩家名：去除控制字符与首尾空白，最多 16 个字符（按 Unicode 码点）。

### 安全措施
- 密码使用 `scrypt (N=16384, r=8, p=1)` + 16 字节随机盐，格式 `scrypt$N$r$p$salt$hash`；校验使用 `timingSafeEqual`。
- 用户名不存在时仍执行一次等价哈希运算，避免时延侧信道。
- 每个 Session 在 `AUTH_FAILURE_WINDOW_MS`（默认 60s）内失败 `AUTH_MAX_FAILURES`（默认 5）次后返回 `RATE_LIMITED`。
- 单条消息最大 `WS_MAX_PAYLOAD`（默认 16KB）。

### 持久化（`accountStore.ts`）
- 文件：`<DATA_DIR>/accounts.json`，结构 `{ version: 1, accounts: AccountRecord[] }`。
- `AccountRecord`：`id`(UUID) / `username` / `passwordHash` / `playerName` / `createdAt` / `lastLoginAt`。
- 启动时全量载入内存；写入串行并合并，采用「写 `.tmp` → `rename`」原子替换。
- 方法签名（`load / findByUsername / findById / create / update / flush`）与存储介质无关，后续可替换为数据库实现。

### Player（`player/player.ts`）
- `Player { accountId, name }`，由 `Player.fromAccount(account)` 创建/加载，`toDTO()` 输出给客户端。
- 阶段一 Player 数据全部来自账号记录；后续阶段将在此迁入存档状态。

---

## 五、客户端连接器（`src/net/gameClient.ts`）

```ts
import { GameClient } from './net/gameClient';

const client = new GameClient();           // 默认同源 ws(s)://<host>/ws
await client.connect();                    // 等待 session.welcome
const { player } = await client.register('alice', 'secret123', 'Alice');
// 或 await client.login('alice', 'secret123');
client.on('session.kicked', ({ reason }) => console.warn(reason));
const rtt = await client.ping();
await client.logout();
```

- 自动生成 `reqId` 并配对响应，`error` 响应以 `GameClientError(code, message)` reject；超时（默认 10s）或断线分别以 `TIMEOUT` / `DISCONNECTED` reject。
- 协议类型直接 `import type` 自 `server/protocol.ts`，前后端共享同一份定义。
- 开发环境下 Vite 将 `/ws` 代理到 `ws://localhost:8787`（可用 `GAME_SERVER_PORT` 修改）。

---

## 六、运行与配置

```powershell
npm run server:dev        # tsx watch 热重载启动（默认 ws://0.0.0.0:8787/ws）
npm run server:start      # 直接启动
npm run server:typecheck  # 服务器类型检查
npm run server:build      # 编译到 dist-server/（运行：node dist-server/index.js）
npm run server:smoke      # 冒烟测试（需服务器已启动，SERVER_URL 可覆盖地址）
```

健康检查：`GET http://localhost:8787/health` → `{ ok, sessions, players, accounts }`

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PORT` | `8787` | 监听端口 |
| `WS_PATH` | `/ws` | WebSocket 路径 |
| `MONGO_URI` | `mongodb://127.0.0.1:27017` | MongoDB 连接地址 |
| `MONGO_DB_NAME` | `card_game` | MongoDB 数据库名称 |
| `UID_START` | `10001` | 玩家持久化自增 `uid` 起始值 |
| `WS_MAX_PAYLOAD` | `2097152` | 单条消息最大字节（默认 2MB） |
| `WS_HEARTBEAT_MS` | `30000` | 协议心跳间隔 |
| `AUTH_TIMEOUT_MS` | `300000` | 未登录超时 |
| `AUTH_MAX_FAILURES` | `5` | 窗口内最大认证失败次数 |
| `AUTH_FAILURE_WINDOW_MS` | `60000` | 失败计数窗口 |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |

---

## 七、扩展指南与后续迁移计划

**新增一条消息：**
1. 在 `protocol.ts` 的 `ClientPayloadMap` / `ServerPayloadMap` 中加入类型；
2. 在 `handlers/` 下实现 `Handler<'xxx'>`；
3. 在 `index.ts` 的路由表中注册（`RouteTable` 类型会强制要求每个客户端消息都有处理器）。

**后续阶段（建议）：**
- 阶段二：Player 存档上云——新增 `PlayerStore`，将 `src/core/save.ts` 的存档结构迁入服务器，支持本地存档首次上传合并。
- 阶段三：抽卡/开包等核心逻辑由服务器权威执行（复用 `src/core/` 中可无头运行的模块），客户端仅负责渲染。
- 阶段四：客户端 UI 接入登录界面、断线重连与会话恢复（resume token）。
