import {
  importCsvDrugs,
  importLabelText,
  importMarkdown,
  importPdfLabel,
  listPlugins,
  DrugBatchImportResult,
  DrugImportResult,
  ValidationIssue,
} from "../api/import-api.js";
import { getDrug, getRawDrugMarkdown, searchDrugs } from "../api/drug-api.js";
import { rebuildIndexes } from "../api/system-api.js";
import { parseLabelWithAI, getAIConfig } from "../api/ai-api.js";
import { renderShell } from "../components/shell.js";
import { state } from "../state.js";
import { DrugDocumentResponse } from "../types/drug.js";
import { escapeHtml, optionHtml, qs, valueOf } from "../utils/html.js";
import { icons } from "../utils/icons.js";
import { showToast } from "../utils/toast.js";

const SAMPLE_LABEL_TEXT = `【药品名称】
示例药物

【成份】
本品主要成份为示例成份。

【性状】
本品为白色或类白色片。

【适应症】
用于示例适应症相关场景。实际使用必须以正式说明书和医生判断为准。

【用法用量】
请根据正式说明书、患者情况和医生判断填写具体用法用量。本示例不可用于真实临床。

【禁忌】
对本品任何成份过敏者禁用。

【注意事项】
肝肾功能异常、妊娠、哺乳、儿童和老年患者使用前需由医生评估。

【不良反应】
可能出现示例不良反应，具体以正式说明书为准。

【药物相互作用】
与其他药物合用时需评估相互作用。

【孕妇及哺乳期妇女用药】
妊娠及哺乳期用药需权衡获益和风险。

【儿童用药】
儿童用药需遵医嘱。

【老年用药】
老年患者需注意肝肾功能和合并用药。

【贮藏】
密封保存。

【有效期】
24个月。

【批准文号】
示例批准文号。

【说明书修订日期】
2026-05-18。`;

const SAMPLE_CSV = `中文通用名,英文名,药物体系,一级分类,二级分类,剂型,规格,给药途径,风险标签,适应症,用法用量,禁忌,注意事项
示例批量药物A,Example Drug A,western_medicine,anti_infective,other_antibacterials,tablet,0.25g,oral,allergy_check_required,请按本地说明书补充适应症,请按本地说明书补充用法用量,请按本地说明书补充禁忌,请按本地说明书补充注意事项
示例批量药物B,Example Drug B,western_medicine,cardiovascular,other_cardiovascular_drugs,tablet,5mg,oral,renal_adjustment_required,请按本地说明书补充适应症,请按本地说明书补充用法用量,请按本地说明书补充禁忌,请按本地说明书补充注意事项`;

const PACKAGE_UNIT_OPTIONS = [
  { value: "box", label: "盒" },
  { value: "bottle", label: "瓶" },
  { value: "vial", label: "瓶 / 西林瓶" },
  { value: "ampoule", label: "支 / 安瓿" },
  { value: "syringe", label: "支 / 预充式注射器" },
  { value: "bag", label: "袋" },
  { value: "tube", label: "管" },
  { value: "tablet", label: "片" },
  { value: "capsule", label: "粒 / 胶囊" },
  { value: "patch", label: "贴" },
  { value: "dose", label: "剂" },
  { value: "local_package_insert", label: "按本地说明书填写" },
];

type ImportKind = "label" | "ai" | "pdf" | "csv";
type Defaults = {
  genericCn?: string;
  genericEn?: string;
  aliases?: string;
  actor?: string;
  system?: string;
  primary?: string;
  secondary?: string;
  pharmacologicClass?: string;
  prescription?: string;
  dosageForm?: string;
  strength?: string;
  route?: string;
  packageUnit?: string;
  manufacturer?: string;
  approvalNumber?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  revisionDate?: string;
  dosageSummary?: string;
  labelText?: string;
  rawMarkdown?: string;
  riskTags?: string[];
};

let activeMethod: ImportKind = "label";
let editingDrugId = "";
let editingOriginal: DrugDocumentResponse | null = null;
let dupTimer: number | undefined;

function taxonomies() {
  return (
    state.taxonomies || {
      drugCategories: { systems: [], categories: [] },
      dosageForms: [],
      routes: [],
      prescriptionTypes: [],
      riskTags: [],
      frequencies: [],
    }
  );
}

function categoriesForSystem(system: string) {
  return taxonomies()
    .drugCategories.categories.filter((cat) => !system || cat.system === system)
    .map((cat) => ({ value: cat.value, label: cat.label }));
}

function childrenForCategory(primary: string) {
  return taxonomies().drugCategories.categories.find((cat) => cat.value === primary)?.children || [];
}

function firstValue<T extends { value: string }>(items: T[], fallback = ""): string {
  return items[0]?.value || fallback;
}

function selectedCheckboxValues(name: string): string[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)).map(
    (item) => item.value,
  );
}

function getParam(name: string): string {
  return new URLSearchParams(window.location.hash.split("?")[1] || "").get(name) || "";
}

function attr(value?: string): string {
  return escapeHtml(value || "");
}

function sectionValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function updatePrimaryOptions(): void {
  const system = valueOf("#system");
  const primary = qs<HTMLSelectElement>("#primary");
  if (!primary) return;
  const options = categoriesForSystem(system);
  const current = primary.value;
  const nextValue = options.some((item) => item.value === current) ? current : firstValue(options);
  primary.innerHTML = optionHtml(options, nextValue, "请选择一级分类");
  primary.value = nextValue;
  updateSecondaryOptions();
}

function updateSecondaryOptions(): void {
  const primaryValue = valueOf("#primary");
  const secondary = qs<HTMLSelectElement>("#secondary");
  if (!secondary) return;
  const options = childrenForCategory(primaryValue);
  const current = secondary.value;
  const nextValue = options.some((item) => item.value === current) ? current : firstValue(options);
  secondary.innerHTML = optionHtml(options, nextValue, "请选择二级分类");
  secondary.value = nextValue;
}

