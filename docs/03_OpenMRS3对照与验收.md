# 咽安护临床工作台 · OpenMRS 3 对照与验收

2026-12-24 · [本次差异](https://github.com/swallowlab-cn/swallowcare-cloud-server/compare/e869ee32829abf158d5d2332a84e4ed0eac1c77e...feat/o3-clinical-workflow) · [前端运行说明](../coss-ui/README.md) · [接口契约](./02_REST_API契约与鉴权速查表.md) · [部署与域名](../backend/DEPLOY_TENCENT_CLOUD.md)

## 从哪个版本开始

分支建立时，`feat/coss-ui-foundation` 的 `e869ee3` 包含 `main` 的 `772b6a0`，另有两次提交加入语言切换、英文翻译和深色模式。另一个实验分支 `feat/web-ui-unification` 已包含在该版本历史中。新分支 `feat/o3-clinical-workflow` 基于 `e869ee3`。审阅时以此为基线可以单看本轮改动，直接与当时的 `main` 比较还会包含上述两次提交。

重点是医护登录后能尽快找到患者，分清当日计划与未处理工单，并从病历返回原来的工作列表。继续使用咽安护的 FastAPI、权限、数据模型和 coss UI。保留 `/web/`、`/console/` 与独立的 `/preview/`。本次未接入 OpenMRS 的身份系统、患者数据库或预约服务。

## 功能对照

参考 [OpenMRS 3 演示入口](https://o3.openmrs.org/openmrs/spa/login) 和下表中的官方源码、文档。登录后的流程依据公开源码对照，未使用真实患者资料，也未登录演示站核验功能。

| 参考 | 实验分支原有体验 | 本次调整 | 仍有差距 |
| --- | --- | --- | --- |
| [分步登录](https://github.com/openmrs/openmrs-esm-core/blob/7c95f08f7d4e793ec7dbaa868697f16a520d5852/packages/apps/esm-login-app/src/login/login.component.tsx) | 先看到空工作台，再点登录打开表单 | 账号、密码和隐私确认同屏显示，修改账号时清空密码和勾选状态，登录成功后加载工作台 | 微信正式身份校验仍待接入 |
| [患者检索](https://github.com/openmrs/openmrs-esm-patient-management/tree/5577619940711e583caa8614c1423681354ea97e/packages/esm-patient-search-app/src) | 有速搜和最近查看，快速结果有限 | 默认查当前诊区，支持全角编号、分级、待办、键盘选中和全部结果分页 | 检索基于已获授权且已加载的队列。大规模患者库仍需服务端检索和独立性能验证 |
| [患者信息栏](https://github.com/openmrs/openmrs-esm-patient-chart/blob/590dadc8db5b415988031ec18c0cf289f1dad057/packages/esm-patient-banner-app/src/banner/patient-banner.component.tsx) 与 [工作区](https://openmrs.atlassian.net/wiki/spaces/docs/pages/150930358/Workspaces) | 已有患者摘要、波形复核、处方和工作抽屉 | 从复诊列表进入已有病历，返回保留列表筛选。退出或失去工作台权限后清理会话上下文 | 继续沿用吞咽随访专用病历。多表单草稿及冲突处理还可完善 |
| [预约与日期视图](https://github.com/openmrs/openmrs-esm-patient-management/blob/5577619940711e583caa8614c1423681354ea97e/packages/esm-appointments-app/src/appointments.component.tsx) | 计划分散在处方和患者档案，缺日期时部分写入路径会填固定旧日期 | 新增北京时间七日复诊日程，区分计划来源、待核对与暂无计划。签发界面由医护选择时间，接口移除固定旧日期默认值 | 暂无排班、占号、改约、签到或失约记录。历史日期保持原样，需人工核实 |
| 咽安护 MDT 多学科协作 | 近期 30 条工单之外的任务难以查找，局部接口失败可能被误读为空 | 服务端按权限和条件筛选后分页，按全部授权待办统计。局部加载失败提示重试 | 翻页期间状态和权限会实时变化。刷新可获取新增工单 |

沿用上位机原有评估结果和临床分级规则。页面只展示计划日期及其来源，不能单凭计划日判断实际就诊情况。签发处方和处置工单仍受原角色权限约束。

## 建议验收顺序

在独立本地环境使用模拟数据。`npm run test:e2e` 会启动临时服务并自动覆盖以下场景，详见 [浏览器用例](../coss-ui/e2e/clinical.spec.ts)。无需在生产站点执行签发、切换账号或故障模拟。

1. **登录** · 打开 `/preview/?lang=zh`，确认账号、密码和隐私勾选框同时可见。修改账号后核对密码与勾选状态已清空。未确认隐私条款时不发送登录请求。首页只在切换语言时加载语言对话框。
2. **找患者** · 选择诊区后按 `/` 或 `Ctrl/⌘ + K`，先查当前诊区。展开全部结果，按分级和待办筛选。切到「查看全部诊区」也只能看到当前账号有权查看的患者。
3. **看日程** · 进入「复诊日程」，按日期或脱敏编号筛选。打开病历后返回，原搜索仍在。有效已签处方优先，无有效处方时使用档案。工作台签发前须手动选择复诊时间。其他客户端提交的处方缺少日期时，日程会标记「待核对」。
4. **查工单** · 浏览器测试在另一机构生成 37 张模拟工单。最早的 `PAGE-00` 可通过翻页、「待护师回访」及对应患者的「处方与工单」找到。查看某位患者时不混入其他患者的工单。
5. **试异常** · 模拟工单请求失败，日程仍可使用且有重试入口。工作台鉴权返回 `401` 或 `403` 后回到登录页，刷新或改用另一账号不会带出上次的病历或最近查看。旧后端缺少日程或分页元数据时隐藏日程或标明工单上限。
6. **核对上线入口** · 发布后检查 `/web/`、`/console/`、`/preview/` 页脚的 [京ICP备2026092562号-1](https://beian.miit.gov.cn/) 和三个域名的 `/health`。小程序由前端按 [域名交接](../backend/DEPLOY_TENCENT_CLOUD.md) 配置，需在真机上独立验收。

## 本地验证记录

| 检查 | 结果与边界 |
| --- | --- |
| [服务端测试](../backend/tests/test_api_e2e.py) | Python 3.9.25、3.11.18、3.12.16 的 SQLite 测试各 73 项通过。另在隔离的 MySQL 8.0.46 实例复测其中 9 项，覆盖范围隔离、批量读取、日期来源和工单查询等 |
| [旧控制台](../clinical_web/) 与 [新版前端](../coss-ui/src/lib/) | Node.js 单元测试分别 13、32 项通过，ESLint、TypeScript 和 `/preview/` 路径构建通过 |
| 浏览器 | 本机 Chrome 通过 20 个 Playwright 场景。包含中英文、深浅主题、窄屏、跨时区、旧接口和异常恢复。使用临时 SQLite 和模拟数据 |
| 登录首屏 | 对比分包前的 `32cb580` 和分包后的 `3b81e7e`，登录前默认加载的 JavaScript 从约 897 kB 降至 443 kB，构建工具估算 gzip 从约 281 kB 降至 146 kB。未计 CSS、字体、按需脚本或服务器网络耗时 |

### 分诊读取开销

使用本地合成数据，每人一台设备、一条当日监测记录和一张已签处方。直接调用 `get_mdt_triage(daily_monitoring=True)`，预热一次后取七次中位数，记录 SQLAlchemy 发出的 `SELECT`。统计不含 HTTP、鉴权和响应序列化。患者数为 1、6、50、200 时，原版分别读取 13、43、307、1207 次。本轮相同数据分别为 9 次，开启复诊信息后均为 10 次。

| 200 名模拟患者 | 原版 `e869ee3` | 批量读取后 | 加载复诊计划后 |
| --- | ---: | ---: | ---: |
| MySQL 8.0.46 | 172.6 ms | 8.3 ms | 9.4 ms |
| SQLite | 95.6 ms | 5.0 ms | 5.6 ms |

[后端回归测试](../backend/tests/test_api_e2e.py) 中的 `test_scoped_triage_batching_and_tied_session_order` 会检查增加患者后查询次数是否稳定。以上读数仅反映该数据分布下的本地实验。真实历史记录量和并发负载需另测。

## 下一步由维护者决定

- 合并前重点确认「计划待核对」在院内由谁负责，以及历史默认日期是否需要专项核对。若需要改约与到诊追踪，建议将预约状态、修改记录和经办人单独建模。
- 生产环境仍用账号密码联调。正式微信登录需要实现并验证 `jscode2session`。服务器证书、备案跟进和微信平台配置见部署手册。
- 本轮未在生产环境部署，未对真实患者或微信真机做验证，也未运行线上 Docker 编排。独立分支可先在预发布环境验收，再由维护者选择合并目标。
