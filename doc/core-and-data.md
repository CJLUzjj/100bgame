# 核心逻辑与数据模块详解（`src/types.ts` · `src/data/` · `src/core/`）

本文档详细说明游戏的底层类型模型、静态数据字典以及全部核心业务模块的设计与关键导出接口。

---

## 一、全局类型定义（`src/types.ts`）

`src/types.ts` 集中定义了跨模块共享的领域模型，避免各子模块散落重复的匿名对象类型：

- **稀有度与属性排名**
  - `RarityTier` (`0 | 1 | 2 | 3 | 4`)：对应 `N`、`R`、`SR`、`SSR`、`UR` 五个等级。
  - `RarityInfo`：包含稀有度代号、全人类排名阈值（`threshold`）及展示文案。
  - `AttributeScore` / `PersonAttributeList`：单项属性与固定六元组 `[体魄, 智力, 幸福, 名望, 容貌, 气运]`，包含百分制/超百得分 `score`、全人类名次 `rank` 与等级 `tier`。
  - `TalentTag`：人物持有的稀有天赋标签（天赋索引 `i`、全人类名次 `rank`、等级 `tier`、以及是否生不逢时标记 `early`）。
- **人物身份与快照**
  - `HistoricalRow`：长度为 19 的历史名人原始数组元组（编号、中文名、生卒年、经纬度、现代国家码、职业、各年龄段名望曲线、拉丁原名等）。
  - `Identity`：编号在 `1 ~ 100,000,000,000` 内某个人类个体**终生不变**的基础身份（出生年月、寿命月数、性别、出生地、文化圈 `profile`、是否历史名人）。
  - `PersonSnapshot`（继承自 `Identity`）：某个人在**特定被抽中月龄 `age`** 时的完整切片——包含抽中年份 `year`、政权/朝代 `era`、职业 `role`、剩余寿命 `remaining`、六维属性、天赋列表、心愿文本 `wish`、综合评分 `score` 与最终卡片稀有度 `tier`。
- **卡包、存档与系统状态**
  - `PackKind` / `PackFilter` / `ShelfCategory`：卡包种类配置、人口筛选条件与货架品级（`normal` / `blue` / `purple` / `gold`）。
  - `SaveData`：本地存档完整结构（收集列表 `keys`、收藏 `favorites`、待拆封卡包 `pending`、暂存卡包 `parked`、戏剧度状态 `drama`、三级保底 `pity` / `pitySR` / `urPity`、集市状态 `market`、等级与宝箱、前世与同名映射、奖杯统计 `trophy`）。
  - `TrophyTrack` / `TrophyState`：奖杯阶梯定义与实时计算进度。
  - `LangCode` / `I18nPack`：17 种语言代码联合类型与词典结构。

---

## 二、静态数据字典层（`src/data/`）

### 1. `src/data/nameData.ts`
负责提供多文化姓名生成与字符转换所需的静态表：
- `NL_TOK` / `NL_HAN` / `NL_LOCAL` / `NL_EARLY`：普通人姓名词素到拉丁字母、日韩汉字及特定语种本地拼写的映射表。
- `NAME_LANGS`：拉丁语系（英语、法语、德语、西语、葡语、意语、俄语、土耳其语等）到游戏内文化圈 `profile` 数组的映射，用于“同名之缘包”识别玩家输入的外文名所属文化。
- `NAME_DICT` / `NAME_SUFFIXES`：各文化圈男女名与姓氏/氏族后缀词库。
- `S2T` / `S2T_PHRASES` / `S2T_NAME`：简体中文到繁体中文（`zh-Hant`）及日文旧字体的单字、词组与人名专有转换表。

### 2. `src/data/historicalData.ts`
管理真实历史名人的底层数据库：
- `decodeHistoricalId(i)`：对原始数据中的混淆整数执行 53 位异或还原：
  - 高 32 位与 `21` 异或，低 32 位与 `0x5a3c96e1` 异或，还原出该历史名人在 `1 ~ 100,000,000,000` 人口空间中的真实编号。
