import type { LLMProvider } from "./types.js";
import type { DrugIndexItem } from "../drug-kb/types.js";

const SEARCH_SYSTEM_PROMPT = `你是一个药品搜索助手。用户会用自然语言描述他们想找的药品，你需要将自然语言转换为结构化的搜索参数。

你必须输出 JSON 格式：
{
  "q": "关键词（用于文本匹配，可以是药名、症状、适应症关键词等）",
  "system": "药物体系（可选）",
  "primaryCategories": ["一级分类数组（必须填写，包含所有相关分类）"],
  "secondaryCategory": "二级分类（可选）",
  "route": "给药途径（可选）",
  "dosageForm": "剂型（可选）",
  "explanation": "你对用户意图的理解说明"
}

药物体系(system)可选值：
- western_medicine (西药/化学药物)
- biologics (生物制品)
- chinese_patent_medicine (中成药)
- traditional_chinese_medicine_decoction_pieces (中药饮片)
- medical_nutrition_and_solutions (医用营养及溶液)
- diagnostic_agents (诊断用药物)

一级分类(primaryCategories)可选值及典型关键词映射：
- anti_infective (抗感染) → 发热、发烧、感染、炎症、细菌、头孢、抗生素、消炎、脓肿
- antiparasitic (抗寄生虫) → 寄生虫、蛔虫、绦虫
- cardiovascular (心血管) → 高血压、心脏病、冠心病、心衰、心绞痛、降压、血脂
- blood_and_coagulation (血液及造血) → 贫血、出血、凝血、白细胞、血小板
- digestive_and_metabolism (消化及代谢) → 腹泻、胃痛、消化、呕吐、肝病、肠炎、胃酸
- respiratory (呼吸系统) → 咳嗽、哮喘、呼吸道、鼻塞、支气管炎、肺炎、祛痰
- nervous_system_and_psychiatry (神经系统及精神) → 头痛、失眠、焦虑、癫痫、镇痛、麻醉
- endocrine_and_metabolism (内分泌及代谢) → 糖尿病、甲亢、骨质疏松、骨折、激素、降糖
- musculoskeletal_and_anti_inflammatory (肌肉骨骼及抗炎) → 关节炎、关节痛、腰痛、肌肉痛、风湿、骨病、镇痛、抗炎
- genitourinary_and_sex_hormones (泌尿生殖及性激素) → 尿路感染、肾病、前列腺、性激素、避孕
- dermatological (皮肤) → 皮疹、湿疹、瘙痒、皮肤感染、痤疮
- sensory_organs (感觉器官) → 眼科、耳科、眼部感染、青光眼
- antineoplastic_and_immunomodulating (抗肿瘤及免疫调节) → 肿瘤、癌症、化疗、免疫抑制、白血病、淋巴瘤、肝癌、肺癌、骨转移、骨痛、骨肿瘤
- anesthesia_and_perioperative (麻醉及围手术期) → 麻醉、术后镇痛
- emergency_and_critical_care (急救及重症) → 休克、急救、心肺复苏
- nutrition_electrolytes_and_vitamins (营养电解质维生素) → 营养、电解质、维生素、补液
- diagnostic_and_contrast_agents (诊断及造影剂) → 造影、诊断

给药途径(route)可选值：oral (口服), intravenous (静脉), intramuscular (肌肉), subcutaneous (皮下), topical (外用), ophthalmic (眼用), otic (耳用), nasal (鼻用), inhalation (吸入), rectal (直肠), vaginal (阴道)

剂型(dosageForm)可选值：tablet (片剂), capsule (胶囊), granule (颗粒), powder (粉), oral_solution (口服液), syrup (糖浆), injection (注射), infusion (输液), cream (乳膏), ointment (软膏), gel (凝胶), patch (贴剂), eye_drop (滴眼), ear_drop (滴耳), nasal_spray (鼻喷), inhalation (吸入), suppository (栓剂)

核心规则（必须严格遵守）：
1. primaryCategories 是最重要的字段，必须填写。包含所有相关的分类（数组），即使用户没有明确说出症状，也要根据语义推断
2. 当一个症状可能涉及多个分类时，必须在 primaryCategories 中列出所有相关分类。例如"骨转移"涉及 endocrine_and_metabolism（骨质疏松类药物）和 antineoplastic_and_immunomodulating（抗肿瘤类药物）
3. q 字段应填写可能出现在药物说明书中的具体关键词。"骨转移"应写"骨质疏松"或"骨折"，因为这是药物实际的适应症用词
4. 同时提供 primaryCategories + q 双重匹配最可靠。q 用于辅助，primaryCategories 用于主要过滤
5. 当用户描述一个症状，同时提供 primaryCategories 和可能出现在药物描述中的相关关键词作为 q
6. explanation 用中文简要说明你的理解
7. 只输出 JSON，不要包含其他文本`;

