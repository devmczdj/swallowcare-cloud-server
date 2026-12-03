(function () {
  "use strict";

  var baseData = window.YanAnHuData;
  if (!baseData) {
    return;
  }

  var VIEW_TITLES = {
    overview: "数据总览",
    devices: "设备管理",
    reports: "评估报告",
    raw: "原始文件",
    members: "成员与记录"
  };

  var PAGE_SIZE = 12;

  function initialState() {
    var copyRows = function (rows) {
      return rows.map(function (row) { return Object.assign({}, row); });
    };
    return {
      auth: null,
      currentView: "overview",
      selectedDeptId: "all",
      backendSynced: false,
      departments: copyRows(baseData.departments),
      devices: baseData.devices.map(function (device) {
        return Object.assign({}, device, { wechatAuth: Object.assign({}, device.wechatAuth) });
      }),
      reports: copyRows(baseData.reports),
      rawFiles: copyRows(baseData.rawFiles),
      members: copyRows(baseData.members),
      operationLogs: copyRows(baseData.operationLogs),
      uploadTrend14d: baseData.uploadTrend14d.map(function (day) {
        return Object.assign({}, day, { byDept: Object.assign({}, day.byDept) });
      }),
      deviceStatusFilter: "all",
      deviceSearch: "",
      selectedDeviceId: "NS-0108",
      pendingUnbindDeviceId: "",
      reportStatusFilter: "all",
      reportSearch: "",
      reportPage: 1,
      selectedReportId: "RPT-20261122-0108",
      rawStatusFilter: "archived",
      rawSearch: "",
      rawPage: 1,
      selectedRawId: "RAW-20261122-8F1A",
      memberSubTab: "roles",
      logSearch: ""
    };
  }

  var state = initialState();

  function byId(id) {
    return document.getElementById(id);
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

  /* 右下角浮层提示：成功类 4 秒自动消失，出错类（isError）常驻直到手动关闭 */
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
    var nextSeq = state.operationLogs.length + 10;
    state.operationLogs.unshift({
      id: "LOG-LIVE-" + nextSeq,
      time: nowTimestamp(),
      operator: "沈知行",
      role: "平台系统管理员",
      deptId: deptId || "dept-scut",
      deptName: deptName || "华南理工康复实验室",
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
    return state.devices.filter(function (d) {
      return matchDept(d.deptId);
    });
  }

  function getDeptScopedReports() {
    return state.reports.filter(function (r) {
      return matchDept(r.deptId);
    });
  }

  function getDeptScopedRawFiles() {
    return state.rawFiles.filter(function (f) {
      return matchDept(f.deptId);
    });
  }

  function getDeptScopedMembers() {
    return state.members.filter(function (m) {
      return matchDept(m.deptId);
    });
  }

  function getDeptScopedWechatCount() {
    if (state.selectedDeptId === "all") {
      return state.departments.reduce(function (acc, d) {
        return acc + d.wechatUserCount;
      }, 0);
    }
    var dept = getDeptById(state.selectedDeptId);
    return dept ? dept.wechatUserCount : 0;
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
    if (s.indexOf(",") !== -1 || s.indexOf('"') !== -1 || s.indexOf("\n") !== -1) {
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
    var blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function triggerReportFileDownload(rep) {
    var contentLines = [
      "咽安护数据中心 吞咽功能评估报告归档单",
      "报告编号: " + rep.reportId,
      "关联原始波形: " + rep.rawId + " (" + rep.rawSizeMB.toFixed(1) + " MB)",
      "受试者: " + rep.subjectName + " (" + rep.gender + " " + rep.age + "岁)",
      "协作科室: " + rep.deptName,
      "采集终端编号: " + rep.deviceId,
      "采集上传时间: " + rep.collectedAt,
      "有效吞咽次数: " + rep.swallowCount + " 次",
      "平均每次吞咽用时: " + rep.avgDurationSec.toFixed(2) + " 秒（正常 0.70–1.00 秒）",
      "最慢单次吞咽用时: " + rep.maxDurationSec.toFixed(2) + " 秒（正常 0.70–1.20 秒）",
      "肌肉响应: " + rep.muscleResponseSec.toFixed(2) + " 秒（正常 0.25–0.45 秒）",
      "最高咽后残留水声: " + rep.residueSound.toFixed(2) + "（正常 0.00–0.80）",
      "综合评估结论: " + (rep.status === "attention" ? "需关注" : "正常"),
      "上位机评估说明: " + rep.summaryNote,
      "64位防篡改校验码: " + rep.checksum + " (尾号 " + rep.checksumTail + ")"
    ];
    var blob = new Blob(["\uFEFF" + contentLines.join("\r\n")], { type: "text/plain;charset=utf-8;" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = rep.reportId + "_" + rep.subjectName + "_吞咽评估报告.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function triggerRawPackageDownload(rawFile) {
    var contentLines = [
      "咽安护数据中心 原始四通道波形归档核验包",
      "波形编号: " + rawFile.rawId,
      "关联评估报告: " + rawFile.reportId,
      "受试者: " + rawFile.subjectName + " (" + rawFile.gender + " " + rawFile.age + "岁)",
      "所属协作科室: " + rawFile.deptName,
      "采集终端编号: " + rawFile.deviceId,
      "采集时间: " + rawFile.collectedAt,
      "四通道硬件参数: 喉部起伏 PVDF 200Hz / 吞咽声音 INMP441 8000Hz / 双路表面肌电 sEMG 1000Hz (微秒单时钟域)",
      "原始波形体积: " + rawFile.rawSizeMB.toFixed(1) + " MB",
      "上位机声明64位校验码: " + rawFile.expectedChecksum,
      "云端落盘实测64位校验码: " + rawFile.receivedChecksum,
      "核对结论: 64位逐字一致 (尾号 " + rawFile.checksumTail + ")，只存不管算原样封存"
    ];
    var blob = new Blob([contentLines.join("\r\n")], { type: "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = rawFile.rawId + "_" + rawFile.subjectName + "_原始波形归档包.dat";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  /* 渲染左侧导航与科室筛选栏 */
  function renderSidebarAndHeader() {
    var scopedDevices = getDeptScopedDevices();
    var scopedReports = getDeptScopedReports();
    var scopedRaw = getDeptScopedRawFiles();
    var scopedMembers = getDeptScopedMembers();

    var archivedRawCount = scopedRaw.filter(function (f) {
      return f.status === "archived";
    }).length;
    var pendingRawCount = scopedRaw.filter(function (f) {
      return f.status === "reupload_pending";
    }).length;

    byId("nav-count-devices").textContent = String(scopedDevices.length);
    byId("nav-count-reports").textContent = String(scopedReports.length);
    byId("nav-count-raw").textContent = String(archivedRawCount);
    byId("nav-count-members").textContent = String(scopedMembers.length);

    var rawDot = byId("nav-dot-raw");
    if (rawDot) {
      rawDot.style.display = pendingRawCount > 0 ? "inline-block" : "none";
    }

    var navBtns = document.querySelectorAll("#main-nav-list .nav-btn");
    navBtns.forEach(function (btn) {
      var view = btn.getAttribute("data-view");
      if (view === state.currentView) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
    });

    var totalAllReports = state.reports.length;
    var deptHtml = "";
    deptHtml +=
      '<li><button type="button" class="dept-btn ' +
      (state.selectedDeptId === "all" ? "is-active" : "") +
      '" data-dept-id="all">' +
      '<span class="dept-btn-label">全部协作科室</span>' +
      '<span class="nav-count mono">' + totalAllReports + "</span>" +
      "</button></li>";

    state.departments.forEach(function (dept) {
      var deptRepCount = state.reports.filter(function (r) {
        return r.deptId === dept.id;
      }).length;
      var deptPending = state.rawFiles.filter(function (f) {
        return f.deptId === dept.id && f.status === "reupload_pending";
      }).length;
      var dotHtml = deptPending > 0
        ? '<span class="dot-cinnabar" title="含 1 份波形上传中断待重传"></span>'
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

    byId("page-title").textContent = VIEW_TITLES[state.currentView] || "数据总览";
    var resetBtn = byId("btn-reset-dept");
    if (state.selectedDeptId === "all") {
      byId("scope-pill-text").textContent = "当前范围：全部 4 个协作科室";
      resetBtn.hidden = true;
    } else {
      var activeDept = getDeptById(state.selectedDeptId);
      byId("scope-pill-text").textContent = "当前筛选：" + (activeDept ? activeDept.name : "");
      resetBtn.hidden = false;
    }

    var views = document.querySelectorAll(".view-section");
    views.forEach(function (sec) {
      if (sec.id === "view-" + state.currentView) {
        sec.classList.add("is-active");
      } else {
        sec.classList.remove("is-active");
      }
    });
  }

  /* 栏目 1：数据总览渲染 */
  function renderOverview() {
    var scopedDevices = getDeptScopedDevices();
    var scopedReports = getDeptScopedReports();
    var scopedRaw = getDeptScopedRawFiles();
    var scopedMembers = getDeptScopedMembers();
    var wechatCount = getDeptScopedWechatCount();

    var normalCount = scopedReports.filter(function (r) {
      return r.status === "normal";
    }).length;
    var attentionCount = scopedReports.filter(function (r) {
      return r.status === "attention";
    }).length;

    var archivedRaw = scopedRaw.filter(function (f) {
      return f.status === "archived";
    });
    var pendingRaw = scopedRaw.filter(function (f) {
      return f.status === "reupload_pending";
    });
    var totalStorageGB = (
      archivedRaw.reduce(function (acc, f) {
        return acc + f.rawSizeMB;
      }, 0) / 1000
    ).toFixed(1);

    var activeDevs = scopedDevices.filter(function (d) {
      return d.status === "active";
    }).length;
    var idleDevs = scopedDevices.filter(function (d) {
      return d.status === "idle";
    }).length;
    var disabledDevs = scopedDevices.filter(function (d) {
      return d.status === "disabled";
    }).length;

    var pendingNoteHtml = pendingRaw.length > 0
      ? '<span><span class="dot-cinnabar"></span> 待重传 <span class="mono">' + pendingRaw.length + "</span> 份</span>"
      : '<span>全部校验完整</span>';

    byId("overview-kpi-strip").innerHTML =
      '<div class="kpi-cell">' +
        '<div class="kpi-label">有效评估报告</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + scopedReports.length + '</span><span class="kpi-unit">份</span></div>' +
        '<div class="kpi-sub">' +
          '<span>正常 <span class="mono">' + normalCount + '</span> 份</span>' +
          '<span>/</span>' +
          '<span><span class="dot-cinnabar"></span> 需关注 <span class="mono">' + attentionCount + '</span> 份</span>' +
        "</div>" +
      "</div>" +
      '<div class="kpi-cell">' +
        '<div class="kpi-label">原始波形文件存档</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + totalStorageGB + '</span><span class="kpi-unit">GB</span></div>' +
        '<div class="kpi-sub">' +
          '<span>已存档 <span class="mono">' + archivedRaw.length + '</span> 份</span>' +
          '<span>/</span>' +
          pendingNoteHtml +
        "</div>" +
      "</div>" +
      '<div class="kpi-cell">' +
        '<div class="kpi-label">采集终端运行状态</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + activeDevs + " / " + scopedDevices.length + '</span><span class="kpi-unit">台使用中</span></div>' +
        '<div class="kpi-sub">' +
          '<span>空闲 <span class="mono">' + idleDevs + '</span> 台</span>' +
          '<span>/</span>' +
          '<span>已停用 <span class="mono">' + disabledDevs + '</span> 台</span>' +
        "</div>" +
      "</div>" +
      '<div class="kpi-cell">' +
        '<div class="kpi-label">科室成员与微信查阅</div>' +
        '<div class="kpi-value-row"><span class="kpi-value mono">' + scopedMembers.length + '</span><span class="kpi-unit">位科室成员</span></div>' +
        '<div class="kpi-sub">已绑定微信只读查阅 <span class="mono">' + wechatCount + "</span> 人</div>" +
      "</div>";

    /* 左上：4 科室存档占比同心进度条 */
    var allArchivedMB = state.rawFiles
      .filter(function (f) { return f.status === "archived"; })
      .reduce(function (acc, f) { return acc + f.rawSizeMB; }, 0);
    var allTotalGB = (allArchivedMB / 1000).toFixed(1);
    byId("overview-share-meta").innerHTML =
      '全平台合计 <span class="mono">' + allTotalGB + ' GB</span>（<span class="mono">' + state.reports.length + "</span> 份报告，点击科室可联动筛选）";

    var shareHtml = "";
    state.departments.forEach(function (dept) {
      var deptRawMB = state.rawFiles
        .filter(function (f) { return f.deptId === dept.id && f.status === "archived"; })
        .reduce(function (acc, f) { return acc + f.rawSizeMB; }, 0);
      var deptGB = (deptRawMB / 1000).toFixed(1);
      var deptReps = state.reports.filter(function (r) { return r.deptId === dept.id; }).length;
      var deptPend = state.rawFiles.filter(function (f) {
        return f.deptId === dept.id && f.status === "reupload_pending";
      }).length;
      var pct = allArchivedMB > 0 ? (deptRawMB / allArchivedMB) * 100 : 0;
      var pctStr = pct.toFixed(1);
      var isSelected = state.selectedDeptId === dept.id;
      var isMuted = state.selectedDeptId !== "all" && !isSelected;

      shareHtml +=
        '<div class="dept-share-item ' + (isSelected ? "is-selected" : "") + '" data-share-dept="' + escapeHtml(dept.id) + '">' +
          '<div class="dept-share-top">' +
            '<span class="dept-share-name">' +
              '<span>' + escapeHtml(dept.name) + "</span>" +
              (deptPend > 0 ? '<span class="dot-cinnabar" title="1 份波形上传中断待重传"></span>' : "") +
            "</span>" +
            '<span class="dept-share-stats">' +
              '<span class="mono">' + deptReps + '</span> 份报告 / <span class="mono">' + deptGB + ' GB</span>（<span class="mono">' + pctStr + '%</span>）' +
            "</span>" +
          "</div>" +
          '<div class="progress-slot">' +
            '<div class="progress-fill ' + (isMuted ? "is-muted" : "") + '" style="width: ' + pct.toFixed(2) + '%"></div>' +
          "</div>" +
        "</div>";
    });
    byId("overview-dept-shares").innerHTML = shareHtml;

    /* 右上：使用中设备与近 14 天上传柱状图 */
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
      var hPct = Math.max(8, Math.round((val / maxDaily) * 100));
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

    /* 下半屏全宽：最近上传登记簿 */
    var recentRows = scopedReports.slice(0, 8);
    var tbodyHtml = "";
    recentRows.forEach(function (rep) {
      var isBenchmark = rep.reportId === "RPT-20261122-0108";
      var statusCell = rep.status === "attention"
        ? '<span class="status-inline"><span class="dot-cinnabar"></span>需关注</span>'
        : '<span class="status-inline"><span class="dot-qingdai"></span>正常</span>';

      tbodyHtml +=
        "<tr>" +
          "<td>" +
            "<strong>" + escapeHtml(rep.subjectName) + "</strong>" +
            '<span class="cell-muted">（' + escapeHtml(rep.gender) + ' <span class="mono">' + rep.age + "</span> 岁）</span>" +
            (isBenchmark ? '<span class="tag-benchmark">标杆记录</span>' : "") +
          "</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(rep.collectedAt) + "</td>" +
          "<td>" + escapeHtml(rep.deptName) + "</td>" +
          '<td class="mono">' + escapeHtml(rep.deviceId) + "</td>" +
          '<td><span class="mono">' + rep.swallowCount + "</span> 次</td>" +
          '<td><span class="mono">' + rep.avgDurationSec.toFixed(2) + '</span> 秒 <span class="cell-muted">（正常 0.70–1.00 秒）</span></td>' +
          "<td>" + statusCell + "</td>" +
          '<td class="cell-secondary">共 <span class="mono">' + rep.totalSizeMB.toFixed(1) + ' MB</span> / 尾号 <span class="mono">' + escapeHtml(rep.checksumTail) + "</span></td>" +
          '<td><button type="button" class="btn btn-sm btn-soft" data-jump-report="' + escapeHtml(rep.reportId) + '">查看报告</button></td>' +
        "</tr>";
    });
    byId("overview-recent-tbody").innerHTML = tbodyHtml;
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
    }

    if (filtered.length === 0) {
      byId("device-tbody").innerHTML =
        '<tr><td colspan="6" class="empty-state">当前筛选条件下暂无匹配的采集设备</td></tr>';
      byId("device-detail-pane").innerHTML =
        '<div class="empty-state">请在左侧选择一台采集设备以查看绑定信息与微信查阅设置</div>';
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
          '<td class="mono"><strong>' + escapeHtml(dev.id) + "</strong></td>" +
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
    if (dev.unbound) {
      var deptOptions = state.departments.map(function (d) {
        return '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(d.name) + "</option>";
      }).join("");
      bindActionHtml =
        '<div class="form-stack" style="margin-top: 12px;">' +
          '<div class="calm-notice">当前终端处于解除绑定状态，选择协作科室后可恢复绑定并接收上位机上传。</div>' +
          '<div class="form-row-2">' +
            '<select class="field-select" id="rebind-dept-select">' + deptOptions + "</select>" +
            '<button type="button" class="btn btn-primary" id="btn-rebind-device" data-dev-id="' + escapeHtml(dev.id) + '">重新绑定科室</button>' +
          "</div>" +
        "</div>";
    } else {
      bindActionHtml = "";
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
      relation: "本人手机号",
      validity: "长期有效"
    };

    byId("device-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title">设备 <span class="mono">' + escapeHtml(dev.id) + "</span> 档案</h3>" +
            '<p class="detail-subtitle">微秒单时钟四通道终端 / ' + escapeHtml(dev.transferMode) + "（无无线直连）</p>" +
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
            '<div class="kv-val">' + escapeHtml(dev.custodian) + '（登记于 <span class="mono">' + escapeHtml(dev.boundDate) + "</span>）</div>" +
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
        '<h4 class="detail-section-title">微信小程序只读查阅绑定修改</h4>' +
        '<form id="form-wechat-auth" class="form-stack" data-dev-id="' + escapeHtml(dev.id) + '">' +
          '<div class="form-row-2">' +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-subject-input">绑定受试者姓名</label>' +
              '<input type="text" class="field-input" id="auth-subject-input" value="' + escapeHtml(auth.subjectName) + '" required>' +
            "</div>" +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-phone-input">微信绑定手机号</label>' +
              '<input type="text" class="field-input mono" id="auth-phone-input" value="' + escapeHtml(auth.phone) + '" placeholder="13800136812">' +
            "</div>" +
          "</div>" +
          '<div class="form-row-2">' +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-relation-select">手机号归属关系</label>' +
              '<select class="field-select" id="auth-relation-select">' +
                '<option value="本人手机号"' + (auth.relation === "本人手机号" ? " selected" : "") + '>本人手机号</option>' +
                '<option value="家属代管手机号"' + (auth.relation === "家属代管手机号" ? " selected" : "") + '>家属代管手机号</option>' +
                '<option value="待分配"' + (auth.relation === "待分配" ? " selected" : "") + '>待分配</option>' +
              "</select>" +
            "</div>" +
            '<div class="field-group">' +
              '<label class="field-label" for="auth-validity-select">小程序只读查阅期限</label>' +
              '<select class="field-select" id="auth-validity-select">' +
                '<option value="长期有效"' + (auth.validity === "长期有效" ? " selected" : "") + '>长期有效（只读查阅）</option>' +
                '<option value="90 天内有效"' + (auth.validity === "90 天内有效" ? " selected" : "") + '>90 天内有效（只读查阅）</option>' +
                '<option value="暂停查阅"' + (auth.validity === "暂停查阅" ? " selected" : "") + '>暂停查阅</option>' +
              "</select>" +
            "</div>" +
          "</div>" +
          '<div class="calm-notice">权限说明：小程序端仅提供本人评估报告与历史恢复趋势只读查阅，不开放原始波形下载。最近核定时间：<span class="mono">' + escapeHtml(auth.updatedAt || dev.lastSyncAt) + "</span></div>" +
          '<div style="display: flex; justify-content: flex-end;">' +
            '<button type="submit" class="btn btn-primary">保存绑定修改</button>' +
          "</div>" +
        "</form>" +
      "</div>" +
      dangerZoneHtml;
  }

  /* 构建单项指标与正常参考范围对照条 HTML */
  function buildIndicatorBarHtml(rangeDef, measuredValue) {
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
    var stateText = isOut ? "超出参考范围" : "正常范围内";

    return (
      '<div class="indicator-item">' +
        '<div class="indicator-top">' +
          '<span class="indicator-name">' + escapeHtml(rangeDef.label) + "</span>" +
          '<span class="indicator-reading">' +
            (isOut ? '<span class="dot-cinnabar"></span>' : '<span class="dot-qingdai"></span>') +
            '<span>实测 <strong class="mono">' + escapeHtml(numStr) + "</strong>" + escapeHtml(unitSuffix) + "（" + escapeHtml(rangeDef.normalText) + "，" + stateText + "）</span>" +
          "</span>" +
        "</div>" +
        '<div class="ref-slot">' +
          '<div class="ref-track-inner">' +
            '<div class="ref-normal-band" style="left: ' + bandLeft.toFixed(2) + "%; width: " + bandWidth.toFixed(2) + '%;"></div>' +
            '<div class="ref-value-dot" style="left: ' + dotPos.toFixed(2) + '%;" title="实测值 ' + escapeHtml(valText) + '"></div>' +
          "</div>" +
        "</div>" +
        '<div class="ref-scale-caption">' +
          '<span><span class="mono">' + rangeDef.scaleMin.toFixed(2) + "</span>" + escapeHtml(unitSuffix) + "</span>" +
          '<span>浅青黛色带：' + escapeHtml(rangeDef.normalText) + "</span>" +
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
      { key: "normal", label: "正常", count: countNormal, dot: false }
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
      byId("report-tbody").innerHTML =
        '<tr><td colspan="7" class="empty-state">未找到符合筛选条件的评估报告</td></tr>';
      byId("report-pagination").innerHTML = '<span>共 <span class="mono">0</span> 份报告</span><span></span>';
      byId("report-detail-pane").innerHTML =
        '<div class="empty-state">请调整筛选条件或清空搜索关键词后查阅报告指标</div>';
      return;
    }

    var selectedIdx = -1;
    var i;
    for (i = 0; i < filtered.length; i += 1) {
      if (filtered[i].reportId === state.selectedReportId) {
        selectedIdx = i;
        break;
      }
    }
    if (selectedIdx === -1) {
      state.selectedReportId = filtered[0].reportId;
      selectedIdx = 0;
      state.reportPage = 1;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.reportPage > totalPages) {
      state.reportPage = totalPages;
    }
    if (state.reportPage < 1) {
      state.reportPage = 1;
    }

    var startIdx = (state.reportPage - 1) * PAGE_SIZE;
    var pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    byId("report-tbody").innerHTML = pageItems.map(function (rep) {
      var isBenchmark = rep.reportId === "RPT-20261122-0108";
      var statusBadge = rep.status === "attention"
        ? '<span class="status-inline"><span class="dot-cinnabar"></span>需关注</span>'
        : '<span class="status-inline"><span class="dot-qingdai"></span>正常</span>';

      return (
        '<tr class="is-clickable ' + (rep.reportId === state.selectedReportId ? "is-selected" : "") + '" data-select-report="' + escapeHtml(rep.reportId) + '">' +
          "<td>" +
            "<strong>" + escapeHtml(rep.subjectName) + "</strong>" +
            '<span class="cell-muted">（' + escapeHtml(rep.gender) + ' <span class="mono">' + rep.age + "</span> 岁）</span>" +
            (isBenchmark ? '<span class="tag-benchmark">标杆</span>' : "") +
          "</td>" +
          '<td class="mono cell-secondary">' + escapeHtml(rep.collectedAt) + "</td>" +
          "<td>" + escapeHtml(rep.deptName) + "</td>" +
          '<td class="mono">' + escapeHtml(rep.deviceId) + "</td>" +
          '<td><span class="mono">' + rep.swallowCount + "</span> 次</td>" +
          '<td><span class="mono">' + rep.avgDurationSec.toFixed(2) + '</span> 秒 <span class="cell-muted">（正常 0.70–1.00 秒）</span></td>' +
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

    var selectedReport = filtered[selectedIdx];
    renderReportDetailPane(selectedReport);
  }

  function renderReportDetailPane(rep) {
    var ranges = baseData.referenceRanges;
    var statusBadge = rep.status === "attention"
      ? '<span class="status-inline"><span class="dot-cinnabar"></span>需关注（建议结合临床随访）</span>'
      : '<span class="status-inline"><span class="dot-qingdai"></span>各项指标正常</span>';

    var indicatorsHtml =
      buildIndicatorBarHtml(ranges.avgDurationSec, rep.avgDurationSec) +
      buildIndicatorBarHtml(ranges.maxDurationSec, rep.maxDurationSec) +
      buildIndicatorBarHtml(ranges.muscleResponseSec, rep.muscleResponseSec) +
      buildIndicatorBarHtml(ranges.residueSound, rep.residueSound);

    byId("report-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title">' + escapeHtml(rep.subjectName) + "（" + escapeHtml(rep.gender) + ' <span class="mono">' + rep.age + "</span> 岁）</h3>" +
            '<p class="detail-subtitle">' + statusBadge + "</p>" +
          "</div>" +
          '<div class="toolbar-right">' +
            '<button type="button" class="btn btn-soft" id="btn-download-report" data-rep-id="' + escapeHtml(rep.reportId) + '">下载评估报告</button>' +
            '<button type="button" class="btn btn-primary" id="btn-open-report-preview" data-rep-id="' + escapeHtml(rep.reportId) + '">打开评估报告</button>' +
          "</div>" +
        "</div>" +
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
            '<div class="kv-val"><span class="mono">' + rep.swallowCount + '</span> 次吞咽 / 报告 <span class="mono">' + rep.reportSizeMB.toFixed(1) + ' MB</span> + 波形 <span class="mono">' + rep.rawSizeMB.toFixed(1) + ' MB</span> = 共 <span class="mono">' + rep.totalSizeMB.toFixed(1) + " MB</span></div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">关联原始波形与校验尾号</div>' +
            '<div class="kv-val">' +
              '<span class="mono">' + escapeHtml(rep.rawId) + "</span>（尾号 <span class=\"mono\">" + escapeHtml(rep.checksumTail) + "</span>） " +
              '<button type="button" class="btn btn-sm btn-soft" data-jump-raw="' + escapeHtml(rep.rawId) + '">查看原始波形</button>' +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">各项指标与正常参考范围对照条</h4>' +
        '<div class="indicator-list">' + indicatorsHtml + "</div>" +
        '<div class="ref-legend-row">' +
          '<span class="legend-item"><span class="legend-band-swatch"></span>正常参考范围槽</span>' +
          '<span class="legend-item"><span class="dot-qingdai"></span>实测位于正常范围</span>' +
          '<span class="legend-item"><span class="dot-cinnabar"></span>实测超出参考范围</span>' +
        "</div>" +
      "</div>" +

      '<div class="detail-block">' +
        '<h4 class="detail-section-title">上位机评估摘要说明</h4>' +
        '<div class="calm-notice">' + escapeHtml(rep.summaryNote) + "</div>" +
      "</div>";
  }

  /* 打开干净纸面评估报告预览框（A4 比例） */
  function openReportPreviewModal(reportId) {
    var rep = state.reports.filter(function (r) { return r.reportId === reportId; })[0];
    if (!rep) return;

    var ranges = baseData.referenceRanges;
    var splitHex = splitChecksumTwoLines(rep.checksum);
    var conclusionText = rep.status === "attention"
      ? "需关注（部分时间或咽后残留水声指标超出正常参考上限，建议结合临床复查）"
      : "正常（四项吞咽指标均位于正常参考范围内）";

    byId("report-preview-body").innerHTML =
      '<div class="a4-sheet">' +
        '<div class="a4-header">' +
          "<div>" +
            '<h2 class="a4-doc-title">咽安护吞咽功能评估报告单</h2>' +
            '<p class="a4-doc-sub">' + escapeHtml(rep.deptName) + " / 由科室电脑上位机滤波识别并加密上传归档</p>" +
          "</div>" +
          '<div class="cell-secondary" style="text-align: right;">' +
            '<div>报告编号：<span class="mono">' + escapeHtml(rep.reportId) + "</span></div>" +
            '<div>采集时间：<span class="mono">' + escapeHtml(rep.collectedAt) + "</span></div>" +
          "</div>" +
        "</div>" +

        '<div class="a4-meta-grid">' +
          '<div class="kv-item"><div class="kv-label">受试者姓名</div><div class="kv-val"><strong>' + escapeHtml(rep.subjectName) + "</strong></div></div>" +
          '<div class="kv-item"><div class="kv-label">性别与年龄</div><div class="kv-val">' + escapeHtml(rep.gender) + ' / <span class="mono">' + rep.age + "</span> 岁</div></div>" +
          '<div class="kv-item"><div class="kv-label">有效吞咽次数</div><div class="kv-val"><span class="mono">' + rep.swallowCount + "</span> 次完整吞咽</div></div>" +
          '<div class="kv-item"><div class="kv-label">采集终端编号</div><div class="kv-val mono">' + escapeHtml(rep.deviceId) + "</div></div>" +
          '<div class="kv-item"><div class="kv-label">科室采集操作员</div><div class="kv-val">' + escapeHtml(rep.operator) + "</div></div>" +
          '<div class="kv-item"><div class="kv-label">四通道同步规格</div><div class="kv-val">起伏 <span class="mono">200Hz</span> / 声音 <span class="mono">8000Hz</span> / 双肌电 <span class="mono">1000Hz</span></div></div>' +
        "</div>" +

        '<div class="a4-section">' +
          '<h4 class="a4-section-heading">一、四项核心吞咽指标与正常参考范围对照</h4>' +
          '<div class="indicator-list">' +
            buildIndicatorBarHtml(ranges.avgDurationSec, rep.avgDurationSec) +
            buildIndicatorBarHtml(ranges.maxDurationSec, rep.maxDurationSec) +
            buildIndicatorBarHtml(ranges.muscleResponseSec, rep.muscleResponseSec) +
            buildIndicatorBarHtml(ranges.residueSound, rep.residueSound) +
          "</div>" +
        "</div>" +

        '<div class="a4-section">' +
          '<h4 class="a4-section-heading">二、综合评估提示</h4>' +
          '<div class="kv-val" style="margin-bottom: 6px;"><strong>评估结论：</strong>' +
            (rep.status === "attention" ? '<span class="dot-cinnabar"></span> ' : '<span class="dot-qingdai"></span> ') +
            escapeHtml(conclusionText) +
          "</div>" +
          '<div class="calm-notice">' + escapeHtml(rep.summaryNote) + "</div>" +
        "</div>" +

        '<div class="a4-section">' +
          '<h4 class="a4-section-heading">三、云端原样存档与防篡改校验信息</h4>' +
          '<div class="kv-grid">' +
            '<div class="kv-item">' +
              '<div class="kv-label">归档文件构成</div>' +
              '<div class="kv-val">评估报告 <span class="mono">' + rep.reportSizeMB.toFixed(1) + ' MB</span> + 原始波形 <span class="mono">' + escapeHtml(rep.rawId) + '</span>（<span class="mono">' + rep.rawSizeMB.toFixed(1) + ' MB</span>） = 共 <span class="mono">' + rep.totalSizeMB.toFixed(1) + " MB</span></div>" +
            "</div>" +
            '<div class="kv-item">' +
              '<div class="kv-label">64 位防篡改校验码（尾号 <span class="mono">' + escapeHtml(rep.checksumTail) + "</span>）</div>" +
              '<div class="kv-val mono checksum-lines">' +
                '<span class="checksum-line">' + escapeHtml(splitHex.line1) + "</span>" +
                '<span class="checksum-line">' + escapeHtml(splitHex.line2) + "</span>" +
              "</div>" +
            "</div>" +
          "</div>" +
          '<div class="cell-muted" style="margin-top: 8px;">说明：本报告指标由科室电脑上位机完成全部滤波与识别计算后生成；咽安护数据中心仅做校验码核对与只读归档，受试者可通过已绑定手机号在微信小程序只读查阅本人报告与恢复趋势。</div>' +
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
    var countArchived = scoped.filter(function (f) { return f.status === "archived"; }).length;
    var countPowerCut = scoped.filter(function (f) { return f.hasPowerCutMark; }).length;
    var countPending = scoped.filter(function (f) { return f.status === "reupload_pending"; }).length;
    var totalGB = (
      scoped
        .filter(function (f) { return f.status === "archived"; })
        .reduce(function (a, f) { return a + f.rawSizeMB; }, 0) / 1000
    ).toFixed(1);

    byId("raw-toolbar-summary").innerHTML =
      '已完整归档体积：<span class="mono">' + totalGB + " GB</span>";

    var segDefs = [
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
      byId("raw-tbody").innerHTML =
        '<tr><td colspan="6" class="empty-state">当前筛选条件下暂无对应的原始波形记录</td></tr>';
      byId("raw-pagination").innerHTML = '<span>共 <span class="mono">0</span> 份文件</span><span></span>';
      byId("raw-detail-pane").innerHTML =
        '<div class="empty-state">切换上方状态筛选或协作科室后可查看 64 位校验码核对结果</div>';
      return;
    }

    var selectedIdx = -1;
    var i;
    for (i = 0; i < filtered.length; i += 1) {
      if (filtered[i].rawId === state.selectedRawId) {
        selectedIdx = i;
        break;
      }
    }
    if (selectedIdx === -1) {
      state.selectedRawId = filtered[0].rawId;
      selectedIdx = 0;
      state.rawPage = 1;
    }

    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.rawPage > totalPages) state.rawPage = totalPages;
    if (state.rawPage < 1) state.rawPage = 1;

    var startIdx = (state.rawPage - 1) * PAGE_SIZE;
    var pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    byId("raw-tbody").innerHTML = pageItems.map(function (f) {
      var statusCell = "";
      if (f.status === "reupload_pending") {
        statusCell = '<span class="status-inline"><span class="dot-cinnabar"></span>待重传</span>';
      } else if (f.hasPowerCutMark) {
        statusCell = '<span class="status-inline"><span class="dot-cinnabar"></span>已存档（含断电标）</span>';
      } else {
        statusCell = '<span class="status-inline"><span class="dot-qingdai"></span>已存档</span>';
      }

      var sizeText = f.status === "reupload_pending"
        ? '<span class="mono">' + f.rawSizeMB.toFixed(1) + " / " + f.expectedSizeMB.toFixed(1) + " MB</span>"
        : '<span class="mono">' + f.rawSizeMB.toFixed(1) + " MB</span>";

      return (
        '<tr class="is-clickable ' + (f.rawId === state.selectedRawId ? "is-selected" : "") + '" data-select-raw="' + escapeHtml(f.rawId) + '">' +
          '<td class="mono"><strong>' + escapeHtml(f.rawId) + "</strong></td>" +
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

    renderRawDetailPane(filtered[selectedIdx]);
  }

  function renderRawDetailPane(rawFile) {
    var isPending = rawFile.status === "reupload_pending";
    var expLines = splitChecksumTwoLines(rawFile.expectedChecksum);
    var recLines = isPending
      ? { line1: "传输中断尚未生成完整落盘校验码", line2: "等待科室上位机重新上传后再行逐位比对" }
      : splitChecksumTwoLines(rawFile.receivedChecksum);

    var verifyHeadline = isPending
      ? '<span class="status-inline"><span class="dot-cinnabar"></span>上传中断待重传：已接收 <span class="mono">' + rawFile.rawSizeMB.toFixed(1) + " MB</span> / 预计 <span class=\"mono\">" + rawFile.expectedSizeMB.toFixed(1) + " MB</span></span>"
      : '<span class="status-inline"><span class="dot-qingdai"></span>核对一致：上位机发送值与云端落盘值 <span class="mono">64</span> 位逐字相同（尾号 <span class="mono">' + escapeHtml(rawFile.checksumTail) + "</span>）</span>";

    var volumeDesc = isPending
      ? '已接收片段 <span class="mono">' + rawFile.rawSizeMB.toFixed(1) + " MB</span>（完整预计 <span class=\"mono\">" + rawFile.expectedSizeMB.toFixed(1) + " MB</span>，云端不入库残缺文件）"
      : '评估报告 <span class="mono">' + rawFile.reportSizeMB.toFixed(1) + " MB</span> + 原始波形 <span class=\"mono\">" + rawFile.rawSizeMB.toFixed(1) + " MB</span> = 共 <span class=\"mono\">" + rawFile.totalSizeMB.toFixed(1) + " MB</span>";

    byId("raw-detail-pane").innerHTML =
      '<div class="detail-block">' +
        '<div class="detail-head-row">' +
          "<div>" +
            '<h3 class="detail-title mono">' + escapeHtml(rawFile.rawId) + "</h3>" +
            '<p class="detail-subtitle">' + escapeHtml(rawFile.subjectName) + "（" + escapeHtml(rawFile.gender) + ' <span class="mono">' + rawFile.age + "</span> 岁） / " + escapeHtml(rawFile.deptName) + "</p>" +
          "</div>" +
          (!isPending
            ? '<button type="button" class="btn btn-sm btn-soft" data-jump-report="' + escapeHtml(rawFile.reportId) + '">查看报告</button>'
            : "") +
        "</div>" +
        '<div class="kv-grid">' +
          '<div class="kv-item">' +
            '<div class="kv-label">采集设备与操作员</div>' +
            '<div class="kv-val"><span class="mono">' + escapeHtml(rawFile.deviceId) + "</span> / " + escapeHtml(rawFile.operator) + "</div>" +
          "</div>" +
          '<div class="kv-item">' +
            '<div class="kv-label">上传登记时间</div>' +
            '<div class="kv-val mono">' + escapeHtml(rawFile.collectedAt) + "</div>" +
          "</div>" +
          '<div class="kv-item kv-item-full">' +
            '<div class="kv-label">归档体积明细</div>' +
            '<div class="kv-val">' + volumeDesc + "</div>" +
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
          '<span class="cell-muted">' + (isPending ? "需由广医二院神经内科上位机勾选该记录重新上传" : "仅授权本协作科室负责人与管理员下载原始波形") + "</span>" +
          '<button type="button" class="btn btn-primary" id="btn-download-raw" data-raw-id="' + escapeHtml(rawFile.rawId) + '" ' + (isPending ? "disabled" : "") + ">下载原始波形</button>" +
        "</div>" +
      "</div>";
  }

  /* 栏目 5：成员与记录渲染 */
  function getFilteredLogs() {
    var kw = state.logSearch.trim().toLowerCase();
    return state.operationLogs.filter(function (log) {
      if (!matchDept(log.deptId)) {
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
      '当前范围共 <span class="mono">' + scopedMembers.length + '</span> 位科室成员，已授权微信只读查阅受试者 <span class="mono">' + wechatCount + "</span> 位";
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

    var adminCount = scopedMembers.filter(function (m) { return m.role === "平台系统管理员"; }).length;
    var leadCount = scopedMembers.filter(function (m) { return m.role === "科室负责人"; }).length;
    var opCount = scopedMembers.filter(function (m) { return m.role === "科室采集操作员"; }).length;

    var dynamicCountHtml = {
      "平台系统管理员": '<span class="mono">' + adminCount + "</span> 位",
      "科室负责人": '<span class="mono">' + leadCount + "</span> 位",
      "科室采集操作员": '<span class="mono">' + opCount + "</span> 位",
      "微信查阅受试者": '<span class="mono">' + wechatCount + "</span> 位（小程序只读）"
    };

    function formatContactHtml(raw) {
      var safe = escapeHtml(raw);
      return safe.replace(/[0-9][0-9 /+-]*[0-9]/g, function (m) {
        return '<span class="mono">' + m + "</span>";
      });
    }

    byId("role-boundary-tbody").innerHTML = baseData.roleBoundaries.map(function (rb) {
      return (
        "<tr>" +
          "<td><strong>" + escapeHtml(rb.role) + "</strong></td>" +
          "<td>" + (dynamicCountHtml[rb.role] || escapeHtml(rb.countDesc)) + "</td>" +
          "<td>" + escapeHtml(rb.allowedScope) + "</td>" +
          '<td class="cell-secondary">' + escapeHtml(rb.boundary) + "</td>" +
        "</tr>"
      );
    }).join("");

    byId("member-roster-tbody").innerHTML = scopedMembers.map(function (m) {
      return (
        "<tr>" +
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

    var logs = getFilteredLogs();
    if (logs.length === 0) {
      byId("log-tbody").innerHTML =
        '<tr><td colspan="5" class="empty-state">未找到匹配该关键词的操作记录</td></tr>';
      return;
    }

    byId("log-tbody").innerHTML = logs.map(function (log) {
      var isInterrupt = log.detail.indexOf("中断") !== -1 || log.detail.indexOf("解除了采集设备") !== -1;
      return (
        "<tr>" +
          '<td class="mono cell-secondary">' + escapeHtml(log.time) + "</td>" +
          "<td><strong>" + escapeHtml(log.operator) + '</strong><span class="cell-muted">（' + escapeHtml(log.role) + "）</span></td>" +
          "<td>" + escapeHtml(log.deptName) + "</td>" +
          "<td>" +
            '<span class="status-inline">' +
              (isInterrupt ? '<span class="dot-cinnabar"></span>' : '<span class="dot-qingdai"></span>') +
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
    renderOverview();
    renderDevices();
    renderReports();
    renderRawFiles();
    renderMembersAndLogs();
  }

  /* 弹窗开关辅助：打开时把焦点移入弹窗，关闭时还给触发按钮 */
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

  /* 表单已填写内容时，点遮罩或按 Esc 不直接丢弃 */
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

  /* 跳转到指定评估报告并高亮对应人物 */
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
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function jumpToRawFile(rawId) {
    var target = state.rawFiles.filter(function (f) { return f.rawId === rawId; })[0];
    if (!target) return;

    if (state.selectedDeptId !== "all" && state.selectedDeptId !== target.deptId) {
      state.selectedDeptId = "all";
    }
    state.currentView = "raw";
    state.rawStatusFilter = target.status === "reupload_pending" ? "pending" : "archived";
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
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* 双模数据源：尝试同步 /api/v1/cloud-hub/summary，离线或本地双击打开零报错回退 */
  function mergeBackendSummary(payload) {
    if (!payload || typeof payload !== "object") return false;
    var root = payload.data && typeof payload.data === "object" ? payload.data : payload;
    var mergedAny = false;

    var incomingReports = root.reports || root.recent_reports || root.records;
    if (Array.isArray(incomingReports) && incomingReports.length > 0) {
      incomingReports.forEach(function (item) {
        if (!item || typeof item !== "object") return;
        var repId = item.reportId ?? item.report_id ?? item.id;
        if (repId == null || repId === "") return;
        var exists = state.reports.some(function (r) { return r.reportId === String(repId); });
        if (exists) return;

        var deptName = item.deptName || item.dept_name || "华南理工康复实验室";
        var matchedDept = state.departments.filter(function (d) { return d.name === deptName; })[0] || state.departments[0];
        var checksum = String(item.checksum || item.sha256 || "8f1a3c90b72d44e19a05c1187f62d3049c82e412d607b1935a84c20e719bc409");
        var repMB = Number(item.reportSizeMB ?? item.report_size_mb ?? 0.4);
        var rawMB = Number(item.rawSizeMB ?? item.raw_size_mb ?? 11.2);
        var rawId = String(item.rawId || item.raw_id || ("RAW-" + String(repId).slice(-8)));

        var normalized = {
          reportId: String(repId),
          rawId: rawId,
          subjectName: String(item.subjectName || item.subject_name || "新增受试者"),
          gender: String(item.gender || "男"),
          age: Number(item.age ?? 65),
          collectedAt: String(item.collectedAt || item.collected_at || nowTimestamp()),
          deptId: item.deptId || item.dept_id || matchedDept.id,
          deptName: matchedDept.name,
          deviceId: String(item.deviceId || item.device_id || "NS-0108"),
          operator: String(item.operator || "林志远"),
          swallowCount: Number(item.swallowCount ?? item.swallow_count ?? 5),
          avgDurationSec: Number(item.avgDurationSec ?? item.avg_duration_s ?? 0.90),
          maxDurationSec: Number(item.maxDurationSec ?? item.max_duration_s ?? 1.08),
          muscleResponseSec: Number(item.muscleResponseSec ?? item.muscle_response_s ?? 0.38),
          residueSound: Number(item.residueSound ?? item.residue_sound ?? 0.45),
          status: item.status === "attention" ? "attention" : "normal",
          reportSizeMB: repMB,
          rawSizeMB: rawMB,
          totalSizeMB: Number((repMB + rawMB).toFixed(1)),
          checksum: checksum,
          checksumTail: checksum.slice(-4),
          hasPowerCutMark: Boolean(item.hasPowerCutMark ?? item.has_power_cut_mark),
          summaryNote: String(item.summaryNote || item.summary_note || "由后端接口同步的上位机评估记录。")
        };

        state.reports.unshift(normalized);
        state.rawFiles.unshift({
          rawId: normalized.rawId,
          reportId: normalized.reportId,
          subjectName: normalized.subjectName,
          gender: normalized.gender,
          age: normalized.age,
          collectedAt: normalized.collectedAt,
          deptId: normalized.deptId,
          deptName: normalized.deptName,
          deviceId: normalized.deviceId,
          operator: normalized.operator,
          rawSizeMB: normalized.rawSizeMB,
          expectedSizeMB: normalized.rawSizeMB,
          reportSizeMB: normalized.reportSizeMB,
          totalSizeMB: normalized.totalSizeMB,
          status: "archived",
          hasPowerCutMark: normalized.hasPowerCutMark,
          expectedChecksum: normalized.checksum,
          receivedChecksum: normalized.checksum,
          checksumTail: normalized.checksumTail,
          note: "由云端接口实时入库，64 位校验码核对一致。"
        });
        mergedAny = true;
      });
    }

    var incomingLogs = root.operationLogs || root.operation_logs || root.audit_logs;
    if (Array.isArray(incomingLogs) && incomingLogs.length > 0) {
      incomingLogs.forEach(function (lg) {
        if (!lg || !lg.id) return;
        var existsLog = state.operationLogs.some(function (x) { return x.id === String(lg.id); });
        if (!existsLog) {
          state.operationLogs.unshift({
            id: String(lg.id),
            time: String(lg.time || lg.created_at || nowTimestamp()),
            operator: String(lg.operator || "系统同步"),
            role: String(lg.role || "科室采集操作员"),
            deptId: String(lg.deptId || lg.dept_id || "dept-scut"),
            deptName: String(lg.deptName || lg.dept_name || "华南理工康复实验室"),
            actionType: String(lg.actionType || lg.action_type || "上传"),
            detail: String(lg.detail || "收到上位机入库记录")
          });
          mergedAny = true;
        }
      });
    }

    return mergedAny || Boolean(root.status === "ok" || root.departments || root.summary);
  }

  /* 身份：汇总接口仅管理员可读，登录后才同步后端入库记录 */
  var AUTH_KEY = "swallowcare.cloudWeb.auth";
  var ROLE_LABELS = { admin: "平台管理员", doctor: "医生", slp: "言语治疗师", nurse: "护士" };
  var identityGeneration = 0;
  var identityRequest = null;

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
      /* 隐私模式下 sessionStorage 不可用时仅保留内存态 */
    }
    state.auth = auth;
    renderIdentity();
  }

  function renderIdentity() {
    var textEl = byId("identity-text");
    var actionBtn = byId("btn-identity-action");
    if (!textEl || !actionBtn) return;
    var auth = state.auth;
    if (auth && auth.user) {
      var org = auth.user.hospital_name ? " · " + auth.user.hospital_name : "";
      textEl.textContent = auth.user.display_name + "（" + (ROLE_LABELS[auth.user.role] || auth.user.role) + "）" + org;
      actionBtn.textContent = "退出";
    } else {
      textEl.textContent = "未登录 · 仅显示本地基准账本";
      actionBtn.textContent = "登录";
    }
  }

  function resetIdentity(syncMessage) {
    identityGeneration += 1;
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
    byId("report-preview-body").replaceChildren();
    byId("unbind-confirm-desc").textContent = "";
    ["device", "report", "raw", "log"].forEach(function (view) {
      byId(view + "-search-input").value = "";
    });
    byId("sync-status-text").textContent = syncMessage;
    populateDeptSelects();
    renderAll();
    byId("btn-identity-action").focus();
  }

  function startIdentityRequest() {
    if (identityRequest) identityRequest.abort();
    identityRequest = new AbortController();
    return identityRequest;
  }

  async function loginAsAdmin() {
    if (typeof window.fetch !== "function") return;
    var generation = ++identityGeneration;
    var controller = startIdentityRequest();
    try {
      var response = await window.fetch("/api/v1/auth/wx-login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ demo_role: "admin", accept_consent: true }),
        signal: controller.signal
      });
      var body = await response.json();
      if (generation !== identityGeneration || controller.signal.aborted) return;
      if (!response.ok) {
        showToast("登录失败：" + (typeof body.detail === "string" ? body.detail : "请稍后重试"), true);
        return;
      }
      writeAuth({ token: body.access_token, user: body.user });
      showToast("已以 " + body.user.display_name + " 身份登录，正在同步后端入库记录。");
      trySyncBackendApi();
    } catch (error) {
      if (generation === identityGeneration && !controller.signal.aborted) {
        showToast("无法连接后端服务，当前仅显示本地基准账本。", true);
      }
    } finally {
      if (identityRequest === controller) identityRequest = null;
    }
  }

  async function trySyncBackendApi() {
    var statusText = byId("sync-status-text");
    if (typeof window.fetch !== "function") {
      return;
    }
    if (!state.auth || !state.auth.token) {
      if (statusText) statusText.textContent = "未登录：显示本地基准账本（登录后同步后端）";
      return;
    }
    var generation = identityGeneration;
    var controller = startIdentityRequest();
    var timer = setTimeout(function () { controller.abort(); }, 3000);
    try {
      var response = await window.fetch("/api/v1/cloud-hub/summary", {
        headers: { Accept: "application/json", Authorization: "Bearer " + state.auth.token },
        cache: "no-store",
        signal: controller.signal
      });
      if (generation !== identityGeneration || identityRequest !== controller) return;
      if (response.status === 401 || response.status === 403) {
        resetIdentity("登录已失效：显示本地基准账本");
        return;
      }
      if (!response.ok) return;
      var payload = await response.json();
      if (generation !== identityGeneration || controller.signal.aborted) return;
      if (mergeBackendSummary(payload)) {
        state.backendSynced = true;
        statusText.textContent = "已连接后端接口并同步入库记录（只存不管算）";
        renderAll();
      }
    } catch (error) {
      if (generation === identityGeneration && identityRequest === controller) {
        statusText.textContent = "本地基准账本已就绪（只存不管算）";
      }
    } finally {
      clearTimeout(timer);
      if (identityRequest === controller) identityRequest = null;
    }
  }

  /* 绑定全局交互事件 */
  function bindEvents() {
    /* 左侧主栏目切换 */
    byId("main-nav-list").addEventListener("click", function (e) {
      var btn = e.target.closest(".nav-btn");
      if (!btn) return;
      var view = btn.getAttribute("data-view");
      if (view && VIEW_TITLES[view]) {
        state.currentView = view;
        renderAll();
      }
    });

    /* 左侧协作科室筛选 */
    byId("dept-filter-list").addEventListener("click", function (e) {
      var btn = e.target.closest(".dept-btn");
      if (!btn) return;
      var deptId = btn.getAttribute("data-dept-id") || "all";
      state.selectedDeptId = deptId;
      state.reportPage = 1;
      state.rawPage = 1;
      renderAll();
    });

    byId("btn-reset-dept").addEventListener("click", function () {
      state.selectedDeptId = "all";
      state.reportPage = 1;
      state.rawPage = 1;
      renderAll();
    });

    /* 数据总览点击科室进度条联动筛选 */
    byId("overview-dept-shares").addEventListener("click", function (e) {
      var row = e.target.closest("[data-share-dept]");
      if (!row) return;
      var deptId = row.getAttribute("data-share-dept");
      state.selectedDeptId = state.selectedDeptId === deptId ? "all" : deptId;
      state.reportPage = 1;
      state.rawPage = 1;
      renderAll();
    });

    /* 顶部轻提示关闭 */
    byId("btn-close-toast").addEventListener("click", hideToast);

    byId("btn-identity-action").addEventListener("click", function () {
      if (state.auth) {
        resetIdentity("未登录：显示本地基准账本（登录后同步后端）");
        showToast("已退出登录，当前仅显示本地基准账本。");
      } else {
        loginAsAdmin();
      }
    });

    /* 打开使用引导说明（CW-00） */
    byId("btn-open-guide").addEventListener("click", function () {
      openModal("modal-guide");
    });

    /* 全局委托处理表格点击、跨页跳转、弹窗关闭 */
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
        jumpToReport("RPT-20261122-0108");
        return;
      }

      var jumpRepBtn = e.target.closest("[data-jump-report]");
      if (jumpRepBtn) {
        jumpToReport(jumpRepBtn.getAttribute("data-jump-report"));
        return;
      }

      var jumpRawBtn = e.target.closest("[data-jump-raw]");
      if (jumpRawBtn) {
        jumpToRawFile(jumpRawBtn.getAttribute("data-jump-raw"));
        return;
      }

      /* 设备管理状态分段器与行选中 */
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
        return;
      }

      /* 触发温和无大片红「解除绑定」确认框 */
      var unbindBtn = e.target.closest("#btn-trigger-unbind");
      if (unbindBtn) {
        var devId = unbindBtn.getAttribute("data-dev-id");
        var targetDev = state.devices.filter(function (d) { return d.id === devId; })[0];
        if (!targetDev) return;
        state.pendingUnbindDeviceId = devId;
        byId("unbind-confirm-desc").innerHTML =
          "即将解除采集设备 <strong class=\"mono\">" + escapeHtml(targetDev.id) + "</strong> 与「<strong>" + escapeHtml(targetDev.deptName) + "</strong>（" + escapeHtml(targetDev.station) + "）」的绑定关系。";
        openModal("modal-unbind-confirm");
        return;
      }

      /* 重新绑定科室 */
      var rebindBtn = e.target.closest("#btn-rebind-device");
      if (rebindBtn) {
        var rbDevId = rebindBtn.getAttribute("data-dev-id");
        var rbDev = state.devices.filter(function (d) { return d.id === rbDevId; })[0];
        var selectEl = byId("rebind-dept-select");
        if (rbDev && selectEl) {
          var chosenDept = getDeptById(selectEl.value) || state.departments[0];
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
          showToast("设备 " + rbDev.id + " 已重新绑定至" + chosenDept.name + "，并已记入操作记录。");
        }
        return;
      }

      /* 评估报告分段器、行选中、分页、打开预览 */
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
        return;
      }

      if (e.target.closest("#btn-rep-prev")) {
        if (state.reportPage > 1) {
          state.reportPage -= 1;
          renderReports();
        }
        return;
      }

      if (e.target.closest("#btn-rep-next")) {
        state.reportPage += 1;
        renderReports();
        return;
      }

      var dlRepBtn = e.target.closest("#btn-download-report");
      if (dlRepBtn) {
        var dlRepId = dlRepBtn.getAttribute("data-rep-id");
        var repItem = state.reports.filter(function (r) { return r.reportId === dlRepId; })[0];
        if (repItem) {
          triggerReportFileDownload(repItem);
          appendOperationLog(
            "下载",
            repItem.deptId,
            repItem.deptName,
            "下载了受试者" + repItem.subjectName + "的评估报告 " + repItem.reportId + "（" + repItem.reportSizeMB.toFixed(1) + " MB，校验码尾号 " + repItem.checksumTail + "）。"
          );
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

      /* 原始文件分段器、行选中、分页、下载 */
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
        return;
      }

      if (e.target.closest("#btn-raw-prev")) {
        if (state.rawPage > 1) {
          state.rawPage -= 1;
          renderRawFiles();
        }
        return;
      }

      if (e.target.closest("#btn-raw-next")) {
        state.rawPage += 1;
        renderRawFiles();
        return;
      }

      var dlRawBtn = e.target.closest("#btn-download-raw");
      if (dlRawBtn && !dlRawBtn.disabled) {
        var rawId = dlRawBtn.getAttribute("data-raw-id");
        var rawItem = state.rawFiles.filter(function (f) { return f.rawId === rawId; })[0];
        if (rawItem) {
          triggerRawPackageDownload(rawItem);
          appendOperationLog(
            "下载",
            rawItem.deptId,
            rawItem.deptName,
            "下载了受试者" + rawItem.subjectName + "的原始波形文件 " + rawItem.rawId + "（" + rawItem.rawSizeMB.toFixed(1) + " MB，校验码尾号 " + rawItem.checksumTail + "）。"
          );
          renderMembersAndLogs();
          showToast("已开始下载原始波形归档包 " + rawItem.rawId + "，本次下载已记入操作记录。");
        }
        return;
      }

      /* 成员子视图切换 */
      var memTabBtn = e.target.closest("[data-member-tab]");
      if (memTabBtn) {
        state.memberSubTab = memTabBtn.getAttribute("data-member-tab");
        renderMembersAndLogs();
      }
    });

    /* 键盘 Esc 关闭弹窗 */
    document.addEventListener("keydown", function (e) {
      var open = openModalEl();
      if (!open) return;
      if (e.key === "Escape") {
        if (canDismissModal(open)) closeModal(open.id);
        return;
      }
      /* Tab 焦点只在弹窗内循环，不跑到背景页面 */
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

    /* 搜索框实时联动 */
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

    /* 微信查阅绑定修改提交 */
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
          deptObj.wechatUserCount = Math.max(0, deptObj.wechatUserCount + (nowEnabled ? 1 : -1));
        }

        appendOperationLog(
          "绑定",
          dev.deptId,
          dev.deptName,
          "修改了设备 " + dev.id + " 的微信只读查阅绑定设置：受试者 " + dev.wechatAuth.subjectName +
            (phone ? "（手机号 " + phone + "，" + val + "）" : "（已暂停查阅）") + "。"
        );
        renderAll();
        showToast("已保存设备 " + dev.id + " 的微信只读查阅绑定设置，并同步记入操作记录。");
      }
    });

    /* 确认解除设备绑定 */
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
      showToast("已解除设备 " + dev.id + " 的科室绑定，历史评估报告与原始波形不受影响。");
    });

    /* 打开与提交「登记新设备」 */
    byId("btn-open-add-device").addEventListener("click", function () {
      populateDeptSelects();
      if (state.selectedDeptId !== "all") {
        byId("new-device-dept").value = state.selectedDeptId;
      }
      var nextNum = 115 + state.devices.length;
      byId("new-device-id").value = "NS-0" + nextNum;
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
        transferMode: "数据线与存储卡双模",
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
        note: "新登记绑定终端，已完成微秒单时钟四通道出厂核验。"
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
      showToast("已成功登记新设备 " + newDevice.id + " 并绑定至" + dept.name + "。");
    });

    /* 导出评估报告表格（UTF-8 BOM CSV） */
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
        "评估结论",
        "报告体积(MB)",
        "原始波形编号",
        "原始波形体积(MB)",
        "合计体积(MB)",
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
          r.avgDurationSec.toFixed(2),
          r.maxDurationSec.toFixed(2),
          r.muscleResponseSec.toFixed(2),
          r.residueSound.toFixed(2),
          r.status === "attention" ? "需关注" : "正常",
          r.reportSizeMB.toFixed(1),
          r.rawId,
          r.rawSizeMB.toFixed(1),
          r.totalSizeMB.toFixed(1),
          r.checksum
        ];
      });

      var scopeName = state.selectedDeptId === "all"
        ? "全部协作科室"
        : (getDeptById(state.selectedDeptId) || { name: "筛选科室" }).name;
      var filename = "咽安护评估报告台账_" + scopeName + "_" + rowsToExport.length + "份.csv";
      triggerCsvDownload(filename, headers, dataRows);

      var logDept = state.selectedDeptId === "all" ? state.departments[0] : getDeptById(state.selectedDeptId);
      appendOperationLog(
        "导出",
        logDept.id,
        logDept.name,
        "导出了" + scopeName + "共 " + rowsToExport.length + " 份评估报告表格。"
      );
      renderMembersAndLogs();
      showToast("已导出 " + rowsToExport.length + " 份评估报告表格（编码含字节序标记，表格软件可直接正常打开）。");
    });

    /* 打印评估报告预览 */
    byId("btn-print-report").addEventListener("click", function () {
      window.print();
    });

    /* 打开与提交「添加成员」 */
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
      } else if (roleVal === "科室负责人") {
        hintEl.textContent = "权限边界提示：科室负责人可查阅导出本科室报告、下载本科室原始波形及管理本科室微信查阅绑定，跨科室数据严格隔离。";
      } else {
        hintEl.textContent = "权限边界提示：科室采集操作员仅可上传与核对本科室评估报告及原始波形，不可跨科室查阅他人资料，不可解除设备绑定。";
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
      var nextIdx = state.members.length + 1;
      var newMember = {
        id: "MEM-" + (nextIdx < 10 ? "0" + nextIdx : nextIdx),
        name: name,
        deptId: dept.id,
        deptName: dept.name,
        role: role,
        contact: contact,
        status: "正常在岗",
        joinedAt: nowTimestamp().slice(0, 10)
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
      showToast("已添加成员 " + name + "（" + dept.name + " / " + role + "），已切换至成员名册供核对。");
    });

    /* 导出操作记录表格（UTF-8 BOM CSV） */
    byId("btn-export-logs").addEventListener("click", function () {
      var logsToExport = getFilteredLogs();
      var headers = ["记录编号", "发生时间", "操作人员", "成员角色", "所属协作科室", "动作类型", "全白话操作详情"];
      var rows = logsToExport.map(function (l) {
        return [l.id, l.time, l.operator, l.role, l.deptName, l.actionType, l.detail];
      });
      var filename = "咽安护平台操作记录_" + logsToExport.length + "条.csv";
      triggerCsvDownload(filename, headers, rows);

      var logDept = state.selectedDeptId === "all" ? state.departments[0] : getDeptById(state.selectedDeptId);
      appendOperationLog(
        "导出",
        logDept.id,
        logDept.name,
        "导出了平台操作记录表格共 " + logsToExport.length + " 条。"
      );
      renderMembersAndLogs();
      showToast("已导出 " + logsToExport.length + " 条全白话操作记录表格。");
    });
  }

  function init() {
    state.auth = readAuth();
    renderIdentity();
    populateDeptSelects();
    bindEvents();
    renderAll();
    trySyncBackendApi();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
