import { describe, expect, it } from "vitest";
import {
  allocateAdaptiveRulesetBudgets,
  compileFilterList,
  DNR_PRIORITIES,
  parseFilterLine,
  scoreRuleImpact,
  validateDnrRuleset,
} from "../src/index.js";

describe("ABP/uBO Parser", () => {
  it("classifica comentários, cosméticos, scriptlets e regras de rede", () => {
    expect(parseFilterLine("! comentário", 1).kind).toBe("comment");
    expect(parseFilterLine("example.com##.ad-box", 2).kind).toBe("cosmetic");
    expect(
      parseFilterLine("example.com##+js(set-constant, ads, false)", 3).kind
    ).toBe("scriptlet");

    const net = parseFilterLine("@@||cdn.example.com^$script,third-party", 4);
    expect(net.kind).toBe("network");
    if (net.kind === "network") {
      expect(net.isException).toBe(true);
      expect(net.pattern).toBe("||cdn.example.com^");
      expect(net.options).toEqual({ script: true, "third-party": true });
    }
  });
});

describe("Compilador DNR MV3", () => {
  it("gera prioridades determinísticas, deduplica e separa cosméticos/scriptlets", () => {
    const rawList = [
      "! Lista de teste",
      "||ads.example.com^",
      "||ads.example.com^",
      "||tracker.example.com^$third-party,script",
      "||urgent.example.com^$important",
      "@@||safe.example.com^$script",
      "$removeparam=utm_source|fbclid",
      "||pagead.example.com/ad.js$script,redirect=noopjs",
      "example.com##.banner",
      "example.com##+js(abort-on-property-read, isAdBlockActive)",
    ].join("\n");

    const { dnrRules, cosmeticRules, scriptletRules, report } =
      compileFilterList(rawList, { rulesetId: "test_ruleset" });

    expect(report.validationErrors).toHaveLength(0);
    expect(report.duplicatesRemoved).toBe(1);
    expect(cosmeticRules).toHaveLength(1);
    expect(scriptletRules).toHaveLength(1);
    expect(dnrRules).toHaveLength(6);

    const byFilter = new Map(
      dnrRules.map((r) => [r.condition.urlFilter ?? "removeparam", r])
    );

    expect(byFilter.get("||ads.example.com^")?.priority).toBe(
      DNR_PRIORITIES.GENERIC_BLOCK
    );
    expect(byFilter.get("||tracker.example.com^")?.priority).toBe(
      DNR_PRIORITIES.SPECIFIC_BLOCK
    );
    expect(byFilter.get("||urgent.example.com^")?.priority).toBe(
      DNR_PRIORITIES.IMPORTANT_BLOCK
    );
    expect(byFilter.get("||safe.example.com^")?.priority).toBe(
      DNR_PRIORITIES.LIST_ALLOW
    );
    expect(byFilter.get("removeparam")?.action).toEqual({
      type: "redirect",
      redirect: {
        transform: {
          queryTransform: { removeParams: ["utm_source", "fbclid"] },
        },
      },
    });
    expect(byFilter.get("||pagead.example.com/ad.js")?.action).toEqual({
      type: "redirect",
      redirect: { extensionPath: "/resources/noop.js" },
    });
  });

  it("rejeita regex incompatíveis com RE2 (lookahead)", () => {
    const result = validateDnrRuleset([
      {
        id: 1,
        priority: 1,
        action: { type: "block" },
        condition: { regexFilter: "ads/(?!safe).*" },
      },
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors[0]?.code).toBe("RE2_INCOMPATIBLE_REGEX");
  });

  it("rejeita regex com risco de estourar 2KB no RE2 (quantificador grande)", () => {
    const result = validateDnrRuleset([
      {
        id: 2,
        priority: 1,
        action: { type: "block" },
        condition: { regexFilter: "/track/[a-f0-9]{32}\\.js$" },
      },
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors[0]?.code).toBe("RE2_MEMORY_LIMIT_RISK");
  });

  it("prioriza regras de alto impacto ao aplicar orçamento e aloca capacidade adaptativa", () => {
    const rawList = [
      "/obscure/path/low-impact-1.js",
      "/obscure/path/low-impact-2.js",
      "||tracker.example.com^$third-party",
      "@@||critical-allow.example.com^",
      "||urgent-ad.example.com^$important",
    ].join("\n");

    const { dnrRules, report } = compileFilterList(rawList, {
      rulesetId: "budget_test",
      maxRules: 3,
      prioritizeByImpact: true,
    });

    expect(dnrRules).toHaveLength(3);
    expect(report.skipped.ruleset_budget_reached).toBe(2);
    const filters = dnrRules.map((r) => r.condition.urlFilter);
    expect(filters).toContain("@@||critical-allow.example.com^".slice(2));
    expect(filters).toContain("||urgent-ad.example.com^");
    expect(filters).toContain("||tracker.example.com^");

    expect(scoreRuleImpact(dnrRules[0]!)).toBeGreaterThanOrEqual(
      scoreRuleImpact(dnrRules[2]!)
    );

    const budgets = allocateAdaptiveRulesetBudgets(
      [
        { rulesetId: "small_ptbr", ruleCount: 350 },
        { rulesetId: "medium_popups", ruleCount: 5000 },
        { rulesetId: "large_ads", ruleCount: 58000 },
        { rulesetId: "large_privacy", ruleCount: 57000 },
      ],
      120000,
      65000
    );

    expect(budgets.small_ptbr).toBe(350);
    expect(budgets.medium_popups).toBe(5000);
    expect(budgets.large_ads).toBeGreaterThanOrEqual(57000);
    expect(budgets.large_privacy).toBe(57000);
    expect(
      budgets.small_ptbr! +
        budgets.medium_popups! +
        budgets.large_ads! +
        budgets.large_privacy!
    ).toBeLessThanOrEqual(120000);
  });
});
