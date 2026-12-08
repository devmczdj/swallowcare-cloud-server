import { dateLabel, escape, fmt, measurement, syncLabel, timeText } from "./utils.js";
import { icon } from "./icons.js";
import { channelsFor, drawEnvelopeSpectrum, drawWaveforms } from "./professional-waveform.js";
import { clearDraft, loadDraft, saveDraft } from "./clinical-draft.js";

const grades = [["normal", "正常"], ["delay", "疑似延迟"], ["wet_voice", "疑似湿音"], ["artifact", "伪影"]];
const gradeLabels = Object.fromEntries(grades);
const gradeIcons = { normal: "clipboard-check", delay: "heart-pulse", wet_voice: "flag", artifact: "power-off" };
const snippets = [
  "存在疑似咽期启动延迟，建议结合 VFSS/FEES 复核。",
  "存在疑似吞咽后湿音，建议结合 VFSS/FEES 复核。",
  "疑似伪影影响信号解释，建议结合 VFSS/FEES 复核。",
];
const scaleLabels = { WST: "洼田饮水试验", V_VST: "V-VST", FOIS: "FOIS", EAT_10: "EAT-10", COMFORT_7PT: "舒适度" };
const pending = clip => clip.review_status === "pending";
const ruleGrade = clip => clip.ai_category === "wet_cough" ? "wet_voice" : clip.ai_category;
const effectiveGrade = clip => ({
  artifact_dismissed: "artifact", confirmed_high_risk: "wet_voice",
})[clip.review_status] || (Object.hasOwn(gradeLabels, clip.review_status) ? clip.review_status : ruleGrade(clip));
const gradeLabel = grade => Object.hasOwn(gradeLabels, grade) ? gradeLabels[grade] : "待核对";
const statusText = status => {
  if (status === "pending") return "待复核";
  if (status === "confirmed_high_risk") return "已复核 · 高危";
  if (status === "artifact_dismissed") return "已复核 · 伪影";
  if (Object.hasOwn(gradeLabels, status)) return `已复核 · ${gradeLabels[status]}`;
  return gradeLabel(status);
};
const abnormal = clip => ["delay", "wet_voice"].includes(effectiveGrade(clip));
const activeClass = clip => ["normal", "delay", "wet_voice", "artifact"].includes(effectiveGrade(clip)) ? effectiveGrade(clip) : "unknown";
const roundMillis = value => Math.round(value * 1000) / 1000;
const lastSecond = clip => Math.max(0.001, Math.min(5, roundMillis(clip.window_sec || 5)));
const errorHTML = message => `<p class="attention-text">${escape(message)}</p>`;

export function ageLabel(value) {
  return Number.isFinite(value) ? `约 ${Math.round(value)} 岁` : "未登记（待本人补录）";
}

export function proxyBadge(row) {
  if (!row?.on_behalf) return "";
  const name = row.recorded_by_name ? ` · ${row.recorded_by_name}` : "";
  const label = row.proxy_role === "caregiver" ? "护工代填" : "家属代填";
  return `<span class="proxy-tag">${label}${escape(name)}</span>`;
}

function chronology(clip) {
  if (Number.isFinite(clip.hw_ts_start_us)) return clip.hw_ts_start_us / 1e6;
  const match = /^(\d\d):(\d\d):(\d\d)$/.exec(clip.trigger_time_label);
  return match ? +match[1] * 3600 + +match[2] * 60 + +match[3] : null;
}

function timeline(clips, selectedId) {
  const times = clips.map(chronology);
  const relative = times.every(Number.isFinite);
  const low = relative ? Math.min(...times) : 0;
  const span = relative ? Math.max(0, Math.max(...times) - low) : clips.length - 1;
  const laneEnds = [-Infinity, -Infinity, -Infinity];
  const marks = clips.map((clip, index) => {
    const position = relative ? times[index] - low : index;
    const percent = span ? 3 + 94 * position / span : 50;
    let lane = laneEnds.findIndex(last => percent - last > 3);
    if (lane < 0) lane = index % laneEnds.length;
    laneEnds[lane] = percent;
    return `<button type="button" class="gram-mark ${activeClass(clip)}" style="--position:${percent}%;--lane:${lane}" data-select="${clip.clip_id}"
      aria-pressed="${clip.clip_id === selectedId}" title="${escape(clip.clip_code)} · ${escape(clip.trigger_time_label)} · ${gradeLabel(effectiveGrade(clip))}"
      aria-label="时间轨 ${escape(clip.clip_code)}${pending(clip) ? "" : " 已复核"}">${pending(clip) ? "" : icon("clipboard-check", "icon-xs")}</button>`;
  }).join("");
  return `<div class="gram-rail">${marks}</div><div class="gram-axis"><span>${relative ? "会话起点 +0 s" : "切片顺序"}</span><span>${relative ? `+${fmt(span, 1)} s` : `${clips.length} 个切片`}</span></div>`;
}

