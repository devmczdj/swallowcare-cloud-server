#!/usr/bin/env bash
# ==============================================================================
# 咽安护 SwallowCare · 云端服务器与数据管理平台一键启动及自检脚本
#
# 用法：
#   ./start_server.sh                  # 启动本地 FastAPI 服务与 /console/、/web/（首次自动引导初始化）
#   ./start_server.sh --setup          # 自动创建 backend/.venv 并安装 requirements.txt
#   ./start_server.sh --init-clinical  # 重置并初始化本地临床样本数据集与真实账号
#   ./start_server.sh --test           # 运行后端全量端到端自动化测试 (pytest)
#   ./start_server.sh --simulate       # 模拟 PC 上位机向已启动的本地服务推送一次完整吞咽数据包
#   PORT=8080 ./start_server.sh        # 指定端口启动
#   SWALLOWCARE_PYTHON=python3.12 ./start_server.sh --setup  # 首次创建环境时指定解释器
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

supports_backend() {
  "$1" -I -c 'import sys; from hashlib import scrypt; sys.exit(sys.version_info < (3, 9))' 2>/dev/null
}

ensure_venv() {
  if [[ -e "${VENV_DIR}" || -L "${VENV_DIR}" ]]; then
    if ! supports_backend "${VENV_PYTHON}"; then
      echo "现有 backend/.venv 缺少可用的 Python 3.9+ 或 hashlib.scrypt。已保留原环境。请备份并移走它，再运行 ./start_server.sh --setup。" >&2
      return 1
    fi
    return 0
  fi

  local interpreter="${SWALLOWCARE_PYTHON:-python3}"
  # Some macOS system Pythons lack scrypt. Only look for locally installed alternatives.
  if [[ -z "${SWALLOWCARE_PYTHON:-}" ]] && ! supports_backend "${interpreter}" && command -v uv >/dev/null; then
    interpreter="$(uv python find --system --no-python-downloads '>=3.11' 2>/dev/null || true)"
  fi
  if ! supports_backend "${interpreter}"; then
    echo "需要带 hashlib.scrypt 的 Python 3.9+。可用 SWALLOWCARE_PYTHON=python3.12 ./start_server.sh --setup 指定已安装的解释器。" >&2
    return 1
  fi
  echo "[初始化] 使用 ${interpreter} 创建 ${VENV_DIR} 并安装依赖..."
  "${interpreter}" -m venv "${VENV_DIR}"
  "${VENV_PYTHON}" -m pip install --upgrade pip
  "${VENV_PYTHON}" -m pip install -r "${BACKEND_DIR}/requirements.txt"
  echo "[完成] 后端虚拟环境初始化成功。"
}

clinical_seed_allowed() {
  [[ "${SWALLOWCARE_ENV:-development}" != "production" ]] || return 1
  [[ -z "${DATABASE_URL:-}" || "${DATABASE_URL}" == sqlite:///* ]]
}

if [[ "${1:-}" == "--setup" ]]; then
  ensure_venv
  exit 0
fi

ensure_venv

if [[ "${1:-}" == "--init-clinical" ]]; then
  if ! clinical_seed_allowed; then
    echo "拒绝初始化：临床演示数据仅允许写入非生产环境的本地 SQLite 数据库。" >&2
    exit 1
  fi
  echo ">>> 正在重建并初始化本地临床数据库与真实账号..."
  (cd "${BACKEND_DIR}" && "${VENV_PYTHON}" -m app.clinical_seed --reset)
  exit 0
fi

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

if [[ -z "${DATABASE_URL:-}" && "${SWALLOWCARE_ENV:-development}" == "development" && ! -f "${BACKEND_DIR}/swallowcare_dev.db" ]]; then
  echo ">>> 首次运行，正在初始化临床数据库与真实账号..."
  (cd "${BACKEND_DIR}" && "${VENV_PYTHON}" -m app.clinical_seed)
fi

echo "======================================================================"
echo "  咽安护 SwallowCare V1.0 · 云端数据管理与临床随访平台"
echo "  架构红线：上位机单向推送 -> 云端只存不管算 (SHA-256 核验 + RBAC + 审计)"
echo "======================================================================"
echo "  [1] 临床控制台（医生/护师）  : http://${HOST}:${PORT}/console/"
echo "  [2] 云端数据中心（管理员）    : http://${HOST}:${PORT}/web/"
echo "  [3] OpenAPI 3.0 交互接口文档 : http://${HOST}:${PORT}/docs"
echo "  [4] 系统健康与红线自检 API   : http://${HOST}:${PORT}/health"
echo ""
echo "  [提示] 重置临床数据集         : ./start_server.sh --init-clinical"
echo "  [提示] 运行全量自动化测试     : ./start_server.sh --test"
echo "======================================================================"

cd "${BACKEND_DIR}"
if [[ "${SWALLOWCARE_ENV:-development}" == "development" && -z "${DATABASE_URL:-}" ]]; then
  export SEED_DEMO_DATA="${SEED_DEMO_DATA:-1}"
fi
exec "${VENV_UVICORN}" app.main:app --reload --host "${HOST}" --port "${PORT}"
