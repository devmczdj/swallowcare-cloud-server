import { loadFinal } from "./clinical-draft.js";
import { icon } from "./icons.js";

const demoText = "演示／模拟数据，非真实临床记录";
const riskOrder = { IV: 0, III: 1, II: 2, I: 3 };
const statusNames = { red: "重点复核", yellow: "关注", normal: "常规" };
const statusClass = value => Object.hasOwn(statusNames, value) ? value : "normal";
export const escape = value => String(value ?? "—").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
export const isDemo = record => Boolean(record?.is_simulated || record?.data_origin === "simulated"
  || (typeof record?.watermark_label === "string" && /演示|模拟/.test(record.watermark_label)));
export const latestProvenance = patient => ({
  is_simulated: patient.latest_is_simulated,
  data_origin: patient.latest_data_origin,
  watermark_label: patient.latest_watermark_label,
});
/* 顶部已有全局「演示／模拟数据」声明；逐条记录只保留一个小标签，避免整屏重复刷屏 */
export const watermark = visible => visible ? `<span class="demo-chip" title="${demoText}">${icon("flask-conical", "icon-sm")}演示</span>` : "";
/* 打印或导出的报告脱离页面顶栏，需保留完整声明 */
export const watermarkFull = visible => visible ? `<span class="demo-mark">${icon("flask-conical", "icon-sm")}${demoText}</span>` : "";
const isOpenDataset = record => record?.data_origin === "open_dataset"
  || (typeof record?.watermark_label === "string" && record.watermark_label.includes("开源数据集"));
export function recordWatermark(record, full = false) {
  if (isDemo(record)) return full ? watermarkFull(true) : watermark(true);
  return isOpenDataset(record) ? '<span class="demo-chip">开源数据集 · 仅作开发验证</span>' : "";
}
export const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toFixed(digits) : "—";
export const measurement = (value, digits = 0, unit = "") => Number.isFinite(value) ? value.toFixed(digits) + unit : "未测";

function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z");
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "short", timeStyle: "short", hourCycle: "h23",
  }).format(date);
}

export function syncLabel(record) {
  return [record.is_offline_capture && "离线采集",
    ({ synced: "已同步", syncing: "同步中", unsynced: "未同步" })[record.sync_status] || "同步未知",
    record.abnormal_shutdown && "异常断电",
  ].filter(Boolean).join(" / ");
}

export function syncKind(record) {
  if (record?.abnormal_shutdown) return "power-off";
  if (record?.is_offline_capture) return "wifi-off";
  if (record?.sync_status === "synced") return "cloud-check";
  if (record?.sync_status === "syncing") return "cloud-upload";
  if (record?.sync_status === "unsynced") return "cloud-off";
  return "cloud";
}

export function syncBadge(record, label = syncLabel(record)) {
  const kind = syncKind(record);
  const attention = ["power-off", "wifi-off", "cloud-off"].includes(kind);
  return `<span class="sync-chip${attention ? " attention" : ""}">${icon(kind, "icon-sm")}${escape(label)}</span>`;
}

function patientButton(patient) {
  const risk = statusClass(patient.alert_level);
  const latest = {
    sync_status: patient.latest_sync_status,
    is_offline_capture: patient.latest_is_offline_capture,
    abnormal_shutdown: patient.latest_abnormal_shutdown,
  };
  const riskIcon = risk === "normal" ? "clipboard-check" : "flag";
  return `<button class="patient-row" type="button" data-patient="${escape(patient.patient_id)}" aria-pressed="false">
    <span class="patient-line"><strong>${escape(patient.masked_name)}</strong><span class="risk ${risk}">${icon(riskIcon)}${escape(patient.current_grade)} 级 · ${statusNames[risk]}</span></span>
    <span class="subtle">${escape(patient.patient_code)} · ${escape(patient.diagnosis)}</span>
    ${patient.latest_session_id ? syncBadge(latest) : `<span class="sync-chip">${icon("cloud-off", "icon-sm")}暂无会话</span>`}
    ${recordWatermark(latestProvenance(patient))}
  </button>`;
}

