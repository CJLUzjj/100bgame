# 《1000亿分之一》(1 in 100 Billion) TypeScript 架构文档

本项目是对网页单机抽卡游戏 **`http://100bcards.com/`（《1000亿分之一》）** 的 1:1 严格类型（`strict: true`）TypeScript 模块化复刻工程。

游戏的核心设计理念是**纯前端自包含（Zero-Asset Procedural Architecture）**：除两款内嵌子集字体外，项目不依赖任何外部图片素材或音频文件——所有 1000 亿人类档案、等轴测动态像素画肖像、3D 烫金卡包贴图与球面地球仪、粒子光效、混响音效以及分享海报点阵码，均在浏览器端实时程序化生成。

> **服务端演进状态**：项目已接入基于 WebSocket + MongoDB 的游戏服务器（`server/`），完成账号注册/登录、自增 `uid`、免密 Token 轮换、单点登录顶号、在线云端存档、**核心玩法服务端权威化（抽卡/开包/保底/宝箱/市场/奖杯/礼物/PvP 防守校验）**、社交与异步 PvP 托管，以及独立 `8864` 端口 GM 管理后台（登录公告配置、按名查 UID、玩家下榜），同时完整保留本地 `localStorage` 单机模式。详见 [server.md](./server.md)。

---

## 文档导航

- **[README.md](./README.md)**（本文档）：项目总体架构、目录树、模块依赖图、工程构建与路由说明。
- **[core-and-data.md](./core-and-data.md)**：核心算法与数据层详解（`src/types.ts`、`src/data/*`、`src/core/*`），涵盖确定性随机数、1000 亿人口生成、历史名人库、卡包与保底算法、Feistel 密印编解码、双模式存档持久化、奖杯与 17 语言国际化引擎。
- **[rendering-and-ui.md](./rendering-and-ui.md)**：程序化渲染、音频与交互层详解（`src/render/*`、`src/ui/*`、`src/styles/*`），涵盖 `84×44` 等轴测动态像素画、WebGL 3D 撕包着色器、Web Audio 合成器、稀有度揭晓演出、海报点阵识别、主视图状态机与登录/云存档界面。
- **[server.md](./server.md)**：WebSocket 游戏服务器、MongoDB 存储与客户端连接器详解（`server/*`、`src/net/*`），涵盖会话生命周期、通信协议与错误码、账号注册/登录与密码安全、自增 `uid`、云存档读写策略、运行配置与后续演进计划。

---

## 目录结构