function eventRows(clips, selectedId) {
  return clips.map(clip => {
    const metrics = clip.event_metrics || {};
    const peak = Number.isFinite(metrics.peak_vib_v) ? `${fmt(metrics.peak_vib_v, 2)} V`
      : clip.channels?.pressure_kpa?.length ? `${measurement(clip.peak_pressure_kpa, 1, " kPa")}` : "—";
    return `<tr data-event-row="${clip.clip_id}" class="${clip.clip_id === selectedId ? "chosen-event" : ""}">
      <th scope="row"><button type="button" data-select="${clip.clip_id}" aria-pressed="${clip.clip_id === selectedId}">${escape(clip.clip_code)}</button></th>
      <td>${escape(clip.trigger_time_label)}</td><td><span class="event-grade ${activeClass(clip)}">${gradeLabel(ruleGrade(clip))}</span></td>
      <td>${peak}${Number.isFinite(metrics.emd_ms) ? ` · EMD ${fmt(metrics.emd_ms)} ms` : ""}</td>
      <td>${escape(statusText(clip.review_status))}</td></tr>`;
  }).join("");
}

function qualityLine(a) {
  const q = a.quality_gate;
  return [
    q.electrode_detached && "电极脱落需随访", q.unsynced && "同步未完成",
    q.is_offline_capture && "离线采集", q.abnormal_shutdown && "异常断电",
    q.missing_marker && "缺失 Marker 提示",
  ].filter(Boolean).join(" · ");
}

function waveformPanel(clip) {
  const m = clip.event_metrics ?? {};
  const hfr = Number.isFinite(m.wet_voice_hfr) ? Math.min(1, Math.max(0, m.wet_voice_hfr)) : null;
  return `<header class="pro-section-head"><div><h2 class="icon-heading">${icon("heart-pulse")}四通道同步示波</h2>
    <p class="subtle">${escape(clip.clip_code)} · 5.0 s 窗 · 青底为事件前后各 2 s 的可见区间</p></div></header>
    <div class="scope-layout"><div class="scope-labels">${channelsFor(clip).map(([, label, unit]) => `<div><strong>${label}</strong><small>${unit}</small></div>`).join("")}</div>
    <div class="scope-plot" data-plot>
      <canvas data-scope aria-label="四个同步通道的五秒波形预览"></canvas>
      <button class="scope-cursor onset" type="button" data-bound="onset" role="slider" aria-label="调整 Onset 游标" aria-valuemin="0" aria-valuemax="${lastSecond(clip)}" aria-valuenow="0" aria-valuetext="0.000 s"><span>Onset</span></button>
      <button class="scope-cursor offset" type="button" data-bound="offset" role="slider" aria-label="调整 Offset 游标" aria-valuemin="0" aria-valuemax="${lastSecond(clip)}" aria-valuenow="${lastSecond(clip)}" aria-valuetext="${lastSecond(clip).toFixed(3)} s"><span>Offset</span></button>
    </div></div>
    <div class="scope-axis" aria-hidden="true">${[0,1,2,3,4,5].map(v => `<span>${v}s</span>`).join("")}</div>
    <p class="subtle">事件 EMD ${measurement(m.emd_ms, 0, " ms")} · ${Number.isFinite(m.onset_sec) && Number.isFinite(m.pvdf_peak_sec) ? "虚线为预存起动与峰值锚点" : "未上传起动或峰值锚点"}${Number.isFinite(m.wet_voice_sec) ? " · 红圈为预存疑似湿音位置" : ""}</p>
    <div class="hfr-reference"><strong>事件 HFR ${measurement(m.wet_voice_hfr, 2)}</strong><span>暂定参考／待核实</span>
      <div class="hfr-track"><i style="--position:35%" class="hfr-warn"></i><i style="--position:70%" class="hfr-high"></i>${hfr === null ? "" : `<b style="--position:${100*hfr}%" aria-label="该事件 HFR"></b>`}</div>
      <small>≥0.35 关注 ／ ≥0.70 高危 · 归一化指标独立刻度</small></div>
    <div class="calibration">
      <label>Onset (s)<input data-value="onset" type="number" min="0" step="0.001" max="${lastSecond(clip)}"></label>
      <label>Offset (s)<input data-value="offset" type="number" min="0" step="0.001" max="${lastSecond(clip)}"></label>
      <div><strong data-ptt></strong><small>医师手动边界校准 · 前端计算，无云端 DSP</small></div>
    </div>
    <p class="subtle">初始游标供定位。确认前请校准边界；波形各通道独立缩放。</p>
    <details class="advanced" data-advanced><summary>${icon("file-text", "icon-sm")}科研／高级模式 · STFT 示意</summary>
      <p>当前云端仅保存 50Hz 降采样预览包络，此处为前端示意视图；完整 8kHz 原始音频 STFT 请以 PC 上位机离线分析为准。</p>
      <canvas data-spectrum width="650" height="126" aria-label="降采样声学包络的时频能量图"></canvas><small data-spectrum-info></small>
    </details>`;
}

