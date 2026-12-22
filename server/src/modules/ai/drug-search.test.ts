import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filterDrugsByParams } from "./drug-search.js";
import type { AISearchResult } from "./drug-search.js";
import type { DrugIndexItem } from "../drug-kb/types.js";

function makeDrug(overrides: Partial<DrugIndexItem>): DrugIndexItem {
  return {
    id: "drug-test",
    generic_cn: "测试药物",
    generic_en: "Test Drug",
    brand_names: [],
    aliases: [],
    system: "western_medicine",
    primary_category: "anti_infective",
    secondary_category: "",
    dosage_forms: ["tablet", "injection"],
    routes: ["oral", "intravenous"],
    risk_tags: [],
    review_status: "approved",
    lifecycle: "active",
    updated_at: "2026-01-01",
    version: 1,
    path: "drugs/test.md",
    searchable_text: "",
    ...overrides,
  };
}

const cefazolin = makeDrug({
  id: "drug-cefazolin-sodium-injection",
  generic_cn: "注射用头孢唑林钠",
  generic_en: "cefazolin sodium for injection",
  primary_category: "anti_infective",
  searchable_text:
    "注射用头孢唑林钠 cefazolin sodium for injection 头孢唑林钠 cefazolin injection first_generation cephalosporin 用于治疗敏感细菌引起的感染：呼吸道感染、泌尿道感染、皮肤及软组织感染、骨骼及关节感染、败血症",
});

const denosumab = makeDrug({
  id: "drug-地舒单抗注射液",
  generic_cn: "地舒单抗注射液",
  generic_en: "denosumab",
  primary_category: "endocrine_and_metabolism",
  searchable_text:
    "地舒单抗注射液 denosumab rank配体抑制剂 用于骨折高风险的绝经后妇女的骨质疏松症。在绝经后妇女中，本品可显著降低椎体、非椎体和髋部骨折的风险。",
});

const ceftriaxone = makeDrug({
  id: "drug-ceftriaxone-sodium-injection",
  generic_cn: "注射用头孢曲松钠",
  generic_en: "ceftriaxone sodium for injection",
  primary_category: "anti_infective",
  searchable_text:
    "注射用头孢曲松钠 头孢曲松钠 third_generation cephalosporin 用于治疗敏感细菌引起的感染：下呼吸道感染、尿路感染、腹腔感染、骨及关节感染、脑膜炎",
});

const allDrugs = [cefazolin, denosumab, ceftriaxone];

describe("filterDrugsByParams", () => {
  it("returns all approved drugs when no params", () => {
    const results = filterDrugsByParams(allDrugs, { explanation: "" });
    assert.equal(results.length, 3);
  });

  it("filters by primaryCategories (array)", () => {
    const results = filterDrugsByParams(allDrugs, {
      primaryCategories: ["anti_infective"],
      explanation: "",
    });
    assert.equal(results.length, 2);
    assert.ok(results.every((d) => d.primary_category === "anti_infective"));
  });

  it("filters by primaryCategory (string, backward compat)", () => {
    const results = filterDrugsByParams(allDrugs, {
      primaryCategory: "anti_infective",
      explanation: "",
    });
    assert.equal(results.length, 2);
    assert.ok(results.every((d) => d.primary_category === "anti_infective"));
  });

  it("filters by q with exact match", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "头孢",
      explanation: "",
    });
    assert.equal(results.length, 2);
  });

  it("filters by q with token match", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "骨质疏松 骨折",
      explanation: "",
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].id, "drug-地舒单抗注射液");
  });

  it("combines primaryCategories + q", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "头孢",
      primaryCategories: ["anti_infective"],
      explanation: "",
    });
    assert.equal(results.length, 2);
  });

  it("multi-category OR logic: finds drugs in any listed category", () => {
    // Simulates "骨转移" search: both endocrine (骨质疏松) and antineoplastic (抗肿瘤) categories
    const results = filterDrugsByParams(allDrugs, {
      q: "骨质疏松",
      primaryCategories: ["endocrine_and_metabolism", "antineoplastic_and_immunomodulating"],
      explanation: "",
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].id, "drug-地舒单抗注射液");
  });

  it("multi-category without q returns all drugs in those categories", () => {
    const results = filterDrugsByParams(allDrugs, {
      primaryCategories: ["anti_infective", "endocrine_and_metabolism"],
      explanation: "",
    });
    assert.equal(results.length, 3); // all 3 drugs
  });

  it("category filter with non-matching q still returns matches", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "骨转移",
      primaryCategories: ["anti_infective"],
      explanation: "",
    });
    assert.equal(results.length, 2); // both anti_infective drugs
  });

  it("excludes non-approved drugs", () => {
    const draft = makeDrug({
      id: "drug-draft",
      generic_cn: "草稿药",
      review_status: "draft",
    });
    const results = filterDrugsByParams([draft], { explanation: "" });
    assert.equal(results.length, 0);
  });

  it("filters by system", () => {
    const results = filterDrugsByParams(allDrugs, {
      system: "western_medicine",
      explanation: "",
    });
    assert.equal(results.length, 3);
  });

  it("filters by route", () => {
    const results = filterDrugsByParams(allDrugs, {
      route: "oral",
      explanation: "",
    });
    assert.equal(results.length, 3);
  });

  it("no text match when only q provided returns empty", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "完全不相关的词",
      explanation: "",
    });
    assert.equal(results.length, 0);
  });

  it("q with Chinese punctuation splits into tokens", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "骨质疏松、骨折",
      explanation: "",
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].id, "drug-地舒单抗注射液");
  });
});

describe("filterDrugsByParams - realistic scenarios", () => {
  it("骨转移 search with multi-category finds bone drugs", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "骨质疏松",
      primaryCategories: ["endocrine_and_metabolism", "antineoplastic_and_immunomodulating"],
      explanation: "",
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].id, "drug-地舒单抗注射液");
  });

  it("发热 search finds anti-infective drugs", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "发热",
      primaryCategories: ["anti_infective"],
      explanation: "",
    });
    assert.equal(results.length, 2);
    assert.ok(results.every((d) => d.primary_category === "anti_infective"));
  });

  it("infection search with category filter", () => {
    const results = filterDrugsByParams(allDrugs, {
      q: "infection",
      primaryCategories: ["anti_infective"],
      explanation: "",
    });
    assert.equal(results.length, 2);
  });
});
