import { biomarkerRows, escape, fmt, measurement, syncBadge, syncLabel } from "./utils.js";
import { icon } from "./icons.js";

const stepLabels = ["定位患者", "审阅评估单", "核对切片", "签发处方"];
const stageLabels = { WAIT_SLP: "待言语治疗师", WAIT_DOCTOR: "待医生", WAIT_NURSE: "待护士回访", CLOSED: "已结单" };
const riskLabels = { red: "高危红标", yellow: "关注黄标", normal: "常规" };
const channelLabels = { ref: "参考", emg1: "肌电 1", emg2: "肌电 2", mic: "声学", pdt: "机械" };
const eventLabels = { delay: "疑似延迟", wet_cough: "疑似湿音", wet_voice: "疑似湿音", normal: "未触发事件规则", artifact: "疑似伪影" };
const closedTicket = t => t.workflow_stage === "CLOSED" || ["RESOLVED", "ARTIFACT_DISMISSED"].includes(t.status);
const risk = p => Object.hasOwn(riskLabels, p.alert_level) ? p.alert_level : "normal";
const syncRisk = p => Boolean(p.latest_is_offline_capture || p.latest_abnormal_shutdown || p.latest_sync_status && p.latest_sync_status !== "synced" || p.pending_sync_count || p.daily_training?.some(d => d.sync_attention_count));
const patientSync = p => [
  p.latest_session_id ? syncLabel({
    sync_status: p.latest_sync_status, is_offline_capture: p.latest_is_offline_capture,
    abnormal_shutdown: p.latest_abnormal_shutdown,
  }) : "暂无同步会话",
  p.pending_sync_count ? `设备待同步 ${fmt(p.pending_sync_count)} 项` : "",
].filter(Boolean).join(" / ");
const impedance = p => `${measurement(p.max_impedance_kohm, 1, " kΩ")}${p.electrode_detached ? " · 脱落需随访" : ""}`;
const patientTitle = p => `${escape(p.masked_name)} <span class="subtle">${escape(p.patient_code)}</span>`;
const elapsedSeconds = start => Math.floor((performance.now() - start) / 1000);
const timeLabel = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const field = (label, name, min, max, step = 1) => `<label>${label}<input type="number" name="${name}" min="${min}" max="${max}" step="${step}" required></label>`;

function ticketCategory(t) {
  if (t.alert_type === "electrode_detached") return ["yellow", "电极脱落随访（≥50 kΩ）", "power-off"];
  if (t.alert_type === "wet_voice_aspiration" && (t.review_alert_level === "red" || t.severity === "high")) return ["red", "疑似吞咽高危／误吸复核", "flag"];
  if (t.alert_type === "wet_voice_aspiration") return ["yellow", "疑似吞咽异常／关注黄标", "flag"];
  return [t.severity === "high" ? "red" : "yellow", "其他设备或临床关注", "clipboard-list"];
}

function dailySummary(patient) {
  if (!patient.daily_training?.length) return '<span class="subtle">—</span>';
  return patient.daily_training.map(d => `<div class="daily-values">
    <span>吞咽 <strong>${fmt(d.total_swallows)} 次</strong></span>
    <span>顺畅率 <strong>${measurement(d.smooth_rate_pct, 1, "%")}</strong></span>
    <span>疑似 <strong>${fmt(d.suspected_count)} 次</strong></span>
    ${d.sync_attention_count ? `<strong class="attention-text">${fmt(d.sync_attention_count)} 次会话需查同步</strong>` : ""}
  </div>`).join("");
}

