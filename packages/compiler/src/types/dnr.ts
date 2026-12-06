export const VALID_RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "csp_report",
  "media",
  "websocket",
  "webtransport",
  "webbundle",
  "other",
] as const;

export type ResourceType = (typeof VALID_RESOURCE_TYPES)[number];

export type DomainType = "firstParty" | "thirdParty";

export type RuleActionType =
  | "block"
  | "redirect"
  | "allow"
  | "upgradeScheme"
  | "modifyHeaders"
  | "allowAllRequests";

export interface QueryTransform {
  removeParams?: string[];
}

export interface URLTransform {
  queryTransform?: QueryTransform;
}

export interface RedirectAction {
  extensionPath?: string;
  url?: string;
  transform?: URLTransform;
}

export interface RuleAction {
  type: RuleActionType;
  redirect?: RedirectAction;
}

export interface RuleCondition {
  urlFilter?: string;
  regexFilter?: string;
  isUrlFilterCaseSensitive?: boolean;
  initiatorDomains?: string[];
  excludedInitiatorDomains?: string[];
  requestDomains?: string[];
  excludedRequestDomains?: string[];
  domainType?: DomainType;
  resourceTypes?: ResourceType[];
  excludedResourceTypes?: ResourceType[];
}

export interface DnrRule {
  id: number;
  priority: number;
  action: RuleAction;
  condition: RuleCondition;
}

export const DNR_PRIORITIES = {
  GENERIC_BLOCK: 1,
  SPECIFIC_BLOCK: 10,
  TRANSFORM_OR_REDIRECT: 20,
  IMPORTANT_BLOCK: 30,
  LIST_ALLOW: 50,
  USER_CUSTOM: 100,
  SITE_WHITELIST: 1000,
} as const;

export const MV3_LIMITS = {
  GUARANTEED_STATIC_RULES: 30000,
  GLOBAL_STATIC_RULES_POOL: 330000,
  SAFE_EXTENSION_STATIC_BUDGET: 180000,
  MAX_STATIC_RULES_PER_RULESET: 65000,
  MAX_REGEX_RULES_TOTAL: 1000,
  MAX_ENABLED_STATIC_RULESETS: 50,
} as const;

export type ParsedLineKind =
  | "empty"
  | "comment"
  | "cosmetic"
  | "scriptlet"
  | "network";

export interface ParsedNetworkRule {
  kind: "network";
  raw: string;
  lineNumber: number;
  isException: boolean;
  pattern: string;
  isRegex: boolean;
  options: Record<string, string | boolean>;
}

export interface ParsedCosmeticRule {
  kind: "cosmetic";
  raw: string;
  lineNumber: number;
  domains: string[];
  excludedDomains: string[];
  selector: string;
  isException: boolean;
}

export interface ParsedScriptletRule {
  kind: "scriptlet";
  raw: string;
  lineNumber: number;
  domains: string[];
  excludedDomains: string[];
  scriptlet: string;
}

export type ParsedLine =
  | { kind: "empty" | "comment"; raw: string; lineNumber: number }
  | ParsedNetworkRule
  | ParsedCosmeticRule
  | ParsedScriptletRule;

export interface ValidationIssue {
  ruleId: number;
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface CompilationReport {
  rulesetId: string;
  totalLines: number;
  networkRulesParsed: number;
  dnrRulesEmitted: number;
  regexRulesEmitted: number;
  cosmeticRulesExtracted: number;
  scriptletRulesExtracted: number;
  duplicatesRemoved: number;
  skipped: Record<string, number>;
  validationErrors: ValidationIssue[];
  validationWarnings: ValidationIssue[];
}
