"""FastAPI main entrypoint for SwallowCare Security Middleware."""

from __future__ import annotations

from contextlib import asynccontextmanager
import json
import math
import os
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .algorithm_plugin import format_data_watermark
from .config import (
    APP_ENV,
    APP_NAME,
    APP_VERSION,
    ARCHITECTURE_VERSION,
    CLOUD_SIGNAL_ANALYSIS_ENABLED,
    CORS_ALLOWED_ORIGINS,
)
from .database import Base, SessionLocal, engine, get_db
from .models import AuditLog, CareBinding, Device, Organization, Patient, RawDataFile, SwallowSession, User
from .phase2_migration import (
    ensure_clinical_seed_simulated_flags,
    ensure_clinical_scale_proxy_columns,
    ensure_patient_birth_year_nullable,
    ensure_patient_birth_year_updated_at,
    ensure_user_credential_columns,
)
from .routers import admin, auth, devices, family, hospital, msfs, msfs_research, patient, streams, v1_portal, workstation
from .security import mask_patient_name, mask_phone, require_roles
from .simulator import seed_demo_data_if_empty
from .timeutil import age_from_birth_year, utc_iso

PROJECT_ROOT = Path(__file__).resolve().parents[2]
CLINICAL_WEB_DIR = Path(os.getenv("CLINICAL_WEB_DIR", str(PROJECT_ROOT / "clinical_web")))
CLOUD_WEB_DIR = Path(os.getenv("CLOUD_WEB_DIR", str(PROJECT_ROOT / "cloud_web")))

