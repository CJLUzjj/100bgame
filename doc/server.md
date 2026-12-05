# 服务器与网络通信模块详解（`server/` · `src/net/`）

本项目采用「客户端 + WebSocket 游戏服务器 + MongoDB」架构，同时保留离线单机模式。本文档描述服务器模块结构、自增 `uid` 账号体系以及在线读档/下线存档机制。

> 当前架构：
> - **单机模式**：与纯前端版本完全一致，读写浏览器本地 `localStorage`；
> - **在线模式（P0/P1 服务端权威）**：注册时由 MongoDB `counters` 集合原子生成持久化自增 `uid`，登录/恢复会话时从 MongoDB `players` 集合读档；**抽卡、开包、保底、宝箱、市场刷新/领取、奖杯解锁、礼物赠送/领取以及 PvP 防守阵容校验与 Cost 重算均由服务端权威执行**，禁止客户端全量 `saveData` 覆盖；下线（断线 / 登出 / 顶号 / 关服）时自动将最新进度写回 MongoDB。
> - **GM 运维后台**：内置 `8864` 端口 HTTP 管理后台，支持登录公告配置、按用户名/角色名查询 UID 以及指定玩家下榜。

---

## 一、目录结构

```text
server/
├── hotEntry.ts               # 可热更新业务层入口（路由表、handlers、stores、GM 服务挂载）
├── index.ts                  # 入口：连接 MongoDB、创建 HTTP + WebSocket 服务、热更接口、心跳与优雅关闭
├── config.json               # 服务端默认配置文件（MongoDB IP/端口、库名、监听端口、心跳、限流等）
├── config.ts                 # 配置加载器（优先级：环境变量 > server/config.json > 内置默认值）
├── logger.ts                 # 带作用域前缀的简易日志器（由 logLevel / LOG_LEVEL 控制）
├── protocol.ts               # Client <-> Server 消息协议（类型定义 + 客户端消息解析），前后端共享
├── session.ts                # Session（一连接一会话）与 SessionManager（在线会话表 + uid 单点登录绑定）
├── router.ts                 # 消息路由：按 type 分发、鉴权（requireAuth）、版本号校验（checkRev）、统一异常处理
├── db/
│   └── mongo.ts              # MongoDB 连接管理、索引初始化与 counters 自增 uid 生成器
├── game/
│   └── authority.ts          # 服务端权威核心引擎（复用 src/core/*：抽卡、开包、保底、宝箱、市场、奖杯、Cost）
├── gm/
│   ├── gmStore.ts            # GM 数据仓库（登录公告读写、按名查 UID、竞技场/爬塔下榜）
│   └── gmServer.ts           # 8864 端口 GM HTTP 管理后台（密码鉴权 + 单页控制台）
├── handlers/
│   ├── session.ts            # session.ping 心跳
│   ├── auth.ts               # auth.register / auth.login / auth.resume / auth.logout（下发登录公告）
│   ├── player.ts             # player.sync（只读拉取/初始化）、pack.*、chest.open、market.*、trophy.*、偏好增量
│   ├── gift.ts               # gift.send / gift.lookup / gift.claim / gift.list
│   ├── pvp.ts                # pvp.state / pvp.defense.save / pvp.match / pvp.opponent / pvp.report / tower.leaderboard
│   └── social.ts             # social.* 好友与展柜查询
├── account/
│   ├── accountStore.ts       # 基于 MongoDB `accounts` 集合的账号仓库
│   ├── accountService.ts     # 账号业务：输入校验、注册、登录、resumeToken 签发/恢复/吊销
│   └── password.ts           # scrypt 密码哈希、常数时间校验与防时延枚举
├── player/
│   ├── player.ts             # Player 运行时对象（uid、name、saveData、rev、dirty、updatedAt）
│   └── playerStore.ts        # 在线玩家索引表（uid -> Player）与 MongoDB `players` 读档/串行写盘
├── gift/                     # 卡片赠送暂存与 1 小时超时退回调度
├── pvp/                      # 异步 PvP 竞技场档案、榜单与战报存储
├── social/                   # 好友关系与全服 UR 欧皇播报存储
├── scripts/
│   └── smokeTest.ts          # 端到端冒烟测试
└── tsconfig.json             # 服务器独立 TS 配置（NodeNext 模块，输出 dist-server/）

src/net/
└── gameClient.ts             # 浏览器端 WebSocket 客户端（请求-响应配对、认证、存档同步与断线事件）

src/ui/
└── auth.ts                   # 登录/注册/单机入口界面、免密恢复、断线重连与云存档同步调度
```

