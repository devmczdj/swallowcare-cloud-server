# 咽安护 SwallowCare · 云端数据管理与安全中间层服务（Server Edition）

**简体中文** · [English](./README.en.md)

本仓库是从多模态吞咽监测与分析系统总工程中抽离出的**独立云端服务器与 Web 管理后台仓库**（不含移动端 UI 设计稿、微信小程序前端与个人论文附件），供团队后端/云端成员独立开发、联调、容器化部署与 Fork 协作。

---

> **当前开发状态**：上游四通道采集设备为课题组样机；**PC 信号分析上位机尚未开发（in development / from scratch）**；本仓库云端平台**已上线并开源**（https://swallowlab.cn）。另有并行硬件研究路线：面向四通道吞咽采集的下一代低功耗专用模拟前端/SoC（in research）。

**MSFS v1.0 研究对接**　见[上位机任务、窗口特征与训练导出](./docs/05_MSFS窗口特征与训练导出.md)。本分支的研究流程只上传特征和标注，原始数据完整保留在本地。下文的原件归档与 `--simulate` 适用于旧临床流程。研究任务请使用专用工具。

**临床工作台预览** · 参阅 [OpenMRS 3 功能对照与验收](./docs/03_OpenMRS3对照与验收.md)、[本地启动和浏览器测试](./coss-ui/README.md) 及 [正式域名和小程序联调](./backend/DEPLOY_TENCENT_CLOUD.md)。新版 `/preview/` 独立构建，现有 `/web/` 和 `/console/` 保留。分支代码需由维护者合并、构建、部署后才会影响线上页面。

**小程序三端联调**　从[接入顺序、请求示例和真机验收清单](./docs/04_小程序三端联调与验收.md)开始。当前分支支持本人逐餐记录、家属跟进与医护回访。升级前请先阅读[数据库迁移与回退说明](./backend/sql/README.md)。小程序的监测记录与报告仍为只读。

## 一、系统定位与 V1.0 架构红线

```text
[STM32 多模态采集终端（样机）] ──(USB-CDC / SD卡 .bin)──▶ [PC 上位机临床工作站（规划/开发中，尚未交付）]
                                                    - 目标职责：承担 100% 信号滤波与吞咽事件识别
                                                    - 生成 64 位 SHA-256 校验码与结构化指标
                                                    - 携带 X-Workstation-Key 单向 HTTPS 推送
                                                               │
                                                               ▼
[微信小程序四域客户端] ◀──(HTTPS REST + JWT/RBAC)──▶ [本仓库：云端数据管理与安全中间层（已上线）]
                                                    - FastAPI + SQLAlchemy + MySQL 8 / SQLite
                                                    - 强制 CLOUD_SIGNAL_ANALYSIS_ENABLED = False（只存不管算）
                                                    - 64 位 SHA-256 逐位核验、幂等续传、冷存储归档与不可删改审计
                                                    - 挂载 /web/「咽安护数据中心」多科室 Web 管理后台
```

---

V1.0 默认关闭云端分析和 V2.0 遥测。上位机可直接回写计算结果。仅在联调需要时，为服务进程设定 `CLOUD_SIGNAL_ANALYSIS_ENABLED=true` 以启用内置插件，或设定 `V2_TELEMETRY_ENABLED=true` 以接收 4G 遥测，然后重启服务。演示 4G 吞咽分级需要同时启用两项。4G 脚本默认发送 normal 场景。

已有 MySQL 库若用独立 SQL 脚本建表，可执行 `ALTER TABLE swallow_sessions ALTER COLUMN source_mode SET DEFAULT 'usb_realtime'` 对齐后续直接插入的默认来源。历史记录保留原值。

## 二、仓库目录结构

