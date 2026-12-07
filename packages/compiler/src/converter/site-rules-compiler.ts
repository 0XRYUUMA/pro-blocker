import type { ParsedCosmeticRule, ParsedScriptletRule } from "../types/dnr.js";

export const SUPPORTED_SCRIPTLETS = new Set([
  "set-cookie",
  "set-cookie-reload",
  "set-local-storage-item",
  "set-session-storage-item",
  "set-constant",
  "set",
  "abort-on-property-read",
  "aopr",
  "abort-on-property-write",
  "aopw",
  "abort-current-script",
  "acs",
  "prevent-fetch",
  "no-fetch-if",
  "prevent-setTimeout",
  "no-setTimeout-if",
  "nostif",
  "prevent-setInterval",
  "no-setInterval-if",
  "nosiif",
  "json-prune",
  "jp",
  "addEventListener-defuser",
  "aeld",
  "remove-attr",
  "ra",
  "no-window-open-if",
  "nowoif",
]);

export interface CompiledSiteEntry {
  /** Scriptlet invocations: [name, ...args] */
  s?: string[][];
  /** CSS rules (either selector to hide or full CSS rule with { ... } for :style()) */
  c?: string[];
}

export interface CompiledWildcardEntry extends CompiledSiteEntry {
  /** Domain prefix for TLD wildcard rules like redecanais.* -> "redecanais" */
  p: string;
}

export interface CompiledSiteRulesBundle {
  exact: Record<string, CompiledSiteEntry>;
  wildcard: CompiledWildcardEntry[];
}

function splitScriptletArgs(raw: string): string[] {
  const args: string[] = [];
  let current = "";
  let inQuote: string | null = null;
  let escape = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] ?? "";
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === "\\") {
      current += ch;
      escape = true;
      continue;
    }
    if (inQuote) {
      if (ch === inQuote) {
        inQuote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
      continue;
    }
    if (ch === ",") {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim().length > 0 || args.length > 0) {
    args.push(current.trim());
  }

  return args;
}

/**
 * Converts a cosmetic selector (including uBO :style(...) syntax) into a ready-to-inject CSS rule.
 */
export function compileCosmeticSelectorToCss(rawSelector: string): string | null {
  const trimmed = rawSelector.trim();
  if (!trimmed) return null;

  // Skip unsupported procedural pseudo-classes
  if (
    trimmed.includes(":has-text(") ||
    trimmed.includes(":xpath(") ||
    trimmed.includes(":upward(") ||
    trimmed.includes(":matches-css(") ||
    trimmed.includes(":watch-attr(")
  ) {
    return null;
  }

  const styleMatch = /^(.*):style\((.+)\)$/.exec(trimmed);
  if (styleMatch) {
    const sel = styleMatch[1]?.trim();
    const decl = styleMatch[2]?.trim();
    if (!sel || !decl) return null;
    return `${sel} { ${decl} }`;
  }

  return trimmed;
}

export function expandCompiledCssRule(entry: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return "";
  if (trimmed.includes("{")) {
    return trimmed;
  }
  return `${trimmed}, ${trimmed}::backdrop { display: none !important; visibility: hidden !important; pointer-events: none !important; }`;
}

export function buildSiteRulesBundle(
  cosmeticRules: ParsedCosmeticRule[],
  scriptletRules: ParsedScriptletRule[]
): CompiledSiteRulesBundle {
  const exactMap = new Map<string, { s: Set<string>; c: Set<string> }>();
  const wildcardMap = new Map<string, { s: Set<string>; c: Set<string> }>();

  const getBucket = (domain: string) => {
    const clean = domain.trim().toLowerCase();
    if (!clean) return null;

    if (clean.endsWith(".*")) {
      const prefix = clean.slice(0, -2);
      if (!prefix || prefix.includes("*")) return null;
      let b = wildcardMap.get(prefix);
      if (!b) {
        b = { s: new Set(), c: new Set() };
        wildcardMap.set(prefix, b);
      }
      return b;
    }

    if (clean.includes("*")) return null;
    let b = exactMap.get(clean);
    if (!b) {
      b = { s: new Set(), c: new Set() };
      exactMap.set(clean, b);
    }
    return b;
  };

  for (const rule of scriptletRules) {
    if (rule.domains.length === 0) continue;
    const args = splitScriptletArgs(rule.scriptlet);
    const name = args[0]?.trim();
    if (!name || !SUPPORTED_SCRIPTLETS.has(name)) continue;

    const encoded = JSON.stringify(args);
    for (const dom of rule.domains) {
      const bucket = getBucket(dom);
      if (bucket) bucket.s.add(encoded);
    }
  }

  for (const rule of cosmeticRules) {
    if (rule.isException || rule.domains.length === 0) continue;
    const cssRule = compileCosmeticSelectorToCss(rule.selector);
    if (!cssRule) continue;

    for (const dom of rule.domains) {
      const bucket = getBucket(dom);
      if (bucket) bucket.c.add(cssRule);
    }
  }

  const exact: Record<string, CompiledSiteEntry> = {};
  for (const [dom, bucket] of exactMap.entries()) {
    const entry: CompiledSiteEntry = {};
    if (bucket.s.size > 0) {
      entry.s = Array.from(bucket.s).map((x) => JSON.parse(x) as string[]);
    }
    if (bucket.c.size > 0) {
      entry.c = Array.from(bucket.c);
    }
    if (entry.s || entry.c) {
      exact[dom] = entry;
    }
  }

  const wildcard: CompiledWildcardEntry[] = [];
  for (const [prefix, bucket] of wildcardMap.entries()) {
    const entry: CompiledWildcardEntry = { p: prefix };
    if (bucket.s.size > 0) {
      entry.s = Array.from(bucket.s).map((x) => JSON.parse(x) as string[]);
    }
    if (bucket.c.size > 0) {
      entry.c = Array.from(bucket.c);
    }
    if (entry.s || entry.c) {
      wildcard.push(entry);
    }
  }

  return { exact, wildcard };
}

export function serializeSiteRulesToJs(
  bundle: CompiledSiteRulesBundle,
  globalName = "__PB_RULES__"
): string {
  return `/* Auto-generated by @pro-blocker/compiler — do not edit manually */\nwindow.${globalName} = ${JSON.stringify(bundle)};\n`;
}