---

## 二、整体流程

```mermaid
sequenceDiagram
    participant C as Client (GameClient)
    participant S as Server (index.ts)
    participant SM as SessionManager
    participant A as AccountService/Store
    participant P as PlayerStore
    participant DB as MongoDB

    C->>S: WebSocket 连接 /ws
    S->>SM: create(socket) → Session(state=connected)
    S-->>C: session.welcome { sessionId, serverTime }

    C->>S: auth.register / auth.login / auth.resume
    S->>A: 校验参数 / 密码 / resumeToken（注册时分配自增 uid）
    A->>DB: 读写 counters / accounts 集合
    A-->>S: AccountRecord
    S->>SM: kickByUid(uid)（若同 uid 已在线则顶号并先落盘旧存档）
    S->>P: createForAccount / loadForAccount(account)
    P->>DB: 按 uid 初始化或读取 players 集合存档
    P-->>S: Player
    S->>A: issueToken(uid) 签发新 resumeToken
    S->>SM: bindPlayer(session, player) & players.bindOnline(player)
    S-->>C: auth.ok { sessionId, uid, username, player, resumeToken }

    loop 在线游戏期间
        C->>S: player.sync { saveData }
        S->>S: 更新内存中 Player.saveData (dirty=true)
        S-->>C: player.synced { updatedAt }
    end

    alt 主动登出 (auth.logout)
        C->>S: auth.logout { saveData? }
        S->>SM: unbindPlayer(session)（连接保留）
        S->>P: saveOnOffline(player) → 写入 MongoDB players
        S->>A: revokeToken(resumeToken)
        S-->>C: auth.loggedOut { sessionId }
    else 断线 / 被顶号 / 服务器关闭
        S->>P: saveOnOffline(player) / flushAll() → 写入 MongoDB players
    end
```

### Session 状态机

```mermaid
stateDiagram-v2
    [*] --> connected: WebSocket 建立
    connected --> authenticated: register / login / resume 成功（绑定 Player）
    authenticated --> connected: auth.logout / 切换账号
    connected --> closed: 断开 / 未登录超时(4002) / 心跳超时 / 关服(4003)
    authenticated --> closed: 断开 / 被同 uid 顶号(4001) / 心跳超时 / 关服(4003)
    closed --> [*]
```

- **一个连接 = 一个 Session**，连接建立即创建，断开即销毁。
- **同账号单点登录**：`SessionManager.byUid` 维护 `uid → Session`；新会话登录时，旧会话收到 `session.kicked` 并以关闭码 `4001` 断开，同时服务端先完成旧会话的下线存档，再让新会话读档，确保读到最新进度。
- **未登录超时**：连接后 `AUTH_TIMEOUT_MS`（默认 5 分钟）内未登录则以 `4002` 断开。
- **心跳**：协议层每 `WS_HEARTBEAT_MS`（默认 30s）发送 ping，一个周期内未收到 pong 即 terminate；另提供应用层 `session.ping` 用于测延迟。
- **消息串行**：同一 Session 的消息与 `close` 事件通过 Promise 链按到达顺序串行处理，避免并发竞态（保证页面关闭前发送的最后一条 `player.sync` 在断线存档之前消费）。

---

## 三、通信协议（`server/protocol.ts`）

所有消息为 JSON 文本帧，统一信封：

```ts
{ type: string; reqId?: string; payload: object }
```

客户端请求可带 `reqId`，服务端对应响应（含 `error`）原样回传；服务端主动推送（`session.welcome`、`session.kicked`）及无须等待回报的即时存档帧不含 `reqId`。

### Client → Server

