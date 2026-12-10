"""Configuration for SwallowCare FastAPI Security Middleware."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SQLITE_PATH = BASE_DIR / "swallowcare_dev.db"

APP_NAME = os.getenv("SWALLOWCARE_APP_NAME", "多模态吞咽监测与分析系统 · 云端数据管理与存储平台 (V1.0)")
APP_VERSION = os.getenv("SWALLOWCARE_APP_VERSION", "1.0.0-v1")
APP_ENV = os.getenv("SWALLOWCARE_ENV", "development").strip().lower()
if APP_ENV not in {"development", "production", "test"}:
    raise RuntimeError("SWALLOWCARE_ENV 必须为 development、production 或 test")
DEFAULT_CORS_ORIGINS = "" if APP_ENV == "production" else "http://127.0.0.1:8000,http://localhost:8000"
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ALLOWED_ORIGINS", DEFAULT_CORS_ORIGINS).split(",")
    if origin.strip() and origin.strip() != "*"
]

# V1.0 导师架构红线硬约束：
# 总体原则：终端负责采集(USB/SD卡)，PC上位机负责全部正式信号分析并作为核心数据网关，
# 云端仅负责数据接收、完整性校验、存储、索引、组织权限管理与结果分发（不部署正式信号处理或识别算法），
# 微信小程序只读取和展示云端数据。
ARCHITECTURE_VERSION = "V1.0"
CLOUD_SIGNAL_ANALYSIS_ENABLED = os.getenv("CLOUD_SIGNAL_ANALYSIS_ENABLED", "false").lower() == "true"
V2_TELEMETRY_ENABLED = os.getenv("V2_TELEMETRY_ENABLED", "false").lower() == "true"
if APP_ENV == "production" and (CLOUD_SIGNAL_ANALYSIS_ENABLED or V2_TELEMETRY_ENABLED):
    raise RuntimeError("生产环境 V1.0 禁止启用 CLOUD_SIGNAL_ANALYSIS_ENABLED 或 V2_TELEMETRY_ENABLED")
DEVELOPMENT_WORKSTATION_API_KEY = "swallowcare-pc-workstation-v1-key"
WORKSTATION_API_KEY = os.getenv("WORKSTATION_API_KEY", DEVELOPMENT_WORKSTATION_API_KEY)
if APP_ENV == "production" and WORKSTATION_API_KEY == DEVELOPMENT_WORKSTATION_API_KEY:
    WORKSTATION_API_KEY = ""
SEED_DEMO_DATA = os.getenv("SEED_DEMO_DATA", "0").strip().lower() in {"1", "true", "yes", "on"}
RAW_STORAGE_DIR = Path(
    os.getenv("SWALLOWCARE_RAW_STORAGE_DIR", str(BASE_DIR / "storage" / "raw_files"))
)
MAX_RAW_UPLOAD_BYTES = 32 * 1024 * 1024

# 本地默认 SQLite，部署腾讯云时通过环境变量无缝切换为 MySQL 8 / PostgreSQL
# 例: mysql+pymysql://swallow:pass@127.0.0.1:3306/swallowcare?charset=utf8mb4
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_SQLITE_PATH}")

# JWT 配置（生产环境必须通过 .env 覆盖强随机密钥）
DEVELOPMENT_JWT_SECRET_KEY = "swallowcare-dev-secret-change-in-tencent-cloud-prod"
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", DEVELOPMENT_JWT_SECRET_KEY)
_PLACEHOLDER_JWT_SECRETS = {
    DEVELOPMENT_JWT_SECRET_KEY,
    "replace-with-strong-64-char-random-secret-before-deploy",
}
if APP_ENV == "production" and (JWT_SECRET_KEY in _PLACEHOLDER_JWT_SECRETS or len(JWT_SECRET_KEY) < 32):
    raise RuntimeError("生产环境必须通过 JWT_SECRET_KEY 配置至少 32 位的强随机密钥，禁止使用默认或示例值")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_HOURS = int(os.getenv("JWT_EXPIRE_HOURS", "168"))  # 7 天

# 微信小程序凭证（等导师企业/机构主体下来后填入 .env 即可切入真实 jscode2session）
WECHAT_APP_ID = os.getenv("WECHAT_APP_ID", "")
WECHAT_APP_SECRET = os.getenv("WECHAT_APP_SECRET", "")

# 临床与硬件不可逾越安全红线常量（对齐 v15.6 统一口径）
# 注：PDT 静压靶值与 5 点阻抗红线适配 C 型颈环；小彭连续流硬件按实测通道接入，不强制混用
PDT_COMFORT_MIN_KPA = 10.0
PDT_COMFORT_MAX_KPA = 40.0
PDT_FUSE_LIMIT_KPA = 65.0
IMPEDANCE_GOOD_KOHM = 15.0
IMPEDANCE_DRY_KOHM = 25.0
IMPEDANCE_DETACH_BLOCK_KOHM = 50.0

# 统一声学高频湿音比（HFR）双级阈值（消除旧文档 0.35 vs 0.70 口径矛盾）
HFR_WARN_THRESHOLD = 0.35       # 轻度疑似/关注黄标
HFR_HIGH_RISK_THRESHOLD = 0.70  # 高度疑似隐性误吸红标

# 报警防疲劳策略：连续 >=2 次疑似事件才推送强提醒，单次仅黄标待复核
CONSECUTIVE_SUSPECT_ALERT_COUNT = 2

NON_DIAGNOSTIC_DISCLAIMER = (
    "本系统基于非侵入式多模态吞咽监测设备提供院外随访与筛查辅助参考（仅输出「疑似」提示与探索性分值），"
    "不构成临床诊断，建议结合医院吞咽造影（VFSS）或纤维内镜（FEES）临床金标准复核。"
)
