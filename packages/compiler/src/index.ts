import {
  convertNetworkRuleToDnr,
  getRuleDeduplicationKey,
} from "./converter/dnr-converter.js";
import { parseFilterText } from "./parser/abp-parser.js";
import {
  DNR_PRIORITIES,
  MV3_LIMITS,
  type CompilationReport,
  type DnrRule,
  type ParsedCosmeticRule,
  type ParsedScriptletRule,
} from "./types/dnr.js";
import { validateDnrRuleset } from "./validator/dnr-validator.js";

export interface CompileOptions {
  rulesetId: string;
  startId?: number;
  maxRules?: number;
  prioritizeByImpact?: boolean;
}

export interface CompileOutput {
  dnrRules: DnrRule[];
  cosmeticRules: ParsedCosmeticRule[];
  scriptletRules: ParsedScriptletRule[];
  popupDomains: string[];
  report: CompilationReport;
}

const PURE_DOMAIN_FILTER_RE = /^\|\|[a-z0-9.-]+\^$/i;
const POPUP_DOMAIN_EXTRACT_RE = /^\|\|([a-z0-9-]+(?:\.[a-z0-9-]+)+)[\^/]?$/i;
const HIGH_IMPACT_TYPES = new Set(["script", "sub_frame", "xmlhttprequest", "ping"]);

/**
 * Scores a compiled DNR rule by real-world blocking/anti-breakage value so budget
 * trimming retains allowlists, domain blocks, transforms, and third-party trackers first.
 */
export function scoreRuleImpact(rule: DnrRule): number {
  let score = 0;

  if (rule.action.type === "allow" || rule.action.type === "allowAllRequests") {
    score += 1000;
  } else if (rule.priority >= DNR_PRIORITIES.IMPORTANT_BLOCK) {
    score += 900;
  } else if (rule.action.type === "redirect") {
    score += 500;
  }

  if (rule.condition.urlFilter && PURE_DOMAIN_FILTER_RE.test(rule.condition.urlFilter)) {
    score += 300;
  }

  if (rule.condition.domainType === "thirdParty") {
    score += 150;
  }

  if (
    rule.condition.resourceTypes?.some((rt) => HIGH_IMPACT_TYPES.has(rt))
  ) {
    score += 50;
  }

  if (rule.condition.regexFilter) {
    score -= 100;
  }

  return score;
}

/**
 * Water-filling (max-min fair) adaptive allocator over Chrome MV3's static rule pool.
 * Small rulesets receive 100% of their demand first; surplus capacity flows into large lists.
 */
export function allocateAdaptiveRulesetBudgets(
  demands: Array<{ rulesetId: string; ruleCount: number }>,
  totalBudget: number = MV3_LIMITS.SAFE_EXTENSION_STATIC_BUDGET,
  maxPerRuleset: number = MV3_LIMITS.MAX_STATIC_RULES_PER_RULESET
): Record<string, number> {
  const result: Record<string, number> = {};
  const sorted = [...demands].sort((a, b) => a.ruleCount - b.ruleCount);
  let remainingBudget = Math.max(0, totalBudget);

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]!;
    const remainingSlots = sorted.length - i;
    const fairShare = Math.floor(remainingBudget / remainingSlots);
    const allocated = Math.min(entry.ruleCount, fairShare, maxPerRuleset);
    result[entry.rulesetId] = Math.max(0, allocated);
    remainingBudget -= result[entry.rulesetId]!;
  }

  return result;
}

