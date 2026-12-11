"""Widen the Phase 2 data contract on an existing database before starting the server."""

from __future__ import annotations

import re

from sqlalchemy import bindparam, inspect, text
from sqlalchemy.exc import OperationalError, ProgrammingError

from .database import engine

NULLABLE_COLUMNS = {
    "swallow_sessions": (
        "smooth_rate_pct", "swallow_grade", "safety_score", "latency_ms", "total_duration_s",
        "pvdf_peak_v", "emg1_rms_uv", "symmetry_pct", "wet_voice_hfr", "iddsi_food_tag",
    ),
    "waveform_clips": ("peak_pressure_kpa",),
}
SIGNATURE_COLUMNS = {"prescriptions": ("signed_by_doctor", "signed_by_slp")}
LEGACY_CLINICAL_SEED_SESSION_KEYS = frozenset(
    (code, f"NS-{patient}:{code}:clinical")
    for patient, codes in {
        "1001": ("SC-1001-H01", "SC-1001-H02", "SC-1001-H03", "SC-1001-01", "SC-1001-02", "SC-1001-03"),
        "1002": ("SC-1002-00", "SC-1002-01"),
        "1003": ("SC-1003-01", "SC-1003-02", "SC-1003-03", "SC-1003-04"),
        "1004": ("SC-1004-01",),
        "1005": ("SC-1005-01", "SC-1005-02", "SC-1005-03", "SC-1005-04", "SC-1005-05", "SC-1005-06"),
        "1006": ("SC-1006-01",),
        "2001": ("SC-2001-01", "SC-2001-02"),
        "2002": ("SC-2002-01", "SC-2002-02"),
    }.items()
    for code in codes
)


