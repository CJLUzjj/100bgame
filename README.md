# 《1000亿分之一》(1 in 100 Billion)

基于 TypeScript (`strict: true`) + Vite 构建的网页抽卡收集游戏复刻与拓展工程，已具备「前端程序化渲染 + Node.js WebSocket 游戏服务器 + MongoDB 云存档」架构，同时完整保留单机离线模式。

## 项目特性

- **零外部音画素材的程序化架构**：除内嵌的 `Archive` 字体子集外，所有内容均在浏览器端实时生成：
  - **1000 亿人类档案引擎**：基于确定性伪随机数与历史人口曲线推导普通人及历史名人身份、六维属性、人生轨迹与心愿。
  - **动态像素肖像**：`84×44` 等轴测人物与微缩场景像素画。
  - **WebGL 3D 撕包舞台**：3D 烫金卡包贴图、球面地球仪、手势撕包与双层飞入换包动效。
  - **Web Audio 合成器 & 粒子演出**：实时合成撕包与翻卡音效，支持 N–UR 五级稀有度揭晓演出。
  - **分享与收集系统**：16 轮 Feistel 密印编解码、600×800 分享海报与 12×12 点阵识别、45 轨道 / 204 座奖杯、17 语种国际化。
- **WebSocket 账号会话与 MongoDB 云存档**：
  - 支持账号注册（MongoDB `counters` 原子分配自增 `uid`）、登录、免密 Token 恢复与轮换（`auth.resume`）、同 `uid` 单点登录顶号、心跳保活与认证限流。
  - 在线模式采用「登录读档 → 在线内存同步（`player.sync`）→ 下线/登出/顶号/关服自动写盘」机制，存档持久化至 MongoDB `players` 集合。
  - 前端已接入登录/注册/单机入口界面（`src/ui/auth.ts`），支持断线自动重连；服务端或 MongoDB 未启动时也可选择**单机模式**（读写独立浏览器 `localStorage`，与云端存档互不覆盖）。

## 环境要求

- Node.js 20+（推荐 22+）
- npm
- MongoDB（仅在线模式 / 服务端联调需要；纯前端单机模式无需安装）

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 启动开发环境

如果只需要体验或调试前端（单机模式）：

```bash
npm run dev
```

如果需要前后端联调（账号登录 / 注册 / 云端存档），请先确保本地或远端 MongoDB 已启动（默认连接 `mongodb://127.0.0.1:27017`），再在两个终端分别启动：

```bash
# 终端 1：启动 WebSocket 游戏服务器（默认 ws://localhost:8787/ws）
npm run server:dev

# 终端 2：启动 Vite 前端开发服务器（已自动将 /ws 代理到本地 8787 端口）
npm run dev
```

> 可通过 `GET http://localhost:8787/health` 检查服务器健康状态与在线会话/玩家统计；也可在 MongoDB 与服务器启动后运行 `npm run server:smoke` 执行端到端冒烟测试。

## 常用脚本

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动 Vite 前端热更新开发服务器 |
| `npm run typecheck` | 前端 TypeScript 严格类型检查 |
| `npm run build` | 前端类型检查并构建生产包至 `dist/` |
| `npm run preview` | 本地预览 `dist/` 生产构建 |
| `npm run server:dev` | 使用 `tsx watch` 热重载启动游戏服务器 |
| `npm run server:start` | 直接启动游戏服务器 |
| `npm run server:typecheck` | 服务端 TypeScript 类型检查 |
| `npm run server:build` | 编译服务端代码至 `dist-server/` |
| `npm run server:smoke` | 运行服务端端到端冒烟测试（需先启动 MongoDB 与服务器） |
| `npm run hot:reload` | 前后端零重启热更新（原子替换 `dist/` + 进程内热替换后端业务与配置） |

## 零重启热更新

