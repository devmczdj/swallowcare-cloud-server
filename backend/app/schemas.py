"""Pydantic v2 request and response schemas for SwallowCare API."""

from __future__ import annotations

from typing import Annotated, Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator

from .algorithm_plugin import AlgorithmOutputPayload
from .msfs.catalog import NOMINAL_HZ


# ---------- Auth & Compliance (01 / 13 / 19 / 20) ----------

class WechatLoginRequest(BaseModel):
    wx_code: Optional[str] = Field(default=None, description="微信小程序 wx.login 返回的临时 code")
    demo_role: Optional[str] = Field(
        default=None,
        description="开发/演示模式角色直登：patient | family | doctor | slp | nurse | admin",
    )
    accept_consent: bool = Field(default=True, description="是否勾选《知情同意书与隐私保护指引》")


class PasswordLoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64, description="登录账号或工号")
    password: str = Field(..., min_length=6, max_length=128, description="登录密码")
    accept_consent: bool = Field(default=True, description="是否已阅读并同意临床数据访问与隐私保护规范")


class AcceptSelfInviteRequest(BaseModel):
    invite_code: str = Field(..., min_length=16, max_length=128, description="主照护人生成的一次性本人邀请码")
    display_name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    wx_code: str = Field(
        ...,
        min_length=1,
        max_length=128,
        description="微信 wx.login 临时 code，用于后续重新登录",
    )
    accept_consent: bool = Field(default=True, description="是否已阅读并同意临床数据访问与隐私保护规范")


class SwitchModeRequest(BaseModel):
    target_role: str = Field(..., description="patient | family | doctor")


class ClinicianVerifyRequest(BaseModel):
    hospital_name: str = Field(..., min_length=2)
    mdt_role: str = Field(..., description="doctor | slp | nurse")
    badge_no: str = Field(..., min_length=3)
    mdt_group: str = Field(default="李哲康诊疗组")


class PrivacySettingsRequest(BaseModel):
    privacy_hide_elder_waveform: Optional[bool] = None
    privacy_hospital_desensitize: Optional[bool] = None
    low_battery_silent_family: Optional[bool] = None
    over_pressure_guard_enabled: Optional[bool] = None


# ---------- Devices & 4G Ingestion (17 / 02 / 18 / 16 / 20) ----------

class DeviceBindRequest(BaseModel):
    device_sn: str = Field(..., description="扫码识别的颈环机身 SN，如 NS-0125")
    patient_call_name: str = Field(..., description="长辈称谓，如 李阿姨")
    patient_full_name: str = Field(..., description="受试者姓名")
    gender: str = Field(default="男")
    diagnosis: str = Field(default="脑卒中恢复期")
    preferred_dialect: str = Field(default="cantonese", description="cantonese | mandarin")
    relation_label: str = Field(default="子女（主照护人）")


class PatientBirthYearUpdateRequest(BaseModel):
    birth_year: int = Field(..., ge=1920, le=2020, description="患者本人补录或更正出生年份")


class PatientProfileUpdateRequest(BaseModel):
    birth_year: int = Field(..., ge=1920, le=2020, description="患者本人在个人资料中补录或更正出生年份")


class DeviceTelemetryIngestRequest(BaseModel):
    """4G Cat.1 颈环直连云端上报载荷（全程零手机蓝牙中转，支持幂等去重、离线补传与模拟水印）。"""
    device_sn: str
    idempotency_key: Optional[str] = Field(
        default=None, max_length=128, description="幂等去重键，推荐格式 device_sn:session_code:hw_ts_us"
    )
    data_origin: str = Field(
        default="real_device", description="real_device | simulated | open_dataset | sd_offline_import"
    )
    is_simulated: bool = Field(default=False, description="模拟/联调数据水印标识")
    sync_status: str = Field(default="synced", description="unsynced | syncing | synced")
    is_offline_capture: bool = Field(default=False, description="是否为离网本地缓存后的补传会话")
    abnormal_shutdown: bool = Field(default=False, description="是否异常断电/未正常闭合采集")
    battery_pct: int = Field(ge=0, le=100)
    signal_rssi: int = Field(default=-74)
    pending_sync_count: int = Field(default=0, ge=0)
    z_ref_kohm: float = Field(ge=0.0)
    z_emg1_kohm: float = Field(ge=0.0)
    z_emg2_kohm: float = Field(ge=0.0)
    z_mic_kohm: float = Field(ge=0.0)
    z_pdt_kohm: float = Field(ge=0.0)
    pdt_pressure_kpa: float = Field(ge=0.0)
    meal_slot: Optional[str] = Field(default=None, description="若伴随吞咽事件上报可附带餐次")
    latency_ms: Optional[float] = None
    total_duration_s: Optional[float] = None
    symmetry_pct: Optional[float] = None
    wet_voice_hfr: Optional[float] = None
    cough_detected: bool = False