- `HISTORICAL_ROWS_ALL`：全量历史名人记录表（导出时已完成 ID 解码）。
- `RETIRED_HISTORICAL_IDS`：已停用但为兼容旧存档/旧分享码而保留解码能力的编号列表。
- `HISTORICAL_FAME_ORDER_ALL`：全历史名望总榜顺序。
- `HISTORICAL_OCCUPATION_NAMES` / `HISTORICAL_OCCUPATION_CODES_ALL`：Wikidata 职业类型映射。
- `FAMOUS_MERIT_BY_NAME` / `FAMOUS_OWN_WISHES`：名人专项属性修正与顶级名人（如孔子、牛顿、爱因斯坦、达芬奇、李白等）分人生阶段的专属心愿。

### 3. `src/data/editorialTalents.ts`
管理全游戏 210+ 项能力词条与历史考据校订：
- `TRAITS`（先天禀赋）、`SKILLS`（后天技艺，含出现年代 `since`，如编程、电子竞技、电影摄影等）、`EXTRA_TRAITS`（补充特质）。
- `HISTORICAL_PROFILES`：重点历史人物的定制人生阶段、职业头衔演变与各阶段心愿。
- `HISTORICAL_TALENT_FIXES` / `HISTORICAL_EDITORIAL_TALENTS`：确保历史名人的代表性成就准确反映在其卡片天赋与品级上。
- `HISTORICAL_WISH_FIXES` / `HISTORICAL_WISH_REPLACEMENTS`：修正特定年代或特定人物身上的违和心愿。

### 4. `src/data/worldData.ts`
管理人类人口史与历史地理时空模型：
- `EPOCHS`：从公元前 190,000 年至公元 2026 年的人口出生曲线分段表及各纪元预期寿命参数。
- `REGIONS` / `REGIONAL_WEIGHTS`：全球十大区域（东亚、南亚、西亚、欧洲、北非、东非、西非、东南亚、美洲、大洋洲）在不同历史时期的人口占比权重。
- `PROFILES`：各文化圈在不同时代的常见平民职业池与生活形态标签。
- `BIRTH_ANCHORS` / `BIRTH_GEOGRAPHY_MASS` / `BIRTH_GEOGRAPHY_ACCEPT`：将人口均匀散布到真实地理区域的加权采样表。
- `NATIONS` / `PLACE_NATIONS` / `LOCAL_TIMELINES` / `TIMELINE_BY_COUNTRY` / `TIMELINE_BY_PLACE`：将任意出生地与年份映射为**现代国家名称 + 当地历史时期**（例如 `中国 · 唐代`、`日本 · 江户时代`、`法国 · 贝尔·埃波克`）。

### 5. `src/data/reservesData.ts`
预计算的统计分布与高稀有度快速检索表：
- `N_SCORE_X` / `SCORE_HISTOGRAM`：普通卡综合得分分布与全人类得分直方图（用于计算卡片总分超越百分比和全人类精确名次）。
- `ATTRIBUTE_QUANTILES`：六维属性分位曲线。
- `LONGEVITY_IDS`：百岁及以上高寿普通人编号储备表。
- `REGIONAL_RESERVES`：按稀有度（`R` / `SR` / `SSR`）与出生地分区预索引的高分普通人增量编码表，使特定稀有度抽卡无需在 1000 亿空间盲搜即可瞬间定位真实编号。

### 6. `src/data/i18n/*.ts`
- 按语言代码拆分的 16 个静态语料模块（`en.ts`、`ja.ts`、`ko.ts` 等），由 `src/core/i18n.ts` 按需动态加载并注册词条、正则替换模板及心愿短语映射。

---

## 三、核心逻辑层（`src/core/`）

### 1. `src/core/rng.ts` —— 确定性随机与基础工具
- `TOTAL = 100_000_000_000`（1000 亿总人口常量）、`TOTAL_BIG = 100000000000n`。
- `randomFor(id, salt)`：基于 53 位整数 `id`（拆分为高低 32 位）与 `salt` 混合种子的 SFC32 变体伪随机数生成器。**同一个人类编号在任何设备、任何时间生成的身份、属性、肖像像素画完全一致**。
- `pick(items, rng)` / `weighted(items, rng)`：确定性均匀采样与加权随机采样。
- `calendar(year)` / `number(n)` / `clamp(v, min, max)`：纪年文本（公元前/公元）与千分位格式化。

### 2. `src/core/historicalBase.ts` —— 历史名人索引
- 过滤掉 `RETIRED_HISTORICAL_IDS`，生成当前活跃的 `HISTORICAL_ROWS`；同时保留全量映射 `historicalById`（确保玩家早期存档或分享码中若含有退役编号仍能正常加载展示）。
- 计算 `DRAW_WEIGHT = TOTAL + HISTORICAL_ROWS.length * 99`（名人在自由随机池中的基础曝光加权）。

