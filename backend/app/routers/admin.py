"""Reserved Cloud Web Admin endpoints (Multi-hospital device lifecycle, RBAC bindings, ops overview)."""

from __future__ import annotations

import json
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..checkins import FAMILY_FOLLOWUP
from ..config import ARCHITECTURE_VERSION, CLOUD_SIGNAL_ANALYSIS_ENABLED
from ..database import get_db
from ..models import Alert, AuditLog, CareBinding, Device, Organization, Patient, RawDataFile, SwallowSession, User
from ..schemas import (
    AdminBindingUpdateRequest,
    AdminDeviceLifecycleRequest,
    AdminDeviceRegisterRequest,
    AdminMemberCreateRequest,
    OrganizationCreateRequest,
)
from ..security import RAW_FILE_ROLES, hash_password, mask_patient_name, mask_phone, require_roles, scope_raw_files
from ..timeutil import utc_iso, utc_now

router = APIRouter(prefix="/api/v1/admin", tags=["V1.0 云端数据管理平台（组织管理 · 终端台账 · 原始数据索引 · 权限审计）"])


@router.get("/overview")
def get_admin_overview(
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """云端管理后台全局监控汇总：覆盖多医院、设备在线率、告警与会话统计。"""
    devices = db.query(Device).all()
    hospitals = {}
    for d in devices:
        h = d.hospital_name
        hospitals.setdefault(h, {"hospital_name": h, "total_devices": 0, "online_devices": 0, "bound_devices": 0})
        hospitals[h]["total_devices"] += 1
        if d.online_status == "online":
            hospitals[h]["online_devices"] += 1
        if d.lifecycle_status == "bound":
            hospitals[h]["bound_devices"] += 1

    return {
        "architecture_version": ARCHITECTURE_VERSION,
        "cloud_signal_analysis_deployed": CLOUD_SIGNAL_ANALYSIS_ENABLED,
        "total_organizations": db.query(Organization).count(),
        "total_devices": len(devices),
        "online_devices": sum(1 for d in devices if d.online_status == "online"),
        "bound_devices": sum(1 for d in devices if d.lifecycle_status == "bound"),
        "retired_devices": sum(1 for d in devices if d.lifecycle_status == "retired"),
        "total_patients": db.query(Patient).count(),
        "total_sessions": db.query(SwallowSession).count(),
        "total_raw_files": db.query(RawDataFile).count(),
        "verified_raw_files": db.query(RawDataFile).filter(RawDataFile.integrity_verified == True).count(),  # noqa: E712
        "audit_log_count": db.query(AuditLog).count(),
        "simulated_sessions": db.query(SwallowSession).filter(SwallowSession.is_simulated == True).count(),  # noqa: E712
        "unsynced_sessions": db.query(SwallowSession).filter(SwallowSession.sync_status != "synced").count(),
        "abnormal_shutdown_sessions": db.query(SwallowSession).filter(SwallowSession.abnormal_shutdown == True).count(),  # noqa: E712
        "open_alerts": db.query(Alert).filter(
            Alert.alert_type != FAMILY_FOLLOWUP, Alert.status.in_(["PENDING", "CLAIMED"]),
        ).count(),
        "hospitals": list(hospitals.values()),
    }


@router.get("/devices")
def list_all_devices(
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    devices = db.query(Device).order_by(Device.device_sn.asc()).all()
    result = []
    for d in devices:
        p = db.query(Patient).filter(Patient.id == d.patient_id).first() if d.patient_id else None
        result.append({
            "device_sn": d.device_sn,
            "organization_id": d.organization_id,
            "hospital_name": d.hospital_name,
            "connection_mode": d.connection_mode,
            "sensor_channels_label": d.sensor_channels_label,
            "last_workstation_id": d.last_workstation_id,
            "sim_iccid": d.sim_iccid,
            "lifecycle_status": d.lifecycle_status,
            "online_status": d.online_status,
            "battery_pct": d.battery_pct,
            "pdt_pressure_kpa": d.pdt_pressure_kpa,
            "patient_code": p.patient_code if p else None,
            "masked_name": mask_patient_name(p.full_name) if p else None,
            "last_heartbeat_at": utc_iso(d.last_heartbeat_at),
        })
    return {"devices": result}


@router.post("/devices/register")
def register_new_device(
    body: AdminDeviceRegisterRequest,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """新监测终端出厂/入库注册（绑定组织与通道配置）。"""
    sn = body.device_sn.strip().upper()
    if db.query(Device).filter(Device.device_sn == sn).first():
        raise HTTPException(status_code=409, detail=f"设备 {sn} 已注册")
    org = None
    if body.organization_id is not None:
        org = db.query(Organization).filter(Organization.id == body.organization_id).first()
        if org is None:
            raise HTTPException(status_code=404, detail="指定的协作机构不存在")
    hospital_name = body.hospital_name.strip()
    if org and "hospital_name" not in body.model_fields_set:
        hospital_name = org.org_name
    elif not hospital_name and org:
        hospital_name = org.org_name

    workstation_id = body.last_workstation_id.strip() or (f"{org.org_code}-WS-01" if org else "PC-WS-LAB-01")
    dev = Device(
        device_sn=sn,
        organization_id=body.organization_id,
        hospital_name=hospital_name or "华南康复随访中心",
        connection_mode=body.connection_mode,
        sensor_channels_label=body.sensor_channels_label,
        last_workstation_id=workstation_id,
        sim_iccid=body.sim_iccid,
        lifecycle_status="registered",
        online_status=body.online_status,
        battery_pct=100,
        last_heartbeat_at=utc_now(),
    )
    db.add(dev)
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(admin.id),
            actor_name=admin.display_name,
            organization_id=body.organization_id,
            action="device_register",
            resource_type="device",
            resource_code=sn,
            status="success",
            detail_json=json.dumps(
                {"connection_mode": body.connection_mode, "workstation": workstation_id},
                ensure_ascii=False,
            ),
        )
    )
    db.commit()
    return {
        "registered": True,
        "device_sn": dev.device_sn,
        "organization_id": dev.organization_id,
        "hospital_name": dev.hospital_name,
        "last_workstation_id": dev.last_workstation_id,
        "lifecycle_status": dev.lifecycle_status,
        "online_status": dev.online_status,
    }


@router.patch("/devices/{device_sn}/lifecycle")
def update_device_lifecycle(
    device_sn: str,
    body: AdminDeviceLifecycleRequest,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """设备报废/故障/恢复及所属科室调拨生命周期管理。"""
    if body.lifecycle_status not in {"registered", "bound", "fault", "retired"}:
        raise HTTPException(status_code=400, detail="无效的生命周期状态")
    dev = db.query(Device).filter(Device.device_sn == device_sn.strip().upper()).first()
    if dev is None:
        raise HTTPException(status_code=404, detail="设备不存在")
    if body.organization_id is not None:
        org = db.query(Organization).filter(Organization.id == body.organization_id).first()
        if org is None:
            raise HTTPException(status_code=404, detail="指定的协作机构不存在")
        dev.organization_id = org.id
        dev.hospital_name = org.org_name
    if body.hospital_name:
        dev.hospital_name = body.hospital_name.strip()
    if body.last_workstation_id is not None:
        dev.last_workstation_id = body.last_workstation_id.strip()

    dev.lifecycle_status = body.lifecycle_status
    if body.lifecycle_status in {"registered", "retired"}:
        dev.patient_id = None
        dev.online_status = "offline"
    if body.online_status is not None and body.lifecycle_status != "retired":
        dev.online_status = body.online_status

    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(admin.id),
            actor_name=admin.display_name,
            organization_id=dev.organization_id,
            action="device_lifecycle",
            resource_type="device",
            resource_code=dev.device_sn,
            status="success",
            detail_json=json.dumps(
                {
                    "lifecycle_status": dev.lifecycle_status,
                    "online_status": dev.online_status,
                    "hospital_name": dev.hospital_name,
                    "workstation": dev.last_workstation_id,
                },
                ensure_ascii=False,
            ),
        )
    )
    db.commit()
    return {
        "updated": True,
        "device_sn": dev.device_sn,
        "organization_id": dev.organization_id,
        "hospital_name": dev.hospital_name,
        "last_workstation_id": dev.last_workstation_id,
        "lifecycle_status": dev.lifecycle_status,
        "online_status": dev.online_status,
    }