class DeviceResetCheckRequest(BaseModel):
    action: str = Field(
        default="recheck_normal",
        description="recheck_normal | simulate_detach | simulate_overpressure | simulate_weak_4g",
    )


# ---------- Patient Elderly Track A (03 / 04 / 14 / 05 / 21 / 22 / 23 / 24) ----------

class Comfort7PtSubmitRequest(BaseModel):
    patient_id: int
    region_scores: Dict[str, int] = Field(
        ...,
        description="7个颈部区域1-7分舒适度评分（前颈正中/耳后参考/下颌左/下颌右/颈侧左/颈侧右/后颈磁吸）",
    )
    overall_feeling: str = Field(default="松紧刚好", description="非常舒服 | 松紧刚好 | 有点勒紧")


class Eat10SubmitRequest(BaseModel):
    patient_id: int
    item_scores: List[int] = Field(..., min_length=10, max_length=10, description="EAT-10 10道题每题0-4分")


class DailyCheckinUpdateRequest(BaseModel):
    patient_id: int
    checkin_date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$",
                                       description="可选，读取打卡时的北京时间日期。跨日时返回 409。")
    expected_revision: Optional[str] = Field(default=None, pattern=r"^[0-9a-f]{64}$",
                                            description="可选，沿用最近读取的 revision 防止覆盖另一台设备的更新。")
    expected_prescription_version: Optional[int] = Field(
        default=None, gt=0, strict=True, description="提交训练组数时，传入跟练方案的 version_id。",
    )
    breakfast_done: Optional[bool] = None
    snack_done: Optional[bool] = None
    lunch_done: Optional[bool] = None
    dinner_done: Optional[bool] = None
    thickened_cups: Optional[int] = Field(default=None, ge=0, le=20)
    sit_upright_30m: Optional[bool] = None
    oral_hygiene_done: Optional[bool] = None
    ctar_sets_completed: Optional[int] = Field(default=None, ge=0, le=10)


class MealEntryRequest(BaseModel):
    """A dated observation, independent from a legacy completion checkbox."""

    model_config = {"extra": "forbid", "strict": True}
    patient_id: int = Field(gt=0)
    checkin_date: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    expected_revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    signs: List[Annotated[int, Field(ge=0, le=2)]] = Field(
        min_length=1, max_length=2, description="0 清嗓，1 呛到，2 都没有。2 必须单独选择。",
    )

    @field_validator("signs")
    @classmethod
    def distinct_observations(cls, signs: List[int]) -> List[int]:
        if len(set(signs)) != len(signs) or (2 in signs and len(signs) != 1):
            raise ValueError("表现选项不能重复，选择「都没有」时不可同时勾选其他项")
        return sorted(signs)


class MealObservationRequest(MealEntryRequest):
    effort: int = Field(ge=0, le=2, description="本人自述。0 不费劲，1 有点费劲，2 很费劲。")
    helper: int = Field(ge=0, le=1, description="0 本人填写，1 家人协助。实际登录身份由服务端记录。")
    request_family_followup: bool = Field(default=False, description="仅在本人明确请求时生成站内家属跟进提醒。")


class FamilyMealObservationRequest(MealEntryRequest):
    """Family members can observe signs but cannot report another person's perceived effort."""

    helper: int = Field(ge=2, le=2, description="固定为 2，表示家属观察。")
    effort: None = Field(description="明确传 null，家属不能推测患者感受。")


class GentleSelfHelpAckRequest(BaseModel):
    patient_id: int = Field(gt=0)
    action: Literal["feeling_better", "call_family"]