def _quote(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'


def _is_duplicate_column_error(exc: Exception, dialect: str) -> bool:
    message = str(exc).lower()
    code = getattr(getattr(exc, "orig", None), "args", [None])[0]
    if dialect == "mysql":
        return code == 1060 or "duplicate column name" in message
    if dialect == "sqlite":
        return "duplicate column name" in message
    if dialect == "postgresql":
        return code in {42701, "42701"} or ("column" in message and "already exists" in message)
    return False


def _exec_add_column(connection, dialect: str, sql: str) -> None:
    """Make an ADD COLUMN migration idempotent under concurrent worker startup."""
    try:
        connection.execute(text(sql))
    except (OperationalError, ProgrammingError) as exc:
        if _is_duplicate_column_error(exc, dialect):
            return
        raise


def _sqlite_rebuild(db, table: str, nullable: tuple[str, ...], signatures: tuple[str, ...]) -> None:
    columns = db.execute(f"PRAGMA table_info({_quote(table)})").fetchall()
    if not columns:
        return
    ddl = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()[0]
    for _, name, _, required, default, _ in columns:
        if name in nullable and (required or default not in (None, "NULL")):
            replacement = ""
        elif name in signatures and default != "''":
            replacement = (" NOT NULL" if required else "") + " DEFAULT ''"
        else:
            continue
        column_sql = (
            rf'^(\s*(?:"{name}"|`{name}`|{name})\s+\w+(?:\(\d+\))?)'
            r"(?:\s+(?:NOT )?NULL)?(?:\s+DEFAULT\s+(?:'[^']*'|[^\s,]+))?(?=\s*[,\n])"
        )
        ddl, changed = re.subn(column_sql, lambda match: match[1] + replacement, ddl, count=1, flags=re.MULTILINE)
        if changed != 1:
            raise RuntimeError(f"无法识别 SQLite 列定义 {table}.{name}")

    original = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()[0]
    if ddl == original:
        return
    temp_table = _quote(f"_phase2_{table}")
    table_name = _quote(table)
    ddl = "CREATE TABLE " + temp_table + ddl[ddl.index("("):]
    objects = db.execute(
        "SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL",
        (table,),
    ).fetchall()
    sequence = None
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").fetchone():
        sequence = db.execute("SELECT seq FROM sqlite_sequence WHERE name=?", (table,)).fetchone()
    fields = ", ".join(_quote(column[1]) for column in columns)
    db.execute(ddl)
    db.execute(f"INSERT INTO {temp_table} ({fields}) SELECT {fields} FROM {table_name}")
    db.execute(f"DROP TABLE {table_name}")
    db.execute(f"ALTER TABLE {temp_table} RENAME TO {table_name}")
    for (statement,) in objects:
        db.execute(statement)
    if sequence is not None:
        db.execute("DELETE FROM sqlite_sequence WHERE name=?", (table,))
        db.execute("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", (table, sequence[0]))


def _upgrade_sqlite(database_engine) -> None:
    with database_engine.connect() as connection:
        db = connection.connection.driver_connection
        fk_state = db.execute("PRAGMA foreign_keys").fetchone()[0]
        db.execute("PRAGMA foreign_keys=OFF")
        try:
            db.execute("BEGIN IMMEDIATE")
            previous_violations = set(db.execute("PRAGMA foreign_key_check"))
            for table, columns in NULLABLE_COLUMNS.items():
                _sqlite_rebuild(db, table, columns, ())
            for table, columns in SIGNATURE_COLUMNS.items():
                _sqlite_rebuild(db, table, (), columns)
            if set(db.execute("PRAGMA foreign_key_check")) - previous_violations:
                raise RuntimeError("Phase 2 迁移产生外键错误")
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.execute(f"PRAGMA foreign_keys={fk_state}")


def ensure_user_credential_columns(database_engine) -> None:
    """Idempotently add username & password_hash columns to existing users tables."""
    dialect = database_engine.dialect.name
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        if not inspector.has_table("users"):
            return
        existing = {col["name"] for col in inspector.get_columns("users")}
        if "username" not in existing:
            _exec_add_column(connection, dialect, "ALTER TABLE users ADD COLUMN username VARCHAR(64) NULL")
        if "password_hash" not in existing:
            _exec_add_column(connection, dialect, "ALTER TABLE users ADD COLUMN password_hash VARCHAR(256) NULL")
        existing_indexes = {idx["name"] for idx in inspector.get_indexes("users")}
    if "ix_users_username" not in existing_indexes:
        try:
            with database_engine.begin() as connection:
                if database_engine.dialect.name == "mysql":
                    connection.execute(text("CREATE UNIQUE INDEX ix_users_username ON users (username)"))
                else:
                    connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username ON users (username)"))
        except OperationalError as exc:
            err_code = getattr(getattr(exc, "orig", None), "args", [None])[0]
            if not (database_engine.dialect.name == "mysql" and (err_code == 1061 or "Duplicate key name" in str(exc))):
                raise


def ensure_clinical_scale_proxy_columns(database_engine) -> None:
    """Idempotently add family-proxy attribution columns to existing clinical scales."""
    dialect = database_engine.dialect.name
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        if not inspector.has_table("clinical_scales"):
            return
        existing = {col["name"] for col in inspector.get_columns("clinical_scales")}
        if "recorded_by_user_id" not in existing:
            _exec_add_column(
                connection,
                dialect,
                "ALTER TABLE clinical_scales ADD COLUMN recorded_by_user_id INTEGER NULL",
            )
        if "recorded_by_name" not in existing:
            _exec_add_column(
                connection,
                dialect,
                "ALTER TABLE clinical_scales ADD COLUMN recorded_by_name VARCHAR(64) NULL",
            )
        if "on_behalf" not in existing:
            default = "FALSE" if dialect == "postgresql" else "0"
            _exec_add_column(
                connection,
                dialect,
                f"ALTER TABLE clinical_scales ADD COLUMN on_behalf BOOLEAN NOT NULL DEFAULT {default}",
            )


def _sqlite_rebuild_table(database_engine, table: str, nullable: tuple[str, ...]) -> None:
    with database_engine.connect() as connection:
        db = connection.connection.driver_connection
        fk_state = db.execute("PRAGMA foreign_keys").fetchone()[0]
        db.execute("PRAGMA foreign_keys=OFF")
        try:
            db.execute("BEGIN IMMEDIATE")
            previous_violations = set(db.execute("PRAGMA foreign_key_check"))
            _sqlite_rebuild(db, table, nullable, ())
            if set(db.execute("PRAGMA foreign_key_check")) - previous_violations:
                raise RuntimeError(f"{table} 迁移产生外键错误")
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.execute(f"PRAGMA foreign_keys={fk_state}")


def ensure_patient_birth_year_nullable(database_engine) -> None:
    """Let device binding create a patient before the patient's own account fills birth year."""
    dialect = database_engine.dialect.name
    with database_engine.connect() as connection:
        inspector = inspect(connection)
        if not inspector.has_table("patients"):
            return
        column = next(
            (item for item in inspector.get_columns("patients") if item["name"] == "birth_year"),
            None,
        )
        if column is None or (column["nullable"] and column["default"] in (None, "NULL")):
            return

    if dialect == "sqlite":
        _sqlite_rebuild_table(database_engine, "patients", ("birth_year",))
        return
    if dialect == "mysql":
        with database_engine.begin() as connection:
            connection.execute(text("ALTER TABLE patients MODIFY COLUMN birth_year INTEGER NULL DEFAULT NULL"))
        return
    if dialect == "postgresql":
        with database_engine.begin() as connection:
            connection.execute(text("ALTER TABLE patients ALTER COLUMN birth_year DROP NOT NULL"))
            connection.execute(text("ALTER TABLE patients ALTER COLUMN birth_year DROP DEFAULT"))
        return
    raise RuntimeError(f"不支持的数据库方言 {dialect}")


def ensure_patient_birth_year_updated_at(database_engine) -> None:
    """Add the self-service birth-year audit timestamp to existing patient tables."""
    dialect = database_engine.dialect.name
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        if not inspector.has_table("patients"):
            return
        if "birth_year_updated_at" in {item["name"] for item in inspector.get_columns("patients")}:
            return
        column_type = {
            "sqlite": "DATETIME",
            "mysql": "DATETIME",
            "postgresql": "TIMESTAMP",
        }.get(dialect)
        if column_type is None:
            raise RuntimeError(f"不支持的数据库方言 {dialect}")
        _exec_add_column(
            connection,
            dialect,
            f"ALTER TABLE patients ADD COLUMN birth_year_updated_at {column_type} NULL",
        )


def ensure_clinical_seed_simulated_flags(database_engine) -> None:
    """Backfill provenance flags on legacy clinical seed rows without touching real sessions."""
    dialect = database_engine.dialect.name
    boolean_true = "TRUE" if dialect == "postgresql" else "1"
    boolean_false = "FALSE" if dialect == "postgresql" else "0"
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        if not inspector.has_table("swallow_sessions"):
            return
        session_columns = {column["name"] for column in inspector.get_columns("swallow_sessions")}
        if not {"id", "session_code", "idempotency_key", "is_simulated", "data_origin"} <= session_columns:
            return
        seed_codes = sorted({code for code, _ in LEGACY_CLINICAL_SEED_SESSION_KEYS})
        seed_ids = [
            row[0]
            for row in connection.execute(
                text(
                    "SELECT id, session_code, idempotency_key FROM swallow_sessions "
                    "WHERE session_code IN :seed_codes"
                ).bindparams(bindparam("seed_codes", expanding=True)),
                {"seed_codes": seed_codes},
            ).all()
            if (row[1], row[2]) in LEGACY_CLINICAL_SEED_SESSION_KEYS
        ]
        if not seed_ids:
            return
        seed_id_param = bindparam("seed_ids", expanding=True)
        connection.execute(
            text(
                "UPDATE swallow_sessions SET is_simulated = "
                f"{boolean_true}, data_origin = 'simulated' "
                "WHERE id IN :seed_ids AND "
                f"(is_simulated = {boolean_false} OR data_origin != 'simulated')"
            ).bindparams(seed_id_param),
            {"seed_ids": seed_ids},
        )
        for table in ("recording_streams", "waveform_clips", "raw_data_files"):
            if not inspector.has_table(table):
                continue
            columns = {column["name"] for column in inspector.get_columns(table)}
            if not {"session_id", "is_simulated", "data_origin"} <= columns:
                continue
            connection.execute(
                text(
                    f"UPDATE {table} SET is_simulated = {boolean_true}, "
                    "data_origin = 'simulated' "
                    "WHERE session_id IN :seed_ids AND "
                    f"(is_simulated = {boolean_false} OR data_origin != 'simulated')"
                ).bindparams(bindparam("seed_ids", expanding=True)),
                {"seed_ids": seed_ids},
            )


def upgrade(database_engine) -> None:
    from . import models  # noqa: F401 - register every metadata table before create_all
    from .database import Base

    Base.metadata.create_all(bind=database_engine)
    dialect = database_engine.dialect.name
    if dialect == "sqlite":
        _upgrade_sqlite(database_engine)
        ensure_patient_birth_year_nullable(database_engine)
        ensure_patient_birth_year_updated_at(database_engine)
        ensure_user_credential_columns(database_engine)
        ensure_clinical_scale_proxy_columns(database_engine)
        ensure_clinical_seed_simulated_flags(database_engine)
        return
    if dialect not in {"mysql", "postgresql"}:
        raise RuntimeError(f"不支持的数据库方言 {dialect}")
    with database_engine.begin() as connection:
        inspector = inspect(connection)
        for table, names in NULLABLE_COLUMNS.items():
            if not inspector.has_table(table):
                continue
            clauses = []
            for column in inspector.get_columns(table):
                name = column["name"]
                if name not in names or (column["nullable"] and column["default"] is None):
                    continue
                if dialect == "mysql":
                    sql_type = column["type"].compile(dialect=connection.dialect)
                    clauses.append(f"MODIFY COLUMN {name} {sql_type} NULL")
                else:
                    clauses.extend((f"ALTER COLUMN {name} DROP DEFAULT", f"ALTER COLUMN {name} DROP NOT NULL"))
            if clauses:
                connection.execute(text(f"ALTER TABLE {table} " + ", ".join(clauses)))
        for table, names in SIGNATURE_COLUMNS.items():
            if inspector.has_table(table):
                for name in names:
                    connection.execute(text(f"ALTER TABLE {table} ALTER COLUMN {name} SET DEFAULT ''"))
    ensure_patient_birth_year_nullable(database_engine)
    ensure_patient_birth_year_updated_at(database_engine)
    ensure_user_credential_columns(database_engine)
    ensure_clinical_scale_proxy_columns(database_engine)
    ensure_clinical_seed_simulated_flags(database_engine)


if __name__ == "__main__":
    upgrade(engine)