```text
card_game/
├── index.html                      # 游戏主页面 DOM 骨架（主页/揭晓/市场/奖杯/图鉴/弹窗）
├── privacy/index.html              # 静态子页面：隐私政策 (/privacy)
├── contact/index.html              # 静态子页面：联系方式 (/contact)
├── terms/index.html                # 静态子页面：服务条款 (/terms)
├── package.json                    # 项目脚本与依赖（TypeScript + Vite；服务器：ws + mongodb + tsx）
├── tsconfig.json                   # TypeScript 严格模式编译配置（strict / noImplicitAny）
├── vite.config.ts                  # Vite 多页面打包配置、子路由重写插件、手动分包策略与 /ws 开发代理
├── public/
│   ├── site.css                    # 静态子页面（privacy/contact/terms）公共样式表
│   └── fonts/
│       ├── Archive-Regular.woff    # 原版提取字重 400 的 Archive 字体子集
│       └── Archive-750.woff        # 原版提取字重 750 的 Archive 粗体子集
├── doc/
│   ├── README.md                   # 项目结构总览与架构导航
│   ├── core-and-data.md            # 数据字典与核心生成/状态/加密模块文档
│   ├── rendering-and-ui.md         # WebGL/像素画/音效渲染与 UI 状态机文档
│   └── server.md                   # WebSocket 服务器、MongoDB 存储与通信协议文档
├── server/                         # 游戏服务器（Node.js + ws + MongoDB，独立 tsconfig）
│   ├── index.ts                    # 入口：连接 MongoDB、HTTP + WebSocket 服务、热更接口、心跳与优雅关闭
│   ├── hotEntry.ts                 # 可热更新业务层入口（路由表、handlers、stores、GM 服务挂载）
│   ├── config.json                 # 服务端默认配置文件（MongoDB 地址/端口、监听端口、心跳等）
│   ├── config.ts / logger.ts       # 配置加载器（配置文件 + 环境变量覆盖） / 作用域日志
│   ├── protocol.ts                 # 前后端共享的消息协议类型定义
│   ├── session.ts / router.ts      # 会话与按 uid 单点登录管理 / 消息路由与鉴权
│   ├── db/mongo.ts                 # MongoDB 连接管理、索引初始化与 counters 自增 uid 生成器
│   ├── game/authority.ts           # 服务端权威核心引擎（开包、保底、宝箱、市场、奖杯、Cost）
│   ├── gm/                         # 8864 端口 GM 管理后台与公告/下榜存储
│   ├── handlers/                   # 消息处理器（session、auth、player、gift、pvp、social）
│   ├── account/                    # MongoDB 账号仓库、注册/登录/Token 轮换服务、scrypt 密码哈希
│   ├── player/                     # Player 运行时对象与 MongoDB 玩家存档仓库（读档/下线串行写盘）
│   ├── gift/ / pvp/ / social/      # 礼物暂存、异步 PvP 竞技场与好友/播报存储
│   ├── scripts/smokeTest.ts        # 端到端冒烟测试
│   └── tsconfig.json               # 服务器独立 TypeScript 配置（NodeNext）
├── scripts/
│   ├── hot-reload.mjs              # 零重启前后端热更新脚本
│   └── check-boundaries.mjs        # 架构边界与文件体积检查脚本
├── tests/                          # 单元测试与前后端规则一致性校验（node:test + tsx）
└── src/
    ├── main.ts                     # 应用唯一入口：加载全局样式并调用 bootAuth()
    ├── types.ts                    # 全局 TypeScript 接口与联合类型定义
    ├── data/                       # 静态只读数据字典层
    │   ├── nameData.ts             # 多文化姓名词表、拉丁转写表、简繁转换字典
    │   ├── historicalData.ts       # 历史名人编码表（启动时异或解码）、职业码、专属功绩与心愿
    │   ├── editorialTalents.ts     # 天赋/技能词条、历史名人专属画像与年代校订表
    │   ├── worldData.ts            # 人口纪元曲线、区域权重、现代国家与历史朝代时间线
    │   ├── reservesData.ts         # 1000亿人口属性分位表、寿命生存参数与高稀有度储备槽位
    │   └── i18n/*.ts               # 按语言拆分的 17 语种静态翻译语料（动态按需加载）
    ├── core/                       # 核心逻辑与状态管理层
    │   ├── rng.ts                  # 确定性伪随机数 randomFor、常量与日期/数字格式化工具
    │   ├── historicalBase.ts       # 活跃历史名人表过滤、按 ID 索引与名人抽卡权重计算
    │   ├── names.ts                # 各文化圈普通人姓名拼装、拉丁语系识别与简繁转换逻辑
    │   ├── wishes.ts               # 普通人与历史名人各人生阶段心愿池构建与去重替换
    │   ├── generator.ts            # 1000亿人类身份推导 (identityOf) 与快照生成 (snapshot)
    │   ├── packs.ts                # 全系列卡包定义、等级概率曲线、戏剧度评分与选卡算法
    │   ├── save.ts                 # 单机 localStorage / 在线云存档双模式读写、集市刷新、保底与定制卡包
    │   ├── giftSeal.ts             # 16 轮 Feistel 密码 + MAC 签名（125 bit <-> 25位分享码）
    │   ├── trophies.ts             # 45 条轨道 / 204 座奖杯进度统计、SVG 奖杯图标与连胜记录
    │   ├── battle.ts               # PvP 战斗模拟与 Cost 计算
    │   ├── tower.ts                # 时空之塔关卡生成与战斗状态
    │   ├── langMeta.ts             # 17 语言元数据与字体/方向配置
    │   └── i18n.ts                 # 语言检测、tr() 翻译管线与 MutationObserver 实时 DOM 翻译
    ├── render/                     # 程序化图形与音频引擎层
    │   ├── art.ts                  # 颜色混合、LRU 缓存、DPR 预算与程序化纸张肌理生成
    │   ├── portrait.ts             # 84×44 等轴测像素画人物+微缩景观构建器与 110ms 动画时钟
    │   ├── packArt.ts              # 2D 地球贴图、烫金纹路、各国/时代/名人徽章与卡包封面绘制
    │   ├── pack3d.ts               # WebGL 3D 卡包主舞台、离屏共享缩略图与双层飞入换包引擎
    │   ├── fx.ts                   # 粒子/波纹/气泡/彩带画布引擎与 N~UR 五级揭晓仪式编排
    │   ├── audio.ts                # Web Audio API 混响合成器、多声部预算控制与实时撕包音效
    │   └── giftPicture.ts          # 600×800 分享海报绘制与 12×12 视觉二维码连通域识别解码
    ├── ui/                         # 界面控制器与视图模板层
    │   ├── icons.ts                # 全局单色图标与底部导航彩色 SVG 图标注入
    │   ├── radar.ts                # 六维属性 SVG 雷达图（自适应超百上限与点击排名热区）
    │   ├── gameBridge.ts           # 主控与社交/PvP/爬塔子控制器的桥接接口定义
    │   ├── auth.ts                 # 登录/注册/单机入口界面、免密恢复、断线重连与云存档同步调度
    │   ├── pvp.ts / tower.ts / social.ts / battlePlayer.ts # 竞技场、时空之塔、社交展柜与战斗回放控制器
    │   └── app.ts                  # 主状态机：手势撕包、卡堆滑动、图鉴、市场、等级宝箱、礼物与弹窗
    ├── net/                        # 网络层
    │   └── gameClient.ts           # WebSocket 客户端连接器（请求-响应配对、登录/注册/恢复与存档同步）
    └── styles/                     # 样式层
        ├── fonts.css               # @font-face 声明（映射 /fonts/Archive-*.woff）
        ├── auth.css                # 登录/注册入口与公告弹窗样式
        └── game.css                # 完整游戏界面布局、稀有度卡框、全息扫光与关键帧动画
```

