import {
  MV3_LIMITS,
  VALID_RESOURCE_TYPES,
  type DnrRule,
  type ValidationIssue,
} from "../types/dnr.js";

const VALID_RESOURCE_TYPE_SET = new Set<string>(VALID_RESOURCE_TYPES);
const VALID_ACTION_TYPES = new Set([
  "block",
  "redirect",
  "allow",
  "upgradeScheme",
  "modifyHeaders",
  "allowAllRequests",
]);

// Features rejected by Chromium's RE2 engine (lookaround & backreferences)
const RE2_UNSUPPORTED_PATTERN = /\(\?[=!<]|\\[1-9]/;

// Heuristics to catch regexFilter rules that exceed Chromium RE2's 2KB compiled memory cap
const RE2_LARGE_QUANTIFIER = /\{(\d+)(?:,(\d*))?\}/g;
const MAX_REGEX_LENGTH = 150;
const MAX_QUANTIFIER_REPEAT = 9;
const MAX_ALTERNATIONS = 10;

function isAsciiPrintable(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

export function exceedsRe2MemoryHeuristic(regex: string): boolean {
  if (regex.length > MAX_REGEX_LENGTH) return true;

  const alternations = (regex.match(/\|/g) ?? []).length;
  if (alternations > MAX_ALTERNATIONS) return true;

  RE2_LARGE_QUANTIFIER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = RE2_LARGE_QUANTIFIER.exec(regex)) !== null) {
    const min = Number(match[1]);
    const max = match[2] ? Number(match[2]) : min;
    if (min > MAX_QUANTIFIER_REPEAT || max > MAX_QUANTIFIER_REPEAT) {
      return true;
    }
  }

  return false;
}

export function validateDnrRuleset(rules: DnrRule[]): {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
} {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const seenIds = new Set<number>();
  let regexCount = 0;

  if (rules.length > MV3_LIMITS.MAX_STATIC_RULES_PER_RULESET) {
    warnings.push({
      ruleId: 0,
      severity: "warning",
      code: "RULESET_EXCEEDS_GUARANTEED_BUDGET",
      message: `Ruleset possui ${rules.length} regras (acima do orçamento garantido de ${MV3_LIMITS.MAX_STATIC_RULES_PER_RULESET}; dependerá do pool global do Chromium).`,
    });
  }

  for (const rule of rules) {
    if (!Number.isInteger(rule.id) || rule.id < 1) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "INVALID_RULE_ID",
        message: `ID inválido (${rule.id}). Deve ser inteiro >= 1.`,
      });
    } else if (seenIds.has(rule.id)) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "DUPLICATE_RULE_ID",
        message: `ID duplicado (${rule.id}) dentro do mesmo ruleset.`,
      });
    } else {
      seenIds.add(rule.id);
    }

    if (!Number.isInteger(rule.priority) || rule.priority < 1) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "INVALID_PRIORITY",
        message: `Priority inválido (${rule.priority}). Deve ser inteiro >= 1.`,
      });
    }

    if (!VALID_ACTION_TYPES.has(rule.action.type)) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "INVALID_ACTION_TYPE",
        message: `Action type não suportado: ${rule.action.type}.`,
      });
    }

    if (rule.action.type === "redirect" && !rule.action.redirect) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "MISSING_REDIRECT_PAYLOAD",
        message: "Action 'redirect' exige o campo 'action.redirect'.",
      });
    }

    const { condition } = rule;

    if (condition.urlFilter && condition.regexFilter) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "MUTUALLY_EXCLUSIVE_FILTERS",
        message: "urlFilter e regexFilter não podem coexistir na mesma regra.",
      });
    }

    if (condition.urlFilter !== undefined) {
      if (condition.urlFilter.length === 0 || !isAsciiPrintable(condition.urlFilter)) {
        errors.push({
          ruleId: rule.id,
          severity: "error",
          code: "INVALID_URL_FILTER",
          message: `urlFilter inválido ou não-ASCII: "${condition.urlFilter}".`,
        });
      }
    }

    if (condition.regexFilter !== undefined) {
      regexCount++;
      if (RE2_UNSUPPORTED_PATTERN.test(condition.regexFilter)) {
        errors.push({
          ruleId: rule.id,
          severity: "error",
          code: "RE2_INCOMPATIBLE_REGEX",
          message: `regexFilter usa lookaround/backreference incompatível com RE2: "${condition.regexFilter}".`,
        });
      } else if (exceedsRe2MemoryHeuristic(condition.regexFilter)) {
        errors.push({
          ruleId: rule.id,
          severity: "error",
          code: "RE2_MEMORY_LIMIT_RISK",
          message: `regexFilter provavelmente excede 2 KB no RE2 do Chromium: "${condition.regexFilter}".`,
        });
      } else {
        try {
          new RegExp(condition.regexFilter);
        } catch {
          errors.push({
            ruleId: rule.id,
            severity: "error",
            code: "INVALID_REGEX_SYNTAX",
            message: `regexFilter com sintaxe inválida: "${condition.regexFilter}".`,
          });
        }
      }
    }

    if (condition.resourceTypes && condition.excludedResourceTypes) {
      errors.push({
        ruleId: rule.id,
        severity: "error",
        code: "CONFLICTING_RESOURCE_TYPES",
        message: "resourceTypes e excludedResourceTypes não podem coexistir.",
      });
    }

    for (const rt of condition.resourceTypes ?? []) {
      if (!VALID_RESOURCE_TYPE_SET.has(rt)) {
        errors.push({
          ruleId: rule.id,
          severity: "error",
          code: "INVALID_RESOURCE_TYPE",
          message: `resourceType inválido: "${rt}".`,
        });
      }
    }

    for (const rt of condition.excludedResourceTypes ?? []) {
      if (!VALID_RESOURCE_TYPE_SET.has(rt)) {
        errors.push({
          ruleId: rule.id,
          severity: "error",
          code: "INVALID_EXCLUDED_RESOURCE_TYPE",
          message: `excludedResourceType inválido: "${rt}".`,
        });
      }
    }
  }

  if (regexCount > MV3_LIMITS.MAX_REGEX_RULES_TOTAL) {
    errors.push({
      ruleId: 0,
      severity: "error",
      code: "REGEX_LIMIT_EXCEEDED",
      message: `Total de regras regex (${regexCount}) excede o limite do MV3 (${MV3_LIMITS.MAX_REGEX_RULES_TOTAL}).`,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
