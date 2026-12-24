# 咽安护 · coss UI 新版数据中心

这个目录是隔离的 React + Vite + Tailwind CSS v4 + coss UI 前端工程。它已经接入真实管理员登录和 `/api/v1/cloud-hub/live` 实时账本，用于验证新版数据中心交互；现有 `cloud_web/` 与 `clinical_web/` 仍可原样运行，便于对照和回退。

## 本地运行

```bash
cd coss-ui
npm install
npm run dev
```

也可以在仓库根目录一键启动：

```bash
./start_coss_ui.sh
```

开发服务器默认运行在 Vite 端口，并将 `/api` 代理到 `http://127.0.0.1:8000`。先启动后端，再运行前端：

```bash
cd ..
./start_server.sh
```

如果后端跑在其他端口：

```bash
VITE_API_PROXY_TARGET=http://127.0.0.1:8765 npm run dev
```

生产构建：

```bash
npm run build
npm run lint
```

## 当前样板包含

- 可收起的左侧目录，状态写入 `localStorage`；窄屏使用左侧抽屉。
- 登录后点击右上角头像打开个人工作台，切换诊区、刷新数据、访问应用与帮助、调整偏好或退出。头像上的圆点表示同步状态。
- 数据总览、设备、报告、原始文件、成员与记录五个页面的 coss UI 版本。
- 评估报告详情使用右侧 Sheet，不再长期挤压表格；从报告可直接跳到对应原始文件并高亮。
- 管理员登录、隐私同意校验、错误提示和登录态恢复。
- 登录后读取 `/api/v1/cloud-hub/live`；未登录时只显示管理员登录引导，不展示示例 KPI、医院名或缓存账本。
- 实时成员名单、角色边界、操作记录和备注折叠。
- 栏目、科室范围和报告选中项写入地址栏，刷新或分享链接可恢复。
- 右下角操作提示、成功自动消失、错误常驻；不插入页面顶部挤动布局。

## 多语言（与 OpenMRS 3 对齐）

- 右上角个人工作台内的语言行（未登录时右上角语言图标按钮）打开「更改语言」弹窗，交互对齐 OpenMRS 3 `ChangeLanguageModal`。
- 支持 `en`（English）与 `zh`（中文）。语言代码与 OpenMRS 3 的 `allowedLocales` 保持一致；O3 上游 `zh_TW.json` 当前为空，故不伪造繁体翻译。
- 语言检测优先级：`?lang=` 查询参数（如 `?lang=en`、`?lang=zh`）→ 本次会话语言 → `localStorage` 已保存默认语言 → 浏览器语言 → 默认中文。不支持的 `?lang=` 值（如 `fr`）会被跳过并继续检查后续有效偏好。
- 勾选「更新您的默认语言环境」写入 `localStorage` 并作为默认语言；取消勾选仅写入本次会话存储。若存储被浏览器策略禁用，会自动回退到 URL `?lang=` 参数。保存后页面刷新（对齐 O3 行为）。
- 地址栏同步视图参数时会保留合法的 `lang` 参数，分享链接刷新后不会丢失语言。
- 英文覆盖登录与隐私同意、分诊队列、患者病历、波形与工作区抽屉、管理员数据页、角色/状态格式化与常见后端报错；O3 官方语言包已有原词的条目原样使用官方英文，其余采用一致的临床英文。
- 当前多语言仅覆盖 `coss-ui/`；旧版 `cloud_web/`（`/web/`）与 `clinical_web/`（`/console/`）保持原样。

## 深色模式

- 默认跟随系统（`prefers-color-scheme`），登录后在个人工作台选择浅色、深色或跟随系统，未登录时使用右上角主题按钮；选择写入 `localStorage` 的 `swallowcare.theme`，存储受限时保留当前会话内主题。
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
