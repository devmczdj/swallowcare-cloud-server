# SwallowCare · Cloud Server and Clinical Workspace

[简体中文](./README.md) · **English**

SwallowCare helps clinical teams review swallowing assessments and coordinate follow-up care. This repository contains the FastAPI service, the web applications, and the client library that a PC workstation uses to upload recordings and assessment results. The device firmware, desktop workstation, and WeChat Mini Program client are developed separately.

[Project website](https://swallowlab.cn) · [Quick start](#quick-start) · [Architecture](#architecture) · [Deployment](#deployment) · [Roadmap](#roadmap)

**Project status.** The cloud service is online. The four-channel recording device is a research prototype, and the PC signal analysis workstation is still under development. You can run the full web demo locally with simulated data. Changes on GitHub reach the live site only after a separate build and deployment.

## Quick start

Use a local development environment with Python that supports `hashlib.scrypt`. The React workspace also requires Node.js and npm. The frontend has been tested with Node.js 22.23. Use a separate database for development and testing.

### Start the API and web applications

From the repository root on macOS or Linux, run the following commands in separate terminals.

```bash
# Terminal 1 — create the Python environment, install dependencies and start FastAPI
./start_server.sh
```

```bash
# Terminal 2 — install frontend dependencies on first use and start Vite
./start_coss_ui.sh
```

Open the [English clinical workspace](http://127.0.0.1:4173/?lang=en). Enter your staff or administrator credentials and confirm the privacy terms. The workspace supports English and Simplified Chinese. The Vite server forwards API requests to FastAPI on port 8000.

| Local entry point | Purpose |
| --- | --- |
| [Clinical workspace](http://127.0.0.1:4173/?lang=en) | Review the triage queue, patient charts, four-channel waveforms, care team tasks and follow-up schedules |
| [Data center](http://127.0.0.1:8000/web/) | Manage devices, reports, files and organization records |
| [Clinical console](http://127.0.0.1:8000/console/) | Access the existing clinical review interface |
| [API explorer](http://127.0.0.1:8000/docs) · [OpenAPI JSON](http://127.0.0.1:8000/openapi.json) | Inspect endpoints and request schemas |
| [Cloud summary](http://127.0.0.1:8000/api/v1/cloud-hub/summary) | Retrieve aggregate records with the appropriate authorization |
| [Health check](http://127.0.0.1:8000/health) | Check service status and active architecture settings |

Set `SWALLOWCARE_PYTHON` before the first run to select a Python interpreter. If you change the API address, set `VITE_API_PROXY_TARGET` when starting the frontend.

### Run the backend manually

The following commands use POSIX virtual environment paths. On Windows, use the equivalent executables in `.venv\Scripts\`.

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pytest -v
.venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### Demo data

The default local setup uses SQLite. With no explicit `DATABASE_URL` in development, the startup script initializes the clinical dataset on first use when the default database file is absent.

- [Clinical dataset](./backend/app/clinical_seed.py) provides sample patient histories, waveforms and review records.
- [Lightweight startup data](./backend/app/simulator.py) is enabled by `SEED_DEMO_DATA=1`. The startup script defaults to this setting in local development without an explicit database URL.

Use synthetic data in an isolated environment. Keep real patient records, credentials and uploaded recordings out of Git.

## Architecture

```text
Four-channel STM32 device
    │ USB CDC or binary files on an SD card
    ▼
PC workstation · planned signal processing and event detection
    │ HTTPS upload of recordings, SHA-256 digests and assessment results
    ▼
Cloud API · validation, storage, access control and audit logs
    ├── Clinical workspace and data center
    └── WeChat Mini Program for patients, families and clinicians
```

In the V1.0 design, the workstation filters signals, detects swallowing events and computes assessment metrics. It authenticates uploads with the `X-Workstation-Key` header. The server verifies the SHA-256 digest, handles retries without duplicating records, archives files and logs access. Clinical users review the results. The cloud service does not make diagnoses.

The API uses FastAPI, SQLAlchemy and MySQL 8 or SQLite. Web and Mini Program clients use JSON Web Tokens (JWT) and role-based access control (RBAC).

### Optional integration modes

Both switches are off by default. Restart the API after changing them.

| Environment variable | Effect when set to `true` |
| --- | --- |
| `CLOUD_SIGNAL_ANALYSIS_ENABLED` | Enables the built-in analysis plugin for integration testing |
| `V2_TELEMETRY_ENABLED` | Enables the experimental 4G telemetry endpoints |

The 4G grading demo requires both switches. The [4G simulator](./backend/scripts/simulate_4g_push.py) defaults to the normal scenario.

### Patient, family and clinical workflows

Patients can record individual meals and request family follow-up. Authorized family members can record observations, respond to requests and send questions to the care team. Clinicians can review the corresponding tasks and reply. Monitoring records and reports remain read-only in the Mini Program.

The [integration checklist](./docs/04_小程序三端联调与验收.md) covers request examples, role boundaries and testing on physical devices. The [OpenMRS 3 comparison](./docs/03_OpenMRS3对照与验收.md) describes the clinical workflows and acceptance criteria.

## MSFS research workflow

Use the [MSFS task contract](./docs/05_MSFS窗口特征与训练导出.md) for research. The workstation keeps raw data locally and submits precomputed features and annotations. Research IDs do not require patient registration. The new route supports the full window dictionary, a compact 55-component set, versioned reviews and organization-scoped Parquet and JSONL exports. Phase-bearing spectra are restricted to simulations.

Run this example from the repository root with a new output directory. It uses a temporary SQLite database and a local HTTPS server. It checks both formats row by row.

```bash
./start_server.sh --setup
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cd backend
.venv/bin/python -m scripts.msfs_demo scripts/runtime/full-demo
.venv/bin/python -m scripts.read_msfs_training scripts/runtime/full-demo/L2.parquet --allow-simulated
```

## Test the legacy clinical archive workflow

With the local API running, use a separate terminal at the repository root. These commands generate synthetic recordings and exercise the upload API without a physical device.

```bash
# Upload a normal recording and its assessment
./start_server.sh --simulate

# Upload a recording flagged for clinical review
./start_server.sh --simulate --scenario attention

# Send a mismatched digest and verify HTTP 422 and an audit entry
./start_server.sh --simulate --tamper-drill
```

The [workstation simulator](./backend/scripts/simulate_workstation_push.py) also accepts `--upload-mode raw_only` and `--upload-mode result_only` for separate uploads. The `--real-flag` option marks a synthetic upload as non-simulated to exercise summary counters. Use it only in a disposable test database.

## Repository guide

| Path | Contents |
| --- | --- |
| [backend/app/](./backend/app/) | API entry point, configuration, database models, schemas, authentication and clinical queries |
| [backend/app/routers/](./backend/app/routers/) | Workstation, device, patient, family, hospital and administration endpoints |
| [backend/sdk/cloud_uploader.py](./backend/sdk/cloud_uploader.py) | Python upload client using the standard library |
| [backend/tests/](./backend/tests/) | API contracts, role isolation, integrity checks and audit tests |
| [backend/sql/](./backend/sql/) | Schema reference, upgrades and rollback instructions |
| [backend/nginx/](./backend/nginx/) | Reverse proxy and TLS configuration |
| [cloud_web/](./cloud_web/) · [clinical_web/](./clinical_web/) | Existing web applications served at `/web/` and `/console/` |
| [coss-ui/](./coss-ui/README.md) | React, Vite and Tailwind CSS workspace, browser tests and build instructions |
| [docs/](./docs/) | [Team responsibilities](./docs/01_云端架构与团队协作边界.md), [REST API and authentication](./docs/02_REST_API契约与鉴权速查表.md) and [architecture diagrams](./docs/diagrams/) |

The linked project guides are primarily in Chinese.

## Deployment

Follow the [Tencent Cloud deployment guide](./backend/DEPLOY_TENCENT_CLOUD.md) and [database upgrade and rollback instructions](./backend/sql/README.md). Back up the database and rehearse migrations on an isolated copy. For existing MySQL installations created from standalone SQL, check the default value of `swallow_sessions.source_mode`. The expected default for new rows is `usb_realtime`.

Build the workspace from the repository root.

```bash
cd coss-ui
npm ci
npm run build:preview
```

Deploy the complete `coss-ui/dist/` directory at `/preview/`. The [Compose configuration](./backend/docker-compose.yml) expects all three web directories in their repository locations. Preserve the server's environment file, certificates and persistent storage. Use [the environment template](./backend/.env.example) when preparing a new installation.

Web clients use the same-origin `/api` path. The Mini Program connects to `https://api.swallowlab.cn`. Check service availability after deployment.

```bash
curl -fsS https://api.swallowlab.cn/health
```

A successful health check confirms that the service responds. Verify the deployed API contract and role-specific workflows separately.

## Contributing

Keep [the schema](./backend/sql/schema.sql) and [ORM models](./backend/app/models.py) compatible with existing clients. Add nullable columns or provide defaults. Do not rename or remove existing tables or columns that the Mini Program or workstation uses.

Run the backend checks from the repository root before submitting changes.

```bash
./start_server.sh --test
git diff --check
```

For workspace changes, also run the [frontend checks](./coss-ui/README.md) from `coss-ui/`.

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e
```

The Playwright suite uses an isolated SQLite database and temporary test accounts. It requires Chromium and the backend virtual environment.

## Roadmap

- **PC signal analysis workstation.** Planned work includes acquisition at 1 kHz per sEMG channel, 128 Hz for PVDF and 16 kHz for audio, clock drift correction, artifact rejection, event segmentation, protocol scoring and end-to-end upload tests. The proposed T0–T5 evaluation would collect 25 records per participant from 20–30 healthy adults, subject to ethics approval. Data collection has not been completed.
- **Low-power acquisition hardware.** The research team is investigating a dedicated analog front end or system-on-chip for synchronized four-channel acquisition, hardware timestamps and interference rejection.
