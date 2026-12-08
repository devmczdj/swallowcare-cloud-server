#!/usr/bin/env bash
# 启动 coss UI 新版数据中心开发预览，并把 /api 代理到本地 FastAPI。
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UI_DIR="${ROOT_DIR}/coss-ui"
API_TARGET="${COSS_API_PROXY_TARGET:-${VITE_API_PROXY_TARGET:-http://127.0.0.1:8000}}"
PORT="${COSS_PORT:-4173}"

if ! command -v npm >/dev/null 2>&1; then
  echo "未找到 npm，请先安装 Node.js 20+ 后再运行。" >&2
  exit 1
fi

if [[ ! -d "${UI_DIR}/node_modules" ]]; then
  echo ">>> 首次运行，正在安装 coss UI 前端依赖..."
  (cd "${UI_DIR}" && npm install)
fi

echo "======================================================================"
echo "  咽安护 · coss UI 新版数据中心"
echo "  前端预览 : http://127.0.0.1:${PORT}/"
echo "  API 代理 : ${API_TARGET}"
echo "  旧版后台 : http://127.0.0.1:8000/web/"
echo "======================================================================"

cd "${UI_DIR}"
exec env VITE_API_PROXY_TARGET="${API_TARGET}" \
  ./node_modules/.bin/vite --host 127.0.0.1 --port "${PORT}"
