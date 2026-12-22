import { generateOrder } from "../api/order-api.js";
import { searchDrugs } from "../api/drug-api.js";
import { renderShell } from "../components/shell.js";
import { state } from "../state.js";
import { CandidateOrderTemplate } from "../types/order.js";
import { escapeHtml, optionHtml, qs, splitList, valueOf } from "../utils/html.js";
import { icons } from "../utils/icons.js";
import { showToast } from "../utils/toast.js";

const SCENARIOS = [
  { value: "outpatient", label: "门诊" },
  { value: "inpatient_long_term", label: "住院长期" },
  { value: "inpatient_stat", label: "住院临时" },
  { value: "emergency", label: "急诊" },
];

let activeScenario = "outpatient";
let activeTemplateView: "simple" | "full" = "simple";

function getParam(name: string): string {
  return new URLSearchParams(window.location.hash.split("?")[1] || "").get(name) || "";
}

function scenarioToLabel(value: string): string {
  return SCENARIOS.find((s) => s.value === value)?.label || value;
}

function warningLevelLabel(level: string): string {
  return { block: "阻断", warning: "警告", info: "提示" }[level] || level;
}

function warningLevelClass(level: string): string {
  return level === "block" ? "danger" : level === "warning" ? "warning" : "info";
}

function patientFilledCount(): number {
  const fields = [
    valueOf("#age").trim(),
    valueOf("#weight").trim(),
    valueOf("#allergies").trim(),
    valueOf("#renal").trim(),
    valueOf("#hepatic").trim(),
    valueOf("#pregnancy") === "true" ? "1" : "",
    valueOf("#lactation") === "true" ? "1" : "",
  ];
  return fields.filter(Boolean).length;
}

function syncPatientSummary(): void {
  const el = qs("#patient-ctx-summary");
  if (!el) return;
  const n = patientFilledCount();
  el.textContent = n > 0 ? `补充患者情况（已填 ${n} 项）` : "补充患者情况（可选）";
}

function renderOrderResult(order: CandidateOrderTemplate): string {
  const simpleTemplate =
    order.simplifiedTemplateText ||
    [
      `药品：${order.drugName}`,
      `剂量：请医生填写剂量`,
      `规格：${order.structured.medication_name}`,
      `频次：${order.structured.frequency}`,
      `途径：${order.structured.route}`,
      `用法用量：${order.structured.dosage}`,
    ].join("\n");

  const isSimple = activeTemplateView === "simple";

  return `<div class="stack">
    <section class="card">
      <div class="result-header">
        <div class="actions">
          <h3 style="margin:0;">候选医嘱模板</h3>
          <span class="tag">${escapeHtml(scenarioToLabel(order.scenario))}</span>
        </div>
        <div class="actions">
          <div class="segmented" role="tablist" aria-label="模板视图">
            <button type="button" class="seg-btn ${isSimple ? "active" : ""}" data-template-view="simple" role="tab" aria-selected="${isSimple}">简化版</button>
            <button type="button" class="seg-btn ${!isSimple ? "active" : ""}" data-template-view="full" role="tab" aria-selected="${!isSimple}">完整版</button>
          </div>
          <button id="copy-active-order" class="btn btn-primary btn-sm" type="button">${icons.copy(13)}复制</button>
        </div>
      </div>
      <pre id="order-template-text" class="order-output">${escapeHtml(isSimple ? simpleTemplate : order.templateText)}</pre>
    </section>

    <div class="grid two">
      <section class="card">
        <h3>${icons.alertTriangle(15)}风险提示</h3>
        <div class="list">
          ${
            order.warnings
              .map(
                (w) => `<div class="item">
                  <span class="tag ${warningLevelClass(w.level)}">${escapeHtml(warningLevelLabel(w.level))}</span>
                  <p>${escapeHtml(w.source ? `${w.source}：${w.message}` : w.message)}</p>
                </div>`,
              )
              .join("") || '<p class="muted small">无结构化风险提示</p>'
          }
        </div>
      </section>
      <section class="card">
        <h3>${icons.fileText(15)}来源片段</h3>
        <div class="list">
          ${
            order.sourceSections
              .map(
                (s) => `<div class="item">
                  <strong class="small">${escapeHtml(s.section)}</strong>
                  <p>${escapeHtml(s.text)}</p>
                </div>`,
              )
              .join("") || '<p class="muted small">无来源片段</p>'
          }
        </div>
      </section>
    </div>

    <div class="disclaimer-bar">${icons.info(14)}<span>${escapeHtml(order.disclaimer)}</span></div>
  </div>`;
}