---

## 模块分层与依赖架构

项目严格遵循**自底向上、单向依赖**的分层架构，各层之间不存在循环引用（`render` 层需要感知少量 UI 瞬态时，通过轻量级 `packRuntime` / `fxRuntime` 钩子对象在 `bootApp()` 初始化阶段注入；前端网络层仅通过 `import type` 引用 `server/protocol.ts`）：

```mermaid
flowchart TD
    Main["入口层<br/>src/main.ts"] --> UI["交互控制层<br/>src/ui/ (app, auth, radar, icons)"]
    Main --> Styles["样式层<br/>src/styles/ (fonts.css, game.css)"]

    UI --> Render["程序化渲染与音频层<br/>src/render/ (pack3d, packArt, portrait, fx, audio, giftPicture, art)"]
    UI --> Core["核心领域逻辑层<br/>src/core/ (generator, packs, save, giftSeal, trophies, i18n, wishes, names, historicalBase, rng)"]
    UI --> Net["客户端网络层<br/>src/net/gameClient.ts"]

    Render --> Core
    Core --> Data["静态数据字典层<br/>src/data/ (historicalData, editorialTalents, worldData, reservesData, nameData, i18nData)"]

    Net -.-> Protocol["共享协议类型<br/>server/protocol.ts"]
    Server["WebSocket 服务器<br/>server/ (index, router, session, handlers, account, player, db)"] --> Protocol
    Server --> Mongo[("MongoDB<br/>counters / accounts / players")]

    UI -.-> Types["全局类型层<br/>src/types.ts"]
    Render -.-> Types
    Core -.-> Types
    Data -.-> Types
```

### 各层职责边界

