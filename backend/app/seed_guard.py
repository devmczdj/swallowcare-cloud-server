"""Shared production guards for local demonstration data."""

from __future__ import annotations

from .config import APP_ENV, DATABASE_URL


def assert_local_sqlite_seed_allowed(label: str) -> None:
    if APP_ENV == "production":
        raise RuntimeError(f"生产环境禁止写入{label}或执行演示库重置")
    if not DATABASE_URL.startswith("sqlite:///"):
        raise RuntimeError(f"{label}仅允许写入本地 SQLite 演示库，拒绝非本地数据库")