| type | payload | 需登录 | 说明 |
| :--- | :--- | :---: | :--- |
| `session.ping` | `{ clientTime }` | 否 | 应用层心跳 |
| `auth.register` | `{ username, password, playerName? }` | 否 | 注册新账号、分配自增 `uid` 并初始化 `Player`；`playerName` 缺省为用户名 |
| `auth.login` | `{ username, password }` | 否 | 登录已有账号并按 `uid` 从 MongoDB 读取云端存档 |
| `auth.resume` | `{ token }` | 否 | 使用 `resumeToken` 免密恢复登录（消费旧凭证并轮换签发新凭证） |
| `auth.logout` | `{}` | 是 | 服务端将当前权威存档落盘 MongoDB、吊销当前凭证并解绑 `Player`（不接受客户端全量覆盖） |
| `player.sync` | `{ initSettings? }` | 是 | 拉取服务端最新权威存档（新号自动服务端初始化，断线对齐返回 `player.sync.ok`） |
| `pack.prepare` | `{ packKey, name? }` | 是 | 服务端生成/恢复待开卡包，返回 `pack.prepare.ok` |
| `pack.open` | `{ packKey, count?, name? }` | 是 | 服务端权威抽卡、扣包、保底、经验宝箱、奖杯与全服 UR 播报，返回 `pack.open.ok` |
| `pack.select` | `{ currentPack }` | 是 | 切换当前卡包（自动暂存旧 `pending`），返回 `pack.select.ok` |
| `chest.open` | `{ count? }` | 是 | 服务端扣减宝箱并随机发放卡包，返回 `chest.open.ok` |
| `market.restock` | `{}` | 是 | 按服务器时间刷新 15 分钟市场货架，返回 `market.restock.ok` |
| `market.claim` | `{ kind, offerIndex? }` | 是 | 校验等级/冷却/槽位后发放市场卡包并递增 `market` 计数，返回 `market.claim.ok` |
| `trophy.unlock` / `trophy.bump` | `{}` / `{ field: 'shares' }` | 是 | 服务端结算奖杯解锁与白名单计数递增 |
| `gift.send` / `gift.lookup` / `gift.claim` / `gift.list` | 礼物码/卡片键 | 是 | 服务端原子暂存、预览、抢占领取（服务端结算经验宝箱）与记录查询 |
| `pvp.defense.save` | `{ defenseLineup }` | 是 | 服务端校验持卡并重算 `totalCost` 后更新竞技场防守阵 |
| `card.favorite` / `settings.*` / `pvp.save` | 偏好字段 | 是 | 轻量偏好增量同步（携带 `baseRev` 校验，返回 `player.synced`） |

### Server → Client

| type | payload | 说明 |
| :--- | :--- | :--- |
| `session.welcome` | `{ sessionId, serverTime }` | 连接建立后立即推送 |
| `session.pong` | `{ clientTime, serverTime }` | 心跳响应 |
| `session.kicked` | `{ reason }` | 同 `uid` 在其他连接登录，旧连接被顶下线 |
| `auth.ok` | `{ sessionId, uid, username, player, resumeToken, announcement? }` | 注册 / 登录 / 恢复成功，附带云端存档、新凭证及当前生效的登录公告 |
| `auth.loggedOut` | `{ sessionId }` | 登出成功（已完成下线存档） |
| `player.synced` | `{ updatedAt }` | 存档已更新至服务器内存 |
| `error` | `{ code, message }` | 统一错误 |

### 错误码

| code | 含义 |
| :--- | :--- |
| `BAD_MESSAGE` | 非 JSON / 二进制帧 / 信封格式错误 |
| `UNKNOWN_TYPE` | 未知消息类型 |
| `INVALID_INPUT` | 参数校验失败（或同会话已有进行中的认证请求 / 非法 `saveData` 对象） |
| `USERNAME_TAKEN` | 用户名已存在（大小写不敏感） |
| `INVALID_CREDENTIALS` | 用户名、密码或 `resumeToken` 无效（登录失败不区分用户名不存在或密码错误） |
| `UNAUTHORIZED` | 需要登录 |
| `RATE_LIMITED` | 登录/注册/恢复失败次数过多 |
| `INTERNAL_ERROR` | 服务器内部错误 |

