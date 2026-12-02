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

## 目录结构

```text
.
├── index.html                  # 主游戏页面
├── privacy/ contact/ terms/    # 静态子页面（Vite 自动重写干净路由）
├── public/                     # 静态样式与 Archive 字体子集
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
│   ├── index.ts                # HTTP + WebSocket 服务入口与路由注册
│   ├── config.json             # 服务端默认配置文件（MongoDB 地址/端口、监听端口、心跳等）
│   ├── config.ts / logger.ts   # 配置加载器（配置文件 + 环境变量覆盖）与作用域日志
│   ├── protocol.ts             # 前后端共享消息协议与错误码
│   ├── session.ts / router.ts  # 会话管理、按 uid 单点登录与消息分发
│   ├── db/mongo.ts             # MongoDB 连接管理、唯一索引与自增 uid 生成器
│   ├── handlers/               # session / auth / player 消息处理器
│   ├── account/                # 账号服务、MongoDB 账号仓库、scrypt 密码哈希
│   ├── player/                 # Player 运行时对象与 MongoDB 玩家存档仓库（读档/下线写盘）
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
| `WS_MAX_PAYLOAD` | `maxPayloadBytes` | `2097152` | 单条消息最大字节数（默认 2MB） |
| `WS_HEARTBEAT_MS` | `heartbeatIntervalMs` | `30000` | WebSocket 心跳间隔（ms） |
| `AUTH_TIMEOUT_MS` | `unauthenticatedTimeoutMs` | `300000` | 未登录连接超时时间（ms） |
| `AUTH_MAX_FAILURES` | `authMaxFailures` | `5` | 窗口内最大认证失败次数 |
| `AUTH_FAILURE_WINDOW_MS` | `authFailureWindowMs` | `60000` | 认证失败计数滑动窗口（ms） |
| `LOG_LEVEL` | `logLevel` | `info` | 日志级别（`debug` / `info` / `warn` / `error`） |

## 详细文档

项目在 `doc/` 目录下提供了完整的架构与实现文档：

- [架构总览与依赖图](./doc/README.md)
- [核心算法与静态数据层](./doc/core-and-data.md)
- [程序化渲染、音频与交互层](./doc/rendering-and-ui.md)
- [WebSocket 服务器与通信协议](./doc/server.md)
