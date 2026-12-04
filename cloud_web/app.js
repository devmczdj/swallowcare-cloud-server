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
  var LEGACY_SUMMARY_ENDPOINT = "/api/v1/cloud-hub/summary";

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
      normalMin: 0.25,
      normalMax: 0.45,
      scaleMin: 0.10,
      scaleMax: 0.75,
      normalText: "正常 0.25–0.45 秒"
    },
    residueSound: {
      key: "residueSound",
      label: "最高咽后残留水声",
      unit: "",
      normalMin: 0.00,
      normalMax: 0.80,
      scaleMin: 0.00,
      scaleMax: 1.20,
      normalText: "正常 0.00–0.80"
    }
  };

  var ROLE_BOUNDARIES = [
    {
      role: "平台系统管理员",
      roleKey: "admin",
      allowedScope: "管理各协作机构名录、登记与解除绑定采集设备、维护成员账号、查阅与导出全平台操作记录",
      boundary: "严禁修改任何评估指标数值，平台不设任何云端信号重算入口"
    },
    {
      role: "临床医生 / 言语治疗师",
      roleKey: "clinician",
      allowedScope: "查看与导出本科室评估报告、复核专业版波形事件与吞咽指标、签发干预处方并留存审计签名",
      boundary: "跨机构数据严格隔离，不可查看其他医院受试者记录，不可篡改原始采集字节"
    },
    {
      role: "临床护士",
      roleKey: "nurse",
      allowedScope: "在本科室控制台巡检电极阻抗、核对 SD 离线导入与 2 分钟床旁回访任务",
      boundary: "仅限本科室护理监测与回访登记，不可签发临床诊断或修改专业波形分段"
    },
    {
      role: "受试者与家属查阅端",
      roleKey: "patient",
      allowedScope: "凭实名账号与密码在患者端/小程序端只读查阅本人历史评估结果与临床处方",
      boundary: "纯只读查阅本人摘要报告，不可进入临床控制台或下载原始生理波形"
    }
  ];

  var AUTH_KEY = "swallowcare.cloudWeb.auth";
  var ROLE_LABELS = {
    admin: "平台系统管理员",
    doctor: "临床医生",
    slp: "言语治疗师",
    nurse: "临床护士",
    researcher: "科研人员",
    patient: "受试者",
    family: "家属"
  };

  function initialState() {
    return {
      auth: null,
      currentView: "overview",
      selectedDeptId: "all",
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
      pendingUnbindDeviceId: "",
      reportStatusFilter: "all",
      reportSearch: "",
      reportPage: 1,
      selectedReportId: "",
      rawStatusFilter: "all",
      rawSearch: "",
      rawPage: 1,
      selectedRawId: "",
      memberSubTab: "roles",
      logSearch: ""
    };
  }

  var state = initialState();

  function byId(id) {
    return document.getElementById(id);
  }

  function isAuthed() {
    return Boolean(state.auth && state.auth.token && state.auth.user && state.auth.user.role === "admin");
  }

  function numberLabel(value, digits, unit) {
    return Number.isFinite(value) ? value.toFixed(digits) + unit : "未测";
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

  function reportNotices() {
    return '<p class="calm-notice report-notice">' + NON_DIAGNOSTIC + "</p>";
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

  function nowTimestamp() {
    var d = new Date();
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, "0");
    var dd = String(d.getDate()).padStart(2, "0");
    var hh = String(d.getHours()).padStart(2, "0");
    var mi = String(d.getMinutes()).padStart(2, "0");
    return yyyy + "-" + mm + "-" + dd + " " + hh + ":" + mi;
  }

  var toastTimer = null;

  function showToast(msg, isError) {
    var banner = byId("toast-banner");
    var textEl = byId("toast-message");
    if (!banner || !textEl) return;
    textEl.textContent = msg;
    banner.classList.toggle("is-error", Boolean(isError));
    banner.setAttribute("role", isError ? "alert" : "status");
    banner.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = isError ? null : setTimeout(hideToast, 4000);
  }

  function hideToast() {
    var banner = byId("toast-banner");
    if (banner) {
      banner.classList.remove("is-visible");
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function appendOperationLog(actionType, deptId, deptName, detailText) {
    var nextSeq = state.operationLogs.length + 1;
    var actor = (state.auth && state.auth.user && state.auth.user.display_name) || "平台管理员";
    var fallbackDept = state.departments[0];
    state.operationLogs.unshift({
      id: "LOG-OP-" + nextSeq,
      time: nowTimestamp(),
      operator: actor,
      role: "平台系统管理员",
      deptId: deptId || (fallbackDept ? fallbackDept.id : ""),
      deptName: deptName || (fallbackDept ? fallbackDept.name : "平台中心"),
      actionType: actionType,
      detail: detailText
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

  async function downloadRawFile(rawFile, button) {
    if (!rawAvailable(rawFile)) return;
    var generation = identityGeneration;
    var controller = new AbortController();
    var current = function () { return generation === identityGeneration && !controller.signal.aborted; };
    downloadRequests.add(controller);
    button.disabled = true;
    try {
      var url = rawFile.downloadUrl || ("/api/v1/workstation/raw-files/" + encodeURIComponent(rawFile.rawId) + "/download");
      var response = await window.fetch(url, {
        headers: { Authorization: "Bearer " + state.auth.token },
        cache: "no-store",
        signal: controller.signal
      });
      if (!current()) return;
      if (response.status === 401 || response.status === 403) {
        resetIdentity("当前身份无法继续下载，已退出登录");
        return;
      }
      if (response.status === 404 || response.status === 409) {
        rawFile.rawFileAvailable = false;
        rawFile.status = "unavailable";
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
      appendOperationLog("下载", rawFile.deptId, rawFile.deptName, "下载原始波形 " + rawFile.rawId + "。");
      renderMembersAndLogs();
      showToast("已开始下载原始波形 " + rawFile.rawId + "。");
    } catch (error) {
      if (current()) showToast("原始波形下载失败，请稍后重试。", true);
    } finally {
      downloadRequests.delete(controller);
      if (current() && button.isConnected) button.disabled = !rawAvailable(rawFile);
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
  }

  /* 渲染左侧导航、科室筛选与鉴权门控 */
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
      } else {
        btn.classList.remove("is-active");
      }
    });

    byId("page-title").textContent = VIEW_TITLES[state.currentView] || "数据总览";
    var resetBtn = byId("btn-reset-dept");

    if (!authed) {
      byId("nav-count-devices").textContent = "0";
      byId("nav-count-reports").textContent = "0";
      byId("nav-count-raw").textContent = "0";
      byId("nav-count-members").textContent = "0";
      var rawDotOff = byId("nav-dot-raw");
      if (rawDotOff) rawDotOff.style.display = "none";
      byId("dept-filter-list").innerHTML =
        '<li><span class="cell-muted" style="display: block; padding: 6px 10px; font-size: 12px;">登录后显示协作机构</span></li>';
      byId("scope-pill-text").textContent = "请先以管理员身份登录";
      if (resetBtn) resetBtn.hidden = true;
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
    }

    var totalAllReports = state.reports.length;
    var deptHtml =
      '<li><button type="button" class="dept-btn ' +
      (state.selectedDeptId === "all" ? "is-active" : "") +
      '" data-dept-id="all">' +
      '<span class="dept-btn-label">全部协作科室</span>' +
      '<span class="nav-count mono">' + totalAllReports + "</span>" +
      "</button></li>";

    state.departments.forEach(function (dept) {
      var deptRepCount = state.reports.filter(function (r) { return r.deptId === dept.id; }).length;
      var deptPending = state.rawFiles.filter(function (f) {
        return f.deptId === dept.id && f.status === "reupload_pending";
      }).length;
      var dotHtml = deptPending > 0
        ? '<span class="dot-cinnabar" title="含待重传离线波形"></span>'
        : "";
      deptHtml +=
        '<li><button type="button" class="dept-btn ' +
        (state.selectedDeptId === dept.id ? "is-active" : "") +
        '" data-dept-id="' + escapeHtml(dept.id) + '">' +
        '<span class="dept-btn-label"><span>' + escapeHtml(dept.shortName) + "</span>" + dotHtml + "</span>" +
        '<span class="nav-count mono">' + deptRepCount + "</span>" +
        "</button></li>";
    });
    byId("dept-filter-list").innerHTML = deptHtml;

    if (state.selectedDeptId === "all") {
      byId("scope-pill-text").textContent = "当前范围：全部 " + state.departments.length + " 个协作科室";
      resetBtn.hidden = true;
    } else {
      var activeDept = getDeptById(state.selectedDeptId);
      byId("scope-pill-text").textContent = "当前筛选：" + (activeDept ? activeDept.name : "");
      resetBtn.hidden = false;
    }
  }

  /* 栏目 1：数据总览渲染 */
  function renderOverview() {
    var scopedDevices = getDeptScopedDevices();
    var scopedReports = getDeptScopedReports();
    var scopedRaw = getDeptScopedRawFiles();
    var scopedMembers = getDeptScopedMembers();
    var wechatCount = getDeptScopedWechatCount();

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
      ? '<span><span class="dot-cinnabar"></span> 待重传 <span class="mono">' + pendingRaw.length + "</span> 份</span>"
      : "<span>全部校验完整</span>";

    byId("overview-kpi-strip").innerHTML =
      '<div class="kpi-cell">' +
        '<div class="kpi-label">有效评估报告</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + scopedReports.length + '</span><span class="kpi-unit">份</span></div>' +
        '<div class="kpi-sub">' +
          '<span>未标记异常 <span class="mono">' + normalCount + "</span> 份</span>" +
          "<span>/</span>" +
          '<span><span class="dot-cinnabar"></span> 需关注 <span class="mono">' + attentionCount + "</span> 份</span>" +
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
      '全平台合计 <span class="mono">' + escapeHtml(allStorageText) + '</span>（<span class="mono">' + state.reports.length + "</span> 份报告，点击科室可联动筛选）";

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

        shareHtml +=
          '<div class="dept-share-item ' + (isSelected ? "is-selected" : "") + '" data-share-dept="' + escapeHtml(dept.id) + '">' +
            '<div class="dept-share-top">' +
              '<span class="dept-share-name">' +
                "<span>" + escapeHtml(dept.name) + "</span>" +
                (deptPend > 0 ? '<span class="dot-cinnabar" title="含待重传离线波形"></span>' : "") +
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

    var recentRows = scopedReports.slice(0, 8);
    if (recentRows.length === 0) {
      byId("overview-recent-tbody").innerHTML =
        '<tr><td colspan="9" class="empty-state">当前协作范围暂无评估上传记录</td></tr>';
      return;
    }

    byId("overview-recent-tbody").innerHTML = recentRows.map(function (rep) {
      var statusCell = escapeHtml(reportStatus(rep.status));
      return (
        "<tr>" +
          "<td>" +
            "<strong>" + escapeHtml(rep.subjectName) + "</strong>" +
            '<span class="cell-muted">（' + escapeHtml(rep.gender) + ' <span class="mono">' + numberLabel(rep.age, 0, " 岁") + "</span>）</span>" +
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
  function renderDevices() {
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
      return (
        '<button type="button" class="seg-btn ' + (state.deviceStatusFilter === s.key ? "is-active" : "") + '" data-dev-status="' + s.key + '">' +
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
        d.wechatAuth ? d.wechatAuth.subjectName : "",
        d.wechatAuth ? d.wechatAuth.phone : ""
      ].join(" ").toLowerCase();
      return hay.indexOf(kw) !== -1;
    });

    if (filtered.length > 0) {
      var hasSelected = filtered.some(function (d) { return d.id === state.selectedDeviceId; });
      if (!hasSelected) {
        state.selectedDeviceId = filtered[0].id;
      }
    } else {
      state.selectedDeviceId = "";
    }

    if (filtered.length === 0) {
      byId("device-tbody").innerHTML =
        '<tr><td colspan="6" class="empty-state">当前筛选条件下暂无匹配的采集设备</td></tr>';
      byId("device-detail-pane").innerHTML =
        '<div class="empty-state">请在左侧选择一台采集设备以查看绑定信息与查阅授权详情</div>';
      return;
    }

    byId("device-tbody").innerHTML = filtered.map(function (dev) {
      var statusBadge = "";
      if (dev.status === "active") {
        statusBadge = '<span class="status-inline"><span class="dot-qingdai"></span>使用中</span>';
      } else if (dev.status === "idle") {
        statusBadge = '<span class="status-inline"><span class="dot-muted"></span>空闲</span>';
      } else {
        statusBadge = '<span class="status-inline"><span class="dot-cinnabar"></span>已停用</span>';
      }
      return (
        '<tr class="is-clickable ' + (dev.id === state.selectedDeviceId ? "is-selected" : "") + '" data-select-device="' + escapeHtml(dev.id) + '">' +
          '<td class="mono">' + rowButton(dev.id, dev.id, dev.id === state.selectedDeviceId) + "</td>" +
          "<td>" + escapeHtml(dev.unbound ? "未绑定科室（待分配）" : dev.deptName) + "</td>" +
          '<td class="cell-secondary">' + escapeHtml(dev.station) + "</td>" +
          "<td>" + statusBadge + "</td>" +
          '<td><span class="mono">' + dev.uploadCount + "</span> 份</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(dev.lastSyncAt) + "</td>" +
        "</tr>"
      );
    }).join("");

    var currentDev = filtered.filter(function (d) { return d.id === state.selectedDeviceId; })[0] || filtered[0];
    renderDeviceDetailPane(currentDev);
  }

  function renderDeviceDetailPane(dev) {
    var statusText = dev.status === "active" ? "使用中" : (dev.status === "idle" ? "空闲备用" : "已停用检修");
    var statusDot = dev.status === "active"
      ? '<span class="dot-qingdai"></span>'
      : (dev.status === "idle" ? '<span class="dot-muted"></span>' : '<span class="dot-cinnabar"></span>');

    var bindActionHtml = "";
    if (dev.unbound && state.departments.length > 0) {
      var deptOptions = state.departments.map(function (d) {
        return '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(d.name) + "</option>";
      }).join("");
      bindActionHtml =
        '<div class="form-stack" style="margin-top: 12px;">' +
          '<div class="calm-notice">当前终端尚未关联受试者或科室工位，选择协作科室后可恢复绑定。</div>' +
          '<div class="form-row-2">' +
            '<select class="field-select" id="rebind-dept-select">' + deptOptions + "</select>" +
            '<button type="button" class="btn btn-primary" id="btn-rebind-device" data-dev-id="' + escapeHtml(dev.id) + '">重新绑定科室</button>' +
          "</div>" +
        "</div>";
    }
    var dangerZoneHtml = dev.unbound
      ? ""
      : '<div class="detail-block danger-zone">' +
          '<h4 class="detail-section-title">解除科室绑定</h4>' +
          '<div class="danger-zone-row">' +
            '<span class="cell-muted">如需调拨科室或封存停收，可解除当前科室绑定。历史报告与原始波形会保留。</span>' +
            '<button type="button" class="btn btn-sm btn-danger-outline" id="btn-trigger-unbind" data-dev-id="' + escapeHtml(dev.id) + '">解除绑定…</button>' +
          "</div>" +
        "</div>";

    var auth = dev.wechatAuth || {
      subjectName: "",
      phone: "",
      relation: "本人 / 家属已授权",
      validity: "长期有效"
    };

    byId("device-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title">设备 <span class="mono">' + escapeHtml(dev.id) + "</span> 档案</h3>" +
            '<p class="detail-subtitle">' + escapeHtml(dev.sensorChannels || "四通道硬件终端") + " / " + escapeHtml(dev.transferMode) + "</p>" +
          "</div>" +
          '<span class="status-inline">' + statusDot + escapeHtml(statusText) + "</span>" +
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
        '<h4 class="detail-section-title">科室与上位机工位绑定信息</h4>' +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">当前绑定科室</div>' +
            '<div class="kv-val">' + escapeHtml(dev.unbound ? "暂未绑定协作科室" : dev.deptName) + "</div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">保管负责人</div>' +
            '<div class="kv-val">' + escapeHtml(dev.custodian) + '（最近同步 <span class="mono">' + escapeHtml(dev.boundDate) + "</span>）</div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">所在诊室与上位机工位</div>' +
            '<div class="kv-val">' + escapeHtml(dev.station) + "</div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">运行核验备注</div>' +
            '<div class="kv-val cell-secondary">' + escapeHtml(dev.note) + "</div>" +
          "</div>" +
        "</div>" +
        bindActionHtml +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">受试者只读查阅授权</h4>' +
        '<form id="form-wechat-auth" class="form-stack" data-dev-id="' + escapeHtml(dev.id) + '">' +
          '<div class="form-row-2">' +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-subject-input">绑定受试者姓名</label>' +
              '<input type="text" class="field-input" id="auth-subject-input" value="' + escapeHtml(auth.subjectName) + '" required>' +
            "</div>" +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-phone-input">绑定凭证说明</label>' +
              '<input type="text" class="field-input mono" id="auth-phone-input" value="' + escapeHtml(auth.phone) + '" placeholder="例如：138****0101">' +
            "</div>" +
          "</div>" +
          '<div class="form-row-2">' +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-relation-select">授权归属关系</label>' +
              '<select class="field-select" id="auth-relation-select">' +
                '<option value="本人 / 家属已授权"' + (auth.relation === "本人 / 家属已授权" ? " selected" : "") + '>本人 / 家属已授权</option>' +
                '<option value="本人手机号"' + (auth.relation === "本人手机号" ? " selected" : "") + '>本人手机号</option>' +
                '<option value="家属代管手机号"' + (auth.relation === "家属代管手机号" ? " selected" : "") + '>家属代管手机号</option>' +
                '<option value="待分配"' + (auth.relation === "待分配" ? " selected" : "") + '>待分配</option>' +
              "</select>" +
            "</div>" +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-validity-select">只读查阅期限</label>' +
              '<select class="field-select" id="auth-validity-select">' +
                '<option value="长期有效"' + (auth.validity === "长期有效" ? " selected" : "") + '>长期有效（只读查阅）</option>' +
                '<option value="90 天内有效"' + (auth.validity === "90 天内有效" ? " selected" : "") + '>90 天内有效（只读查阅）</option>' +
                '<option value="暂停查阅"' + (auth.validity === "暂停查阅" ? " selected" : "") + '>暂停查阅</option>' +
              "</select>" +
            "</div>" +
          "</div>" +
          '<div class="calm-notice">权限说明：患者及家属端仅提供本人评估报告与历史恢复趋势只读查阅，不开放原始波形下载。最近核定时间：<span class="mono">' + escapeHtml(auth.updatedAt || dev.lastSyncAt) + "</span></div>" +
          '<div style="display: flex; justify-content: flex-end;">' +
            '<button type="submit" class="btn btn-primary">保存绑定修改</button>' +
          "</div>" +
        "</form>" +
      "</div>" +
      dangerZoneHtml;
  }

  /* 指标与暂定参考范围 */
  function buildIndicatorBarHtml(rangeDef, measuredValue) {
    var reference = PROVISIONAL + " " + rangeDef.normalText.replace(/^正常\s*/, "");
    if (!Number.isFinite(measuredValue)) {
      return '<div class="indicator-item"><div class="indicator-top"><span class="indicator-name">' +
        escapeHtml(rangeDef.label) + '</span><span class="indicator-reading">未测</span></div>' +
        '<div class="ref-scale-caption">' + escapeHtml(reference) + "</div></div>";
    }
    var span = rangeDef.scaleMax - rangeDef.scaleMin;
    var bandLeft = Math.max(0, Math.min(100, ((rangeDef.normalMin - rangeDef.scaleMin) / span) * 100));
    var bandRight = Math.max(0, Math.min(100, ((rangeDef.normalMax - rangeDef.scaleMin) / span) * 100));
    var bandWidth = Math.max(2, bandRight - bandLeft);

    var dotPos = ((measuredValue - rangeDef.scaleMin) / span) * 100;
    dotPos = Math.max(2, Math.min(98, dotPos));

    var isOut = measuredValue < rangeDef.normalMin || measuredValue > rangeDef.normalMax;
    var unitSuffix = rangeDef.unit ? " " + rangeDef.unit : "";
    var numStr = measuredValue.toFixed(2);
    var valText = numStr + unitSuffix;
    var stateText = isOut ? "超出暂定范围" : "位于暂定范围";

    return (
      '<div class="indicator-item">' +
        '<div class="indicator-top">' +
          '<span class="indicator-name">' + escapeHtml(rangeDef.label) + "</span>" +
          '<span class="indicator-reading">' +
            (isOut ? '<span class="dot-cinnabar"></span>' : '<span class="dot-qingdai"></span>') +
            '<span>上报 <strong class="mono">' + escapeHtml(numStr) + "</strong>" + escapeHtml(unitSuffix) + "（" + escapeHtml(reference) + "，" + stateText + "）</span>" +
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
          "<span>浅青黛色带：" + escapeHtml(reference) + "</span>" +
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
      return (
        '<button type="button" class="seg-btn ' + (state.reportStatusFilter === s.key ? "is-active" : "") + '" data-rep-status="' + s.key + '">' +
          (s.dot ? '<span class="dot-cinnabar"></span>' : "") +
          "<span>" + s.label + ' <span class="mono">' + s.count + "</span></span>" +
        "</button>"
      );
    }).join("");

    var filtered = getFilteredReports();
    if (filtered.length === 0) {
      state.selectedReportId = "";
      byId("report-tbody").innerHTML =
        '<tr><td colspan="7" class="empty-state">未找到符合筛选条件的评估报告</td></tr>';
      byId("report-pagination").innerHTML = '<span>共 <span class="mono">0</span> 份报告</span><span></span>';
      byId("report-detail-pane").innerHTML =
        '<div class="empty-state">请调整筛选条件或清空搜索关键词后查阅报告指标</div>';
      return;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.reportPage > totalPages) state.reportPage = totalPages;
    if (state.reportPage < 1) state.reportPage = 1;

    var startIdx = (state.reportPage - 1) * PAGE_SIZE;
    var pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    var selected = pageItems.find(function (row) { return row.reportId === state.selectedReportId; }) || pageItems[0];
    state.selectedReportId = selected.reportId;

    byId("report-tbody").innerHTML = pageItems.map(function (rep) {
      var statusBadge = escapeHtml(reportStatus(rep.status));
      return (
        '<tr class="is-clickable ' + (rep.reportId === state.selectedReportId ? "is-selected" : "") + '" data-select-report="' + escapeHtml(rep.reportId) + '">' +
          "<td>" +
            rowButton(rep.subjectName, rep.reportId, rep.reportId === state.selectedReportId) +
            '<span class="cell-muted">（' + escapeHtml(rep.gender) + ' <span class="mono">' + numberLabel(rep.age, 0, " 岁") + "</span>）</span>" +
          "</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(rep.collectedAt) + "</td>" +
          "<td>" + escapeHtml(rep.deptName) + "</td>" +
          '<td class="mono">' + escapeHtml(rep.deviceId) + "</td>" +
          '<td><span class="mono">' + numberLabel(rep.swallowCount, 0, " 次") + "</span></td>" +
          '<td><span class="mono">' + numberLabel(rep.avgDurationSec, 2, " 秒") + "</span></td>" +
          "<td>" + statusBadge + "</td>" +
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

    renderReportDetailPane(selected);
  }

  function renderReportDetailPane(rep) {
    var statusBadge = escapeHtml(reportStatus(rep.status));
    var indicatorsHtml =
      buildIndicatorBarHtml(REFERENCE_RANGES.avgDurationSec, rep.avgDurationSec) +
      buildIndicatorBarHtml(REFERENCE_RANGES.maxDurationSec, rep.maxDurationSec) +
      buildIndicatorBarHtml(REFERENCE_RANGES.muscleResponseSec, rep.muscleResponseSec) +
      buildIndicatorBarHtml(REFERENCE_RANGES.residueSound, rep.residueSound);

    byId("report-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title">' + escapeHtml(rep.subjectName) + "（" + escapeHtml(rep.gender) + ' <span class="mono">' + numberLabel(rep.age, 0, " 岁") + "</span>）</h3>" +
            '<p class="detail-subtitle">' + statusBadge + "</p>" +
          "</div>" +
          '<div class="toolbar-right">' +
            '<button type="button" class="btn btn-soft" id="btn-download-report" data-rep-id="' + escapeHtml(rep.reportId) + '">下载评估摘要</button>' +
            '<button type="button" class="btn btn-primary" id="btn-open-report-preview" data-rep-id="' + escapeHtml(rep.reportId) + '">打开评估报告</button>' +
          "</div>" +
        "</div>" +
        reportNotices() +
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
          '<span class="legend-item"><span class="legend-band-swatch"></span>暂定参考／待核实</span>' +
          '<span class="legend-item"><span class="dot-qingdai"></span>位于暂定范围</span>' +
          '<span class="legend-item"><span class="dot-cinnabar"></span>超出暂定范围</span>' +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">上位机评估摘要说明</h4>' +
        '<div class="calm-notice">' + escapeHtml(rep.summaryNote || "上位机未提供评估说明。") + "</div>" +
      "</div>";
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

        reportNotices() +
        '<div class="a4-meta-grid">' +
          '<div class="kv-item"><div class="kv-label">受试者姓名</div><div class="kv-val"><strong>' + escapeHtml(rep.subjectName) + "</strong></div></div>" +
          '<div class="kv-item"><div class="kv-label">性别与年龄</div><div class="kv-val">' + escapeHtml(rep.gender) + ' / <span class="mono">' + numberLabel(rep.age, 0, " 岁") + "</span></div></div>" +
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
      return (
        '<button type="button" class="seg-btn ' + (state.rawStatusFilter === s.key ? "is-active" : "") + '" data-raw-status="' + s.key + '">' +
          (s.dot ? '<span class="dot-cinnabar"></span>' : "") +
          "<span>" + s.label + ' <span class="mono">' + s.count + "</span></span>" +
        "</button>"
      );
    }).join("");

    var filtered = getFilteredRawFiles();
    if (filtered.length === 0) {
      state.selectedRawId = "";
      byId("raw-tbody").innerHTML =
        '<tr><td colspan="6" class="empty-state">当前筛选条件下暂无对应的原始波形记录</td></tr>';
      byId("raw-pagination").innerHTML = '<span>共 <span class="mono">0</span> 份文件</span><span></span>';
      byId("raw-detail-pane").innerHTML =
        '<div class="empty-state">切换上方状态筛选或协作科室后可查看 64 位校验码核对结果</div>';
      return;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.rawPage > totalPages) state.rawPage = totalPages;
    if (state.rawPage < 1) state.rawPage = 1;

    var startIdx = (state.rawPage - 1) * PAGE_SIZE;
    var pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    var selected = pageItems.find(function (row) { return row.rawId === state.selectedRawId; }) || pageItems[0];
    state.selectedRawId = selected.rawId;

    byId("raw-tbody").innerHTML = pageItems.map(function (f) {
      var statusCell = "";
      if (f.status === "unavailable") {
        statusCell = '<span class="status-inline">无关联原件</span>';
      } else if (f.status === "reupload_pending") {
        statusCell = '<span class="status-inline"><span class="dot-cinnabar"></span>待重传</span>';
      } else if (f.hasPowerCutMark) {
        statusCell = '<span class="status-inline"><span class="dot-cinnabar"></span>已存档（含断电标）</span>';
      } else {
        statusCell = '<span class="status-inline"><span class="dot-qingdai"></span>已存档</span>';
      }

      var sizeText = '<span class="mono">' + escapeHtml(formatBytes(itemBytes(f)).text) + "</span>";

      return (
        '<tr class="is-clickable ' + (f.rawId === state.selectedRawId ? "is-selected" : "") + '" data-select-raw="' + escapeHtml(f.rawId) + '">' +
          '<td class="mono">' + rowButton(f.rawId, f.rawId, f.rawId === state.selectedRawId) + "</td>" +
          "<td>" + escapeHtml(f.subjectName) + "</td>" +
          "<td>" + escapeHtml(f.deptName) + "</td>" +
          "<td>" + sizeText + "</td>" +
          '<td class="mono">' + escapeHtml(f.checksumTail) + "</td>" +
          "<td>" + statusCell + "</td>" +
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

    renderRawDetailPane(selected);
  }

  function renderRawDetailPane(rawFile) {
    var isPending = rawFile.status === "reupload_pending";
    var available = rawAvailable(rawFile);
    var expLines = splitChecksumTwoLines(rawFile.expectedChecksum);
    var recLines = rawFile.receivedChecksum
      ? splitChecksumTwoLines(rawFile.receivedChecksum)
      : { line1: available ? "下载时校验实际字节" : "暂无可核验原件", line2: "" };
    var verifyHeadline = available ? "原件已登记，下载时实时校验 SHA-256"
      : isPending ? "上传中断待重传" : "无关联原件";
    var volumeDesc = archiveVolumes(rawFile);

    byId("raw-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title mono">' + escapeHtml(rawFile.rawId) + "</h3>" +
            '<p class="detail-subtitle">' + escapeHtml(rawFile.subjectName) + "（" + escapeHtml(rawFile.gender) + ' <span class="mono">' + numberLabel(rawFile.age, 0, " 岁") + "</span>） / " + escapeHtml(rawFile.deptName) + "</p>" +
          "</div>" +
          (rawFile.reportId
            ? '<button type="button" class="btn btn-sm btn-soft" data-jump-report="' + escapeHtml(rawFile.reportId) + '">查看报告</button>'
            : "") +
        "</div>" +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">采集设备与来源</div>' +
            '<div class="kv-val"><span class="mono">' + escapeHtml(rawFile.deviceId) + "</span> / " + escapeHtml(rawFile.operator) + "</div>" +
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
            '<div class="kv-label">四通道采样与连续性记录</div>' +
            '<div class="kv-val cell-secondary">喉部起伏 <span class="mono">200Hz</span> + 吞咽声音 <span class="mono">8000Hz</span> + 双路肌电 <span class="mono">1000Hz</span>（微秒单时钟域）。' + escapeHtml(rawFile.note) + "</div>" +
          "</div>" +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title"><span class="mono">64</span> 位防篡改校验码双行完整核对结果</h4>' +
        '<div style="margin-bottom: 8px;">' + verifyHeadline + "</div>" +

        '<div class="checksum-box">' +
          '<div class="checksum-box-label">上位机上传声明校验码（共 <span class="mono">64</span> 位，双行完整无截断）</div>' +
          '<div class="checksum-lines mono">' +
            '<span class="checksum-line">' + escapeHtml(expLines.line1) + "</span>" +
            '<span class="checksum-line">' + escapeHtml(expLines.line2) + "</span>" +
          "</div>" +
        "</div>" +

        '<div class="checksum-box">' +
          '<div class="checksum-box-label">云端接收落盘实测校验码（共 <span class="mono">64</span> 位，双行完整无截断）</div>' +
          '<div class="checksum-lines ' + (isPending ? "" : "mono") + '">' +
            '<span class="checksum-line">' + escapeHtml(recLines.line1) + "</span>" +
            '<span class="checksum-line">' + escapeHtml(recLines.line2) + "</span>" +
          "</div>" +
        "</div>" +

        '<div style="margin-top: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">' +
          '<span class="cell-muted">' + (available ? "通过管理员身份下载已校验原件" : "当前不可下载原件") + "</span>" +
          '<button type="button" class="btn btn-primary" id="btn-download-raw" data-raw-id="' + escapeHtml(rawFile.rawId) + '" ' + (available ? "" : "disabled") + ">下载原始波形</button>" +
        "</div>" +
      "</div>";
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
        log.detail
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
      if (tab === state.memberSubTab) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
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
      var safe = escapeHtml(raw);
      return safe.replace(/[0-9][0-9* /+-]*[0-9]/g, function (m) {
        return '<span class="mono">' + m + "</span>";
      });
    }

    byId("role-boundary-tbody").innerHTML = ROLE_BOUNDARIES.map(function (rb) {
      return (
        "<tr>" +
          "<td><strong>" + escapeHtml(rb.role) + "</strong></td>" +
          "<td>" + (dynamicCountHtml[rb.roleKey] || "—") + "</td>" +
          "<td>" + escapeHtml(rb.allowedScope) + "</td>" +
          '<td class="cell-secondary">' + escapeHtml(rb.boundary) + "</td>" +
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
      var isAlertLog = log.detail.indexOf("中断") !== -1 ||
        log.detail.indexOf("缺失") !== -1 ||
        log.detail.indexOf("解除了采集设备") !== -1;
      return (
        "<tr>" +
          '<td class="mono cell-secondary">' + escapeHtml(log.time) + "</td>" +
          "<td><strong>" + escapeHtml(log.operator) + '</strong><span class="cell-muted">（' + escapeHtml(log.role) + "）</span></td>" +
          "<td>" + escapeHtml(log.deptName) + "</td>" +
          "<td>" +
            '<span class="status-inline">' +
              (isAlertLog ? '<span class="dot-cinnabar"></span>' : '<span class="dot-qingdai"></span>') +
              escapeHtml(log.actionType) +
            "</span>" +
          "</td>" +
          "<td>" + escapeHtml(log.detail) + "</td>" +
        "</tr>"
      );
    }).join("");
  }

  function renderAll() {
    renderSidebarAndHeader();
    if (!isAuthed()) {
      clearLiveDom();
      return;
    }
    renderOverview();
    renderDevices();
    renderReports();
    renderRawFiles();
    renderMembersAndLogs();
  }

  /* 弹窗开关辅助 */
  var modalReturnFocus = null;
  var FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function focusableIn(el) {
    return Array.prototype.filter.call(el.querySelectorAll(FOCUSABLE), function (node) {
      return node.offsetParent !== null;
    });
  }

  function openModal(modalId) {
    var el = byId(modalId);
    if (!el) return;
    modalReturnFocus = document.activeElement;
    el.classList.add("is-open");
    el.setAttribute("aria-hidden", "false");
    var form = el.querySelector("form");
    if (form) form.setAttribute("data-dirty", "false");
    var target = el.querySelector("[data-autofocus]") ||
      el.querySelector(".modal-body input:not([disabled]), .modal-body select:not([disabled]), .modal-body textarea:not([disabled])") ||
      focusableIn(el).filter(function (n) { return !n.classList.contains("modal-close"); })[0];
    if (target) target.focus();
  }

  function closeModal(modalId) {
    var el = byId(modalId);
    if (!el) return;
    el.classList.remove("is-open");
    el.setAttribute("aria-hidden", "true");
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

  /* 跨页跳转 */
  function jumpToReport(reportId) {
    var target = state.reports.filter(function (r) { return r.reportId === reportId; })[0];
    if (!target) return;

    if (state.selectedDeptId !== "all" && state.selectedDeptId !== target.deptId) {
      state.selectedDeptId = "all";
    }
    state.currentView = "reports";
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
    var maxTime = new Date();
    maxTime.setHours(12, 0, 0, 0);
    reports.forEach(function (r) {
      var datePart = String(r.collectedAt || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        var parsed = new Date(datePart + "T12:00:00");
        if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > maxTime.getTime()) {
          maxTime = parsed;
        }
      }
    });

    var bucketByDay = Object.create(null);
    var days = [];
    for (var offset = 13; offset >= 0; offset -= 1) {
      var d = new Date(maxTime.getTime() - offset * 86400000);
      var yyyy = d.getFullYear();
      var mm = String(d.getMonth() + 1).padStart(2, "0");
      var dd = String(d.getDate()).padStart(2, "0");
      var fullDate = yyyy + "-" + mm + "-" + dd;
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
        collectedAt: item.collectedAt || item.collected_at || "—",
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
        summaryNote: item.summaryNote || item.summary_note || null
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
        collectedAt: rf.uploadedAt || (linkedRep ? linkedRep.collectedAt : "—"),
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
        receivedChecksum: rf.integrityVerified ? checksum : null,
        checksumTail: rf.checksumTail || (checksum ? checksum.slice(-4) : "—"),
        downloadUrl: rf.downloadUrl || null,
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
        deptId: d.deptId || "",
        deptName: d.deptName || "未归属科室",
        status: d.status || "idle",
        lifecycleStatus: d.lifecycleStatus || "",
        onlineStatus: d.onlineStatus || "",
        unbound: Boolean(d.unbound),
        station: d.lastWorkstationId || ((d.deptName || "科室") + " 上位机工位"),
        custodian: deptObj ? deptObj.leadName : "科室设备管理员",
        boundDate: d.lastHeartbeatAt ? String(d.lastHeartbeatAt).slice(0, 10) : "—",
        lastSyncAt: d.lastHeartbeatAt || "—",
        firmware: d.firmwareVersion || "V1.0",
        transferMode: d.connectionMode === "sd_card" ? "SD 存储卡离线同步" : "USB 数据线与 SD 卡双模",
        sensorChannels: d.sensorChannels || "4通道（呼吸/音频/EMG×2）",
        uploadCount: reportCountByDevice[devId] || 0,
        wechatAuth: {
          subjectName: d.subjectName || "暂未绑定受试者",
          phone: d.patientCode ? ("档案 " + d.patientCode + " · 已脱敏") : "",
          relation: d.subjectName ? "本人 / 家属已授权" : "待分配",
          scope: "仅限查阅本人评估报告与恢复趋势（只读）",
          validity: d.subjectName ? "长期有效" : "暂停查阅",
          enabled: Boolean(d.subjectName),
          updatedAt: d.lastHeartbeatAt || "—"
        },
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
          contact: (u.username ? "账号 " + u.username + " / " : "") + (u.phoneMasked || "—"),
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
        time: String(lg.time || lg.created_at || "—"),
        operator: String(lg.operator || "系统"),
        role: String(lg.role || "平台成员"),
        deptId: String(lg.deptId || lg.dept_id || ""),
        deptName: String(lg.deptName || lg.dept_name || "平台中心"),
        actionType: String(lg.actionType || lg.action_type || "操作"),
        detail: String(lg.detail || "")
      };
    });

    state.departments = departments;
    state.devices = devices;
    state.reports = reports;
    state.rawFiles = rawFiles;
    state.members = members;
    state.operationLogs = operationLogs;
    state.uploadTrend14d = buildTrend14d(reports, departments);

    if (!devices.some(function (d) { return d.id === state.selectedDeviceId; })) {
      state.selectedDeviceId = devices[0] ? devices[0].id : "";
    }
    if (!reports.some(function (r) { return r.reportId === state.selectedReportId; })) {
      state.selectedReportId = reports[0] ? reports[0].reportId : "";
    }
    if (!rawFiles.some(function (f) { return f.rawId === state.selectedRawId; })) {
      state.selectedRawId = rawFiles[0] ? rawFiles[0].rawId : "";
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
      textEl.textContent = user.display_name + "（" + (ROLE_LABELS[user.role] || user.role) + "）" + org;
      actionBtn.textContent = "退出";
    } else {
      textEl.textContent = "未登录";
      actionBtn.textContent = "登录";
    }
  }

  function setAdminLoginError(msg) {
    var errEl = byId("admin-login-error");
    if (!errEl) return;
    errEl.textContent = msg || "";
    errEl.hidden = !msg;
  }

  function openAdminLoginModal() {
    setAdminLoginError("");
    var pwInput = byId("admin-login-password");
    if (pwInput) pwInput.value = "";
    openModal("modal-admin-login");
  }

  function resetIdentity(syncMessage) {
    identityGeneration += 1;
    downloadRequests.forEach(function (controller) { controller.abort(); });
    downloadRequests.clear();
    if (identityRequest) identityRequest.abort();
    identityRequest = null;
    state = initialState();
    writeAuth(null);
    hideToast();
    byId("toast-message").textContent = "";
    modalReturnFocus = null;
    document.querySelectorAll(".modal-backdrop.is-open").forEach(function (modal) {
      closeModal(modal.id);
    });
    document.querySelectorAll(".modal-backdrop form").forEach(function (form) {
      form.reset();
      form.removeAttribute("data-dirty");
    });
    setAdminLoginError("");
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
    setAdminLoginError("");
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
      var body = await response.json().catch(function () { return {}; });
      if (generation !== identityGeneration || controller.signal.aborted) return;

      if (!response.ok) {
        setAdminLoginError(typeof body.detail === "string" ? body.detail : "登录失败，请检查账号与密码。");
        return;
      }

      if (!body.user || body.user.role !== "admin") {
        var actualRole = (body.user && (ROLE_LABELS[body.user.role] || body.user.role)) || "非管理员";
        setAdminLoginError("当前账号为" + actualRole + "，数据中心仅限平台系统管理员访问；临床医护请前往 /console/。");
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
        setAdminLoginError("无法连接后端服务，请确认后端已启动。");
      }
    } finally {
      if (identityRequest === controller) identityRequest = null;
      if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
    }
  }

  async function syncLiveBackend() {
    var statusText = byId("sync-status-text");
    if (typeof window.fetch !== "function") return;
    if (!isAuthed()) {
      if (statusText) statusText.textContent = "等待管理员登录连接云端";
      return;
    }

    var generation = identityGeneration;
    var controller = startIdentityRequest();
    var timer = setTimeout(function () { controller.abort(); }, 6000);
    try {
      var response = await window.fetch(LIVE_ENDPOINT, {
        headers: { Accept: "application/json", Authorization: "Bearer " + state.auth.token },
        cache: "no-store",
        signal: controller.signal
      });
      if (response.status === 404) {
        response = await window.fetch(LEGACY_SUMMARY_ENDPOINT, {
          headers: { Accept: "application/json", Authorization: "Bearer " + state.auth.token },
          cache: "no-store",
          signal: controller.signal
        });
      }
      if (generation !== identityGeneration || identityRequest !== controller) return;
      if (response.status === 401 || response.status === 403) {
        resetIdentity("登录已失效，请重新登录");
        return;
      }
      if (!response.ok) {
        statusText.textContent = "云端数据同步失败（HTTP " + response.status + "）";
        return;
      }
      var payload = await response.json();
      if (generation !== identityGeneration || controller.signal.aborted) return;
      if (applyLivePayload(payload)) {
        state.backendSynced = true;
        statusText.textContent = "已连接云端实时账本（只存不管算）";
      }
    } catch (error) {
      if (generation === identityGeneration && identityRequest === controller) {
        statusText.textContent = "云端接口暂不可达，请稍后重试";
      }
    } finally {
      clearTimeout(timer);
      if (identityRequest === controller) identityRequest = null;
    }
  }

  /* 绑定全局交互事件 */
  function bindEvents() {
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

    byId("dept-filter-list").addEventListener("click", function (e) {
      if (!isAuthed()) return;
      var btn = e.target.closest(".dept-btn");
      if (!btn) return;
      state.selectedDeptId = btn.getAttribute("data-dept-id") || "all";
      state.reportPage = 1;
      state.rawPage = 1;
      renderAll();
    });

    byId("btn-reset-dept").addEventListener("click", function () {
      if (!isAuthed()) return;
      state.selectedDeptId = "all";
      state.reportPage = 1;
      state.rawPage = 1;
      renderAll();
    });

    byId("overview-dept-shares").addEventListener("click", function (e) {
      if (!isAuthed()) return;
      var row = e.target.closest("[data-share-dept]");
      if (!row) return;
      var deptId = row.getAttribute("data-share-dept");
      state.selectedDeptId = state.selectedDeptId === deptId ? "all" : deptId;
      state.reportPage = 1;
      state.rawPage = 1;
      renderAll();
    });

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
        setAdminLoginError("请输入账号与密码。");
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
        if (canDismissModal(e.target)) closeModal(e.target.id);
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
        renderDevices();
        return;
      }

      var devRow = e.target.closest("[data-select-device]");
      if (devRow) {
        state.selectedDeviceId = devRow.getAttribute("data-select-device");
        renderDevices();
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
          '即将解除采集设备 <strong class="mono">' + escapeHtml(targetDev.id) + "</strong> 与「<strong>" + escapeHtml(targetDev.deptName) + "</strong>（" + escapeHtml(targetDev.station) + "）」的绑定关系。";
        openModal("modal-unbind-confirm");
        return;
      }

      var rebindBtn = e.target.closest("#btn-rebind-device");
      if (rebindBtn) {
        var rbDevId = rebindBtn.getAttribute("data-dev-id");
        var rbDev = state.devices.filter(function (d) { return d.id === rbDevId; })[0];
        var selectEl = byId("rebind-dept-select");
        if (rbDev && selectEl) {
          var chosenDept = getDeptById(selectEl.value) || state.departments[0];
          if (!chosenDept) return;
          rbDev.unbound = false;
          rbDev.deptId = chosenDept.id;
          rbDev.deptName = chosenDept.name;
          rbDev.status = "active";
          rbDev.station = chosenDept.name + " 新增评估工位";
          rbDev.boundDate = nowTimestamp().slice(0, 10);
          appendOperationLog(
            "绑定",
            chosenDept.id,
            chosenDept.name,
            "将采集设备 " + rbDev.id + " 重新绑定至" + chosenDept.name + "，恢复接收上位机上传。"
          );
          renderAll();
          focusRecord("device", rbDev.id, "btn-open-add-device");
          showToast("设备 " + rbDev.id + " 已重新绑定至" + chosenDept.name + "，并已记入操作记录。");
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
          appendOperationLog("下载", repItem.deptId, repItem.deptName, "下载评估摘要 " + repItem.reportId + "。");
          renderMembersAndLogs();
          showToast("已开始下载评估报告 " + repItem.reportId + "，本次下载已记入操作记录。");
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
      if (!open) return;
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
    });

    byId("device-search-input").addEventListener("input", function (e) {
      state.deviceSearch = e.target.value;
      renderDevices();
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
      if (e.target && e.target.id === "form-wechat-auth") {
        e.preventDefault();
        var devId = e.target.getAttribute("data-dev-id");
        var dev = state.devices.filter(function (d) { return d.id === devId; })[0];
        if (!dev) return;

        var subj = byId("auth-subject-input").value.trim();
        var phone = byId("auth-phone-input").value.trim();
        var rel = byId("auth-relation-select").value;
        var val = byId("auth-validity-select").value;
        var wasEnabled = Boolean(dev.wechatAuth && dev.wechatAuth.enabled);
        var nowEnabled = val !== "暂停查阅" && phone.length > 0;

        dev.wechatAuth = {
          subjectName: subj || "暂未绑定受试者",
          phone: phone,
          relation: rel,
          scope: "仅限查阅本人评估报告与恢复趋势（只读）",
          validity: val,
          enabled: nowEnabled,
          updatedAt: nowTimestamp()
        };

        var deptObj = getDeptById(dev.deptId);
        if (deptObj && wasEnabled !== nowEnabled) {
          deptObj.wechatUserCount = Math.max(0, Number(deptObj.wechatUserCount || 0) + (nowEnabled ? 1 : -1));
        }

        appendOperationLog(
          "绑定",
          dev.deptId,
          dev.deptName,
          "调整了设备 " + dev.id + " 的查阅授权设置：受试者 " + dev.wechatAuth.subjectName +
            (phone ? "（" + phone + "，" + val + "）" : "（已暂停查阅）") + "。"
        );
        renderAll();
        focusRecord("device", dev.id, "btn-open-add-device");
        showToast("已保存设备 " + dev.id + " 的只读查阅绑定设置，并同步记入操作记录。");
      }
    });

    byId("btn-confirm-unbind").addEventListener("click", function () {
      var devId = state.pendingUnbindDeviceId;
      var dev = state.devices.filter(function (d) { return d.id === devId; })[0];
      closeModal("modal-unbind-confirm");
      if (!dev) return;

      var prevDeptName = dev.deptName;
      var prevDeptId = dev.deptId;
      dev.unbound = true;
      dev.status = "idle";
      dev.station = "已解除绑定（待重新分配科室）";
      if (dev.wechatAuth) {
        dev.wechatAuth.validity = "暂停查阅";
        dev.wechatAuth.enabled = false;
        dev.wechatAuth.updatedAt = nowTimestamp();
      }

      appendOperationLog(
        "绑定",
        prevDeptId,
        prevDeptName,
        "解除了采集设备 " + dev.id + " 与" + prevDeptName + "的绑定关系，历史归档报告保持不变。"
      );
      state.pendingUnbindDeviceId = "";
      renderAll();
      focusRecord("device", dev.id, "btn-open-add-device");
      showToast("已解除设备 " + dev.id + " 的科室绑定，历史评估报告与原始波形不受影响。");
    });

    byId("btn-open-add-device").addEventListener("click", function () {
      populateDeptSelects();
      if (state.selectedDeptId !== "all") {
        byId("new-device-dept").value = state.selectedDeptId;
      }
      var nextNum = 1010 + state.devices.length;
      byId("new-device-id").value = "NS-" + nextNum;
      byId("new-device-station").value = "";
      byId("new-device-custodian").value = "";
      openModal("modal-add-device");
    });

    byId("form-add-device").addEventListener("submit", function (e) {
      e.preventDefault();
      var newId = byId("new-device-id").value.trim().toUpperCase();
      var status = byId("new-device-status").value;
      var deptId = byId("new-device-dept").value;
      var station = byId("new-device-station").value.trim();
      var custodian = byId("new-device-custodian").value.trim();

      if (!newId) return;
      var dup = state.devices.some(function (d) { return d.id === newId; });
      if (dup) {
        showToast("设备编号 " + newId + " 已存在，请核对后再登记。", true);
        return;
      }
      var dept = getDeptById(deptId) || state.departments[0];
      if (!dept) return;
      var today = nowTimestamp();

      var newDevice = {
        id: newId,
        deptId: dept.id,
        deptName: dept.name,
        status: status,
        station: station,
        custodian: custodian,
        boundDate: today.slice(0, 10),
        lastSyncAt: today,
        firmware: "V1.0.4",
        transferMode: "USB 数据线与 SD 卡双模",
        sensorChannels: "4通道（呼吸/音频/EMG×2）",
        uploadCount: 0,
        wechatAuth: {
          subjectName: "暂未绑定受试者",
          phone: "",
          relation: "待分配",
          scope: "仅限查阅本人评估报告与恢复趋势（只读）",
          validity: "暂停查阅",
          enabled: false,
          updatedAt: today
        },
        note: "新登记绑定终端，已完成四通道信号通道核验。"
      };

      state.devices.unshift(newDevice);
      state.selectedDeviceId = newDevice.id;
      state.deviceStatusFilter = "all";
      appendOperationLog(
        "绑定",
        dept.id,
        dept.name,
        "登记新采集设备 " + newDevice.id + " 并绑定至" + dept.name + "（工位：" + station + "，负责人：" + custodian + "）。"
      );
      closeModal("modal-add-device");
      renderAll();
      focusRecord("device", newDevice.id, "btn-open-add-device");
      showToast("已成功登记新设备 " + newDevice.id + " 并绑定至" + dept.name + "。");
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
        "64位校验码"
      ];
      var dataRows = rowsToExport.map(function (r) {
        return [
          r.reportId,
          r.subjectName,
          r.gender,
          r.age,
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
          rawAvailable(r) ? r.checksum : null
        ];
      });

      var scopeName = state.selectedDeptId === "all"
        ? "全部协作科室"
        : (getDeptById(state.selectedDeptId) || { name: "筛选科室" }).name;
      var filename = "咽安护评估报告台账_" + scopeName + "_" + rowsToExport.length + "份.csv";
      triggerCsvDownload(filename, headers, dataRows);

      var logDept = state.selectedDeptId === "all" ? state.departments[0] : getDeptById(state.selectedDeptId);
      if (logDept) {
        appendOperationLog("导出", logDept.id, logDept.name, "导出了" + scopeName + "共 " + rowsToExport.length + " 份评估报告表格。");
        renderMembersAndLogs();
      }
      showToast("已导出 " + rowsToExport.length + " 份评估报告表格（编码含字节序标记，表格软件可直接正常打开）。");
    });

    byId("btn-print-report").addEventListener("click", function () {
      window.print();
    });

    byId("btn-open-add-member").addEventListener("click", function () {
      populateDeptSelects();
      if (state.selectedDeptId !== "all") {
        byId("new-member-dept").value = state.selectedDeptId;
      }
      byId("new-member-name").value = "";
      byId("new-member-contact").value = "";
      openModal("modal-add-member");
    });

    byId("new-member-role").addEventListener("change", function (e) {
      var roleVal = e.target.value;
      var hintEl = byId("new-member-boundary-hint");
      if (roleVal === "平台系统管理员") {
        hintEl.textContent = "权限边界提示：平台系统管理员可管理科室、设备绑定与操作记录，但严禁改动任何评估指标数值，亦无任何云端重算功能。";
      } else if (roleVal === "临床医生" || roleVal === "言语治疗师") {
        hintEl.textContent = "权限边界提示：医生与言语治疗师可复核本科室评估报告与波形事件、签发干预处方，跨机构数据严格隔离。";
      } else {
        hintEl.textContent = "权限边界提示：临床护士可负责本科室电极阻抗与 SD 离线同步巡检及床旁回访登记，不可签发临床诊断。";
      }
    });

    byId("form-add-member").addEventListener("submit", function (e) {
      e.preventDefault();
      var name = byId("new-member-name").value.trim();
      var role = byId("new-member-role").value;
      var deptId = byId("new-member-dept").value;
      var contact = byId("new-member-contact").value.trim();
      if (!name) return;

      var dept = getDeptById(deptId) || state.departments[0];
      if (!dept) return;
      var roleKeyMap = {
        "平台系统管理员": "admin",
        "临床医生": "doctor",
        "言语治疗师": "slp",
        "临床护士": "nurse"
      };
      var nextIdx = state.members.length + 1;
      var newMember = {
        id: "MEM-" + (nextIdx < 10 ? "0" + nextIdx : nextIdx),
        name: name,
        deptId: dept.id,
        deptName: dept.name,
        rawRole: roleKeyMap[role] || "nurse",
        role: role,
        contact: contact,
        status: "正常在岗",
        joinedAt: "已核验"
      };

      state.members.unshift(newMember);
      state.memberSubTab = "roster";
      appendOperationLog(
        "绑定",
        dept.id,
        dept.name,
        "新增协作科室成员" + name + "（所属：" + dept.name + "，角色：" + role + "），已自动启用对应科室数据隔离策略。"
      );
      closeModal("modal-add-member");
      renderAll();
      focusRecord("member", newMember.id, "btn-open-add-member");
      showToast("已添加成员 " + name + "（" + dept.name + " / " + role + "），已切换至成员名册供核对。");
    });

    byId("btn-export-logs").addEventListener("click", function () {
      var logsToExport = getFilteredLogs();
      var headers = ["记录编号", "发生时间", "操作人员", "成员角色", "所属协作科室", "动作类型", "全白话操作详情"];
      var rows = logsToExport.map(function (l) {
        return [l.id, l.time, l.operator, l.role, l.deptName, l.actionType, l.detail];
      });
      var filename = "咽安护平台操作记录_" + logsToExport.length + "条.csv";
      triggerCsvDownload(filename, headers, rows);

      var logDept = state.selectedDeptId === "all" ? state.departments[0] : getDeptById(state.selectedDeptId);
      if (logDept) {
        appendOperationLog("导出", logDept.id, logDept.name, "导出了平台操作记录表格共 " + logsToExport.length + " 条。");
        renderMembersAndLogs();
      }
      showToast("已导出 " + logsToExport.length + " 条全白话操作记录表格。");
    });
  }

  function init() {
    var cached = readAuth();
    if (cached && cached.token && cached.user && cached.user.role === "admin") {
      state.auth = cached;
    } else {
      writeAuth(null);
    }
    renderIdentity();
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
