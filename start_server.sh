#!/usr/bin/env bash
# ==============================================================================
# 咽安护 SwallowCare · 云端服务器与数据管理平台一键启动及自检脚本
#
# 用法：
#   ./start_server.sh            # 启动本地 FastAPI 服务与 /web/ 云端管理后台（若首次运行自动引导初始化虚拟环境）
#   ./start_server.sh --setup    # 自动创建 backend/.venv 并安装 requirements.txt
#   ./start_server.sh --test     # 运行后端全量端到端自动化测试 (pytest)
#   ./start_server.sh --simulate # 模拟 PC 上位机向已启动的本地服务推送一次完整吞咽数据包
#   PORT=8080 ./start_server.sh  # 指定端口启动
# ==============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
VENV_DIR="${BACKEND_DIR}/.venv"
VENV_PYTHON="${VENV_DIR}/bin/python"
VENV_PYTEST="${VENV_DIR}/bin/pytest"
VENV_UVICORN="${VENV_DIR}/bin/uvicorn"

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8000}"

ensure_venv() {
  if [[ ! -x "${VENV_PYTHON}" ]]; then
    echo "[初始化] 未检测到虚拟环境 ${VENV_DIR}，正在使用 python3 创建并安装依赖..."
    python3 -m venv "${VENV_DIR}"
    "${VENV_PYTHON}" -m pip install --upgrade pip
    "${VENV_PYTHON}" -m pip install -r "${BACKEND_DIR}/requirements.txt"
    echo "[完成] 后端虚拟环境初始化成功。"
  fi
}

if [[ "${1:-}" == "--setup" ]]; then
  ensure_venv
  exit 0
fi

ensure_venv

if [[ "${1:-}" == "--test" || "${1:-}" == "--check" ]]; then
  echo ">>> 运行云端服务全量端到端契约与安全红线测试 (backend/tests)..."
  (cd "${BACKEND_DIR}" && "${VENV_PYTEST}" -v)
  exit 0
fi

if [[ "${1:-}" == "--simulate" ]]; then
  shift
  LIVE_BASE_URL="http://${HOST}:${PORT}"
  echo ">>> 模拟 PC 上位机向 ${LIVE_BASE_URL} 推送 V1.0 原始数据与评估结果..."
  exec "${VENV_PYTHON}" "${BACKEND_DIR}/scripts/simulate_workstation_push.py" --api "${LIVE_BASE_URL}" "$@"
fi

echo "======================================================================"
echo "  咽安护 SwallowCare V1.0 · 云端数据管理与存储平台"
echo "  架构红线：上位机单向推送 -> 云端只存不管算 (SHA-256 核验 + RBAC + 审计)"
echo "======================================================================"
echo "  [1] 云端数据管理后台 Web 端 : http://${HOST}:${PORT}/web/"
echo "  [2] OpenAPI 3.0 交互接口文档: http://${HOST}:${PORT}/docs"
echo "  [3] 云端台账只读汇总 API    : http://${HOST}:${PORT}/api/v1/cloud-hub/summary"
echo "  [4] 系统健康与红线自检 API  : http://${HOST}:${PORT}/health"
echo ""
echo "  [提示] 另开终端模拟上位机推送: ./start_server.sh --simulate"
echo "  [提示] 运行全量自动化测试    : ./start_server.sh --test"
echo "======================================================================"

cd "${BACKEND_DIR}"
exec "${VENV_UVICORN}" app.main:app --reload --host "${HOST}" --port "${PORT}"
