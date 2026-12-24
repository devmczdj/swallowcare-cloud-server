# 咽安护 SwallowCare · 腾讯云部署与小程序联调

2026-12-24 根据项目域名交接记录、[Nginx 配置](./nginx/swallowcare.conf) 和 [Compose 配置](./docker-compose.yml) 整理。线上环境与 Git 分支独立，推送分支不会部署本次改动。

## 1. 域名和证书

| 入口 | 用途 | `backend/certs/` 下的文件 |
| --- | --- | --- |
| [swallowlab.cn](https://swallowlab.cn/) · [www.swallowlab.cn](https://www.swallowlab.cn/) | 主站与别名，根路径跳转 `/web/`。临床控制台 `/console/`，新版工作台 `/preview/`，接口文档 `/docs`，健康检查 `/health` | `swallowlab.pem`、`swallowlab.key` |
| [api.swallowlab.cn](https://api.swallowlab.cn/health) | 微信小程序的 HTTPS API 入口，与主站共用 FastAPI | `api.pem`、`api.key` |

主站 Web 请求同源 `/api`。HTTP 请求由 Nginx 重定向到 HTTPS，API 域名保留原主机名，其余 HTTP 请求统一跳转到主域名。客户端直接配置 HTTPS，避免依赖重定向。

- 交接时两套证书均在 **北京时间 2027-03-23 14:59:59** 到期。请以正在使用的证书为准。续期时下载 Nginx 版，核对域名及证书和私钥是否配对，保留可回退的旧文件，替换相应文件。先验证配置，通过后再重载 Nginx 并复查三个域名。
- Web 页脚使用 [京ICP备2026092562号-1](https://beian.miit.gov.cn/)。版本发布后核对三个入口的登录页和工作台。公安联网备案由运营方另行办理，办理状态以运营方为准。
- 密钥、`.env`、证书、数据库及采集文件留在服务器。仓库只保留代码和模板。

## 2. 本地开发与数据库升级

从仓库根目录运行 `./start_server.sh`。首次创建环境时可以用 `SWALLOWCARE_PYTHON=python3.12 ./start_server.sh --setup` 指定已安装的解释器。默认 `python3` 需提供 `hashlib.scrypt`。若默认版本不兼容且本地已有 `uv`，脚本会查找已安装的兼容版本。已有虚拟环境会保留。

本地可访问 [交互文档](http://127.0.0.1:8000/docs) 和 [健康检查](http://127.0.0.1:8000/health)。在仓库根目录运行 `./start_server.sh --test` 验证后端。前端运行方式见 [coss-ui](../coss-ui/README.md)。

### 现有数据库升级至 Phase 2

暂停旧服务写入并备份数据库。非容器环境使用服务的同一个 `DATABASE_URL`，在 `backend/` 下运行 `.venv/bin/python -m app.phase2_migration`，再启动新版本。当前 [Dockerfile](./Dockerfile) 会在 API 容器启动时运行该迁移。已有数据库服务运行时也可按需执行 `docker compose run --rm --no-deps api python -m app.phase2_migration`。

该迁移调整缺测字段的可空性及签名字段的默认值，保留既有记录。已升级的 SQLite、MySQL 或 PostgreSQL 库可重复运行该命令。新建库通过模型直接使用新结构。复诊日程读取已有处方和档案，无需回填历史日期。

## 3. 维护者选定版本后的发布顺序

1. 记录当前版本，备份数据库、`backend/storage/`、`backend/.env`、证书及上一版静态资源。保留 Compose 的项目名与数据库卷。初次部署按 `.env.example` 创建服务器专用配置，已有环境沿用原文件。检查 `JWT_SECRET_KEY`、`WORKSTATION_API_KEY`、`MYSQL_PASSWORD` 与 `MYSQL_ROOT_PASSWORD`，关闭演示数据初始化。
2. 保留完整目录结构。API 容器挂载 `../cloud_web` 和 `../clinical_web`，Nginx 挂载 `../coss-ui/dist`。先在独立构建目录生成新版静态文件，随选定版本一起发布。若构建机与服务器分开，请同步构建产物及对应版本的代码，保留服务器专用文件。
3. 确认已安排变更窗口后再运行服务器命令。先验证接口和 Nginx 配置，再核对页面。仓库根目录下的构建命令如下。

```bash
cd coss-ui
npm ci
npm run build:preview
test -s dist/index.html
```

在服务器的 `backend/` 目录执行。首次部署需准备好第 1 节的两套证书和对应私钥。

```bash
set -e
test -s ../coss-ui/dist/index.html
docker compose config --quiet
docker compose up -d --build
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload
docker compose ps
```

API 完成数据库迁移并启动后，检查三个域名。每个健康检查均应返回 HTTP 200 和 `"status":"ok"`。在浏览器打开三个 Web 入口，核对 `/preview/assets/` 脚本、备案链接、登录和授权范围。

```bash
for host in swallowlab.cn www.swallowlab.cn api.swallowlab.cn; do
  curl -fsS --max-time 10 "https://$host/health" || exit 1
  printf '\n'
done
```

若切换失败，保留日志并恢复同一套上一版代码与静态产物，再复查 Nginx 配置、接口和页面。如涉及不兼容的数据变更，由维护者确认恢复范围，保护发布后的新记录。不要删除数据库卷或在生产库运行演示初始化。

### HTTP 仅供本机或 SSH 转发验证

只在隔离测试环境使用以下覆盖层。它将 Nginx 端口替换为 `127.0.0.1:8080`，线上 HTTPS 实例保持默认 Compose 配置。

```bash
docker compose -f docker-compose.yml -f docker-compose.http.yml up -d --build
curl -fsS http://127.0.0.1:8080/health
```

如需从另一台电脑验证，可用 `ssh -L 8080:127.0.0.1:8080 <user>@<server>`，再访问 `http://127.0.0.1:8080/`。

## 4. 微信小程序联调

这部分供小程序前端同学操作，代码与微信公众平台配置分开维护。

1. 微信公众平台 → 开发管理 → 开发设置 → 服务器域名，将 `https://api.swallowlab.cn` 加入 `request` 合法域名。若调用 `wx.uploadFile` 或 `wx.downloadFile`，也填入对应类别。现有小程序交接范围无需配置 WebSocket。
2. 在小程序 `utils/request.js` 中设置 `const API_BASE_URL = "https://api.swallowlab.cn"`，后续路径沿用 `/api/v1/...`。
3. 在微信开发者工具的本地设置中取消勾选跳过合法域名、TLS 和 HTTPS 证书校验的选项。
4. 在 `miniprogram/project.config.json` 使用正式 AppID。`WECHAT_APP_SECRET` 只放服务器配置。
5. 先验证 [API 健康检查](https://api.swallowlab.cn/health)，再按 [登录契约](../docs/02_REST_API契约与鉴权速查表.md) 使用分配的账号、密码和明确的隐私同意获取 `access_token`。之后携带 `Authorization: Bearer <access_token>` 请求获授权的接口。

当前真机联调采用账号密码登录。按现有 [认证代码](./app/routers/auth.py)，生产环境传入 `wx_code` 时，缺少密钥会返回 `503`，配置后仍会返回 `501`，直至实现 `jscode2session`。`demo_role` 在生产环境返回 `403`。这些状态对应已通过同意校验的请求。