const biomarkers = {
  latency_ms: ["EMD 咽期启动潜伏期", "<380 ms", "avg_emd_ms", 0, "ms"],
  total_duration_s: ["PTT 吞咽总时程", "<1.90 s", "avg_ptt_s", 2, "s"],
  symmetry_pct: ["双侧 sEMG 对称度", ">75%", "avg_symmetry_pct", 1, "%"],
  wet_voice_hfr: ["HFR 吞咽后声门湿音比", "≥0.35 关注（黄） / ≥0.70 高危（红）", "max_wet_voice_hfr", 2, ""],
};

export function biomarkerRows(assessment, report) {
  return Object.entries(biomarkers).map(([key, [label, threshold, reportKey, digits, unit]]) => {
    const metric = assessment.biomarkers.find(item => item.key === key);
    const value = metric?.value ?? report?.extended_metrics?.[reportKey];
    const risk = !Number.isFinite(value) ? "normal" : key === "wet_voice_hfr"
      ? (value >= 0.70 ? "red" : value >= 0.35 ? "yellow" : "normal")
      : (metric?.abnormal ? "yellow" : "normal");
    const match = !Number.isFinite(value) ? "缺测" : risk === "normal" ? "未命中" : statusNames[risk];
    return `<tr><th scope="row">${label}</th><td class="metric">${measurement(value, digits, unit ? " " + unit : "")}</td>
      <td>${escape(threshold)}<small>暂定参考／待核实</small></td><td><span class="risk ${risk}">${match}</span></td></tr>`;
  }).join("");
}

function trendSource(record) {
  if (isDemo(record)) return "simulated";
  return isOpenDataset(record) ? "open_dataset" : "clinical";
}

