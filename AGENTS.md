# AGENTS.md

## 服务器连接与项目目录

- **SSH 别名**：`cloud`（通过本机 `~/.ssh/config` 连接）
- **服务器项目目录**：`~/100bgame`（`/home/game/100bgame`）
- **服务端口**：`80`（配置位于 `server/config.json`，健康检查 `http://127.0.0.1:80/health`）

## 服务器同步与热更新规范

> [!IMPORTANT]
> **每次修改代码后，必须先询问用户并获得确认，才能执行同步与更新服务器操作。** 严禁在未经用户明确同意的情况下自动推送或热更生产服务器。

### 标准同步与热更流程

1. **确认本地变更**：确保本地修改已提交并推送到 `origin/main`（或确认需要拉取远端最新代码）。
2. **询问用户**：在回复中说明本次修改内容及是否涉及内核文件，询问用户是否需要同步并热更服务器。
3. **执行热更新**（获得用户确认后）：
   通过 SSH 在服务器 `~/100bgame` 目录执行零重启热更新脚本：
   ```bash
   ssh cloud "cd ~/100bgame && npm run hot:reload -- --pull"
   ```
   该脚本会依次执行：
   - `git pull --ff-only` 拉取最新代码
   - 检查是否有不可热更的内核文件改动
   - 运行前端与服务端类型检查（`npm run typecheck` & `npm run server:typecheck`）
   - 原子构建并替换前端静态资源 `dist/`
   - 使用 esbuild 打包 `server/hotEntry.ts` 并调用 `POST http://127.0.0.1:80/__admin/hot-reload` 完成服务端进程内热替换（不断开在线玩家连接）

   常用可选参数：
   - 仅热更前端：`npm run hot:reload -- --pull --frontend-only`
   - 仅热更后端：`npm run hot:reload -- --pull --backend-only`
   - 跳过类型检查：`--skip-typecheck`

4. **内核文件变更处理（需重启服务）**：
   若修改涉及以下内核壳文件，进程内热更无法生效，脚本会给出警告提示：
   - `server/index.ts`
   - `server/session.ts`
   - `server/player/playerStore.ts`
   - `server/player/player.ts`
   - `server/db/mongo.ts`
   - `package.json`

   此时需在用户确认后，使用服务器上的重启部署脚本进行优雅重启（会自动刷盘在线存档）：
   ```bash
   ssh cloud "cd ~/100bgame && ./deploy.sh"
   ```

5. **验证服务状态**：
   ```bash
   ssh cloud "curl -s http://127.0.0.1:80/health"
   ```