function patientRow(p) {
  const level = risk(p);
  const latest = {
    sync_status: p.latest_sync_status,
    is_offline_capture: p.latest_is_offline_capture,
    abnormal_shutdown: p.latest_abnormal_shutdown,
  };
  return `<article class="nurse-patient">
    <div><h3>${patientTitle(p)}</h3><span class="risk ${level}">${icon(level === "normal" ? "clipboard-check" : "flag")}${escape(p.current_grade)} 级 · ${riskLabels[level]}</span></div>
    <div class="nurse-daily">${dailySummary(p)}</div>
    <div><div class="patient-sync">${p.latest_session_id ? syncBadge(latest) : `<span class="sync-chip">${icon("cloud-off", "icon-sm")}暂无同步会话</span>`}
      ${p.pending_sync_count ? `<span class="sync-chip attention">${icon("cloud-upload", "icon-sm")}设备待同步 ${fmt(p.pending_sync_count)} 项</span>` : ""}</div>
      <p class="${p.electrode_detached ? "attention-text" : "subtle"}">${icon(p.electrode_detached ? "power-off" : "heart-pulse", "icon-sm")}五点最大阻抗 ${impedance(p)}</p>
      <details><summary><span class="when-closed">查看五点读数</span><span class="when-open">收起五点读数</span></summary><dl class="electrodes">${Object.entries(channelLabels).map(([key, label]) =>
        `<div><dt>${label}</dt><dd>${measurement(p.device_impedance_detail?.[key], 1, " kΩ")}</dd></div>`).join("")}</dl></details></div>
    <div class="nurse-actions"><button type="button" ${level === "red" ? 'class="primary" ' : ""}data-action="start" data-id="${p.patient_id}" ${p.latest_session_id ? "" : "disabled"}>${icon("heart-pulse", "icon-sm")}启动 2 分钟复核流</button>
      <button type="button" data-action="tickets" data-id="${p.patient_id}">${icon("clipboard-list", "icon-sm")}查看 MDT 工单（${fmt(p.pending_tickets)} 待处理）</button></div>
  </article>`;
}

function ticketRow(ticket, draft, saving) {
  const [severity, title, categoryIcon] = ticketCategory(ticket);
  const stage = closedTicket(ticket) ? "CLOSED" : ticket.workflow_stage;
  return `<article class="ticket">
    <div><span class="risk ${severity}">${icon(categoryIcon)}${title}</span>
    <h3>${patientTitle(ticket)}</h3><p class="subtle">${escape(ticket.alert_code)} · <span title="${escape(stage)}">${escape(stageLabels[stage] ?? stage)}</span></p></div>
    ${stage === "CLOSED" ? `<p>${icon("clipboard-check", "icon-sm")}工单已结单。</p>` : `<form data-form="reply" data-id="${ticket.alert_id}">
    <fieldset ${saving ? "disabled" : ""}><label>回访内容<textarea name="reply_text" maxlength="500" required rows="2">${escape(draft ?? "")}</textarea></label>
    <div class="reply-actions"><button type="submit" name="close_ticket" value="">${icon("clipboard-plus", "icon-sm")}仅回复</button>
    <button type="submit" class="primary" name="close_ticket" value="1">${icon("clipboard-check", "icon-sm")}回复并结单</button></div></fieldset></form>`}
  </article>`;
}

function assessmentHTML(a) {
  const q = a.quality_gate;
  const warnings = [
    q.electrode_detached && "电极脱落", q.unsynced && "未完成同步", q.is_offline_capture && "离线采集",
    q.abnormal_shutdown && "异常断电", q.missing_marker && "缺失 Marker 提示",
  ].filter(Boolean);
  return `<h3>疑似吞咽异常 ${fmt(a.suspected_count)} 次，建议结合 VFSS/FEES 复核</h3>
  <p>有效 ${fmt(a.valid_count)} 次 ／ 总吞咽 ${fmt(a.total_swallows)} 次 ／ 顺畅率 ${measurement(a.smooth_rate_pct, 1, "%")}</p>
  ${warnings.length
    ? `<p class="quality quality-warning"><strong>${icon("flag", "icon-sm")}数据质量门控</strong> ${warnings.join(" · ")}</p>`
    : `<p class="quality"><span class="risk normal">${icon("clipboard-check", "icon-sm")}质量正常</span></p>`}
  <div class="table-scroll" tabindex="0" role="region" aria-label="暂定阈值指标表"><table aria-label="暂定阈值指标"><thead><tr><th>指标</th><th>记录值</th><th>项目门槛</th><th>规则命中</th></tr></thead>
  <tbody>${biomarkerRows(a)}</tbody></table></div>`;
}