# ---------- Family Guardian (06 / 07 / 08 / 15 / 25 / 26 / 27 / 28) ----------

class AlertClaimOrResolveRequest(BaseModel):
    action: str = Field(..., description="claim | resolve")
    patient_id: Optional[int] = Field(default=None, gt=0)
    resolution_note: str = Field(default="", max_length=500)


class FamilyVoicePushRequest(BaseModel):
    model_config = {"str_strip_whitespace": True}
    patient_id: int
    content_text: str = Field(..., min_length=1, max_length=200)
    audio_duration_sec: int = Field(default=6, ge=1, le=60)


class CareMessageRequest(BaseModel):
    model_config = {"str_strip_whitespace": True}
    client_message_id: Optional[str] = Field(
        default=None, pattern=r"^[a-z0-9][a-z0-9_-]{7,63}$",
        description="同一发送者的一次提交使用一个随机标识。网络重试须复用，不含个人信息。",
    )


class NurseMessageRequest(CareMessageRequest):
    patient_id: int = Field(gt=0)
    content_text: str = Field(..., min_length=1, max_length=500)
    image_tag: str = Field(default="", max_length=64)


class CareCircleMemberRequest(BaseModel):
    patient_id: int
    member_name: str = Field(..., min_length=1, max_length=64)
    relation_role: Literal["primary_family", "collab_family", "caregiver"] = Field(
        default="collab_family",
        description="primary_family | collab_family | caregiver",
    )
    relation_label: str = Field(default="次女（协同看护）", min_length=1, max_length=32)
    alert_priority: int = Field(default=2, ge=1, le=99)
    can_view_medical: bool = Field(default=False)


# ---------- Hospital MDT Workbench (09 / 10 / 11 / 12 / 29 / 30 / 31 / 32) ----------

class WaveformReviewRequest(BaseModel):
    decision: Optional[str] = Field(default=None, description="confirmed_high_risk | artifact_dismissed")
    reviewer_note: str = Field(default="")
    grade_code: Optional[Literal["normal", "delay", "wet_voice", "artifact"]] = None
    onset_sec: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    offset_sec: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    recomputed_ptt_s: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)


class RuleResolutionItem(BaseModel):
    clip_id: int
    decision: Literal["accept", "reject"]


class SessionFinalSignoffRequest(BaseModel):
    opinion: str = Field(default="", max_length=3000)
    resolutions: List[RuleResolutionItem] = Field(default_factory=list)


class WstSubmitRequest(BaseModel):
    patient_id: int
    elapsed_sec: float = Field(..., gt=0.0, le=120.0)
    swallow_count: int = Field(..., ge=1, le=10)
    choking_level: str = Field(..., description="none | mild | frequent_incomplete")


class VvstFoisSubmitRequest(BaseModel):
    patient_id: int
    matrix_results: Dict[str, Dict[str, Any]] = Field(
        ...,
        description="3x3 容积(5/10/20mL) × 黏度(iddsi0/iddsi2/iddsi4) 安全性与有效性结果",
    )
    recommended_iddsi_liquid: int = Field(default=2, ge=0, le=4)
    recommended_bolus_ml: int = Field(default=5, ge=3, le=20)
    fois_level: int = Field(..., ge=1, le=7)


class PrescriptionIssueRequest(BaseModel):
    patient_id: int
    iddsi_liquid_level: int = Field(..., ge=0, le=4)
    iddsi_food_level: int = Field(..., ge=3, le=7)
    bolus_limit_ml: int = Field(default=5, ge=3, le=20)
    ctar_sets_per_day: int = Field(default=3, ge=1, le=6)
    ctar_reps_per_set: int = Field(default=5, ge=3, le=15)
    ctar_hold_sec: int = Field(default=5, ge=3, le=15)
    voice_pack: str = Field(default="cantonese")
    followup_date: str = Field(
        default="", description="按北京时间填写 YYYY-MM-DD HH:MM 或 YYYY-MM-DD。未提供时留空，日程中标为待核对。",
    )
    doctor_note: str = Field(default="")


