import { getDrug, getRawDrugMarkdown, searchDrugs, searchDrugsAI } from "../api/drug-api.js";
import {
  renderDrugCard,
  categoryLabel,
  dosageFormLabel,
  riskTagLabel,
  routeLabel,
  systemLabel,
} from "../components/drug-card.js";
import { renderError, renderShell } from "../components/shell.js";
import { state } from "../state.js";
import { DrugFilter, DrugIndexItem } from "../types/drug.js";
import { escapeHtml, optionHtml, qs, valueOf } from "../utils/html.js";
import { icons } from "../utils/icons.js";
import { showToast } from "../utils/toast.js";

type SearchMode = "keyword" | "ai";

let searchMode: SearchMode = "keyword";
let filtersOpen = false;
let filters: DrugFilter = {
  q: "",
  system: "",
  primaryCategory: "",
  secondaryCategory: "",
  route: "",
  dosageForm: "",
};
let aiQuery = "";
let currentItems: DrugIndexItem[] = [];
let hasSearched = false;
let aiSearchExplanation = "";
let aiSearchParams = "";
let aiSearchTimeMs = 0;

function categoriesForSystem(system: string) {
  return (state.taxonomies?.drugCategories.categories || [])
    .filter((cat) => !system || cat.system === system)
    .map((cat) => ({ value: cat.value, label: cat.label }));
}

function childrenForCategory(primary: string) {
  return (
    state.taxonomies?.drugCategories.categories.find((cat) => cat.value === primary)?.children || []
  );
}

function activeFilterCount(): number {
  return [
    filters.system,
    filters.primaryCategory,
    filters.secondaryCategory,
    filters.dosageForm,
    filters.route,
  ].filter(Boolean).length;
}

function hasAnyState(): boolean {
  return Boolean(hasSearched || filters.q || aiQuery || activeFilterCount() > 0);
}

function readFilters(): DrugFilter {
  return {
    q: searchMode === "keyword" ? valueOf("#drug-search-input") : filters.q,
    system: valueOf("#drug-system"),
    primaryCategory: valueOf("#drug-primary"),
    secondaryCategory: valueOf("#drug-secondary"),
    route: valueOf("#drug-route"),
    dosageForm: valueOf("#drug-dosage"),
  };
}

function updateSecondaryOptions(): void {
  const primaryValue = valueOf("#drug-primary");
  const secondary = qs<HTMLSelectElement>("#drug-secondary");
  if (!secondary) return;
  const options = childrenForCategory(primaryValue);
  const current = secondary.value;
  const nextValue = options.some((item) => item.value === current) ? current : "";
  secondary.innerHTML = optionHtml(options, nextValue, "全部");
  filters.secondaryCategory = nextValue;
}

function renderResultsHtml(): string {
  if (!hasSearched) {
    return `<div class="empty-state">
      <div class="empty-state-icon">${icons.search(20)}</div>
      <div class="empty-state-title">搜索药物名称或说明书关键词</div>
      <div class="empty-state-desc">支持通用名、商品名、别名，也可切换「AI 语义」自然语言查找</div>
      <div style="margin-top:16px;">
        <button id="drug-browse-all" class="btn btn-ghost btn-sm" type="button">浏览全部药物</button>
      </div>
    </div>`;
  }
  if (currentItems.length === 0) {
    return `<div class="empty-state">
      <div class="empty-state-icon">${icons.pill(20)}</div>
      <div class="empty-state-title">暂无匹配药物</div>
      <div class="empty-state-desc">试试放宽筛选条件，或更换搜索关键词</div>
    </div>`;
  }
  return `<div class="grid auto">${currentItems.map(renderDrugCard).join("")}</div>`;
}

function renderExplainHtml(): string {
  if (searchMode === "ai" && aiSearchExplanation) {
    return `<div class="ai-explain-box">
      ${icons.sparkles(15)}
      <div>
        <span class="ai-explain-label">AI 理解：</span>${escapeHtml(aiSearchExplanation)}
        ${aiSearchParams ? `<div class="ai-explain-params">${escapeHtml(aiSearchParams)}${aiSearchTimeMs ? ` · ${aiSearchTimeMs}ms` : ""}</div>` : aiSearchTimeMs ? `<span class="ai-explain-params" style="margin-left:6px;">${aiSearchTimeMs}ms</span>` : ""}
      </div>
    </div>`;
  }
  if (searchMode === "ai" && !state.aiEnabled) {
    return `<div class="ai-inline-hint">
      ${icons.info(14)}
      <span>当前未启用 AI 模型，<button type="button" class="link-btn" id="trigger-ai-settings">点击配置</button> 后即可使用自然语言检索</span>
    </div>`;
  }
  return "";
}