```text
swallowcare-cloud-server/
├── start_server.sh                        # 本地一键环境初始化、启动服务、运行测试与模拟推送脚本
├── README.md                              # 服务端工程总览与快速上手说明
├── backend/                               # FastAPI 云端核心服务
│   ├── app/
│   │   ├── main.py                        # FastAPI 入口、/health、/api/v1/cloud-hub/summary 及 /web 挂载
│   │   ├── config.py                      # 环境变量、安全红线阈值与零云端算法开关
│   │   ├── database.py                    # SQLAlchemy 引擎（本地默认 SQLite，生产无缝切换 MySQL 8）
│   │   ├── models.py                      # 核心业务与审计表 ORM 模型
│   │   ├── schemas.py                     # Pydantic v2 请求/响应数据契约
│   │   ├── security.py                    # JWT 签发校验与密码/令牌安全工具
│   │   ├── simulator.py                   # 轻量启动期演示数据（SEED_DEMO_DATA=1 时才写入）
│   │   ├── clinical_queue.py              # 按授权范围批量读取分诊、评估与复核数据
│   │   ├── followups.py                   # 已签处方和档案中的复诊日期
│   │   ├── clinical_seed.py               # 主临床演示数据集（仅本地 SQLite）
│   │   └── routers/                       # 模块化业务路由（workstation / admin / auth / devices / patient / family / hospital / v1_portal / streams）
│   ├── sdk/
│   │   └── cloud_uploader.py              # V1.0 PC 上位机单向断点续传与 SHA-256 校验客户端 SDK（零第三方依赖）
│   ├── scripts/
│   │   ├── simulate_workstation_push.py   # 模拟 PC 上位机上传原始数据+评估结果（支持防篡改 422 演练与拆分上传）
│   │   └── simulate_4g_push.py            # V2.0 无线遥测演进接口模拟推送脚本
│   ├── sql/
│   │   └── schema.sql                     # SQLite 建表参考，其他数据库使用 SQLAlchemy 迁移
│   ├── nginx/
│   │   └── swallowcare.conf               # 生产环境 Nginx TLS 1.2/1.3 反向代理配置（64MB 上传限额）
│   ├── tests/
│   │   └── test_api_e2e.py                # 端到端契约、RBAC 权限隔离、SHA-256 防篡改与审计全量测试
│   ├── Dockerfile                         # FastAPI 生产容器镜像定义
│   ├── docker-compose.yml                 # MySQL 8.0 + FastAPI + Nginx 一键编排文件
│   ├── DEPLOY_TENCENT_CLOUD.md            # 腾讯云轻量应用服务器 + SSL + 域名备案部署手册
│   ├── .env.example                       # 环境变量配置模板
│   └── requirements.txt                   # Python 依赖锁定清单
├── cloud_web/                             # 当前演示版「咽安护数据中心」（挂载于 /web/）
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── clinical_web/                          # 临床控制台（挂载于 /console/）
├── coss-ui/                               # 临床工作台与数据中心（React + Vite，Nginx 挂载于 /preview/）
│   ├── e2e/                               # 独立临时数据库与 Playwright 交互测试
│   ├── src/                               # 页面、组件与实时 API 适配
│   └── README.md                          # 启动方式与迁移边界
└── docs/                                  # 服务端协作规范、REST API 契约与数据库血缘图
    ├── 01_云端架构与团队协作边界.md
    ├── 02_REST_API契约与鉴权速查表.md
    ├── 03_OpenMRS3对照与验收.md
    ├── 04_小程序三端联调与验收.md
    └── diagrams/
        ├── 01_SwallowCare_EndToEnd_Data_Architecture.html
        └── 02_SwallowCare_Data_Lineage_and_DB_Map.html
```

---

## 三、3 分钟本地快速启动与自检

### MSFS 本地模拟验收

从仓库根目录执行。已有虚拟环境请同步新依赖。输出目录需为新目录。

```bash
./start_server.sh --setup
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cd backend
.venv/bin/python -m scripts.msfs_demo scripts/runtime/full-demo
.venv/bin/python -m scripts.read_msfs_training scripts/runtime/full-demo/L2.parquet --allow-simulated
```

演示会启动临时本机 HTTPS 服务，自动生成、上传并核对逐窗与逐事件的 Parquet 和 JSONL 文件。默认模拟一秒，共 334 个窗口。真实上位机须自行完成标定、特征提取和事件复核。

### 方式 1：使用根目录一键脚本（推荐，macOS / Linux）

```bash
# 需要带 hashlib.scrypt 的 Python。首次安装可通过 SWALLOWCARE_PYTHON 指定解释器
chmod +x ./start_server.sh

# 1. 自动创建 backend/.venv 虚拟环境、安装依赖并启动服务（默认 127.0.0.1:8000）
./start_server.sh

# 2. 另开终端：运行全套端到端自动化测试（验证 RBAC 隔离、SHA-256 校验、跨端同步闭环）
./start_server.sh --test

# 3. 另开终端：模拟 PC 上位机向云端推送一次真实格式的原始文件与吞咽评估结果
./start_server.sh --simulate
```

### 方式 2：手动在 `backend/` 下运行（跨平台通用）

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 运行自动化测试
.venv/bin/pytest -v

# 启动开发服务器（零配置默认使用本地 SQLite）
# 如需轻量演示数据，请显式设置 SEED_DEMO_DATA=1
SEED_DEMO_DATA=1 \
.venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