### 3. `src/core/names.ts` —— 多文化姓名与简繁转换
- `NAME_POOLS`：整合基础字典、扩充名表与中国传统百家姓/单双字名库。
- `profileName(profile, year, female, rng)`：根据文化圈、出生年份与性别生成符合时代特征的姓名（如上古部落名、古罗马三名法、阿拉伯父名 `本·...`、东亚姓+名等）。
- `localName(zhName, lang)`：将普通人中文译名还原为拉丁拼写或日韩母语写法。
- `latinNameLanguage(name)`：通过变音符号与词尾特征判断用户输入拉丁姓名的语种。
- `toHant(text)`：基于最长词组优先匹配 + 单字回退的高准确度简转繁函数。

### 4. `src/core/wishes.ts` —— 人生心愿系统
- 维护全局心愿目录 `WISH_CATALOG` 与按唯一整数编号索引的 `WISH_BY_ID`（保证心愿 ID 向下兼容，可直接编入 14-bit 分享密印中）。
- `wishFor(identity, age, year, attributes)`：
  - 未满 6 岁（`< 72` 个月）无心愿；
  - 历史名人调用 `famousWish(...)`，结合其专属传记阶段、职业类别（帝王/将领/科学家/艺术家等）及年代修正生成心愿；
  - 普通人根据体魄（体弱盼康复）、幸福（顺遂盼珍惜当下）、贫困/温饱、高名望（盼清净）、高智力（盼求知）及时代（采集狩猎/农耕/现代职场）动态抽取心愿。
- `availableWish(person, seen)` / `applyWish(person, id)`：维护最近 99 张卡的心愿历史窗口 `wishHistory`，当抽到重复心愿目标时自动在同一类别的变体池中切换不重复的表述。

### 5. `src/core/generator.ts` —— 1000 亿人类生成引擎
这是整个游戏最核心的数学引擎：
- **双向大整数线性同余排位**：每项属性与天赋都拥有与 `100,000,000,000` 互质的 `multiplier` 和 `offset`。给定人物编号 `id`，通过 `(BigInt(id - 1) * multiplier + offset) % TOTAL_BIG + 1n` 在 $O(1)$ 时间内算出该人物在该项能力上的**全人类唯一名次（1 ~ 1000 亿，无碰撞双射）**；反之利用扩展欧几里得算法求出的模逆元 `inverseRankMultiplier`，也能从任意高排名反向定位人物编号。
- `identityOf(id)`：由编号确定性推导出出生年、区域、文化圈、具体地理聚落、性别、姓名与终生寿命月数。
- `snapshot(identity, age)`：计算人物在 `age` 月龄时的状态：
  - 推算政权朝代 `era` 与当时年龄匹配的职业 `role`（如现代高阶编程/音乐/体育天赋会自动对齐为程序员/歌手/运动员）；
  - 计算随年龄增长而演化的六维属性（如幼儿体魄/名望折减、名人随历史功绩节点爬升）；
  - 汇总六维属性与稀有天赋的对数稀有度得分，映射为卡片总分 `score` 与稀有度 `tier`（`N` / `R` / `SR` / `SSR` / `UR`）。
- `scorePlacement(score)` / `lifespanPlacement(months)`：计算某张卡的分数或寿命在 1000 亿人类中排第几名。

### 6. `src/core/packs.ts` —— 卡包体系、等级曲线与戏剧度选卡
- `PACK_KINDS`：定义全部 60+ 种卡包（`base`、五大洲包、28 个国家包及对应蓝箔稀有包、五大历史时期包、年龄/性别/特质主题包、`superRare`、`mega` 十连包、`gold` 黄金包、`past` 前世回忆包、`namesake` 同名之缘包、以及必出历史名人的黄金/紫箔名人包）。
- `levelWeights(lv)`：计算玩家当前等级 `lv` 对应的基础五档稀有度权重（随等级提升平滑提高 `R` ~ `UR` 出率）。
- `dramaScore(person)` & `drawDramaticPack(...)`：维护长度为 20 的**戏剧度节拍队列（Drama Queue）**，避免连续多包全是平淡白板卡——在关键节拍点自动挑选身世反差大、长寿、带稀有单项或心愿动人的个体。
- `giftId(slot)`：从 `REGIONAL_RESERVES` 压缩流中解码指定稀有度槽位的真实人物编号。