def _format_audit_log_for_cloud_web(
    row: AuditLog,
    org_map: dict[int, Organization] | None = None,
    *,
    include_seed: bool = False,
) -> dict | None:
    """将数据库真实审计记录转译为云端管理台白话操作台账条目。"""
    try:
        detail_obj = json.loads(row.detail_json or "{}")
    except json.JSONDecodeError:
        detail_obj = {}
    if not include_seed and detail_obj.get("seed") is True:
        return None

    action_map = {
        "raw_file_upload": "上传",
        "result_ingest": "上传",
        "raw_file_download": "下载",
        "report_download": "下载",
        "research_export": "导出",
        "msfs_register": "上传",
        "msfs_complete": "上传",
        "msfs_annotations": "复核",
        "msfs_export": "导出",
        "report_export": "导出",
        "device_register": "绑定",
        "device_lifecycle": "绑定",
        "device_unbind": "绑定",
        "org_create": "绑定",
        "member_create": "成员",
        "binding_update": "授权",
        "waveform_review": "复核",
        "session_final_signoff": "定稿",
        "prescription_issue": "处方",
        "patient_birth_year_update": "资料",
    }
    action_label = action_map.get(
        row.action,
        "其他操作",
    )
    review_status_map = {
        "pending": "待复核",
        "confirmed_high_risk": "高危标记",
        "wet_voice": "疑似湿音",
        "delay": "疑似延迟",
        "artifact_dismissed": "判为伪影",
        "artifact": "疑似伪影",
        "normal": "未见异常",
    }
    operator_name = row.actor_name or row.actor_id or "科室上位机"
    role_label = "科室采集操作员" if row.actor_type == "workstation" else "平台临床/管理人员"

    if row.action == "msfs_register":
        detail_text = f"{operator_name} 登记了研究任务 {row.resource_code}，正在接收窗口特征。"
    elif row.action == "msfs_complete":
        detail_text = f"{operator_name} 完成了研究任务 {row.resource_code} 的 {detail_obj.get('windows')} 行窗口特征上传。"
    elif row.action == "msfs_annotations":
        detail_text = f"{operator_name} 提交了研究任务 {row.resource_code} 的第 {detail_obj.get('revision')} 版标注。"
    elif row.action == "msfs_export":
        detail_text = f"{operator_name} 导出了 {detail_obj.get('rows')} 行 {detail_obj.get('level')} 研究特征。"
    elif row.action == "raw_file_upload" and row.status == "rejected":
        detail_text = f"上位机 {operator_name} 上传原始波形 {row.resource_code} 时 64 位校验码核对不一致，云端已拒收并记录留痕。"
    elif row.action == "raw_file_upload" and row.status == "deduplicated":
        detail_text = f"上位机 {operator_name} 断点续传原始波形 {row.resource_code}，幂等核对已入库，跳过重复存储。"
    elif row.action == "raw_file_upload":
        sha_tail = str(detail_obj.get("sha256", ""))[-4:] or "已核验"
        detail_text = f"由上位机 {operator_name} 上传原始波形 {row.resource_code}，64 位校验码（尾号 {sha_tail}）核对一致并完成原样封存。"
    elif row.action == "result_ingest":
        detail_text = f"由上位机 {operator_name} 单向同步评估结果记录 {row.resource_code} 入库（云端只存不管算）。"
    elif row.action == "raw_file_download" and row.status == "missing_file":
        detail_text = f"{operator_name} 请求下载原始波形 {row.resource_code}，磁盘原件缺失，云端已拒收并记入异常审计。"
    elif row.action == "raw_file_download":
        detail_text = f"{operator_name} 下载了已归档原始波形文件 {row.resource_code}，平台已留存访问记录。"
    elif row.action == "waveform_review":
        from_s = review_status_map.get(detail_obj.get("from_status"), "待复核")
        to_s = review_status_map.get(detail_obj.get("to_status"), "已复核")
        note = detail_obj.get("reviewer_note") or ""
        suffix = f"（备注：{note}）" if note else ""
        detail_text = f"{operator_name} 复核了波形切片 {row.resource_code}（{from_s} → {to_s}）{suffix}。"
    elif row.action == "session_final_signoff":
        detail_text = f"{operator_name} 完成了会话 {row.resource_code} 的临床复核定稿并锁定审计。"
    elif row.action == "prescription_issue":
        detail_text = f"{operator_name} 签发并更新了患者处方 {row.resource_code}。"
    elif row.action == "patient_birth_year_update":
        detail_text = f"{operator_name} 更新了患者 {row.resource_code} 的出生年份资料。"
    elif row.action == "device_register":
        ws_label = detail_obj.get("workstation")
        ws_part = f"（工位 {ws_label}）" if ws_label else ""
        detail_text = f"{operator_name} 登记了采集设备 {row.resource_code}{ws_part}并完成科室台账建档。"
    elif row.action == "device_lifecycle":
        hosp = detail_obj.get("hospital_name") or "当前协作机构"
        ws_label = detail_obj.get("workstation")
        ws_part = f"，工位：{ws_label}" if ws_label else ""
        lifecycle_cn = {
            "registered": "已登记",
            "bound": "已绑定",
            "fault": "故障停用",
            "retired": "已报废",
        }.get(detail_obj.get("lifecycle_status", ""), detail_obj.get("lifecycle_status", ""))
        detail_text = (
            f"{operator_name} 调整设备 {row.resource_code} 状态为「{lifecycle_cn}」"
            f"（归属：{hosp}{ws_part}）。"
        )
    elif row.action == "device_unbind":
        detail_text = f"{operator_name} 解除了采集设备 {row.resource_code} 的受试者／终端绑定，历史报告保持不变。"
    elif row.action == "member_create":
        role_cn = {
            "admin": "平台系统管理员",
            "doctor": "临床医生",
            "slp": "言语治疗师",
            "nurse": "临床护士",
            "researcher": "科研人员",
        }.get(detail_obj.get("role", ""), detail_obj.get("role", ""))
        member_name = detail_obj.get("display_name") or row.resource_code
        detail_text = f"{operator_name} 新增协作机构成员 {member_name}（账号 {row.resource_code}，角色：{role_cn}）。"
    elif row.action == "binding_update":
        rel_label = detail_obj.get("relation_label") or "只读授权"
        detail_text = f"{operator_name} 调整了设备 {row.resource_code} 的受试者只读查阅授权（{rel_label}）。"
    elif row.action == "org_create":
        org_title = detail_obj.get("org_name") or row.resource_code
        detail_text = f"{operator_name} 新增协作科室档案「{org_title}」（编码 {row.resource_code}）。"
    else:
        detail_text = f"{operator_name} 执行了其他操作（对象 {row.resource_code}）。"

    detail_text = mask_phone(detail_text)

    org = org_map.get(row.organization_id) if (org_map and row.organization_id) else None
    dept_id = org.org_code if org else "unassigned"
    dept_name = org.org_name if org else "平台公共审计"

    return {
        "id": f"LOG-DB-{row.id}",
        "time": utc_iso(row.created_at),
        "operator": operator_name,
        "role": role_label,
        "deptId": dept_id,
        "deptName": dept_name,
        "actionType": action_label,
        "status": row.status,
        "rawAction": row.action,
        "rawStatus": row.status,
        "detail": detail_text,
    }


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if os.getenv("SWALLOWCARE_SKIP_STARTUP_MIGRATION") != "1":
        Base.metadata.create_all(bind=engine)
        ensure_user_credential_columns(engine)
        ensure_clinical_scale_proxy_columns(engine)
        ensure_patient_birth_year_nullable(engine)
        ensure_patient_birth_year_updated_at(engine)
        ensure_clinical_seed_simulated_flags(engine)
    if APP_ENV != "production":
        with SessionLocal() as db:
            seed_demo_data_if_empty(db)
    yield


