import { renderDoctor } from "./doctor.js";
import { icon } from "./icons.js";
import { renderProfessional } from "./professional.js";
import { renderNurse } from "./nurse.js";
import { clearAllDrafts } from "./clinical-draft.js";
import { escape, formatApiError } from "./utils.js";

const TOKEN_KEY = "swallowcare.console.token";
const byId = id => document.getElementById(id);
const roleNames = {
  doctor: ["stethoscope", "医生"],
  slp: ["speech", "言语治疗师"],
  nurse: ["heart-pulse", "护士"],
  admin: ["lock", "平台管理员"],
  patient: ["user-round", "患者"],
  family: ["users-round", "家属"],
};
const clinicianRoles = new Set(["doctor", "slp", "nurse"]);
const pages = {
  doctor: ["file-text", "医生结论页"],
  nurse: ["heart-pulse", "护士监测页"],
  professional: ["audio-waveform", "专业详情页"],
};
const pageTitle = page => pages[page]?.[1] ?? "临床控制台";
const view = byId("view");
let token;
let user;
let generation = 0;
let pageVersion = 0;
let disposePage;
let currentPage = null;
let desiredPage = null;
const context = { patientId: null, sessionId: null, clipId: null, nurseFlow: null };

function parseHashState() {
  const hash = (window.location.hash || "").replace(/^#/, "");
  const params = new URLSearchParams(hash);
  const p = params.get("page");
  const numOrNull = key => {
    const raw = params.get(key);
    if (!raw) return null;
    const val = Number(raw);
    return Number.isInteger(val) && val > 0 ? val : null;
  };
  return {
    page: p && Object.hasOwn(pages, p) ? p : null,
    patientId: numOrNull("patient"),
    sessionId: numOrNull("session"),
    clipId: numOrNull("clip"),
  };
}

function applyHashState(state) {
  desiredPage = state.page;
  context.patientId = state.patientId;
  context.sessionId = state.sessionId;
  context.clipId = state.clipId;
  return state;
}

function readHashState() {
  return applyHashState(parseHashState());
}

function hashFor(page) {
  const params = new URLSearchParams();
  if (page && Object.hasOwn(pages, page)) params.set("page", page);
  if (context.patientId) params.set("patient", String(context.patientId));
  if (context.sessionId) params.set("session", String(context.sessionId));
  if (page === "professional" && context.clipId) params.set("clip", String(context.clipId));
  const encoded = params.toString();
  return window.location.pathname + window.location.search + (encoded ? `#${encoded}` : "");
}

function refreshNavigationHrefs() {
  if (!user) return;
  for (const item of byId("navigation").children) {
    if (item.dataset.page) item.href = hashFor(item.dataset.page);
  }
}

function writeHashState(page = currentPage, { replace = true } = {}) {
  try {
    if (!user || !clinicianRoles.has(user.role) || !user.badge_verified) {
      if (window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      return;
    }
    const target = hashFor(page);
    window.history[replace ? "replaceState" : "pushState"]({ page: page ?? null }, "", target);
    refreshNavigationHrefs();
  } catch {
    /* ignore history restrictions */
  }
}

const remember = next => {
  Object.assign(context, next);
  writeHashState(currentPage, { replace: true });
};

function saveToken(value) {
  token = value || undefined;
  try {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore storage failures in private browsing */
  }
}

function readStoredToken() {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY) || undefined;
  } catch {
    return undefined;
  }
}