function drawClip(container, clip) {
  const channels = clip.channels || {};
  const rows = [["emg1_uv", "sEMG 1", "μV"], ["emg2_uv", "sEMG 2", "μV"],
    channels.vib_v?.length ? ["vib_v", "机械振动", "V"] : ["pressure_kpa", "机械振动", "kPa"],
    ["audio_db", "声学包络", "dB"]];
  const span = Math.min(5, clip.window_sec || 5);
  for (const [key, label, unit] of rows) {
    const line = document.createElement("div");
    line.className = "trace-row";
    const caption = document.createElement("strong");
    caption.textContent = `${label} (${unit})`;
    line.append(caption);
    const points = (channels[key] || []).map((y, i) => ({
      t: channels.times?.[i] ?? (clip.sample_rate_hz > 0 ? i / clip.sample_rate_hz : NaN), y,
    })).filter(({t, y}) => Number.isFinite(t) && t >= 0 && t <= span && Number.isFinite(y));
    if (points.length < 2) {
      line.append(document.createTextNode("暂无有效样点"));
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = 960; canvas.height = 78;
      canvas.setAttribute("aria-label", `${label}只读波形预览`);
      line.append(canvas);
      const ctx = canvas.getContext("2d");
      const low = Math.min(...points.map(p => p.y));
      const high = Math.max(...points.map(p => p.y));
      ctx.strokeStyle = "#dbe5e8";
      for (let sec = 0; sec <= span; sec++) {
        ctx.beginPath(); ctx.moveTo(sec / span * canvas.width, 0); ctx.lineTo(sec / span * canvas.width, canvas.height); ctx.stroke();
      }
      ctx.beginPath();
      ctx.strokeStyle = "#0f766e"; ctx.lineWidth = 2;
      for (const [i, {t, y}] of points.entries()) {
        const x = t / span * canvas.width;
        const height = high === low ? 39 : 70 - (y - low) / (high - low) * 62;
        if (i === 0) ctx.moveTo(x, height);
        else ctx.lineTo(x, height);
      }
      ctx.stroke();
    }
    container.append(line);
  }
}

const prescriptionForm = () => `<form class="nurse-form" data-form="prescription">
  ${field("IDDSI 液体（0–4）", "iddsi_liquid_level", 0, 4)}
  ${field("IDDSI 食物（3–7）", "iddsi_food_level", 3, 7)}
  ${field("单口量上限（mL）", "bolus_limit_ml", 3, 20)}
  ${field("CTAR 每日组数", "ctar_sets_per_day", 1, 6)}
  ${field("CTAR 每组次数", "ctar_reps_per_set", 3, 15)}
  ${field("CTAR 保持秒数", "ctar_hold_sec", 3, 15)}
  <label>复诊时间（北京时间 UTC+8）<input name="followup_date" type="datetime-local" required></label>
  <label>医嘱备注<textarea name="doctor_note" rows="2"></textarea></label>
  <div class="form-wide"><button type="submit" class="primary">${icon("clipboard-plus", "icon-sm")}确认签发处方</button></div>
</form>`;

function scalesHTML() {
  return `<details class="scale-panel"><summary>${icon("clipboard-list", "icon-sm")}床旁量表快捷录入（可选）</summary>
  <h3>洼田 30 mL 饮水试验</h3>
  <form class="nurse-form" data-form="wst">
    ${field("耗时（秒）", "elapsed_sec", 0.01, 120, 0.01)}
    ${field("吞咽次数", "swallow_count", 1, 10)}
    <label>呛咳记录<select name="choking_level" required><option value="">请选择</option>
      <option value="none">无</option><option value="mild">轻度</option><option value="frequent_incomplete">频繁／未完成</option></select></label>
    <div class="form-wide"><button type="button" data-action="stopwatch">${icon("heart-pulse", "icon-sm")}启动秒表</button>
    <output data-stopwatch>0.00 秒</output> <button type="submit">${icon("clipboard-check", "icon-sm")}保存 WST 分级</button> <output data-wst-result></output></div>
  </form>
  <h3>V-VST / FOIS</h3>
  <form class="nurse-form" data-form="vvst">
    <table class="form-wide"><thead><tr><th>容积</th><th>IDDSI 0</th><th>IDDSI 2</th><th>IDDSI 4</th></tr></thead><tbody>
    ${[5, 10, 20].map(ml => `<tr><th>${ml} mL</th>${[0, 2, 4].map(level =>
      `<td><select name="matrix-${ml}-${level}" aria-label="${ml} mL，IDDSI ${level}"><option value="">未测</option><option value="clear">未见安全／效率异常</option><option value="safety">安全性提示</option><option value="efficiency">效率提示</option><option value="both">两项均提示</option></select></td>`).join("")}</tr>`).join("")}
    </tbody></table>
    ${field("记录的推荐液体级别", "recommended_iddsi_liquid", 0, 4)}
    ${field("记录的推荐单口量（mL）", "recommended_bolus_ml", 3, 20)}
    ${field("FOIS 级别（1–7）", "fois_level", 1, 7)}
    <div class="form-wide"><button type="submit">${icon("clipboard-check", "icon-sm")}保存 V-VST / FOIS</button>
    <button type="button" data-action="apply-draft" hidden>${icon("clipboard-plus", "icon-sm")}带入处方表单</button> <output data-vvst-result></output></div>
  </form></details>`;
}

