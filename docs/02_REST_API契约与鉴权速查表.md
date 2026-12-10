# 咽安护（SwallowCare）云端 REST API 契约与鉴权速查表

> 启动本地服务后，可随时访问 `http://127.0.0.1:8000/docs` 查看交互式 Swagger UI，或请求 `http://127.0.0.1:8000/openapi.json` 导出最新机器可读 OpenAPI 3.0 Schema。

---

## 一、全局认证方式与标准状态码

### 1. 两类独立身份凭证
| 调用方 | HTTP 请求头 | 配置项 / 获取方式 | 适用路由范围 |
| :--- | :--- | :--- | :--- |
| **PC 上位机临床工作站** | `X-Workstation-Key: <key>` | 环境变量 `WORKSTATION_API_KEY`（开发有默认值，生产须配置独立密钥） | 工作站上传及结果接口、`/api/v1/streams` 的业务接口（算法契约公开）、V2.0 `/api/v1/devices/telemetry/ingest`（默认关闭） |
| **小程序四域用户 / Web 管理员** | `Authorization: Bearer <jwt>` | 调用 `POST /api/v1/auth/wx-login` 换取 JWT（含 `role`: `patient` \| `family` \| `doctor` \| `slp` \| `nurse` \| `admin` \| `researcher`） | `/api/v1/auth/*`, `/devices/*`, `/patient/*`, `/family/*`, `/hospital/*`, `/admin/*`, `/portal/*` |

### 2. 标准 HTTP 响应码约定
- `200 / 201`：业务成功（幂等重试命中时返回 `200` 且含 `"deduplicated": true`）
- `400`：请求参数业务校验不合法
- `401`：缺失或无效的 `Bearer JWT` / `X-Workstation-Key`
- `403`：RBAC 角色权限不足或非绑定患者越权访问（如患者/家属访问 `/hospital/*` 或 `/admin/*`）
- `404`：设备 SN、会话或患者记录不存在
- `409`：并发状态冲突（如多亲属同时抢单确认同一条异常告警）
- `422`：请求体 Schema 校验失败，或**原始文件 SHA-256 完整性核验不一致（防篡改拒收并写审计日志）**

---

## 二、核心路由分组速查

### 1. 系统健康检查与云端管理后台汇总
| Method | Path | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | 公开 | 返回服务版本、V1.0 单向通信声明与 `cloud_signal_analysis_deployed: false` 状态 |
| `GET` | `/api/v1/cloud-hub/summary` | `admin` JWT | 兼容旧 `/web/` 的只读汇总；所有计数与明细直接来自数据库，不再包含基准台账。新客户端优先使用 `/api/v1/cloud-hub/live` |
| `GET` | `/web/` | 静态资源 | 「咽安护数据中心」云端管理平台 Web 界面 |

### 2. V1.0 PC 上位机核心数据网关（`routers/workstation.py`）
| Method | Path | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/workstation/contract` | 公开 | 导出上位机单向数据上传 JSON Schema 与统一阈值契约 |
| `POST` | `/api/v1/workstation/raw-files/upload` | `X-Workstation-Key` | 上传原始采集文件（Base64 + `expected_sha256` + `idempotency_key`），核验一致后落盘 `storage/raw_files/` 并写审计 |
| `POST` | `/api/v1/workstation/results/ingest` | `X-Workstation-Key` | 入库上位机本地计算完成的吞咽事件序列、核心指标与评估摘要（云端零算法） |
| `GET` | `/api/v1/workstation/raw-files/{file_code}/download` | `admin` / `doctor` / `slp` / `researcher` JWT 或 `X-Workstation-Key` | 受控下载原始波形文件，响应头附带 `X-Content-SHA256` 并记录下载审计 |

### 3. 云端组织、设备与科研管理后台（`routers/admin.py`）
| Method | Path | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/overview` | `admin` / `researcher` | 平台全局机构数、设备在线率、会话总量与高风险统计 |
| `GET` / `POST` | `/api/v1/admin/organizations` | `admin` | 查询或新建合作医院科室/科研实验室组织档案 |
| `GET` / `POST` | `/api/v1/admin/devices` | `admin` | 全平台设备生命周期台账查询与新终端 SN 入库登记 |
| `GET` | `/api/v1/admin/audit-logs` | `admin` | 查询不可删改全链路安全审计日志（上传、拒收、下载、处方、建档） |
| `GET` | `/api/v1/admin/research-export` | `admin` / `researcher` | 0-PII 科研脱敏数据集导出（隐去真实姓名/手机号，仅保留 `patient_uuid` 与客观指标） |