function trendSummary(rows, provenance, unavailable) {
  const source = trendSource(provenance);
  const usable = rows.filter(row => trendSource(row) === source && Number.isFinite(row.smooth_rate_pct));
  const scores = usable.map(row => row.smooth_rate_pct);
  if (!scores.length) return `<p class="subtle">${unavailable ? "趋势暂不可用。" : "近期同类来源的顺畅率未测。"} </p>`;
  const change = scores.at(-1) - scores[0];
  const items = [
    ["最高", fmt(Math.max(...scores), 1) + "%"], ["最低", fmt(Math.min(...scores), 1) + "%"],
    ["均值", fmt(scores.reduce((a, b) => a + b, 0) / scores.length, 1) + "%"],
    ["首末变化", scores.length > 1 ? (change > 0 ? "+" : "") + fmt(change, 1) + " 百分点" : "—"],
  ];
  return `<p class="subtle">${scores.length} 次同类来源会话 · ${escape(dateLabel(usable[0].timestamp))} 至 ${escape(dateLabel(usable.at(-1).timestamp))}</p>
    <dl class="stats">${items.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
}

function reportHTML({ assessment: a, patient, report, trends, user, provenance, unavailable }) {
  const q = a.quality_gate;
  const warnings = [
    q.electrode_detached && `电极阻抗 ${fmt(q.max_impedance_kohm, 1)} kΩ（≥50 kΩ）`,
    q.is_offline_capture && "离线采集", q.unsynced && "同步未完成",
    q.abnormal_shutdown && "异常断电", q.missing_marker && "存在缺失 Marker 提示",
  ].filter(Boolean);
  const clearedAll = a.raw_suspected_count > 0 && a.suspected_count === 0;
  const flagged = a.suspected_count > 0 || (a.silent_aspiration_flag && !clearedAll);
  let finding = "本会话暂无疑似事件标记";
  if (a.suspected_count > 0) finding = `疑似吞咽异常 ${fmt(a.suspected_count)} 次`;
  else if (clearedAll) finding = "人工复核后暂无疑似事件标记";
  else if (flagged) finding = "上位机标记疑似误吸信号";
  const meta = a.exploratory_score_meta;
  const archive = a.pdf_archive;
  const final = loadFinal(user, a);
  const risk = statusClass(patient.alert_level);
  return `
    <header class="report-heading">
      <div><h1>医生结论单 <span class="edition-meta">普通版 · 单次会话</span></h1>
      <div class="patient-identity"><strong>${escape(a.masked_name)}</strong><span>${escape(a.patient_code)}</span>
        <span class="risk ${risk}">${icon(risk === "normal" ? "clipboard-check" : "flag")}${escape(patient.current_grade)} 级 · ${statusNames[risk]}</span></div>
      <div class="session-meta"><span>${escape(a.session_code)}</span><span>采集时间 ${escape(dateLabel(report?.sync_and_provenance?.started_at))}</span>${syncBadge(a)}</div>
      ${recordWatermark(provenance, true)}</div>
      <div class="report-heading-actions screen-only">
        <button type="button" class="primary" data-action="professional">${icon("audio-waveform", "icon-sm")}进入专业详情页（四通道波形与事件复核）</button>
        <button type="button" data-action="preview">${icon("file-text", "icon-sm")}预览／打印报告</button>
      </div>
    </header>
    <section class="conclusion">
      <h2>${icon(flagged ? "flag" : "clipboard-check", flagged ? "attention-icon" : "")}${finding}，建议结合 VFSS/FEES 复核</h2>
      <dl class="stats"><div><dt>有效次数</dt><dd>${fmt(a.valid_count)}</dd></div>
      <div><dt>疑似次数</dt><dd>${fmt(a.suspected_count)}</dd></div>
      <div><dt>总吞咽次数</dt><dd>${fmt(a.total_swallows)}</dd></div></dl>
    </section>
    <section class="quality ${warnings.length ? "quality-warning" : ""}">
      <strong>${icon(warnings.length ? "flag" : "clipboard-check", "icon-sm")}数据质量门控</strong>
      <span>${warnings.length ? warnings.join(" · ") : "未触发已记录的质量门控提示"}</span>
      ${warnings.length ? "<small>解释结论前请核对数据完整性。</small>" : ""}
    </section>
    <div class="interpretation">
      <section><h2 class="icon-heading">${icon("gauge")}探索性评分 · 未验证</h2><p class="score">${Number.isFinite(a.safety_score) ? `${fmt(a.safety_score)} <small>/ 100</small>` : "未测"}</p>
      <p class="subtle">建议权重 ${escape(meta.suggested_weights.join("/"))}，分段 ${escape(meta.suggested_cutoffs.join("/"))}，待临床确认。</p></section>
      <section><h2 class="icon-heading">${icon("scale")}PAS / DIGEST 对照说明</h2><p>${escape(a.pas_digest_reference)}</p>
      <p class="subtle">PAS 1–2：未进入气道或浅渗入后排出；3–5：渗入；6–8：误吸。DIGEST 结合吞咽安全性与效率分级。</p>
      <p class="subtle"><a href="https://pubmed.ncbi.nlm.nih.gov/8721066/" target="_blank" rel="noopener">PAS 原始量表</a> · <a href="https://mdanderson.cloud-cme.com/assets/mdanderson/activities/36639/DIGEST_Manual_REVISE_2024.pdf" target="_blank" rel="noopener">DIGEST 手册</a></p></section>
    </div>
    <section class="report-section"><h2 class="icon-heading">${icon("clipboard-list")}关键指标与规则命中说明</h2>
    ${unavailable.report ? '<p class="subtle">上位机会话报告暂不可用，当前显示评估单指标。</p>' : ""}
    <div class="table-scroll" tabindex="0" role="region" aria-label="关键指标与规则命中表"><table><thead><tr><th scope="col">指标</th><th scope="col">记录值</th><th scope="col">项目门槛</th><th scope="col">规则标记</th></tr></thead>
    <tbody>${biomarkerRows(a, report)}</tbody></table></div></section>
    <section class="report-section"><h2 class="icon-heading">${icon("heart-pulse")}近期顺畅率摘要</h2>
    ${trendSummary(trends, provenance, unavailable.trends)}</section>
    <section class="report-section archive"><h2 class="icon-heading">${icon("file-text")}报告归档与签名</h2>
      <p><strong>${archive.status === "archived" ? "已归档" : "待上位机归档"}</strong> <span class="file-name">${escape(archive.filename)}</span></p>
      <p class="subtle">正式 PDF 归档由 V1.0 PC 上位机生成并上传，网页控制台展示归档结果并提供打印版式预览。</p>
      <dl class="signatures"><div><dt>当前复核人／工牌</dt><dd>${escape(user.display_name)} / ${escape(user.badge_no || "未登记")}</dd></div>
      <div><dt>复核时间（打印预览）</dt><dd data-review-date>待预览</dd></div><div><dt>手写签名</dt><dd class="signature-line"></dd></div></dl>
      ${final ? `<details class="screen-only"><summary>查看本标签页复核定稿</summary>
        <p>${escape(final.signedBy)} · ${escape(dateLabel(final.signedAt))}</p>
        ${recordWatermark(provenance)}<p class="signed-opinion">${escape(final.opinion || "未填写复核意见")}</p></details>` : ""}
    </section>`;
}

export async function renderDoctor({ view, api, active, user, showStatus, professional, context, remember }) {
  view.innerHTML = `<div class="doctor-layout"><aside class="patient-list"><h2>${icon("users-round")}患者切换</h2><div data-patients></div></aside>
    <article class="report-sheet" aria-live="polite"><p>正在读取患者列表…</p></article></div>
    <div class="print-controls" hidden><button type="button" data-action="close">${icon("clipboard-list", "icon-sm")}返回结论页</button>
    <button type="button" class="primary" data-action="print">${icon("file-text", "icon-sm")}打开系统打印预览</button></div>`;
  const report = view.querySelector(".report-sheet");
  const patientList = view.querySelector("[data-patients]");
  let selection = 0;
  try {
    const { patients } = await api("hospital/triage");
    if (!active()) return;
    patients.sort((a, b) => (riskOrder[a.current_grade] ?? 9) - (riskOrder[b.current_grade] ?? 9));
    const hasDemo = patients.some(patient => isDemo(latestProvenance(patient)));
    showStatus(hasDemo);
    patientList.innerHTML = patients.map(patientButton).join("");
    if (!patients.length) {
      report.textContent = "当前没有可供复核的患者。";
      return;
    }
    for (const [index, row] of [...patientList.children].entries()) {
      row.addEventListener("click", () => select(patients[index], row));
    }

    async function select(patient, row) {
      const request = ++selection;
      if (context.patientId !== patient.patient_id) remember({ patientId: patient.patient_id, sessionId: patient.latest_session_id, clipId: null });
      for (const button of patientList.children) button.setAttribute("aria-pressed", button === row);
      showStatus(hasDemo, "正在读取云端同步状态");
      report.textContent = "正在读取评估单…";
      if (!patient.latest_session_id) {
        report.textContent = "暂无已上传的监测会话。";
        showStatus(hasDemo, "暂无同步记录");
        return;
      }
      try {
        const assessment = await api(`hospital/patients/${patient.patient_id}/assessment`);
        if (!active() || request !== selection) return;
        if (context.sessionId !== assessment.session_id) remember({ sessionId: assessment.session_id, clipId: null });
        const [session, trend] = await Promise.allSettled([
          api(`portal/records/${assessment.session_id}/report?clinical_console=true`),
          api(`portal/trends?clinical_console=true&patient_id=${patient.patient_id}&days=14`),
        ]);
        if (!active() || request !== selection) return;
        const reportProvenance = session.value?.sync_and_provenance;
        const provenance = isDemo(reportProvenance) ? reportProvenance : assessment;
        showStatus(hasDemo || isDemo(provenance), `上位机至云端：${syncLabel(assessment)}`);
        report.innerHTML = reportHTML({
          assessment, patient, report: session.value, trends: trend.value?.series ?? [], user, provenance,
          unavailable: { report: session.status === "rejected", trends: trend.status === "rejected" },
        });
        report.querySelector('[data-action="professional"]').onclick = professional;
        report.querySelector('[data-action="preview"]').onclick = () => {
          report.querySelector("[data-review-date]").textContent = dateLabel(new Date().toISOString());
          document.body.classList.add("print-preview");
          view.querySelector(".print-controls").hidden = false;
          view.querySelector('[data-action="close"]').focus();
          window.scrollTo(0, 0);
        };
      } catch {
        if (active() && request === selection) {
          report.textContent = "评估单暂不可读。请重选患者重试。";
          showStatus(hasDemo, "云端同步状态暂不可读");
        }
      }
    }
    const initial = Math.max(0, patients.findIndex(patient => patient.patient_id === context.patientId));
    await select(patients[initial], patientList.children[initial]);
  } catch {
    if (active()) report.textContent = "患者列表暂不可读。请重新登录后重试。";
  }

  if (!active()) return;
  view.querySelector('[data-action="close"]').onclick = () => {
    document.body.classList.remove("print-preview");
    view.querySelector(".print-controls").hidden = true;
    report.querySelector('[data-action="preview"]')?.focus();
  };
  view.querySelector('[data-action="print"]').onclick = () => window.print();
}
