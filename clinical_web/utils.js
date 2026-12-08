import { icon } from "./icons.js";

export const escape = value => String(value ?? "—").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

export const fmt = (value, digits = 0) => (Number.isFinite(value) ? value.toFixed(digits) : "—");

export const measurement = (value, digits = 0, unit = "") =>
  (Number.isFinite(value) ? value.toFixed(digits) + unit : "未测");

const CLINICAL_TIME_ZONE = "Asia/Shanghai";

function parseClinicalDateTime(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (!text || text === "—") return null;
  const normalized = /(Z|[+-]\d\d:\d\d)$/i.test(text) ? text : `${text}Z`;
  return new Date(normalized);
}

function clinicalDateTimeLabel(value) {
  const date = parseClinicalDateTime(value);
  if (!date || Number.isNaN(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINICAL_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = type => parts.find(item => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

export const dateLabel = clinicalDateTimeLabel;
export const timeText = clinicalDateTimeLabel;

export function syncLabel(record) {
  return [
    record?.is_offline_capture && "离线采集",
    ({ synced: "已同步", syncing: "同步中", unsynced: "未同步" })[record?.sync_status] || "同步未知",
    record?.abnormal_shutdown && "异常断电",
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

export const biomarkers = {
  latency_ms: ["EMD 咽期启动潜伏期", "<380 ms", "avg_emd_ms", 0, "ms"],
  total_duration_s: ["PTT 吞咽总时程", "<1.90 s", "avg_ptt_s", 2, "s"],
  symmetry_pct: ["双侧 sEMG 对称度", ">75%", "avg_symmetry_pct", 1, "%"],
  wet_voice_hfr: ["HFR 吞咽后声门湿音比", "≥0.35 关注 / ≥0.70 高危", "max_wet_voice_hfr", 2, ""],
};

export const alertNames = { red: "高危", yellow: "关注", normal: "常规" };
export const alertClass = value => (Object.hasOwn(alertNames, value) ? value : "normal");

export function alertBadge(level, grade) {
  const risk = alertClass(level);
  return `${grade ? `<span class="grade-note">${escape(grade)} 级</span>` : ""}
    <span class="risk ${risk}">${icon(risk === "normal" ? "clipboard-check" : "flag", "icon-sm")}${alertNames[risk]}</span>`;
}

export function biomarkerRows(assessment, report) {
  return Object.entries(biomarkers).map(([key, [label, threshold, reportKey, digits, unit]]) => {
    const metric = assessment?.biomarkers?.find(item => item.key === key);
    const value = metric?.value ?? report?.extended_metrics?.[reportKey];
    const risk = !Number.isFinite(value) ? "normal" : key === "wet_voice_hfr"
      ? (value >= 0.70 ? "red" : value >= 0.35 ? "yellow" : "normal")
      : (metric?.abnormal ? "yellow" : "normal");
    const match = !Number.isFinite(value) ? "缺测" : risk === "normal" ? "未命中" : alertNames[risk];
    return `<tr><th scope="row">${label}</th><td class="metric">${measurement(value, digits, unit ? ` ${unit}` : "")}</td>
      <td>${escape(threshold)}<small>暂定参考／待核实</small></td><td><span class="risk ${risk}">${match}</span></td></tr>`;
  }).join("");
}

export function maskPhone(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "—";
  return raw.replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, "$1****$2");
}

export function formatApiError(status, data, fallbackText = "") {
  if (data && typeof data === "object") {
    if (typeof data.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
    if (Array.isArray(data.detail) && data.detail.length > 0) {
      const lines = data.detail.map(item => {
        if (!item || typeof item !== "object") return String(item || "");
        const field = Array.isArray(item.loc) ? item.loc.slice(-1)[0] : "";
        const msg = item.msg || "格式不正确";
        return field && field !== "body" ? `${field}: ${msg}` : msg;
      }).filter(Boolean);
      if (lines.length) return `输入校验未通过：${lines.join("；")}`;
    }
  }
  if (status === 413) return "提交内容过大（HTTP 413），请缩减后重试。";
  if (status === 401) return "登录凭证已失效，请重新登录。";
  if (status === 403) return "当前身份无权执行此操作（HTTP 403）。";
  if (status === 502 || status === 503 || status === 504) {
    return `服务暂时不可用（HTTP ${status}），请稍后重试。`;
  }
  const plain = String(fallbackText || "").trim();
  if (plain && !plain.startsWith("<") && plain.length <= 160) return plain;
  return `请求失败（HTTP ${status}），请稍后重试。`;
}
