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
- 右侧固定账户区，登录/退出与账号菜单只出现在右上角。
- 数据总览、设备、报告、原始文件、成员与记录五个页面的 coss UI 版本。
- 评估报告详情使用右侧 Sheet，不再长期挤压表格；从报告可直接跳到对应原始文件并高亮。
- 管理员登录、隐私同意校验、错误提示和登录态恢复。
- 登录后读取 `/api/v1/cloud-hub/live`；未登录时只显示管理员登录引导，不展示示例 KPI、医院名或缓存账本。
- 实时成员名单、角色边界、操作记录和备注折叠。
- 栏目、科室范围和报告选中项写入地址栏，刷新或分享链接可恢复。
- 右下角操作提示、成功自动消失、错误常驻；不插入页面顶部挤动布局。

## coss UI 配置

- 组件由 shadcn CLI 从 `https://coss.com/ui/r/{name}.json` 拉取。
- 主题与基础组件位于 `src/components/ui/`，本地可改，不依赖运行时 npm 包。
- 设计 token 在 `src/index.css` 中覆盖为咽安护的青黛暖石色系。

新增 coss 组件示例：

```bash
npx shadcn@latest add @coss/table
```

注意：现有 `cloud_web/` 与 `clinical_web/` 仍是 FastAPI 直接托管的原生前端，此目录暂不替换它们，便于对比与回退。