启动后可直接访问：
- **当前演示版云端管理后台**：`http://127.0.0.1:8000/web/`
- **临床控制台** · `http://127.0.0.1:8000/console/`
- **coss UI 临床工作台与数据中心（开发预览）**：运行 `./start_coss_ui.sh`，默认把 `/api` 代理到 `http://127.0.0.1:8000`
- **Swagger / OpenAPI 交互文档**：`http://127.0.0.1:8000/docs`（JSON 契约导出：`http://127.0.0.1:8000/openapi.json`）
- **云端汇总台账接口**：`http://127.0.0.1:8000/api/v1/cloud-hub/summary`
- **系统健康与架构自检接口**：`http://127.0.0.1:8000/health`

演示数据有两套，边界如下：
- `backend/app/clinical_seed.py` 是主临床演示数据集，用于完整病例、波形和审计演示；
- `backend/app/simulator.py` 是启动期轻量数据，仅当 `SEED_DEMO_DATA=1` 时写入；
- 两套数据都只允许本地 SQLite，生产环境和非 SQLite 数据库会直接拒绝；
- `start_server.sh` 仅在未显式指定 `DATABASE_URL` 的开发模式下自动打开 `SEED_DEMO_DATA`。

---

## 四、模拟推送与安全红线演练命令

服务启动后，可使用内置脚本独立验证全部核心链路（无需等待硬件或小程序前端）：

```bash
cd backend

# 1. 推送标准平稳吞咽数据包（带模拟水印 is_simulated=true）
.venv/bin/python scripts/simulate_workstation_push.py --scenario normal

# 2. 推送需关注（吞咽延迟/高频湿音偏高）数据包
.venv/bin/python scripts/simulate_workstation_push.py --scenario attention

# 3. 推送标记为实机入库的数据（实时累加至 /web/ 与 /api/v1/cloud-hub/summary 台账计数）
.venv/bin/python scripts/simulate_workstation_push.py --real-flag

# 4. 演练传输篡改拦截：伪造 SHA-256 尾号，验证云端返回 HTTP 422 拒收并写入 audit_logs
.venv/bin/python scripts/simulate_workstation_push.py --tamper-drill
```

---

## 五、生产部署与微信小程序联调

按照 [腾讯云部署手册](./backend/DEPLOY_TENCENT_CLOUD.md) 构建 `coss-ui/dist`，保留服务器的 `.env`、两套证书及持久化数据。Compose 依赖相邻的三个 Web 目录。小程序使用 `https://api.swallowlab.cn`，Web 使用同源 `/api`。

```bash
curl -fsS https://api.swallowlab.cn/health
```

---

## 六、团队协作与 Git 同步约定

1. **数据库向后兼容铁律**：`backend/sql/schema.sql` 与 `backend/app/models.py` 为跨端共享基座。新增字段请使用向后兼容方式（可空或带 `DEFAULT`），**严禁重命名或删除已有表/列**，以免破坏小程序端或上位机网关契约。
2. **模块分工隔离**：
   - 云端管理台与院级组织管理：聚焦 `cloud_web/`、`backend/app/routers/admin.py` 与 `/api/v1/cloud-hub/summary`；
   - 小程序四域与上位机网关接口：聚焦 `backend/app/routers/{auth,devices,patient,family,hospital,workstation,v1_portal}.py`；
3. **提交前必跑测试**：每次修改路由或模型后，请执行 `./start_server.sh --test` 和 `git diff --check`。工作台改动另跑 [前端测试](./coss-ui/README.md)。

---

## 七、Roadmap（与项目整体研发状态对齐）

- **PC signal-analysis workstation (in development)**：从零构建 PC 端信号分析与吞咽事件识别工作站，完成多采样率接入（双路肌电各 1 kHz / PVDF 128 Hz / 音频 16 kHz）、时钟漂移对齐、伪迹剔除、连续事件分离与协议评分，并与本云端平台端到端集成（保持幂等上传、5 角色 RBAC、审计日志、SHA-256 完整性校验及云端零算法/非诊断红线不变）。目标评估协议为 T0–T5（每人 25 条记录；拟在伦理审批下开展 20–30 名健康成人研究，非已完成数据集）。
- **Next-gen low-power acquisition front-end/SoC (in research)**：并行研究面向四通道吞咽采集的下一代低功耗专用模拟前端/SoC 方案（多通道同步采样、片上时间戳、抗干扰）；目前处于研究阶段，非既有成果。
