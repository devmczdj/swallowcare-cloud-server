import { escape, renderDoctor } from "./doctor.js";
import { icon } from "./icons.js";
import { renderProfessional } from "./professional.js";
import { renderNurse } from "./nurse.js";

const byId = id => document.getElementById(id);
const roleNames = {
  doctor: ["stethoscope", "医生"],
  slp: ["speech", "言语治疗师"],
  nurse: ["heart-pulse", "护士"],
  patient: ["user-round", "患者"],
  family: ["users-round", "家属"],
};
const clinicianRoles = new Set(["doctor", "slp", "nurse"]);
const pages = {
  doctor: ["file-text", "医生结论页"],
  nurse: ["heart-pulse", "护士监测页"],
  professional: ["audio-waveform", "专业详情页"],
};
const view = byId("view");
let token;
let user;
let generation = 0;
let pageVersion = 0;
let disposePage;
const context = { patientId: null, sessionId: null, clipId: null };
const remember = next => Object.assign(context, next);

async function api(path, { method = "GET", body, asText = false } = {}) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/v1/${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  if (asText && response.ok) return response.text();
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
  const node = element("button");
  node.innerHTML = label;
  node.type = "button";
  node.addEventListener("click", run);
  return node;
}

function notice(message = "") {
  byId("notice").textContent = message;
  byId("notice").hidden = !message;
}

function showStatus(simulated, syncText = "云端同步待查询", syncIcon = "cloud") {
  byId("watermark").hidden = !simulated;
  byId("sync").innerHTML = `${icon(syncIcon, "icon-sm")}${escape(syncText)}`;
}

function empty(title, message, iconName = "info") {
  const section = element("section", undefined, "empty");
  const heading = element("h1");
  heading.innerHTML = `${icon(iconName)}${escape(title)}`;
  section.append(heading, element("p", message));
  view.replaceChildren(section);
  return section;
}

function renderPage(page) {
  if (!user?.badge_verified || !clinicianRoles.has(user.role)) return;
  if (user.role === "nurse" && page !== "nurse") return;
  disposePage?.();
  disposePage = undefined;
  document.body.classList.remove("print-preview");
  for (const item of byId("navigation").children) {
    if (item.dataset.page === page) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const version = ++pageVersion;
  showStatus(true);
  const props = {
    view, api, user, showStatus, active: () => pageVersion === version,
    professional: () => renderPage("professional"), doctor: () => renderPage("doctor"), context, remember,
  };
  if (page === "doctor") return renderDoctor(props);
  if (page === "nurse") {
    disposePage = renderNurse(props);
    return;
  }
  disposePage = renderProfessional(props);
}

function verifyBadge() {
  const panel = empty("核验执业工牌", "填写机构、工牌号与 MDT 组后提交核验。", "clipboard-check");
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
  byId("identity").innerHTML = user
    ? `${icon(roleNames[user.role][0], "icon-sm")}<span>${escape(user.display_name)} / ${escape(roleNames[user.role][1])}</span>`
    : `${icon("user-round", "icon-sm")}<span>尚未登录</span>`;
  const nav = byId("navigation");
  nav.replaceChildren();
  nav.hidden = true;
  /* 登录后收起角色栏，切换角色与退出放进右上角身份区 */
  byId("role-bar").hidden = Boolean(user);
  byId("switch-role").hidden = byId("logout").hidden = !user;
  showStatus(Boolean(user));
  if (!user) return empty("临床工作台登录", "同意使用演示数据后，选择角色进入工作台。", "user-round");
  if (!clinicianRoles.has(user.role)) {
    return empty("患者／家属权限", "患者/家属端仅看普通版，已物理剥离波形且无临床控制台访问权限。", "lock");
  }
  if (!user.badge_verified) return verifyBadge();
  nav.hidden = false;
  const available = user.role === "nurse" ? ["nurse"] : ["doctor", "nurse", "professional"];
  for (const page of available) {
    const [iconName, label] = pages[page];
    const item = button(`${icon(iconName, "icon-sm")} ${label}`, () => renderPage(page));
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

for (const [role, [iconName, label]] of Object.entries(roleNames)) {
  byId("roles").append(button(`${icon(iconName, "icon-sm")} ${label}`, () => login(role)));
}

/* 未勾选同意时角色按钮置灰并说明原因，避免先点角色再报错 */
function syncConsent() {
  const agreed = byId("consent").checked;
  for (const item of byId("roles").children) item.disabled = !agreed;
  byId("role-hint").hidden = agreed;
  if (agreed && byId("notice").textContent === "请先勾选同意使用演示数据。") notice();
}
byId("consent").addEventListener("change", syncConsent);
function logout() {
  ++generation;
  token = user = undefined;
  remember({ patientId: null, sessionId: null, clipId: null });
  notice();
  renderIdentity();
}
byId("logout").addEventListener("click", logout);
byId("switch-role").addEventListener("click", () => {
  logout();
  byId("roles").querySelector("button:not(:disabled)")?.focus();
});
syncConsent();
renderIdentity();

/* Sticky header elevation fallback for browsers without scroll-state container queries */
if (!CSS.supports("container-type", "scroll-state")) {
  const sentinel = document.querySelector(".masthead-sentinel");
  const masthead = document.querySelector(".masthead");
  if (sentinel && masthead && "IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      masthead.classList.toggle("is-stuck", !entry.isIntersecting);
    }, { threshold: [0] }).observe(sentinel);
  }
}
