import { renderDoctor } from "./doctor.js";
import { renderNurse } from "./nurse.js";

const byId = id => document.getElementById(id);
const roleNames = { doctor: "医生", slp: "言语治疗师", nurse: "护士", patient: "患者", family: "家属" };
const clinicianRoles = new Set(["doctor", "slp", "nurse"]);
const pages = { doctor: "医生结论页", nurse: "护士监测页", professional: "专业详情页" };
const view = byId("view");
let token;
let user;
let generation = 0;
let pageVersion = 0;
let disposePage;
const context = { patientId: null, sessionId: null, clipId: null };
const remember = next => Object.assign(context, next);

async function api(path, { method = "GET", body } = {}) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/v1/${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "请求失败，请检查输入后重试。");
  return data;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, run) {
  const node = element("button", label);
  node.type = "button";
  node.addEventListener("click", run);
  return node;
}

function notice(message = "") {
  byId("notice").textContent = message;
  byId("notice").hidden = !message;
}

function showStatus(simulated, syncText = "云端同步待查询") {
  byId("watermark").hidden = !simulated;
  byId("sync").textContent = syncText;
}

function empty(title, message) {
  const section = element("section", undefined, "empty");
  section.append(element("h1", title), element("p", message));
  view.replaceChildren(section);
  return section;
}

function renderPage(page) {
  if (!user?.badge_verified || !clinicianRoles.has(user.role)) return;
  if (user.role === "nurse" && page !== "nurse") return;
  disposePage?.();
  disposePage = undefined;
  document.body.classList.remove("print-preview");
  for (const item of byId("navigation").children) item.setAttribute("aria-pressed", item.dataset.page === page);
  const version = ++pageVersion;
  showStatus(true);
  const props = {
    view, api, user, showStatus, active: () => pageVersion === version,
    professional: () => renderPage("professional"), context, remember,
  };
  if (page === "doctor") return renderDoctor(props);
  if (page === "nurse") {
    disposePage = renderNurse(props);
    return;
  }
  const panel = empty(pages[page], "四通道波形精读与事件改判将在 Batch 4 开放。");
  if (context.patientId != null) {
    panel.append(element("p", `已保留患者编号索引 ${context.patientId}／会话 ${context.sessionId ?? "—"}／切片 ${context.clipId ?? "—"}`));
  }
}

function verifyBadge() {
  const panel = empty("核验执业工牌", "填写机构、工牌号与 MDT 组后提交核验。");
  const form = element("form", undefined, "fields");
  for (const [key, label] of [["hospital_name", "机构名称"], ["badge_no", "工牌号"], ["mdt_group", "MDT 组"]]) {
    const field = element("label", label);
    const input = element("input");
    input.name = key;
    input.required = true;
    field.append(input);
    form.append(field);
  }
  form.append(element("button", "核验工牌", "primary"));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const request = generation;
    try {
      const result = await api("auth/clinician-verify", {
        method: "POST", body: { ...Object.fromEntries(new FormData(form)), mdt_role: user.role },
      });
      if (request !== generation) return;
      token = result.access_token;
      user = { ...user, ...result.clinician, badge_verified: true };
      notice();
      renderIdentity();
    } catch (error) {
      if (request === generation) notice(error.message);
    }
  });
  panel.append(form);
}

function renderIdentity() {
  disposePage?.();
  disposePage = undefined;
  ++pageVersion;
  document.body.classList.remove("print-preview");
  byId("identity").textContent = user ? `${user.display_name} / ${roleNames[user.role]}` : "尚未登录";
  const nav = byId("navigation");
  nav.replaceChildren();
  nav.hidden = true;
  showStatus(Boolean(user));
  if (!user) return empty("临床工作台登录", "同意使用演示数据后，选择角色进入工作台。");
  if (!clinicianRoles.has(user.role)) {
    return empty("患者／家属权限", "患者/家属端仅看普通版，已物理剥离波形且无临床控制台访问权限。");
  }
  if (!user.badge_verified) return verifyBadge();
  nav.hidden = false;
  const available = user.role === "nurse" ? ["nurse"] : ["doctor", "nurse", "professional"];
  for (const page of available) {
    const item = button(pages[page], () => renderPage(page));
    item.dataset.page = page;
    nav.append(item);
  }
  renderPage(available[0]);
}

async function login(role) {
  if (!byId("consent").checked) return notice("请先勾选同意使用演示数据。");
  const request = ++generation;
  token = user = undefined;
  remember({ patientId: null, sessionId: null, clipId: null });
  renderIdentity();
  notice("正在登录演示角色…");
  try {
    const loginResult = await api("auth/wx-login", { method: "POST", body: { demo_role: role, accept_consent: true } });
    if (request !== generation) return;
    token = loginResult.access_token;
    const profile = await api("auth/me");
    if (request !== generation) return;
    user = profile.user;
    notice();
    renderIdentity();
  } catch (error) {
    if (request === generation) notice(error.message);
  }
}

for (const [role, label] of Object.entries(roleNames)) {
  byId("roles").append(button(label, () => login(role)));
}
renderIdentity();
