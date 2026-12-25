# 咽安护 · 临床工作台与数据中心

`/preview/` 是 React、Vite、Tailwind CSS v4 和 coss UI 构建的独立预览入口。`/web/` 与 `/console/` 仍由 FastAPI 提供。功能边界和验收路线见 [OpenMRS 3 对照](../docs/03_OpenMRS3对照与验收.md)。

## 本地运行

从仓库根目录启动。后端使用带 `hashlib.scrypt` 的 Python，前端测试已在 Node.js 22.23 验证。首次运行使用独立的本地开发环境，勿连接生产数据库。

```bash
# 终端一
./start_server.sh

# 终端二，仍从仓库根目录开始
cd coss-ui
npm ci
npm run dev -- --host 127.0.0.1
```

也可以在根目录运行 `./start_coss_ui.sh` 启动前端。开发服务器把 `/api` 代理到 `http://127.0.0.1:8000`。后端端口变化时，在 `coss-ui/` 中用 `VITE_API_PROXY_TARGET=http://127.0.0.1:8765 npm run dev` 启动。

## 工作台

- 先输入账号，下一步再输入密码并阅读、确认隐私规范。完成登录后加载工作台。切换账号会清空密码和勾选状态，退出时清理已选患者和本次最近查看。
- 医师、言语治疗师和护师使用各自授权的临床队列。管理员还可查看总览、设备、报告、原始文件、成员与记录，台账来自 `/api/v1/cloud-hub/live`。
- 顶栏保留诊区、患者速搜与独立应用切换器。点击头像打开个人工作台，可查看同步状态、手动刷新、调整偏好或退出。
- 选择执业诊区后，用 `/` 或 `Ctrl/⌘ + K` 打开患者速搜。支持脱敏资料、编号和诊断检索，可展开筛选分级、待办与分页。扩大到全部诊区仍限当前账号有权查看的患者。
- 复诊日程按北京时间汇总已签处方或档案计划，支持七日视图、指定日期、已过日期、待核对和暂无计划。进入病历再返回可保留原筛选。
- MDT 工单可按阶段、诊区和患者查询。旧接口能力不足时，界面隐藏复诊入口或标明工单数量限制。部分数据加载失败时可单独看到错误并重新同步。
- 侧栏在窄屏变为抽屉，报告详情可跳转到对应原始文件。地址栏保留视图与语言。刷新病历仍需通过当前账号的权限检查。

## 验证和发布构建

```bash
# 从仓库根目录开始
./start_server.sh --setup
cd coss-ui
npm ci
npm test
npm run lint
npm run typecheck
npm run build:preview

# 首次使用 Playwright 时安装 Chromium
npx playwright install chromium
npm run test:e2e
```

若本机已有相容的 Chrome 或 Chromium，可跳过下载，直接运行 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/path/to/chrome" npm run test:e2e`。测试会重新构建 `/preview/` 并通过 `../backend/.venv/bin/python` 启动 `127.0.0.1:18768`。它使用临时 SQLite、临时文件目录、模拟病例和一次性口令，端口被占用时会停止。无需额外启动开发服务器。

正式路径使用 `npm run build:preview` 的整个 `dist/` 目录。发布与回退步骤见 [腾讯云部署手册](../backend/DEPLOY_TENCENT_CLOUD.md)。

## 多语言（与 OpenMRS 3 对齐）

- 右上角个人工作台抽屉内的语言行（未登录时右上角语言图标按钮）打开「更改语言」弹窗，交互对齐 OpenMRS 3 `ChangeLanguageModal`。
- 支持 `en`（English）与 `zh`（中文）。语言代码与 OpenMRS 3 的 `allowedLocales` 保持一致；O3 上游 `zh_TW.json` 当前为空，故不伪造繁体翻译。
- 语言检测优先级：`?lang=` 查询参数（如 `?lang=en`、`?lang=zh`）→ 本次会话语言 → `localStorage` 已保存默认语言 → 浏览器语言 → 默认中文。不支持的 `?lang=` 值（如 `fr`）会被跳过并继续检查后续有效偏好。
- 勾选「更新您的默认语言环境」写入 `localStorage` 并作为默认语言；取消勾选仅写入本次会话存储。若存储被浏览器策略禁用，会自动回退到 URL `?lang=` 参数。保存后页面刷新（对齐 O3 行为）。
- 地址栏同步视图参数时会保留合法的 `lang` 参数，分享链接刷新后不会丢失语言。
- 英文覆盖登录与隐私同意、分诊队列、复诊日程、工单筛选、患者病历、波形与工作区抽屉、管理员数据页、角色/状态格式化与常见后端报错；O3 官方语言包已有原词的条目原样使用官方英文，其余采用一致的临床英文。
- 当前多语言仅覆盖 `coss-ui/`。旧版 `/web/` 和 `/console/` 保留原有操作，并补充了备案链接。

### 英文作品集截图

仅在隔离的模拟数据环境运行 `npm run dev -- --mode portfolio`，打开 `/?lang=en`。该模式按已知种子值展示英文姓名、机构和备案链接文案，不适用于真实患者。普通构建保留原始身份字段和备案号。建议使用 1600 × 1100 视口及 2 倍像素密度，等待诊区切换提示消失后截图。

## 深色模式

- 默认跟随系统（`prefers-color-scheme`），登录页右上角可循环切换主题，登录后点击头像在个人工作台选择浅色、深色或跟随系统；选择写入 `localStorage` 的 `swallowcare.theme`，存储受限时保留当前会话内主题。
- 使用 Tailwind v4 `.dark` 变体与青黛轻染色中性灰语义变量（`--background`、`--card`、`--popover` 逐级抬亮，不用纯黑；正文用米白而非纯白）。正文与状态文字对比度均高于 WCAG AA 4.5:1。
- 四通道 Canvas 与趋势 SVG 使用语义变量绘制，切换主题时自动重绘；打印时强制切回白底深色字。

## coss UI 配置

- 组件由 shadcn CLI 从 `https://coss.com/ui/r/{name}.json` 拉取。
- 主题与基础组件位于 `src/components/ui/`，本地可改，不依赖运行时 npm 包。
- 设计 token 在 `src/index.css` 中覆盖为咽安护的青黛暖石色系。

新增 coss 组件示例：

```bash
npx shadcn@latest add @coss/table
```

注意：现有 `cloud_web/` 与 `clinical_web/` 仍是 FastAPI 直接托管的原生前端，此目录暂不替换它们，便于对比与回退。
