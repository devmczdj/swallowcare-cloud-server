"""UTC storage and Asia/Shanghai presentation helpers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

UTC = timezone.utc
CHINA_TZ = ZoneInfo("Asia/Shanghai")


def utc_now() -> datetime:
    """Return naive UTC for existing DateTime columns without changing their type."""
    return datetime.now(UTC).replace(tzinfo=None)


def utc_timestamp(value: datetime | None = None) -> int:
    """Return integer UTC epoch seconds without interpreting naive UTC in local TZ."""
    return int(_as_utc(value or utc_now()).timestamp())


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def utc_iso(value: datetime | None) -> str | None:
    """Serialize a naive-UTC or aware datetime as ISO 8601 with a trailing Z."""
    if value is None:
        return None
    return _as_utc(value).isoformat(timespec="seconds").replace("+00:00", "Z")


def cn_datetime(value: datetime) -> datetime:
    return _as_utc(value).astimezone(CHINA_TZ)


def cn_label(value: datetime | None, fmt: str = "%Y-%m-%d %H:%M") -> str | None:
    return cn_datetime(value).strftime(fmt) if value is not None else None


def cn_date_key(value: datetime) -> str:
    return cn_datetime(value).date().isoformat()


def cn_window_start(now: datetime, days: int) -> datetime:
    """Naive UTC lower bound for a Beijing calendar range including today."""
    midnight = cn_datetime(now).replace(hour=0, minute=0, second=0, microsecond=0)
    return (midnight - timedelta(days=days - 1)).astimezone(UTC).replace(tzinfo=None)


def age_from_birth_year(birth_year: int | None, now: datetime | None = None) -> int | None:
    """Approximate age using the Beijing calendar year, keeping the UI honest."""
    if not birth_year:
        return None
    return cn_datetime(now or utc_now()).year - birth_year