function labelSectionsToText(label: DrugDocumentResponse["label"]): string {
  const rows: Array<[string, string]> = [
    ["成份", sectionValue(label.composition)],
    ["性状", sectionValue(label.character)],
    ["适应症", sectionValue(label.indications)],
    ["用法用量", sectionValue(label.dosage)],
    ["禁忌", sectionValue(label.contraindications)],
    ["注意事项", sectionValue(label.precautions)],
    ["不良反应", sectionValue(label.adverse_reactions)],
    ["药物相互作用", sectionValue(label.interactions)],
    ["药理毒理", sectionValue(label.pharmacology_toxicology)],
    ["药代动力学", sectionValue(label.pharmacokinetics)],
    ["贮藏", sectionValue(label.storage)],
    ["包装", sectionValue(label.packaging)],
    ["有效期", sectionValue(label.validity)],
    ["执行标准", sectionValue(label.standard)],
    ["批准文号", sectionValue(label.approval_number)],
    ["说明书修订日期", sectionValue(label.revision_date)],
  ];
  const specialLabels: Record<string, string> = {
    pregnancy: "孕妇及哺乳期妇女用药",
    lactation: "哺乳期妇女用药",
    pediatric: "儿童用药",
    geriatric: "老年用药",
    renal_impairment: "肾功能不全",
    hepatic_impairment: "肝功能不全",
    driving_or_machines: "驾驶与机械操作",
  };
  const special = label.special_populations || {};
  for (const [key, title] of Object.entries(specialLabels)) {
    rows.push([title, special[key] || ""]);
  }
  return rows
    .filter(([, text]) => text.trim())
    .map(([title, text]) => `【${title}】\n${text.trim()}`)
    .join("\n\n");
}

function sectionLabel(key: string): string {
  const labels: Record<string, string> = {
    composition: "成分",
    character: "性状",
    indications: "适应症/功能主治",
    dosage: "用法用量",
    contraindications: "禁忌",
    precautions: "注意事项",
    adverse_reactions: "不良反应",
    interactions: "药物相互作用",
    pharmacology_toxicology: "药理毒理",
    pharmacokinetics: "药代动力学",
    storage: "贮藏",
    packaging: "包装",
    validity: "有效期",
    standard: "执行标准",
    approval_number: "批准文号",
    revision_date: "说明书修订日期",
    pregnancy: "妊娠",
    lactation: "哺乳",
    pediatric: "儿童",
    geriatric: "老年",
    renal_impairment: "肾功能不全",
    hepatic_impairment: "肝功能不全",
    driving_or_machines: "驾驶与机械操作",
  };
  return labels[key] || key;
}

function resultContainerFor(kind: ImportKind): HTMLElement | null {
  if (kind === "ai") return qs("#ai-import-result");
  if (kind === "pdf") return qs("#pdf-import-result");
  if (kind === "csv") return qs("#csv-import-result");
  return qs("#import-result");
}

function renderIssues(title: string, issues: ValidationIssue[], tone: "danger" | "warning"): string {
  if (issues.length === 0) return "";
  return `<div class="${tone === "danger" ? "warning-panel" : "note-panel"}">
    <strong>${escapeHtml(title)}</strong>
    <ul>${issues.map((item) => `<li>${escapeHtml(item.field ? `${item.field}：${item.message}` : item.message)}</li>`).join("")}</ul>
  </div>`;
}

