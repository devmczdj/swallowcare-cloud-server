"""Serve the /preview/ build and its real API on local, disposable storage."""

import os
import secrets
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parents[2]


def serve(folder: Path) -> None:
    # Configure the isolated DB before importing modules that create the engine.
    login = os.environ.pop("SWALLOWCARE_E2E_LOGIN")
    os.environ.update(
        SWALLOWCARE_ENV="test",
        DATABASE_URL=f"sqlite:///{folder / 'clinical.sqlite'}",
        SWALLOWCARE_RAW_STORAGE_DIR=str(folder / "raw"),
        JWT_SECRET_KEY=secrets.token_urlsafe(36),
        WORKSTATION_API_KEY=secrets.token_urlsafe(36),
        SEED_DEMO_DATA="0",
        CLOUD_WEB_DIR=str(ROOT / "cloud_web"),
        CLINICAL_WEB_DIR=str(ROOT / "clinical_web"),
    )
    sys.path.insert(0, str(ROOT / "backend"))
    from app.clinical_seed import seed_realistic_clinical_data
    from app.database import Base, SessionLocal, engine
    from app.main import app

    Base.metadata.create_all(engine)
    with SessionLocal() as session:
        seed_realistic_clinical_data(session, staff_password=login, admin_password=login)
    app.mount("/preview", StaticFiles(directory=ROOT / "coss-ui" / "dist", html=True))
    try:
        uvicorn.run(app, host="127.0.0.1", port=18768, log_level="warning")
    finally:
        engine.dispose()


if __name__ == "__main__":
    with TemporaryDirectory(prefix="swallowcare-e2e-") as tmp:
        serve(Path(tmp))