class MdtTicketQuery(BaseModel):
    """Optional filters narrow the verified clinician's scope. An empty list selects nobody."""

    model_config = {"extra": "forbid", "strict": True}
    patient_ids: Optional[List[Annotated[int, Field(ge=1, le=9223372036854775807)]]] = Field(
        default=None, max_length=10000,
    )
    stage: Optional[Literal["WAIT_SLP", "WAIT_DOCTOR", "WAIT_NURSE", "CLOSED"]] = None
    page: int = Field(default=1, ge=1, le=2147483647)
    page_size: int = Field(default=30, ge=1, le=100)
    snapshot_id: Optional[int] = Field(default=None, ge=0, le=9223372036854775807)


class NurseTicketReplyRequest(CareMessageRequest):
    patient_id: Optional[int] = Field(default=None, gt=0)
    reply_text: str = Field(..., min_length=1, max_length=500)
    close_ticket: bool = Field(default=False, strict=True)


# ---------- Future Web Admin Extension ----------

class AdminDeviceRegisterRequest(BaseModel):
    device_sn: str = Field(..., min_length=4)
    hospital_name: str = Field(default="华南康复随访中心")
    organization_id: Optional[int] = Field(default=None)
    connection_mode: str = Field(default="usb_sd_gateway", description="usb_sd_gateway | 4g_v2_reserved")
    sensor_channels_label: str = Field(default="2×SEMG + Sound + Vib.(机械振动)")
    sim_iccid: str = Field(default="")
    last_workstation_id: str = Field(default="")
    online_status: Literal["online", "offline"] = "online"


class AdminDeviceLifecycleRequest(BaseModel):
    lifecycle_status: str = Field(..., description="registered | bound | fault | retired")
    organization_id: Optional[int] = Field(default=None)
    hospital_name: Optional[str] = Field(default=None)
    last_workstation_id: Optional[str] = Field(default=None)
    online_status: Optional[Literal["online", "offline"]] = Field(default=None)


class AdminMemberCreateRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=64)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = Field(..., min_length=1, max_length=64)
    role: Literal["doctor", "slp", "nurse", "admin", "researcher"]
    organization_id: int
    badge_no: str = Field(default="", max_length=64)
    phone: str = Field(default="", max_length=32)


class AdminBindingUpdateRequest(BaseModel):
    relation_label: Optional[str] = Field(default=None, min_length=1, max_length=64)
    can_view_medical: Optional[bool] = Field(default=None)


class OrganizationCreateRequest(BaseModel):
    """V1.0 云端用户与组织管理：新建课题组/医院科室/康复中心组织。"""
    org_code: str = Field(..., min_length=3, max_length=32, description="唯一组织编码，如 ORG-SCUT-LAB")
    org_name: str = Field(..., min_length=2, max_length=128)
    org_type: str = Field(default="research_lab", description="research_lab | hospital_dept | rehab_center")
    contact_name: str = Field(default="")


# ---------- Continuous Hardware Stream & Host-Marker Ingestion (STM32 32-bit us Clock Domain) ----------

class _ClinicalUpload(BaseModel):
    """Do not let older routes silently drop a research task or default DRY to water."""

    @model_validator(mode="before")
    @classmethod
    def reject_msfs_fields(cls, data):
        research = {"capture_uid", "subject_id", "record_id", "condition", "window_features",
                    "windows", "feature_schema_version", "label_rule_version"}
        if isinstance(data, dict) and research.intersection(data):
            raise ValueError("MSFS 研究任务请使用 /api/v1/workstation/msfs/records")
        return data