function syncToolbar(): void {
  const count = activeFilterCount();
  const toggleBtn = qs<HTMLButtonElement>("#toggle-filters");
  if (toggleBtn) {
    toggleBtn.classList.toggle("has-active", count > 0);
    toggleBtn.innerHTML = `${icons.sliders(13)}筛选${count > 0 ? ` · ${count}` : ""}`;
  }
  const resetBtn = qs<HTMLButtonElement>("#drug-reset");
  if (resetBtn) resetBtn.hidden = !hasAnyState();
  const clearBtn = qs<HTMLButtonElement>("#search-clear-btn");
  const inputVal = valueOf("#drug-search-input");
  if (clearBtn) clearBtn.hidden = !inputVal;
}

function updateResults(items: DrugIndexItem[], labelPrefix = "匹配结果"): void {
  const container = qs("#drug-results");
  if (container) container.innerHTML = renderResultsHtml();
  const countEl = qs("#drug-count");
  if (countEl) {
    countEl.textContent = hasSearched ? `${labelPrefix} · ${items.length}` : "";
    countEl.hidden = !hasSearched;
  }
  qs("#drug-browse-all")?.addEventListener("click", () => void browseAll());
  syncToolbar();
}

async function runKeywordSearch(allowEmpty = false): Promise<void> {
  filters = readFilters();
  const hasFilter = Boolean(
    filters.q.trim() ||
      filters.system ||
      filters.primaryCategory ||
      filters.secondaryCategory ||
      filters.route ||
      filters.dosageForm,
  );
  if (!hasFilter && !allowEmpty) {
    showToast("请输入关键词或选择筛选条件", "warning");
    return;
  }
  const container = qs("#drug-results");
  if (container) container.innerHTML = `<div class="loading">正在检索药物...</div>`;
  try {
    const result = await searchDrugs(filters);
    state.drugs = result.items;
    currentItems = result.items;
    hasSearched = true;
    aiSearchExplanation = "";
    aiSearchParams = "";
    updateResults(result.items, hasFilter ? "查询结果" : "全部药物");
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    showToast(msg, "danger");
    if (container) container.innerHTML = `<div class="warning-panel">${escapeHtml(msg)}</div>`;
  }
}

async function browseAll(): Promise<void> {
  filters = { q: "", system: "", primaryCategory: "", secondaryCategory: "", route: "", dosageForm: "" };
  aiQuery = "";
  searchMode = "keyword";
  const input = qs<HTMLInputElement>("#drug-search-input");
  if (input) input.value = "";
  await runKeywordSearch(true);
}