function renderExtractedSections(result: DrugImportResult): string {
  const label = result.document?.label || {};
  const rows: string[] = [];
  for (const [key, value] of Object.entries(label)) {
    if (key === "special_populations") continue;
    if (typeof value === "string" && value.trim()) {
      rows.push(
        `<tr><th>${escapeHtml(sectionLabel(key))}</th><td>${escapeHtml(value.slice(0, 500))}${value.length > 500 ? "..." : ""}</td></tr>`,
      );
    }
  }
  const special = (label.special_populations || {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(special)) {
    if (typeof value === "string" && value.trim()) {
      rows.push(
        `<tr><th>特殊人群：${escapeHtml(sectionLabel(key))}</th><td>${escapeHtml(value.slice(0, 500))}${value.length > 500 ? "..." : ""}</td></tr>`,
      );
    }
  }
  if (rows.length === 0) {
    return `<div class="warning-panel">未识别到结构化章节。请确认文本中包含【适应症】【用法用量】【禁忌】【注意事项】等标题。</div>`;
  }
  return `<div class="table-wrap"><table class="data-table"><tbody>${rows.join("")}</tbody></table></div>`;
}

function renderEditDiff(result: DrugImportResult): string {
  if (!editingOriginal || !result.document) return "";
  const oldLabel = editingOriginal.label;
  const nextLabel = result.document.label;
  const keys: Array<keyof typeof oldLabel> = [
    "indications",
    "dosage",
    "contraindications",
    "precautions",
    "adverse_reactions",
    "interactions",
  ];
  const rows = keys
    .map((key) => {
      const before = sectionValue(oldLabel[key]);
      const after = sectionValue(nextLabel[key]);
      if (before.trim() === after.trim()) return "";
      return `<tr><th>${escapeHtml(sectionLabel(String(key)))}</th><td><div class="small muted">原内容</div><p>${escapeHtml(before || "空")}</p><div class="small" style="color:var(--primary-strong); margin-top:6px;">新内容</div><p>${escapeHtml(after || "空")}</p></td></tr>`;
    })
    .filter(Boolean)
    .join("");
  if (!rows) {
    return `<div class="card flat"><h3>修改差异</h3><p class="muted small">核心字段暂未发现变化，保存后仍会更新维护时间和索引。</p></div>`;
  }
  return `<div class="card flat"><h3>修改差异</h3><div class="table-wrap"><table class="data-table"><tbody>${rows}</tbody></table></div></div>`;
}

function renderImportResult(result: DrugImportResult, kind?: ImportKind): string {
  const validation = result.validation;
  const isPreview = result.status === "preview";
  const indexText =
    result.status === "published"
      ? result.indexRebuilt
        ? `索引已自动更新（共 ${result.indexCount ?? "未知"} 个药物）`
        : `索引未自动重建${result.indexWarning ? `：${result.indexWarning}` : ""}`
      : "";
  const previewActions =
    isPreview && kind
      ? `<button id="confirm-import-save" data-kind="${kind}" class="btn btn-primary btn-sm" type="button">${icons.check(14)}确认保存并更新索引</button>
         <button id="back-to-edit" data-kind="${kind}" class="btn btn-ghost btn-sm" type="button">返回修改</button>`
      : "";
  const drugLink =
    result.status === "published"
      ? `<a class="btn btn-primary btn-sm" href="#/drugs/${encodeURIComponent(result.drugId)}">查看药物</a>
         <a class="btn btn-ghost btn-sm" href="#/orders?drug=${encodeURIComponent(result.drugId)}">${icons.clipboard(13)}生成医嘱</a>
         <a class="btn btn-ghost btn-sm" href="#/import?edit=${encodeURIComponent(result.drugId)}">${icons.edit(13)}继续修改</a>`
      : "";

  return `<div class="stack" style="gap:12px;">
    <div class="${result.status === "published" && !result.indexRebuilt ? "warning-panel" : "success-panel"}">
      <div class="actions between">
        <div>
          <strong>${isPreview ? "解析预览完成" : "已保存入库"}</strong>
          <span class="small" style="margin-left:8px;">ID：<code>${escapeHtml(result.drugId)}</code>${indexText ? ` · ${escapeHtml(indexText)}` : ""}</span>
        </div>
        <div class="actions">${previewActions}${drugLink}</div>
      </div>
    </div>
    ${renderIssues("校验错误", validation.errors || [], "danger")}
    ${renderIssues("校验提醒", validation.warnings || [], "warning")}
    ${renderEditDiff(result)}
    <div class="card flat">
      <h3 style="margin-bottom:10px;">结构化字段预览</h3>
      ${renderExtractedSections(result)}
    </div>
    <details class="advanced-panel card flat">
      <summary>查看生成的 drug.md</summary>
      <div style="margin-top:10px;">
        <textarea id="markdown-preview" class="textarea mono" rows="14" readonly>${escapeHtml(result.markdown || "")}</textarea>
        <div class="actions" style="margin-top:10px;">
          <button id="copy-md" class="btn btn-ghost btn-sm" type="button">${icons.copy(13)}复制 Markdown</button>
        </div>
      </div>
    </details>
  </div>`;
}

function renderBatchResult(result: DrugBatchImportResult): string {
  const indexText =
    result.status === "published"
      ? result.indexRebuilt
        ? `索引已更新（共 ${result.indexCount ?? "未知"} 个药物）`
        : `索引未自动重建${result.indexWarning ? `：${result.indexWarning}` : ""}`
      : "";
  const rows = result.results.map((item) => {
    const errorCount = (item.validation.errors || []).length;
    const warnCount = (item.validation.warnings || []).length;
    return `<tr>
      <td><code>${escapeHtml(item.drugId)}</code></td>
      <td>${escapeHtml(item.status === "published" ? "已保存" : "预览")}</td>
      <td>${errorCount} 错误 / ${warnCount} 提醒</td>
      <td>${item.savedPath ? `<a href="#/drugs/${encodeURIComponent(item.drugId)}">查看</a>` : "—"}</td>
    </tr>`;
  });
  const previewActions =
    result.status === "preview"
      ? `<button id="confirm-batch-save" class="btn btn-primary btn-sm" type="button">${icons.check(14)}确认保存全部</button>
         <button id="back-to-edit" data-kind="csv" class="btn btn-ghost btn-sm" type="button">返回修改</button>`
      : "";

  return `<div class="stack" style="gap:12px;">
    <div class="${result.status === "published" && !result.indexRebuilt ? "warning-panel" : "success-panel"}">
      <div class="actions between">
        <div>
          <strong>批量导入${result.status === "preview" ? "预览" : "完成"}</strong>
          <span class="small" style="margin-left:8px;">共 ${result.total} 条，成功 ${result.succeeded}，失败 ${result.failed}${indexText ? ` · ${escapeHtml(indexText)}` : ""}</span>
        </div>
        <div class="actions">${previewActions}</div>
      </div>
    </div>
    ${renderIssues("导入错误", result.errors.map((e) => ({ level: "error" as const, code: "batch_error", message: e.message })), "danger")}
    <div class="table-wrap"><table class="data-table"><thead><tr><th>药物 ID</th><th>状态</th><th>校验</th><th>操作</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>
  </div>`;
}

function defaultsFromDrug(detail: DrugDocumentResponse, raw: string): Defaults {
  const fm = detail.frontmatter;
  const label = detail.label;
  return {
    genericCn: fm.names.generic_cn,
    genericEn: fm.names.generic_en,
    aliases: [...(fm.names.brand_names || []), ...(fm.names.aliases || [])].join(", "),
    system: fm.classification.system,
    primary: fm.classification.primary_category,
    secondary: fm.classification.secondary_category,
    pharmacologicClass: fm.classification.pharmacologic_class,
    prescription: fm.classification.prescription_type,
    dosageForm: fm.forms[0]?.dosage_form,
    strength: fm.forms[0]?.strength,
    route: fm.forms[0]?.route,
    packageUnit: fm.forms[0]?.package_unit,
    manufacturer: fm.forms[0]?.manufacturer,
    approvalNumber: fm.forms[0]?.approval_number,
    sourceTitle: fm.sources[0]?.title,
    sourceUrl: fm.sources[0]?.url,
    revisionDate: fm.sources[0]?.revision_date,
    dosageSummary: sectionValue(label.dosage),
    labelText: labelSectionsToText(label),
    rawMarkdown: raw,
    riskTags: fm.risk_tags,
  };
}

function renderBasicForm(defaults: Defaults): string {
  const tx = taxonomies();
  const defaultSystem = defaults.system || firstValue(tx.drugCategories.systems, "western_medicine");
  const defaultPrimary = defaults.primary || firstValue(categoriesForSystem(defaultSystem), "");
  const defaultSecondary = defaults.secondary || firstValue(childrenForCategory(defaultPrimary), "");

  return `
    <section class="card" id="import-workflow" ${activeMethod === "csv" ? "hidden" : ""}>
      <div class="panel-head-row">
        <h3>${editingDrugId ? "药物基础信息（维护模式）" : "基础信息"}</h3>
        <div class="actions">
          <button id="fill-sample" class="btn btn-ghost btn-sm" type="button">填入示例</button>
          <button id="clear-form" class="btn btn-ghost btn-sm" type="button">清空</button>
        </div>
      </div>

      ${
        editingDrugId
          ? `<div class="info-panel" style="margin-bottom:14px;">
              <strong>正在维护：</strong><code>${escapeHtml(editingDrugId)}</code>
              <span class="small" style="margin-left:6px;">确认保存后会覆盖原文件、更新索引并递增版本。</span>
            </div>`
          : ""
      }

      <div id="duplicate-hint" class="duplicate-hint" hidden></div>

      <div class="form-grid three">
        <div class="form-field"><label>中文通用名 <span class="required">*</span></label><input id="generic-cn" class="input" value="${attr(defaults.genericCn)}" placeholder="如：阿莫西林" /></div>
        <div class="form-field"><label>药物体系 <span class="required">*</span></label><select id="system" class="select">${optionHtml(tx.drugCategories.systems, defaultSystem, "请选择药物体系")}</select></div>
        <div class="form-field"><label>药物分类 <span class="required">*</span></label><select id="primary" class="select">${optionHtml(categoriesForSystem(defaultSystem), defaultPrimary, "请选择一级分类")}</select></div>
        <div class="form-field"><label>剂型 <span class="required">*</span></label><select id="dosage-form" class="select">${optionHtml(tx.dosageForms, defaults.dosageForm || firstValue(tx.dosageForms), "请选择剂型")}</select></div>
        <div class="form-field"><label>给药途径 <span class="required">*</span></label><select id="route" class="select">${optionHtml(tx.routes, defaults.route || firstValue(tx.routes), "请选择给药途径")}</select></div>
        <div class="form-field"><label>规格</label><input id="strength" class="input" value="${attr(defaults.strength)}" placeholder="如：0.25g / 100ml:0.9g" /></div>
      </div>

      <details class="advanced-panel" style="margin-top:14px;">
        <summary>更多信息（英文名、别名、厂家、风险标签等）</summary>
        <div style="margin-top:14px;">
          <div class="form-field" style="margin-bottom:14px;">
            <label>常用用法用量摘要</label>
            <textarea id="dosage-summary" class="textarea" rows="3" style="min-height:84px;" placeholder="可选；作为说明书结构化字段的补充。">${escapeHtml(defaults.dosageSummary || "")}</textarea>
          </div>
          <div class="form-grid three">
            <div class="form-field"><label>英文名</label><input id="generic-en" class="input" value="${attr(defaults.genericEn)}" /></div>
            <div class="form-field"><label>商品名 / 别名</label><input id="aliases" class="input" value="${attr(defaults.aliases)}" placeholder="多个用逗号分隔" /></div>
            <div class="form-field"><label>二级分类</label><select id="secondary" class="select">${optionHtml(childrenForCategory(defaultPrimary), defaultSecondary, "请选择二级分类")}</select></div>
            <div class="form-field"><label>药理分类</label><input id="pharm-class" class="input" value="${attr(defaults.pharmacologicClass)}" placeholder="如：β-内酰胺类抗菌药" /></div>
            <div class="form-field"><label>处方属性</label><select id="prescription" class="select">${optionHtml(tx.prescriptionTypes, defaults.prescription || firstValue(tx.prescriptionTypes), "请选择处方属性")}</select></div>
            <div class="form-field"><label>包装单位</label><select id="package-unit" class="select">${optionHtml(PACKAGE_UNIT_OPTIONS, defaults.packageUnit || "box", "请选择包装单位")}</select></div>
            <div class="form-field"><label>生产厂家</label><input id="manufacturer" class="input" value="${attr(defaults.manufacturer)}" /></div>
            <div class="form-field"><label>批准文号</label><input id="approval-number" class="input" value="${attr(defaults.approvalNumber)}" /></div>
            <div class="form-field"><label>说明书修订日期</label><input id="revision-date" class="input" value="${attr(defaults.revisionDate)}" placeholder="如：2026-05-18" /></div>
            <div class="form-field"><label>来源标题</label><input id="source-title" class="input" value="${attr(defaults.sourceTitle)}" placeholder="如：说明书标题" /></div>
            <div class="form-field"><label>来源 URL</label><input id="source-url" class="input" value="${attr(defaults.sourceUrl)}" placeholder="可选" /></div>
            <div class="form-field"><label>录入 / 修改人</label><input id="actor" class="input" value="${attr(defaults.actor || "web-user")}" /></div>
          </div>
          <div class="form-field" style="margin-top:14px;">
            <label>风险标签</label>
            <div class="checkbox-grid">
              ${
                tx.riskTags
                  .map(
                    (x) => `<label class="check-pill"><input type="checkbox" name="risk" value="${escapeHtml(x.value)}" ${(defaults.riskTags || []).includes(x.value) ? "checked" : ""} />${escapeHtml(x.label)}</label>`,
                  )
                  .join("") || '<span class="muted small">暂无风险标签</span>'
              }
            </div>
          </div>
        </div>
      </details>
    </section>`;
}

function collectFormData(): Defaults {
  return {
    genericCn: valueOf("#generic-cn"),
    genericEn: valueOf("#generic-en"),
    aliases: valueOf("#aliases"),
    actor: valueOf("#actor"),
    system: valueOf("#system"),
    primary: valueOf("#primary"),
    secondary: valueOf("#secondary"),
    pharmacologicClass: valueOf("#pharm-class"),
    prescription: valueOf("#prescription"),
    dosageForm: valueOf("#dosage-form"),
    strength: valueOf("#strength"),
    route: valueOf("#route"),
    packageUnit: valueOf("#package-unit"),
    manufacturer: valueOf("#manufacturer"),
    approvalNumber: valueOf("#approval-number"),
    sourceTitle: valueOf("#source-title"),
    sourceUrl: valueOf("#source-url"),
    revisionDate: valueOf("#revision-date"),
    dosageSummary: valueOf("#dosage-summary"),
    labelText: activeMethod === "ai" ? valueOf("#ai-label-text") || valueOf("#label-text") : valueOf("#label-text"),
    riskTags: selectedCheckboxValues("risk"),
  };
}

function validateRequiredFields(): string[] {
  const errors: string[] = [];
  if (!valueOf("#generic-cn").trim()) errors.push("中文通用名");
  if (!valueOf("#system").trim()) errors.push("药物体系");
  if (!valueOf("#primary").trim()) errors.push("药物分类");
  if (!valueOf("#dosage-form").trim()) errors.push("剂型");
  if (!valueOf("#route").trim()) errors.push("给药途径");
  return errors;
}

function buildLabelPayload(overrideLabelText?: string): Record<string, unknown> {
  const d = collectFormData();
  return {
    label_text: overrideLabelText ?? d.labelText ?? "",
    basic: {
      generic_cn: d.genericCn,
      generic_en: d.genericEn,
      aliases: d.aliases,
      system: d.system,
      primary_category: d.primary,
      secondary_category: d.secondary,
      pharmacologic_class: d.pharmacologicClass,
      prescription_type: d.prescription,
    },
    forms: [
      {
        dosage_form: d.dosageForm,
        strength: d.strength,
        route: d.route,
        package_unit: d.packageUnit,
        manufacturer: d.manufacturer,
        approval_number: d.approvalNumber,
      },
    ],
    source: {
      title: d.sourceTitle,
      url: d.sourceUrl,
      revision_date: d.revisionDate,
    },
    risk_tags: d.riskTags,
    dosage_summary: d.dosageSummary,
    actor: d.actor,
  };
}

async function confirmSave(kind: ImportKind): Promise<void> {
  const target = resultContainerFor(kind);
  if (target) target.innerHTML = `<div class="loading">正在保存并更新索引...</div>`;
  try {
    const labelText = kind === "ai" ? valueOf("#ai-label-text") || valueOf("#label-text") : valueOf("#label-text");
    const payload = buildLabelPayload(labelText);
    let result: DrugImportResult;
    if (kind === "label" || kind === "ai") {
      result = await importLabelText({ ...payload, saveMode: "publish" });
    } else if (kind === "pdf") {
      result = await importPdfLabel({ ...payload, saveMode: "publish" });
    } else {
      return;
    }
    if (target) target.innerHTML = renderImportResult(result, kind);
    wireResultEvents(result, kind);
    showToast("药物已保存并更新索引", "success");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
    showToast(message, "danger");
  }
}

async function confirmBatchSave(): Promise<void> {
  const target = qs("#csv-import-result");
  if (target) target.innerHTML = `<div class="loading">正在批量保存...</div>`;
  try {
    const result = await importCsvDrugs({ csv: valueOf("#csv-text"), saveMode: "publish" });
    if (target) target.innerHTML = renderBatchResult(result);
    wireBatchResultEvents();
    showToast("批量导入已保存", "success");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
    showToast(message, "danger");
  }
}

function wireResultEvents(result: DrugImportResult, kind?: ImportKind): void {
  qs("#confirm-import-save")?.addEventListener("click", (e) => {
    const k = ((e.currentTarget as HTMLButtonElement).dataset.kind || kind) as ImportKind | undefined;
    if (k) void confirmSave(k);
  });
  qs("#back-to-edit")?.addEventListener("click", (e) => {
    const k = ((e.currentTarget as HTMLButtonElement).dataset.kind || kind) as ImportKind | undefined;
    const el = k ? resultContainerFor(k) : null;
    if (el) el.innerHTML = "";
    qs<HTMLInputElement>("#generic-cn")?.focus();
  });
  qs("#copy-md")?.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(result.markdown || "");
    showToast("Markdown 已复制", "success");
  });
}

