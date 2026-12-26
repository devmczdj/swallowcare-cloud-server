-- ============================================================================
-- 多模态吞咽监测与分析系统（咽安护 SwallowCare）· V1.0 共享数据库 Schema
-- 总体架构原则（V1.0 导师定稿红线）：
--   1. 多模态吞咽监测终端：2组SEMG + 吞咽声Sound + 颈部机械振动Vib. / MCU同步采集 / SD卡离线 / USB本地接口
--   2. PC上位机（核心数据网关与分析工作站）：USB实时接收 & SD卡导入 / 承担全部正式信号分析与算法计算 / 任务队列断点续传HTTPS上传
--   3. 云端服务器（数据管理与存储中心）：组织与用户权限 / 终端档案 / 原始数据存储校验 / 上位机分析结果存储 / 索引查询下载审计（不部署分析算法）
--   4. 微信小程序（用户应用端）：读取设备与监测结果。用户打卡、跟进和留言按角色授权与客户端开关开放。
-- 硬件时间域约定：SEMG-1(舌骨上)/SEMG-2(舌骨下) 1kHz int32 ADC、Sound、Vib. 统一使用 STM32 32-bit 硬件微秒计数器
-- 此文件为 SQLite 建表参考。MySQL / PostgreSQL 部署使用 SQLAlchemy 迁移，见同目录 README.md。
-- ============================================================================

CREATE TABLE IF NOT EXISTS organizations (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    org_code            VARCHAR(32) NOT NULL UNIQUE,           -- 如 ORG-SCUT-LAB / ORG-SC-REHAB
    org_name            VARCHAR(128) NOT NULL,                 -- 组织/课题组/医院科室名称
    org_type            VARCHAR(32) NOT NULL DEFAULT 'research_lab', -- research_lab | hospital_dept | rehab_center
    contact_name        VARCHAR(64) DEFAULT '',
    status              VARCHAR(24) NOT NULL DEFAULT 'active', -- active | disabled
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    openid              VARCHAR(64) NOT NULL UNIQUE,
    username            VARCHAR(64) NULL UNIQUE,
    password_hash       VARCHAR(256) NULL,
    organization_id     INTEGER NULL,
    role                VARCHAR(24) NOT NULL DEFAULT 'family', -- patient | family | doctor | slp | nurse | admin | researcher
    display_name        VARCHAR(64) NOT NULL,
    phone_masked        VARCHAR(32) DEFAULT '',
    hospital_name       VARCHAR(128) DEFAULT '',
    mdt_group           VARCHAR(64) DEFAULT '',
    badge_no            VARCHAR(64) DEFAULT '',
    badge_verified      BOOLEAN NOT NULL DEFAULT 0,
    consent_signed_at   DATETIME NULL,
    privacy_hide_elder_waveform BOOLEAN NOT NULL DEFAULT 1,
    privacy_hospital_desensitize BOOLEAN NOT NULL DEFAULT 1,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id)
);

CREATE TABLE IF NOT EXISTS patients (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_uuid        VARCHAR(36) NOT NULL UNIQUE,           -- 科研脱敏主键（0 明文 PII）
    patient_code        VARCHAR(24) NOT NULL UNIQUE,           -- 如 #0108
    organization_id     INTEGER NULL,
    full_name           VARCHAR(64) NOT NULL,                  -- 严禁在医护端明文输出，统一经脱敏函数输出 张*国
    call_name           VARCHAR(32) NOT NULL,                  -- 长辈亲切称谓，如 张伯伯
    gender              VARCHAR(8) NOT NULL DEFAULT '男',
    birth_year          INTEGER,
    birth_year_updated_at DATETIME,
    diagnosis           VARCHAR(128) NOT NULL,                 -- 如 脑卒中恢复期 D14 / 健康对照受试者
    preferred_dialect   VARCHAR(16) NOT NULL DEFAULT 'cantonese', -- cantonese | mandarin
    hospital_name       VARCHAR(128) NOT NULL DEFAULT '华南康复随访中心',
    mdt_group           VARCHAR(64) NOT NULL DEFAULT '李哲康诊疗组',
    current_fois        INTEGER NOT NULL DEFAULT 5,            -- FOIS 1-7
    current_grade       VARCHAR(8) NOT NULL DEFAULT 'IV',      -- SwallowGrade I | II | III | IV
    next_followup_at    DATETIME NULL,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id)
);