### WebSocket 关闭码

| code | 含义 |
| :--- | :--- |
| `4001` | 被同账号顶下线 |
| `4002` | 未登录超时 |
| `4003` | 服务器关闭 |

---

## 四、账号、Player 与持久化

### 账号规则（`accountService.ts`）
- 用户名：`^[A-Za-z0-9_]{3,20}$`，唯一性按小写（`usernameLower`）索引比较，存储保留原始大小写。
- 密码：6–64 字符。
- 玩家名：去除控制字符与首尾空白，最多 16 个字符（按 Unicode 码点）。

### 安全措施
- **密码哈希（`password.ts`）**：使用 `scrypt (N=16384, r=8, p=1)` + 16 字节随机盐，格式 `scrypt$N$r$p$salt$hash`；校验采用 `timingSafeEqual`。
- **防时延侧信道**：用户名不存在时仍通过 `burnPasswordCheck` 执行一次等价开销的哈希运算，防止通过耗时枚举用户名。
- **免密凭证轮换（`resumeToken`）**：格式 `<uid>.<32字节 base64url 随机串>`，数据库仅存 SHA-256 哈希，默认有效期 30 天，每个账号最多保留 5 条（支持多设备）；每次 `auth.resume` 成功后会吊销旧凭证并签发新凭证，`auth.logout` 时主动吊销本会话凭证。
- **认证限流与并发保护**：每个 Session 在 `AUTH_FAILURE_WINDOW_MS`（默认 60s）内失败 `AUTH_MAX_FAILURES`（默认 5）次后返回 `RATE_LIMITED`；同一会话同时仅允许一个认证请求在途（`authInFlight`）。
- **基础载荷防护**：单条消息最大 `WS_MAX_PAYLOAD`（默认 2MB，支持携带完整卡牌存档）；`player.sync` 与 `auth.logout` 对 `saveData` 做基础对象校验，拒绝顶层以 `$` 开头的非法键。

### MongoDB 存储结构（`db/mongo.ts` · `accountStore.ts` · `playerStore.ts`）
服务端启动时自动连接 MongoDB 并创建唯一索引，包含三个集合：

- **`counters`**：`{ _id: "player_uid", seq: number }`
  - 首次启动时以 `UID_START - 1`（默认 `10000`）初始化（`$setOnInsert`，重启不会重置）；注册时通过 `findOneAndUpdate($inc: { seq: 1 })` 原子分配全局唯一自增 `uid`。
- **`accounts`**：`{ uid, username, usernameLower, passwordHash, playerName, createdAt, lastLoginAt, resumeTokens[] }`
  - 在 `uid` 与 `usernameLower` 上建立唯一索引。
- **`players`**：`{ uid, name, saveData, createdAt, updatedAt }`
  - 在 `uid` 上建立唯一索引；`saveData` 保存完整客户端存档对象（新注册尚未同步时为 `null`）。

### Player 运行时与云存档策略（`player/player.ts` · `player/playerStore.ts`）
- `Player` 持有 `{ uid, name, saveData, updatedAt, dirty }`，由 `PlayerStore.onlineByUid` 按 `uid` 索引所有在线玩家。
- **登录读档 → 在线写内存 → 下线写盘**：
  - 在线期间 `player.sync` 仅更新服务器内存中的 `Player.saveData` 并标记 `dirty = true`，避免高频数据库写入；
  - 玩家在**主动登出、连接断开、被同账号顶下线、服务器优雅关服（`flushAll`）**时自动将内存快照持久化到 MongoDB `players` 集合。
- **按 `uid` 串行化读写（`writeChains`）**：`PlayerStore` 为每个 `uid` 维护异步写入链，下一次 `loadForAccount` / `createForAccount` 会先等待该 `uid` 未完成的写盘任务，避免页面快速刷新或顶号重连时读到旧存档。

---

## 五、客户端连接器与前端接入（`src/net/gameClient.ts` · `src/ui/auth.ts`）

### `GameClient` 接口示例