项目内置了零重启热更新脚本（[scripts/hot-reload.mjs](./scripts/hot-reload.mjs) / [scripts/hot-reload.sh](./scripts/hot-reload.sh)），可在**不重启 Node.js 进程、不断开在线玩家 WebSocket 连接、不丢失内存存档**的前提下更新前后端代码与运行期配置：

```bash
# 拉取最新代码 + 类型检查 + 热更前后端（日常推荐）
npm run hot:reload -- --pull
# 或直接执行 Shell 脚本
./scripts/hot-reload.sh --pull

# 仅热更后端业务代码与 server/config.json（如在线人数上限、礼物规则等）
npm run hot:reload -- --backend-only

# 仅热更前端静态资源（构建至 dist.next 后原子切换至 dist/，失败自动回滚）
npm run hot:reload -- --frontend-only

# 跳过 tsc 类型检查加快热更速度
npm run hot:reload -- --skip-typecheck

# 指定非默认端口
npm run hot:reload -- --port 8787
```

**工作原理与校验方式**：
- **前端**：先构建到临时目录 `dist.next/`，成功后再原子替换 `dist/`，避免构建中途访问白屏；玩家刷新页面即生效。
- **后端**：使用 `esbuild` 将 [server/hotEntry.ts](./server/hotEntry.ts) 打包成独立 `.mjs` 热更包至 `dist-server/hot/`，随后通过本机回环管理接口 `POST http://127.0.0.1:<port>/__admin/hot-reload`（仅允许本机直连、拒绝代理转发；也可通过 `kill -USR1 <pid>` 触发）动态加载并原子替换全部消息处理器、协议解析、无状态业务仓库及 `server/config.json` 运行期配置。
- 若新热更包加载异常，服务端会自动保持旧路由与旧配置继续运行；热更完成后可通过 `GET http://127.0.0.1:8787/health` 查看最新的 `hotVersion`、`hotReloadedAt` 与当前在线人数。

**支持范围与边界**：
- **可直接热更（无需重启）**：全部前端代码与样式（`src/`）、后端全部处理器（`server/handlers/*`）、通信协议（`server/protocol.ts`）、业务仓库（`account` / `social` / `pvp` / `gift`）以及 `server/config.json` 中的运行期参数（如 `maxOnlinePlayers`、`giftExpireMs`、`authMaxFailures` 等）。
- **需优雅重启服务**：首次部署热更机制本身，或改动了长生命周期内核壳文件（`server/index.ts`、`server/session.ts`、`server/player/*`、`server/db/mongo.ts`、`package.json` 依赖、监听端口 / MongoDB 地址）时，脚本会自动打印 ⚠️ 提示；此时可发送 `SIGTERM`/`SIGINT` 优雅重启（进程退出前会自动将全部在线玩家存档落盘）。

## 目录结构