function profileHTML(profile) {
  const home = profile.home_adherence;
  return `<p class="subtle">${escape(profile.patient.gender)} · ${escape(ageLabel(profile.patient.age))} · 居家记录 ${fmt(home.days_tracked)} 天 · CTAR 依从性 ${fmt(home.ctar_adherence_pct)}% · 口腔卫生 ${fmt(home.oral_hygiene_rate_pct)}%</p>
    <ul class="profile-scales">${Object.entries(profile.five_scales).map(([key, rows]) => `<li><strong>${escape(scaleLabels[key] ?? key)}</strong>
      ${rows.length ? `<ul>${rows.map(row => `<li>${escape(row.date)} · ${escape(row.label)}${proxyBadge(row)}</li>`).join("")}</ul>` : " · 暂无记录"}</li>`).join("")}</ul>
    <h3>历次处方</h3>${profile.prescription_history.length ? `<ul class="profile-scales">${profile.prescription_history.map(rx =>
      `<li>v${fmt(rx.version_id)} · ${escape(dateLabel(rx.created_at))} · 液体 ${escape(rx.iddsi_liquid)} · 食物 ${escape(rx.iddsi_food)} · ${fmt(rx.bolus_limit_ml)} mL · CTAR ${escape(rx.ctar)}${rx.is_active ? " · 当前" : ""}</li>`).join("")}</ul>` : "<p>暂无处方。</p>"}`;
}