class StreamRegisterRequest(_ClinicalUpload):
    """注册一次连续数据流采集（sEMG 1kHz 2ch int32 + PVDF + Audio，统一 STM32 32-bit 微秒时间域）。"""
    device_sn: str = Field(..., description="颈环机身 SN，如 NS-0108")
    idempotency_key: Optional[str] = Field(
        default=None, max_length=128, description="幂等去重键（推荐 device_sn:stream_id:hw_ts_start_raw_u32）"
    )
    patient_id: Optional[int] = Field(default=None, description="可选；省略时自动取设备当前绑定患者")
    meal_slot: str = Field(default="bedside_test", description="breakfast | snack | lunch | dinner | bedside_test")
    meal_label: str = Field(default="上位机连续采集（Marker 标记法）")
    source_mode: str = Field(default="sd_offline_import", description="4g_realtime | sd_offline_import | host_stream")
    data_origin: str = Field(
        default="real_device", description="real_device | simulated | open_dataset | sd_offline_import"
    )
    is_simulated: bool = Field(default=False, description="模拟/联调数据水印标记，防止污染真实临床数据")
    sync_status: str = Field(default="synced", description="unsynced | syncing | synced")
    is_offline_capture: bool = Field(default=False, description="是否离网缓存采集/待断点续传会话")
    abnormal_shutdown: bool = Field(default=False, description="是否异常断电未正常关闭（显式标识避免静默吞错）")
    hw_ts_start_raw_u32: int = Field(..., ge=0, le=0xFFFFFFFF, description="首帧 STM32 硬件 32-bit 微秒计数器值")
    semg_fs_hz: int = Field(default=NOMINAL_HZ["EMG1"], ge=100, le=4000, description="sEMG 采样率，当前锁定 1000 Hz")
    semg_channels: int = Field(default=2, ge=1, le=8, description="sEMG 通道数，当前暂定 2 通道")
    semg_ch1_site: str = Field(default="suprahyoid", description="CH1 舌骨上肌群")
    semg_ch2_site: str = Field(default="infrahyoid", description="CH2 舌骨下肌群")
    semg_format: str = Field(default="int32_adc", description="int32 原始 ADC 计数值")
    semg_uv_per_lsb: float = Field(default=0.02235, gt=0.0, description="旧流式接口的占位值，MSFS 任务应在本地按板卡标定")
    pvdf_fs_hz: int = Field(default=NOMINAL_HZ["PVDF"], ge=20, le=4000)
    audio_fs_hz: int = Field(default=NOMINAL_HZ["Audio"], ge=1000, le=48000)
    segmentation_mode: str = Field(default="host_marker", description="host_marker | auto_algorithm")
    raw_stream_url: str = Field(default="", description="原始连续数据流 COS/本地冷存储路径")


class RawEmgFramePoint(BaseModel):
    hw_ts_u32: int = Field(..., ge=0, le=0xFFFFFFFF, description="STM32 32-bit 硬件微秒时间戳")
    ch1_adc_int32: int = Field(..., ge=-2147483648, le=2147483647, description="CH1 舌骨上肌群 int32 ADC 原始值")
    ch2_adc_int32: int = Field(..., ge=-2147483648, le=2147483647, description="CH2 舌骨下肌群 int32 ADC 原始值")


class RawPvdfPoint(BaseModel):
    hw_ts_u32: int = Field(..., ge=0, le=0xFFFFFFFF)
    pressure_kpa: float


class RawAudioPoint(BaseModel):
    hw_ts_u32: int = Field(..., ge=0, le=0xFFFFFFFF)
    audio_db: float


class StreamMarkerItem(_ClinicalUpload):
    """上位机 Marker 标记条目（动作开始 Marker + 等受试者恢复到静息态的边界时间戳 + 幂等去重键）。"""
    idempotency_key: Optional[str] = Field(
        default=None, max_length=128, description="可选：单条 Marker 幂等去重键（缺省自动按 device_sn:stream_code:raw_hw_ts_u32 生成）"
    )
    raw_hw_ts_u32: int = Field(..., ge=0, le=0xFFFFFFFF, description="Marker 时刻对应的 STM32 32-bit 硬件微秒")
    rest_return_raw_u32: Optional[int] = Field(
        default=None, ge=0, le=0xFFFFFFFF, description="可选：动作结束并恢复至静息态时的 STM32 32-bit 硬件微秒"
    )
    bolus_type: str = Field(default="water_5ml", description="dry_swallow | water_5ml | iddsi2_5ml | iddsi2_10ml | rest_baseline")
    marker_source: str = Field(default="host_manual_marker", description="host_manual_marker | auto_detector")
    note: str = Field(default="")
    ai_category: str = Field(default="normal", description="normal | delay | wet_cough | artifact")
    emg_frames: Optional[List[RawEmgFramePoint]] = Field(default=None, description="可选：该 Marker 窗内的原始 int32 EMG 帧样本")
    pvdf_points: Optional[List[RawPvdfPoint]] = Field(default=None, description="可选：同硬件时间域 PVDF 压力采样点")
    audio_points: Optional[List[RawAudioPoint]] = Field(default=None, description="可选：同硬件时间域 Audio 采样点")