function wireBatchResultEvents(): void {
  qs("#confirm-batch-save")?.addEventListener("click", () => void confirmBatchSave());
  qs("#back-to-edit")?.addEventListener("click", () => {
    const el = qs("#csv-import-result");
    if (el) el.innerHTML = "";
  });
}

function switchMethod(method: ImportKind): void {
  activeMethod = method;
  document.querySelectorAll<HTMLButtonElement>("[data-import-tab]").forEach((btn) => {
    const isActive = btn.dataset.importTab === method;
    btn.classList.toggle("active", isActive && method !== "ai");
    btn.classList.toggle("active-ai", isActive && method === "ai");
    btn.setAttribute("aria-selected", String(isActive));
  });
  document.querySelectorAll<HTMLElement>("[data-import-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.importPanel !== method;
  });
  const workflowCard = qs("#import-workflow");
  if (workflowCard) workflowCard.hidden = method === "csv";
}

function checkDuplicate(name: string): void {
  window.clearTimeout(dupTimer);
  const box = qs("#duplicate-hint");
  if (!box) return;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length < 2) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  dupTimer = window.setTimeout(async () => {
    try {
      const res = await searchDrugs({ q: trimmed });
      const matches = res.items.filter(
        (d) => d.id !== editingDrugId && (d.generic_cn.includes(trimmed) || trimmed.includes(d.generic_cn)),
      );
      if (!matches.length) {
        box.hidden = true;
        box.innerHTML = "";
        return;
      }
      const links = matches
        .slice(0, 3)
        .map((d) => `<a href="#/import?edit=${encodeURIComponent(d.id)}">${escapeHtml(d.generic_cn)}</a>`)
        .join("、");
      box.hidden = false;
      box.innerHTML = `<div class="note-panel">${icons.alertTriangle(14)} 药物库中已有相似药物：${links}${matches.length > 3 ? ` 等 ${matches.length} 项` : ""}，可直接点击维护以避免重复。</div>`;
    } catch {
      /* ignore */
    }
  }, 350);
}