@router.post("/members")
def create_admin_member(
    body: AdminMemberCreateRequest,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """管理员新增协作机构成员账号（写入数据库与脱敏审计）。"""
    org = db.query(Organization).filter(Organization.id == body.organization_id).first()
    if org is None:
        raise HTTPException(status_code=404, detail="所属协作机构不存在")
    username = body.username.strip().lower()
    if not username:
        raise HTTPException(status_code=422, detail="登录账号不能为空")
    existing = db.query(User).filter(User.username == username).first()
    if existing is not None:
        raise HTTPException(status_code=409, detail=f"账号 {username} 已存在")

    phone_masked = mask_phone(body.phone)
    display_name = body.display_name.strip()
    badge_no = body.badge_no.strip()
    user = User(
        openid=f"local_{username}_{uuid.uuid4().hex[:8]}",
        username=username,
        password_hash=hash_password(body.password),
        organization_id=org.id,
        role=body.role,
        display_name=display_name,
        phone_masked=phone_masked,
        hospital_name=org.org_name,
        badge_no=badge_no,
        badge_verified=True,
        consent_signed_at=utc_now(),
    )
    db.add(user)
    db.flush()
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(admin.id),
            actor_name=admin.display_name,
            organization_id=org.id,
            action="member_create",
            resource_type="user",
            resource_code=username,
            status="success",
            detail_json=json.dumps(
                {
                    "display_name": display_name,
                    "role": body.role,
                    "badge_no": badge_no or "—",
                    "phone_masked": phone_masked,
                },
                ensure_ascii=False,
            ),
        )
    )
    db.commit()
    db.refresh(user)
    return {
        "created": True,
        "user": {
            "id": user.id,
            "username": user.username,
            "display_name": user.display_name,
            "role": user.role,
            "dept_code": org.org_code,
            "dept_name": org.org_name,
            "badge_no": user.badge_no or "—",
            "phone_masked": user.phone_masked,
        },
    }