CREATE TABLE IF NOT EXISTS devices (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    device_sn           VARCHAR(32) NOT NULL UNIQUE,           -- 机身二维码 SN，如 NS-0108
    organization_id     INTEGER NULL,
    patient_id          INTEGER NULL,
    hospital_name       VARCHAR(128) NOT NULL DEFAULT '华南康复随访中心',
    connection_mode     VARCHAR(32) NOT NULL DEFAULT 'usb_sd_gateway', -- usb_sd_gateway(V1.0主干) | 4g_v2_reserved(V2.0演进预留)
    sensor_channels_label VARCHAR(128) NOT NULL DEFAULT '2×SEMG + Sound + Vib.(机械振动)',
    last_workstation_id VARCHAR(64) NOT NULL DEFAULT 'PC-WS-LAB-01',
    sim_iccid           VARCHAR(32) NOT NULL DEFAULT '',       -- V2.0 无线化预留字段
    firmware_version    VARCHAR(24) NOT NULL DEFAULT 'v1.0.0-mcu', -- 终端 MCU 固件版本
    lifecycle_status    VARCHAR(24) NOT NULL DEFAULT 'bound',  -- registered | bound | fault | retired
    online_status       VARCHAR(24) NOT NULL DEFAULT 'online', -- online | weak_4g_cache | offline
    battery_pct         INTEGER NOT NULL DEFAULT 86,
    signal_rssi         INTEGER NOT NULL DEFAULT -72,          -- V2.0 无线信号预留 dBm
    offline_cache_hours REAL NOT NULL DEFAULT 4.0,             -- 本地 SD/Flash 离线存储参考容量
    pending_sync_count  INTEGER NOT NULL DEFAULT 0,
    z_ref_kohm          REAL NOT NULL DEFAULT 9.8,
    z_emg1_kohm         REAL NOT NULL DEFAULT 11.2,
    z_emg2_kohm         REAL NOT NULL DEFAULT 12.4,
    z_mic_kohm          REAL NOT NULL DEFAULT 8.5,
    z_pdt_kohm          REAL NOT NULL DEFAULT 10.1,
    pdt_pressure_kpa    REAL NOT NULL DEFAULT 25.0,
    low_battery_silent_family BOOLEAN NOT NULL DEFAULT 1,
    over_pressure_guard_enabled BOOLEAN NOT NULL DEFAULT 1,
    last_heartbeat_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id),
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS care_bindings (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id             INTEGER NOT NULL,
    patient_id          INTEGER NOT NULL,
    device_sn           VARCHAR(32) NOT NULL,
    relation_role       VARCHAR(24) NOT NULL,                  -- patient | primary_family | collab_family | caregiver | doctor | slp | nurse
    relation_label      VARCHAR(32) NOT NULL,                  -- 本人 | 女儿(主照护) | 次女(协同) | 护工 | 主治医师
    alert_priority      INTEGER NOT NULL DEFAULT 1,            -- 1=首响, 2=3分钟未响应升级, 99=静默不打扰
    can_view_medical    BOOLEAN NOT NULL DEFAULT 1,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS patient_self_invites (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id          INTEGER NOT NULL,
    invited_by_user_id  INTEGER NOT NULL,
    code_hash           VARCHAR(64) NOT NULL,
    expires_at          DATETIME NOT NULL,
    used_at             DATETIME,
    used_by_user_id     INTEGER,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id),
    FOREIGN KEY (invited_by_user_id) REFERENCES users(id),
    FOREIGN KEY (used_by_user_id) REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_patient_self_invites_code_hash ON patient_self_invites(code_hash);
CREATE INDEX IF NOT EXISTS ix_patient_self_invites_patient_id ON patient_self_invites(patient_id);
CREATE INDEX IF NOT EXISTS ix_patient_self_invites_invited_by_user_id ON patient_self_invites(invited_by_user_id);

CREATE TABLE IF NOT EXISTS swallow_sessions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    session_code        VARCHAR(32) NOT NULL UNIQUE,           -- 如 SC-20261120-01
    idempotency_key     VARCHAR(128) NULL UNIQUE,              -- 幂等去重键（device_sn:session_code:hw_ts_us），断网补传防重复
    patient_id          INTEGER NOT NULL,
    device_sn           VARCHAR(32) NOT NULL,
    meal_slot           VARCHAR(24) NOT NULL,                  -- breakfast | snack | lunch | dinner | bedside_test
    meal_label          VARCHAR(64) NOT NULL,                  -- 如 午餐喝汤
    source_mode         VARCHAR(24) NOT NULL DEFAULT 'usb_realtime', -- usb_realtime | 4g_realtime | sd_offline_import | host_stream | mock_simulator
    data_origin         VARCHAR(24) NOT NULL DEFAULT 'real_device', -- real_device | simulated | open_dataset | sd_offline_import
    is_simulated        BOOLEAN NOT NULL DEFAULT 0,            -- 模拟/验证数据强制水印开关（严防混入真实临床统计）
    sync_status         VARCHAR(24) NOT NULL DEFAULT 'synced', -- unsynced | syncing | synced（会话级断网同步状态）
    is_offline_capture  BOOLEAN NOT NULL DEFAULT 0,            -- 是否在断网期间于本地 SD 卡离线采集
    abnormal_shutdown   BOOLEAN NOT NULL DEFAULT 0,            -- 异常断电/未正常结束标记（防静默当作完整会话）
    recompute_version   INTEGER NOT NULL DEFAULT 1,            -- 补传或上位机重算版本号（单调递增留痕）
    algorithm_plugin    VARCHAR(64) NOT NULL DEFAULT 'workstation_v1', -- 上位机分析算法标识（云端不跑算法）
    workstation_id      VARCHAR(64) NOT NULL DEFAULT 'PC-WS-LAB-01',   -- 来源 PC 上位机网关编号
    workstation_algo_version VARCHAR(64) NOT NULL DEFAULT 'ws_v1.0.0', -- 上位机分析算法版本号
    raw_file_url        VARCHAR(255) DEFAULT '',               -- 原始高频文件冷存储指针（本地/COS）
    started_at          DATETIME NOT NULL,                     -- 会话锚定墙钟时间
    server_received_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 云端实际接收时间（三时间戳同存之一）
    duration_min        INTEGER NOT NULL DEFAULT 20,
    total_swallows      INTEGER NOT NULL DEFAULT 14,           -- V1.0 核心指标：吞咽事件次数
    avg_duration_s      REAL NOT NULL DEFAULT 0.92,            -- V1.0 核心指标：平均单次吞咽时长 (s)
    avg_interval_s      REAL NOT NULL DEFAULT 6.34,            -- V1.0 核心指标：平均吞咽事件间隔 (s)
    abnormal_event_count INTEGER NOT NULL DEFAULT 0,           -- 本次会话异常吞咽事件计数
    smooth_rate_pct     REAL NULL,
    swallow_grade       VARCHAR(8) NULL,                       -- I | II | III | IV（由上位机提供）
    safety_score        INTEGER NULL,                          -- 0-100 探索性参考分（由上位机提供）
    latency_ms          REAL NULL,                             -- 咽期启动潜伏期 EMD（≥380 ms 为暂定关注阈值，待核实）
    total_duration_s    REAL NULL,                             -- 单次吞咽总时程 PTT（≥1.90 s 为暂定关注阈值，待核实）
    pvdf_peak_v         REAL NULL,                             -- 喉部机械振动/PVDF 峰值（V）
    emg1_rms_uv         REAL NULL,                             -- 舌骨上肌群 SEMG-1 RMS 强度 (μV)
    symmetry_pct        REAL NULL,                             -- 双侧 sEMG 对称度（≤75% 为暂定关注阈值，待核实）
    wet_voice_hfr       REAL NULL,                             -- 吞咽后高频湿音比（0.35 为暂定关注阈值，待核实）
    silent_aspiration_flag BOOLEAN NOT NULL DEFAULT 0,         -- 疑似隐性误吸标记（上位机输出）
    iddsi_food_tag      VARCHAR(64) NULL,
    timeline_events_json TEXT NOT NULL DEFAULT '[]',           -- 单餐通俗化事件流 JSON
    report_summary_json TEXT NOT NULL DEFAULT '{}',            -- 上位机生成的完整结构化分析报告 JSON（云端原样存储分发）
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS recording_streams (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    stream_code         VARCHAR(32) NOT NULL UNIQUE,           -- 连续采集数据流编号，如 STR-20261121-01
    idempotency_key     VARCHAR(128) NULL UNIQUE,              -- 幂等去重键（device_sn:session_code:hw_ts_start_raw_u32）
    session_id          INTEGER NOT NULL,                      -- 关联的餐次/实验会话
    patient_id          INTEGER NOT NULL,
    device_sn           VARCHAR(32) NOT NULL,
    clock_source        VARCHAR(32) NOT NULL DEFAULT 'stm32_hw_u32_us', -- STM32 硬件 32-bit 微秒计数器统一时间域
    hw_ts_start_raw_u32 BIGINT NOT NULL DEFAULT 0,             -- 起始帧原始 32-bit 微秒计数值
    hw_ts_start_us      BIGINT NOT NULL DEFAULT 0,             -- 64-bit 展开后的硬件起始微秒
    hw_ts_end_us        BIGINT NOT NULL DEFAULT 0,             -- 64-bit 展开后的硬件结束微秒
    u32_wrap_count      INTEGER NOT NULL DEFAULT 0,            -- 32-bit 微秒计数器溢出回绕次数（每 71.58 分钟 +1）
    host_utc_anchor     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 仅用于锚定现实日期时间，严禁用于波形对齐
    server_received_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 云端接收时间（与硬件时间、会话时间三时间戳同存）
    semg_fs_hz          INTEGER NOT NULL DEFAULT 1000,         -- sEMG 采样率：1000 Hz (1 kHz)
    semg_channels       INTEGER NOT NULL DEFAULT 2,            -- sEMG 通道数：2 通道
    semg_ch1_site       VARCHAR(32) NOT NULL DEFAULT 'suprahyoid', -- CH1 舌骨上肌群（颏下区）
    semg_ch2_site       VARCHAR(32) NOT NULL DEFAULT 'infrahyoid', -- CH2 舌骨下肌群
    semg_format         VARCHAR(24) NOT NULL DEFAULT 'int32_adc',  -- int32 原始 ADC 计数值
    semg_uv_per_lsb     REAL NOT NULL DEFAULT 0.02235,         -- ADC 原始计数值 -> μV 标定换算系数
    pvdf_fs_hz          INTEGER NOT NULL DEFAULT 128,          -- PVDF 压力通道采样率（同硬件时间域）
    audio_fs_hz         INTEGER NOT NULL DEFAULT 16000,        -- Audio 声学通道采样率（同硬件时间域）
    segmentation_mode   VARCHAR(24) NOT NULL DEFAULT 'host_marker', -- host_marker（前期标记法）| auto_algorithm（后期自动切分）
    data_origin         VARCHAR(24) NOT NULL DEFAULT 'real_device', -- real_device | simulated | open_dataset | sd_offline_import
    is_simulated        BOOLEAN NOT NULL DEFAULT 0,            -- 模拟数据强制水印标志
    sync_status         VARCHAR(24) NOT NULL DEFAULT 'synced', -- unsynced | syncing | synced
    is_offline_capture  BOOLEAN NOT NULL DEFAULT 0,            -- 断网离线采集标记
    abnormal_shutdown   BOOLEAN NOT NULL DEFAULT 0,            -- 异常断电未正常结束标记
    recompute_version   INTEGER NOT NULL DEFAULT 1,            -- 补传/算法重算版本号
    raw_stream_url      VARCHAR(255) DEFAULT '',               -- 连续原始数据流冷存储指针（COS .bin/.csv/.hdf5）
    status              VARCHAR(24) NOT NULL DEFAULT 'completed', -- recording | completed | segmented
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES swallow_sessions(id),
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS waveform_clips (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    clip_code           VARCHAR(32) NOT NULL UNIQUE,           -- 如 CLIP-E11
    session_id          INTEGER NOT NULL,
    patient_id          INTEGER NOT NULL,
    stream_id           INTEGER NULL,                          -- 溯源至连续采集流 recording_streams
    marker_id           INTEGER NULL,                          -- 溯源至上位机 Marker 标记记录
    clip_index          INTEGER NOT NULL DEFAULT 1,
    trigger_time_label  VARCHAR(32) NOT NULL,                  -- 如 12:14:08
    clock_domain        VARCHAR(32) NOT NULL DEFAULT 'stm32_hw_u32_us', -- 统一 STM32 硬件微秒时间域
    hw_ts_start_us      BIGINT NULL,                           -- 切片起始硬件微秒（64-bit 展开）
    hw_ts_end_us        BIGINT NULL,                           -- 切片结束硬件微秒（64-bit 展开）
    cursor_sec          REAL NOT NULL DEFAULT 3.30,
    window_sec          REAL NOT NULL DEFAULT 5.0,
    sample_rate_hz      INTEGER NOT NULL DEFAULT 50,           -- 降采样下发供微信 Canvas 2D 流畅渲染
    raw_emg_format      VARCHAR(24) NOT NULL DEFAULT 'int32_adc', -- 原始 sEMG 格式声明（int32 ADC）
    emg_uv_per_lsb      REAL NOT NULL DEFAULT 0.02235,         -- 原始 int32 -> μV 标定系数
    is_simulated        BOOLEAN NOT NULL DEFAULT 0,            -- 模拟数据水印标记
    data_origin         VARCHAR(24) NOT NULL DEFAULT 'real_device',
    plugin_name         VARCHAR(64) NOT NULL DEFAULT 'baseline_rule_v1', -- 产出该切片判定的算法插件名
    peak_pressure_kpa   REAL NULL,
    ai_category         VARCHAR(24) NOT NULL DEFAULT 'wet_cough', -- normal | delay | wet_cough | artifact
    ai_summary          TEXT NOT NULL,
    review_status       VARCHAR(32) NOT NULL DEFAULT 'pending', -- pending | confirmed_high_risk | artifact_dismissed
    reviewed_by_slp     VARCHAR(64) DEFAULT '',
    reviewed_by_doctor  VARCHAR(64) DEFAULT '',
    reviewed_at         DATETIME NULL,
    channels_json       TEXT NOT NULL,                         -- {times, hw_ts_offset_ms, emg1_uv, emg2_uv, emg1_adc_int32, emg2_adc_int32, pressure_kpa, audio_db}
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES swallow_sessions(id),
    FOREIGN KEY (patient_id) REFERENCES patients(id),
    FOREIGN KEY (stream_id) REFERENCES recording_streams(id)
);

CREATE TABLE IF NOT EXISTS stream_markers (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    idempotency_key     VARCHAR(128) NULL UNIQUE,              -- 幂等去重键（device_sn:stream_code:raw_hw_ts_u32）
    stream_id           INTEGER NOT NULL,
    session_id          INTEGER NOT NULL,
    patient_id          INTEGER NOT NULL,
    marker_seq          INTEGER NOT NULL DEFAULT 1,            -- 本次连续采集中的第 N 次吞咽 Marker
    marker_source       VARCHAR(24) NOT NULL DEFAULT 'host_manual_marker', -- host_manual_marker | auto_detector
    raw_hw_ts_u32       BIGINT NOT NULL,                       -- STM32 原始 32-bit 微秒计数器原值
    marker_hw_ts_us     BIGINT NOT NULL,                       -- 经 32-bit 溢出展开后的 64-bit 硬件微秒
    onset_hw_ts_us      BIGINT NULL,                           -- 吞咽肌电/力学起始硬件微秒
    rest_return_hw_ts_us BIGINT NULL,                          -- 动作结束恢复至静息态的硬件微秒（用于隔离相邻吞咽）
    bolus_type          VARCHAR(32) NOT NULL DEFAULT 'water_5ml', -- dry_swallow | water_5ml | iddsi2_5ml | iddsi2_10ml | rest_baseline
    note                VARCHAR(255) DEFAULT '',               -- 实验员/上位机备注
    clip_id             INTEGER NULL,                          -- 切片生成的单次吞咽波形记录 waveform_clips.id
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (stream_id) REFERENCES recording_streams(id),
    FOREIGN KEY (session_id) REFERENCES swallow_sessions(id),
    FOREIGN KEY (patient_id) REFERENCES patients(id),
    FOREIGN KEY (clip_id) REFERENCES waveform_clips(id)
);

CREATE TABLE IF NOT EXISTS alerts (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_code          VARCHAR(32) NOT NULL UNIQUE,           -- 如 ALT-20261120-01
    patient_id          INTEGER NOT NULL,
    device_sn           VARCHAR(32) NOT NULL,
    session_id          INTEGER NULL,
    clip_id             INTEGER NULL,
    alert_type          VARCHAR(32) NOT NULL,                  -- wet_voice_aspiration | electrode_detached | over_pressure_65kpa | nurse_message
    severity            VARCHAR(16) NOT NULL DEFAULT 'high',   -- high | medium | info
    title_family        VARCHAR(128) NOT NULL,                 -- 家属端克制文案
    title_doctor        VARCHAR(128) NOT NULL,                 -- 医护端专业工单标题
    detail_text         TEXT NOT NULL,
    status              VARCHAR(32) NOT NULL DEFAULT 'PENDING',-- PENDING | CLAIMED | RESOLVED | ARTIFACT_DISMISSED
    workflow_stage      VARCHAR(32) NOT NULL DEFAULT 'WAIT_SLP', -- WAIT_SLP | WAIT_DOCTOR | WAIT_NURSE | CLOSED
    claimed_by_user_id  INTEGER NULL,
    claimed_by_name     VARCHAR(64) DEFAULT '',
    claimed_at          DATETIME NULL,
    resolved_at         DATETIME NULL,
    resolution_note     TEXT DEFAULT '',
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS prescriptions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id          INTEGER NOT NULL,
    version_id          INTEGER NOT NULL DEFAULT 1,            -- 单调递增版本号，保障多端同步幂等
    iddsi_liquid_level  INTEGER NOT NULL DEFAULT 2,            -- IDDSI 0-4 液体等级
    iddsi_food_level    INTEGER NOT NULL DEFAULT 5,            -- IDDSI 3-7 食物等级
    bolus_limit_ml      INTEGER NOT NULL DEFAULT 5,            -- 单口安全限量 mL
    ctar_sets_per_day   INTEGER NOT NULL DEFAULT 3,            -- CTAR 每日组数
    ctar_reps_per_set   INTEGER NOT NULL DEFAULT 5,            -- 每组次数
    ctar_hold_sec       INTEGER NOT NULL DEFAULT 5,            -- 每次保持秒数
    voice_pack          VARCHAR(16) NOT NULL DEFAULT 'cantonese',
    followup_date       VARCHAR(32) DEFAULT '',
    doctor_note         TEXT DEFAULT '',
    signed_by_doctor    VARCHAR(64) NOT NULL DEFAULT '',
    signed_by_slp       VARCHAR(64) NOT NULL DEFAULT '',
    is_active           BOOLEAN NOT NULL DEFAULT 1,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS clinical_scales (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id          INTEGER NOT NULL,
    scale_type          VARCHAR(24) NOT NULL,                  -- WST | V_VST | FOIS | EAT_10 | COMFORT_7PT
    score_value         REAL NOT NULL,                         -- 洼田1-5 / FOIS 1-7 / EAT-10 0-40 / 舒适度均值 1-7
    grade_label         VARCHAR(64) NOT NULL,
    recorded_by_role    VARCHAR(24) NOT NULL,                  -- patient | family | doctor | slp
    recorded_by_user_id INTEGER,
    recorded_by_name    VARCHAR(64),
    on_behalf           BOOLEAN NOT NULL DEFAULT 0,
    pdt_kpa_at_record   REAL NULL,                             -- 舒适度填写时关联的前颈实测静压
    payload_json        TEXT NOT NULL DEFAULT '{}',            -- 细项 JSON（如 7 区域分值、EAT-10 10题明细、V-VST 3x3矩阵）
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS daily_checkins (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id          INTEGER NOT NULL,
    checkin_date        VARCHAR(16) NOT NULL,                  -- YYYY-MM-DD
    breakfast_done      BOOLEAN NOT NULL DEFAULT 0,
    snack_done          BOOLEAN NOT NULL DEFAULT 0,
    lunch_done          BOOLEAN NOT NULL DEFAULT 0,
    dinner_done         BOOLEAN NOT NULL DEFAULT 0,
    thickened_cups      INTEGER NOT NULL DEFAULT 0,
    thickened_cups_goal INTEGER NOT NULL DEFAULT 6,
    sit_upright_30m     BOOLEAN NOT NULL DEFAULT 0,            -- 饭后靠坐 30 分钟（防反流误吸）
    oral_hygiene_done   BOOLEAN NOT NULL DEFAULT 0,            -- 餐后口腔清洁（防吸入性肺炎）
    ctar_sets_completed INTEGER NOT NULL DEFAULT 0,
    updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

-- 逐餐自述是独立记录。保留每次更正和撤回，不从旧打卡布尔值推断明细。
CREATE TABLE IF NOT EXISTS meal_observations (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    checkin_id           INTEGER NOT NULL,
    meal_slot            VARCHAR(16) NOT NULL,
    recorded_by_user_id  INTEGER NOT NULL,
    recorded_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    withdrawn            BOOLEAN NOT NULL DEFAULT 0,
    effort               INTEGER,
    throat_clearing      BOOLEAN,
    choking              BOOLEAN,
    family_assisted      BOOLEAN,
    FOREIGN KEY (checkin_id) REFERENCES daily_checkins(id),
    FOREIGN KEY (recorded_by_user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS ix_meal_observations_checkin_id ON meal_observations(checkin_id);

-- 来源和跟进关系独立存放。历史打卡不回填，修订同一餐时可沿用已存在的请求。
CREATE TABLE IF NOT EXISTS meal_observation_links (
    entry_id            INTEGER PRIMARY KEY,
    source              VARCHAR(24) NOT NULL,
    alert_id            INTEGER,
    FOREIGN KEY (entry_id) REFERENCES meal_observations(id),
    FOREIGN KEY (alert_id) REFERENCES alerts(id)
);
CREATE INDEX IF NOT EXISTS ix_meal_observation_links_alert_id ON meal_observation_links(alert_id);

CREATE TABLE IF NOT EXISTS care_messages (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id          INTEGER NOT NULL,
    channel             VARCHAR(24) NOT NULL,                  -- family_voice | nurse_chat
    sender_role         VARCHAR(24) NOT NULL,                  -- family | nurse | doctor | patient
    sender_name         VARCHAR(64) NOT NULL,
    content_text        TEXT NOT NULL,
    audio_duration_sec  INTEGER DEFAULT 0,
    image_tag           VARCHAR(64) DEFAULT '',                -- 如 挂勺核验照
    media_url           VARCHAR(255) DEFAULT '',               -- 腾讯云 COS 粤语语音 .aac / 挂勺照 .jpg URL
    played_at           DATETIME NULL,                         -- 长辈端收听粤语叮嘱回执时间戳
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

-- 只关联新消息和真实工单，旧留言保留原样。相同发送账号的请求号只生效一次。
CREATE TABLE IF NOT EXISTS care_message_links (
    message_id          INTEGER PRIMARY KEY,
    alert_id            INTEGER NOT NULL,
    sender_user_id      INTEGER NOT NULL,
    client_message_id   VARCHAR(64) NULL,
    is_reply            BOOLEAN NOT NULL DEFAULT 0,
    close_ticket        BOOLEAN NOT NULL DEFAULT 0,
    FOREIGN KEY (message_id) REFERENCES care_messages(id),
    FOREIGN KEY (alert_id) REFERENCES alerts(id),
    FOREIGN KEY (sender_user_id) REFERENCES users(id),
    CONSTRAINT uq_sender_message UNIQUE(sender_user_id, client_message_id)
);
CREATE INDEX IF NOT EXISTS ix_care_message_links_alert_id ON care_message_links(alert_id);

CREATE TABLE IF NOT EXISTS raw_data_files (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    file_code           VARCHAR(36) NOT NULL UNIQUE,           -- 原始数据文件索引号，如 RAW-20261122-XXXX
    idempotency_key     VARCHAR(128) NULL UNIQUE,              -- 上位机任务队列断点续传幂等去重键
    organization_id     INTEGER NULL,
    session_id          INTEGER NULL,                          -- 关联监测任务/分析记录 swallow_sessions.id
    stream_id           INTEGER NULL,                          -- 可选关联连续采集流 recording_streams.id
    patient_id          INTEGER NULL,
    device_sn           VARCHAR(32) NOT NULL,
    workstation_id      VARCHAR(64) NOT NULL DEFAULT 'PC-WS-LAB-01', -- 上传来源 PC 上位机编号
    upload_source       VARCHAR(32) NOT NULL DEFAULT 'usb_realtime', -- usb_realtime | sd_offline_import
    file_name           VARCHAR(255) NOT NULL,
    file_format         VARCHAR(16) NOT NULL DEFAULT 'bin',    -- bin | csv | edf | h5 | json
    file_size_bytes     BIGINT NOT NULL DEFAULT 0,
    sha256_checksum     VARCHAR(64) NOT NULL,                  -- 云端强制核验的 SHA-256 完整性指纹
    integrity_verified  BOOLEAN NOT NULL DEFAULT 1,            -- 1=云端校验通过
    storage_uri         VARCHAR(255) NOT NULL,                 -- 云端对象存储/本地冷存储路径
    channel_schema_json TEXT NOT NULL DEFAULT '["SEMG-1","SEMG-2","Sound","Vib."]',
    sample_rates_json   TEXT NOT NULL DEFAULT '{"semg_hz":1000,"sound_hz":16000,"vib_hz":128}',
    hw_ts_start_us      BIGINT NULL,
    hw_ts_end_us        BIGINT NULL,
    is_simulated        BOOLEAN NOT NULL DEFAULT 0,
    data_origin         VARCHAR(24) NOT NULL DEFAULT 'real_device',
    sync_status         VARCHAR(24) NOT NULL DEFAULT 'synced',
    abnormal_shutdown   BOOLEAN NOT NULL DEFAULT 0,
    uploaded_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id),
    FOREIGN KEY (session_id) REFERENCES swallow_sessions(id),
    FOREIGN KEY (stream_id) REFERENCES recording_streams(id),
    FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_type          VARCHAR(24) NOT NULL,                  -- workstation | user | system
    actor_id            VARCHAR(64) NOT NULL,                  -- PC-WS-LAB-01 或 user.id
    actor_name          VARCHAR(64) NOT NULL DEFAULT '',
    organization_id     INTEGER NULL,
    action              VARCHAR(48) NOT NULL,                  -- raw_file_upload | result_ingest | raw_file_download | device_bind | org_create | research_export
    resource_type       VARCHAR(32) NOT NULL,                  -- raw_data_file | swallow_session | device | organization
    resource_code       VARCHAR(64) NOT NULL DEFAULT '',
    status              VARCHAR(24) NOT NULL DEFAULT 'success',-- success | deduplicated | rejected
    detail_json         TEXT NOT NULL DEFAULT '{}',
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id)
);

-- MSFS v1.0 research tasks, independent of patient records and raw archives.
CREATE TABLE IF NOT EXISTS msfs_captures (
    id INTEGER NOT NULL,
    organization_id INTEGER NOT NULL,
    device_id INTEGER NOT NULL,
    workstation_id VARCHAR(64) NOT NULL,
    capture_uid VARCHAR(36) NOT NULL,
    subject_id VARCHAR(9) NOT NULL,
    record_id VARCHAR(128) NOT NULL,
    source_kind VARCHAR(16) NOT NULL,
    feature_schema_version VARCHAR(48) NOT NULL,
    manifest JSON NOT NULL,
    manifest_sha256 VARCHAR(64) NOT NULL,
    expected_windows INTEGER NOT NULL,
    created_at DATETIME NOT NULL,
    completed_at DATETIME,
    PRIMARY KEY (id),
    CONSTRAINT uq_msfs_org_capture UNIQUE (organization_id, capture_uid),
    FOREIGN KEY(organization_id) REFERENCES organizations (id),
    FOREIGN KEY(device_id) REFERENCES devices (id)
);
CREATE INDEX IF NOT EXISTS ix_msfs_captures_completed_at ON msfs_captures (completed_at);
CREATE INDEX IF NOT EXISTS ix_msfs_captures_record_id ON msfs_captures (record_id);
CREATE INDEX IF NOT EXISTS ix_msfs_captures_source_kind ON msfs_captures (source_kind);
CREATE INDEX IF NOT EXISTS ix_msfs_captures_subject_id ON msfs_captures (subject_id);
CREATE TABLE IF NOT EXISTS msfs_annotation_sets (
    capture_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    annotations JSON NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (capture_id, revision),
    FOREIGN KEY(capture_id) REFERENCES msfs_captures (id)
);
CREATE TABLE IF NOT EXISTS msfs_windows (
    capture_id INTEGER NOT NULL,
    channel VARCHAR(8) NOT NULL,
    window_kind VARCHAR(16) NOT NULL,
    win_idx INTEGER NOT NULL,
    window_id VARCHAR(64),
    start_ns BIGINT NOT NULL,
    end_ns BIGINT NOT NULL,
    first_index BIGINT NOT NULL,
    first_sample_ns BIGINT,
    n_expected INTEGER NOT NULL,
    n_valid INTEGER NOT NULL,
    quality_flags JSON NOT NULL,
    features JSON NOT NULL,
    invalid_features JSON NOT NULL,
    batch_sha256 VARCHAR(64),
    PRIMARY KEY (capture_id, channel, window_kind, win_idx),
    FOREIGN KEY(capture_id) REFERENCES msfs_captures (id)
);