| 层级 | 目录 / 文件 | 核心职责 | 运行环境要求 |
| :--- | :--- | :--- | :--- |
| **1. 数据层** | `src/data/*` | 存储预编译的历史人物表、地缘人口分布、储备库分位点、天赋词条及 17 语言翻译语料。 | 纯 ES Module（无 DOM 依赖） |
| **2. 核心层** | `src/core/*` | 确定性数学推导、人物生成、卡包权重、双模式存档序列化、密印加解密、奖杯计算、国际化转换。 | 核心算法可在 Node 中直接无头运行（仅 `save.ts` 与 `i18n.ts` 的 DOM 观察器访问浏览器 API） |
| **3. 渲染层** | `src/render/*` | WebGL 3D 卡包网格与着色器、Canvas 2D 贴图与等轴测像素画、粒子特效、Web Audio 合成器、海报点阵图像识别。 | Browser Canvas2D / WebGL / Web Audio |
| **4. 交互与网络层** | `src/ui/*`、`src/net/*` | 管理五大主屏幕、手势交互、宝箱编排、登录/单机入口、WebSocket 通信、断线重连与云存档同步。 | Browser DOM / WebSocket |
| **5. 服务端层** | `server/*` | 承载 WebSocket 会话、账号安全认证、自增 `uid` 分配与 MongoDB 云存档读写。 | Node.js 20+ / MongoDB |

---

## 构建与工程配置

### 1. TypeScript 配置（`tsconfig.json`）
- 编译目标：`ES2022`，模块解析模式：`bundler`。
- 开启严格检查：`strict: true`、`noUnusedLocals: true`、`noUnusedParameters: true`、`noFallthroughCasesInSwitch: true`，支持 `BigInt` 字面量（用于 1000 亿人口模算术与 125 位 Feistel 密码）。

### 2. Vite 多页与分包配置（`vite.config.ts`）
- **多入口打包**：同时构建主游戏 `index.html` 与三个静态子页 `privacy/index.html`、`contact/index.html`、`terms/index.html`。
- **干净子路径中间件（`cleanSubpageRouting`）**：在开发服务器（`vite dev`）和预览服务器（`vite preview`）中将无后缀的 `/privacy`、`/contact`、`/terms` 请求自动重写到对应的 `/index.html`，与线上站点行为一致。
- **手动分包（`manualChunks`）**：将体积较大的静态数据独立拆包，提升缓存命中率：
  - `i18n-<lang>`：16 种非简体中文语种按需拆分的静态翻译语料（`src/data/i18n/*.ts`）
  - `world-data`：历史人物、天赋、世界地理与储备分位数据（`src/data/*` 其余模块）
  - `main`：核心业务逻辑、WebGL/像素渲染引擎与 UI 交互代码

### 3. 常用命令

```bash
# 安装依赖
npm install

# 启动热更新开发服务器
npm run dev

# 仅执行 TypeScript 全量类型检查
npm run typecheck

# 类型检查 + 构建生产环境产物至 dist/
npm run build

# 启动生产环境本地预览服务器
npm run preview

# —— 游戏服务器（需先启动 MongoDB，详见 server.md）——
# 热重载启动 WebSocket 服务器（默认 ws://localhost:8787/ws，Vite dev 已将 /ws 代理至此）
npm run server:dev

# 服务器类型检查 / 编译到 dist-server/
npm run server:typecheck
npm run server:build

# 单元测试 / 架构边界检查 / 全量校验
npm test
npm run check:arch
npm run check

# 端到端冒烟测试（需 MongoDB 与服务器均已启动）
npm run server:smoke
```

### 4. 服务器 TypeScript 配置（`server/tsconfig.json`）
- 独立于前端配置：`module/moduleResolution: NodeNext`、`types: ["node"]`，输出到 `dist-server/`。
- 服务器内部相对导入需使用 `.js` 后缀（NodeNext 规范，`tsx` 运行时自动映射到 `.ts`）。
- `server/protocol.ts` 不依赖任何 Node API，前端通过 `import type` 共享。
