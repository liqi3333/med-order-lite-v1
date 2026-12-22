import { state } from "../state.js";
import { DrugIndexItem } from "../types/drug.js";
import { escapeHtml } from "../utils/html.js";
import { icons } from "../utils/icons.js";

function label(options: Array<{ value: string; label: string }> | undefined, value: string | undefined): string {
  return options?.find((item) => item.value === value)?.label || value || "";
}

export function categoryLabel(value?: string): string {
  return label(state.taxonomies?.drugCategories.categories, value);
}

export function systemLabel(value?: string): string {
  return label(state.taxonomies?.drugCategories.systems, value);
}

export function routeLabel(value?: string): string {
  return label(state.taxonomies?.routes, value);
}

export function dosageFormLabel(value?: string): string {
  return label(state.taxonomies?.dosageForms, value);
}

export function riskTagLabel(value: string): string {
  return label(state.taxonomies?.riskTags, value);
}

function systemTagClass(system?: string): string {
  if (system === "western_medicine") return "western";
  if (system === "biologics") return "biologics";
  if (system === "chinese_patent_medicine") return "chinese";
  return "";
}

export function renderDrugCard(drug: DrugIndexItem): string {
  const subtitle = [drug.generic_en, ...drug.brand_names, ...drug.aliases].filter(Boolean).join(" / ");
  const encodedId = encodeURIComponent(drug.id);
  const forms = drug.dosage_forms.slice(0, 2).map((item) => `<span class="tag secondary">${escapeHtml(dosageFormLabel(item))}</span>`).join("");
  const routes = drug.routes.slice(0, 2).map((item) => `<span class="tag secondary">${escapeHtml(routeLabel(item))}</span>`).join("");
  const sysClass = systemTagClass(drug.system);
  const cat = categoryLabel(drug.primary_category);
  const riskCount = drug.risk_tags?.length || 0;

  return `<article class="drug-card" data-system="${escapeHtml(drug.system || "western_medicine")}">
    <div class="drug-card-header">
      <div style="min-width:0;">
        <a class="drug-name" href="#/drugs/${encodedId}">${escapeHtml(drug.generic_cn)}</a>
        ${subtitle ? `<div class="drug-name-en" title="${escapeHtml(subtitle)}">${escapeHtml(subtitle)}</div>` : ""}
      </div>
      ${riskCount > 0 ? `<span class="tag warning" title="含 ${riskCount} 项风险提示">${icons.alertTriangle(12)}${riskCount}</span>` : ""}
    </div>
    <div class="drug-tags">
      ${cat ? `<span class="tag ${sysClass}">${escapeHtml(cat)}</span>` : ""}
      ${forms}
      ${routes}
    </div>
    <div class="drug-card-actions">
      <a class="btn btn-ghost btn-sm" href="#/drugs/${encodedId}">详情</a>
      <a class="btn btn-primary btn-sm" href="#/orders?drug=${encodedId}">${icons.clipboard(13)}生成医嘱</a>
    </div>
  </article>`;
}