@router.patch("/bindings/{binding_id}")
def update_care_binding(
    binding_id: int,
    body: AdminBindingUpdateRequest,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """管理员更新设备与受试者/家属的只读查阅授权属性。"""
    binding = db.query(CareBinding).filter(CareBinding.id == binding_id).first()
    if binding is None:
        raise HTTPException(status_code=404, detail="授权绑定记录不存在")
    if body.relation_label is not None:
        binding.relation_label = body.relation_label.strip()
    if body.can_view_medical is not None:
        binding.can_view_medical = body.can_view_medical
    dev = db.query(Device).filter(Device.device_sn == binding.device_sn).first()
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(admin.id),
            actor_name=admin.display_name,
            organization_id=dev.organization_id if dev else admin.organization_id,
            action="binding_update",
            resource_type="care_binding",
            resource_code=binding.device_sn,
            status="success",
            detail_json=json.dumps(
                {
                    "binding_id": binding.id,
                    "relation_label": binding.relation_label,
                    "can_view_medical": bool(binding.can_view_medical),
                },
                ensure_ascii=False,
            ),
        )
    )
    db.commit()
    return {
        "updated": True,
        "binding_id": binding.id,
        "device_sn": binding.device_sn,
        "relation_label": binding.relation_label,
        "can_view_medical": bool(binding.can_view_medical),
    }