```text
.
├── index.html                  # 主游戏页面
├── privacy/ contact/ terms/    # 静态子页面（Vite 自动重写干净路由）
├── public/                     # 静态样式与 Archive 字体子集
├── scripts/
│   ├── hot-reload.mjs          # 前后端零重启热更新主脚本
│   └── hot-reload.sh           # 热更新 Shell 封装入口
├── src/
│   ├── main.ts                 # 前端入口
│   ├── types.ts                # 全局类型定义
│   ├── data/                   # 历史名人、天赋、地理人口、储备分位、17 语种词表
│   ├── core/                   # 核心算法（RNG、人物生成、卡包、双模式存档、密印、奖杯、i18n）
│   ├── render/                 # Canvas2D / WebGL 3D / 像素画 / 粒子 / Web Audio / 海报识别
│   ├── ui/                     # 主状态机（app）、登录与云存档界面（auth）、雷达图与图标
│   ├── net/                    # WebSocket 客户端连接器（GameClient）
│   └── styles/                 # 字体与主界面样式
├── server/                     # Node.js + ws + MongoDB 游戏服务器
│   ├── index.ts                # HTTP + WebSocket 长生命周期内核与热更新管理接口
│   ├── hotEntry.ts             # 可热更新的业务层入口（路由/处理器/业务仓库/协议）
│   ├── config.json             # 服务端默认配置文件（MongoDB 地址/端口、监听端口、人数上限等）
│   ├── config.ts / logger.ts   # 配置加载器（支持热重载）与作用域日志
│   ├── protocol.ts             # 前后端共享消息协议与错误码
│   ├── session.ts / router.ts  # 会话管理、按 uid 单点登录与可热替换消息路由
│   ├── db/mongo.ts             # MongoDB 连接管理、唯一索引与自增 uid 生成器
│   ├── handlers/               # session / auth / player / gift / social / pvp 消息处理器
│   ├── account/                # 账号服务、MongoDB 账号仓库、scrypt 密码哈希
│   ├── gift/                   # 卡片赠送暂存仓（1 小时超时自动退回）
│   ├── pvp/ / social/          # 异步 PvP 竞技场与好友社交仓库
│   ├── player/                 # Player 运行时对象与 MongoDB 玩家存档仓库（读档/定时落盘/下线写盘）
│   └── scripts/smokeTest.ts    # 端到端冒烟测试脚本
└── doc/                        # 详细架构与模块文档
```

## 服务端配置

服务端默认从 [server/config.json](./server/config.json) 读取配置（已预设连接本机 `127.0.0.1:27017` 的 MongoDB），也可通过环境变量覆盖（优先级：**环境变量 > 配置文件 > 内置默认值**）。开发时前端 Vite 代理目标端口可通过 `GAME_SERVER_PORT` 指定（默认 `8787`）。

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
| `UID_START` | `uidStart` | `10001` | 玩家持久化自增 `uid` 起始值 |
| `MAX_ONLINE_PLAYERS` | `maxOnlinePlayers` | `500` | 最大同时在线登录人数（支持热更） |
| `WS_MAX_PAYLOAD` | `maxPayloadBytes` | `2097152` | 单条消息最大字节数（默认 2MB） |
| `WS_HEARTBEAT_MS` | `heartbeatIntervalMs` | `30000` | WebSocket 心跳间隔（ms） |
| `AUTO_SAVE_INTERVAL_MS` | `autoSaveIntervalMs` | `15000` | 在线玩家脏数据定时落盘间隔（ms） |
| `SHUTDOWN_TIMEOUT_MS` | `shutdownTimeoutMs` | `10000` | 关服信号等待存档落盘超时时间（ms） |
| `AUTH_TIMEOUT_MS` | `unauthenticatedTimeoutMs` | `300000` | 未登录连接超时时间（ms） |
| `AUTH_MAX_FAILURES` | `authMaxFailures` | `5` | 窗口内最大认证失败次数 |
| `AUTH_FAILURE_WINDOW_MS` | `authFailureWindowMs` | `60000` | 认证失败计数滑动窗口（ms） |
| `GIFT_EXPIRE_MS` | `giftExpireMs` | `3600000` | 卡片赠送暂存有效期（默认 1 小时，超时退回，支持热更） |
| `GIFT_SWEEP_INTERVAL_MS` | `giftSweepIntervalMs` | `30000` | 过期未领礼物自动退回扫描间隔（ms） |
| `HOT_RELOAD_TOKEN` | - | 空（仅校验本机回环） | 可选热更新接口鉴权令牌（设置后请求需带 `x-hot-reload-token`） |
| `LOG_LEVEL` | `logLevel` | `info` | 日志级别（`debug` / `info` / `warn` / `error`） |

## 详细文档

项目在 `doc/` 目录下提供了完整的架构与实现文档：

- [架构总览与依赖图](./doc/README.md)
- [核心算法与静态数据层](./doc/core-and-data.md)
- [程序化渲染、音频与交互层](./doc/rendering-and-ui.md)
- [WebSocket 服务器与通信协议](./doc/server.md)