export function renderProfessional({ view, api, active, user, showStatus, context, remember, doctor }) {
  if (!["doctor", "slp"].includes(user.role)) return;
  view.innerHTML = `<section class="professional">
    <header class="pro-header"><div><h1>专业详情页</h1><p data-session class="subtle">正在读取患者与会话…</p></div>
      <label>患者切换<select data-patients aria-label="专业页患者切换"></select></label></header>
    <p data-quality class="quality" hidden></p><p class="pro-message" data-message role="status" hidden></p>
    <div class="pro-split" data-workspace hidden>
      <section class="pro-lane signal-lane" aria-label="波形与事件导航">
        <section class="pro-workflow">
          <header class="pro-workflow-head"><span class="step-badge">1</span><div><strong>定位与信号审阅</strong></div></header>
          <section class="pro-block"><header class="pro-section-head"><h2 class="icon-heading">${icon("audio-waveform")}Swallowgram 会话导航</h2>
            <div class="next-abnormal-actions"><span class="subtle" data-next-note role="status"></span>
            <button type="button" data-action="next" data-next>${icon("flag", "icon-sm")}下一异常 <kbd>N</kbd></button></div></header>
            <div data-timeline></div><p class="subtle gram-legend"><span class="normal">正常</span><span class="delay">延迟</span><span class="wet_voice">湿音</span><span class="artifact">伪影</span><span>${icon("clipboard-check", "icon-xs")}已复核</span></p></section>
          <section class="pro-block"><h2 class="icon-heading">${icon("clipboard-list")}事件列表</h2><div class="table-scroll" tabindex="0" role="region" aria-label="事件列表"><table><thead><tr><th>切片</th><th>触发时间</th><th>规则分类</th><th>特征</th><th>复核状态</th></tr></thead><tbody data-events></tbody></table></div></section>
          <section class="pro-block" data-waveform></section>
        </section>
      </section>
      <section class="pro-lane review-lane" aria-label="复核与报告">
        <section class="pro-workflow">
          <header class="pro-workflow-head"><span class="step-badge">2</span><div><strong>事件定级与规则核验</strong></div></header>
          <section class="pro-block"><header class="pro-section-head"><h2 class="icon-heading">${icon("clipboard-check")}事件定级</h2><span class="subtle" data-current></span></header>
            <div class="grade-buttons">${grades.map(([code,label],i)=>`<button type="button" data-grade="${code}" aria-pressed="false"><kbd>${i+1}</kbd>${icon(gradeIcons[code], "icon-sm")}${label}</button>`).join("")}</div>
            <label>本次复核备注<textarea data-note rows="2" maxlength="500"></textarea></label>
            <button type="button" class="primary" data-action="review" data-review disabled>${icon("clipboard-check", "icon-sm")}确认定级 <kbd>Enter</kbd></button></section>
          <section class="pro-block"><header class="pro-section-head"><h2 class="icon-heading">${icon("flag")}规则建议待办</h2><strong data-rule-count></strong></header>
            <p class="subtle">规则命中建议结合 VFSS/FEES 复核；逐条接受或拒绝，签发前可撤销。</p><ul class="rule-list" data-rules></ul></section>
        </section>
        <section class="pro-workflow">
          <header class="pro-workflow-head"><span class="step-badge">3</span><div><strong>报告签发</strong></div></header>
          <section class="pro-block"><h2 class="icon-heading">${icon("file-text")}复核报告草稿</h2><p class="subtle locked-note">${icon("lock", "icon-sm")}上位机客观参数只读</p>
            <div data-locked></div><p data-review-count class="subtle"></p>
            <label>复核意见（输入 / 插入合规片段）<textarea data-draft rows="4" maxlength="3000" aria-controls="clinical-snippets"></textarea></label>
            <div id="clinical-snippets" data-snippets class="snippet-menu" aria-label="合规片段" hidden></div>
            <p class="subtle">正式 PDF 由 V1.0 PC 上位机生成并归档；此处定稿写入云端审计并锁定。</p>
            <div class="pro-final-actions"><button type="button" class="primary" data-action="sign" data-sign disabled>${icon("clipboard-check", "icon-sm")}签发定稿</button>
            <button type="button" data-action="doctor">${icon("clipboard-list", "icon-sm")}返回医生结论页</button></div>
            <p class="sign-blocker subtle" data-sign-blocker role="status"></p><div data-final class="final-result" hidden></div></section>
        </section>
        <h2 class="pro-group">记录与档案</h2>
        <section class="pro-block pro-quiet"><header class="pro-section-head"><h2 class="icon-heading">${icon("clipboard-list")}复核审计历史</h2><button type="button" data-action="audit">${icon("refresh-cw", "icon-sm")}刷新</button></header>
          <div class="table-scroll" tabindex="0" role="region" aria-label="复核审计历史"><table><thead><tr><th>复核人／时间</th><th>切片</th><th>原状态 → 新状态</th><th>校准 PTT／备注</th></tr></thead><tbody data-audit></tbody></table></div></section>
        <details class="pro-block pro-quiet" data-profile><summary>${icon("user-round", "icon-sm")}患者全景档案</summary><div data-profile-content></div></details>
        <section class="pro-block pro-quiet"><h2 class="icon-heading">${icon("cloud")}科研脱敏导出</h2><p class="subtle">结构化科研数据，0 明文 PII。</p>
          <div class="pro-final-actions"><button type="button" data-export="json">${icon("file-text", "icon-sm")}下载 JSON</button><button type="button" data-export="csv">${icon("file-text", "icon-sm")}下载 CSV</button></div></section>
      </section>
    </div></section>`;
  const root = view.firstElementChild;
  const get = key => root.querySelector(`[data-${key}]`);
  let patients = [], session, request = 0, snippetIndex = 0, slashAt = -1;
  const message = text => { get("message").textContent = text; get("message").hidden = !text; };
  const clips = () => session?.waveforms?.clips ?? [];
  const current = () => clips().find(clip => clip.clip_id === session?.clipId);
  const draftForClip = () => session.calibrations.get(session.clipId);
  const ruleItems = () => clips().filter(clip => ["delay","wet_voice","artifact"].includes(ruleGrade(clip)));
  const rulePending = () => ruleItems().filter(clip => !session.resolutions.has(clip.clip_id)).length;
  const auditURL = f => `hospital/sessions/${f.assessment.session_id}/review-audit?professional=true`;

  function paintAudit() {
    get("audit").innerHTML = session.audit.map(row => `<tr><td>${escape(row.reviewer_name)}<small>${escape(timeText(row.created_at))}</small></td>
      <td>${escape(row.clip_code)}</td><td>${escape(statusText(row.from_status))} → ${escape(statusText(row.to_status))}</td>
      <td>${measurement(row.recomputed_ptt_s, 3, " s")}<small>${escape(row.reviewer_note || "无备注")}</small></td></tr>`).join("")
      || '<tr><td colspan="4">暂无复核记录</td></tr>';
  }

  function paintControls() {
    const clip = current();
    const draft = clip ? draftForClip() : null;
    const frozen = Boolean(session.final) || session.saving;
    get("current").textContent = clip?.clip_code ?? "暂无切片";
    get("patients").disabled = Boolean(session.saving);
    get("next").disabled =
      !clips().some(clip => pending(clip) && abnormal(clip)) || session.saving;
    const hasAbnormal = clips().some(abnormal);
    const hasPendingAbnormal = clips().some(clip => pending(clip) && abnormal(clip));
    get("next-note").textContent = hasPendingAbnormal ? "" : hasAbnormal ? "异常切片已全部复核" : "当前会话无疑似异常切片";
    get("note").disabled = !clip || frozen;
    get("note").value = draft?.note ?? "";
    get("review").disabled = !draft?.grade || frozen;
    for (const button of root.querySelectorAll("[data-grade]")) {
      button.disabled = !clip || frozen;
      button.setAttribute("aria-pressed", button.dataset.grade === draft?.grade);
    }
    get("draft").disabled = Boolean(session.final);
    get("sign").disabled = frozen || rulePending() > 0 || !session.auditReady;
    const blocker = session.final ? "" : rulePending() > 0
      ? `还有 ${rulePending()} 项规则建议待处理，处理后才能签发。`
      : !session.auditReady ? "复核审计记录尚未加载完成，可点击下方「刷新」重试。" : "";
    get("sign-blocker").innerHTML = blocker && rulePending() > 0
      ? `${escape(blocker)} <button type="button" class="text-button" data-action="goto-rules">去处理</button>` : escape(blocker);
    get("sign-blocker").hidden = !blocker;
    get("rule-count").textContent = `${rulePending()} 项待处理`;
    get("review-count").textContent = `切片 ${clips().length} 条 · 已复核 ${clips().filter(clip => !pending(clip)).length} 条 · 当前疑似分类 ${clips().filter(abnormal).length} 条`;
  }

  function paintRules() {
    get("rules").innerHTML = ruleItems().map(clip => {
      const resolution = session.resolutions.get(clip.clip_id);
      return `<li data-rule-id="${clip.clip_id}">
        <div><button type="button" class="text-button" data-select="${clip.clip_id}">${escape(clip.clip_code)}</button>
        <strong>${gradeLabel(ruleGrade(clip))}</strong>
        ${ruleGrade(clip) === "artifact" ? '<p class="subtle">伪影命中，核对信号可用性。</p>' : ""}</div>
        ${resolution ? `<span class="resolution">${icon(resolution === "accept" ? "clipboard-check" : "flag", "icon-sm")}${resolution === "accept" ? "已接受" : "已拒绝"}${session.final ? "" : ' <button type="button" class="text-button" data-rule-undo>撤销</button>'}</span>`
        : `<div class="rule-buttons"><button type="button" data-rule="accept" aria-label="接受 ${escape(clip.clip_code)} ${escape(gradeLabel(ruleGrade(clip)))}">${icon("clipboard-check", "icon-sm")}接受</button><button type="button" data-rule="reject" aria-label="拒绝 ${escape(clip.clip_code)} ${escape(gradeLabel(ruleGrade(clip)))}">${icon("flag", "icon-sm")}拒绝</button></div>`}</li>`;
    }).join("") || "<li>当前会话无待确认的规则命中项。</li>";
    paintControls();
  }

  function paintNavigation() {
    if (clips().length) {
      get("timeline").innerHTML = timeline(clips(), session.clipId);
      get("events").innerHTML = eventRows(clips(), session.clipId);
    } else {
      get("timeline").textContent = "该会话暂无已归档切片。";
      get("events").innerHTML = '<tr><td colspan="5">暂无事件</td></tr>';
    }
    paintControls();
  }

  function persistDraft() {
    if (!session || session.final || !session.assessment) return;
    saveDraft(user, session.assessment, {
      opinion: get("draft").value,
      resolutions: [...session.resolutions],
      calibrations: [...session.calibrations],
    });
  }

  function updateBounds(skipInput) {
    const { on, off } = draftForClip();
    for (const [name, value] of [["onset", on], ["offset", off]]) {
      const handle = root.querySelector(`[data-bound="${name}"]`);
      if (handle) {
        handle.style.left = `${value * 20}%`;
        handle.setAttribute("aria-valuenow", value.toFixed(3));
        handle.setAttribute("aria-valuetext", `${value.toFixed(3)} s`);
      }
      if (name !== skipInput) root.querySelector(`[data-value="${name}"]`).value = value.toFixed(3);
    }
    get("ptt").textContent = `PTT ${roundMillis(off - on).toFixed(3)} s`;
  }

  function setBound(name, value, keepInput = false) {
    if (!Number.isFinite(value) || !current() || session.final || session.saving) return;
    const draft = draftForClip();
    if (name === "onset") draft.on = roundMillis(Math.max(0, Math.min(value, draft.off - 0.001)));
    else draft.off = roundMillis(Math.min(lastSecond(current()), Math.max(value, draft.on + 0.001)));
    updateBounds(keepInput ? name : undefined);
    persistDraft();
  }

  function paintWaveform() {
    const clip = current(), panel = get("waveform");
    if (!clip) { panel.innerHTML = "<h2>四通道同步示波</h2><p>暂无可预览切片。</p>"; return; }
    const wasAdvanced = get("advanced")?.open;
    panel.innerHTML = waveformPanel(clip);
    drawWaveforms(get("scope"), clip);
    updateBounds();
    const advanced = get("advanced");
    advanced.addEventListener("toggle", () => { if (advanced.open) drawEnvelopeSpectrum(get("spectrum"), clip); });
    advanced.open = Boolean(wasAdvanced);
    for (const handle of panel.querySelectorAll("[data-bound]")) {
      const name = handle.dataset.bound;
      const changeBound = event => {
        const plot = get("plot").getBoundingClientRect();
        setBound(name, (event.clientX - plot.left) * 5 / plot.width);
      };
      if (session.final) handle.disabled = true;
      handle.addEventListener("pointerdown", event => { handle.setPointerCapture(event.pointerId); });
      handle.addEventListener("pointermove", event => { if (handle.hasPointerCapture(event.pointerId)) changeBound(event); });
      handle.addEventListener("keydown", event => {
        const key = event.key;
        if (!["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(key)) return;
        event.preventDefault();
        const maxSec = lastSecond(clip);
        const step = event.shiftKey ? 0.05 : event.altKey ? 0.001 : 0.01;
        const currentValue = name === "onset" ? draftForClip().on : draftForClip().off;
        let nextVal = currentValue;
        if (key === "ArrowLeft") nextVal = currentValue - step;
        else if (key === "ArrowRight") nextVal = currentValue + step;
        else if (key === "PageDown") nextVal = currentValue - 0.25;
        else if (key === "PageUp") nextVal = currentValue + 0.25;
        else if (key === "Home") nextVal = 0;
        else if (key === "End") nextVal = maxSec;
        setBound(name, nextVal);
      });
      const input = panel.querySelector(`[data-value="${name}"]`);
      input.disabled = Boolean(session.final);
      input.addEventListener("input", () => {
        if (input.validity.valid && input.value) setBound(name, input.valueAsNumber, true);
      });
      input.addEventListener("blur", () => updateBounds());
    }
  }

  function selectClip(id, move = false) {
    if (session.saving || !clips().some(clip => clip.clip_id === id)) return;
    session.clipId = id;
    remember({ clipId: id });
    const clip = current();
    if (!session.calibrations.has(id)) {
      const recorded = session.audit.find(row => row.clip_id === id && Number.isFinite(row.onset_sec) && Number.isFinite(row.offset_sec));
      const max = lastSecond(clip);
      const onset = recorded?.onset_sec ?? clip.event_metrics?.onset_sec ?? 0;
      const off = roundMillis(Math.min(max, Math.max(0.001, recorded?.offset_sec ?? max)));
      const on = roundMillis(Math.max(0, Math.min(off - 0.001, onset)));
      session.calibrations.set(id, { on, off, grade: null, note: "" });
    }
    paintNavigation(); paintWaveform();
    if (move) get("waveform").scrollIntoView({ block: "nearest" });
  }

  function nextAbnormal() {
    const list = clips(), start = list.findIndex(clip => clip.clip_id === session.clipId);
    const ordered = [...list.slice(start + 1), ...list.slice(0, start + 1)];
    const next = ordered.find(clip => pending(clip) && abnormal(clip));
    if (next) {
      selectClip(next.clip_id, true);
      return;
    }
    message(list.some(abnormal) ? "异常切片已全部复核。" : "当前会话没有疑似异常切片。");
  }

  function nextPendingAfter(clipId) {
    const list = clips(), start = list.findIndex(clip => clip.clip_id === clipId);
    return [...list.slice(start + 1), ...list.slice(0, start + 1)].find(pending) ?? null;
  }

  async function refreshAudit(f) {
    try {
      const audit = await api(auditURL(f));
      if (!active() || session !== f) return;
      f.audit = audit; f.auditReady = true; paintAudit(); paintControls();
    } catch (error) {
      if (active() && session === f) {
        f.auditReady = false;
        get("audit").innerHTML = `<tr><td colspan="4">${escape(error.message)} · 请重试刷新。</td></tr>`;
        paintControls();
      }
    }
  }

  function renderFinal() {
    if (!session.final) return;
    const result = session.final;
    const signedBy = result.signed_by ?? result.signedBy ?? "复核医师";
    const signedAt = result.signed_at ?? result.signedAt;
    const archiveStatus = result.archive_status ?? result.archiveStatus;
    const filename = result.filename ?? session.assessment?.pdf_archive?.filename ?? "";
    get("final").hidden = false;
    get("final").innerHTML = `<strong>${icon("clipboard-check", "icon-sm")}云端已定稿（不可篡改）</strong><p>${escape(signedBy)} · ${escape(timeText(signedAt))}</p>
      <p>${escape(filename)} · ${archiveStatus === "archived" ? "上位机已归档" : "待上位机 PDF 归档"}</p>`;
    paintRules(); paintWaveform();
  }

  async function loadPatient(patientId, preservedSession, preservedClip) {
    const job = ++request;
    const patient = patients.find(item => item.patient_id === patientId);
    if (!patient) return;
    session = null;
    get("workspace").hidden = true; get("quality").hidden = true;
    get("session").textContent = "正在读取患者与会话…"; message("");
    get("patients").value = String(patientId);
    remember({ patientId, sessionId: preservedSession ?? patient.latest_session_id, clipId: preservedClip ?? null });
    if (!patient.latest_session_id && !preservedSession) {
      get("session").textContent = "该患者暂无已上传的监测会话。"; return;
    }
    try {
      const suffix = preservedSession ? `?session_id=${preservedSession}` : "";
      const a = await api(`hospital/patients/${patientId}/assessment${suffix}`);
      if (!active() || job !== request) return;
      const [waveforms, auditResult] = await Promise.all([
        api(`hospital/sessions/${a.session_id}/waveforms?professional=true`),
        api(`hospital/sessions/${a.session_id}/review-audit?professional=true`).then(rows => ({rows}), error => ({error})),
      ]);
      if (!active() || job !== request) return;
      if (waveforms.patient_code !== a.patient_code) throw Error("评估与切片归属不一致。");
      const final = a.final_report || null;
      const draft = final ? null : loadDraft(user, a);
      const savedResolutions = final?.resolutions ?? draft?.resolutions ?? [];
      const savedCalibrations = Array.isArray(draft?.calibrations) ? draft.calibrations : [];
      session = { patient, assessment: a, waveforms, audit: auditResult.rows ?? [], auditReady: Boolean(auditResult.rows), clipId: null,
        calibrations: new Map(savedCalibrations), resolutions: new Map(savedResolutions), final };
      remember({ sessionId: a.session_id });
      showStatus(`上位机至云端：${syncLabel(a)}`);
      get("session").textContent = `${a.masked_name} ／ ${a.patient_code} · ${a.session_code}`;
      const quality = qualityLine(a);
      get("quality").hidden = false;
      get("quality").classList.toggle("quality-warning", Boolean(quality));
      get("quality").classList.toggle("quality-ok", !quality);
      get("quality").innerHTML = quality
        ? `<strong>${icon("flag", "icon-sm")}数据质量门控</strong> <span>${escape(quality)}</span>`
        : `<span class="risk normal">${icon("clipboard-check", "icon-sm")}质量正常</span>`;
      get("draft").value = final?.opinion ?? draft?.opinion ?? "";
      get("profile").open = false;
      get("profile-content").replaceChildren();
      get("snippets").hidden = true;
      get("final").hidden = true;
      get("workspace").hidden = false;
      get("locked").innerHTML = `<dl class="locked-metrics">${a.biomarkers.map(metric =>
        `<div><dt>${escape(metric.label)}</dt><dd>${measurement(metric.value, metric.unit === "ms" ? 0 : 2, " " + escape(metric.unit))}</dd><small>${escape(metric.normal_rule)}</small></div>`).join("")}
        <div><dt>有效／疑似次数</dt><dd>${fmt(a.valid_count)} ／ ${fmt(a.suspected_count)}</dd></div>
        <div><dt>算法与来源</dt><dd>${escape(waveforms.workstation_algo_version || a.algorithm_plugin)} · ${escape(waveforms.upload_source)} · ${escape(a.data_origin)}</dd></div></dl>`;
      const clip = clips().find(c => c.clip_id === preservedClip) ?? clips()[0];
      if (clip) selectClip(clip.clip_id);
      else { remember({ clipId: null }); paintNavigation(); paintWaveform(); }
      paintRules(); paintAudit(); renderFinal();
      if (auditResult.error) get("audit").innerHTML = '<tr><td colspan="4">审计读取失败，请点击刷新后再定稿。</td></tr>';
    } catch (error) {
      if (active() && job === request) { get("session").textContent = "会话暂不可读。"; message(error.message); }
    }
  }

  function selectGrade(code) {
    if (!current() || session.final || session.saving) return;
    draftForClip().grade = code;
    paintControls();
    persistDraft();
  }

  async function confirmReview() {
    const f = session, clip = current(), draft = clip && draftForClip();
    if (!draft?.grade || f.saving || f.final) return;
    let nextClip = null;
    f.saving = true; paintControls(); message("");
    try {
      const result = await api(`hospital/waveforms/${clip.clip_id}/review`, { method:"POST", body:{
        grade_code: draft.grade, reviewer_note: draft.note.trim(),
        onset_sec: draft.on, offset_sec: draft.off, recomputed_ptt_s: roundMillis(draft.off - draft.on),
      }});
      if (!active() || session !== f) return;
      clip.review_status = result.review_status;
      draft.grade = null; draft.note = "";
      persistDraft();
      paintNavigation();
      nextClip = nextPendingAfter(clip.clip_id);
      await refreshAudit(f);
      if (!active() || session !== f) return;
      message(nextClip
        ? `定级和边界校准已写入；已切换到 ${nextClip.clip_code}。`
        : "定级和边界校准已写入复核记录，本会话已无待复核切片。");
    } catch (error) {
      if (active() && session === f) message(error.message);
    } finally {
      f.saving = false;
      if (active() && session === f) {
        paintControls();
        if (nextClip) selectClip(nextClip.clip_id);
      }
    }
  }

  function resolveRule(id, decision) {
    if (!session || session.final || session.resolutions.has(id)) return;
    session.resolutions.set(id, decision);
    paintRules();
    persistDraft();
  }

  function undoRule(id) {
    if (!session || session.final || !session.resolutions.has(id)) return;
    session.resolutions.delete(id);
    paintRules();
    persistDraft();
  }

  async function finish() {
    if (session?.saving || get("sign").disabled) return;
    const f = session;
    const a = f.assessment;
    f.saving = true;
    paintControls();
    message("");
    try {
      const saved = await api(`hospital/sessions/${a.session_id}/final`, {
        method: "POST",
        body: {
          opinion: get("draft").value.trim(),
          resolutions: [...f.resolutions].map(([clip_id, decision]) => ({ clip_id, decision })),
        },
      });
      if (!active() || session !== f) return;
      f.final = saved;
      clearDraft(user, a);
      get("snippets").hidden = true;
      renderFinal();
      message("报告已定稿并写入云端复核审计记录。");
    } catch (error) {
      if (active() && session === f) message(error.message);
    } finally {
      f.saving = false;
      if (active() && session === f) paintControls();
    }
  }

  function openSnippets(index) {
    get("snippets").hidden = false;
    get("snippets").innerHTML = snippets.map((snippet, i) => `<button type="button" data-insert="${i}" aria-pressed="${i === index}">${snippet}</button>`).join("");
  }

  function insertSnippet(index) {
    const draft = get("draft");
    if (slashAt < 0 || draft.value[slashAt] !== "/") return;
    const end = Math.max(slashAt + 1, draft.selectionStart);
    draft.setRangeText(snippets[index], slashAt, end, "end");
    slashAt = -1; get("snippets").hidden = true; draft.focus();
    persistDraft();
  }

  async function download(button) {
    const format = button.dataset.export;
    button.disabled = true;
    try {
      const payload = await api(`hospital/research/export?professional=true&fmt=${format}&exclude_simulated=true`, { asText:format === "csv" });
      if (!active()) return;
      const blob = new Blob([format === "csv" ? payload : JSON.stringify(payload, null, 2)], { type:format === "csv" ? "text/csv;charset=utf-8" : "application/json" });
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = `swallowcare-research.${format}`;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      message(`已发起 ${format.toUpperCase()} 脱敏导出。`);
    } catch (error) {
      if (active()) message(error.message);
    } finally { button.disabled = false; }
  }

  get("profile").addEventListener("toggle", async event => {
    const f = session, target = get("profile-content");
    if (!event.target.open || !f || f.profileLoading || f.profile) return;
    f.profileLoading = true;
    target.textContent = "正在读取全景档案…";
    try {
      const profile = await api(`hospital/patients/${f.patient.patient_id}/profile`);
      if (!active() || session !== f) return;
      f.profile = profile;
      target.innerHTML = profileHTML(profile);
    } catch (error) {
      if (active() && session === f) target.innerHTML = errorHTML(error.message);
    } finally { f.profileLoading = false; }
  });

  get("patients").addEventListener("change", event => loadPatient(Number(event.target.value)));
  root.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!session || button?.disabled) return;
    if (!button) {
      const row = event.target.closest("[data-event-row]");
      if (row) selectClip(Number(row.dataset.eventRow), true);
      return;
    }
    const d = button.dataset;
    if (d.select) selectClip(Number(d.select), true);
    if (d.grade) selectGrade(d.grade);
    if (d.rule) resolveRule(Number(button.closest("[data-rule-id]").dataset.ruleId), d.rule);
    if (d.ruleUndo !== undefined) undoRule(Number(button.closest("[data-rule-id]").dataset.ruleId));
    if (d.action === "goto-rules") {
      get("rules").scrollIntoView({ behavior: "smooth", block: "center" });
      get("rules").querySelector("[data-rule]")?.focus();
    }
    if (d.action === "next") nextAbnormal();
    if (d.action === "review") confirmReview();
    if (d.action === "audit") refreshAudit(session);
    if (d.action === "sign") finish();
    if (d.action === "doctor") doctor();
    if (d.insert !== undefined) insertSnippet(Number(d.insert));
    if (d.export) download(button);
  });
  get("note").addEventListener("input", event => {
    if (current()) {
      draftForClip().note = event.target.value;
      persistDraft();
    }
  });
  get("draft").addEventListener("input", event => {
    const field = event.target;
    if (field.value[field.selectionStart - 1] === "/") {
      slashAt = field.selectionStart - 1; snippetIndex = 0; openSnippets(snippetIndex);
    } else if (!get("snippets").hidden) { slashAt = -1; get("snippets").hidden = true; }
    persistDraft();
  });
  function handleKeys(event) {
    if (!active() || !session || event.isComposing || event.metaKey || event.ctrlKey) return;
    const key = event.key, target = event.target;
    if (target === get("draft") && !get("snippets").hidden) {
      if (["ArrowDown","ArrowUp","Enter","Escape"].includes(key)) event.preventDefault();
      if (key === "ArrowDown" || key === "ArrowUp") {
        snippetIndex = (snippetIndex + (key === "ArrowDown" ? 1 : -1) + snippets.length) % snippets.length;
        openSnippets(snippetIndex);
      }
      if (key === "Enter") insertSnippet(snippetIndex);
      if (key === "Escape") get("snippets").hidden = true;
      return;
    }
    if (target.closest?.("input, textarea, select, [contenteditable]")) return;
    if (event.altKey) return;
    if (key.toLowerCase() === "n") { event.preventDefault(); nextAbnormal(); }
    if (["1","2","3","4"].includes(key)) { event.preventDefault(); selectGrade(grades[Number(key)-1][0]); }
    if (key === "Enter" && !get("review").disabled && !target.closest?.("button:not([data-grade]), a, summary")) {
      event.preventDefault(); confirmReview();
    }
  }
  document.addEventListener("keydown", handleKeys);

  api("hospital/triage").then(data => {
    if (!active()) return;
    patients = data.patients;
    get("patients").innerHTML = patients.map(p => `<option value="${p.patient_id}">${escape(p.masked_name)} ／ ${escape(p.patient_code)}</option>`).join("");
    const patient = patients.find(p => p.patient_id === context.patientId) ?? patients[0];
    if (!patient) { get("session").textContent = "暂无可供复核的患者。"; return; }
    const same = patient.patient_id === context.patientId;
    loadPatient(patient.patient_id, same ? context.sessionId : null, same ? context.clipId : null);
  }).catch(error => { if (active()) message(error.message); });
  return () => document.removeEventListener("keydown", handleKeys);
}
