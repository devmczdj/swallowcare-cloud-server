(function () {
  "use strict";

  var VIEW_TITLES = {
    overview: "数据总览",
    devices: "设备管理",
    reports: "评估报告",
    raw: "原始文件",
    members: "成员与记录"
  };

  var PAGE_SIZE = 12;
  var LIVE_ENDPOINT = "/api/v1/cloud-hub/live";

  var NON_DIAGNOSTIC = "本报告仅供临床复核参考，不作为诊断依据。疑似异常建议结合 VFSS/FEES 复核。";
  var PROVISIONAL = "暂定参考／待核实";

  var REFERENCE_RANGES = {
    avgDurationSec: {
      key: "avgDurationSec",
      label: "平均每次吞咽用时",
      unit: "秒",
      normalMin: 0.70,
      normalMax: 1.00,
      scaleMin: 0.40,
      scaleMax: 1.50,
      normalText: "正常 0.70–1.00 秒"
    },
    maxDurationSec: {
      key: "maxDurationSec",
      label: "最慢单次吞咽用时",
      unit: "秒",
      normalMin: 0.70,
      normalMax: 1.20,
      scaleMin: 0.40,
      scaleMax: 1.60,
      normalText: "正常 0.70–1.20 秒"
    },
    muscleResponseSec: {
      key: "muscleResponseSec",
      label: "肌肉响应",
      unit: "秒",
      normalMin: 0.00,
      normalMax: 0.38,
      scaleMin: 0.00,
      scaleMax: 0.75,
      normalText: "暂定参考 <0.38 秒"
    },
    residueSound: {
      key: "residueSound",
      label: "最高咽后残留水声",
      unit: "",
      normalMin: 0.00,
      normalMax: 0.35,
      scaleMin: 0.00,
      scaleMax: 1.20,
      normalText: "暂定参考 <0.35（≥0.70 高危）"
    }
  };

  var ROLE_BOUNDARIES = [
    {
      role: "平台系统管理员",
      roleKey: "admin",
      allowedScope: "管理各协作机构名录、登记与解除绑定采集设备、维护成员账号、查阅与导出全平台操作记录",
      boundary: "严禁修改任何评估指标数值，平台不设任何云端信号重算入口",
      allowedTags: ["科室名录", "设备绑定", "成员账号", "操作记录"],
      boundaryTags: ["不改指标", "不重算信号"]
    },
    {
      role: "临床医生 / 言语治疗师",
      roleKey: "clinician",
      allowedScope: "查看与导出本科室评估报告、复核专业版波形事件与吞咽指标、签发干预处方并留存审计签名",
      boundary: "跨机构数据严格隔离，不可查看其他医院受试者记录，不可篡改原始采集字节",
      allowedTags: ["导出报告", "复核波形", "签发处方"],
      boundaryTags: ["跨院隔离", "原始字节只读"]
    },
    {
      role: "临床护士",
      roleKey: "nurse",
      allowedScope: "在本科室控制台巡检电极阻抗、核对 SD 离线导入与 2 分钟床旁回访任务",
      boundary: "仅限本科室护理监测与回访登记，不可签发临床诊断或修改专业波形分段",
      allowedTags: ["电极阻抗", "离线导入", "床旁回访"],
      boundaryTags: ["不签发诊断", "不改波形分段"]
    },
    {
      role: "受试者与家属查阅端",
      roleKey: "patient",
      allowedScope: "凭实名账号与密码在患者端/小程序端只读查阅本人历史评估结果与临床处方",
      boundary: "纯只读查阅本人摘要报告，不可进入临床控制台或下载原始生理波形",
      allowedTags: ["本人报告", "历史趋势"],
      boundaryTags: ["纯只读", "不下载原始波形"]
    }
  ];

  var AUTH_KEY = "swallowcare.cloudWeb.auth";
  var SIDEBAR_KEY = "swallowcare.cloudWeb.sidebarCollapsed";
  var SIDEBAR_BREAKPOINT = 1280;
  var ROLE_LABELS = {
    admin: "平台系统管理员",
    doctor: "临床医生",
    slp: "言语治疗师",
    nurse: "临床护士",
    researcher: "科研人员",
    patient: "受试者",
    family: "家属"
  };

  function shanghaiDateParts(value) {
    var date;
    if (value instanceof Date) {
      date = value;
    } else {
      var text = String(value || "").trim();
      if (!text || text === "—") return null;
      var normalized = /(Z|[+-]\d\d:\d\d)$/i.test(text)
        ? text
        : (text.indexOf("T") === -1 ? text.replace(" ", "T") + "Z" : text + "Z");
      date = new Date(normalized);
    }
    if (Number.isNaN(date.getTime())) return null;
    var parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(date);
    var result = {};
    parts.forEach(function (part) {
      if (part.type !== "literal") result[part.type] = part.value;
    });
    return result;
  }

  function formatBeijingTimestamp(value) {
    if (!value) return "—";
    var parts = shanghaiDateParts(value);
    if (!parts) return String(value);
    return parts.year + "-" + parts.month + "-" + parts.day + " " + parts.hour + ":" + parts.minute;
  }

  function beijingDateKey(value) {
    var parts = shanghaiDateParts(value);
    return parts ? parts.year + "-" + parts.month + "-" + parts.day : String(value || "").slice(0, 10);
  }

  function initialState() {
    return {
      auth: null,
      currentView: "overview",
      selectedDeptId: "all",
      sidebarCollapsed: false,
      backendSynced: false,
      departments: [],
      devices: [],
      reports: [],
      rawFiles: [],
      members: [],
      operationLogs: [],
      uploadTrend14d: [],
      deviceStatusFilter: "all",
      deviceSearch: "",
      selectedDeviceId: "",
      deviceDetailOpen: false,
      pendingUnbindDeviceId: "",
      reportStatusFilter: "all",
      reportSearch: "",
      reportPage: 1,
      selectedReportId: "",
      reportDetailOpen: false,
      rawStatusFilter: "all",
      rawSearch: "",
      rawPage: 1,
      selectedRawId: "",
      rawDetailOpen: false,
      memberSubTab: "roles",
      logSearch: ""
    };
  }

  var state = initialState();
  var isDeviceDetailDirty = false;
  var sidebarPref = null;
  var backdropMouseDownTarget = null;
  var inFlightRawDownloads = new Set();

  function byId(id) {
    return document.getElementById(id);
  }

  function readSidebarPref() {
    try {
      var saved = window.localStorage.getItem(SIDEBAR_KEY);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch (err) {
      return null;
    }
    return null;
  }

  function writeSidebarPref(collapsed) {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
    } catch (err) {
      /* 隐私模式下 localStorage 不可用时，仅保留本次会话状态。 */
    }
  }

  function hideSidebarTooltip() {
    var tip = byId("sidebar-tooltip");
    if (tip) tip.hidden = true;
  }

  function showSidebarTooltip(btn) {
    if (!state.sidebarCollapsed || !btn) return;
    var tip = byId("sidebar-tooltip");
    if (!tip) return;
    var label = btn.getAttribute("data-label") || btn.textContent.trim();
    var countEl = btn.querySelector(".nav-count");
    var countText = countEl ? countEl.textContent.trim() : "";
    tip.textContent = btn.getAttribute("title") || (countText && countText !== "0" ? label + " · " + countText : label);
    tip.hidden = false;
    var rect = btn.getBoundingClientRect();
    tip.style.left = Math.round(rect.right + 10) + "px";
    tip.style.top = Math.round(rect.top + rect.height / 2) + "px";
  }

  function applySidebarCollapsed(collapsed) {
    state.sidebarCollapsed = Boolean(collapsed);
    var sidebar = byId("app-sidebar");
    var toggle = byId("btn-toggle-sidebar");
    if (sidebar) sidebar.classList.toggle("is-collapsed", state.sidebarCollapsed);
    if (toggle) {
      toggle.setAttribute("aria-expanded", state.sidebarCollapsed ? "false" : "true");
      var actionLabel = state.sidebarCollapsed ? "展开目录" : "收起目录";
      toggle.setAttribute("aria-label", actionLabel);
      toggle.setAttribute("title", actionLabel);
    }
    hideSidebarTooltip();
  }

  function detailSelectedId(kind) {
    if (kind === "device") return state.selectedDeviceId;
    if (kind === "report") return state.selectedReportId;
    if (kind === "raw") return state.selectedRawId;
    return "";
  }

  function detailToggleId(kind) {
    return "btn-toggle-" + kind + "-detail";
  }

  function updateDetailToggle(kind) {
    var btn = byId(detailToggleId(kind));
    if (!btn) return;
    var open = Boolean(state[kind + "DetailOpen"]);
    var hasRecord = Boolean(detailSelectedId(kind));
    var hasRows = Boolean(document.querySelector("[data-select-" + kind + "]"));
    btn.textContent = open ? "隐藏详情" : "显示详情";
    btn.setAttribute("aria-pressed", open ? "true" : "false");
    btn.disabled = !hasRows && !hasRecord && !open;
  }

  function syncDetailPane(kind, hasRecord) {
    var pane = byId(kind + "-detail-pane");
    if (!pane) return;
    if (!hasRecord) state[kind + "DetailOpen"] = false;
    var visible = Boolean(state[kind + "DetailOpen"] && hasRecord);
    pane.hidden = !visible;
    var workspace = pane.closest(".split-workspace");
    if (workspace) workspace.classList.toggle("is-detail-closed", !visible);
    updateDetailToggle(kind);
  }

  function closeDetail(kind, options) {
    if (kind === "device" && isDeviceDetailDirty && !(options && options.force)) {
      if (!window.confirm("设备详情中有尚未保存的修改，确定关闭吗？")) return false;
    }
    state[kind + "DetailOpen"] = false;
    if (kind === "device") isDeviceDetailDirty = false;
    syncDetailPane(kind, Boolean(detailSelectedId(kind)));
    focusRecord(kind, detailSelectedId(kind));
    return true;
  }

  function toggleDetail(kind) {
    if (state[kind + "DetailOpen"]) {
      closeDetail(kind);
      return;
    }
    var attr = "data-select-" + kind;
    var rows = document.querySelectorAll("[" + attr + "]");
    if (!rows.length) return;
    var currentId = detailSelectedId(kind);
    var targetRow = null;
    rows.forEach(function (candidate) {
      if (!targetRow && currentId && candidate.getAttribute(attr) === currentId) {
        targetRow = candidate;
      }
    });
    if (!targetRow) targetRow = rows[0];
    var id = targetRow.getAttribute(attr) || "";
    if (kind === "device") state.selectedDeviceId = id;
    if (kind === "report") state.selectedReportId = id;
    if (kind === "raw") state.selectedRawId = id;
    state[kind + "DetailOpen"] = true;
    renderCurrentView({ force: true });
    focusRecord(kind, id);
  }

  function updateNavTitles() {
    document.querySelectorAll("#main-nav-list .nav-btn").forEach(function (btn) {
      var label = btn.getAttribute("data-label") || "";
      var countEl = btn.querySelector(".nav-count");
      var countText = countEl ? countEl.textContent.trim() : "";
      var pendingEl = btn.querySelector(".dot-cinnabar");
      var pendingText = pendingEl && pendingEl.style.display !== "none" ? pendingEl.title : "";
      var titleParts = [label, pendingText, countText && countText !== "0" ? countText : ""].filter(Boolean);
      btn.setAttribute("title", titleParts.join(" · "));
    });
  }

  function renderScopeSelect(authed) {
    var select = byId("scope-dept-select");
    if (!select) return;
    if (!authed) {
      select.innerHTML = '<option value="all">请先以管理员身份登录</option>';
      select.disabled = true;
      select.title = "";
      select.setAttribute("aria-label", "协作科室范围");
      select.setAttribute("data-signature", "signed-out");
      return;
    }

    var signature = "all:" + state.reports.length + "|" + state.departments.map(function (dept) {
      var reportCount = state.reports.filter(function (r) { return r.deptId === dept.id; }).length;
      return [dept.id, dept.name, dept.shortName || "", reportCount].join(":");
    }).join("|");
    if (select.getAttribute("data-signature") !== signature) {
      var options = '<option value="all" title="全部协作科室，共 ' + state.reports.length + ' 份报告">全部协作科室（' + state.reports.length + "）</option>";
      options += state.departments.map(function (dept) {
        var reportCount = state.reports.filter(function (r) { return r.deptId === dept.id; }).length;
        var shortLabel = dept.shortName || dept.name;
        return '<option value="' + escapeHtml(dept.id) + '" title="' + escapeHtml(dept.name) + '，' + reportCount + ' 份报告">' +
          escapeHtml(shortLabel) + "（" + reportCount + "）</option>";
      }).join("");
      select.innerHTML = options;
      select.setAttribute("data-signature", signature);
    }
    select.disabled = false;
    if (state.selectedDeptId !== "all" && !state.departments.some(function (dept) { return dept.id === state.selectedDeptId; })) {
      state.selectedDeptId = "all";
    }
    select.value = state.selectedDeptId;
    var selectedDept = state.selectedDeptId === "all" ? null : getDeptById(state.selectedDeptId);
    select.title = selectedDept ? "当前范围：" + selectedDept.name : "当前范围：全部协作科室";
    select.setAttribute("aria-label", "协作科室范围，当前：" + (selectedDept ? selectedDept.name : "全部协作科室"));
  }

  function isAuthed() {
    return Boolean(state.auth && state.auth.token && state.auth.user && state.auth.user.role === "admin");
  }

  function maskPhone(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/(^|\D)(1[3-9]\d)\d{4}(\d{4})(?=\D|$)/g, "$1$2****$3");
  }

  function numberLabel(value, digits, unit) {
    return Number.isFinite(value) ? value.toFixed(digits) + unit : "未测";
  }

  function ageLabel(value) {
    return Number.isFinite(value) ? "约 " + Math.round(value) + " 岁" : "未登记（待本人补录）";
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) {
      return { text: "0 KB", num: "0", unit: "KB" };
    }
    if (bytes >= 1024 * 1024 * 1024) {
      var gb = (bytes / (1024 * 1024 * 1024)).toFixed(2);
      return { text: gb + " GB", num: gb, unit: "GB" };
    }
    if (bytes >= 1024 * 1024) {
      var mb = (bytes / (1024 * 1024)).toFixed(2);
      return { text: mb + " MB", num: mb, unit: "MB" };
    }
    var kb = (bytes / 1024).toFixed(1);
    return { text: kb + " KB", num: kb, unit: "KB" };
  }

  function itemBytes(item) {
    if (!item) return 0;
    if (Number.isFinite(item.sizeBytes) && item.sizeBytes > 0) return item.sizeBytes;
    if (Number.isFinite(item.rawSizeMB) && item.rawSizeMB > 0) return item.rawSizeMB * 1024 * 1024;
    return 0;
  }

  function sumRawBytes(list) {
    return list.reduce(function (acc, item) {
      return acc + itemBytes(item);
    }, 0);
  }

  function reportStatus(status) {
    if (status === "attention") return "上位机标记需关注";
    if (status === "normal") return "上位机未标记异常";
    return "上位机未提供状态";
  }

  function reportStatusBadge(status) {
    if (status === "attention") {
      return '<span class="status-badge is-attention"><span class="dot-cinnabar"></span>需关注</span>';
    }
    if (status === "normal") {
      return '<span class="status-badge is-normal"><span class="dot-qingdai"></span>未标记异常</span>';
    }
    return '<span class="status-badge is-muted">未提供状态</span>';
  }

  function sourceWatermark(item) {
    if (!item) return "";
    var explicit = item.watermarkLabel || item.watermark_label || "";
    if (explicit) return explicit;
    var origin = item.dataOrigin || item.data_origin || "";
    if (origin === "open_dataset") return "[开源数据集 · 仅作开发验证]";
    if (item.isSimulated || origin === "simulated") return "[模拟数据 · 仅供联调演示]";
    if (origin === "sd_offline_import") return "[离线 SD 卡导入]";
    return "";
  }

  function sourceWatermarkTag(item, muted) {
    var watermark = sourceWatermark(item);
    return watermark
      ? '<span class="mini-tag' + (muted ? " is-muted" : "") + '">' + escapeHtml(watermark) + "</span>"
      : "";
  }

  function sourceExportLabel(item) {
    return sourceWatermark(item).replace(/^\[|\]$/g, "") || "实测设备数据";
  }

  function reportNotices(rep) {
    var watermarkTag = sourceWatermarkTag(rep, false);
    return '<p class="calm-notice report-notice">' + NON_DIAGNOSTIC +
      (watermarkTag ? " " + watermarkTag : "") +
      "</p>";
  }

  function rawAvailable(record) {
    return Boolean(
      isAuthed() &&
      record &&
      record.rawId &&
      record.rawFileAvailable === true &&
      /^[a-f0-9]{64}$/i.test(record.checksum || record.receivedChecksum || "")
    );
  }

  function rawLabel(rep) {
    return rawAvailable(rep) ? rep.rawId : "无关联原件";
  }

  function archiveVolumes(record) {
    var bytes = itemBytes(record);
    if (bytes > 0) return "原始波形 " + formatBytes(bytes).text;
    return "原始波形 待归档";
  }

  function rowButton(label, id, selected) {
    return '<button type="button" class="row-select" aria-pressed="' + selected +
      '" title="查看 ' + escapeHtml(id) + '">' + escapeHtml(label) + "</button>";
  }

  function detailCloseButton(kind) {
    return '<button type="button" class="detail-close-btn" data-close-detail="' + kind + '" aria-label="关闭详情" title="关闭详情（Esc）">×</button>';
  }

  function tagListHtml(tags, muted) {
    return '<div class="tag-row">' + tags.map(function (tag) {
      return '<span class="mini-tag' + (muted ? " is-muted" : "") + '">' + escapeHtml(tag) + "</span>";
    }).join("") + "</div>";
  }

  function humanizeLogDetail(text) {
    return String(text || "")
      .replace(/复核了波形切片\s*/g, "复核 ")
      .replace(/\bconfirmed_high_risk\b/g, "确认高危")
      .replace(/\bartifact_dismissed\b/g, "判为伪影")
      .replace(/\bartifact\b/g, "伪影")
      .replace(/\bpending\b/g, "待复核")
      .replace(/\bdelay\b/g, "疑似延迟")
      .replace(/\bwet_voice\b/g, "疑似湿音")
      .replace(/\bwet_cough\b/g, "疑似湿音")
      .replace(/\bresolved\b/g, "已解决")
      .replace(/\bnormal\b/g, "正常")
      .replace(/\bsynced\b/g, "已同步");
  }

  function formatLogDetail(text) {
    var raw = String(text || "");
    var noteMatch = raw.match(/（备注：([\s\S]*?)）/);
    var main = noteMatch ? raw.replace(noteMatch[0], "") : raw;
    var html = escapeHtml(humanizeLogDetail(main));
    if (noteMatch) {
      html += '<details class="log-note"><summary>备注</summary><span>' + escapeHtml(noteMatch[1]) + "</span></details>";
    }
    return html;
  }

  function renderGuideRoleBoundaries() {
    var el = byId("guide-role-boundaries");
    if (!el) return;
    el.innerHTML = ROLE_BOUNDARIES.map(function (rb) {
      return '<div class="guide-role-row">' +
        '<div class="guide-role-name">' + escapeHtml(rb.role) + "</div>" +
        '<p class="guide-role-line"><span>日常操作</span>' + escapeHtml(rb.allowedScope) + "</p>" +
        '<p class="guide-role-line"><span>数据边界</span>' + escapeHtml(rb.boundary) + "</p>" +
      "</div>";
    }).join("");
  }

  function focusRecord(kind, id, fallback) {
    var attr = "data-select-" + kind;
    var row = Array.from(document.querySelectorAll("[" + attr + "]")).find(function (item) {
      return item.getAttribute(attr) === id;
    });
    var target = row ? row.querySelector(".row-select") || row : fallback && byId(fallback);
    if (target) target.focus();
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) {
      return "";
    }
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  var toastTimer = null;

  function showToast(msg, isError) {
    var banner = byId("toast-banner");
    var statusEl = byId("toast-message");
    var alertEl = byId("toast-alert");
    if (!banner || !statusEl) return;
    if (isError && alertEl) {
      statusEl.textContent = "";
      statusEl.hidden = true;
      alertEl.textContent = msg;
      alertEl.hidden = false;
    } else {
      if (alertEl) {
        alertEl.textContent = "";
        alertEl.hidden = true;
      }
      statusEl.hidden = false;
      statusEl.textContent = msg;
    }
    banner.classList.toggle("is-error", Boolean(isError));
    banner.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = isError ? null : setTimeout(hideToast, 4000);
  }

  function hideToast() {
    var banner = byId("toast-banner");
    var statusEl = byId("toast-message");
    var alertEl = byId("toast-alert");
    if (banner) {
      banner.classList.remove("is-visible");
      banner.classList.remove("is-error");
    }
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.hidden = false;
    }
    if (alertEl) {
      alertEl.textContent = "";
      alertEl.hidden = true;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function appendLocalExportLog(deptId, deptName, detailText) {
    var nextSeq = state.operationLogs.length + 1;
    var actor = (state.auth && state.auth.user && state.auth.user.display_name) || "平台管理员";
    var fallbackDept = state.departments[0];
    state.operationLogs.unshift({
      id: "LOG-LOCAL-" + nextSeq,
      time: formatBeijingTimestamp(new Date()),
      operator: actor,
      role: "平台系统管理员",
      deptId: deptId || (fallbackDept ? fallbackDept.id : ""),
      deptName: deptName || (fallbackDept ? fallbackDept.name : "平台中心"),
      actionType: "导出",
      detail: maskPhone("[本地导出] " + detailText)
    });
  }

  function getDeptById(deptId) {
    var i;
    for (i = 0; i < state.departments.length; i += 1) {
      if (state.departments[i].id === deptId) {
        return state.departments[i];
      }
    }
    return null;
  }

  function getSelectedScopeDept() {
    return state.selectedDeptId === "all" ? null : getDeptById(state.selectedDeptId);
  }

  function scopeDeptLabel(dept) {
    return dept ? (dept.shortName || dept.name) : "全部协作科室";
  }

  function setDeptScope(deptId, options) {
    if (!isAuthed()) return;
    var nextDeptId = deptId || "all";
    if (nextDeptId !== "all" && !getDeptById(nextDeptId)) nextDeptId = "all";
    state.selectedDeptId = nextDeptId;
    state.reportPage = 1;
    state.rawPage = 1;
    renderAll();
    if (options && options.focusSelect) {
      var select = byId("scope-dept-select");
      if (select) select.focus();
    }
  }

  function matchDept(itemDeptId) {
    return state.selectedDeptId === "all" || itemDeptId === state.selectedDeptId;
  }

  function getDeptScopedDevices() {
    return state.devices.filter(function (d) { return matchDept(d.deptId); });
  }

  function getDeptScopedReports() {
    return state.reports.filter(function (r) { return matchDept(r.deptId); });
  }

  function getDeptScopedRawFiles() {
    return state.rawFiles.filter(function (f) { return matchDept(f.deptId); });
  }

  function getDeptScopedMembers() {
    return state.members.filter(function (m) { return matchDept(m.deptId); });
  }

  function getDeptScopedWechatCount() {
    if (state.selectedDeptId === "all") {
      return state.departments.reduce(function (acc, d) {
        return acc + Number(d.wechatUserCount || 0);
      }, 0);
    }
    var dept = getDeptById(state.selectedDeptId);
    return dept ? Number(dept.wechatUserCount || 0) : 0;
  }

  function splitChecksumTwoLines(hexStr) {
    if (!hexStr || hexStr.length < 64) {
      return { line1: hexStr || "暂无完整校验码", line2: "" };
    }
    return {
      line1: hexStr.slice(0, 32),
      line2: hexStr.slice(32, 64)
    };
  }

  function formatCsvCell(val) {
    var s = val === null || val === undefined ? "" : String(val);
    if (typeof val === "string" && (/^[\s]*[=+@-]/u.test(s) || /^[^\S\r\n]*[\t\r]/u.test(s))) {
      s = "'" + s;
    }
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function triggerCsvDownload(filename, headers, rows) {
    var lines = [];
    lines.push(headers.map(formatCsvCell).join(","));
    var i;
    for (i = 0; i < rows.length; i += 1) {
      lines.push(rows[i].map(formatCsvCell).join(","));
    }
    var csvContent = "\uFEFF" + lines.join("\r\n");
    saveBlob(new Blob([csvContent], { type: "text/csv;charset=utf-8;" }), filename);
  }

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function triggerReportFileDownload(rep) {
    var contentLines = [
      "咽安护数据中心 吞咽功能评估报告摘要",
      NON_DIAGNOSTIC,
      "指标范围为" + PROVISIONAL,
      "报告编号：" + rep.reportId,
      "关联原始波形：" + rawLabel(rep),
      "数据来源：" + sourceExportLabel(rep),
      "受试者：" + rep.subjectName,
      "协作科室：" + rep.deptName,
      "采集终端编号：" + rep.deviceId,
      "采集上传时间：" + rep.collectedAt,
      "有效吞咽次数：" + numberLabel(rep.swallowCount, 0, " 次")
    ];
    Object.keys(REFERENCE_RANGES).forEach(function (key) {
      var range = REFERENCE_RANGES[key];
      contentLines.push(
        range.label + "：" + numberLabel(rep[key], 2, range.unit ? " " + range.unit : "") +
        "（" + PROVISIONAL + " " + range.normalText.replace(/^正常\s*/, "") + "）"
      );
    });
    contentLines.push(reportStatus(rep.status), rep.summaryNote || "上位机未提供评估说明。");
    if (rawAvailable(rep)) contentLines.push("SHA-256：" + rep.checksum);
    saveBlob(new Blob(["\uFEFF" + contentLines.filter(Boolean).join("\r\n")], {
      type: "text/plain;charset=utf-8;"
    }), rep.reportId + "_评估摘要.txt");
  }

  function parseApiErrorMessage(status, data, rawText) {
    if (data && typeof data === "object") {
      if (typeof data.detail === "string" && data.detail.trim()) {
        return data.detail.trim();
      }
      if (Array.isArray(data.detail) && data.detail.length > 0) {
        var parts = data.detail.map(function (item) {
          if (!item || typeof item !== "object") return String(item || "");
          var field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : "";
          var msg = item.msg || "格式不正确";
          return field && field !== "body" ? field + ": " + msg : msg;
        }).filter(Boolean);
        if (parts.length) return "输入校验未通过：" + parts.join("；");
      }
    }
    if (status === 401) return "登录凭证已失效，请重新登录。";
    if (status === 403) return "当前身份无权执行该操作（HTTP 403）。";
    if (status === 502 || status === 503 || status === 504) return "服务暂时不可用（HTTP " + status + "），请稍后重试。";
    var plain = String(rawText || "").trim();
    if (plain && plain.charAt(0) !== "<" && plain.length <= 160) return plain;
    return "请求失败（HTTP " + status + "），请稍后重试。";
  }

  async function apiJson(url, options) {
    var opts = options || {};
    var generation = identityGeneration;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, opts.timeoutMs || 10000);
    var headers = new Headers(opts.headers || {});
    headers.set("Accept", "application/json");
    if (state.auth && state.auth.token) {
      headers.set("Authorization", "Bearer " + state.auth.token);
    }
    if (opts.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    var response;
    try {
      response = await window.fetch(url, {
        method: opts.method || "GET",
        headers: headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        cache: "no-store",
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(timer);
      if (error && error.name === "AbortError") {
        throw new Error("请求超时，请检查网络连接后重试。");
      }
      throw new Error("无法连接后端服务，请确认后端已启动。");
    }
    clearTimeout(timer);
    if (generation !== identityGeneration) {
      throw new Error("会话已重置");
    }
    if (response.status === 401) {
      resetIdentity("登录已失效，请重新登录");
      throw new Error("登录已失效，请重新登录");
    }
    var rawText = await response.text();
    var data = null;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (err) {
      data = null;
    }
    if (!response.ok) {
      throw new Error(parseApiErrorMessage(response.status, data, rawText));
    }
    return data || {};
  }

  async function downloadRawFile(rawFile, button) {
    if (!rawAvailable(rawFile) || inFlightRawDownloads.has(rawFile.rawId)) return;
    var generation = identityGeneration;
    var controller = new AbortController();
    var current = function () { return generation === identityGeneration && !controller.signal.aborted; };
    inFlightRawDownloads.add(rawFile.rawId);
    downloadRequests.add(controller);
    button.disabled = true;
    button.textContent = "正在下载校验…";
    try {
      var url = rawFile.downloadUrl || ("/api/v1/workstation/raw-files/" + encodeURIComponent(rawFile.rawId) + "/download");
      var response = await window.fetch(url, {
        headers: { Authorization: "Bearer " + state.auth.token },
        cache: "no-store",
        signal: controller.signal
      });
      if (!current()) return;
      if (response.status === 401) {
        resetIdentity("登录凭证已失效，请重新登录");
        return;
      }
      if (response.status === 403) {
        showToast("当前账号无权下载该原始波形文件（HTTP 403）。", true);
        return;
      }
      if (response.status === 404 || response.status === 409) {
        rawFile.rawFileAvailable = false;
        rawFile.status = "unavailable";
        rawFile.receivedChecksum = null;
        state.reports.filter(function (rep) { return rep.rawId === rawFile.rawId; }).forEach(function (rep) {
          rep.rawFileAvailable = false;
        });
        if (state.currentView === "raw") {
          renderRawFiles();
          focusRecord("raw", state.selectedRawId, "raw-search-input");
        }
        if (state.currentView === "reports") renderReports();
        showToast(response.status === 404 ? "原件缺失，无法下载。" : "原件校验失败，无法下载。", true);
        return;
      }
      if (!response.ok) throw new Error("download failed");
      var blob = await response.blob();
      if (!current()) return;
      var header = response.headers.get("Content-Disposition") || "";
      var extended = header.match(/filename\*=UTF-8''([^;]+)/i);
      var ascii = header.match(/filename="([^"]+)"/i);
      var filename = ascii ? ascii[1] : rawFile.rawId;
      if (extended) {
        try { filename = decodeURIComponent(extended[1]); } catch (error) { /* use ASCII fallback */ }
      }
      saveBlob(blob, filename);
      showToast("已通过 SHA-256 校验并开始下载原始波形 " + rawFile.rawId + "。");
      syncLiveBackend({ silent: true });
    } catch (error) {
      if (current()) showToast("原始波形下载失败，请稍后重试。", true);
    } finally {
      inFlightRawDownloads.delete(rawFile.rawId);
      downloadRequests.delete(controller);
      if (current() && button.isConnected) {
        button.textContent = "下载原始波形";
        button.disabled = !rawAvailable(rawFile);
      }
    }
  }

  function clearLiveDom() {
    [
      "overview-kpi-strip",
      "overview-share-meta",
      "overview-dept-shares",
      "overview-chart-meta",
      "overview-device-brief",
      "overview-14d-bars",
      "overview-recent-tbody",
      "overview-recent-scope",
      "device-status-segs",
      "device-tbody",
      "device-detail-pane",
      "report-status-segs",
      "report-tbody",
      "report-pagination",
      "report-detail-pane",
      "raw-toolbar-summary",
      "raw-status-segs",
      "raw-tbody",
      "raw-pagination",
      "raw-detail-pane",
      "member-summary-sub",
      "role-boundary-tbody",
      "member-roster-tbody",
      "log-tbody"
    ].forEach(function (id) {
      var el = byId(id);
      if (el) el.replaceChildren();
    });
    var scopeNote = byId("overview-scope-note");
    if (scopeNote) scopeNote.hidden = true;
    var scopeValue = byId("overview-scope-value");
    if (scopeValue) {
      scopeValue.textContent = "全部协作科室";
      scopeValue.removeAttribute("title");
    }
    var recentScope = byId("overview-recent-scope");
    if (recentScope) recentScope.removeAttribute("title");
    var shareScopeChip = byId("overview-share-scope-chip");
    if (shareScopeChip) {
      shareScopeChip.hidden = true;
      shareScopeChip.replaceChildren();
    }
    isDeviceDetailDirty = false;
    ["device", "report", "raw"].forEach(function (kind) {
      state[kind + "DetailOpen"] = false;
      var pane = byId(kind + "-detail-pane");
      if (pane) {
        pane.hidden = true;
        if (pane.parentElement) pane.parentElement.classList.add("is-detail-closed");
      }
      updateDetailToggle(kind);
    });
  }

  /* 渲染左侧导航、科室范围与鉴权门控 */
  function renderSidebarAndHeader() {
    var authed = isAuthed();
    var gateEl = byId("auth-gate");
    if (gateEl) gateEl.hidden = authed;

    var views = document.querySelectorAll(".view-section");
    views.forEach(function (sec) {
      if (authed && sec.id === "view-" + state.currentView) {
        sec.classList.add("is-active");
      } else {
        sec.classList.remove("is-active");
      }
    });

    var navBtns = document.querySelectorAll("#main-nav-list .nav-btn");
    navBtns.forEach(function (btn) {
      var view = btn.getAttribute("data-view");
      btn.disabled = !authed;
      if (authed && view === state.currentView) {
        btn.classList.add("is-active");
        btn.setAttribute("aria-current", "page");
      } else {
        btn.classList.remove("is-active");
        btn.removeAttribute("aria-current");
      }
    });

    byId("page-title").textContent = VIEW_TITLES[state.currentView] || "数据总览";

    if (!authed) {
      byId("nav-count-devices").textContent = "0";
      byId("nav-count-reports").textContent = "0";
      byId("nav-count-raw").textContent = "0";
      byId("nav-count-members").textContent = "0";
      var rawDotOff = byId("nav-dot-raw");
      if (rawDotOff) {
        rawDotOff.style.display = "none";
        rawDotOff.title = "";
      }
      var rawPendingLabelOff = byId("nav-raw-pending-label");
      if (rawPendingLabelOff) rawPendingLabelOff.textContent = "";
      renderScopeSelect(false);
      updateNavTitles();
      return;
    }

    var scopedDevices = getDeptScopedDevices();
    var scopedReports = getDeptScopedReports();
    var scopedRaw = getDeptScopedRawFiles();
    var scopedMembers = getDeptScopedMembers();

    var archivedRawCount = scopedRaw.filter(function (f) { return f.status === "archived"; }).length;
    var pendingRawCount = scopedRaw.filter(function (f) { return f.status === "reupload_pending"; }).length;

    byId("nav-count-devices").textContent = String(scopedDevices.length);
    byId("nav-count-reports").textContent = String(scopedReports.length);
    byId("nav-count-raw").textContent = String(archivedRawCount);
    byId("nav-count-members").textContent = String(scopedMembers.length);

    var rawDot = byId("nav-dot-raw");
    if (rawDot) {
      rawDot.style.display = pendingRawCount > 0 ? "inline-block" : "none";
      rawDot.title = pendingRawCount > 0 ? pendingRawCount + " 份原始波形待重传" : "";
    }
    var rawPendingLabel = byId("nav-raw-pending-label");
    if (rawPendingLabel) {
      rawPendingLabel.textContent = pendingRawCount > 0 ? "，" + pendingRawCount + " 份原始波形待重传" : "";
    }
    updateNavTitles();
    renderScopeSelect(true);
  }

  /* 栏目 1：数据总览渲染 */
  function renderOverview() {
    var scopedDevices = getDeptScopedDevices();
    var scopedReports = getDeptScopedReports();
    var scopedRaw = getDeptScopedRawFiles();
    var scopedMembers = getDeptScopedMembers();
    var wechatCount = getDeptScopedWechatCount();
    var scopeDept = getSelectedScopeDept();
    var scopeLabel = scopeDeptLabel(scopeDept);
    var scopeFullLabel = scopeDept ? scopeDept.name : "全部协作科室";

    var scopeNote = byId("overview-scope-note");
    if (scopeNote) scopeNote.hidden = false;
    var scopeValue = byId("overview-scope-value");
    if (scopeValue) {
      scopeValue.textContent = scopeLabel;
      scopeValue.title = "当前范围：" + scopeFullLabel;
    }

    var normalCount = scopedReports.filter(function (r) { return r.status === "normal"; }).length;
    var attentionCount = scopedReports.filter(function (r) { return r.status === "attention"; }).length;

    var archivedRaw = scopedRaw.filter(function (f) { return f.status === "archived"; });
    var pendingRaw = scopedRaw.filter(function (f) { return f.status === "reupload_pending"; });
    var totalStorageBytes = sumRawBytes(archivedRaw);
    var storageFmt = formatBytes(totalStorageBytes);

    var activeDevs = scopedDevices.filter(function (d) { return d.status === "active"; }).length;
    var idleDevs = scopedDevices.filter(function (d) { return d.status === "idle"; }).length;
    var disabledDevs = scopedDevices.filter(function (d) { return d.status === "disabled"; }).length;

    var pendingNoteHtml = pendingRaw.length > 0
      ? '<span class="pending-flag" title="' + pendingRaw.length + ' 份离线波形待上位机重传"><span class="dot-cinnabar" aria-hidden="true"></span>' + pendingRaw.length + " 份待重传</span>"
      : "<span>全部校验完整</span>";

    byId("overview-kpi-strip").innerHTML =
      '<div class="kpi-cell">' +
        '<div class="kpi-label">有效评估报告</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + scopedReports.length + '</span><span class="kpi-unit">份</span></div>' +
        '<div class="kpi-sub">' +
          '<span>未标记异常 <span class="mono">' + normalCount + "</span> 份</span>" +
          "<span>/</span>" +
          '<span><span class="dot-cinnabar" aria-hidden="true"></span> 需关注 <span class="mono">' + attentionCount + "</span> 份</span>" +
        "</div>" +
      "</div>" +
      '<div class="kpi-cell">' +
        '<div class="kpi-label">原始波形文件存档</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + escapeHtml(storageFmt.num) + '</span><span class="kpi-unit">' + escapeHtml(storageFmt.unit) + "</span></div>" +
        '<div class="kpi-sub">' +
          '<span>已存档 <span class="mono">' + archivedRaw.length + "</span> 份</span>" +
          "<span>/</span>" +
          pendingNoteHtml +
        "</div>" +
      "</div>" +
      '<div class="kpi-cell">' +
        '<div class="kpi-label">采集终端运行状态</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + activeDevs + " / " + scopedDevices.length + '</span><span class="kpi-unit">台使用中</span></div>' +
        '<div class="kpi-sub">' +
          '<span>空闲 <span class="mono">' + idleDevs + "</span> 台</span>" +
          "<span>/</span>" +
          '<span>已停用 <span class="mono">' + disabledDevs + "</span> 台</span>" +
        "</div>" +
      "</div>" +
      '<div class="kpi-cell">' +
        '<div class="kpi-label">科室成员与受试者档案</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + scopedMembers.length + '</span><span class="kpi-unit">位医护与管理员</span></div>' +
        '<div class="kpi-sub">在档受试者 <span class="mono">' + wechatCount + "</span> 人</div>" +
      "</div>";

    var allArchivedBytes = sumRawBytes(state.rawFiles.filter(function (f) { return f.status === "archived"; }));
    var allStorageText = formatBytes(allArchivedBytes).text;
    byId("overview-share-meta").innerHTML =
      '全平台合计 <span class="mono">' + escapeHtml(allStorageText) + '</span>（<span class="mono">' + state.reports.length + "</span> 份报告）· 只读统计";

    var shareScopeChip = byId("overview-share-scope-chip");
    if (shareScopeChip) {
      if (scopeDept) {
        shareScopeChip.hidden = false;
        shareScopeChip.innerHTML =
          '<span class="scope-chip-text" title="' + escapeHtml(scopeFullLabel) + '">仅看：' + escapeHtml(scopeLabel) + "</span>" +
          '<button type="button" class="scope-chip-clear" data-clear-dept-scope aria-label="清除科室筛选，恢复全部协作科室" title="清除科室筛选">×</button>';
      } else {
        shareScopeChip.hidden = true;
        shareScopeChip.replaceChildren();
      }
    }

    if (state.departments.length === 0) {
      byId("overview-dept-shares").innerHTML = '<div class="empty-state">暂无协作科室归档记录</div>';
    } else {
      var shareHtml = "";
      state.departments.forEach(function (dept) {
        var deptBytes = sumRawBytes(state.rawFiles.filter(function (f) {
          return f.deptId === dept.id && f.status === "archived";
        }));
        var deptSizeText = formatBytes(deptBytes).text;
        var deptReps = state.reports.filter(function (r) { return r.deptId === dept.id; }).length;
        var deptPend = state.rawFiles.filter(function (f) {
          return f.deptId === dept.id && f.status === "reupload_pending";
        }).length;
        var pct = allArchivedBytes > 0 ? (deptBytes / allArchivedBytes) * 100 : 0;
        var pctStr = pct.toFixed(1);
        var isSelected = state.selectedDeptId === dept.id;
        var isMuted = state.selectedDeptId !== "all" && !isSelected;
        var pendingHtml = deptPend > 0
          ? '<span class="pending-flag" title="该科室有 ' + deptPend + ' 份离线波形待重传"><span class="dot-cinnabar" aria-hidden="true"></span>' + deptPend + " 份待重传</span>"
          : "";

        shareHtml +=
          '<div class="dept-share-item ' + (isSelected ? "is-selected" : "") + '" title="只读统计：' + escapeHtml(dept.name) + (isSelected ? "（当前筛选范围）" : "") + '">' +
            '<div class="dept-share-top">' +
              '<span class="dept-share-name">' +
                '<span class="dept-share-label" title="' + escapeHtml(dept.name) + '">' + escapeHtml(dept.name) + "</span>" +
                pendingHtml +
              "</span>" +
              '<span class="dept-share-stats">' +
                '<span class="mono">' + deptReps + '</span> 份报告 / <span class="mono">' + escapeHtml(deptSizeText) + '</span>（<span class="mono">' + pctStr + "%</span>）" +
              "</span>" +
            "</div>" +
            '<div class="progress-slot">' +
              '<div class="progress-fill ' + (isMuted ? "is-muted" : "") + '" style="width: ' + pct.toFixed(2) + '%"></div>' +
            "</div>" +
          "</div>";
      });
      byId("overview-dept-shares").innerHTML = shareHtml;
    }

    var totalDevCount = Math.max(scopedDevices.length, 1);
    var activePct = ((activeDevs / totalDevCount) * 100).toFixed(1);
    var idlePct = ((idleDevs / totalDevCount) * 100).toFixed(1);
    var disabledPct = ((disabledDevs / totalDevCount) * 100).toFixed(1);

    byId("overview-device-brief").innerHTML =
      '<div class="device-brief-row">' +
        '<div>使用中设备：<strong class="mono">' + activeDevs + " / " + scopedDevices.length + "</strong> 台</div>" +
        '<div class="device-brief-legend">' +
          '<span class="legend-item"><span class="dot-qingdai"></span>使用中 <span class="mono">' + activeDevs + "</span></span>" +
          '<span class="legend-item"><span class="dot-muted"></span>空闲 <span class="mono">' + idleDevs + "</span></span>" +
          '<span class="legend-item"><span class="dot-stone"></span>已停用 <span class="mono">' + disabledDevs + "</span></span>" +
        "</div>" +
      "</div>" +
      '<div class="multi-progress-slot">' +
        (activeDevs > 0 ? '<div class="multi-seg multi-seg-active" style="width: ' + activePct + '%"></div>' : "") +
        (idleDevs > 0 ? '<div class="multi-seg multi-seg-idle" style="width: ' + idlePct + '%"></div>' : "") +
        (disabledDevs > 0 ? '<div class="multi-seg multi-seg-disabled" style="width: ' + disabledPct + '%"></div>' : "") +
      "</div>";

    var dailyCounts = state.uploadTrend14d.map(function (dayItem) {
      if (state.selectedDeptId === "all") {
        return Object.keys(dayItem.byDept).reduce(function (sum, k) {
          return sum + (dayItem.byDept[k] || 0);
        }, 0);
      }
      return dayItem.byDept[state.selectedDeptId] || 0;
    });
    var sum14d = dailyCounts.reduce(function (a, b) { return a + b; }, 0);
    var maxDaily = Math.max.apply(null, dailyCounts.concat([1]));

    byId("overview-chart-meta").innerHTML =
      '近 <span class="mono">14</span> 天累计上传 <span class="mono">' + sum14d + "</span> 份报告";

    var barsHtml = "";
    state.uploadTrend14d.forEach(function (dayItem, idx) {
      var val = dailyCounts[idx];
      var hPct = val > 0 ? Math.max(12, Math.round((val / maxDaily) * 100)) : 4;
      var isLatest = idx >= state.uploadTrend14d.length - 2;
      barsHtml +=
        '<div class="chart-col ' + (isLatest ? "is-latest" : "") + '" title="' + escapeHtml(dayItem.fullDate) + " 上传 " + val + ' 份">' +
          '<span class="chart-val mono">' + val + "</span>" +
          '<div class="chart-slot">' +
            '<div class="chart-fill" style="height: ' + hPct + '%"></div>' +
          "</div>" +
          '<span class="chart-date mono">' + escapeHtml(dayItem.date) + "</span>" +
        "</div>";
    });
    byId("overview-14d-bars").innerHTML = barsHtml;

    var recentScope = byId("overview-recent-scope");
    if (recentScope) {
      recentScope.textContent = "范围：" + scopeLabel;
      recentScope.title = "当前范围：" + scopeFullLabel;
    }

    var recentRows = scopedReports.slice(0, 8);
    if (recentRows.length === 0) {
      byId("overview-recent-tbody").innerHTML =
        '<tr><td colspan="9" class="empty-state">当前协作范围暂无评估上传记录</td></tr>';
      return;
    }

    byId("overview-recent-tbody").innerHTML = recentRows.map(function (rep) {
      var statusCell = reportStatusBadge(rep.status);
      return (
        "<tr>" +
          "<td>" +
            "<strong>" + escapeHtml(rep.subjectName) + "</strong>" +
            '<span class="cell-muted">（' + escapeHtml(rep.gender) + ' <span class="mono">' + ageLabel(rep.age) + "</span>）</span>" +
          "</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(rep.collectedAt) + "</td>" +
          "<td>" + escapeHtml(rep.deptName) + "</td>" +
          '<td class="mono">' + escapeHtml(rep.deviceId) + "</td>" +
          '<td><span class="mono">' + numberLabel(rep.swallowCount, 0, " 次") + "</span></td>" +
          '<td><span class="mono">' + numberLabel(rep.avgDurationSec, 2, " 秒") + "</span></td>" +
          "<td>" + statusCell + "</td>" +
          '<td class="cell-secondary"><span class="mono">' + escapeHtml(rawLabel(rep)) + "</span></td>" +
          '<td><button type="button" class="btn btn-sm btn-soft" data-jump-report="' + escapeHtml(rep.reportId) + '">查看报告</button></td>' +
        "</tr>"
      );
    }).join("");
  }

  /* 栏目 2：设备管理渲染 */
  function renderDevices(options) {
    var scopedDevices = getDeptScopedDevices();
    var countAll = scopedDevices.length;
    var countActive = scopedDevices.filter(function (d) { return d.status === "active"; }).length;
    var countIdle = scopedDevices.filter(function (d) { return d.status === "idle"; }).length;
    var countDisabled = scopedDevices.filter(function (d) { return d.status === "disabled"; }).length;

    var segDefs = [
      { key: "all", label: "全部", count: countAll, dot: "" },
      { key: "active", label: "使用中", count: countActive, dot: "" },
      { key: "idle", label: "空闲", count: countIdle, dot: "" },
      { key: "disabled", label: "已停用", count: countDisabled, dot: countDisabled > 0 ? "cinnabar" : "" }
    ];

    byId("device-status-segs").innerHTML = segDefs.map(function (s) {
      var active = state.deviceStatusFilter === s.key;
      return (
        '<button type="button" class="seg-btn ' + (active ? "is-active" : "") + '" data-dev-status="' + s.key + '" aria-pressed="' + (active ? "true" : "false") + '">' +
          (s.dot === "cinnabar" ? '<span class="dot-cinnabar"></span>' : "") +
          "<span>" + s.label + ' <span class="mono">' + s.count + "</span></span>" +
        "</button>"
      );
    }).join("");

    var kw = state.deviceSearch.trim().toLowerCase();
    var filtered = scopedDevices.filter(function (d) {
      if (state.deviceStatusFilter !== "all" && d.status !== state.deviceStatusFilter) {
        return false;
      }
      if (!kw) return true;
      var hay = [
        d.id,
        d.deptName,
        d.station,
        d.custodian,
        d.subjectName || "",
        d.patientCode || ""
      ].join(" ").toLowerCase();
      return hay.indexOf(kw) !== -1;
    });

    if (filtered.length > 0) {
      var hasSelected = filtered.some(function (d) { return d.id === state.selectedDeviceId; });
      if (!hasSelected) {
        state.selectedDeviceId = "";
        state.deviceDetailOpen = false;
        isDeviceDetailDirty = false;
      }
    } else {
      state.selectedDeviceId = "";
      state.deviceDetailOpen = false;
      isDeviceDetailDirty = false;
    }

    if (filtered.length === 0) {
      byId("device-tbody").innerHTML =
        '<tr><td colspan="6" class="empty-state">当前筛选条件下暂无匹配的采集设备</td></tr>';
      byId("device-detail-pane").innerHTML = "";
      syncDetailPane("device", false);
      return;
    }

    byId("device-tbody").innerHTML = filtered.map(function (dev) {
      var statusBadge = "";
      if (dev.status === "active") {
        statusBadge = '<span class="status-badge is-normal"><span class="dot-qingdai"></span>使用中</span>';
      } else if (dev.status === "idle") {
        statusBadge = '<span class="status-badge is-muted"><span class="dot-muted"></span>空闲</span>';
      } else {
        statusBadge = '<span class="status-badge is-attention"><span class="dot-cinnabar"></span>已停用</span>';
      }
      return (
        '<tr class="is-clickable ' + (dev.id === state.selectedDeviceId ? "is-selected" : "") + '" data-select-device="' + escapeHtml(dev.id) + '">' +
          '<td class="mono">' + rowButton(dev.id, dev.id, dev.id === state.selectedDeviceId) + "</td>" +
          "<td>" + escapeHtml(dev.deptName) + (dev.unbound ? ' <span class="cell-muted">（待分配患者）</span>' : "") + "</td>" +
          '<td class="cell-secondary">' + escapeHtml(dev.station) + "</td>" +
          "<td>" + statusBadge + "</td>" +
          '<td><span class="mono">' + dev.uploadCount + "</span> 份</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(dev.lastSyncAt) + "</td>" +
        "</tr>"
      );
    }).join("");

    var currentDev = filtered.filter(function (d) { return d.id === state.selectedDeviceId; })[0] || null;
    if (currentDev) {
      renderDeviceDetailPane(currentDev, options);
    } else {
      byId("device-detail-pane").innerHTML = "";
      syncDetailPane("device", false);
    }
  }

  function renderDeviceDetailPane(dev, options) {
    var detailPane = byId("device-detail-pane");
    var force = Boolean(options && options.force);
    if (!force && (isDeviceDetailDirty || detailPane.contains(document.activeElement))) {
      return;
    }

    var statusText = dev.status === "active" ? "使用中" : (dev.status === "idle" ? "空闲备用" : "已停用检修");
    var statusDot = dev.status === "active"
      ? '<span class="dot-qingdai"></span>'
      : (dev.status === "idle" ? '<span class="dot-muted"></span>' : '<span class="dot-cinnabar"></span>');

    var deptOptions = state.departments.map(function (d) {
      return '<option value="' + escapeHtml(d.id) + '"' + (d.id === dev.deptId ? " selected" : "") + ">" + escapeHtml(d.name) + "</option>";
    }).join("");

    var rebindHtml = state.departments.length > 0
      ? '<div class="form-stack" style="margin-top: 12px;">' +
          '<div class="form-row-2">' +
            '<div class="field-group">' +
              '<label class="field-label" for="rebind-dept-select">目标协作科室</label>' +
              '<select class="field-select" id="rebind-dept-select">' + deptOptions + "</select>" +
            "</div>" +
            '<div class="field-group">' +
              '<label class="field-label" for="rebind-station-input">上位机工位编号</label>' +
              '<input type="text" class="field-input mono" id="rebind-station-input" value="' + escapeHtml(dev.station) + '">' +
            "</div>" +
          "</div>" +
          '<div style="display: flex; justify-content: flex-end;">' +
            '<button type="button" class="btn btn-soft" id="btn-rebind-device" data-dev-id="' + escapeHtml(dev.id) + '">保存科室与工位分配</button>' +
          "</div>" +
        "</div>"
      : "";

    var dangerZoneHtml = dev.unbound
      ? ""
      : '<div class="detail-block danger-zone">' +
          '<h4 class="detail-section-title">解除当前患者绑定</h4>' +
          '<div class="danger-zone-row">' +
            '<span class="cell-muted">如需归还或调拨设备，可解除当前患者（' + escapeHtml(dev.subjectName || "受试者") + '）与该设备的照护绑定。历史报告与原始波形永久保留。</span>' +
            '<button type="button" class="btn btn-sm btn-danger-outline" id="btn-trigger-unbind" data-dev-id="' + escapeHtml(dev.id) + '">解除绑定…</button>' +
          "</div>" +
        "</div>";

    var bindings = Array.isArray(dev.bindings) ? dev.bindings : [];
    var bindingsHtml;
    if (bindings.length === 0) {
      bindingsHtml = '<div class="calm-notice">该设备当前暂无活跃的患者／家属微信小程序只读授权绑定记录。</div>';
    } else {
      bindingsHtml = bindings.map(function (b) {
        return (
          '<form class="form-stack binding-edit-form" data-binding-id="' + escapeHtml(b.bindingId) + '" data-dev-id="' + escapeHtml(dev.id) + '" style="padding: 10px 0; border-bottom: 1px solid #ECE7DC;">' +
            '<div class="kv-grid">' +
              '<div class="kv-item"><div class="kv-label">授权用户</div><div class="kv-val"><strong>' + escapeHtml(b.userName) + "</strong>（" + escapeHtml(ROLE_LABELS[b.userRole] || b.userRole) + "）</div></div>" +
              '<div class="kv-item"><div class="kv-label">联系方式（脱敏）</div><div class="kv-val mono">' + escapeHtml(maskPhone(b.phoneMasked || "—")) + "</div></div>" +
            "</div>" +
            '<div class="form-row-2" style="align-items: end;">' +
              '<div class="field-group">' +
                '<label class="field-label" for="binding-rel-' + escapeHtml(b.bindingId) + '">绑定关系标签</label>' +
                '<input type="text" class="field-input" id="binding-rel-' + escapeHtml(b.bindingId) + '" name="relation_label" value="' + escapeHtml(b.relationLabel) + '" required>' +
              "</div>" +
              '<div class="field-group" style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">' +
                '<label style="display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">' +
                  '<input type="checkbox" name="can_view_medical"' + (b.canViewMedical ? " checked" : "") + "> 允许查看医疗指标" +
                "</label>" +
                '<button type="submit" class="btn btn-primary btn-sm">保存授权</button>' +
              "</div>" +
            "</div>" +
          "</form>"
        );
      }).join("");
    }

    detailPane.innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title">设备 <span class="mono">' + escapeHtml(dev.id) + "</span> 档案</h3>" +
            '<p class="detail-subtitle">' + escapeHtml(dev.sensorChannels || "四通道硬件终端") + " / " + escapeHtml(dev.transferMode) + "</p>" +
          "</div>" +
          '<div class="detail-head-actions">' +
            '<span class="status-inline">' + statusDot + escapeHtml(statusText) + "</span>" +
            detailCloseButton("device") +
          "</div>" +
        "</div>" +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">采集通道配置</div>' +
            '<div class="kv-val">喉部起伏 <span class="mono">200Hz</span> / 吞咽声音 <span class="mono">8000Hz</span> / 双路肌电 <span class="mono">1000Hz</span></div>' +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">固件版本与累计归档</div>' +
            '<div class="kv-val"><span class="mono">' + escapeHtml(dev.firmware) + '</span>（已上传 <span class="mono">' + dev.uploadCount + "</span> 份报告）</div>" +
          "</div>" +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">科室与上位机工位归属</h4>' +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">当前归属机构</div>' +
            '<div class="kv-val">' + escapeHtml(dev.deptName) + "</div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">绑定受试者与保管人</div>' +
            '<div class="kv-val">' + escapeHtml(dev.subjectName ? (dev.subjectName + "（" + (dev.patientCode || "") + "）") : "未绑定受试者") + " / " + escapeHtml(dev.custodian) + "</div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">最近关联上位机工位与心跳</div>' +
            '<div class="kv-val"><span class="mono">' + escapeHtml(dev.station) + '</span> · 最近同步 <span class="mono">' + escapeHtml(dev.lastSyncAt) + "</span></div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">硬件遥测摘要</div>' +
            '<div class="kv-val cell-secondary">' + escapeHtml(dev.note) + "</div>" +
          "</div>" +
        "</div>" +
        rebindHtml +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">患者及家属只读查阅授权</h4>' +
        bindingsHtml +
      "</div>" +
      dangerZoneHtml;
    syncDetailPane("device", true);
  }

  /* 指标与暂定参考范围 */
  function buildIndicatorBarHtml(rangeDef, measuredValue) {
    var unitSuffix = rangeDef.unit ? " " + rangeDef.unit : "";
    var rangeText = rangeDef.normalMin.toFixed(2) + "–" + rangeDef.normalMax.toFixed(2) + unitSuffix;
    var reference = PROVISIONAL + " " + rangeText;
    if (!Number.isFinite(measuredValue)) {
      return '<div class="indicator-item" role="group" aria-label="' + escapeHtml(rangeDef.label + " 未测，参考 " + rangeText) + '">' +
        '<div class="indicator-top"><span class="indicator-name">' + escapeHtml(rangeDef.label) + "</span>" +
        '<span class="indicator-reading is-muted">未测</span></div>' +
        '<div class="ref-scale-caption">' +
          '<span class="mono">' + rangeDef.scaleMin.toFixed(2) + escapeHtml(unitSuffix) + "</span>" +
          '<span class="ref-range-label">参考 <span class="mono">' + escapeHtml(rangeText) + "</span></span>" +
          '<span class="mono">' + rangeDef.scaleMax.toFixed(2) + escapeHtml(unitSuffix) + "</span>" +
        "</div></div>";
    }
    var span = rangeDef.scaleMax - rangeDef.scaleMin;
    var bandLeft = Math.max(0, Math.min(100, ((rangeDef.normalMin - rangeDef.scaleMin) / span) * 100));
    var bandRight = Math.max(0, Math.min(100, ((rangeDef.normalMax - rangeDef.scaleMin) / span) * 100));
    var bandWidth = Math.max(2, bandRight - bandLeft);

    var dotPos = ((measuredValue - rangeDef.scaleMin) / span) * 100;
    dotPos = Math.max(2, Math.min(98, dotPos));

    var isOut = measuredValue < rangeDef.normalMin || measuredValue > rangeDef.normalMax;
    var numStr = measuredValue.toFixed(2);
    var valText = numStr + unitSuffix;
    var stateText = isOut ? "超出暂定范围" : "位于暂定范围";
    var statusText = isOut ? "超出" : "范围内";
    var statusClass = isOut ? "is-out" : "is-in";

    return (
      '<div class="indicator-item" role="group" aria-label="' + escapeHtml(rangeDef.label + " " + valText + "，参考 " + rangeText + "，" + stateText) + '">' +
        '<div class="indicator-top">' +
          '<span class="indicator-name">' + escapeHtml(rangeDef.label) + "</span>" +
          '<span class="indicator-reading ' + statusClass + '" title="' + escapeHtml(reference + "，" + stateText) + '">' +
            (isOut ? '<span class="dot-cinnabar"></span>' : '<span class="dot-qingdai"></span>') +
            '<strong class="indicator-value mono">' + escapeHtml(numStr) + "</strong>" +
            '<span class="indicator-unit">' + escapeHtml(unitSuffix.trim()) + "</span>" +
            '<span class="indicator-status">' + statusText + "</span>" +
          "</span>" +
        "</div>" +
        '<div class="ref-slot">' +
          '<div class="ref-track-inner">' +
            '<div class="ref-normal-band" style="left: ' + bandLeft.toFixed(2) + "%; width: " + bandWidth.toFixed(2) + '%;"></div>' +
            '<div class="ref-value-dot" style="left: ' + dotPos.toFixed(2) + '%;" title="上报值 ' + escapeHtml(valText) + '"></div>' +
          "</div>" +
        "</div>" +
        '<div class="ref-scale-caption">' +
          '<span><span class="mono">' + rangeDef.scaleMin.toFixed(2) + "</span>" + escapeHtml(unitSuffix) + "</span>" +
          '<span class="ref-range-label">参考 <span class="mono">' + escapeHtml(rangeText) + "</span></span>" +
          '<span><span class="mono">' + rangeDef.scaleMax.toFixed(2) + "</span>" + escapeHtml(unitSuffix) + "</span>" +
        "</div>" +
      "</div>"
    );
  }

  /* 栏目 3：评估报告渲染 */
  function getFilteredReports() {
    var scoped = getDeptScopedReports();
    var kw = state.reportSearch.trim().toLowerCase();
    return scoped.filter(function (r) {
      if (state.reportStatusFilter !== "all" && r.status !== state.reportStatusFilter) {
        return false;
      }
      if (!kw) return true;
      var hay = [
        r.subjectName,
        r.reportId,
        r.rawId,
        r.deviceId,
        r.deptName,
        r.collectedAt,
        r.checksumTail
      ].join(" ").toLowerCase();
      return hay.indexOf(kw) !== -1;
    });
  }

  function renderReports() {
    var scoped = getDeptScopedReports();
    var countAll = scoped.length;
    var countAttention = scoped.filter(function (r) { return r.status === "attention"; }).length;
    var countNormal = scoped.filter(function (r) { return r.status === "normal"; }).length;

    var segDefs = [
      { key: "all", label: "全部", count: countAll, dot: false },
      { key: "attention", label: "需关注", count: countAttention, dot: true },
      { key: "normal", label: "未标记异常", count: countNormal, dot: false }
    ];

    byId("report-status-segs").innerHTML = segDefs.map(function (s) {
      var active = state.reportStatusFilter === s.key;
      return (
        '<button type="button" class="seg-btn ' + (active ? "is-active" : "") + '" data-rep-status="' + s.key + '" aria-pressed="' + (active ? "true" : "false") + '">' +
          (s.dot ? '<span class="dot-cinnabar"></span>' : "") +
          "<span>" + s.label + ' <span class="mono">' + s.count + "</span></span>" +
        "</button>"
      );
    }).join("");

    var filtered = getFilteredReports();
    if (filtered.length === 0) {
      state.selectedReportId = "";
      state.reportDetailOpen = false;
      byId("report-tbody").innerHTML =
        '<tr><td colspan="7" class="empty-state">未找到符合筛选条件的评估报告</td></tr>';
      byId("report-pagination").innerHTML = '<span>共 <span class="mono">0</span> 份报告</span><span></span>';
      byId("report-detail-pane").innerHTML = "";
      syncDetailPane("report", false);
      return;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.reportPage > totalPages) state.reportPage = totalPages;
    if (state.reportPage < 1) state.reportPage = 1;

    var startIdx = (state.reportPage - 1) * PAGE_SIZE;
    var pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    var selected = pageItems.find(function (row) { return row.reportId === state.selectedReportId; }) || null;
    if (selected) {
      state.selectedReportId = selected.reportId;
    } else {
      state.selectedReportId = "";
      state.reportDetailOpen = false;
    }

    byId("report-tbody").innerHTML = pageItems.map(function (rep) {
      var statusBadge = reportStatusBadge(rep.status);
      var sourceTag = sourceWatermarkTag(rep, true);
      return (
        '<tr class="is-clickable ' + (rep.reportId === state.selectedReportId ? "is-selected" : "") + '" data-select-report="' + escapeHtml(rep.reportId) + '">' +
          "<td>" +
            rowButton(rep.subjectName, rep.reportId, rep.reportId === state.selectedReportId) +
            '<span class="cell-muted">（' + escapeHtml(rep.gender) + ' <span class="mono">' + ageLabel(rep.age) + "</span>）</span>" +
          "</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(rep.collectedAt) + "</td>" +
          "<td>" + escapeHtml(rep.deptName) + "</td>" +
          '<td class="mono">' + escapeHtml(rep.deviceId) + "</td>" +
          '<td><span class="mono">' + numberLabel(rep.swallowCount, 0, " 次") + "</span></td>" +
          '<td><span class="mono">' + numberLabel(rep.avgDurationSec, 2, " 秒") + "</span></td>" +
          "<td>" + statusBadge + (sourceTag ? " " + sourceTag : "") + "</td>" +
        "</tr>"
      );
    }).join("");

    var endNum = Math.min(startIdx + PAGE_SIZE, filtered.length);
    byId("report-pagination").innerHTML =
      '<span>当前显示第 <span class="mono">' + (startIdx + 1) + "–" + endNum + '</span> 份，共 <span class="mono">' + filtered.length + "</span> 份评估报告</span>" +
      '<div class="pagination-actions">' +
        '<button type="button" class="btn btn-sm" id="btn-rep-prev" ' + (state.reportPage <= 1 ? "disabled" : "") + ">上一页</button>" +
        '<span class="mono">' + state.reportPage + " / " + totalPages + "</span>" +
        '<button type="button" class="btn btn-sm" id="btn-rep-next" ' + (state.reportPage >= totalPages ? "disabled" : "") + ">下一页</button>" +
      "</div>";

    if (selected) {
      renderReportDetailPane(selected);
    } else {
      byId("report-detail-pane").innerHTML = "";
      syncDetailPane("report", false);
    }
  }

  function renderReportDetailPane(rep) {
    var statusBadge = reportStatusBadge(rep.status);
    var indicatorsHtml =
      buildIndicatorBarHtml(REFERENCE_RANGES.avgDurationSec, rep.avgDurationSec) +
      buildIndicatorBarHtml(REFERENCE_RANGES.maxDurationSec, rep.maxDurationSec) +
      buildIndicatorBarHtml(REFERENCE_RANGES.muscleResponseSec, rep.muscleResponseSec) +
      buildIndicatorBarHtml(REFERENCE_RANGES.residueSound, rep.residueSound);

    byId("report-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title">' + escapeHtml(rep.subjectName) + "（" + escapeHtml(rep.gender) + ' <span class="mono">' + ageLabel(rep.age) + "</span>）</h3>" +
            '<p class="detail-subtitle">' + statusBadge + "</p>" +
          "</div>" +
          '<div class="toolbar-right detail-head-actions">' +
            '<button type="button" class="btn btn-soft" id="btn-download-report" data-rep-id="' + escapeHtml(rep.reportId) + '">下载评估摘要</button>' +
            '<button type="button" class="btn btn-primary" id="btn-open-report-preview" data-rep-id="' + escapeHtml(rep.reportId) + '">打开评估报告</button>' +
            detailCloseButton("report") +
          "</div>" +
        "</div>" +
        reportNotices(rep) +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">采集上传时间</div>' +
            '<div class="kv-val mono">' + escapeHtml(rep.collectedAt) + "</div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">协作科室与设备</div>' +
            '<div class="kv-val">' + escapeHtml(rep.deptName) + ' / <span class="mono">' + escapeHtml(rep.deviceId) + "</span></div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">完整吞咽与存档体积</div>' +
            '<div class="kv-val">' + numberLabel(rep.swallowCount, 0, " 次") + " ／ " + archiveVolumes(rep) + "</div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">关联原始波形与校验尾号</div>' +
            '<div class="kv-val">' +
              '<span class="mono">' + escapeHtml(rawLabel(rep)) + "</span> " +
              '<button type="button" class="btn btn-sm btn-soft" data-jump-raw="' + escapeHtml(rep.rawId || "") + '"' +
                (rawAvailable(rep) ? "" : " disabled") + ">查看原始波形</button>" +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">各项指标与暂定参考范围</h4>' +
        '<div class="indicator-list">' + indicatorsHtml + "</div>" +
        '<div class="ref-legend-row">' +
          '<span class="legend-item"><span class="legend-band-swatch"></span>色带为暂定参考／待核实范围</span>' +
          '<span class="legend-item"><span class="dot-qingdai"></span>范围内</span>' +
          '<span class="legend-item"><span class="dot-cinnabar"></span>超出范围</span>' +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">上位机评估摘要说明</h4>' +
        '<div class="calm-notice">' + escapeHtml(rep.summaryNote || "上位机未提供评估说明。") + "</div>" +
      "</div>";
    syncDetailPane("report", true);
  }

  /* 打开干净纸面评估报告预览框（A4 比例） */
  function openReportPreviewModal(reportId) {
    var rep = state.reports.filter(function (r) { return r.reportId === reportId; })[0];
    if (!rep) return;

    var splitHex = splitChecksumTwoLines(rawAvailable(rep) ? rep.checksum : null);
    var conclusionText = reportStatus(rep.status);

    byId("report-preview-body").innerHTML =
      '<div class="a4-sheet">' +
        '<div class="a4-header">' +
          "<div>" +
            '<h2 class="a4-doc-title">咽安护吞咽功能评估报告单</h2>' +
            '<p class="a4-doc-sub">' + escapeHtml(rep.deptName) + " / 上位机结果预览</p>" +
          "</div>" +
          '<div class="cell-secondary" style="text-align: right;">' +
            '<div>报告编号：<span class="mono">' + escapeHtml(rep.reportId) + "</span></div>" +
            '<div>采集时间：<span class="mono">' + escapeHtml(rep.collectedAt) + "</span></div>" +
          "</div>" +
        "</div>" +

        reportNotices(rep) +
        '<div class="a4-meta-grid">' +
          '<div class="kv-item"><div class="kv-label">受试者姓名</div><div class="kv-val"><strong>' + escapeHtml(rep.subjectName) + "</strong></div></div>" +
          '<div class="kv-item"><div class="kv-label">性别与年龄</div><div class="kv-val">' + escapeHtml(rep.gender) + ' / <span class="mono">' + ageLabel(rep.age) + "</span></div></div>" +
          '<div class="kv-item"><div class="kv-label">有效吞咽次数</div><div class="kv-val"><span class="mono">' + numberLabel(rep.swallowCount, 0, " 次") + "</span></div></div>" +
          '<div class="kv-item"><div class="kv-label">采集终端编号</div><div class="kv-val mono">' + escapeHtml(rep.deviceId) + "</div></div>" +
          '<div class="kv-item"><div class="kv-label">科室工作站编号</div><div class="kv-val">' + escapeHtml(rep.operator) + "</div></div>" +
          '<div class="kv-item"><div class="kv-label">四通道同步规格</div><div class="kv-val">起伏 <span class="mono">200Hz</span> / 声音 <span class="mono">8000Hz</span> / 双肌电 <span class="mono">1000Hz</span></div></div>' +
        "</div>" +

        '<div class="a4-section">' +
          '<h4 class="a4-section-heading">一、吞咽指标与暂定参考范围</h4>' +
          '<div class="indicator-list">' +
            buildIndicatorBarHtml(REFERENCE_RANGES.avgDurationSec, rep.avgDurationSec) +
            buildIndicatorBarHtml(REFERENCE_RANGES.maxDurationSec, rep.maxDurationSec) +
            buildIndicatorBarHtml(REFERENCE_RANGES.muscleResponseSec, rep.muscleResponseSec) +
            buildIndicatorBarHtml(REFERENCE_RANGES.residueSound, rep.residueSound) +
          "</div>" +
        "</div>" +

        '<div class="a4-section">' +
          '<h4 class="a4-section-heading">二、综合评估提示</h4>' +
          '<div class="kv-val" style="margin-bottom: 6px;"><strong>评估结论：</strong>' +
            escapeHtml(conclusionText) +
          "</div>" +
          '<div class="calm-notice">' + escapeHtml(rep.summaryNote || "上位机未提供评估说明。") + "</div>" +
        "</div>" +

        '<div class="a4-section">' +
          '<h4 class="a4-section-heading">三、原件归档与 SHA-256 摘要</h4>' +
          '<div class="kv-grid">' +
            '<div class="kv-item">' +
              '<div class="kv-label">归档文件构成</div>' +
              '<div class="kv-val">' + escapeHtml(rawLabel(rep)) + " ／ " + archiveVolumes(rep) + "</div>" +
            "</div>" +
            '<div class="kv-item">' +
              '<div class="kv-label">64 位防篡改校验码（尾号 <span class="mono">' + escapeHtml(rawAvailable(rep) ? rep.checksumTail : "无关联原件") + "</span>）</div>" +
              '<div class="kv-val mono checksum-lines">' +
                '<span class="checksum-line">' + escapeHtml(splitHex.line1) + "</span>" +
                '<span class="checksum-line">' + escapeHtml(splitHex.line2) + "</span>" +
              "</div>" +
            "</div>" +
          "</div>" +
          '<div class="cell-muted" style="margin-top: 8px;">正式 PDF 由科室 PC 上位机生成并上传归档。数据中心提供打印预览，并在下载原件时校验字节摘要。</div>' +
        "</div>" +
      "</div>";

    openModal("modal-report-preview");
  }

  /* 栏目 4：原始文件渲染 */
  function getFilteredRawFiles() {
    var scoped = getDeptScopedRawFiles();
    var kw = state.rawSearch.trim().toLowerCase();
    return scoped.filter(function (f) {
      if (state.rawStatusFilter === "archived" && f.status !== "archived") {
        return false;
      }
      if (state.rawStatusFilter === "powercut" && !f.hasPowerCutMark) {
        return false;
      }
      if (state.rawStatusFilter === "pending" && f.status !== "reupload_pending") {
        return false;
      }
      if (!kw) return true;
      var hay = [
        f.rawId,
        f.subjectName,
        f.deptName,
        f.deviceId,
        f.checksumTail,
        f.expectedChecksum
      ].join(" ").toLowerCase();
      return hay.indexOf(kw) !== -1;
    });
  }

  function renderRawFiles() {
    var scoped = getDeptScopedRawFiles();
    var countAll = scoped.length;
    var countArchived = scoped.filter(function (f) { return f.status === "archived"; }).length;
    var countPowerCut = scoped.filter(function (f) { return f.hasPowerCutMark; }).length;
    var countPending = scoped.filter(function (f) { return f.status === "reupload_pending"; }).length;
    var archivedBytes = sumRawBytes(scoped.filter(function (f) { return f.status === "archived"; }));

    byId("raw-toolbar-summary").innerHTML =
      '已完整归档体积：<span class="mono">' + escapeHtml(formatBytes(archivedBytes).text) + "</span>";

    var segDefs = [
      { key: "all", label: "全部", count: countAll, dot: false },
      { key: "archived", label: "已存档", count: countArchived, dot: false },
      { key: "powercut", label: "含断电标", count: countPowerCut, dot: false },
      { key: "pending", label: "待重传", count: countPending, dot: countPending > 0 }
    ];

    byId("raw-status-segs").innerHTML = segDefs.map(function (s) {
      var active = state.rawStatusFilter === s.key;
      return (
        '<button type="button" class="seg-btn ' + (active ? "is-active" : "") + '" data-raw-status="' + s.key + '" aria-pressed="' + (active ? "true" : "false") + '">' +
          (s.dot ? '<span class="dot-cinnabar"></span>' : "") +
          "<span>" + s.label + ' <span class="mono">' + s.count + "</span></span>" +
        "</button>"
      );
    }).join("");

    var filtered = getFilteredRawFiles();
    if (filtered.length === 0) {
      state.selectedRawId = "";
      state.rawDetailOpen = false;
      byId("raw-tbody").innerHTML =
        '<tr><td colspan="6" class="empty-state">当前筛选条件下暂无对应的原始波形记录</td></tr>';
      byId("raw-pagination").innerHTML = '<span>共 <span class="mono">0</span> 份文件</span><span></span>';
      byId("raw-detail-pane").innerHTML = "";
      syncDetailPane("raw", false);
      return;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.rawPage > totalPages) state.rawPage = totalPages;
    if (state.rawPage < 1) state.rawPage = 1;

    var startIdx = (state.rawPage - 1) * PAGE_SIZE;
    var pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    var selected = pageItems.find(function (row) { return row.rawId === state.selectedRawId; }) || null;
    if (selected) {
      state.selectedRawId = selected.rawId;
    } else {
      state.selectedRawId = "";
      state.rawDetailOpen = false;
    }

    byId("raw-tbody").innerHTML = pageItems.map(function (f) {
      var statusCell = "";
      var sourceTag = sourceWatermarkTag(f, true);
      if (f.status === "unavailable") {
        statusCell = '<span class="status-badge is-muted">无关联原件</span>';
      } else if (f.status === "reupload_pending") {
        statusCell = '<span class="status-badge is-attention"><span class="dot-cinnabar"></span>待重传</span>';
      } else if (f.hasPowerCutMark) {
        statusCell = '<span class="status-badge is-attention"><span class="dot-cinnabar"></span>含断电标</span>';
      } else {
        statusCell = '<span class="status-badge is-normal"><span class="dot-qingdai"></span>已存档</span>';
      }

      var sizeText = '<span class="mono">' + escapeHtml(formatBytes(itemBytes(f)).text) + "</span>";

      return (
        '<tr class="is-clickable ' + (f.rawId === state.selectedRawId ? "is-selected" : "") + '" data-select-raw="' + escapeHtml(f.rawId) + '">' +
          '<td class="mono">' + rowButton(f.rawId, f.rawId, f.rawId === state.selectedRawId) + "</td>" +
          "<td>" + escapeHtml(f.subjectName) + "</td>" +
          "<td>" + escapeHtml(f.deptName) + "</td>" +
          "<td>" + sizeText + "</td>" +
          '<td class="mono">' + escapeHtml(f.checksumTail) + "</td>" +
          "<td>" + statusCell + (sourceTag ? " " + sourceTag : "") + "</td>" +
        "</tr>"
      );
    }).join("");

    var endNum = Math.min(startIdx + PAGE_SIZE, filtered.length);
    byId("raw-pagination").innerHTML =
      '<span>当前显示第 <span class="mono">' + (startIdx + 1) + "–" + endNum + '</span> 份，共 <span class="mono">' + filtered.length + "</span> 份原始文件</span>" +
      '<div class="pagination-actions">' +
        '<button type="button" class="btn btn-sm" id="btn-raw-prev" ' + (state.rawPage <= 1 ? "disabled" : "") + ">上一页</button>" +
        '<span class="mono">' + state.rawPage + " / " + totalPages + "</span>" +
        '<button type="button" class="btn btn-sm" id="btn-raw-next" ' + (state.rawPage >= totalPages ? "disabled" : "") + ">下一页</button>" +
      "</div>";

    if (selected) {
      renderRawDetailPane(selected);
    } else {
      byId("raw-detail-pane").innerHTML = "";
      syncDetailPane("raw", false);
    }
  }

  function renderRawDetailPane(rawFile) {
    var isPending = rawFile.status === "reupload_pending";
    var available = rawAvailable(rawFile);
    var downloading = inFlightRawDownloads.has(rawFile.rawId);
    var expLines = splitChecksumTwoLines(rawFile.expectedChecksum);
    var verified = Boolean(available && rawFile.receivedChecksum && rawFile.expectedChecksum && rawFile.receivedChecksum === rawFile.expectedChecksum);
    var recLines = verified
      ? splitChecksumTwoLines(rawFile.receivedChecksum)
      : { line1: available ? "下载时校验实际字节" : "暂无可核验原件", line2: "" };
    var verifyBadge = verified
      ? '<span class="status-badge is-normal"><span class="dot-qingdai"></span>一致</span>'
      : isPending
        ? '<span class="status-badge is-attention"><span class="dot-cinnabar"></span>待重传</span>'
        : '<span class="status-badge is-muted">未核验</span>';
    var volumeDesc = archiveVolumes(rawFile);
    var watermarkTag = sourceWatermarkTag(rawFile, false);

    byId("raw-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title mono">' + escapeHtml(rawFile.rawId) + "</h3>" +
            '<p class="detail-subtitle">' + escapeHtml(rawFile.subjectName) + "（" + escapeHtml(rawFile.gender) + ' <span class="mono">' + ageLabel(rawFile.age) + "</span>） / " + escapeHtml(rawFile.deptName) + "</p>" +
          "</div>" +
          '<div class="detail-head-actions">' +
            (rawFile.reportId
              ? '<button type="button" class="btn btn-sm btn-soft" data-jump-report="' + escapeHtml(rawFile.reportId) + '">查看报告</button>'
              : "") +
            detailCloseButton("raw") +
          "</div>" +
        "</div>" +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">采集设备与来源</div>' +
            '<div class="kv-val"><span class="mono">' + escapeHtml(rawFile.deviceId) + "</span> / " + escapeHtml(rawFile.operator) +
              (watermarkTag ? " " + watermarkTag : "") +
            "</div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">上传登记时间</div>' +
            '<div class="kv-val mono">' + escapeHtml(rawFile.collectedAt) + "</div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">归档体积明细</div>' +
            '<div class="kv-val">' + escapeHtml(volumeDesc) + "</div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">四通道采样</div>' +
            '<div class="tag-row" title="' + escapeHtml("微秒单时钟域。" + rawFile.note) + '">' +
              '<span class="mini-tag">喉部 200Hz</span>' +
              '<span class="mini-tag">声音 8kHz</span>' +
              '<span class="mini-tag">肌电 1kHz</span>' +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<div class="detail-section-head">' +
          '<h4 class="detail-section-title">校验码核对</h4>' +
          verifyBadge +
        "</div>" +

        '<div class="checksum-box">' +
          '<div class="checksum-box-label">上位机声明 · SHA-256</div>' +
          '<div class="checksum-lines mono">' +
            '<span class="checksum-line">' + escapeHtml(expLines.line1) + "</span>" +
            '<span class="checksum-line">' + escapeHtml(expLines.line2) + "</span>" +
          "</div>" +
        "</div>" +

        '<div class="checksum-box">' +
          '<div class="checksum-box-label">云端落盘 · SHA-256</div>' +
          '<div class="checksum-lines ' + (isPending ? "" : "mono") + '">' +
            '<span class="checksum-line">' + escapeHtml(recLines.line1) + "</span>" +
            '<span class="checksum-line">' + escapeHtml(recLines.line2) + "</span>" +
          "</div>" +
        "</div>" +

        '<div style="margin-top: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">' +
          '<span class="cell-muted">' + (available ? "通过管理员身份下载已校验原件" : "当前不可下载原件") + "</span>" +
          '<button type="button" class="btn btn-primary" id="btn-download-raw" data-raw-id="' + escapeHtml(rawFile.rawId) + '" ' + ((available && !downloading) ? "" : "disabled") + ">" + (downloading ? "正在下载校验…" : "下载原始波形") + "</button>" +
        "</div>" +
      "</div>";
    syncDetailPane("raw", true);
  }

  /* 栏目 5：成员与记录渲染 */
  function getFilteredLogs() {
    var kw = state.logSearch.trim().toLowerCase();
    return state.operationLogs.filter(function (log) {
      if (state.selectedDeptId !== "all" && log.deptId && log.deptId !== state.selectedDeptId) {
        return false;
      }
      if (!kw) return true;
      var hay = [
        log.time,
        log.operator,
        log.role,
        log.deptName,
        log.actionType,
        log.detail,
        humanizeLogDetail(log.detail)
      ].join(" ").toLowerCase();
      return hay.indexOf(kw) !== -1;
    });
  }

  function renderMembersAndLogs() {
    var scopedMembers = getDeptScopedMembers();
    var wechatCount = getDeptScopedWechatCount();

    byId("member-summary-sub").innerHTML =
      '当前范围共 <span class="mono">' + scopedMembers.length + '</span> 位医护及管理人员，在档受试者 <span class="mono">' + wechatCount + "</span> 位";
    byId("seg-btn-roster").innerHTML = '科室成员名册 <span class="mono">' + scopedMembers.length + "</span>";

    var roleSegBtns = document.querySelectorAll("#member-view-segs .seg-btn");
    roleSegBtns.forEach(function (btn) {
      var tab = btn.getAttribute("data-member-tab");
      var active = tab === state.memberSubTab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    byId("member-roles-wrap").hidden = state.memberSubTab !== "roles";
    byId("member-roster-wrap").hidden = state.memberSubTab !== "roster";

    var adminCount = scopedMembers.filter(function (m) { return m.rawRole === "admin"; }).length;
    var clinicianCount = scopedMembers.filter(function (m) {
      return m.rawRole === "doctor" || m.rawRole === "slp";
    }).length;
    var nurseCount = scopedMembers.filter(function (m) { return m.rawRole === "nurse"; }).length;

    var dynamicCountHtml = {
      admin: '<span class="mono">' + adminCount + "</span> 位",
      clinician: '<span class="mono">' + clinicianCount + "</span> 位",
      nurse: '<span class="mono">' + nurseCount + "</span> 位",
      patient: '<span class="mono">' + wechatCount + "</span> 位（只读受试者）"
    };

    function formatContactHtml(raw) {
      var safe = escapeHtml(maskPhone(raw));
      return safe.replace(/[0-9][0-9* /+-]*[0-9]/g, function (m) {
        return '<span class="mono">' + m + "</span>";
      });
    }

    byId("role-boundary-tbody").innerHTML = ROLE_BOUNDARIES.map(function (rb) {
      return (
        "<tr>" +
          "<td><strong>" + escapeHtml(rb.role) + "</strong></td>" +
          "<td>" + (dynamicCountHtml[rb.roleKey] || "—") + "</td>" +
          "<td>" + tagListHtml(rb.allowedTags || []) + "</td>" +
          '<td class="cell-secondary">' + tagListHtml(rb.boundaryTags || [], true) + "</td>" +
        "</tr>"
      );
    }).join("");

    if (scopedMembers.length === 0) {
      byId("member-roster-tbody").innerHTML =
        '<tr><td colspan="7" class="empty-state">当前筛选条件下暂无成员记录</td></tr>';
    } else {
      byId("member-roster-tbody").innerHTML = scopedMembers.map(function (m) {
        return (
          '<tr tabindex="-1" data-select-member="' + escapeHtml(m.id) + '">' +
            '<td class="mono">' + escapeHtml(m.id) + "</td>" +
            "<td><strong>" + escapeHtml(m.name) + "</strong></td>" +
            "<td>" + escapeHtml(m.deptName) + "</td>" +
            "<td>" + escapeHtml(m.role) + "</td>" +
            '<td class="cell-secondary">' + formatContactHtml(m.contact) + "</td>" +
            '<td class="mono cell-secondary">' + escapeHtml(m.joinedAt) + "</td>" +
            '<td><span class="status-inline"><span class="dot-qingdai"></span>' + escapeHtml(m.status) + "</span></td>" +
          "</tr>"
        );
      }).join("");
    }

    var logs = getFilteredLogs();
    if (logs.length === 0) {
      byId("log-tbody").innerHTML =
        '<tr><td colspan="5" class="empty-state">未找到匹配该关键词的操作记录</td></tr>';
      return;
    }

    byId("log-tbody").innerHTML = logs.map(function (log) {
      var detailText = maskPhone(log.detail);
      var isAlertLog = detailText.indexOf("中断") !== -1 ||
        detailText.indexOf("缺失") !== -1 ||
        detailText.indexOf("解除了采集设备") !== -1;
      return (
        "<tr>" +
          '<td class="mono cell-secondary">' + escapeHtml(log.time) + "</td>" +
          "<td><strong>" + escapeHtml(log.operator) + '</strong><span class="cell-muted">（' + escapeHtml(log.role) + "）</span></td>" +
          "<td>" + escapeHtml(log.deptName) + "</td>" +
          '<td title="' + escapeHtml([log.rawAction, log.rawStatus].filter(Boolean).join(" · ")) + '">' +
            '<span class="status-inline">' +
              (isAlertLog ? '<span class="dot-cinnabar"></span>' : '<span class="dot-qingdai"></span>') +
              escapeHtml(log.actionType) +
            "</span>" +
          "</td>" +
          "<td>" + formatLogDetail(detailText) + "</td>" +
        "</tr>"
      );
    }).join("");
  }

  function renderCurrentView(options) {
    if (state.currentView === "overview") renderOverview();
    else if (state.currentView === "devices") renderDevices(options);
    else if (state.currentView === "reports") renderReports();
    else if (state.currentView === "raw") renderRawFiles();
    else if (state.currentView === "members") renderMembersAndLogs();
  }

  function renderAll(options) {
    renderSidebarAndHeader();
    if (!isAuthed()) {
      clearLiveDom();
      return;
    }
    renderCurrentView(options);
  }

  /* 弹窗开关辅助（含 .app-shell inert 与焦点管理） */
  var modalReturnFocus = null;
  var FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function focusableIn(el) {
    return Array.prototype.filter.call(el.querySelectorAll(FOCUSABLE), function (node) {
      return node.offsetParent !== null;
    });
  }

  function setShellInert(flag) {
    var shell = document.querySelector(".app-shell");
    if (!shell) return;
    if (flag) shell.setAttribute("inert", "");
    else shell.removeAttribute("inert");
  }

  function openModal(modalId) {
    var el = byId(modalId);
    if (!el) return;
    modalReturnFocus = document.activeElement;
    el.classList.add("is-open");
    el.setAttribute("aria-hidden", "false");
    setShellInert(true);
    var form = el.querySelector("form");
    if (form) form.setAttribute("data-dirty", "false");
    var target = el.querySelector("[data-autofocus]") ||
      el.querySelector(".modal-body input:not([disabled]), .modal-body select:not([disabled]), .modal-body textarea:not([disabled])");
    var dialog = el.querySelector(".modal-dialog");
    if (target) target.focus();
    else if (dialog) {
      if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
      dialog.focus();
    }
    if (dialog) dialog.scrollTop = 0;
  }

  function closeModal(modalId) {
    var el = byId(modalId);
    if (!el) return;
    el.classList.remove("is-open");
    el.setAttribute("aria-hidden", "true");
    if (!openModalEl()) setShellInert(false);
    if (modalReturnFocus && typeof modalReturnFocus.focus === "function" && document.body.contains(modalReturnFocus)) {
      modalReturnFocus.focus();
    }
    modalReturnFocus = null;
  }

  function openModalEl() {
    return document.querySelector(".modal-backdrop.is-open");
  }

  function canDismissModal(el) {
    var form = el.querySelector("form");
    if (!form || form.getAttribute("data-dirty") !== "true") return true;
    return window.confirm("表单中已填写的内容尚未提交，确定要关闭吗？");
  }

  function populateDeptSelects() {
    var html = state.departments.map(function (d) {
      return '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(d.name) + "</option>";
    }).join("");
    var devSelect = byId("new-device-dept");
    var memSelect = byId("new-member-dept");
    if (devSelect) devSelect.innerHTML = html;
    if (memSelect) memSelect.innerHTML = html;
  }

  function jumpToReport(reportId) {
    var target = state.reports.filter(function (r) { return r.reportId === reportId; })[0];
    if (!target) return;

    if (state.selectedDeptId !== "all" && state.selectedDeptId !== target.deptId) {
      state.selectedDeptId = "all";
    }
    state.currentView = "reports";
    state.reportDetailOpen = true;
    state.reportStatusFilter = "all";
    state.reportSearch = "";
    var searchEl = byId("report-search-input");
    if (searchEl) searchEl.value = "";

    state.selectedReportId = target.reportId;
    var filtered = getFilteredReports();
    var idx = 0;
    var i;
    for (i = 0; i < filtered.length; i += 1) {
      if (filtered[i].reportId === target.reportId) {
        idx = i;
        break;
      }
    }
    state.reportPage = Math.floor(idx / PAGE_SIZE) + 1;
    renderAll();
    focusRecord("report", target.reportId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function jumpToRawFile(rawId) {
    var target = state.rawFiles.filter(function (f) { return f.rawId === rawId; })[0];
    if (!target) return;

    if (state.selectedDeptId !== "all" && state.selectedDeptId !== target.deptId) {
      state.selectedDeptId = "all";
    }
    state.currentView = "raw";
    state.rawDetailOpen = true;
    state.rawStatusFilter = "all";
    state.rawSearch = "";
    var searchEl = byId("raw-search-input");
    if (searchEl) searchEl.value = "";

    state.selectedRawId = target.rawId;
    var filtered = getFilteredRawFiles();
    var idx = 0;
    var i;
    for (i = 0; i < filtered.length; i += 1) {
      if (filtered[i].rawId === target.rawId) {
        idx = i;
        break;
      }
    }
    state.rawPage = Math.floor(idx / PAGE_SIZE) + 1;
    renderAll();
    focusRecord("raw", target.rawId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function buildTrend14d(reports, departments) {
    function shiftDateKey(dateKey, offsetDays) {
      var parts = dateKey.split("-");
      var date = new Date(Date.UTC(
        Number(parts[0]),
        Number(parts[1]) - 1,
        Number(parts[2]) + offsetDays,
        12
      ));
      return date.getUTCFullYear() + "-" +
        String(date.getUTCMonth() + 1).padStart(2, "0") + "-" +
        String(date.getUTCDate()).padStart(2, "0");
    }

    var maxDateKey = beijingDateKey(new Date());
    reports.forEach(function (r) {
      var datePart = String(r.collectedAt || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(datePart) && datePart > maxDateKey) {
        maxDateKey = datePart;
      }
    });

    var bucketByDay = Object.create(null);
    var days = [];
    for (var offset = 13; offset >= 0; offset -= 1) {
      var fullDate = shiftDateKey(maxDateKey, -offset);
      var mm = fullDate.slice(5, 7);
      var dd = fullDate.slice(8, 10);
      var byDept = Object.create(null);
      departments.forEach(function (dept) { byDept[dept.id] = 0; });
      var entry = { fullDate: fullDate, date: mm + "-" + dd, byDept: byDept };
      bucketByDay[fullDate] = entry;
      days.push(entry);
    }

    reports.forEach(function (r) {
      var datePart = String(r.collectedAt || "").slice(0, 10);
      var target = bucketByDay[datePart];
      if (target && r.deptId) {
        target.byDept[r.deptId] = (target.byDept[r.deptId] || 0) + 1;
      }
    });
    return days;
  }

  function applyLivePayload(payload) {
    if (!payload || typeof payload !== "object") return false;
    var root = payload.data && typeof payload.data === "object" ? payload.data : payload;

    var departments = (Array.isArray(root.departments) ? root.departments : []).map(function (d) {
      var id = String(d.id || d.orgCode || "");
      return {
        id: id,
        orgId: d.orgId ?? null,
        orgCode: String(d.orgCode || id),
        name: String(d.name || "未命名协作机构"),
        shortName: String(d.shortName || d.name || "未命名协作机构"),
        orgType: d.orgType || "clinical",
        leadName: d.leadName || "科室管理员",
        status: d.status || "active",
        deviceTotal: Number(d.deviceTotal || 0),
        deviceActive: Number(d.deviceActive || 0),
        deviceIdle: Number(d.deviceIdle || 0),
        deviceDisabled: Number(d.deviceDisabled || 0),
        reportCount: Number(d.reportCount || 0),
        normalCount: Number(d.normalCount || 0),
        attentionCount: Number(d.attentionCount || 0),
        rawStorageGB: Number(d.rawStorageGB || 0),
        rawStorageMB: Number(d.rawStorageMB || 0),
        pendingReuploadCount: Number(d.pendingReuploadCount || 0),
        powerCutMarkCount: Number(d.powerCutMarkCount || 0),
        memberCount: Number(d.memberCount || 0),
        patientCount: Number(d.patientCount ?? d.wechatUserCount ?? 0),
        wechatUserCount: Number(d.patientCount ?? d.wechatUserCount ?? 0)
      };
    });

    var incomingRaw = Array.isArray(root.raw_files) ? root.raw_files : [];
    var rawByCode = Object.create(null);
    incomingRaw.forEach(function (rf) {
      if (rf && rf.fileCode) rawByCode[String(rf.fileCode)] = rf;
    });

    var rawReportsInput = Array.isArray(root.reports)
      ? root.reports
      : (Array.isArray(root.recent_reports) ? root.recent_reports : []);
    var reportByRawId = Object.create(null);
    rawReportsInput.forEach(function (r) {
      if (r && r.rawId) reportByRawId[String(r.rawId)] = r;
    });

    var reports = rawReportsInput.map(function (item) {
      var rf = item.rawId ? rawByCode[String(item.rawId)] : null;
      var sizeBytes = rf && typeof rf.sizeBytes === "number"
        ? rf.sizeBytes
        : (typeof item.sizeBytes === "number" ? item.sizeBytes : null);
      var rawSizeMB = item.rawSizeMB ?? item.raw_size_mb ?? (rf ? rf.sizeMB : null);
      var checksum = item.checksum || (rf ? rf.checksum : null) || null;
      return {
        reportId: String(item.reportId || item.id || ""),
        sessionId: item.sessionId ?? null,
        rawId: item.rawId ? String(item.rawId) : null,
        rawFileName: item.rawFileName || (rf ? rf.fileName : null) || null,
        rawFileAvailable: Boolean(item.rawFileAvailable),
        downloadUrl: item.downloadUrl || (rf ? rf.downloadUrl : null) || null,
        subjectName: item.subjectName || item.subject_name || "未登记",
        patientCode: item.patientCode || null,
        gender: item.gender || "—",
        age: item.age ?? null,
        collectedAt: formatBeijingTimestamp(item.collectedAt || item.collected_at || "—"),
        deptId: item.deptId || item.dept_id || "",
        deptName: item.deptName || item.dept_name || "未归属科室",
        deviceId: item.deviceId || item.device_id || "—",
        operator: item.operator || "—",
        algoVersion: item.algoVersion || null,
        mealLabel: item.mealLabel || null,
        swallowCount: item.swallowCount ?? item.swallow_count ?? null,
        avgDurationSec: item.avgDurationSec ?? item.avg_duration_s ?? null,
        maxDurationSec: item.maxDurationSec ?? item.max_duration_s ?? null,
        muscleResponseSec: item.muscleResponseSec ?? item.muscle_response_s ?? null,
        residueSound: item.residueSound ?? item.residue_sound ?? null,
        smoothRatePct: item.smoothRatePct ?? null,
        swallowGrade: item.swallowGrade || null,
        safetyScore: item.safetyScore ?? null,
        status: item.status ?? null,
        syncStatus: item.syncStatus || "synced",
        isOffline: Boolean(item.isOffline),
        hasPowerCutMark: Boolean(item.hasPowerCutMark ?? item.has_power_cut_mark),
        sizeBytes: sizeBytes,
        rawSizeMB: rawSizeMB,
        checksum: checksum,
        checksumTail: item.checksumTail || (checksum ? checksum.slice(-4) : null),
        summaryNote: item.summaryNote || item.summary_note || null,
        isSimulated: Boolean(item.isSimulated ?? item.is_simulated),
        dataOrigin: item.dataOrigin || item.data_origin || "",
        watermarkLabel: item.watermarkLabel || item.watermark_label || ""
      };
    }).filter(function (r) { return Boolean(r.reportId); });

    var rawFiles = incomingRaw.map(function (rf) {
      var code = String(rf.fileCode || "");
      var linkedRep = reportByRawId[code] || null;
      var syncStatus = rf.syncStatus || "synced";
      var hasDiskBytes = Boolean(rf.hasDiskBytes);
      var fileStatus = syncStatus !== "synced"
        ? "reupload_pending"
        : (hasDiskBytes ? "archived" : "unavailable");
      var checksum = rf.checksum || null;
      var noteText;
      if (fileStatus === "reupload_pending") {
        noteText = "SD 卡离线采集待上位机完整重传至云端。";
      } else if (rf.abnormalShutdown) {
        noteText = "含断电/分离标记，上位机已完成校验对齐并与云端 SHA-256 逐位核对一致。";
      } else if (rf.uploadSource === "sd_offline_import") {
        noteText = "SD 卡离线导入后由上位机校验上传，云端 64 位 SHA-256 核验完整。";
      } else {
        noteText = "四通道微秒同步连续采集，上位机与云端落盘 SHA-256 校验一致。";
      }

      return {
        fileId: rf.fileId ?? null,
        rawId: code,
        reportId: linkedRep ? linkedRep.reportId : "",
        fileName: rf.fileName || "",
        fileFormat: rf.fileFormat || "csv",
        subjectName: rf.subjectName || (linkedRep ? linkedRep.subjectName : "未关联受试者"),
        patientCode: rf.patientCode || (linkedRep ? linkedRep.patientCode : null),
        gender: linkedRep ? linkedRep.gender : "—",
        age: linkedRep ? linkedRep.age : null,
        collectedAt: formatBeijingTimestamp(rf.uploadedAt || (linkedRep ? linkedRep.collectedAt : "—")),
        deptId: rf.deptId || "",
        deptName: rf.deptName || "未归属科室",
        deviceId: rf.deviceSn || "—",
        operator: linkedRep ? linkedRep.operator : (rf.uploadSource === "sd_offline_import" ? "SD 离线导入" : "上位机在线上传"),
        sizeBytes: Number(rf.sizeBytes || 0),
        rawSizeMB: Number(rf.sizeMB || 0),
        expectedSizeMB: Number(rf.sizeMB || 0),
        status: fileStatus,
        syncStatus: syncStatus,
        hasPowerCutMark: Boolean(rf.abnormalShutdown),
        rawFileAvailable: hasDiskBytes && Boolean(checksum),
        checksum: checksum,
        expectedChecksum: checksum,
        receivedChecksum: (hasDiskBytes && rf.integrityVerified) ? checksum : null,
        checksumTail: rf.checksumTail || (checksum ? checksum.slice(-4) : "—"),
        downloadUrl: rf.downloadUrl || null,
        isSimulated: Boolean(rf.isSimulated ?? rf.is_simulated),
        dataOrigin: rf.dataOrigin || rf.data_origin || "",
        watermarkLabel: rf.watermarkLabel || rf.watermark_label || "",
        note: noteText
      };
    }).filter(function (f) { return Boolean(f.rawId); });

    var deptById = Object.create(null);
    departments.forEach(function (d) { deptById[d.id] = d; });

    var reportCountByDevice = Object.create(null);
    reports.forEach(function (r) {
      reportCountByDevice[r.deviceId] = (reportCountByDevice[r.deviceId] || 0) + 1;
    });

    var devices = (Array.isArray(root.devices) ? root.devices : []).map(function (d) {
      var devId = String(d.deviceSn || d.id || "");
      var deptObj = deptById[d.deptId];
      var impNote = d.maxImpedanceKohm != null ? ("最高接触阻抗 " + Number(d.maxImpedanceKohm).toFixed(1) + " kΩ") : "阻抗正常";
      var syncNote = d.pendingSyncCount > 0 ? ("，待传记录 " + d.pendingSyncCount + " 条") : "";
      var battNote = d.batteryPct != null ? ("电量 " + d.batteryPct + "% · ") : "";
      return {
        id: devId,
        organizationId: d.organizationId ?? (deptObj ? deptObj.orgId : null),
        deptId: d.deptId || "",
        deptName: d.deptName || "未归属科室",
        status: d.status || "idle",
        lifecycleStatus: d.lifecycleStatus || "",
        onlineStatus: d.onlineStatus || "",
        unbound: Boolean(d.unbound),
        station: d.lastWorkstationId || ((d.deptName || "科室") + " 上位机工位"),
        custodian: deptObj ? deptObj.leadName : "科室设备管理员",
        boundDate: d.lastHeartbeatAt ? formatBeijingTimestamp(d.lastHeartbeatAt).slice(0, 10) : "—",
        lastSyncAt: formatBeijingTimestamp(d.lastHeartbeatAt || "—"),
        firmware: d.firmwareVersion || "V1.0",
        transferMode: d.connectionMode === "sd_card" ? "SD 存储卡离线同步" : "USB 数据线与 SD 卡双模",
        sensorChannels: d.sensorChannels || "4通道（呼吸/音频/EMG×2）",
        uploadCount: reportCountByDevice[devId] || 0,
        subjectName: d.subjectName || null,
        patientCode: d.patientCode || null,
        bindings: Array.isArray(d.bindings) ? d.bindings : [],
        note: battNote + impNote + syncNote + "。"
      };
    }).filter(function (d) { return Boolean(d.id); });

    var staffRoles = { admin: true, doctor: true, slp: true, nurse: true, researcher: true };
    var members = (Array.isArray(root.members) ? root.members : [])
      .filter(function (u) { return Boolean(u && staffRoles[u.role]); })
      .map(function (u) {
        return {
          id: u.badgeNo && u.badgeNo !== "—" ? String(u.badgeNo) : ("USR-" + u.id),
          name: u.displayName || u.username || "未命名",
          rawRole: u.role,
          role: ROLE_LABELS[u.role] || u.role,
          deptId: u.deptId || "",
          deptName: u.deptName || "未归属科室",
          contact: (u.username ? "账号 " + u.username + " / " : "") + (maskPhone(u.phoneMasked) || "—"),
          joinedAt: u.badgeVerified ? "已核验" : "待核验",
          status: u.badgeVerified ? "正常在岗" : "待核验"
        };
      });

    var rawLogs = Array.isArray(root.operation_logs)
      ? root.operation_logs
      : (Array.isArray(root.operationLogs) ? root.operationLogs : []);
    var operationLogs = rawLogs.map(function (lg, idx) {
      return {
        id: String(lg.id || ("LOG-" + idx)),
        time: formatBeijingTimestamp(lg.time || lg.created_at || "—"),
        operator: String(lg.operator || "系统"),
        role: String(lg.role || "平台成员"),
        deptId: String(lg.deptId || lg.dept_id || ""),
        deptName: String(lg.deptName || lg.dept_name || "平台中心"),
        actionType: String(lg.actionType || lg.action_type || "操作"),
        rawAction: String(lg.rawAction || lg.action || ""),
        rawStatus: String(lg.rawStatus || lg.status || ""),
        detail: maskPhone(String(lg.detail || ""))
      };
    });

    state.departments = departments;
    state.devices = devices;
    state.reports = reports;
    state.rawFiles = rawFiles;
    state.members = members;
    state.operationLogs = operationLogs;
    state.uploadTrend14d = buildTrend14d(reports, departments);

    if (state.selectedDeviceId && !devices.some(function (d) { return d.id === state.selectedDeviceId; })) {
      state.selectedDeviceId = "";
      state.deviceDetailOpen = false;
      isDeviceDetailDirty = false;
    }
    if (state.selectedReportId && !reports.some(function (r) { return r.reportId === state.selectedReportId; })) {
      state.selectedReportId = "";
      state.reportDetailOpen = false;
    }
    if (state.selectedRawId && !rawFiles.some(function (f) { return f.rawId === state.selectedRawId; })) {
      state.selectedRawId = "";
      state.rawDetailOpen = false;
    }

    populateDeptSelects();
    renderAll();
    return true;
  }

  /* 身份认证与请求生命周期管理 */
  var identityGeneration = 0;
  var identityRequest = null;
  var downloadRequests = new Set();

  function readAuth() {
    try {
      return JSON.parse(window.sessionStorage.getItem(AUTH_KEY) || "null");
    } catch (err) {
      return null;
    }
  }

  function writeAuth(auth) {
    try {
      if (auth) window.sessionStorage.setItem(AUTH_KEY, JSON.stringify(auth));
      else window.sessionStorage.removeItem(AUTH_KEY);
    } catch (err) {
      /* ignore */
    }
    state.auth = auth;
    renderIdentity();
  }

  function renderIdentity() {
    var textEl = byId("identity-text");
    var actionBtn = byId("btn-identity-action");
    if (!textEl || !actionBtn) return;
    if (isAuthed()) {
      var user = state.auth.user;
      var org = user.hospital_name ? " · " + user.hospital_name : "";
      var roleText = user.role === "admin" ? "" : "（" + (ROLE_LABELS[user.role] || user.role) + "）";
      textEl.textContent = user.display_name + roleText + org;
      actionBtn.textContent = "退出";
    } else {
      textEl.textContent = "未登录";
      actionBtn.textContent = "登录";
    }
  }

  function setInlineError(elId, msg) {
    var errEl = byId(elId);
    if (!errEl) return;
    errEl.textContent = msg || "";
    errEl.hidden = !msg;
  }

  function openAdminLoginModal() {
    setInlineError("admin-login-error", "");
    var pwInput = byId("admin-login-password");
    if (pwInput) pwInput.value = "";
    openModal("modal-admin-login");
  }

  function resetIdentity(syncMessage) {
    identityGeneration += 1;
    isDeviceDetailDirty = false;
    inFlightRawDownloads.clear();
    downloadRequests.forEach(function (controller) { controller.abort(); });
    downloadRequests.clear();
    if (identityRequest) identityRequest.abort();
    identityRequest = null;
    var keepSidebarCollapsed = state.sidebarCollapsed;
    state = initialState();
    state.sidebarCollapsed = keepSidebarCollapsed;
    applySidebarCollapsed(keepSidebarCollapsed);
    writeAuth(null);
    hideToast();
    modalReturnFocus = null;
    document.querySelectorAll(".modal-backdrop.is-open").forEach(function (modal) {
      closeModal(modal.id);
    });
    setShellInert(false);
    document.querySelectorAll(".modal-backdrop form").forEach(function (form) {
      form.reset();
      form.removeAttribute("data-dirty");
    });
    setInlineError("admin-login-error", "");
    setInlineError("add-device-error", "");
    setInlineError("add-member-error", "");
    byId("report-preview-body").replaceChildren();
    byId("unbind-confirm-desc").textContent = "";
    ["device", "report", "raw", "log"].forEach(function (view) {
      var input = byId(view + "-search-input");
      if (input) input.value = "";
    });
    byId("sync-status-text").textContent = syncMessage;
    populateDeptSelects();
    renderAll();
    var btnAction = byId("btn-identity-action");
    if (btnAction) btnAction.focus();
  }

  function startIdentityRequest() {
    if (identityRequest) identityRequest.abort();
    identityRequest = new AbortController();
    return identityRequest;
  }

  async function submitAdminLogin(username, password) {
    if (typeof window.fetch !== "function") return;
    var submitBtn = byId("btn-submit-admin-login");
    var generation = ++identityGeneration;
    var controller = startIdentityRequest();
    setInlineError("admin-login-error", "");
    if (submitBtn) submitBtn.disabled = true;

    try {
      var response = await window.fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          password: password,
          accept_consent: true
        }),
        signal: controller.signal
      });
      var rawText = await response.text();
      var body = null;
      try { body = rawText ? JSON.parse(rawText) : {}; } catch (err) { body = null; }
      if (generation !== identityGeneration || controller.signal.aborted) return;

      if (!response.ok) {
        setInlineError("admin-login-error", parseApiErrorMessage(response.status, body, rawText));
        return;
      }

      if (!body || !body.user || body.user.role !== "admin") {
        var actualRole = (body && body.user && (ROLE_LABELS[body.user.role] || body.user.role)) || "非管理员";
        setInlineError("admin-login-error", "当前账号为" + actualRole + "，数据中心仅限平台系统管理员访问；临床医护请前往 /console/。");
        return;
      }

      writeAuth({ token: body.access_token, user: body.user });
      var pwInput = byId("admin-login-password");
      if (pwInput) pwInput.value = "";
      closeModal("modal-admin-login");
      showToast("已以 " + body.user.display_name + " 身份登录，正在同步云端实时数据。");
      syncLiveBackend();
    } catch (error) {
      if (generation === identityGeneration && !controller.signal.aborted) {
        setInlineError("admin-login-error", "无法连接后端服务，请确认后端已启动。");
      }
    } finally {
      if (identityRequest === controller) identityRequest = null;
      if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
    }
  }

  async function syncLiveBackend(options) {
    var statusText = byId("sync-status-text");
    if (typeof window.fetch !== "function") return;
    if (!isAuthed()) {
      if (statusText) statusText.textContent = "等待管理员登录连接云端";
      return;
    }

    var silent = Boolean(options && options.silent);
    var generation = identityGeneration;
    var controller = startIdentityRequest();
    var timer = setTimeout(function () { controller.abort(); }, 10000);
    if (statusText && !silent) statusText.textContent = "正在同步云端实时数据…";

    try {
      var response = await window.fetch(LIVE_ENDPOINT, {
        headers: { Accept: "application/json", Authorization: "Bearer " + state.auth.token },
        cache: "no-store",
        signal: controller.signal
      });
      if (generation !== identityGeneration || identityRequest !== controller) return;
      if (response.status === 401) {
        resetIdentity("登录已失效，请重新登录");
        return;
      }
      if (!response.ok) {
        if (statusText) statusText.textContent = "云端数据同步失败（HTTP " + response.status + "）";
        if (!silent) showToast("云端数据同步失败（HTTP " + response.status + "），请稍后重试。", true);
        return;
      }
      var payload = await response.json();
      if (generation !== identityGeneration || controller.signal.aborted) return;
      if (applyLivePayload(payload)) {
        state.backendSynced = true;
        if (statusText) statusText.textContent = "已连接云端实时账本（只存不管算）";
      }
    } catch (error) {
      if (generation === identityGeneration && identityRequest === controller) {
        if (statusText) statusText.textContent = "云端同步超时或网络不可达";
        if (!silent) showToast("云端数据同步失败，请检查网络连接。", true);
      }
    } finally {
      clearTimeout(timer);
      if (identityRequest === controller) identityRequest = null;
    }
  }

  /* 绑定全局交互事件 */
  function bindEvents() {
    document.addEventListener("mousedown", function (e) {
      backdropMouseDownTarget = e.target;
    });

    var sidebarToggle = byId("btn-toggle-sidebar");
    if (sidebarToggle) {
      sidebarToggle.addEventListener("click", function () {
        sidebarPref = !state.sidebarCollapsed;
        writeSidebarPref(sidebarPref);
        applySidebarCollapsed(sidebarPref);
      });
    }

    var navList = byId("main-nav-list");
    if (navList) {
      navList.addEventListener("mouseover", function (e) {
        var btn = e.target.closest(".nav-btn");
        if (btn) showSidebarTooltip(btn);
      });
      navList.addEventListener("mouseout", function (e) {
        var btn = e.target.closest(".nav-btn");
        if (btn && !btn.contains(e.relatedTarget)) hideSidebarTooltip();
      });
      navList.addEventListener("focusin", function (e) {
        var btn = e.target.closest(".nav-btn");
        if (btn) showSidebarTooltip(btn);
      });
      navList.addEventListener("focusout", hideSidebarTooltip);
    }

    window.addEventListener("resize", function () {
      if (sidebarPref === null) applySidebarCollapsed(window.innerWidth < SIDEBAR_BREAKPOINT);
      hideSidebarTooltip();
    });

    byId("main-nav-list").addEventListener("click", function (e) {
      if (!isAuthed()) return;
      var btn = e.target.closest(".nav-btn");
      if (!btn || btn.disabled) return;
      var view = btn.getAttribute("data-view");
      if (view && VIEW_TITLES[view]) {
        state.currentView = view;
        renderAll();
      }
    });

    byId("scope-dept-select").addEventListener("change", function (e) {
      setDeptScope(e.target.value);
    });

    var shareScopeChip = byId("overview-share-scope-chip");
    if (shareScopeChip) {
      shareScopeChip.addEventListener("click", function (e) {
        var clearBtn = e.target.closest("[data-clear-dept-scope]");
        if (!clearBtn) return;
        setDeptScope("all", { focusSelect: true });
      });
    }

    byId("btn-close-toast").addEventListener("click", hideToast);

    byId("btn-identity-action").addEventListener("click", function () {
      if (isAuthed()) {
        resetIdentity("已退出登录，等待管理员重新登录");
        showToast("已退出登录，当前界面已清空敏感数据。");
      } else {
        openAdminLoginModal();
      }
    });

    var gateLoginBtn = byId("btn-open-admin-login");
    if (gateLoginBtn) {
      gateLoginBtn.addEventListener("click", openAdminLoginModal);
    }

    byId("form-admin-login").addEventListener("submit", function (e) {
      e.preventDefault();
      var username = (byId("admin-login-username").value || "").trim();
      var password = byId("admin-login-password").value || "";
      if (!username || !password) {
        setInlineError("admin-login-error", "请输入账号与密码。");
        return;
      }
      submitAdminLogin(username, password);
    });

    byId("btn-open-guide").addEventListener("click", function () {
      openModal("modal-guide");
    });

    document.addEventListener("click", function (e) {
      var closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) {
        closeModal(closeBtn.getAttribute("data-close-modal"));
        return;
      }

      if (e.target.classList && e.target.classList.contains("modal-backdrop")) {
        if (backdropMouseDownTarget === e.target && canDismissModal(e.target)) {
          closeModal(e.target.id);
        }
        return;
      }

      var guideJump = e.target.closest("[data-guide-jump]");
      if (guideJump) {
        closeModal("modal-guide");
        if (!isAuthed()) {
          openAdminLoginModal();
          return;
        }
        if (state.reports[0]) {
          jumpToReport(state.reports[0].reportId);
        } else {
          state.currentView = "reports";
          renderAll();
        }
        return;
      }

      if (!isAuthed()) return;

      var closeDetailBtn = e.target.closest("[data-close-detail]");
      if (closeDetailBtn) {
        closeDetail(closeDetailBtn.getAttribute("data-close-detail"));
        return;
      }

      var detailToggleBtn = e.target.closest("[data-toggle-detail]");
      if (detailToggleBtn) {
        toggleDetail(detailToggleBtn.getAttribute("data-toggle-detail"));
        return;
      }

      var jumpRepBtn = e.target.closest("[data-jump-report]");
      if (jumpRepBtn) {
        jumpToReport(jumpRepBtn.getAttribute("data-jump-report"));
        return;
      }

      var jumpRawBtn = e.target.closest("[data-jump-raw]");
      if (jumpRawBtn && !jumpRawBtn.disabled) {
        jumpToRawFile(jumpRawBtn.getAttribute("data-jump-raw"));
        return;
      }

      var devSeg = e.target.closest("[data-dev-status]");
      if (devSeg) {
        state.deviceStatusFilter = devSeg.getAttribute("data-dev-status");
        isDeviceDetailDirty = false;
        renderDevices({ force: true });
        return;
      }

      var devRow = e.target.closest("[data-select-device]");
      if (devRow) {
        state.selectedDeviceId = devRow.getAttribute("data-select-device");
        state.deviceDetailOpen = true;
        isDeviceDetailDirty = false;
        renderDevices({ force: true });
        focusRecord("device", state.selectedDeviceId);
        return;
      }

      var unbindBtn = e.target.closest("#btn-trigger-unbind");
      if (unbindBtn) {
        var devId = unbindBtn.getAttribute("data-dev-id");
        var targetDev = state.devices.filter(function (d) { return d.id === devId; })[0];
        if (!targetDev) return;
        state.pendingUnbindDeviceId = devId;
        byId("unbind-confirm-desc").innerHTML =
          '即将解除采集设备 <strong class="mono">' + escapeHtml(targetDev.id) + "</strong> 与「<strong>" + escapeHtml(targetDev.deptName) + "</strong>（" + escapeHtml(targetDev.subjectName || "受试者") + "）」的当前绑定关系。";
        openModal("modal-unbind-confirm");
        return;
      }

      var rebindBtn = e.target.closest("#btn-rebind-device");
      if (rebindBtn && !rebindBtn.disabled) {
        var rbDevId = rebindBtn.getAttribute("data-dev-id");
        var rbDev = state.devices.filter(function (d) { return d.id === rbDevId; })[0];
        var selectEl = byId("rebind-dept-select");
        var stationEl = byId("rebind-station-input");
        if (rbDev && selectEl) {
          var chosenDept = getDeptById(selectEl.value) || state.departments[0];
          if (!chosenDept) return;
          var nextStation = stationEl ? stationEl.value.trim() : rbDev.station;
          rebindBtn.disabled = true;
          apiJson("/api/v1/admin/devices/" + encodeURIComponent(rbDev.id) + "/lifecycle", {
            method: "PATCH",
            body: {
              lifecycle_status: rbDev.lifecycleStatus || (rbDev.unbound ? "registered" : "bound"),
              organization_id: chosenDept.orgId,
              hospital_name: chosenDept.name,
              last_workstation_id: nextStation || rbDev.station,
              online_status: rbDev.lifecycleStatus === "retired" ? "offline" : (rbDev.onlineStatus || "offline")
            }
          }).then(function () {
            isDeviceDetailDirty = false;
            showToast("已保存，已记入操作记录。");
            return syncLiveBackend();
          }).catch(function (err) {
            showToast(err.message || "保存科室分配失败。", true);
          }).finally(function () {
            if (rebindBtn.isConnected) rebindBtn.disabled = false;
          });
        }
        return;
      }

      var repSeg = e.target.closest("[data-rep-status]");
      if (repSeg) {
        state.reportStatusFilter = repSeg.getAttribute("data-rep-status");
        state.reportPage = 1;
        renderReports();
        return;
      }

      var repRow = e.target.closest("[data-select-report]");
      if (repRow) {
        state.selectedReportId = repRow.getAttribute("data-select-report");
        state.reportDetailOpen = true;
        renderReports();
        focusRecord("report", state.selectedReportId);
        return;
      }

      if (e.target.closest("#btn-rep-prev")) {
        if (state.reportPage > 1) {
          state.reportPage -= 1;
          renderReports();
          focusRecord("report", state.selectedReportId);
        }
        return;
      }

      if (e.target.closest("#btn-rep-next")) {
        state.reportPage += 1;
        renderReports();
        focusRecord("report", state.selectedReportId);
        return;
      }

      var dlRepBtn = e.target.closest("#btn-download-report");
      if (dlRepBtn) {
        var dlRepId = dlRepBtn.getAttribute("data-rep-id");
        var repItem = state.reports.filter(function (r) { return r.reportId === dlRepId; })[0];
        if (repItem && dlRepId === state.selectedReportId) {
          triggerReportFileDownload(repItem);
          appendLocalExportLog(repItem.deptId, repItem.deptName, "下载评估摘要 " + repItem.reportId + "。");
          if (state.currentView === "members") renderMembersAndLogs();
          showToast("已开始下载评估摘要 " + repItem.reportId + "。");
        }
        return;
      }

      var openPreviewBtn = e.target.closest("#btn-open-report-preview");
      if (openPreviewBtn) {
        openReportPreviewModal(openPreviewBtn.getAttribute("data-rep-id"));
        return;
      }

      var rawSeg = e.target.closest("[data-raw-status]");
      if (rawSeg) {
        state.rawStatusFilter = rawSeg.getAttribute("data-raw-status");
        state.rawPage = 1;
        renderRawFiles();
        return;
      }

      var rawRow = e.target.closest("[data-select-raw]");
      if (rawRow) {
        state.selectedRawId = rawRow.getAttribute("data-select-raw");
        state.rawDetailOpen = true;
        renderRawFiles();
        focusRecord("raw", state.selectedRawId);
        return;
      }

      if (e.target.closest("#btn-raw-prev")) {
        if (state.rawPage > 1) {
          state.rawPage -= 1;
          renderRawFiles();
          focusRecord("raw", state.selectedRawId);
        }
        return;
      }

      if (e.target.closest("#btn-raw-next")) {
        state.rawPage += 1;
        renderRawFiles();
        focusRecord("raw", state.selectedRawId);
        return;
      }

      var dlRawBtn = e.target.closest("#btn-download-raw");
      if (dlRawBtn && !dlRawBtn.disabled) {
        var rawId = dlRawBtn.getAttribute("data-raw-id");
        var rawItem = state.rawFiles.filter(function (f) { return f.rawId === rawId; })[0];
        if (rawItem && rawId === state.selectedRawId) downloadRawFile(rawItem, dlRawBtn);
        return;
      }

      var memTabBtn = e.target.closest("[data-member-tab]");
      if (memTabBtn) {
        state.memberSubTab = memTabBtn.getAttribute("data-member-tab");
        renderMembersAndLogs();
      }
    });

    document.addEventListener("keydown", function (e) {
      var open = openModalEl();
      if (!open) {
        if (e.key === "Escape") {
          if (state.currentView === "devices" && state.deviceDetailOpen) {
            e.preventDefault();
            closeDetail("device");
          } else if (state.currentView === "reports" && state.reportDetailOpen) {
            e.preventDefault();
            closeDetail("report");
          } else if (state.currentView === "raw" && state.rawDetailOpen) {
            e.preventDefault();
            closeDetail("raw");
          }
        }
        return;
      }
      if (e.key === "Escape") {
        if (canDismissModal(open)) closeModal(open.id);
        return;
      }
      if (e.key === "Tab") {
        var items = focusableIn(open);
        if (!items.length) return;
        var first = items[0];
        var last = items[items.length - 1];
        if (!open.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    document.addEventListener("input", function (e) {
      var form = e.target.closest && e.target.closest(".modal-backdrop form");
      if (form) form.setAttribute("data-dirty", "true");
      if (e.target.closest && e.target.closest("#device-detail-pane")) {
        isDeviceDetailDirty = true;
      }
    });

    byId("device-search-input").addEventListener("input", function (e) {
      state.deviceSearch = e.target.value;
      isDeviceDetailDirty = false;
      renderDevices({ force: true });
    });

    byId("report-search-input").addEventListener("input", function (e) {
      state.reportSearch = e.target.value;
      state.reportPage = 1;
      renderReports();
    });

    byId("raw-search-input").addEventListener("input", function (e) {
      state.rawSearch = e.target.value;
      state.rawPage = 1;
      renderRawFiles();
    });

    byId("log-search-input").addEventListener("input", function (e) {
      state.logSearch = e.target.value;
      renderMembersAndLogs();
    });

    document.addEventListener("submit", function (e) {
      var bindingForm = e.target && e.target.closest && e.target.closest("form.binding-edit-form");
      if (bindingForm) {
        e.preventDefault();
        var bindingId = bindingForm.getAttribute("data-binding-id");
        var devId = bindingForm.getAttribute("data-dev-id");
        var submitBtn = bindingForm.querySelector('button[type="submit"]');
        var labelInput = bindingForm.querySelector('[name="relation_label"]');
        var medCheckbox = bindingForm.querySelector('[name="can_view_medical"]');
        var relLabel = labelInput ? labelInput.value.trim() : "";
        if (!relLabel || (submitBtn && submitBtn.disabled)) return;
        if (submitBtn) submitBtn.disabled = true;

        apiJson("/api/v1/admin/bindings/" + encodeURIComponent(bindingId), {
          method: "PATCH",
          body: {
            relation_label: relLabel,
            can_view_medical: Boolean(medCheckbox && medCheckbox.checked)
          }
        }).then(function () {
          isDeviceDetailDirty = false;
          showToast("已保存，已记入操作记录。");
          return syncLiveBackend();
        }).catch(function (err) {
          showToast(err.message || "授权修改失败。", true);
        }).finally(function () {
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
        });
      }
    });

    byId("btn-confirm-unbind").addEventListener("click", function () {
      var devId = state.pendingUnbindDeviceId;
      var confirmBtn = byId("btn-confirm-unbind");
      if (!devId || confirmBtn.disabled) {
        closeModal("modal-unbind-confirm");
        return;
      }
      confirmBtn.disabled = true;
      apiJson("/api/v1/devices/" + encodeURIComponent(devId) + "/unbind", {
        method: "POST"
      }).then(function () {
        closeModal("modal-unbind-confirm");
        state.pendingUnbindDeviceId = "";
        isDeviceDetailDirty = false;
        showToast("已解除设备 " + devId + " 的患者绑定并写入审计，历史报告完整保留。");
        return syncLiveBackend();
      }).catch(function (err) {
        closeModal("modal-unbind-confirm");
        showToast(err.message || "解除绑定失败。", true);
      }).finally(function () {
        confirmBtn.disabled = false;
      });
    });

    byId("btn-open-add-device").addEventListener("click", function () {
      populateDeptSelects();
      setInlineError("add-device-error", "");
      if (state.selectedDeptId !== "all") {
        byId("new-device-dept").value = state.selectedDeptId;
      }
      var nextNum = 1010 + state.devices.length;
      byId("new-device-id").value = "NS-" + nextNum;
      byId("new-device-station").value = "";
      openModal("modal-add-device");
    });

    byId("form-add-device").addEventListener("submit", function (e) {
      e.preventDefault();
      var submitBtn = byId("btn-submit-add-device");
      var newId = byId("new-device-id").value.trim().toUpperCase();
      var status = byId("new-device-status").value;
      var deptId = byId("new-device-dept").value;
      var station = byId("new-device-station").value.trim();
      var dept = getDeptById(deptId) || state.departments[0];
      if (!newId || !dept || (submitBtn && submitBtn.disabled)) return;

      setInlineError("add-device-error", "");
      if (submitBtn) submitBtn.disabled = true;

      apiJson("/api/v1/admin/devices/register", {
        method: "POST",
        body: {
          device_sn: newId,
          organization_id: dept.orgId,
          hospital_name: dept.name,
          last_workstation_id: station,
          online_status: status === "active" ? "online" : "offline"
        }
      }).then(function (res) {
        state.selectedDeviceId = res.device_sn || newId;
        state.deviceStatusFilter = "all";
        isDeviceDetailDirty = false;
        byId("form-add-device").removeAttribute("data-dirty");
        closeModal("modal-add-device");
        showToast("已永久登记设备 " + state.selectedDeviceId + " 并绑定至" + dept.name + "。");
        return syncLiveBackend();
      }).then(function () {
        focusRecord("device", state.selectedDeviceId, "btn-open-add-device");
      }).catch(function (err) {
        setInlineError("add-device-error", err.message || "设备登记失败，请核对输入。");
      }).finally(function () {
        if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
      });
    });

    byId("btn-export-reports").addEventListener("click", function () {
      var rowsToExport = getFilteredReports();
      var headers = [
        "报告编号",
        "受试者姓名",
        "性别",
        "年龄",
        "采集时间",
        "协作科室",
        "设备编号",
        "有效吞咽次数",
        "平均每次吞咽用时(秒)",
        "最慢单次吞咽用时(秒)",
        "喉部肌肉启动响应(秒)",
        "最高咽后残留水声",
        "上位机状态",
        "导入方式",
        "使用声明",
        "阈值口径",
        "原始波形编号",
        "原始波形体积(MB)",
        "64位校验码",
        "数据来源"
      ];
      var dataRows = rowsToExport.map(function (r) {
        return [
          r.reportId,
          r.subjectName,
          r.gender,
          ageLabel(r.age),
          r.collectedAt,
          r.deptName,
          r.deviceId,
          r.swallowCount,
          r.avgDurationSec,
          r.maxDurationSec,
          r.muscleResponseSec,
          r.residueSound,
          reportStatus(r.status),
          r.isOffline ? "SD卡离线导入" : "上位机在线上传",
          NON_DIAGNOSTIC,
          PROVISIONAL,
          rawLabel(r),
          r.rawSizeMB,
          rawAvailable(r) ? r.checksum : null,
          sourceExportLabel(r)
        ];
      });

      var scopeName = state.selectedDeptId === "all"
        ? "全部协作科室"
        : (getDeptById(state.selectedDeptId) || { name: "筛选科室" }).name;
      var filename = "咽安护评估报告台账_" + scopeName + "_" + rowsToExport.length + "份.csv";
      triggerCsvDownload(filename, headers, dataRows);

      var logDept = state.selectedDeptId === "all" ? state.departments[0] : getDeptById(state.selectedDeptId);
      if (logDept) {
        appendLocalExportLog(logDept.id, logDept.name, "导出了" + scopeName + "共 " + rowsToExport.length + " 份评估报告表格。");
        if (state.currentView === "members") renderMembersAndLogs();
      }
      showToast("已导出 " + rowsToExport.length + " 份评估报告表格（含 UTF-8 BOM）。");
    });

    byId("btn-print-report").addEventListener("click", function () {
      window.print();
    });

    byId("btn-open-add-member").addEventListener("click", function () {
      populateDeptSelects();
      setInlineError("add-member-error", "");
      if (state.selectedDeptId !== "all") {
        byId("new-member-dept").value = state.selectedDeptId;
      }
      byId("new-member-name").value = "";
      byId("new-member-username").value = "";
      byId("new-member-password").value = "";
      byId("new-member-badge").value = "";
      byId("new-member-phone").value = "";
      openModal("modal-add-member");
    });

    byId("new-member-role").addEventListener("change", function (e) {
      var roleVal = e.target.value;
      var hintEl = byId("new-member-boundary-hint");
      if (roleVal === "admin") {
        hintEl.textContent = "权限边界提示：平台系统管理员可管理科室、设备绑定与操作记录，但严禁改动任何评估指标数值，亦无任何云端重算功能。";
      } else if (roleVal === "doctor" || roleVal === "slp") {
        hintEl.textContent = "权限边界提示：医生与言语治疗师可复核本科室评估报告与波形事件、签发干预处方，跨机构数据严格隔离。";
      } else {
        hintEl.textContent = "权限边界提示：临床护士可负责本科室电极阻抗与 SD 离线同步巡检及床旁回访登记，不可签发临床诊断。";
      }
    });

    byId("form-add-member").addEventListener("submit", function (e) {
      e.preventDefault();
      var submitBtn = byId("btn-submit-add-member");
      var name = byId("new-member-name").value.trim();
      var role = byId("new-member-role").value;
      var deptId = byId("new-member-dept").value;
      var username = byId("new-member-username").value.trim();
      var password = byId("new-member-password").value;
      var badgeNo = byId("new-member-badge").value.trim();
      var phone = byId("new-member-phone").value.trim();
      var dept = getDeptById(deptId) || state.departments[0];
      if (!name || !username || !password || !dept || (submitBtn && submitBtn.disabled)) return;

      setInlineError("add-member-error", "");
      if (submitBtn) submitBtn.disabled = true;

      apiJson("/api/v1/admin/members", {
        method: "POST",
        body: {
          username: username,
          password: password,
          display_name: name,
          role: role,
          organization_id: dept.orgId,
          badge_no: badgeNo,
          phone: phone
        }
      }).then(function (res) {
        var createdUser = res.user || {};
        state.memberSubTab = "roster";
        byId("form-add-member").removeAttribute("data-dirty");
        closeModal("modal-add-member");
        showToast("已创建成员账号 " + (createdUser.display_name || name) + "（电话已自动脱敏）。");
        return syncLiveBackend();
      }).catch(function (err) {
        setInlineError("add-member-error", err.message || "成员创建失败，请检查账号与密码。");
      }).finally(function () {
        if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
      });
    });

    byId("btn-export-logs").addEventListener("click", function () {
      var logsToExport = getFilteredLogs();
      var headers = ["记录编号", "发生时间", "操作人员", "成员角色", "所属协作科室", "动作类型", "操作详情"];
      var rows = logsToExport.map(function (l) {
        return [l.id, l.time, l.operator, l.role, l.deptName, l.actionType, humanizeLogDetail(maskPhone(l.detail))];
      });
      var filename = "咽安护平台操作记录_" + logsToExport.length + "条.csv";
      triggerCsvDownload(filename, headers, rows);

      var logDept = state.selectedDeptId === "all" ? state.departments[0] : getDeptById(state.selectedDeptId);
      if (logDept) {
        appendLocalExportLog(logDept.id, logDept.name, "导出了平台操作记录表格共 " + logsToExport.length + " 条。");
        if (state.currentView === "members") renderMembersAndLogs();
      }
      showToast("已导出 " + logsToExport.length + " 条操作记录表格。");
    });
  }

  function init() {
    sidebarPref = readSidebarPref();
    applySidebarCollapsed(sidebarPref === null ? window.innerWidth < SIDEBAR_BREAKPOINT : sidebarPref);
    var cached = readAuth();
    if (cached && cached.token && cached.user && cached.user.role === "admin") {
      state.auth = cached;
    } else {
      writeAuth(null);
    }
    renderIdentity();
    renderGuideRoleBoundaries();
    populateDeptSelects();
    bindEvents();
    renderAll();
    syncLiveBackend();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
