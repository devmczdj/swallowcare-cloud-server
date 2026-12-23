# 咽安护 SwallowCare · 腾讯云轻量应用服务器一键部署与备案手册

## 1. 本地开发秒启（SQLite，零配置）

```bash
cd backend
.venv/bin/uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- 在线 OpenAPI 3.0 交互文档：`http://127.0.0.1:8000/docs`
- 健康检查：`http://127.0.0.1:8000/health`
- 运行全量端到端测试：`.venv/bin/pytest -v tests/test_api_e2e.py`

### 现有数据库升级至 Phase 2

暂停旧服务并备份数据库。使用服务的同一 `DATABASE_URL`，在 `backend/` 下运行 `.venv/bin/python -m app.phase2_migration`，再启动新版本。容器环境可用 `docker compose run --rm --no-deps api python -m app.phase2_migration`，并保持数据库服务运行。

此步骤仅修改缺测字段的可空性及签名字段的默认值，保留既有记录。旧版本上线前若要回退，可恢复升级前备份。已升级的 SQLite、MySQL 或 PostgreSQL 库可重复运行该命令。新建库通过模型直接使用新结构。

---

## 2. 腾讯云部署前必须提前启动的 3 件事（防卡脖子）

1. **选购服务器**：腾讯云 **轻量应用服务器**（2 核 2G/4G，Ubuntu 22.04 / Docker 应用镜像，校园/轻量套餐一年约数百元，完全满足本科毕设与医院小样本实测）。
2. **域名购买与 ICP 备案（建议 12 月初前提交）**：
   - 微信小程序真机体验版/正式版**强制要求已备案的 HTTPS 域名**，不能直接填公网 IP。
   - 域名备案通常耗时 **7–20 个工作日**，越早提交越好。
3. **申请免费 SSL 证书**：在腾讯云 SSL 证书控制台申请免费 TrustAsia DV 证书（Nginx 版），下载 `.pem` 与 `.key` 放入 `backend/certs/` 并命名为 `fullchain.pem`、`privkey.pem`。

---

## 3. 服务器一键上线命令

```bash
# 1) 上传 backend 目录到腾讯云服务器 /opt/swallowcare/backend
cd /opt/swallowcare/backend
cp .env.example .env
# 编辑 .env：填写强随机 JWT_SECRET_KEY、WORKSTATION_API_KEY、数据库密码及小程序凭证
# API 与 /web/ 同域时无需配置 CORS；有独立前端时设置 CORS_ALLOWED_ORIGINS=https://实际前端域名

# 2) 替换 nginx/swallowcare.conf 中的 api.yourdomain.com 为你的已备案域名
# 3) 放入 SSL 证书到 ./certs/fullchain.pem 与 ./certs/privkey.pem

# 4) 启动 MySQL 8 + FastAPI + Nginx HTTPS 全栈容器
docker compose up -d --build

# 5) 验证线上 HTTPS 健康检查
curl https://api.yourdomain.com/health
```

### HTTP 仅限本机验证或 SSH 转发

域名和 SSL 证书就绪前，可临时启用 HTTP 测试覆盖层：

```bash
docker compose -f docker-compose.yml -f docker-compose.http.yml up -d --build
```

该覆盖层只把 Nginx 发布到 `127.0.0.1:8080`，不会监听公网 `80` 端口。可在服务器本机访问 `http://127.0.0.1:8080/health`，或通过 SSH 转发后在自己电脑打开：

```bash
ssh -L 8080:127.0.0.1:8080 <user>@<server>
```

然后访问 `http://127.0.0.1:8080/`。如需公网或微信小程序访问，必须使用 `docker-compose.yml` 与 `nginx/swallowcare.conf` 暴露 HTTPS 443，禁止把 HTTP 测试入口直接开放到公网。

---

## 4. 微信公众平台后台配置（导师账号就绪后操作）

1. 登录微信公众平台 → **开发管理 → 开发设置 → 服务器域名**：
   - `request 合法域名` 添加：`https://api.yourdomain.com`
2. 在前端 `miniprogram/utils/config.js` 中，将 `API_BASE_URL` 由本地 `http://127.0.0.1:8000` 切换为 `https://api.yourdomain.com`。
3. 在 `miniprogram/project.config.json` 中，将 `"appid": "touristappid"` 替换为导师提供的正式 `AppID`。
4. 微信开发者工具点击 **上传** → 微信公众平台设为 **体验版** → 生成体验版二维码，导师、同学与医院合作医生微信扫码即可在真机上全流程联调！

---

## 5. 当前线上部署（2026-12-23 起，已启用 HTTPS）

- **域名**：`swallowlab.cn` / `www.swallowlab.cn`（站点与 API 同域）、`api.swallowlab.cn`（小程序 `request 合法域名` 专用）
- **证书**：腾讯云免费 DV 证书（90 天有效），放在服务器 `/opt/swallowcare/backend/certs/`：
  - `swallowlab.pem` / `swallowlab.key` —— SAN：`swallowlab.cn`、`www.swallowlab.cn`
  - `api.pem` / `api.key` —— SAN：`api.swallowlab.cn`
- **Nginx**：`nginx/swallowcare.conf`（80 全量 301 到 HTTPS；443 按 `api.` / 主站分流，`/preview/` 挂载 `coss-ui/dist`）
- **启动**：`docker compose up -d`（不再叠加 `docker-compose.http.yml`）；轻量服务器防火墙需放行 TCP 443
- **续期**：证书到期前在腾讯云 SSL 控制台重新申请免费证书（自动 DNS 验证），下载 Nginx 版替换 `certs/` 下对应文件后 `docker compose restart nginx`