async function runAISearch(): Promise<void> {
  aiQuery = valueOf("#drug-search-input");
  if (!aiQuery.trim()) {
    showToast("请输入自然语言搜索内容", "warning");
    return;
  }
  const explainEl = qs("#ai-search-explain");
  const container = qs("#drug-results");
  if (explainEl) explainEl.innerHTML = `<div class="ai-searching">${icons.sparkles(14)}AI 正在理解检索意图...</div>`;
  if (container) container.innerHTML = `<div class="loading">搜索中...</div>`;
  try {
    const resp = await searchDrugsAI(aiQuery);
    if (!resp.success) throw new Error(resp.error || "AI 搜索失败");
    currentItems = resp.results || [];
    hasSearched = true;
    aiSearchExplanation = resp.explanation || "";
    aiSearchTimeMs = resp.parse_time_ms || 0;
    aiSearchParams = resp.params
      ? Object.entries(resp.params)
          .filter(([k]) => k !== "explanation")
          .filter(([, v]) => v)
          .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(",") : v}`)
          .join(", ")
      : "";
    if (explainEl) explainEl.innerHTML = renderExplainHtml();
    updateResults(currentItems, "AI 匹配");
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    showToast(msg, "danger");
    if (explainEl) explainEl.innerHTML = `<div class="ai-explain-error">${escapeHtml(msg)}</div>`;
    if (container) container.innerHTML = renderResultsHtml();
  }
}

export function renderDrugLibraryPage(): void {
  const isAI = searchMode === "ai";
  const inputValue = isAI ? aiQuery : filters.q;
  const filterCount = activeFilterCount();
  const placeholder = isAI
    ? "例如：治呼吸道感染的抗生素、老人能用的降压药"
    : "输入通用名、商品名、别名或说明书关键词";

  renderShell(
    `
    <section class="card">
      <div class="panel-head-row">
        <div>
          <h3 style="margin:0; font-family:var(--serif); font-size:20px;">药物查询</h3>
        </div>
        <div class="segmented" role="tablist" aria-label="搜索模式">
          <button type="button" class="seg-btn ${!isAI ? "active" : ""}" data-mode="keyword" role="tab" aria-selected="${!isAI}">
            ${icons.search(13)}关键词
          </button>
          <button type="button" class="seg-btn ${isAI ? "active-ai" : ""}" data-mode="ai" role="tab" aria-selected="${isAI}">
            ${icons.sparkles(13)}AI 语义
          </button>
        </div>
      </div>

      <div class="search-bar ${isAI ? "is-ai" : ""}">
        <span class="search-lead-icon">${isAI ? icons.sparkles(17) : icons.search(17)}</span>
        <input id="drug-search-input" value="${escapeHtml(inputValue)}" placeholder="${placeholder}" autocomplete="off" />
        <button id="search-clear-btn" class="search-clear" type="button" title="清空" ${inputValue ? "" : "hidden"}>${icons.x(15)}</button>
        <button id="drug-search-submit" class="btn btn-primary" type="button">${isAI ? "AI 搜索" : "搜索"}</button>
      </div>

      <div id="ai-search-explain">${renderExplainHtml()}</div>

      <div class="search-toolbar">
        <div class="search-toolbar-left">
          <button id="toggle-filters" class="filter-toggle ${filterCount > 0 ? "has-active" : ""}" type="button" ${isAI ? "hidden" : ""}>
            ${icons.sliders(13)}筛选${filterCount > 0 ? ` · ${filterCount}` : ""}
          </button>
          <span id="drug-count" class="tag" ${hasSearched ? "" : "hidden"}>${hasSearched ? `${isAI ? "AI 匹配" : "查询结果"} · ${currentItems.length}` : ""}</span>
        </div>
        <div class="search-toolbar-right">
          <button id="drug-reset" class="btn btn-ghost btn-sm" type="button" ${hasAnyState() ? "" : "hidden"}>${icons.rotateCcw(13)}重置</button>
        </div>
      </div>

      <div id="filter-drawer" class="filter-drawer" ${filtersOpen && !isAI ? "" : "hidden"}>
        <div class="form-grid three">
          <div class="form-field"><label>药物体系</label><select id="drug-system" class="select">${optionHtml(state.taxonomies?.drugCategories.systems || [], filters.system, "全部")}</select></div>
          <div class="form-field"><label>一级分类</label><select id="drug-primary" class="select">${optionHtml(categoriesForSystem(filters.system), filters.primaryCategory, "全部")}</select></div>
          <div class="form-field"><label>二级分类</label><select id="drug-secondary" class="select">${optionHtml(childrenForCategory(filters.primaryCategory), filters.secondaryCategory, "全部")}</select></div>
          <div class="form-field"><label>剂型</label><select id="drug-dosage" class="select">${optionHtml(state.taxonomies?.dosageForms || [], filters.dosageForm, "全部")}</select></div>
          <div class="form-field"><label>给药途径</label><select id="drug-route" class="select">${optionHtml(state.taxonomies?.routes || [], filters.route, "全部")}</select></div>
        </div>
      </div>
    </section>

    <section id="drug-results" style="margin-top:20px;">
      ${renderResultsHtml()}
    </section>
  `,
    "药物查询",
  );

  // Mode toggle
  document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.mode as SearchMode;
      if (next === searchMode) return;
      if (searchMode === "keyword") filters.q = valueOf("#drug-search-input");
      else aiQuery = valueOf("#drug-search-input");
      searchMode = next;
      renderDrugLibraryPage();
      qs<HTMLInputElement>("#drug-search-input")?.focus();
    });
  });

  // Open AI settings from inline hint
  qs("#trigger-ai-settings")?.addEventListener("click", () => {
    qs<HTMLButtonElement>("#open-ai-settings")?.click();
  });

  // Input interactions
  const input = qs<HTMLInputElement>("#drug-search-input");
  input?.addEventListener("input", () => {
    if (searchMode === "keyword") filters.q = input.value;
    else aiQuery = input.value;
    syncToolbar();
  });
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      if (searchMode === "ai") void runAISearch();
      else void runKeywordSearch();
    }
  });

  qs("#search-clear-btn")?.addEventListener("click", () => {
    if (input) {
      input.value = "";
      input.focus();
    }
    if (searchMode === "keyword") filters.q = "";
    else aiQuery = "";
    syncToolbar();
  });

  qs("#drug-search-submit")?.addEventListener("click", () => {
    if (searchMode === "ai") void runAISearch();
    else void runKeywordSearch();
  });

  qs("#drug-browse-all")?.addEventListener("click", () => void browseAll());

  qs("#toggle-filters")?.addEventListener("click", () => {
    filtersOpen = !filtersOpen;
    const drawer = qs("#filter-drawer");
    if (drawer) drawer.hidden = !filtersOpen;
  });

  qs("#drug-system")?.addEventListener("change", () => {
    filters.system = valueOf("#drug-system");
    filters.primaryCategory = "";
    filters.secondaryCategory = "";
    const primary = qs<HTMLSelectElement>("#drug-primary");
    if (primary) primary.innerHTML = optionHtml(categoriesForSystem(filters.system), "", "全部");
    updateSecondaryOptions();
    void runKeywordSearch(true);
  });

  qs("#drug-primary")?.addEventListener("change", () => {
    filters.primaryCategory = valueOf("#drug-primary");
    filters.secondaryCategory = "";
    updateSecondaryOptions();
    void runKeywordSearch(true);
  });

  qs("#drug-secondary")?.addEventListener("change", () => void runKeywordSearch(true));
  qs("#drug-dosage")?.addEventListener("change", () => void runKeywordSearch(true));
  qs("#drug-route")?.addEventListener("change", () => void runKeywordSearch(true));

  qs("#drug-reset")?.addEventListener("click", () => {
    filters = { q: "", system: "", primaryCategory: "", secondaryCategory: "", route: "", dosageForm: "" };
    aiQuery = "";
    currentItems = [];
    hasSearched = false;
    aiSearchExplanation = "";
    aiSearchParams = "";
    aiSearchTimeMs = 0;
    filtersOpen = false;
    renderDrugLibraryPage();
  });
}

function labelBlock(title: string, value?: string, isDanger = false): string {
  const text = (value || "").trim();
  if (!text) return "";
  return `<div class="label-section ${isDanger ? "is-danger" : ""}">
    <div class="label-section-head">
      <span class="tag ${isDanger ? "danger" : ""}">${escapeHtml(title)}</span>
    </div>
    <div class="label-section-body">${escapeHtml(text)}</div>
  </div>`;
}

function specialPopulationHtml(value?: Record<string, string | undefined>): string {
  const labels: Record<string, string> = {
    pregnancy: "孕妇用药",
    lactation: "哺乳期用药",
    pediatric: "儿童用药",
    geriatric: "老年用药",
    renal_impairment: "肾功能不全",
    hepatic_impairment: "肝功能不全",
    driving_or_machines: "驾驶与机械操作",
  };
  const entries = Object.entries(labels)
    .map(([key, label]) => ({ label, text: (value?.[key] || "").trim() }))
    .filter((item) => item.text);
  if (!entries.length) return "";
  return `<section class="card">
    <h3>特殊人群用药</h3>
    <div class="grid two">
      ${entries
        .map(
          (item) => `<div class="card flat">
            <div class="meta-label" style="margin-bottom:6px; font-weight:600;">${escapeHtml(item.label)}</div>
            <p class="small" style="white-space:pre-wrap; margin:0;">${escapeHtml(item.text)}</p>
          </div>`,
        )
        .join("")}
    </div>
  </section>`;
}

export async function renderDrugDetailPage(id: string): Promise<void> {
  renderShell('<div class="card"><div class="loading">正在读取药物详情...</div></div>', "药物详情");
  try {
    const detail = await getDrug(id);
    const fm = detail.frontmatter;
    const label = detail.label;
    const subtitle = [fm.names.generic_en, ...(fm.names.brand_names || []), ...(fm.names.aliases || [])]
      .filter(Boolean)
      .join(" / ");
    const encodedId = encodeURIComponent(fm.id);

    const coreBlocks = [
      labelBlock("适应症", label.indications as string),
      labelBlock("用法用量", label.dosage as string),
      labelBlock("禁忌", label.contraindications as string, true),
    ].filter(Boolean).join("");

    const safetyBlocks = [
      labelBlock("注意事项", label.precautions as string),
      labelBlock("不良反应", label.adverse_reactions as string),
      labelBlock("药物相互作用", label.interactions as string),
    ].filter(Boolean).join("");

    const formsText = fm.forms
      .map((f) => `${dosageFormLabel(f.dosage_form)}${f.strength ? ` · ${f.strength}` : ""}（${routeLabel(f.route)}）`)
      .join("；");

    renderShell(
      `
      <a class="back-link" href="#/drugs">${icons.arrowLeft(14)}返回药物查询</a>

      <div class="stack">
        <section class="card">
          <div class="detail-hero">
            <div style="min-width:0;">
              <h1 class="detail-title">${escapeHtml(fm.names.generic_cn)}</h1>
              ${subtitle ? `<div class="detail-subtitle">${escapeHtml(subtitle)}</div>` : ""}
              <div class="tag-row" style="margin-top:10px;">
                <span class="tag">${escapeHtml(systemLabel(fm.classification.system))}</span>
                <span class="tag">${escapeHtml(categoryLabel(fm.classification.primary_category))}</span>
                <span class="tag secondary">v${fm.review.version}</span>
                ${fm.risk_tags.map((x) => `<span class="tag warning">${icons.alertTriangle(11)}${escapeHtml(riskTagLabel(x))}</span>`).join("")}
              </div>
            </div>
            <div class="actions">
              <a href="#/import?edit=${encodedId}" class="btn btn-ghost">${icons.edit(14)}修改维护</a>
              <a href="#/orders?drug=${encodedId}" class="btn btn-primary">${icons.clipboard(14)}生成候选医嘱</a>
            </div>
          </div>

          <div class="detail-meta-grid">
            <div class="meta-item">
              <span class="meta-label">剂型与规格</span>
              <span class="meta-value">${escapeHtml(formsText || "-")}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">药理分类</span>
              <span class="meta-value">${escapeHtml(fm.classification.pharmacologic_class || "-")}</span>
            </div>
          </div>
        </section>

        <div class="grid two">
          <section class="card">
            <h3>说明书核心</h3>
            ${coreBlocks || '<p class="muted small">暂无结构化核心内容。</p>'}
          </section>
          <section class="card">
            <h3>安全信息</h3>
            ${safetyBlocks || '<p class="muted small">暂无结构化安全信息。</p>'}
          </section>
        </div>

        ${specialPopulationHtml(label.special_populations)}

        <section class="card tight">
          <details class="advanced-panel" id="raw-md-panel">
            <summary>查看原始 drug.md</summary>
            <div id="raw-output" style="margin-top:12px;"></div>
          </details>
        </section>
      </div>
    `,
      fm.names.generic_cn,
    );

    let rawLoaded = false;
    qs("#raw-md-panel")?.addEventListener("toggle", async (e) => {
      const details = e.currentTarget as HTMLDetailsElement;
      if (!details.open || rawLoaded) return;
      const out = qs("#raw-output");
      if (out) out.innerHTML = `<div class="loading">正在读取原始内容...</div>`;
      try {
        const raw = await getRawDrugMarkdown(id);
        rawLoaded = true;
        if (out) out.innerHTML = `<pre class="order-output mono" style="font-size:12.5px;">${escapeHtml(raw)}</pre>`;
      } catch (err) {
        if (out) out.innerHTML = `<div class="warning-panel">${escapeHtml(err instanceof Error ? err.message : String(err))}</div>`;
      }
    });
  } catch (error) {
    renderError(error instanceof Error ? error.message : String(error), "药物详情");
  }
}