export function compileFilterList(
  content: string,
  options: CompileOptions
): CompileOutput {
  const parsedLines = parseFilterText(content);
  const candidates: Array<{ rule: DnrRule; order: number; impact: number }> = [];
  const cosmeticRules: ParsedCosmeticRule[] = [];
  const scriptletRules: ParsedScriptletRule[] = [];
  const popupDomainSet = new Set<string>();
  const seenKeys = new Set<string>();
  const skipped: Record<string, number> = {};

  const startId = options.startId ?? 1;
  const maxRules = options.maxRules ?? MV3_LIMITS.MAX_STATIC_RULES_PER_RULESET;
  const prioritizeByImpact = options.prioritizeByImpact !== false;

  let networkRulesParsed = 0;
  let duplicatesRemoved = 0;
  let candidateRegexCount = 0;
  let orderCounter = 0;

  const incrementSkip = (reason: string, count = 1) => {
    skipped[reason] = (skipped[reason] ?? 0) + count;
  };

  for (const item of parsedLines) {
    if (item.kind === "empty" || item.kind === "comment") {
      continue;
    }

    if (item.kind === "cosmetic") {
      cosmeticRules.push(item);
      continue;
    }

    if (item.kind === "scriptlet") {
      scriptletRules.push(item);
      continue;
    }

    if (item.kind !== "network") {
      continue;
    }

    networkRulesParsed++;

    if (!item.isException && (item.options.popup || item.options.popunder)) {
      const match = POPUP_DOMAIN_EXTRACT_RE.exec(item.pattern.trim());
      const domain = match?.[1]?.toLowerCase();
      if (domain && domain !== "localhost" && !domain.includes("*")) {
        popupDomainSet.add(domain);
      }
    }

    const converted = convertNetworkRuleToDnr(item, orderCounter + 1);
    if (!converted.ok) {
      incrementSkip(converted.reason);
      continue;
    }

    if (
      converted.rule.condition.regexFilter &&
      candidateRegexCount >= MV3_LIMITS.MAX_REGEX_RULES_TOTAL
    ) {
      incrementSkip("regex_budget_reached");
      continue;
    }

    const dedupKey = getRuleDeduplicationKey(converted.rule);
    if (seenKeys.has(dedupKey)) {
      duplicatesRemoved++;
      continue;
    }

    const singleCheck = validateDnrRuleset([converted.rule]);
    if (!singleCheck.valid) {
      const code = singleCheck.errors[0]?.code ?? "validation_failed";
      incrementSkip(`invalid:${code}`);
      continue;
    }

    seenKeys.add(dedupKey);
    if (converted.rule.condition.regexFilter) {
      candidateRegexCount++;
    }
    candidates.push({
      rule: converted.rule,
      order: orderCounter++,
      impact: scoreRuleImpact(converted.rule),
    });
  }

  let selected = candidates;
  if (candidates.length > maxRules) {
    const trimmed = candidates.length - maxRules;
    incrementSkip("ruleset_budget_reached", trimmed);
    if (prioritizeByImpact) {
      selected = [...candidates]
        .sort((a, b) => (b.impact !== a.impact ? b.impact - a.impact : a.order - b.order))
        .slice(0, maxRules);
    } else {
      selected = candidates.slice(0, maxRules);
    }
  }

  const dnrRules: DnrRule[] = selected.map((entry, idx) => ({
    ...entry.rule,
    id: startId + idx,
  }));

  const regexRulesEmitted = dnrRules.filter((r) => Boolean(r.condition.regexFilter)).length;
  const validation = validateDnrRuleset(dnrRules);

  return {
    dnrRules,
    cosmeticRules,
    scriptletRules,
    popupDomains: Array.from(popupDomainSet).sort(),
    report: {
      rulesetId: options.rulesetId,
      totalLines: parsedLines.length,
      networkRulesParsed,
      dnrRulesEmitted: dnrRules.length,
      regexRulesEmitted,
      cosmeticRulesExtracted: cosmeticRules.length,
      scriptletRulesExtracted: scriptletRules.length,
      duplicatesRemoved,
      skipped,
      validationErrors: validation.errors,
      validationWarnings: validation.warnings,
    },
  };
}

export * from "./types/dnr.js";
export * from "./parser/abp-parser.js";
export * from "./converter/dnr-converter.js";
export * from "./converter/site-rules-compiler.js";
export * from "./validator/dnr-validator.js";
