# Docker 更新面板

Docker 容器更新与管理面板。前端 Vue3 + 原生 CSS（无 UI 框架），后端 Node + TypeScript（Fastify + dockerode）。

## 功能

- 容器：列表、启动、停止、重启、重命名、删除
- 一键更新容器：可指定镜像与 tag，更新失败自动回滚旧容器
- 更新进度：提交任务后轮询查看实时日志
- 镜像：列表、检测更新（比对本地与远端 registry digest）、删除、清理无标签/未使用镜像
- 鉴权：`secretKey` 登录，JWT 保护接口

## 目录结构

```
apps/server        Fastify 后端
apps/web           Vue3 前端
packages/shared    前后端共享类型
Dockerfile
docker-compose.yml
```

## 本地开发

需要本机可访问 Docker（Linux/macOS 默认 `/var/run/docker.sock`，Windows 默认 Docker Desktop 命名管道）。

```bash
corepack enable
pnpm install

# 后端
secretKey='ChangeMe12345' pnpm --filter @docker-update-panel/server dev   # 示例密码，请自行设置

# 前端（另一个终端）
pnpm --filter @docker-update-panel/web dev
```

打开 http://localhost:5173 ，使用 `secretKey` 登录。

## 环境变量

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `secretKey` | 登录密码，必填，≥8 位且非纯数字 | - |
| `PORT` | 监听端口 | `3000`（容器内 `25173`） |
| `DOCKER_HOST` | Docker 地址，如 `unix:///var/run/docker.sock` | 平台默认 |
| `WEB_DIST` | 前端产物目录 | `../../web/dist` |
| `APP_VERSION` | 展示用版本号 | `0.1.0` |

## 部署

镜像由 CI 构建并推送到 GHCR：`ghcr.io/yuanwangshijie/docker-update-panel:latest`。

使用 `docker-compose.yml` 部署（本地构建）：

```bash
cp .env.example .env
# 编辑 .env，设置 secretKey（不少于 8 位且非纯数字）
docker compose up -d --build
```

也可以使用 CI 推送的 GHCR 镜像，compose 示例：

```yaml
services:
  docker-update-panel:
    image: ghcr.io/yuanwangshijie/docker-update-panel:latest
    container_name: docker-update-panel
    restart: always
    ports:
      - 25173:25173
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      - TZ=Asia/Shanghai
      - secretKey=${secretKey:?请设置 secretKey}
```

```bash
docker compose up -d
```

或直接使用 `docker run`：

```bash
docker run -d --name docker-update-panel --restart always \
  -p 25173:25173 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e TZ=Asia/Shanghai \
  -e secretKey='请替换为你的密码' \
  ghcr.io/yuanwangshijie/docker-update-panel:latest
```

访问 http://服务器IP:25173 。

## 说明

- 更新面板自身：重新拉取镜像并重建本面板容器即可，无需挂载数据目录。