```ts
import { GameClient } from './net/gameClient';

const client = new GameClient();           // 默认同源 ws(s)://<host>/ws
await client.connect();                    // 等待 session.welcome
const { uid, player, resumeToken } = await client.register('alice', 'secret123', 'Alice');
// 或 await client.login('alice', 'secret123');
// 或 await client.resume(savedToken);
client.on('session.kicked', ({ reason }) => console.warn(reason));
client.onClose((code) => console.log('closed:', code));
await client.syncSave(currentSaveObject);  // 在线同步存档到服务器内存
client.flushSaveImmediate(currentSaveObject); // 页面关闭前无等待投递最后状态
const rtt = await client.ping();
await client.logout(currentSaveObject);
```

- 自动生成 `reqId` 并配对响应，`error` 响应以 `GameClientError(code, message)` reject；超时（默认 10s）或断线分别以 `TIMEOUT` / `DISCONNECTED` reject。
- 协议类型直接 `import type` 自 `server/protocol.ts`，前后端共享同一份定义。
- 开发环境下 Vite 将 `/ws` 代理到 `ws://localhost:8787`（可用 `GAME_SERVER_PORT` 修改）。

### 前端集成（`src/ui/auth.ts` · `src/core/save.ts`）
- **双模式隔离**：`src/core/save.ts` 区分 `playMode: 'offline' | 'online'`。单机模式读写浏览器 `localStorage`；在线模式切换为服务端云存档（`switchToOnlineSave`），不会覆盖本地单机存档。
- **在线存档同步**：`storeSave()` 在在线模式下触发 150ms 防抖的 `player.sync`；页面 `pagehide` / `beforeunload` 或切至后台（`visibilitychange`）时通过 `flushSaveImmediate` 立即发送最新存档帧，配合服务端断线串行队列落盘。
- **自动恢复与重连**：本地保存 `resumeToken`（`localStorage` 键 `archive-auth-token`），刷新后自动执行 `auth.resume`；非主动断线/非顶号断开时按指数退避自动重连，重连后若有未同步变更会自动补发最新存档。

---

## 六、运行与配置

> 在线联调与运行服务器前，需确保本地或远端 **MongoDB** 实例已启动（默认连接 `mongodb://127.0.0.1:27017`）。

```bash
npm run server:dev        # tsx watch 热重载启动（默认 ws://0.0.0.0:8787/ws）
npm run server:start      # 直接启动
npm run server:typecheck  # 服务器类型检查
npm run server:build      # 编译到 dist-server/（运行：node dist-server/index.js）
npm run server:smoke      # 端到端冒烟测试（需 MongoDB 与服务器均已启动，SERVER_URL 可覆盖地址）
```

健康检查：`GET http://localhost:8787/health` → `{ ok, sessions, players, accounts }`

服务端默认加载 [`server/config.json`](../server/config.json)（已预设连接本机 `127.0.0.1:27017`），配置优先级为：**环境变量 > 配置文件 > 内置默认值**。

| 环境变量 | 对应 `config.json` 字段 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `SERVER_CONFIG` | - | `server/config.json` | 自定义配置文件路径 |
| `HOST` | `host` | `0.0.0.0` | 监听地址 |
| `PORT` | `port` | `8787` | 监听端口 |
| `WS_PATH` | `wsPath` | `/ws` | WebSocket 路径 |
| `MONGO_HOST` | `mongo.host` | `127.0.0.1` | MongoDB 主机 IP / 域名 |
| `MONGO_PORT` | `mongo.port` | `27017` | MongoDB 端口 |
| `MONGO_URI` | `mongo.uri` | 自动拼接 `mongodb://127.0.0.1:27017` | 完整 MongoDB 连接串（设置时优先于 `host`/`port`） |
| `MONGO_DB_NAME` | `mongo.dbName` | `card_game` | MongoDB 数据库名称 |
| `UID_START` | `uidStart` | `10001` | 玩家持久化自增 `uid` 起始值（仅首次初始化计数器生效） |
| `DATA_DIR` | `dataDir` | `server/data` | 兼容保留的本地数据目录配置（当前存储已迁至 MongoDB） |
| `WS_MAX_PAYLOAD` | `maxPayloadBytes` | `2097152` | 单条消息最大字节（默认 2MB） |
| `WS_HEARTBEAT_MS` | `heartbeatIntervalMs` | `30000` | 协议心跳间隔（ms） |
| `AUTH_TIMEOUT_MS` | `unauthenticatedTimeoutMs` | `300000` | 未登录超时时间（ms） |
| `AUTH_MAX_FAILURES` | `authMaxFailures` | `5` | 窗口内最大认证失败次数 |
| `AUTH_FAILURE_WINDOW_MS` | `authFailureWindowMs` | `60000` | 失败计数滑动窗口（ms） |
| `LOG_LEVEL` | `logLevel` | `info` | 日志级别（`debug` / `info` / `warn` / `error`） |