@router.get("/bindings")
def list_role_bindings(
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """查看并审计小程序扫码角色与数据权限绑定表。"""
    rows = db.query(CareBinding).all()
    items = []
    for b in rows:
        u = db.query(User).filter(User.id == b.user_id).first()
        p = db.query(Patient).filter(Patient.id == b.patient_id).first()
        items.append({
            "binding_id": b.id,
            "user_name": u.display_name if u else "",
            "user_role": u.role if u else "",
            "patient_code": p.patient_code if p else "",
            "device_sn": b.device_sn,
            "relation_role": b.relation_role,
            "relation_label": b.relation_label,
            "alert_priority": b.alert_priority,
            "can_view_medical": b.can_view_medical,
        })
    return {"bindings": items}


@router.get("/organizations")
def list_organizations(
    admin: User = Depends(require_roles("admin", "doctor", "researcher")),
    db: Session = Depends(get_db),
):
    """V1.0 云端用户与组织管理：查询全部课题组/医院科室/康复中心及挂靠终端/成员数。"""
    orgs = db.query(Organization).order_by(Organization.id.asc()).all()
    items = []
    for o in orgs:
        items.append({
            "id": o.id,
            "org_code": o.org_code,
            "org_name": o.org_name,
            "org_type": o.org_type,
            "contact_name": o.contact_name,
            "status": o.status,
            "member_count": db.query(User).filter(User.organization_id == o.id).count(),
            "device_count": db.query(Device).filter(Device.organization_id == o.id).count(),
            "raw_file_count": db.query(RawDataFile).filter(RawDataFile.organization_id == o.id).count(),
            "created_at": utc_iso(o.created_at),
        })
    return {"total": len(items), "organizations": items}


@router.post("/organizations")
def create_organization(
    body: OrganizationCreateRequest,
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """V1.0 云端新建组织（课题组/医院科室/康复中心）。"""
    code = body.org_code.strip().upper()
    if db.query(Organization).filter(Organization.org_code == code).first():
        raise HTTPException(status_code=409, detail=f"组织编码 {code} 已存在")
    org = Organization(
        org_code=code,
        org_name=body.org_name.strip(),
        org_type=body.org_type,
        contact_name=body.contact_name.strip(),
        status="active",
    )
    db.add(org)
    db.flush()
    db.add(
        AuditLog(
            actor_type="user",
            actor_id=str(admin.id),
            actor_name=admin.display_name,
            organization_id=org.id,
            action="org_create",
            resource_type="organization",
            resource_code=org.org_code,
            status="success",
            detail_json=json.dumps({"org_name": org.org_name, "org_type": org.org_type}, ensure_ascii=False),
        )
    )
    db.commit()
    return {"created": True, "organization_id": org.id, "org_code": org.org_code, "org_name": org.org_name}


@router.get("/raw-files")
def list_raw_data_files(
    device_sn: Optional[str] = Query(default=None),
    upload_source: Optional[str] = Query(default=None, description="usb_realtime | sd_offline_import"),
    user: User = Depends(require_roles(*RAW_FILE_ROLES)),
    db: Session = Depends(get_db),
):
    """V1.0 云端原始数据索引台账（校验 SHA-256 指纹、关联监测记录与下载链接）。"""
    q = scope_raw_files(db.query(RawDataFile), db, user).order_by(RawDataFile.uploaded_at.desc())
    if device_sn:
        q = q.filter(RawDataFile.device_sn == device_sn.strip().upper())
    if upload_source:
        q = q.filter(RawDataFile.upload_source == upload_source)
    rows = q.limit(100).all()
    return {
        "total": len(rows),
        "files": [
            {
                "file_id": r.id,
                "file_code": r.file_code,
                "device_sn": r.device_sn,
                "session_id": r.session_id,
                "workstation_id": r.workstation_id,
                "upload_source": r.upload_source,
                "file_name": r.file_name,
                "file_format": r.file_format,
                "file_size_bytes": r.file_size_bytes,
                "sha256_checksum": r.sha256_checksum,
                "integrity_verified": r.integrity_verified,
                "is_simulated": r.is_simulated,
                "data_origin": r.data_origin,
                "abnormal_shutdown": r.abnormal_shutdown,
                "uploaded_at": utc_iso(r.uploaded_at),
                "download_url": f"/api/v1/workstation/raw-files/{r.file_code}/download",
            }
            for r in rows
        ],
    }


@router.get("/audit-logs")
def list_audit_logs(
    action: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    admin: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """V1.0 云端数据接收、校验失败与原始数据下载操作审计日志。"""
    q = db.query(AuditLog).order_by(AuditLog.created_at.desc())
    if action:
        q = q.filter(AuditLog.action == action)
    rows = q.limit(limit).all()
    return {
        "total": len(rows),
        "logs": [
            {
                "id": l.id,
                "actor_type": l.actor_type,
                "actor_id": l.actor_id,
                "actor_name": l.actor_name,
                "organization_id": l.organization_id,
                "action": l.action,
                "resource_type": l.resource_type,
                "resource_code": l.resource_code,
                "status": l.status,
                "detail": json.loads(l.detail_json or "{}"),
                "created_at": utc_iso(l.created_at),
            }
            for l in rows
        ],
    }
