"""Serve the /preview/ build and its real API on local, disposable storage."""

import os
import secrets
import sys
from datetime import datetime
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
    from app.models import Alert, Patient

    Base.metadata.create_all(engine)
    with SessionLocal() as session:
        seed_realistic_clinical_data(session, staff_password=login, admin_password=login)
        # Keep a longer queue in the second institution. Its oldest task belongs
        # to a different patient and stage than all 36 newer entries.
        patients = dict(session.query(Patient.patient_code, Patient.id).all())
        for index in range(37):
            code = "2001" if index == 0 else "2002"
            session.add(Alert(
                patient_id=patients["#" + code], alert_code=f"PAGE-{index:02d}", device_sn=f"NS-{code}",
                title_family="联调", title_doctor="分页验证", detail_text="本地模拟工单",
                alert_type="electrode_detached", severity="medium",
                created_at=datetime(2026, 1, 1, 10),
                workflow_stage="WAIT_NURSE" if index == 0 else "WAIT_SLP",
            ))
        session.commit()
    app.mount("/preview", StaticFiles(directory=ROOT / "coss-ui" / "dist", html=True))
    try:
        uvicorn.run(app, host="127.0.0.1", port=18768, log_level="warning")
    finally:
        engine.dispose()


if __name__ == "__main__":
    with TemporaryDirectory(prefix="swallowcare-e2e-") as tmp:
        serve(Path(tmp))