---

## 七、扩展指南与后续演进计划

**新增一条消息：**
1. 在 `server/protocol.ts` 的 `ClientPayloadMap` / `ServerPayloadMap` 中加入类型；
2. 在 `server/handlers/` 下实现 `Handler<'xxx'>`；
3. 在 `server/index.ts` 的路由表中注册（`RouteTable` 类型会在编译期强制要求每个客户端消息都有处理器）。

**当前已完成与后续演进方向：**
- ✅ 阶段一：WebSocket 会话框架、账号安全体系（`scrypt`、限流、单点登录顶号、`resumeToken` 轮换）。
- ✅ 阶段二：MongoDB 持久化、自增 `uid`、云端存档（登录读档 / 在线同步 / 下线落盘）与前端登录/重连/双模式接入。
- ✅ 阶段三（P0/P1 服务端权威化）：
  - 禁用 `player.sync` / `auth.logout` 全量存档覆盖，封堵 `gift.claim` 等级/宝箱与 `pvp.defense.save` 持卡/Cost 注入；
  - 抽取并复用 `src/core/` 无头核心逻辑至 `server/game/authority.ts`，完成 `pack.*`、`chest.open`、`market.*`、`trophy.*` 服务端权威化；
  - 前端 `src/ui/auth.ts` 引入统一 `rev` 串行队列（`enqueueRevOp`）与 `VERSION_CONFLICT` 自动拉取重试机制，消除并发版本号冲突；
  - 前端 `src/ui/app.ts` 实现**不可撤回撕包与并发 RPC**：刚撕开即发送 `pack.open` 请求，动画结束前已回包则无缝出卡，未回包则展示 `.pack-rpc-loading` 旋转指示器等待回包。
- ✅ 阶段四（运维与 GM 后台）：登录公告弹窗、指定玩家排行榜下榜与 `8864` 端口 GM 管理后台。
- 🔜 **后续演进方向（P2）**：异步 PvP 战斗（`pvp.report`）改为服务端按种子模拟重放结算；增加定时脏数据落盘。

---

## 八、全服公告与 GM 管理后台（`8864` 端口）

1. **全服登录公告**：
   - 公告配置持久化于 MongoDB `gm_config` 集合（`_id: 'announcement'`）。
   - 玩家每次通过 `auth.login` / `auth.register` / `auth.resume` 主动进入游戏时，服务端在 `auth.ok` 中下发当前启用的公告，前端在主界面弹出公告窗（后台静默断线重连不重复弹窗）。
2. **GM Web 管理后台（`server/gm/gmServer.ts`）**：
   - 通过 `hotEntry.ts` 中的 `globalThis` 单例挂载 HTTP 服务，监听 **`0.0.0.0:8864`**（支持进程内热更新无缝替换请求处理器）。
   - 使用密码登录（环境变量 `GM_PASSWORD`，默认 `zjjammjjp`，`timingSafeEqual` 校验 + `HttpOnly` Cookie 会话）。
   - 提供功能：
     - **公告配置**：开启/关闭公告、编辑标题与多行正文并即时生效；
     - **按名查 UID**：支持按账号名或游戏角色名模糊查询玩家 UID 与当前榜单状态；
     - **玩家下榜工具**：按 UID 清除指定玩家的**竞技场排行榜**（删除 `arena_profiles` 并重置存档 PvP 分数/防守阵）及**时空之塔排行榜**（清零在线内存及数据库中的 `tower.bestFloor` / `totalWins` / `bossesDefeated`）。
