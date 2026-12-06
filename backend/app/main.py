"""FastAPI main entrypoint for SwallowCare Security Middleware."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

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
from .phase2_migration import ensure_user_credential_columns
from .routers import admin, auth, devices, family, hospital, patient, streams, v1_portal, workstation
from .security import mask_patient_name, mask_phone, require_roles
from .simulator import seed_demo_data_if_empty

PROJECT_ROOT = Path(__file__).resolve().parents[2]
CLINICAL_WEB_DIR = Path(os.getenv("CLINICAL_WEB_DIR", str(PROJECT_ROOT / "clinical_web")))
CLOUD_WEB_DIR = Path(os.getenv("CLOUD_WEB_DIR", str(PROJECT_ROOT / "cloud_web")))

V1_BASELINE_DEPARTMENTS = [
    {
        "id": "dept-scut",
        "name": "华南理工康复实验室",
        "shortName": "华南理工康复实验室",
        "deviceTotal": 6,
        "deviceActive": 4,
        "deviceIdle": 2,
        "deviceDisabled": 0,
        "reportCount": 112,
        "normalCount": 106,
        "attentionCount": 6,
        "rawStorageGB": 4.8,
        "pendingReuploadCount": 0,
        "powerCutMarkCount": 2,
        "memberCount": 8,
        "wechatUserCount": 42,
        "leadName": "周明远",
        "location": "五山校区康复工程楼三层",
    },
    {
        "id": "dept-sysu3",
        "name": "中山三院康复医学科",
        "shortName": "中山三院康复医学科",
        "deviceTotal": 5,
        "deviceActive": 5,
        "deviceIdle": 0,
        "deviceDisabled": 0,
        "reportCount": 84,
        "normalCount": 78,
        "attentionCount": 6,
        "rawStorageGB": 3.7,
        "pendingReuploadCount": 0,
        "powerCutMarkCount": 1,
        "memberCount": 6,
        "wechatUserCount": 38,
        "leadName": "梁慧敏",
        "location": "天河院区住院部七楼吞咽评估室",
    },
    {
        "id": "dept-gy2",
        "name": "广医二院神经内科",
        "shortName": "广医二院神经内科",
        "deviceTotal": 4,
        "deviceActive": 3,
        "deviceIdle": 0,
        "deviceDisabled": 1,
        "reportCount": 50,
        "normalCount": 46,
        "attentionCount": 4,
        "rawStorageGB": 2.3,
        "pendingReuploadCount": 1,
        "powerCutMarkCount": 1,
        "memberCount": 5,
        "wechatUserCount": 26,
        "leadName": "郑国强",
        "location": "昌岗院区神经功能检查室",
    },
    {
        "id": "dept-gdph",
        "name": "省人民医院老年医学科",
        "shortName": "省人民医院老年医学科",
        "deviceTotal": 3,
        "deviceActive": 3,
        "deviceIdle": 0,
        "deviceDisabled": 0,
        "reportCount": 38,
        "normalCount": 35,
        "attentionCount": 3,
        "rawStorageGB": 1.6,
        "pendingReuploadCount": 0,
        "powerCutMarkCount": 1,
        "memberCount": 4,
        "wechatUserCount": 20,
        "leadName": "何婉仪",
        "location": "东川院区老年综合评估中心",
    },
]

V1_BENCHMARK_REPORT = {
    "reportId": "RPT-20261122-0108",
    "rawId": "RAW-20261122-8F1A",
    "subjectName": "张*国",
    "gender": "男",
    "age": 68,
    "collectedAt": "2026-11-22 09:16",
    "deptId": "dept-scut",
    "deptName": "华南理工康复实验室",
    "deviceId": "NS-0108",
    "operator": "林志远",
    "swallowCount": 5,
    "avgDurationSec": 0.93,
    "maxDurationSec": 1.18,
    "muscleResponseSec": 0.41,
    "residueSound": 0.74,
    "status": "normal",
    "isSimulated": True,
    "rawFileAvailable": False,
    "reportSizeMB": 0.4,
    "rawSizeMB": 11.2,
    "totalSizeMB": 11.6,
    "checksum": "8f1a3c90b72d44e19a05c1187f62d3049c82e412d607b1935a84c20e719bc409",
    "checksumTail": "c409",
    "hasPowerCutMark": False,
    "summaryNote": (
        "共完成 5 次吞咽评估，平均每次吞咽用时 0.93 秒（正常 0.70–1.00 秒），"
        "最慢单次 1.18 秒（正常 0.70–1.20 秒），肌肉响应 0.41 秒（正常 0.25–0.45 秒），"
        "最高咽后残留水声 0.74（正常 0.00–0.80），各项指标均处于正常范围。"
    ),
}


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
    }
    action_label = action_map.get(
        row.action,
        "导出" if "export" in row.action else ("下载" if "download" in row.action else ("绑定" if "bind" in row.action else "上传")),
    )
    operator_name = row.actor_name or row.actor_id or "科室上位机"
    role_label = "科室采集操作员" if row.actor_type == "workstation" else "平台临床/管理人员"

    if row.action == "raw_file_upload" and row.status == "rejected":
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
        from_s = detail_obj.get("from_status") or "待复核"
        to_s = detail_obj.get("to_status") or "已复核"
        note = detail_obj.get("reviewer_note") or ""
        suffix = f"（备注：{note}）" if note else ""
        detail_text = f"{operator_name} 复核了波形切片 {row.resource_code}（{from_s} → {to_s}）{suffix}。"
    elif row.action == "session_final_signoff":
        detail_text = f"{operator_name} 完成了会话 {row.resource_code} 的临床复核定稿并锁定审计。"
    elif row.action == "prescription_issue":
        detail_text = f"{operator_name} 签发并更新了患者处方 {row.resource_code}。"
    elif row.action == "device_register":
        ws_label = detail_obj.get("workstation")
        ws_part = f"（工位 {ws_label}）" if ws_label else ""
        detail_text = f"{operator_name} 登记了采集设备 {row.resource_code}{ws_part}并完成科室台账建档。"
    elif row.action == "device_lifecycle":
        hosp = detail_obj.get("hospital_name") or "当前协作机构"
        ws_label = detail_obj.get("workstation")
        ws_part = f"，工位：{ws_label}" if ws_label else ""
        detail_text = (
            f"{operator_name} 调整设备 {row.resource_code} 状态为「{detail_obj.get('lifecycle_status', '')}」"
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
        detail_text = f"{operator_name} 执行了 {row.action}（对象 {row.resource_code}，状态 {row.status}）。"

    detail_text = mask_phone(detail_text)

    org = org_map.get(row.organization_id) if (org_map and row.organization_id) else None
    dept_id = org.org_code if org else "unassigned"
    dept_name = org.org_name if org else "平台公共审计"

    return {
        "id": f"LOG-DB-{row.id}",
        "time": row.created_at.strftime("%Y-%m-%d %H:%M"),
        "operator": operator_name,
        "role": role_label,
        "deptId": dept_id,
        "deptName": dept_name,
        "actionType": action_label,
        "status": row.status,
        "detail": detail_text,
    }


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_user_credential_columns(engine)
    if APP_ENV != "production":
        with SessionLocal() as db:
            seed_demo_data_if_empty(db)
    yield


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


@app.get("/api/v1/cloud-hub/summary", tags=["V1.0 云端数据中心只读汇总（零云端算法）"])
def get_cloud_hub_summary(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("admin")),
):
    """只读汇总接口：查询数据库真实会话/原始文件/审计记录数量，并与 V1.0 四科室基准台账整合返回供 cloud_web 展示。"""
    db_sessions_total = db.query(SwallowSession).count()
    db_simulated_sessions = db.query(SwallowSession).filter(SwallowSession.is_simulated == True).count()  # noqa: E712
    db_raw_files_total = db.query(RawDataFile).count()
    db_verified_raw_files = db.query(RawDataFile).filter(RawDataFile.integrity_verified == True).count()  # noqa: E712
    db_audit_logs_total = db.query(AuditLog).count()
    db_devices_total = db.query(Device).count()
    db_organizations_total = db.query(Organization).count()
    db_users_total = db.query(User).count()

    live_ws_sessions = (
        db.query(SwallowSession)
        .filter(
            SwallowSession.is_simulated == False,  # noqa: E712
            SwallowSession.source_mode.in_(["usb_realtime", "sd_offline_import"]),
            SwallowSession.data_origin.in_(["real_device", "sd_offline_import"]),
        )
        .order_by(SwallowSession.started_at.desc())
        .limit(20)
        .all()
    )

    recent_reports = [dict(V1_BENCHMARK_REPORT)]
    live_normal_added = 0
    live_attention_added = 0
    live_raw_mb_added = 0.0

    for sess in live_ws_sessions:
        rf = db.query(RawDataFile).filter(RawDataFile.session_id == sess.id).first()
        pat = db.get(Patient, sess.patient_id)
        checksum = (rf.sha256_checksum or None) if rf else None
        raw_mb = rf.file_size_bytes / (1024 * 1024) if rf else None
        report = sess.workstation_report()
        status = report.get("status")
        if status not in ("attention", "normal"):
            status = None
        max_duration = report.get("max_duration_s", report.get("maxDurationSec"))
        if type(max_duration) not in (float, int) or not 0 <= max_duration < math.inf:
            max_duration = None
        live_attention_added += status == "attention"
        live_normal_added += status == "normal"
        live_raw_mb_added += raw_mb if raw_mb is not None else 0

        recent_reports.append(
            {
                "reportId": sess.session_code,
                "rawId": rf.file_code if rf else None,
                "rawFileAvailable": bool(rf and checksum and rf.integrity_verified and workstation.raw_archive_path(rf).is_file()),
                "isSimulated": sess.is_simulated,
                "dataOrigin": sess.data_origin,
                "watermarkLabel": format_data_watermark(sess.is_simulated, sess.data_origin),
                "subjectName": mask_patient_name(pat.full_name) if pat else "***",
                "gender": pat.gender if pat else None,
                "age": datetime.now(timezone.utc).year - pat.birth_year if pat and pat.birth_year else None,
                "collectedAt": sess.started_at.strftime("%Y-%m-%d %H:%M"),
                "deptId": "dept-scut",
                "deptName": "华南理工康复实验室",
                "deviceId": sess.device_sn,
                "operator": sess.workstation_id,
                "swallowCount": sess.total_swallows,
                "avgDurationSec": sess.avg_duration_s,
                "maxDurationSec": max_duration,
                "muscleResponseSec": sess.latency_ms / 1000 if sess.latency_ms is not None else None,
                "residueSound": sess.wet_voice_hfr,
                "status": status,
                "reportSizeMB": None,
                "rawSizeMB": raw_mb,
                "totalSizeMB": None,
                "checksum": checksum,
                "checksumTail": checksum[-4:] if checksum else None,
                "hasPowerCutMark": bool(sess.abnormal_shutdown),
                "summaryNote": report.get("summary") if isinstance(report.get("summary"), str) else None,
            }
        )

    departments = []
    for dept in V1_BASELINE_DEPARTMENTS:
        dept_copy = dict(dept)
        if dept_copy["id"] == "dept-scut" and live_ws_sessions:
            dept_copy["reportCount"] += len(live_ws_sessions)
            dept_copy["normalCount"] += live_normal_added
            dept_copy["attentionCount"] += live_attention_added
            dept_copy["rawStorageGB"] = round(dept_copy["rawStorageGB"] + (live_raw_mb_added / 1000.0), 1)
        departments.append(dept_copy)

    audit_rows = db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(30).all()
    org_map = {org.id: org for org in db.query(Organization).all()}
    operation_logs = []
    for row in audit_rows:
        mapped = _format_audit_log_for_cloud_web(row, org_map=org_map)
        if mapped is not None:
            operation_logs.append(mapped)

    baseline_reports = 284
    baseline_normal = 265
    baseline_attention = 19
    baseline_storage_gb = 12.4
    live_count = len(live_ws_sessions)

    return {
        "status": "ok",
        "service": APP_NAME,
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "storage_policy": "STORE_AND_VERIFY_ONLY_ZERO_CLOUD_DSP",
        "communication_direction": "PC_WORKSTATION_ONE_WAY_PUSH_TO_CLOUD_ONLY",
        "db_live_counts": {
            "sessions_total": db_sessions_total,
            "real_workstation_sessions": live_count,
            "simulated_sessions": db_simulated_sessions,
            "raw_files_total": db_raw_files_total,
            "verified_raw_files": db_verified_raw_files,
            "audit_logs_total": db_audit_logs_total,
            "devices_total": db_devices_total,
            "organizations_total": db_organizations_total,
            "users_total": db_users_total,
        },
        "summary": {
            "baseline_is_simulated": True,
            "department_count": 4,
            "device_total": 18,
            "device_active": 15,
            "device_idle": 2,
            "device_disabled": 1,
            "baseline_report_count": baseline_reports,
            "live_uploaded_report_count": live_count,
            "total_report_count": baseline_reports + live_count,
            "normal_report_count": baseline_normal + live_normal_added,
            "attention_report_count": baseline_attention + live_attention_added,
            "baseline_raw_storage_gb": baseline_storage_gb,
            "total_raw_storage_gb": round(baseline_storage_gb + (live_raw_mb_added / 1000.0), 1),
            "pending_reupload_count": 1,
            "staff_member_count": 23,
            "wechat_viewer_count": 126,
            "db_sessions_count": db_sessions_total,
            "db_raw_files_count": db_raw_files_total,
            "db_audit_logs_count": db_audit_logs_total,
        },
        "benchmark_record": dict(V1_BENCHMARK_REPORT),
        "departments": departments,
        "recent_reports": recent_reports,
        "operation_logs": operation_logs,
    }


@app.get("/api/v1/cloud-hub/live", tags=["V1.0 云端数据中心只读汇总（零云端算法）"])
def get_cloud_hub_live(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_roles("admin")),
):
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
    for rf in raw_rows:
        if rf.session_id and rf.session_id not in raw_by_session:
            raw_by_session[rf.session_id] = rf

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
        disk_ok = bool(rf and checksum and rf.integrity_verified and workstation.raw_archive_path(rf).is_file())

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
            "age": datetime.now(timezone.utc).year - pat.birth_year if pat and pat.birth_year else None,
            "collectedAt": sess.started_at.strftime("%Y-%m-%d %H:%M"),
            "uploadedAt": sess.server_received_at.strftime("%Y-%m-%d %H:%M"),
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
        active_bindings = []
        if d.patient_id is not None:
            for b in bindings_rows:
                if b.device_sn == d.device_sn and b.patient_id == d.patient_id:
                    bu = user_map.get(b.user_id)
                    active_bindings.append({
                        "bindingId": b.id,
                        "userName": bu.display_name if bu else "授权用户",
                        "userRole": bu.role if bu else "family",
                        "relationRole": b.relation_role,
                        "relationLabel": b.relation_label,
                        "canViewMedical": bool(b.can_view_medical),
                        "phoneMasked": mask_phone(bu.phone_masked if bu else None),
                    })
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
            "lastHeartbeatAt": d.last_heartbeat_at.strftime("%Y-%m-%d %H:%M"),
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
            "uploadedAt": rf.uploaded_at.strftime("%Y-%m-%d %H:%M"),
            "downloadUrl": f"/api/v1/workstation/raw-files/{rf.file_code}/download",
            "hasDiskBytes": bool(rf.integrity_verified and workstation.raw_archive_path(rf).is_file()),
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

    departments = []
    for org in orgs:
        org_devs = [d for d in devices if d["deptId"] == org.org_code]
        org_reps = [r for r in reports if r["deptId"] == org.org_code]
        org_raw = [f for f in raw_files if f["deptId"] == org.org_code]
        org_members = [m for m in members if m["deptId"] == org.org_code and m["role"] in staff_roles]
        org_patients = [p for p in patients if p.organization_id == org.id]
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
            "rawStorageGB": round(sum(f["sizeBytes"] or 0 for f in org_raw) / (1024 * 1024 * 1024), 4),
            "rawStorageMB": round(sum(f["sizeBytes"] or 0 for f in org_raw) / (1024 * 1024), 2),
            "pendingReuploadCount": sum(1 for r in org_reps if r["syncStatus"] != "synced"),
            "powerCutMarkCount": sum(1 for r in org_reps if r["hasPowerCutMark"]),
            "memberCount": len(org_members),
            "patientCount": len(org_patients),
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
    """只读探测与标杆摘要接口：供小程序与 H5 交互预览页确认云端只读服务在线状态（零云端算法）。"""
    return {
        "status": "ok",
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "read_only": True,
        "latest_report_id": V1_BENCHMARK_REPORT["reportId"],
        "raw_file_code": V1_BENCHMARK_REPORT["rawId"],
        "subject_name": mask_patient_name(V1_BENCHMARK_REPORT["subjectName"]),
        "device_sn": V1_BENCHMARK_REPORT["deviceId"],
        "checksum": V1_BENCHMARK_REPORT["checksum"],
        "checksum_tail": V1_BENCHMARK_REPORT["checksumTail"],
        "db_sessions_count": db.query(SwallowSession).count(),
        "db_raw_files_count": db.query(RawDataFile).count(),
    }


app.include_router(workstation.router)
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