class PrivateApiResponses:
    """Keep login, patient data and errors out of HTTP caches without buffering streamed files."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            await self.app(scope, receive, send)
            return

        async def send_private(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "private, no-store"
            await send(message)

        await self.app(scope, receive, send_private)


app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION,
    description=(
        "多模态吞咽监测与分析系统（咽安护 SwallowCare）V1.0 云端数据管理与存储平台（FastAPI + JWT + RBAC）。"
        "严格遵循 V1.0 边界约束：终端采集(USB/SD卡) -> PC上位机作为核心数据网关承担全部正式信号分析 -> "
        "云端仅做数据接收/完整性校验/存储/组织与权限管理/索引下载审计（零云端算法）-> 微信小程序与 Web 管理端只读展示。"
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(PrivateApiResponses)


@app.get("/api/v1/cloud-hub/summary", tags=["V1.0 云端数据中心只读汇总（零云端算法）"])
def get_cloud_hub_summary(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("admin")),
):
    """兼容旧数据中心的只读汇总，所有计数和明细均直接来自数据库。"""
    live = _build_cloud_hub_live_data(db)
    real_workstation_sessions = (
        db.query(SwallowSession)
        .filter(
            SwallowSession.is_simulated == False,  # noqa: E712
            SwallowSession.source_mode.in_(["usb_realtime", "sd_offline_import"]),
            SwallowSession.data_origin.in_(["real_device", "sd_offline_import"]),
        )
        .count()
    )

    return {
        "status": "ok",
        "service": APP_NAME,
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "storage_policy": "STORE_AND_VERIFY_ONLY_ZERO_CLOUD_DSP",
        "communication_direction": "PC_WORKSTATION_ONE_WAY_PUSH_TO_CLOUD_ONLY",
        "db_live_counts": {
            "sessions_total": db.query(SwallowSession).count(),
            "real_workstation_sessions": real_workstation_sessions,
            "simulated_sessions": db.query(SwallowSession).filter(SwallowSession.is_simulated == True).count(),  # noqa: E712
            "raw_files_total": db.query(RawDataFile).count(),
            "verified_raw_files": db.query(RawDataFile).filter(RawDataFile.integrity_verified == True).count(),  # noqa: E712
            "audit_logs_total": db.query(AuditLog).count(),
            "devices_total": db.query(Device).count(),
            "organizations_total": db.query(Organization).count(),
            "users_total": db.query(User).count(),
        },
        "summary": live["summary"],
        "departments": live["departments"],
        "recent_reports": live["reports"][:20],
        "operation_logs": live["operation_logs"],
    }


@app.get("/api/v1/cloud-hub/live", tags=["V1.0 云端数据中心只读汇总（零云端算法）"])
def get_cloud_hub_live(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("admin")),
):
    return _build_cloud_hub_live_data(db)


def _build_cloud_hub_live_data(db: Session) -> dict:
    """纯数据库实时台账接口（管理员专用，零硬编码基准数，全量脱敏姓名与掩码手机号）。"""
    orgs = db.query(Organization).order_by(Organization.id.asc()).all()
    org_map = {o.id: o for o in orgs}
    patients = db.query(Patient).all()
    patient_map = {p.id: p for p in patients}
    devices_rows = db.query(Device).order_by(Device.device_sn.asc()).all()
    sessions_rows = db.query(SwallowSession).order_by(SwallowSession.started_at.desc()).all()
    raw_rows = db.query(RawDataFile).order_by(RawDataFile.uploaded_at.desc()).all()
    users_rows = db.query(User).order_by(User.id.asc()).all()
    user_map = {u.id: u for u in users_rows}
    bindings_rows = db.query(CareBinding).order_by(CareBinding.id.asc()).all()
    audit_rows = db.query(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(100).all()

    raw_by_session: dict[int, RawDataFile] = {}
    raw_disk_ok: dict[int, bool] = {}
    for rf in raw_rows:
        if rf.session_id and rf.session_id not in raw_by_session:
            raw_by_session[rf.session_id] = rf
        raw_disk_ok[rf.id] = bool(rf.integrity_verified and workstation.raw_archive_path(rf).is_file())

    def _org_ref(org_id: int | None, fallback_name: str = "") -> tuple[str, str]:
        org = org_map.get(org_id) if org_id else None
        if org:
            return org.org_code, org.org_name
        return "unassigned", fallback_name or "未归属科室"

    reports = []
    normal_count = 0
    attention_count = 0
    for sess in sessions_rows:
        pat = patient_map.get(sess.patient_id)
        dept_id, dept_name = _org_ref(pat.organization_id if pat else None, pat.hospital_name if pat else "")
        rf = raw_by_session.get(sess.id)
        checksum = (rf.sha256_checksum or None) if rf else None
        raw_mb = round(rf.file_size_bytes / (1024 * 1024), 2) if (rf and rf.file_size_bytes is not None) else None
        report = sess.workstation_report()
        status = report.get("status")
        if status not in ("attention", "normal"):
            status = None
        if status == "attention":
            attention_count += 1
        elif status == "normal":
            normal_count += 1
        max_duration = report.get("max_duration_s", report.get("maxDurationSec"))
        if type(max_duration) not in (float, int) or not 0 <= max_duration < math.inf:
            max_duration = None
        disk_ok = bool(rf and checksum and raw_disk_ok.get(rf.id))

        reports.append({
            "reportId": sess.session_code,
            "sessionId": sess.id,
            "rawId": rf.file_code if rf else None,
            "rawFileName": rf.file_name if rf else None,
            "rawFileAvailable": disk_ok,
            "downloadUrl": f"/api/v1/workstation/raw-files/{rf.file_code}/download" if rf else None,
            "subjectName": mask_patient_name(pat.full_name) if pat else "***",
            "patientCode": pat.patient_code if pat else None,
            "gender": pat.gender if pat else None,
            "age": age_from_birth_year(pat.birth_year) if pat else None,
            "collectedAt": utc_iso(sess.started_at),
            "uploadedAt": utc_iso(sess.server_received_at),
            "deptId": dept_id,
            "deptName": dept_name,
            "deviceId": sess.device_sn,
            "operator": sess.workstation_id,
            "algoVersion": sess.workstation_algo_version,
            "mealLabel": sess.meal_label,
            "swallowCount": sess.total_swallows,
            "avgDurationSec": sess.avg_duration_s,
            "maxDurationSec": max_duration,
            "muscleResponseSec": sess.latency_ms / 1000 if sess.latency_ms is not None else None,
            "symmetryPct": sess.symmetry_pct,
            "residueSound": sess.wet_voice_hfr,
            "smoothRatePct": sess.smooth_rate_pct,
            "swallowGrade": sess.swallow_grade,
            "safetyScore": sess.safety_score,
            "status": status,
            "syncStatus": sess.sync_status,
            "isOffline": bool(sess.is_offline_capture),
            "hasPowerCutMark": bool(sess.abnormal_shutdown),
            "rawSizeMB": raw_mb,
            "checksum": checksum,
            "checksumTail": checksum[-4:] if checksum else None,
            "summaryNote": report.get("summary") if isinstance(report.get("summary"), str) else None,
            "isSimulated": bool(sess.is_simulated),
            "dataOrigin": sess.data_origin,
            "watermarkLabel": format_data_watermark(sess.is_simulated, sess.data_origin),
        })

    bindings_by_dev_patient: dict[tuple[str, int], list[dict]] = {}
    for b in bindings_rows:
        bu = user_map.get(b.user_id)
        bindings_by_dev_patient.setdefault((b.device_sn, b.patient_id), []).append({
            "bindingId": b.id,
            "userName": bu.display_name if bu else "授权用户",
            "userRole": bu.role if bu else "family",
            "relationRole": b.relation_role,
            "relationLabel": b.relation_label,
            "canViewMedical": bool(b.can_view_medical),
            "phoneMasked": mask_phone(bu.phone_masked if bu else None),
        })

    devices = []
    for d in devices_rows:
        pat = patient_map.get(d.patient_id) if d.patient_id else None
        dept_id, dept_name = _org_ref(d.organization_id, d.hospital_name)
        if d.lifecycle_status in {"fault", "retired"}:
            dev_status = "disabled"
        elif d.online_status == "online":
            dev_status = "active"
        else:
            dev_status = "idle"
        impedances = [v for v in (d.z_ref_kohm, d.z_emg1_kohm, d.z_emg2_kohm, d.z_mic_kohm, d.z_pdt_kohm) if v is not None]
        active_bindings = (
            list(bindings_by_dev_patient.get((d.device_sn, d.patient_id), []))
            if d.patient_id is not None else []
        )
        devices.append({
            "id": d.device_sn,
            "deviceSn": d.device_sn,
            "organizationId": d.organization_id,
            "deptId": dept_id,
            "deptName": dept_name,
            "hospitalName": d.hospital_name,
            "lifecycleStatus": d.lifecycle_status,
            "onlineStatus": d.online_status,
            "status": dev_status,
            "batteryPct": d.battery_pct,
            "firmwareVersion": d.firmware_version,
            "connectionMode": d.connection_mode,
            "sensorChannels": d.sensor_channels_label,
            "lastWorkstationId": d.last_workstation_id,
            "pendingSyncCount": d.pending_sync_count,
            "pdtPressureKpa": d.pdt_pressure_kpa,
            "maxImpedanceKohm": max(impedances, default=None),
            "subjectName": mask_patient_name(pat.full_name) if pat else None,
            "patientCode": pat.patient_code if pat else None,
            "unbound": d.patient_id is None,
            "bindings": active_bindings,
            "lastHeartbeatAt": utc_iso(d.last_heartbeat_at),
        })

    raw_files = []
    total_raw_bytes = 0
    for rf in raw_rows:
        pat = patient_map.get(rf.patient_id) if rf.patient_id else None
        dept_id, dept_name = _org_ref(rf.organization_id, pat.hospital_name if pat else "")
        total_raw_bytes += rf.file_size_bytes or 0
        raw_files.append({
            "fileId": rf.id,
            "fileCode": rf.file_code,
            "fileName": rf.file_name,
            "fileFormat": rf.file_format,
            "deviceSn": rf.device_sn,
            "deptId": dept_id,
            "deptName": dept_name,
            "subjectName": mask_patient_name(pat.full_name) if pat else None,
            "patientCode": pat.patient_code if pat else None,
            "sizeBytes": rf.file_size_bytes,
            "sizeMB": round((rf.file_size_bytes or 0) / (1024 * 1024), 3),
            "checksum": rf.sha256_checksum,
            "checksumTail": rf.sha256_checksum[-4:] if rf.sha256_checksum else None,
            "integrityVerified": bool(rf.integrity_verified),
            "uploadSource": rf.upload_source,
            "syncStatus": rf.sync_status,
            "abnormalShutdown": bool(rf.abnormal_shutdown),
            "uploadedAt": utc_iso(rf.uploaded_at),
            "downloadUrl": f"/api/v1/workstation/raw-files/{rf.file_code}/download",
            "hasDiskBytes": raw_disk_ok.get(rf.id, False),
            "isSimulated": bool(rf.is_simulated),
            "dataOrigin": rf.data_origin,
            "watermarkLabel": format_data_watermark(rf.is_simulated, rf.data_origin),
        })

    members = []
    staff_roles = {"doctor", "slp", "nurse", "admin", "researcher"}
    for u in users_rows:
        dept_id, dept_name = _org_ref(u.organization_id, u.hospital_name)
        members.append({
            "id": u.id,
            "username": u.username,
            "displayName": u.display_name,
            "role": u.role,
            "phoneMasked": mask_phone(u.phone_masked),
            "deptId": dept_id,
            "deptName": dept_name,
            "badgeNo": u.badge_no or "—",
            "badgeVerified": bool(u.badge_verified),
        })

    devices_by_dept: dict[str, list[dict]] = {}
    for d in devices:
        devices_by_dept.setdefault(d["deptId"], []).append(d)
    reports_by_dept: dict[str, list[dict]] = {}
    for r in reports:
        reports_by_dept.setdefault(r["deptId"], []).append(r)
    raw_by_dept: dict[str, list[dict]] = {}
    for f in raw_files:
        raw_by_dept.setdefault(f["deptId"], []).append(f)
    staff_by_dept: dict[str, int] = {}
    for m in members:
        if m["role"] in staff_roles:
            staff_by_dept[m["deptId"]] = staff_by_dept.get(m["deptId"], 0) + 1
    patients_by_org: dict[int, int] = {}
    for p in patients:
        if p.organization_id is not None:
            patients_by_org[p.organization_id] = patients_by_org.get(p.organization_id, 0) + 1

    departments = []
    for org in orgs:
        org_devs = devices_by_dept.get(org.org_code, [])
        org_reps = reports_by_dept.get(org.org_code, [])
        org_raw = raw_by_dept.get(org.org_code, [])
        org_raw_bytes = sum(f["sizeBytes"] or 0 for f in org_raw)
        departments.append({
            "id": org.org_code,
            "orgId": org.id,
            "orgCode": org.org_code,
            "name": org.org_name,
            "shortName": org.org_name,
            "orgType": org.org_type,
            "leadName": org.contact_name,
            "status": org.status,
            "deviceTotal": len(org_devs),
            "deviceActive": sum(1 for d in org_devs if d["status"] == "active"),
            "deviceIdle": sum(1 for d in org_devs if d["status"] == "idle"),
            "deviceDisabled": sum(1 for d in org_devs if d["status"] == "disabled"),
            "reportCount": len(org_reps),
            "normalCount": sum(1 for r in org_reps if r["status"] == "normal"),
            "attentionCount": sum(1 for r in org_reps if r["status"] == "attention"),
            "rawStorageGB": round(org_raw_bytes / (1024 * 1024 * 1024), 4),
            "rawStorageMB": round(org_raw_bytes / (1024 * 1024), 2),
            "pendingReuploadCount": sum(1 for r in org_reps if r["syncStatus"] != "synced"),
            "powerCutMarkCount": sum(1 for r in org_reps if r["hasPowerCutMark"]),
            "memberCount": staff_by_dept.get(org.org_code, 0),
            "patientCount": patients_by_org.get(org.id, 0),
        })

    operation_logs = [
        mapped
        for row in audit_rows
        if (mapped := _format_audit_log_for_cloud_web(row, org_map=org_map, include_seed=True)) is not None
    ]

    return {
        "status": "ok",
        "service": APP_NAME,
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "storage_policy": "STORE_AND_VERIFY_ONLY_ZERO_CLOUD_DSP",
        "communication_direction": "PC_WORKSTATION_ONE_WAY_PUSH_TO_CLOUD_ONLY",
        "summary": {
            "department_count": len(departments),
            "device_total": len(devices),
            "device_active": sum(1 for d in devices if d["status"] == "active"),
            "device_idle": sum(1 for d in devices if d["status"] == "idle"),
            "device_disabled": sum(1 for d in devices if d["status"] == "disabled"),
            "total_report_count": len(reports),
            "normal_report_count": normal_count,
            "attention_report_count": attention_count,
            "total_raw_storage_gb": round(total_raw_bytes / (1024 * 1024 * 1024), 4),
            "total_raw_storage_mb": round(total_raw_bytes / (1024 * 1024), 2),
            "pending_reupload_count": sum(1 for r in reports if r["syncStatus"] != "synced"),
            "staff_member_count": sum(1 for m in members if m["role"] in staff_roles),
            "patient_count": len(patients),
            "audit_log_count": db.query(AuditLog).count(),
        },
        "departments": departments,
        "devices": devices,
        "reports": reports,
        "raw_files": raw_files,
        "members": members,
        "operation_logs": operation_logs,
    }


@app.get("/api/v1/portal/reports/latest", tags=["V1.0 微信小程序应用端（设备查看 · 监测记录 · 上位机结果与趋势只读展示）"])
def get_v1_portal_latest_probe(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("admin")),
):
    """只读探测接口：返回数据库中最新的真实会话与关联原件索引。"""
    sess = (
        db.query(SwallowSession)
        .order_by(SwallowSession.started_at.desc(), SwallowSession.id.desc())
        .first()
    )
    patient = db.get(Patient, sess.patient_id) if sess else None
    raw_file = (
        db.query(RawDataFile)
        .filter(RawDataFile.session_id == sess.id)
        .order_by(RawDataFile.uploaded_at.desc(), RawDataFile.id.desc())
        .first()
        if sess
        else None
    )
    checksum = raw_file.sha256_checksum if raw_file else None
    return {
        "status": "ok",
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "read_only": True,
        "latest_report_id": sess.session_code if sess else None,
        "raw_file_code": raw_file.file_code if raw_file else None,
        "subject_name": mask_patient_name(patient.full_name) if patient else None,
        "device_sn": sess.device_sn if sess else None,
        "checksum": checksum,
        "checksum_tail": checksum[-4:] if checksum else None,
        "collected_at": utc_iso(sess.started_at) if sess else None,
        "server_received_at": utc_iso(sess.server_received_at) if sess else None,
        "db_sessions_count": db.query(SwallowSession).count(),
        "db_raw_files_count": db.query(RawDataFile).count(),
    }


app.include_router(workstation.router)
app.include_router(msfs.router)
app.include_router(msfs_research.router)
app.include_router(v1_portal.router)
app.include_router(auth.router)
app.include_router(devices.router)
app.include_router(patient.router)
app.include_router(family.router)
app.include_router(hospital.router)
app.include_router(admin.router)
app.include_router(streams.router)


@app.get("/health", tags=["系统健康检查"])
def health_check():
    return {
        "status": "ok",
        "service": APP_NAME,
        "version": APP_VERSION,
        "env": APP_ENV,
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "workstation_is_primary_gateway": True,
        "communication_direction": "PC_WORKSTATION_ONE_WAY_PUSH_TO_CLOUD_ONLY",
        "cloud_to_workstation_comms": False,
        "cloud_and_miniprogram_read_only_from_cloud_db": True,
        "architecture": (
            "V1.0: Terminal(2xSEMG+Sound+Vib., USB/SD) -> PC Workstation(All Signal Analysis & One-Way Cloud Push) "
            "-> Cloud Server(Org/Storage/Verify/Index/Audit, Zero Cloud Analysis) "
            "<- Read-Only DB Query <- WeChat Mini-Program & Web Admin (Zero Comms with Workstation) "
            "[V2.0 Reserved: 4G Cat.1 Direct-to-Cloud]"
        ),
    }


if CLOUD_WEB_DIR.is_dir():
    app.mount("/web", StaticFiles(directory=str(CLOUD_WEB_DIR), html=True), name="cloud_web")

if CLINICAL_WEB_DIR.is_dir():
    app.mount("/console", StaticFiles(directory=CLINICAL_WEB_DIR, html=True), name="clinical_web")