### 7. `src/core/save.ts` —— 存档状态、双模式同步、保底与集市逻辑
- **单机 / 在线双模式持久化**：
  - 通过 `playMode`（`'offline' | 'online'`）区分运行模式，两者存档完全隔离、互不覆盖；
  - 单机模式读写浏览器 `localStorage` 键 `human-archive-pixel-2`（与原版完全一致），`parseSaveData()` / `load()` 对所有字段做严格边界校验与旧版存档兼容迁移；
  - 在线模式通过 `switchToOnlineSave(remoteSave)` 载入服务器下发的 MongoDB 云端存档（新账号为 `null` 时初始化 `freshSave()`），调用 `storeSave()` 时不再写本地 `localStorage`，而是经 `setOnlineSyncHandler` 回调触发 `serializeSave()` 上云同步；`switchToOfflineSave()` 可随时无缝切回本地单机存档。
- **三级保底机制**：
  - 新手首卡保护：第 1 包必为 `N`（让新玩家感受真实普通人基调）；
  - `pity` / `pitySR`：第 2 包后若仍未出过 `R` 或 `SR`，每包静默累加 `+20% R` / `+2% SR` 直至首次出货后永久关闭；
  - `urPity`：达到参考等级后若从未在非赠送渠道抽到 `UR`，每空包累加进度（上限 500），防止高阶非酋。
- **名字定制卡包**：
  - `pastLife(name)`：对名字做 NFKC 归一化与双路 32 位哈希（FNV + Murmur 混合），**全网任何玩家输入相同名字永远测出同一个前世人物**；
  - `namesake(name)`：识别输入名字的文字脚本与文化圈，从对应文化人群（及 1% 概率同名历史名人）中抽取一位冠以该名字的人生卡片。
- **市场货架（Market）**：
  - 每 15 分钟（`SHELF_INTERVAL`）按加权池自动刷新 6 个卡包槽位；
  - 每 5 分钟（`BASE_CD`）可免费领取 5 个基础包；
  - 达到等级里程碑（10、20、40...级）可免费领取黄金名人包（`goldFamous:1`）。

### 8. `src/core/giftSeal.ts` —— 16 轮 Feistel 分享密印
- 将 `{ id (37 bit), age (11 bit), wish (14 bit) }` 共 62 bit 载荷加上随机盐，经 **16 轮非线性 Feistel 网络混淆** 后附带 **31-bit MAC 防篡改校验码**，打包为 125 bit 数据，编码成 `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` 格式的 25 位无歧义字符码（`ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'`）。
- 导出 `encode`、`decode`、`bits`、`fromBits` 四个方法，同时服务于文本复制分享与分享海报点阵码读写。

### 9. `src/core/trophies.ts` —— 45 轨道奖杯系统
- `TROPHY_TRACKS`：共 45 条成就阶梯（总计 204 座奖杯），涵盖开包数、稀有度收集、全地域环游、五时代穿越、百业收集、百岁老人、六边形战士、熬夜/早起开包、欧气连击/非酋连黑、连续登录天数等。
- `trophyStats()`：使用 `trophyMemo` 按卡号缓存单卡统计特征，避免已拥有数千张卡时重复重算快照。
- `cupIcon(grade)`：生成白、蓝、紫、橙、以及带动态 SVG 渐变扫光的彩虹级（`UR` 同款）奖杯矢量图标。

### 10. `src/core/i18n.ts` —— 17 语言响应式翻译引擎
- 支持语言：`en`、`zh`、`zh-Hant`、`ja`、`ko`、`es`、`pt`、`fr`、`de`、`it`、`ru`、`ar`、`hi`、`id`、`tr`、`vi`、`th`。
- **零侵入设计**：业务逻辑与模板统一输出清晰的简体中文字符串；当 `LANG !== 'zh'` 时：
  - `tr(s, lang)` 先查专名拉丁表与精确词典，再匹配 `I18N_PATS` 正则句式模板，最后对复合词（` · ` 分隔）分段递归翻译；
  - `i18nWatch()` 通过 `MutationObserver` 监听 `document.body` 的文本节点变更、子节点挂载及 `aria-label` / `title` / `placeholder` / `alt` 属性变化，并用 `WeakMap` 记录源中文文本，支持任意时刻在 17 种语言间无损往返切换。