export async function renderOrderPage(): Promise<void> {
  if (state.drugs.length === 0) {
    try {
      const result = await searchDrugs({});
      state.drugs = result.items;
    } catch {
      /* ignore */
    }
  }
  const selectedDrug = getParam("drug") || state.drugs[0]?.id || "";
  activeScenario = "outpatient";
  activeTemplateView = "simple";

  renderShell(
    `
    <a class="back-link" href="#/drugs">${icons.arrowLeft(14)}返回药物查询</a>

    <div class="page-header">
      <div>
        <h1 class="page-title">候选医嘱</h1>
        <p class="page-desc">选择药物与场景，基于说明书结构化字段生成候选医嘱模板</p>
      </div>
    </div>

    <section class="card">
      <div class="form-grid">
        <div class="form-field">
          <label>药物 <span class="required">*</span></label>
          <select id="order-drug" class="select">${optionHtml(state.drugs.map((d) => ({ value: d.id, label: d.generic_cn })), selectedDrug, "请选择药物")}</select>
        </div>
        <div class="form-field">
          <label>诊断 / 用途说明</label>
          <input id="diagnosis" class="input" placeholder="可选，如：社区获得性肺炎" />
        </div>
      </div>

      <div class="form-field" style="margin-top:14px;">
        <label>医嘱场景</label>
        <div class="segmented" role="radiogroup" aria-label="医嘱场景">
          ${SCENARIOS.map(
            (s) =>
              `<button type="button" class="seg-btn ${s.value === activeScenario ? "active" : ""}" data-scenario="${s.value}" role="radio" aria-checked="${s.value === activeScenario}">${s.label}</button>`,
          ).join("")}
        </div>
      </div>

      <details class="advanced-panel" style="margin-top:16px;">
        <summary id="patient-ctx-summary">补充患者情况（可选）</summary>
        <div class="form-grid three" style="margin-top:14px;">
          <div class="form-field"><label>年龄</label><input id="age" class="input" placeholder="可选" /></div>
          <div class="form-field"><label>体重</label><input id="weight" class="input" placeholder="可选" /></div>
          <div class="form-field"><label>过敏史</label><input id="allergies" class="input" placeholder="多个用逗号分隔" /></div>
          <div class="form-field"><label>肾功能</label><input id="renal" class="input" placeholder="未知 / 正常 / 异常" /></div>
          <div class="form-field"><label>肝功能</label><input id="hepatic" class="input" placeholder="未知 / 正常 / 异常" /></div>
          <div class="form-field">
            <label>妊娠</label>
            <select id="pregnancy" class="select"><option value="false">否 / 未知</option><option value="true">是</option></select>
          </div>
          <div class="form-field">
            <label>哺乳</label>
            <select id="lactation" class="select"><option value="false">否 / 未知</option><option value="true">是</option></select>
          </div>
        </div>
      </details>

      <div class="actions" style="margin-top:18px;">
        <button id="generate-order" class="btn btn-primary" type="button">${icons.clipboard(14)}生成候选医嘱</button>
      </div>
    </section>

    <section id="order-result" style="margin-top:20px;"></section>
  `,
    "候选医嘱",
  );

  // Scenario pills
  document.querySelectorAll<HTMLButtonElement>("[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeScenario = btn.dataset.scenario || "outpatient";
      document.querySelectorAll<HTMLButtonElement>("[data-scenario]").forEach((b) => {
        const active = b.dataset.scenario === activeScenario;
        b.classList.toggle("active", active);
        b.setAttribute("aria-checked", String(active));
      });
    });
  });

  // Live patient context badge
  ["#age", "#weight", "#allergies", "#renal", "#hepatic", "#pregnancy", "#lactation"].forEach((sel) => {
    qs(sel)?.addEventListener("input", syncPatientSummary);
    qs(sel)?.addEventListener("change", syncPatientSummary);
  });

  let lastOrder: CandidateOrderTemplate | null = null;

  function wireResultActions(order: CandidateOrderTemplate): void {
    const simpleText =
      order.simplifiedTemplateText ||
      [
        `药品：${order.drugName}`,
        `剂量：请医生填写剂量`,
        `规格：${order.structured.medication_name}`,
        `频次：${order.structured.frequency}`,
        `途径：${order.structured.route}`,
        `用法用量：${order.structured.dosage}`,
      ].join("\n");

    document.querySelectorAll<HTMLButtonElement>("[data-template-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTemplateView = (btn.dataset.templateView as "simple" | "full") || "simple";
        document.querySelectorAll<HTMLButtonElement>("[data-template-view]").forEach((b) => {
          const active = b.dataset.templateView === activeTemplateView;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", String(active));
        });
        const pre = qs("#order-template-text");
        if (pre) pre.textContent = activeTemplateView === "simple" ? simpleText : order.templateText;
      });
    });

    qs("#copy-active-order")?.addEventListener("click", async () => {
      const text = activeTemplateView === "simple" ? simpleText : order.templateText;
      await navigator.clipboard?.writeText(text);
      const copyBtn = qs<HTMLButtonElement>("#copy-active-order");
      if (copyBtn) {
        copyBtn.innerHTML = `${icons.check(13)}已复制`;
        window.setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.innerHTML = `${icons.copy(13)}复制`;
        }, 1600);
      }
      showToast(`${scenarioToLabel(order.scenario)}${activeTemplateView === "simple" ? "简化版" : "完整版"}医嘱已复制`, "success");
    });
  }

  qs("#generate-order")?.addEventListener("click", async () => {
    const drugId = valueOf("#order-drug");
    if (!drugId) {
      showToast("请选择药物", "warning");
      return;
    }
    const target = qs("#order-result");
    if (target) target.innerHTML = `<div class="card"><div class="loading">正在生成候选医嘱...</div></div>`;
    try {
      const order = await generateOrder({
        drugId,
        diagnosis: valueOf("#diagnosis") || undefined,
        scenario: activeScenario,
        patientContext: {
          age: valueOf("#age"),
          weight: valueOf("#weight"),
          allergies: splitList(valueOf("#allergies")),
          renalFunction: valueOf("#renal"),
          hepaticFunction: valueOf("#hepatic"),
          pregnancy: valueOf("#pregnancy") === "true",
          lactation: valueOf("#lactation") === "true",
        },
      });
      lastOrder = order;
      activeTemplateView = "simple";
      if (target) target.innerHTML = renderOrderResult(order);
      wireResultActions(order);
      showToast("候选医嘱已生成", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
      showToast(message, "danger");
    }
    void lastOrder;
  });
}