### 4. 认证合规与设备接入（`routers/auth.py`, `routers/devices.py`）
| Method | Path | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/wx-login` | 公开 | 微信 code 登录（开发环境支持 `demo_role` 快捷签发各角色测试 Token） |
| `GET` | `/api/v1/auth/me` | 全登录角色 | 获取当前用户信息、绑定患者与隐私设置；患者本人账号额外返回 `profile`（出生年份资料） |
| `PATCH` | `/api/v1/auth/me/profile` | 仅患者本人绑定账号 | 在个人资料中补录或更正出生年份（1920–2020）；家属与医护返回 `403` |
| `POST` | `/api/v1/auth/accept-self-invite` | 公开（一次性邀请码 + 微信 code） | 接受主照护人生成的本人邀请，创建 `role=patient` 账号并建立本人绑定；请求体必须包含非空 `wx_code` |
| `POST` | `/api/v1/auth/clinician-verify` | 登录用户 | 医护工牌与医院科室身份核验 |
| `POST` | `/api/v1/devices/bind` | 登录用户 | 扫码机身 SN 绑定受试者并建立照护关系；绑定不收集出生年份，旧客户端携带 `birth_year` 时会被忽略 |
| `GET` | `/api/v1/devices/{device_sn}/self-check` | 登录用户 | 查询终端通道状态、佩戴贴合与最近同步心跳 |

### 5. 病患适老端、家属看护端与医护工作端（`patient.py`, `family.py`, `hospital.py`, `v1_portal.py`）
| 分域 | 代表路由前缀 | 核心能力与安全约束 |
| :--- | :--- | :--- |
| **小程序 V1.0 只读门户** | `/api/v1/portal/*` | `/devices`、`/records`、`/records/{id}/report`、`/trends`、`/reports/latest` 纯只读查询上位机归档结果 |
| **病患适老端（域 1）** | `/api/v1/patient/*` | 安心首页、纯中文配餐指引（自动将 IDDSI 等级转译为“芝麻糊流质状 + 勺数”，严禁出现英文缩写与波形）、每日打卡、7 区域佩戴舒适度、EAT-10 自评（允许患者本人或已绑定家属/护工代填，记录会标注填写人与关系） |
| **家属看护端（域 2）** | `/api/v1/family/*` | 远程看护看板、恢复趋势、异常告警多亲属防重拨抢单回执（并发冲突 `409`）、增稠粉动态算勺器、粤语/普通话亲情语音叮嘱 |
| **临床医护端（域 3）** | `/api/v1/hospital/*` | 姓名强制脱敏分诊台（如 `张*国`）、客观评估总览、5s 降采样四通道波形切片复核双签、在线签发 IDDSI + CTAR 处方（实时联动患者与家属端）、床旁 WST/V-VST/FOIS 量表与 MDT 工单 |

### 6. 患者资料补录、自评与家属代填

| Method | Path | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- |
| `PATCH` | `/api/v1/auth/me/profile` | 仅患者本人绑定账号 | 个人资料写入口；请求体 `{"birth_year": 1958}`，返回 `profile` |
| `PUT` | `/api/v1/patient/{patient_id}/birth-year` | 仅患者本人绑定账号 | 兼容别名，内部与个人资料入口共用同一校验与审计逻辑 |
| `POST` | `/api/v1/family/{patient_id}/self-invite` | 仅主照护人 | 生成 24 小时一次性本人邀请码；患者已有本人账号时返回 `409` |
| `POST` | `/api/v1/patient/{patient_id}/comfort-7pt` | 患者本人，或已绑定该患者的 `family` 账号（含 `caregiver` 护工） | 提交 7 区域佩戴舒适度；未绑定返回 `403` |
| `POST` | `/api/v1/patient/{patient_id}/eat10` | 患者本人，或已绑定该患者的 `family` 账号（含 `caregiver` 护工） | 提交 EAT-10；未绑定返回 `403` |

- 患者端首页 `GET /api/v1/patient/{patient_id}/home` 返回 `birth_year` 与 `needs_birth_year`；后者为 `true` 时应引导患者本人补录。
- `GET /api/v1/auth/me` 的 `profile` 包含 `patient_id`、`birth_year`、`needs_birth_year`、`birth_year_updated_at`、`age`；家属与医护账号的 `profile` 为 `null`。
- 每次实际修改都会更新 `patients.birth_year_updated_at` 并写入审计动作 `patient_birth_year_update`；审计只记录“患者本人更新了出生年份”，不保存具体年份。
- 本人邀请码只保存 SHA-256 哈希，不保存明文；每位患者最多一个 `relation_role="patient"` 的本人绑定。
- 接受邀请时必须提交 `invite_code`、非空 `wx_code` 与 `accept_consent`；服务端先校验 `wx_code`，缺失返回 `422`、仅含空白返回 `400`，且不会消费邀请码。
- 接受邀请成功返回标准登录响应，并附带 `patient_id`、`profile`、`self_invite_accepted: true`；该 `wx_code` 对应同一开发环境账号，可用于后续 `POST /api/v1/auth/wx-login` 重新登录。
- **仅限开发环境**：当前 `wx_dev_<code[:24]>` 映射允许同一 `wx_code` 重复登录，仅用于本地联调。真实微信 `wx.login` 返回的 code 单次有效；接入正式 `jscode2session` 后，重新登录测试必须使用两个不同的 `wx_code`，并确认二者换取到同一个持久 `OpenID`，不能继续复用同一个 code。
- 生产环境在接入微信 `jscode2session` 前返回 `501`，避免把任意临时 code 当已认证身份。
- 患者本人提交时，记录 `recorded_by_role: "patient"`、`on_behalf: false`。
- 家属代填时，记录 `recorded_by_role: "family"`、`on_behalf: true`，并保存 `recorded_by_user_id`、`recorded_by_name` 与照护关系。
- 护工代填同样保留 `recorded_by_role: "family"`，但 `payload_json.submitted_by.relation_role` 为 `caregiver`；医生端通过 `proxy_role` 显示“护工代填”，其余绑定显示“家属代填”。
- 两个接口的响应新增 `on_behalf`、`filled_by`、`filled_by_relation`；原响应字段保持不变。
- 医生端 `GET /api/v1/hospital/patients/{patient_id}/profile` 的 `five_scales.*[]` 新增 `recorded_by_name`、`on_behalf`、`relation_label`、`proxy_role`，用于在量表轨迹中区分“家属代填 / 护工代填”。
- 家属端 `GET /api/v1/family/{patient_id}/trends` 的 `eat10_history[]` 新增 `recorded_by_name`、`on_behalf`、`relation_label`、`proxy_role`，属于向后兼容的增量字段。

---

## 三、时间字段与小程序兼容约定

- 后端数据库统一存储无时区 UTC；机器可读时间字段统一返回 ISO 8601 并以 `Z` 结尾。
- 临床控制台、旧数据中心和 coss UI 负责转换为 `Asia/Shanghai` 后显示。
- 为避免破坏已有小程序，下列展示字段保持旧格式，同时新增 `_iso` 机器字段：

| 接口 | 旧展示字段（保持不变） | 新增机器字段 |
| :--- | :--- | :--- |
| `GET /api/v1/family/{patient_id}/voice-and-spoon` | `voice_messages[].created_at`、`played_at`：`HH:MM`；`nurse_latest_feedback.created_at`：`MM-DD HH:MM` | 对应 `created_at_iso`、`played_at_iso` |
| `GET /api/v1/family/{patient_id}/followup-and-chat` | `nurse_messages[].created_at`：`MM-DD HH:MM` | `created_at_iso` |
| `GET /api/v1/family/{patient_id}/trends` | `eat10_history[].date`：`MM-DD` | `date_iso` |

- `POST /api/v1/devices/bind` 不再接收出生年份；患者档案默认记为“未登记”，由患者本人账号在个人资料中补录。

## 四、开发调试快捷获取测试 Token 示例

本地开发环境下（`SWALLOWCARE_ENV=development`），可直接用 `curl` 获取任意角色 Token 调试接口：

```bash
# 获取管理员 (admin) Token
curl -s -X POST http://127.0.0.1:8000/api/v1/auth/wx-login \
  -H "Content-Type: application/json" \
  -d '{"demo_role": "admin", "accept_consent": true}'

# 获取临床医师 (doctor) Token
curl -s -X POST http://127.0.0.1:8000/api/v1/auth/wx-login \
  -H "Content-Type: application/json" \
  -d '{"demo_role": "doctor", "accept_consent": true}'
```