export function renderNurse({ view, api, active, user, showStatus, context, remember, professional }) {
  view.innerHTML = `<section class="nurse-page">
    <header class="nurse-heading"><div><h1>护士监测页</h1><p class="subtle"><span data-day>正在读取今日监测…</span><span data-updated></span></p></div>
    <div class="nurse-heading-actions"><button type="button" data-action="tickets">${icon("clipboard-list", "icon-sm")}全部工单</button>
    <button type="button" data-action="refresh">${icon("refresh-cw", "icon-sm")}<span data-refresh-label>刷新监测</span></button></div></header>
    <div class="nurse-kpis" role="group" data-kpis aria-label="按关键指标筛选"></div><div class="nurse-filters" role="group" data-filters aria-label="按状态筛选"></div>
    <p data-message role="status" hidden></p><dialog data-flow class="nurse-flow" aria-labelledby="nurse-flow-title"></dialog>
    <section class="nurse-panel"><h2 class="icon-heading">${icon("users-round")}每日患者监测</h2><div data-patients></div></section>
    <dialog class="nurse-panel ticket-dialog" data-queue aria-labelledby="ticket-dialog-title"><header class="queue-heading"><h1 class="icon-heading dialog-title" id="ticket-dialog-title" tabindex="-1">${icon("clipboard-list")}MDT 工单与回访</h1><div class="queue-heading-actions"><button type="button" data-action="tickets" data-all-tickets>${icon("clipboard-list", "icon-sm")}全部工单</button><button type="button" data-action="close-tickets">关闭</button></div></header>
    <p class="subtle" data-ticket-scope></p><div data-tickets></div></dialog></section>`;
  const root = view.firstElementChild;
  const get = key => root.querySelector(`[data-${key}]`);
  const panel = get("flow");
  const queue = get("queue");
  const talk = (message, target = get("message")) => {
    target.textContent = message;
    target.hidden = !message;
  };
  let patients = [], tickets = [], filter = "all", ticketPatient = null, flow = context.nurseFlow || null, stopwatchStarted, refreshId = 0;
  let pendingHighRisk = 0, pendingTotal = 0;
  let timer = null;
  const replyDrafts = new Map();
  const pendingReplies = new Set();
  const filters = {
    all: ["全部", () => true, "clipboard-list"], red: ["高危红标", p => risk(p) === "red", "flag"],
    yellow: ["关注黄标", p => risk(p) === "yellow", "flag"], electrode: ["电极脱落", p => p.electrode_detached, "power-off"],
    sync: ["未同步或离线", syncRisk, "cloud-off"],
  };
  const updateStatus = () => showStatus("上位机至云端：已读取监测状态");

  function drawMonitoring() {
    const metrics = [
      ["高危红标患者", patients.filter(filters.red[1]).length, "red", "flag", "red"], ["关注黄标患者", patients.filter(filters.yellow[1]).length, "yellow", "flag", "yellow"],
      ["电极脱落需随访", patients.filter(filters.electrode[1]).length, "yellow", "power-off", "electrode"], ["同步异常患者", patients.filter(filters.sync[1]).length, "normal", "cloud-off", "sync"],
    ];
    get("kpis").innerHTML = metrics.map(([label, value, color, iconName, key]) =>
      `<button type="button" class="nurse-kpi" data-action="filter" data-key="${key}" aria-pressed="${key === filter}"><span class="kpi-label">${icon(iconName, "icon-sm")}${label}</span><strong class="${color}">${value}</strong></button>`).join("");
    get("filters").innerHTML = Object.entries(filters).map(([key, [label, predicate, iconName]]) =>
      `<button data-action="filter" data-key="${key}" aria-pressed="${key === filter}" type="button">${icon(iconName, "icon-sm")}${label}
        <span class="count">${patients.filter(predicate).length}</span></button>`).join("")
      + '<span class="help-dot" role="img" tabindex="0" title="告警为暂定复核标记，单次疑似仅黄标" aria-label="告警为暂定复核标记，单次疑似仅黄标">?</span>';
    const shown = patients.filter(filters[filter][1]);
    get("patients").classList.toggle("no-daily", !shown.some(p => p.daily_training?.length));
    get("patients").innerHTML = shown.map(patientRow).join("") || "<p class='subtle'>暂无符合筛选条件的患者。</p>";
  }

  function drawTickets() {
    const ticketsBox = get("tickets");
    const activeEl = document.activeElement;
    let restoreFocus = null;
    if (activeEl && ticketsBox.contains(activeEl)) {
      const activeForm = activeEl.closest("form[data-id]");
      if (activeForm && activeEl.name) {
        restoreFocus = {
          id: activeForm.dataset.id,
          name: activeEl.name,
          start: typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null,
          end: typeof activeEl.selectionEnd === "number" ? activeEl.selectionEnd : null,
        };
      }
    }
    const selected = patients.find(p => p.patient_id === ticketPatient);
    queue.querySelector("[data-all-tickets]").hidden = ticketPatient == null;
    get("ticket-scope").textContent = selected
      ? `${selected.masked_name} / ${selected.patient_code} 的工单`
      : `全部患者的近期工单 · 全部未结 ${pendingTotal} 项${pendingHighRisk ? ` · 待处理高危红标 ${pendingHighRisk} 项` : ""}`;
    ticketsBox.innerHTML = tickets.filter(t => ticketPatient == null || ticketPatient === t.patient_id)
      .sort((a, b) => Number(closedTicket(a)) - Number(closedTicket(b)))
      .map(t => ticketRow(t, replyDrafts.get(String(t.alert_id)), pendingReplies.has(String(t.alert_id)))).join("") || "<p class='subtle'>暂无相关工单。</p>";
    if (restoreFocus) {
      const fieldEl = ticketsBox.querySelector(`form[data-id="${restoreFocus.id}"] [name="${restoreFocus.name}"]`);
      if (fieldEl && !fieldEl.disabled) {
        fieldEl.focus({ preventScroll: true });
        if (restoreFocus.start !== null && typeof fieldEl.setSelectionRange === "function") {
          fieldEl.setSelectionRange(restoreFocus.start, restoreFocus.end ?? restoreFocus.start);
        }
      }
    }
  }

  async function refresh() {
    const request = ++refreshId;
    const refreshBtn = root.querySelector('[data-action="refresh"]');
    const refreshLabel = get("refresh-label");
    if (refreshBtn) refreshBtn.disabled = true;
    if (refreshLabel) refreshLabel.textContent = "刷新中…";
    try {
      const [triage, queue] = await Promise.all([api("hospital/triage?daily_monitoring=true"), api("hospital/mdt-tickets")]);
      if (!active() || request !== refreshId) return;
      patients = triage.patients;
      tickets = queue.tickets;
      pendingHighRisk = queue.pending_high_risk;
      pendingTotal = queue.pending_total;
      get("day").textContent = `${triage.monitoring_date} ／ 北京时间`;
      get("updated").textContent = ` · 最近更新 ${new Date().toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false })}`;
      drawMonitoring(); drawTickets(); updateStatus();
    } catch (error) {
      if (active() && request === refreshId) talk(error.message);
    } finally {
      if (active() && request === refreshId) {
        if (refreshBtn?.isConnected) refreshBtn.disabled = false;
        if (refreshLabel?.isConnected) refreshLabel.textContent = "刷新监测";
      }
    }
  }

  function updateTimers() {
    if (!flow) return;
    const seconds = flow.elapsed ?? elapsedSeconds(flow.started);
    const clock = get("clock");
    if (clock) {
      clock.textContent = `${flow.receipt ? "实际耗时" : "已用时间"} ${timeLabel(seconds)}${seconds > 120 ? " · 已超时" : ""}`;
      clock.classList.toggle("attention-text", seconds > 120);
    }
    if (stopwatchStarted != null && get("stopwatch")) {
      get("stopwatch").textContent = `${((performance.now() - stopwatchStarted) / 1000).toFixed(2)} 秒`;
    }
  }
  function syncTimer() {
    const needed = Boolean((flow && !flow.receipt) || stopwatchStarted != null);
    if (needed && !timer) timer = setInterval(updateTimers, 125);
    else if (!needed && timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function drawFlow() {
    const f = flow;
    panel.innerHTML = `<header class="flow-heading"><div><h1 class="icon-heading dialog-title" id="nurse-flow-title" tabindex="-1">${icon("heart-pulse")}2 分钟复核流</h1><p>${patientTitle(f.patient)}</p></div>
      <div><strong data-clock></strong> <button type="button" data-action="exit">${icon("clipboard-list", "icon-sm")}${f.receipt ? "关闭回执" : "退出复核"}</button></div></header>
      <ol class="flow-steps">${stepLabels.map((label, index) => `<li class="${index < f.step ? "done" : ""}" ${index === f.step ? 'aria-current="step"' : ""}>${index < f.step ? icon("clipboard-check", "icon-xs") : index + 1} ${label}</li>`).join("")}</ol>
      <div data-flow-body></div><p data-flow-message role="status" hidden></p>
      ${f.receipt ? "" : `<div class="flow-nav">${f.step > 0 ? '<button type="button" data-action="back">上一步</button>' : ""}
      ${f.step < 3 ? `<button class="primary" type="button" data-action="next" ${f.loading ? "disabled" : ""}>${icon(["clipboard-list", "audio-waveform", "clipboard-plus"][f.step], "icon-sm")}${["审阅评估单", "下钻 5.0s 切片核验", "进入处方签发"][f.step]}</button>` : ""}</div>`}`;
    if (!panel.open) panel.showModal();
    panel.querySelector("h1")?.focus({ preventScroll: true });
    updateTimers();
    const body = get("flow-body");
    if (f.receipt) {
      const r = f.receipt;
      const previews = r.multi_terminal_preview;
      body.innerHTML = `<div class="receipt"><h3>${icon("clipboard-check")}处方签发成功 · 版本 v${fmt(r.version_id)}</h3><p>${escape(r.signed_by)} 已签发</p>
        <dl><dt>长辈端配餐提示</dt><dd>${escape(previews.elderly_04_headline)} · ${previews.elderly_04_formula.map(s => escape(s.label)).join(" / ")}</dd>
        <dt>家属端 200 mL 增稠用量</dt><dd>${escape(previews.family_27_200ml_scoops)}</dd>
        <dt>医护端</dt><dd>处方 #${fmt(r.prescription_id)} 已写回病历 · v${fmt(r.version_id)}</dd></dl></div>`;
    } else if (f.step === 0) {
      body.innerHTML = `<p><span class="risk ${risk(f.patient)}">${riskLabels[risk(f.patient)]}</span> ${patientSync(f.patient)}</p>
        <p>五点最大阻抗 ${impedance(f.patient)} · 待处理 MDT 工单 ${fmt(f.patient.pending_tickets)} 件</p>`;
    } else if (f.step === 1) {
      body.innerHTML = assessmentHTML(f.assessment);
    } else if (f.step === 2) {
      body.innerHTML = `<p class="subtle">${user.role === "nurse" ? "护士复核仅做 5s 切片快速核对，完整精读改判由医生/SLP 在专业详情页完成。" : "快速核对已上传切片。完整精读与改判在专业详情页进行。"}</p>
        ${user.role !== "nurse" ? `<button type="button" data-action="professional">${icon("audio-waveform", "icon-sm")}进入专业详情页</button>` : ""}
        ${f.clips.length ? `<label class="clip-picker">选择切片 <select data-clip>${f.clips.map(c =>
          `<option value="${c.clip_id}" ${f.clip?.clip_id === c.clip_id ? "selected" : ""}>${escape(c.clip_code)} · ${eventLabels[c.ai_category] || "待核对"}</option>`).join("")}</select></label>
          <p><strong>${eventLabels[f.clip.ai_category] || "事件待核对"}</strong> · ${escape(f.clip.trigger_time_label)} · 只读窗口 ${fmt(Math.min(5, f.clip.window_sec), 1)} s</p>
          <div class="traces" data-traces></div><p class="subtle">通道各自缩放，供核对已上传片段。</p>` : '<p>本会话没有已上传可核对的切片。</p>'}`;
      if (f.clip) drawClip(get("traces"), f.clip);
    } else {
      body.innerHTML = `<h3>签发 IDDSI / CTAR 处方</h3><p class="subtle">按已确认的临床方案填写。签发后同步到长辈与家属端。</p>${prescriptionForm()}${scalesHTML()}`;
      for (const [name, value] of Object.entries(f.form ?? {})) body.querySelector(`[name="${name}"]`).value = value;
    }
  }

  function closeFlow() {
    if (!flow || flow.saving) return;
    const hasUnsaved = Boolean(!flow.receipt && (flow.step === 3 || Object.keys(flow.form ?? {}).length));
    if (hasUnsaved && !window.confirm("退出复核会丢失本次已填写的内容，确定退出吗？")) return;
    flow = null;
    context.nurseFlow = null;
    stopwatchStarted = null;
    syncTimer();
    if (panel.open) panel.close();
    panel.replaceChildren();
    updateStatus();
  }

  function openTickets(patientId) {
    ticketPatient = patientId ? Number(patientId) : null;
    drawTickets();
    if (!queue.open) queue.showModal();
    queue.querySelector("h1")?.focus({ preventScroll: true });
  }

  function closeTickets() {
    if (queue.open) queue.close();
    ticketPatient = null;
  }

  async function next() {
    const f = flow;
    if (f.loading || f.step >= 3) return;
    f.loading = true;
    panel.querySelector('[data-action="next"]').disabled = true;
    try {
      if (f.step === 0) {
        f.assessment = await api(`hospital/patients/${f.patient.patient_id}/assessment`);
        if (!active() || flow !== f) return;
        if (context.sessionId !== f.assessment.session_id) remember({ sessionId: f.assessment.session_id, clipId: null });
      } else if (f.step === 1) {
        const waveforms = await api(`hospital/sessions/${f.assessment.session_id}/waveforms`);
        if (!active() || flow !== f) return;
        f.clips = waveforms.clips;
        f.clip = f.clips.find(c => c.clip_id === context.clipId) ?? f.clips[0];
        remember({ clipId: f.clip?.clip_id ?? null });
      }
      f.step++;
      f.loading = false;
      drawFlow(); updateStatus();
    } catch (error) {
      if (!active() || flow !== f) return;
      f.loading = false;
      panel.querySelector('[data-action="next"]').disabled = false;
      talk(error.message, get("flow-message"));
    }
  }

  root.addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action, id, key } = button.dataset;
    if (action === "filter") {
      filter = key;
      drawMonitoring();
      const target = button.classList.contains("nurse-kpi") ? get("kpis") : get("filters");
      target.querySelector(`[data-key="${key}"]`)?.focus();
    }
    if (action === "refresh") refresh();
    if (action === "tickets") openTickets(id);
    if (action === "close-tickets") closeTickets();
    if (action === "start") {
      if (flow?.saving) return;
      if (queue.open) closeTickets();
      const patient = patients.find(p => p.patient_id === Number(id));
      if (context.patientId !== patient.patient_id || context.sessionId !== patient.latest_session_id) {
        remember({ patientId: patient.patient_id, sessionId: patient.latest_session_id, clipId: null });
      }
      flow = { patient, step: 0, started: performance.now() };
      context.nurseFlow = flow;
      stopwatchStarted = null;
      drawFlow(); syncTimer();
    }
    if (action === "exit") closeFlow();
    if (action === "next") next();
    if (action === "back" && !flow.saving && !flow.loading) {
      if (flow.step === 3) flow.form = Object.fromEntries(new FormData(panel.querySelector('[data-form="prescription"]')));
      stopwatchStarted = null;
      flow.step--; context.nurseFlow = flow; drawFlow(); syncTimer();
    }
    if (action === "professional") {
      if (flow?.step === 3) {
        const rxForm = panel.querySelector('[data-form="prescription"]');
        if (rxForm) flow.form = Object.fromEntries(new FormData(rxForm));
      }
      context.nurseFlow = flow;
      professional();
    }
    if (action === "stopwatch") {
      if (stopwatchStarted == null) {
        stopwatchStarted = performance.now();
        button.innerHTML = `${icon("heart-pulse", "icon-sm")}停止秒表`;
      }
      else {
        button.form.elements.elapsed_sec.value = ((performance.now() - stopwatchStarted) / 1000).toFixed(2);
        stopwatchStarted = null;
        button.innerHTML = `${icon("heart-pulse", "icon-sm")}启动秒表`;
        get("stopwatch").textContent = `${button.form.elements.elapsed_sec.value} 秒`;
      }
      syncTimer();
    }
    if (action === "apply-draft" && flow.draft) {
      const form = panel.querySelector('[data-form="prescription"]');
      form.elements.iddsi_liquid_level.value = flow.draft.iddsi_liquid_level;
      form.elements.bolus_limit_ml.value = flow.draft.bolus_limit_ml;
      form.elements.iddsi_liquid_level.focus();
    }
  });

  root.addEventListener("change", event => {
    if (!event.target.matches("[data-clip]")) return;
    flow.clip = flow.clips.find(clip => clip.clip_id === Number(event.target.value));
    remember({ clipId: flow.clip.clip_id });
    drawFlow(); get("clip").focus(); updateStatus();
  });

  root.addEventListener("input", event => {
    if (event.target.matches('form[data-form="reply"] textarea')) {
      replyDrafts.set(event.target.form.dataset.id, event.target.value);
    } else if (flow && event.target.closest('form[data-form="prescription"]')) {
      const rxForm = event.target.closest('form[data-form="prescription"]');
      flow.form = Object.fromEntries(new FormData(rxForm));
      context.nurseFlow = flow;
    }
  });

  root.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target, kind = form.dataset.form, f = flow;
    const submits = [...form.querySelectorAll('button[type="submit"]')];
    const submit = event.submitter ?? submits[0];
    if (submit.disabled || (kind === "reply" ? pendingReplies.has(form.dataset.id) : f.saving)) return;
    const fields = Object.fromEntries(new FormData(form, event.submitter));
    if (kind === "reply" && fields.close_ticket && !window.confirm("回复并结单后工单将关闭，确定提交吗？")) return;
    submits.forEach(button => { button.disabled = true; });
    if (kind === "prescription") f.saving = true;
    const send = (path, body) => api(`hospital/${path}`, { method: "POST", body });
    try {
      if (kind === "reply") {
        const reply = fields.reply_text.trim();
        if (!reply) throw new Error("请填写回访内容。");
        pendingReplies.add(form.dataset.id);
        form.querySelector("fieldset").disabled = true;
        await send(`mdt-tickets/${form.dataset.id}/reply`, { reply_text: reply, close_ticket: Boolean(fields.close_ticket) });
        if (!active()) return;
        replyDrafts.delete(form.dataset.id);
        const replyInput = get("tickets").querySelector(`form[data-id="${form.dataset.id}"] textarea`);
        if (replyInput) replyInput.value = "";
        talk(fields.close_ticket ? "回访已提交并结单，已同步至家属端。" : "回访已提交并同步至家属端。");
        await refresh();
        return;
      }
      const patient_id = f.patient.patient_id;
      if (kind === "prescription") {
        const body = Object.fromEntries(Object.entries(fields).map(([name, value]) =>
          [name, name === "followup_date" ? value.replace("T", " ") : name === "doctor_note" ? value : Number(value)]));
        const result = await send("prescriptions", { ...body, patient_id });
        if (!active() || flow !== f) return;
        f.elapsed = elapsedSeconds(f.started);
        f.receipt = result;
        context.nurseFlow = f;
        syncTimer();
        drawFlow();
      } else if (kind === "wst") {
        const result = await send("scales/wst", { patient_id, elapsed_sec: Number(fields.elapsed_sec), swallow_count: Number(fields.swallow_count), choking_level: fields.choking_level });
        if (active() && flow === f && form.isConnected) get("wst-result").textContent = result.grade_label;
      } else {
        const matrix_results = {};
        for (const [name, value] of Object.entries(fields)) {
          if (!name.startsWith("matrix-") || !value) continue;
          const [, ml, level] = name.split("-");
          matrix_results[ml] ??= {};
          matrix_results[ml][`iddsi${level}`] = { safety_issue: ["safety", "both"].includes(value), efficiency_issue: ["efficiency", "both"].includes(value) };
        }
        if (!Object.keys(matrix_results).length) throw new Error("请至少录入一项已完成的 V-VST 观察。");
        const result = await send("scales/vvst-fois", { patient_id, matrix_results, fois_level: Number(fields.fois_level),
          recommended_iddsi_liquid: Number(fields.recommended_iddsi_liquid), recommended_bolus_ml: Number(fields.recommended_bolus_ml) });
        if (active() && flow === f && form.isConnected) {
          f.draft = result.prescription_draft;
          get("vvst-result").textContent = `FOIS ${result.fois_level} 级已保存`;
          panel.querySelector('[data-action="apply-draft"]').hidden = false;
        }
      }
    } catch (error) {
      if (active() && (kind === "reply" || form.isConnected)) talk(error.message, kind === "reply" ? get("message") : get("flow-message"));
    } finally {
      if (kind === "prescription") f.saving = false;
      if (kind === "reply") {
        pendingReplies.delete(form.dataset.id);
        const fieldset = get("tickets").querySelector(`form[data-id="${form.dataset.id}"] fieldset`);
        if (fieldset) fieldset.disabled = false;
      }
      submits.forEach(button => { button.disabled = false; });
    }
  });
  panel.addEventListener("cancel", event => {
    event.preventDefault();
    closeFlow();
  });
  queue.addEventListener("cancel", event => {
    event.preventDefault();
    closeTickets();
  });
  if (flow) {
    drawFlow();
    syncTimer();
  }
  refresh();
  return () => {
    if (panel.open) panel.close();
    if (queue.open) queue.close();
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
