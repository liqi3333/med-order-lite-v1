import { APP_NAME, SAFETY_DISCLAIMER } from "../config.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils/html.js";
import { icons } from "../utils/icons.js";
import { wireAISettingsButton } from "./ai-settings-modal.js";

const navItems = [
  { href: "#/drugs", match: "#/drugs", label: "查询", icon: icons.search(15) },
  { href: "#/import", match: "#/import", label: "导入", icon: icons.upload(15) },
  { href: "#/orders", match: "#/orders", label: "医嘱", icon: icons.clipboard(15) },
];

export function backendStatusHtml(): string {
  const label = state.backendOnline ? "已连接" : "离线";
  const title = state.backendOnline
    ? `后端服务正常（${state.backendMessage}）`
    : `后端离线：${state.backendMessage}`;
  const tone = state.backendOnline ? "approved" : "warning";
  return `<span class="status-pill" title="${escapeHtml(title)}"><span class="status-dot ${tone}"></span><span class="status-text">${label}</span></span>`;
}

function isActive(activeHash: string, match: string): boolean {
  if (activeHash === "#/" && match === "#/drugs") return true;
  return activeHash === match || activeHash.startsWith(`${match}/`) || activeHash.startsWith(`${match}?`);
}

export function renderShell(content: string, title = APP_NAME, _subtitle = "") {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) return;
  document.title = title && title !== APP_NAME ? `${title} · ${APP_NAME}` : APP_NAME;
  const activeHash = (window.location.hash || "#/drugs").split("?")[0];
  const navHtml = navItems
    .map((item) => {
      const active = isActive(activeHash, item.match);
      return `<a class="nav-item ${active ? "active" : ""}" href="${item.href}"${active ? ' aria-current="page"' : ""}>${item.icon}<span>${item.label}</span></a>`;
    })
    .join("");

  const aiDotClass = state.aiEnabled && state.aiModel ? "approved" : "muted";
  const aiLabel = state.aiEnabled && state.aiModel ? state.aiModel : "模型设置";

  app.innerHTML = `
    <div class="app-shell">
      <nav class="nav" aria-label="主导航">
        <div class="nav-inner">
          <a class="nav-brand" href="#/drugs">
            <span class="brand-mark">${icons.pill(16)}</span>
            <span class="brand-text">${escapeHtml(APP_NAME)}</span>
          </a>
          <div class="nav-links">${navHtml}</div>
          <div class="nav-status">
            ${backendStatusHtml()}
            <button id="open-ai-settings" class="nav-action-btn" type="button" title="AI 模型设置">
              <span class="status-dot ${aiDotClass}" id="nav-ai-dot"></span>
              <span class="nav-action-text">${escapeHtml(aiLabel)}</span>
            </button>
          </div>
        </div>
      </nav>
      <main class="main">${content}</main>
      <footer class="footer">
        <p>${escapeHtml(SAFETY_DISCLAIMER)}</p>
      </footer>
    </div>`;
  wireAISettingsButton();
}

export function renderLoading(message = "正在加载药物库...") {
  renderShell(`<div class="card"><div class="loading">${escapeHtml(message)}</div></div>`);
}

export function renderError(message: string, title = "发生错误") {
  renderShell(`
    <div class="error-panel">
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(message)}</p>
      <div class="actions" style="justify-content:center; margin-top:16px;">
        <a class="btn btn-ghost btn-sm" href="#/drugs">${icons.arrowLeft(14)}返回药物查询</a>
      </div>
    </div>`);
}