class StreamMarkersBatchRequest(_ClinicalUpload):
    markers: List[StreamMarkerItem] = Field(..., min_length=1)
    auto_slice_clips: bool = Field(default=True, description="是否同步为每个吞咽 Marker 切片生成 waveform_clips")


class StreamSyncStatusUpdateRequest(BaseModel):
    """离线会话同步状态机流转（unsynced -> syncing -> synced）与异常断电标注。"""
    sync_status: str = Field(..., description="unsynced | syncing | synced")
    abnormal_shutdown: Optional[bool] = Field(default=None, description="可选：标记该次离线采集是否异常断电")
    bump_recompute_version: bool = Field(default=True, description="补传/回填时递增 recompute_version 版本号")
    note: str = Field(default="")


class StreamAnalyzeRequest(BaseModel):
    """可插拔吞咽分析插件调用或外部算法微服务标准契约回写请求（V1.0 正式部署请由 PC 上位机调用 /api/v1/workstation/results/ingest）。"""
    plugin_name: str = Field(default="baseline_rule_v1", description="仅开发联调兼容；V1.0 正式分析由 PC 上位机本地执行")
    external_result: Optional[AlgorithmOutputPayload] = Field(
        default=None,
        description="PC 上位机 / 算法研究生直接回写标准 AlgorithmOutputPayload（云端零算法计算）",
    )
    create_alerts: bool = Field(
        default=True,
        description="是否启用报警防疲劳规则（连续>=2次疑似或隐性误吸高危才自动建 Alert，单次仅黄标待复核）",
    )


# ---------- V1.0 PC Workstation Data Gateway (Official V1.0 Architecture) ----------

class WorkstationRawFileUploadRequest(_ClinicalUpload):
    """V1.0 PC 上位机网关原始数据文件上传请求（支持 SHA-256 完整性校验与任务队列幂等断点续传）。"""
    device_sn: str = Field(..., description="监测终端编号，如 NS-0108")
    workstation_id: str = Field(default="PC-WS-LAB-01", description="PC 上位机网关唯一编号")
    idempotency_key: str = Field(..., min_length=4, max_length=128, description="上位机任务队列幂等去重键")
    upload_source: str = Field(default="usb_realtime", description="usb_realtime | sd_offline_import")
    file_name: str = Field(..., min_length=1, max_length=255)
    file_format: str = Field(default="csv", description="bin | csv | edf | h5 | json")
    content_base64: str = Field(..., min_length=1, description="原始文件内容的 Base64 编码")
    expected_sha256: str = Field(..., min_length=64, max_length=64, description="上位机本地计算的 SHA-256 校验值")
    patient_id: Optional[int] = Field(default=None)
    stream_code: Optional[str] = Field(default=None)
    hw_ts_start_us: Optional[int] = Field(default=None, ge=0)
    hw_ts_end_us: Optional[int] = Field(default=None, ge=0)
    channel_schema: List[str] = Field(default_factory=lambda: ["SEMG-1", "SEMG-2", "Sound", "Vib."])
    sample_rates: Dict[str, int] = Field(default_factory=lambda: {
        "semg_hz": NOMINAL_HZ["EMG1"], "sound_hz": NOMINAL_HZ["Audio"], "vib_hz": NOMINAL_HZ["PVDF"],
    })
    is_simulated: bool = Field(default=False)
    data_origin: str = Field(default="real_device", description="real_device | simulated | open_dataset | sd_offline_import")
    abnormal_shutdown: bool = Field(default=False)