export interface AISearchResult {
  q?: string;
  system?: string;
  primaryCategory?: string;
  primaryCategories?: string[];
  secondaryCategory?: string;
  route?: string;
  dosageForm?: string;
  explanation: string;
}

function safeParseJSON(text: string): Record<string, unknown> {
  let raw = text.trim();
  const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) raw = jsonMatch[1].trim();
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    raw = raw.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(raw) as Record<string, unknown>;
}

export async function aiSearchDrugs(
  query: string,
  provider: LLMProvider,
  drugIndex: DrugIndexItem[],
): Promise<{
  params: AISearchResult;
  results: DrugIndexItem[];
  explanation: string;
}> {
  const indexSummary = drugIndex.map((d) =>
    `${d.id}|${d.generic_cn}|${d.generic_en || ""}|${d.system}|${d.primary_category}|${d.secondary_category || ""}|${d.dosage_forms.join(",")}|${d.routes.join(",")}|${(d.searchable_text || "").slice(0, 200)}`
  ).join("\n");

  const response = await provider.chat({
    system: SEARCH_SYSTEM_PROMPT,
    user: `用户搜索：${query}\n\n当前药物库索引（${drugIndex.length} 条）：\n${indexSummary}`,
    json: true,
  });

  const parsed = safeParseJSON(response);

  // Parse primaryCategories: support both primaryCategory (string) and primaryCategories (string[])
  const categories: string[] = [];
  if (parsed.primaryCategory) categories.push(String(parsed.primaryCategory));
  if (Array.isArray(parsed.primaryCategories)) {
    for (const c of parsed.primaryCategories) {
      if (c) categories.push(String(c));
    }
  }
  const uniqueCategories = [...new Set(categories)];

  const params: AISearchResult = {
    q: parsed.q ? String(parsed.q) : undefined,
    system: parsed.system ? String(parsed.system) : undefined,
    primaryCategories: uniqueCategories.length > 0 ? uniqueCategories : undefined,
    secondaryCategory: parsed.secondaryCategory ? String(parsed.secondaryCategory) : undefined,
    route: parsed.route ? String(parsed.route) : undefined,
    dosageForm: parsed.dosageForm ? String(parsed.dosageForm) : undefined,
    explanation: String(parsed.explanation || ""),
  };

  const results = filterDrugsByParams(drugIndex, params);

  return { params, results, explanation: params.explanation };
}

export function filterDrugsByParams(
  drugIndex: DrugIndexItem[],
  params: AISearchResult,
): DrugIndexItem[] {
  const q = params.q?.toLowerCase() || "";
  const categories = params.primaryCategories || (params.primaryCategory ? [params.primaryCategory] : []);
  const hasCategoryFilter = !!(params.system || categories.length > 0 || params.secondaryCategory || params.route || params.dosageForm);

  // Tokenize q for fuzzy matching: split by common delimiters, filter short tokens
  const qTokens = q.split(/[\s,，、/]+/).filter((t) => t.length >= 2);

  function textMatch(item: DrugIndexItem): boolean {
    if (!q) return true;
    const haystack = `${item.id} ${item.generic_cn} ${item.generic_en || ""} ${item.searchable_text}`.toLowerCase();
    if (haystack.includes(q)) return true;
    return qTokens.some((t) => haystack.includes(t));
  }

  return drugIndex.filter((item) => {
    if (item.review_status !== "approved") return false;
    if (params.system && item.system !== params.system) return false;
    // primaryCategories: OR logic - match if item is in ANY of the listed categories
    if (categories.length > 0 && !categories.includes(item.primary_category)) return false;
    if (params.secondaryCategory && item.secondary_category !== params.secondaryCategory) return false;
    if (params.route && !item.routes.includes(params.route)) return false;
    if (params.dosageForm && !item.dosage_forms.includes(params.dosageForm)) return false;
    if (!hasCategoryFilter && q && !textMatch(item)) return false;
    return true;
  });
}