function wireImportPage(): void {
  qs("#system")?.addEventListener("change", updatePrimaryOptions);
  qs("#primary")?.addEventListener("change", updateSecondaryOptions);

  qs<HTMLInputElement>("#generic-cn")?.addEventListener("input", (e) => {
    checkDuplicate((e.currentTarget as HTMLInputElement).value);
  });

  // Segmented tabs
  document.querySelectorAll<HTMLButtonElement>("[data-import-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const method = btn.dataset.importTab as ImportKind;
      switchMethod(method);
    });
  });

  qs("#fill-sample")?.addEventListener("click", () => {
    const fm = qs<HTMLInputElement>("#generic-cn");
    if (fm) fm.value = "示例药物";
    const ta = qs<HTMLTextAreaElement>("#dosage-summary");
    if (ta) ta.value = "口服，一次1片，一日3次";
    const lt = qs<HTMLTextAreaElement>("#label-text");
    if (lt) lt.value = SAMPLE_LABEL_TEXT;
    const ait = qs<HTMLTextAreaElement>("#ai-label-text");
    if (ait) ait.value = SAMPLE_LABEL_TEXT;
    showToast("已填入示例数据", "info");
  });

  qs("#clear-form")?.addEventListener("click", () => {
    document
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        "#import-workflow input, #import-workflow textarea, #import-workflow select",
      )
      .forEach((el) => {
        if (el instanceof HTMLInputElement && el.type === "checkbox") {
          el.checked = false;
        } else if (el instanceof HTMLSelectElement) {
          el.selectedIndex = 0;
        } else {
          el.value = "";
        }
      });
    const dup = qs("#duplicate-hint");
    if (dup) {
      dup.hidden = true;
      dup.innerHTML = "";
    }
    updatePrimaryOptions();
  });

  // Label text parse
  qs("#parse-label")?.addEventListener("click", async () => {
    const missing = validateRequiredFields();
    if (missing.length) {
      showToast(`请填写必填项：${missing.join("、")}`, "danger");
      return;
    }
    const text = valueOf("#label-text");
    if (!text.trim()) {
      showToast("请输入说明书文本", "danger");
      return;
    }
    const target = qs("#import-result");
    if (target) target.innerHTML = `<div class="loading">正在解析说明书...</div>`;
    try {
      const payload = buildLabelPayload(text);
      const result = await importLabelText(payload);
      if (target) target.innerHTML = renderImportResult(result, "label");
      wireResultEvents(result, "label");
      showToast("解析完成，请核对后保存", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
      showToast(message, "danger");
    }
  });

  // PDF parse
  qs("#parse-pdf")?.addEventListener("click", async () => {
    const missing = validateRequiredFields();
    if (missing.length) {
      showToast(`请填写必填项：${missing.join("、")}`, "danger");
      return;
    }
    const input = document.getElementById("pdf-file") as HTMLInputElement;
    const file = input?.files?.[0];
    if (!file) {
      showToast("请选择 PDF 文件", "danger");
      return;
    }
    const target = qs("#pdf-import-result");
    if (target) target.innerHTML = `<div class="loading">正在解析 PDF...</div>`;
    try {
      const arrayBuffer = await file.arrayBuffer();
      const base64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)));
      const payload = buildLabelPayload();
      const result = await importPdfLabel({ ...payload, filename: file.name, data: base64 });
      if (target) target.innerHTML = renderImportResult(result, "pdf");
      wireResultEvents(result, "pdf");
      showToast("PDF 解析完成", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
      showToast(message, "danger");
    }
  });

  // CSV batch import
  qs("#fill-csv-sample")?.addEventListener("click", () => {
    const ta = qs<HTMLTextAreaElement>("#csv-text");
    if (ta) ta.value = SAMPLE_CSV;
  });

  qs("#parse-csv")?.addEventListener("click", async () => {
    const text = valueOf("#csv-text");
    if (!text.trim()) {
      showToast("请输入 CSV 内容或上传文件", "danger");
      return;
    }
    const target = qs("#csv-import-result");
    if (target) target.innerHTML = `<div class="loading">正在批量解析...</div>`;
    try {
      const result = await importCsvDrugs({ csv: text });
      if (target) target.innerHTML = renderBatchResult(result);
      wireBatchResultEvents();
      showToast("批量解析完成", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
      showToast(message, "danger");
    }
  });

  qs("#csv-file")?.addEventListener("change", async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const ta = qs<HTMLTextAreaElement>("#csv-text");
      if (ta) ta.value = text;
    } catch {
      showToast("无法读取文件", "danger");
    }
  });

  // Raw drug.md save
  qs("#import-md")?.addEventListener("click", async () => {
    const md = valueOf("#md-import");
    if (!md.trim()) {
      showToast("请输入 drug.md 内容", "danger");
      return;
    }
    const target = qs("#md-import-result");
    if (target) target.innerHTML = `<div class="loading">正在保存...</div>`;
    try {
      const result = await importMarkdown(md);
      if (target) target.innerHTML = renderImportResult(result);
      wireResultEvents(result);
      showToast("drug.md 已保存", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
      showToast(message, "danger");
    }
  });

  // Rebuild index (maintenance tool)
  qs("#maint-rebuild-index")?.addEventListener("click", async () => {
    const btn = qs<HTMLButtonElement>("#maint-rebuild-index");
    if (btn) btn.disabled = true;
    try {
      const result = await rebuildIndexes();
      showToast(`索引已重建，共 ${result.drugs} 个药物`, "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "danger");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // AI status
  (async () => {
    try {
      const aiCfg = await getAIConfig();
      const statusEl = qs("#ai-status");
      if (!statusEl) return;
      if (aiCfg.enabled && aiCfg.api_key_set) {
        statusEl.innerHTML = `<span class="status-dot approved"></span><span class="ai-status-ok">AI 已就绪</span><span>${escapeHtml(aiCfg.provider)} / ${escapeHtml(aiCfg.model)}</span>`;
      } else {
        statusEl.innerHTML = `<span class="status-dot muted"></span><span class="ai-status-warn">AI 未启用</span><button type="button" class="link-btn" id="import-open-ai-settings">点击配置模型</button>`;
        qs("#import-open-ai-settings")?.addEventListener("click", () => {
          qs<HTMLButtonElement>("#open-ai-settings")?.click();
        });
      }
    } catch {
      /* ignore */
    }
  })();

  // AI parse (auto-extracts fields, does NOT require pre-filling basic form!)
  qs("#parse-ai")?.addEventListener("click", async () => {
    const text = valueOf("#ai-label-text");
    if (!text.trim()) {
      showToast("请输入说明书文本", "danger");
      return;
    }
    const target = qs("#ai-import-result");
    if (target) target.innerHTML = `<div class="loading">AI 正在智能解析并填充表单...</div>`;
    try {
      const aiResult = await parseLabelWithAI(text, {
        generic_cn: valueOf("#generic-cn"),
        system: valueOf("#system"),
        primary_category: valueOf("#primary"),
        secondary_category: valueOf("#secondary"),
      });
      if (!aiResult.success || !aiResult.data) {
        throw new Error(aiResult.error || "AI 解析失败");
      }
      const data = aiResult.data;
      const setVal = (sel: string, val?: string) => {
        const el = qs<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(sel);
        if (el && val) el.value = val;
      };
      if (data.names.generic_cn) setVal("#generic-cn", data.names.generic_cn);
      if (data.names.generic_en) setVal("#generic-en", data.names.generic_en);
      const aliasList = [...(data.names.brand_names || []), ...(data.names.aliases || [])];
      if (aliasList.length) setVal("#aliases", aliasList.join(", "));
      if (data.classification.system) {
        setVal("#system", data.classification.system);
        updatePrimaryOptions();
      }
      if (data.classification.primary_category) {
        setVal("#primary", data.classification.primary_category);
        updateSecondaryOptions();
      }
      if (data.classification.secondary_category) setVal("#secondary", data.classification.secondary_category);
      if (data.classification.pharmacologic_class) setVal("#pharm-class", data.classification.pharmacologic_class);
      if (data.classification.prescription_type) setVal("#prescription", data.classification.prescription_type);
      if (data.forms[0]) {
        setVal("#dosage-form", data.forms[0].dosage_form);
        setVal("#strength", data.forms[0].strength);
        setVal("#route", data.forms[0].route);
        setVal("#package-unit", data.forms[0].package_unit);
        setVal("#manufacturer", data.forms[0].manufacturer);
        setVal("#approval-number", data.forms[0].approval_number);
      }
      if (data.risk_tags?.length) {
        document.querySelectorAll<HTMLInputElement>('input[name="risk"]').forEach((cb) => {
          cb.checked = data.risk_tags.includes(cb.value);
        });
      }
      // Keep label text synced
      const labelEl = qs<HTMLTextAreaElement>("#label-text");
      if (labelEl) labelEl.value = text;

      const payload = buildLabelPayload(text);
      const result = await importLabelText({ ...payload, saveMode: "preview" });
      if (target) {
        const confPct = Math.round(data.confidence * 100);
        const confClass =
          data.confidence >= 0.8 ? "ai-conf-high" : data.confidence >= 0.5 ? "ai-conf-mid" : "ai-conf-low";
        let html = `<div class="ai-parse-info">
          <span class="ai-badge ${confClass}">置信度 ${confPct}%</span>
          <span class="muted">${escapeHtml(aiResult.provider)} / ${escapeHtml(aiResult.model)} · ${aiResult.parse_time_ms}ms</span>
        </div>`;
        if (data.warnings.length > 0) {
          html += `<div class="ai-warnings">${data.warnings.map((w) => `<div class="ai-warning-item">${icons.alertTriangle(13)}<span>${escapeHtml(w)}</span></div>`).join("")}</div>`;
        }
        html += renderImportResult(result, "ai");
        target.innerHTML = html;
      }
      wireResultEvents(result, "ai");
      showToast("AI 解析完成，已自动填充表单", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (target) target.innerHTML = `<div class="warning-panel">${escapeHtml(message)}</div>`;
      showToast(message, "danger");
    }
  });
}

export async function renderImportPage(): Promise<void> {
  editingDrugId = getParam("edit");
  editingOriginal = null;
  if (editingDrugId && activeMethod === "csv") activeMethod = "label";

  let defaults: Defaults = {};
  if (editingDrugId) {
    try {
      const detail = await getDrug(editingDrugId);
      const raw = await getRawDrugMarkdown(editingDrugId).catch(() => "");
      editingOriginal = detail;
      defaults = defaultsFromDrug(detail, raw);
    } catch {
      showToast("无法加载药物信息", "danger");
    }
  }
  const plugins = await listPlugins().catch(() => ({ plugins: [] }));
  const tabBtn = (kind: ImportKind, label: string, icon: string) => {
    const active = activeMethod === kind;
    const cls = active ? (kind === "ai" ? "seg-btn active-ai" : "seg-btn active") : "seg-btn";
    return `<button type="button" class="${cls}" data-import-tab="${kind}" role="tab" aria-selected="${active}">${icon}${label}</button>`;
  };

  renderShell(
    `
    ${editingDrugId ? `<a class="back-link" href="#/drugs/${encodeURIComponent(editingDrugId)}">${icons.arrowLeft(14)}返回药物详情</a>` : ""}

    <div class="page-header">
      <div>
        <h1 class="page-title">${editingDrugId ? "维护药物" : "导入药物"}</h1>
        <p class="page-desc">解析并预览 → 核对信息 → 确认保存并自动更新索引</p>
      </div>
      <div class="segmented" role="tablist" aria-label="导入方式">
        ${tabBtn("label", "说明书文本", icons.fileText(13))}
        ${tabBtn("ai", "AI 解析", icons.sparkles(13))}
        ${tabBtn("pdf", "PDF", icons.upload(13))}
        ${tabBtn("csv", "CSV 批量", icons.table(13))}
      </div>
    </div>

    <div class="stack">
      ${renderBasicForm(defaults)}

      <section class="card" data-import-panel="label" ${activeMethod === "label" ? "" : "hidden"}>
        <h3>${icons.fileText(16)}说明书文本 / OCR 文本</h3>
        <textarea id="label-text" class="textarea" rows="12" placeholder="粘贴完整说明书文本，建议包含【适应症】【用法用量】【禁忌】【注意事项】【不良反应】【药物相互作用】等标题。">${escapeHtml(defaults.labelText || "")}</textarea>
        <div class="actions" style="margin-top:14px;">
          <button id="parse-label" class="btn btn-primary" type="button">解析并预览</button>
        </div>
        <div id="import-result" style="margin-top:16px;"></div>
      </section>

      <section class="card" data-import-panel="ai" ${activeMethod === "ai" ? "" : "hidden"}>
        <div class="panel-head-row">
          <h3>${icons.sparkles(16)}AI 智能解析</h3>
          <div id="ai-status" class="ai-status-bar" style="margin:0;"></div>
        </div>
        <textarea id="ai-label-text" class="textarea" rows="12" placeholder="粘贴任意格式的药品说明书，AI 将自动识别名称、分类、剂型规格并填充上方表单。">${escapeHtml(defaults.labelText || "")}</textarea>
        <div class="actions" style="margin-top:14px;">
          <button id="parse-ai" class="btn btn-primary" type="button">${icons.sparkles(14)}AI 解析并预览</button>
        </div>
        <div id="ai-import-result" style="margin-top:16px;"></div>
      </section>

      <section class="card" data-import-panel="pdf" ${activeMethod === "pdf" ? "" : "hidden"}>
        <h3>${icons.upload(16)}上传文字型 PDF</h3>
        <p class="muted small" style="margin-bottom:12px;">扫描件请先用外部 OCR 识别，再切换至「说明书文本」粘贴。</p>
        <input id="pdf-file" class="input" type="file" accept="application/pdf,.pdf" />
        <div class="actions" style="margin-top:14px;">
          <button id="parse-pdf" class="btn btn-primary" type="button">解析并预览</button>
        </div>
        <div id="pdf-import-result" style="margin-top:16px;"></div>
      </section>

      <section class="card" data-import-panel="csv" ${activeMethod === "csv" ? "" : "hidden"}>
        <div class="panel-head-row">
          <h3>${icons.table(16)}Excel / CSV 批量导入</h3>
          <button id="fill-csv-sample" class="btn btn-ghost btn-sm" type="button">填入 CSV 示例</button>
        </div>
        <p class="muted small" style="margin-bottom:12px;">上传 CSV 文件或粘贴表格文本，第一行为表头。</p>
        <div class="stack" style="gap:12px;">
          <input id="csv-file" class="input" type="file" accept=".csv,.tsv,.txt" />
          <textarea id="csv-text" class="textarea mono" rows="10" placeholder="粘贴 CSV / TSV 内容..."></textarea>
        </div>
        <div class="actions" style="margin-top:14px;">
          <button id="parse-csv" class="btn btn-primary" type="button">批量解析并预览</button>
        </div>
        <div id="csv-import-result" style="margin-top:16px;"></div>
      </section>

      <section class="card tight">
        <details class="advanced-panel">
          <summary>高级维护工具（索引重建、插件、原始 drug.md）</summary>
          <div style="margin-top:16px;" class="stack">
            <div class="card flat actions between">
              <div>
                <strong class="small">药物搜索索引</strong>
                <div class="muted small">正常保存会自动更新索引；手动编辑磁盘文件后可在此重建。</div>
              </div>
              <button id="maint-rebuild-index" class="btn btn-ghost btn-sm" type="button">${icons.refresh(13)}重建索引</button>
            </div>

            <div class="grid two">
              <div>
                <h3 style="font-size:14px;">可用插件</h3>
                <div class="list">
                  ${
                    plugins.plugins
                      .map(
                        (p) => `<div class="item"><strong>${escapeHtml(p.name)}</strong><p>${escapeHtml(p.description)}</p><span class="tag secondary" style="margin-top:6px;">${escapeHtml(p.id)}</span></div>`,
                      )
                      .join("") || '<span class="muted small">暂无插件</span>'
                  }
                </div>
              </div>
              <div>
                <h3 style="font-size:14px;">标准 drug.md 维护</h3>
                <textarea id="md-import" class="textarea mono" rows="12" placeholder="粘贴完整 drug.md（JSON frontmatter + 正文）">${escapeHtml(defaults.rawMarkdown || "")}</textarea>
                <div class="actions" style="margin-top:10px;">
                  <button id="import-md" class="btn btn-ghost btn-sm" type="button">保存 drug.md 并更新索引</button>
                </div>
                <div id="md-import-result" style="margin-top:12px;"></div>
              </div>
            </div>
          </div>
        </details>
      </section>
    </div>
  `,
    editingDrugId ? "维护药物" : "导入药物",
  );
  wireImportPage();
}