class WorkstationEventItem(BaseModel):
    """PC 上位机识别出的单次吞咽事件（云端不做任何信号分析，仅校验并落库展示）。"""
    event_seq: int = Field(..., ge=1)
    start_hw_ts_us: int = Field(..., ge=0)
    end_hw_ts_us: int = Field(..., ge=0)
    duration_s: float = Field(..., gt=0.0, description="本次吞咽持续时长 (s)")
    interval_from_prev_s: Optional[float] = Field(default=None, ge=0.0, description="距上次吞咽事件的间隔 (s)")
    label: str = Field(default="normal", description="normal | delay | wet_cough | artifact")
    confidence: float = Field(default=0.90, ge=0.0, le=1.0)
    emd_ms: float = Field(default=340.0)
    ptt_s: float = Field(default=0.92)
    symmetry_pct: float = Field(default=84.0)
    wet_voice_hfr: float = Field(default=0.16)
    peak_vib_v: float = Field(default=0.82, description="颈部机械振动 Vib./PVDF 峰值")
    summary: str = Field(default="")
    preview_channels: Optional[Dict[str, Any]] = Field(
        default=None,
        description="可选：由 PC 上位机预先降采样生成的 50Hz 四通道预览波形 {times, emg1_uv, emg2_uv, vib_v/pressure_kpa, audio_db}",
    )


class WorkstationResultIngestRequest(_ClinicalUpload):
    """V1.0 PC 上位机分析结果与报告上传契约（云端零算法计算，仅负责鉴权、校验、存储、索引与分发）。"""
    device_sn: str = Field(..., description="终端编号，如 NS-0108")
    workstation_id: str = Field(default="PC-WS-LAB-01", description="PC 上位机工作站标识")
    workstation_algo_version: str = Field(default="ws_dsp_v1.0.0", description="上位机算法版本号")
    idempotency_key: str = Field(..., min_length=4, max_length=128, description="上位机任务队列幂等去重键")
    raw_file_code: Optional[str] = Field(default=None, description="已上传原始数据文件编号 RAW-...")
    patient_id: Optional[int] = Field(default=None)
    upload_source: str = Field(default="usb_realtime", description="usb_realtime | sd_offline_import")
    task_title: str = Field(default="多模态吞咽监测任务", description="本次监测任务名称")
    meal_slot: str = Field(default="bedside_test", description="breakfast | snack | lunch | dinner | bedside_test | lab_trial")
    started_at_iso: Optional[str] = Field(default=None, description="可选：上位机采集开始时间 ISO8601")
    duration_min: int = Field(default=5, ge=0)
    hw_ts_start_us: Optional[int] = Field(default=None, ge=0)
    hw_ts_end_us: Optional[int] = Field(default=None, ge=0)
    # V1.0 核心基础分析指标（对齐上位机与小程序主面板）
    swallow_event_count: int = Field(..., ge=0, description="吞咽事件次数")
    avg_duration_s: float = Field(..., ge=0.0, description="平均吞咽时长 (s)")
    avg_interval_s: float = Field(default=0.0, ge=0.0, description="平均吞咽事件间隔 (s)")
    # 可选高阶探索性指标（全部由 PC 上位机计算产出，云端不重算）
    valid_count: Optional[int] = Field(default=None, ge=0)
    suspected_count: int = Field(default=0, ge=0)
    max_consecutive_suspected: int = Field(default=0, ge=0)
    smooth_rate_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    swallow_grade: Optional[str] = Field(default=None, description="I | II | III | IV")
    exploratory_score_0_100: Optional[int] = Field(default=None, ge=0, le=100)
    avg_emd_ms: Optional[float] = Field(default=None, allow_inf_nan=False)
    avg_ptt_s: Optional[float] = Field(default=None, allow_inf_nan=False)
    avg_symmetry_pct: Optional[float] = Field(default=None, allow_inf_nan=False)
    max_wet_voice_hfr: Optional[float] = Field(default=None, allow_inf_nan=False)
    max_duration_s: Optional[float] = Field(default=None, ge=0.0, allow_inf_nan=False)
    status: Optional[Literal["normal", "attention"]] = None
    silent_aspiration_flag: bool = Field(default=False)
    is_simulated: bool = Field(default=False)
    data_origin: str = Field(default="real_device", description="real_device | simulated | open_dataset | sd_offline_import")
    sync_status: str = Field(default="synced", description="unsynced | syncing | synced")
    is_offline_capture: bool = Field(default=False)
    abnormal_shutdown: bool = Field(default=False)
    events: List[WorkstationEventItem] = Field(default_factory=list)
    report_summary: Dict[str, Any] = Field(default_factory=dict, description="上位机生成的结构化报告对象")
    create_alerts: bool = Field(default=False, description="是否按防疲劳规则同步创建提醒工单（V1.0 科研场景默认关闭或按需开启）")