async function api(path, { method = "GET", body, asText = false, timeoutMs = 15000 } = {}) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body) headers.set("Content-Type", "application/json");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(`/api/v1/${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    if (error?.name === "AbortError") {
      throw new Error("请求超时，请检查网络连接后重试。");
    }
    throw new Error("网络连接失败，请确认服务已启动。");
  }
  clearTimeout(timer);

  if (response.status === 401 && token && !path.startsWith("auth/")) {
    logout("登录凭证已失效，请重新登录。");
    throw new Error("登录凭证已失效，请重新登录。");
  }
  const rawText = await response.text();
  if (asText && response.ok) return rawText;
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(formatApiError(response.status, data, rawText));
  }
  return data ?? {};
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

function showStatus(syncText = "云端同步待查询", syncIcon = "cloud") {
  byId("sync").innerHTML = `${icon(syncIcon, "icon-sm")}${escape(syncText)}`;
}

function empty(title, message, iconName = "info", actionLink) {
  const section = element("section", undefined, "empty");
  const heading = element("h1");
  heading.innerHTML = `${icon(iconName)}${escape(title)}`;
  section.append(heading, element("p", message));
  if (actionLink) {
    const link = element("a", actionLink.label, "portal-cta");
    link.href = actionLink.href;
    section.append(link);
  }
  view.replaceChildren(section);
  return section;
}

function renderLogin() {
  const section = element("section", undefined, "login-card");
  section.innerHTML = `
    <h1 class="icon-heading">${icon("stethoscope")}临床工作台登录</h1>
    <p class="subtle">请使用医院或课题组分配的医护账号与密码登录。</p>
    <form class="fields" data-login-form>
      <label>工号 / 账号<input name="username" type="text" autocomplete="username" required placeholder="请输入账号"></label>
      <label>密码<input name="password" type="password" autocomplete="current-password" required placeholder="请输入密码"></label>
      <label class="consent"><input name="accept_consent" type="checkbox"> 我已阅读并遵守《临床数据访问与隐私保护规范》</label>
      <button type="submit" class="primary">登录工作台</button>
    </form>`;
  const form = section.querySelector("[data-login-form]");
  const submitBtn = form.querySelector("button[type='submit']");
  const consent = form.querySelector("[name='accept_consent']");
  const consentLabel = consent.closest("label");
  consent.addEventListener("change", () => {
    if (consent.checked) {
      consentLabel.classList.remove("is-invalid");
      notice();
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    const accepted = consent.checked;
    if (!accepted) {
      consentLabel.classList.add("is-invalid");
      consent.focus();
      return notice("请先勾选同意《临床数据访问与隐私保护规范》。");
    }
    const req = ++generation;
    submitBtn.disabled = true;
    notice("正在验证登录凭证…");
    try {
      const loginResult = await api("auth/login", {
        method: "POST",
        body: {
          username: (fields.username || "").trim(),
          password: fields.password || "",
          accept_consent: true,
        },
      });
      if (req !== generation) return;
      saveToken(loginResult.access_token);
      const profile = await api("auth/me");
      if (req !== generation) return;
      user = profile.user;
      notice();
      renderIdentity();
    } catch (error) {
      if (req === generation) {
        saveToken(undefined);
        user = undefined;
        notice(error.message);
      }
    } finally {
      if (req === generation && submitBtn.isConnected) submitBtn.disabled = false;
    }
  });
  view.replaceChildren(section);
  form.querySelector("[name='username']")?.focus();
}

function focusPageHeading() {
  const heading = view.querySelector("h1");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    return;
  }
  view.tabIndex = -1;
  view.focus({ preventScroll: true });
}

async function renderPage(page, { historyMode = "replace", focus = false, force = false } = {}) {
  if (!user?.badge_verified || !clinicianRoles.has(user.role)) return;
  if (user.role === "nurse" && page !== "nurse") return;
  if (!force && page === currentPage) {
    if (focus) {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      focusPageHeading();
    }
    return;
  }
  disposePage?.();
  disposePage = undefined;
  currentPage = page;
  if (historyMode !== "none") writeHashState(page, { replace: historyMode !== "push" });
  document.title = `${pageTitle(page)} · 咽安护临床控制台`;
  document.body.classList.remove("print-preview");
  for (const item of byId("navigation").children) {
    if (item.dataset.page === page) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const version = ++pageVersion;
  showStatus("正在同步云端记录");
  const props = {
    view, api, user, showStatus, active: () => pageVersion === version,
    professional: () => renderPage("professional"), doctor: () => renderPage("doctor"), context, remember,
  };
  let rendering;
  if (page === "doctor") rendering = renderDoctor(props);
  if (page === "nurse") {
    disposePage = renderNurse(props);
  } else if (page === "professional") {
    disposePage = renderProfessional(props);
  }
  if (focus) {
    await Promise.resolve(rendering);
    if (version === pageVersion) {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      focusPageHeading();
    }
  }
}

function verifyBadge() {
  const panel = empty("核验执业工牌", "当前账号尚未完成院内执业工牌核验，请联系所在机构管理员核验或填写认证信息。", "clipboard-check");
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
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;
    const request = generation;
    submitBtn.disabled = true;
    try {
      const result = await api("auth/clinician-verify", {
        method: "POST", body: { ...Object.fromEntries(new FormData(form)), mdt_role: user.role },
      });
      if (request !== generation) return;
      saveToken(result.access_token);
      user = { ...user, ...result.clinician, badge_verified: true };
      notice();
      renderIdentity();
    } catch (error) {
      if (request === generation) notice(error.message);
    } finally {
      if (request === generation && submitBtn.isConnected) submitBtn.disabled = false;
    }
  });
  panel.append(form);
}

function renderIdentity() {
  disposePage?.();
  disposePage = undefined;
  ++pageVersion;
  document.body.classList.remove("print-preview");
  const roleMeta = user && roleNames[user.role] ? roleNames[user.role] : ["user-round", user?.role || "用户"];
  const badgePart = user?.badge_no ? ` · ${user.badge_no}` : "";
  byId("identity").innerHTML = user
    ? `${icon(roleMeta[0], "icon-sm")}<span>${escape(user.display_name)} · ${escape(roleMeta[1])}${escape(badgePart)}</span>`
    : `${icon("user-round", "icon-sm")}<span>尚未登录</span>`;
  const nav = byId("navigation");
  nav.replaceChildren();
  nav.hidden = true;
  byId("logout").hidden = !user;
  byId("web-link").hidden = !(user && user.role === "admin");

  if (!user) {
    document.title = "临床工作台登录 · 咽安护";
    showStatus("请先登录");
    return renderLogin();
  }
  if (user.role === "admin") {
    document.title = "云端数据中心 · 咽安护";
    showStatus("管理员账号已登录", "lock");
    return empty(
      "请前往云端数据中心",
      "当前账号为平台管理员身份。设备管理、全院报告台账与原始文件下载请前往云端数据中心。",
      "lock",
      { label: "打开云端数据中心 (/web/)", href: "/web/" },
    );
  }
  if (!clinicianRoles.has(user.role)) {
    document.title = "受限访问 · 咽安护";
    showStatus("无临床控制台访问权限", "lock");
    return empty("患者／家属权限受限", "患者与家属端仅提供普通版随访指引，已物理剥离波形且无临床控制台访问权限。", "lock");
  }
  if (!user.badge_verified) {
    document.title = "核验执业工牌 · 咽安护";
    showStatus("待工牌核验", "clipboard-check");
    return verifyBadge();
  }
  nav.hidden = false;
  const available = user.role === "nurse" ? ["nurse"] : ["doctor", "nurse", "professional"];
  for (const page of available) {
    const [iconName, label] = pages[page];
    const item = element("a");
    item.href = hashFor(page);
    item.innerHTML = `${icon(iconName, "icon-sm")}<span>${escape(label)}</span>`;
    item.dataset.page = page;
    item.addEventListener("click", event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      renderPage(page, { historyMode: "push", focus: true });
    });
    nav.append(item);
  }
  const initialPage = available.includes(desiredPage)
    ? desiredPage
    : (available.includes(currentPage) ? currentPage : available[0]);
  desiredPage = null;
  renderPage(initialPage, { historyMode: "replace" });
}

function logout(message = "") {
  ++generation;
  saveToken(undefined);
  user = undefined;
  currentPage = null;
  desiredPage = null;
  clearAllDrafts();
  Object.assign(context, { patientId: null, sessionId: null, clipId: null, nurseFlow: null });
  writeHashState(null);
  notice(message);
  renderIdentity();
}

byId("logout").addEventListener("click", () => logout());
byId("skip-link").addEventListener("click", event => {
  event.preventDefault();
  byId("main-content").focus();
});

async function restoreSession() {
  readHashState();
  const existing = readStoredToken();
  if (!existing) {
    renderIdentity();
    return;
  }
  token = existing;
  try {
    const profile = await api("auth/me");
    user = profile.user;
  } catch {
    saveToken(undefined);
    user = undefined;
  }
  renderIdentity();
}

let pendingURLSync = 0;
function syncPageFromLocation() {
  if (!user?.badge_verified || !clinicianRoles.has(user.role)) return;
  const state = applyHashState(parseHashState());
  const available = user.role === "nurse" ? ["nurse"] : ["doctor", "nurse", "professional"];
  const page = available.includes(state.page) ? state.page : available[0];
  desiredPage = null;
  renderPage(page, { historyMode: state.page === page ? "none" : "replace", focus: true, force: true });
}
function schedulePageSync() {
  window.clearTimeout(pendingURLSync);
  pendingURLSync = window.setTimeout(syncPageFromLocation, 0);
}
window.addEventListener("popstate", schedulePageSync);
window.addEventListener("hashchange", schedulePageSync);

restoreSession();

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
