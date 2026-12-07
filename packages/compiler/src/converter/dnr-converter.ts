import {
  DNR_PRIORITIES,
  type DnrRule,
  type ParsedNetworkRule,
  type ResourceType,
  type RuleAction,
  type RuleCondition,
} from "../types/dnr.js";

const RESOURCE_TYPE_ALIASES: Record<string, ResourceType> = {
  script: "script",
  image: "image",
  stylesheet: "stylesheet",
  css: "stylesheet",
  xmlhttprequest: "xmlhttprequest",
  xhr: "xmlhttprequest",
  subdocument: "sub_frame",
  frame: "sub_frame",
  document: "main_frame",
  doc: "main_frame",
  font: "font",
  media: "media",
  websocket: "websocket",
  ping: "ping",
  beacon: "ping",
  object: "object",
  other: "other",
  csp_report: "csp_report",
};

const REDIRECT_STUBS: Record<string, string> = {
  noopjs: "/resources/noop.js",
  "noop.js": "/resources/noop.js",
  "googlesyndication_adsbygoogle.js": "/resources/noop.js",
  "googletagmanager_gtm.js": "/resources/noop.js",
  "popads.net.js": "/resources/noop.js",
  nooptext: "/resources/noop.txt",
  "noop.txt": "/resources/noop.txt",
  noopjson: "/resources/noop.txt",
  noophtml: "/resources/noop.html",
  "noop.html": "/resources/noop.html",
  noopframe: "/resources/noop.html",
  "1x1-transparent.gif": "/resources/1x1.gif",
  "1x1.gif": "/resources/1x1.gif",
  "2x2.png": "/resources/1x1.gif",
  "google-ima.js": "/resources/google-ima.js",
  "fuckadblock.js-3.2.0": "/resources/fuckadblock.js",
  "fuckadblock.js": "/resources/fuckadblock.js",
  "noopmp3-0.1s": "/resources/noop.mp3",
  "noop-0.1s.mp3": "/resources/noop.mp3",
};

const UNSUPPORTED_MODIFIERS = new Set([
  "badfilter",
  "csp",
  "popup",
  "popunder",
  "generichide",
  "ghide",
  "elemhide",
  "ehide",
  "specifichide",
  "shide",
  "cname",
  "replace",
  "denyallow",
]);

export type ConversionResult =
  | { ok: true; rule: DnrRule }
  | { ok: false; reason: string };

function isPureAscii(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function parseDomainOption(value: string): {
  initiatorDomains: string[];
  excludedInitiatorDomains: string[];
} {
  const initiatorDomains: string[] = [];
  const excludedInitiatorDomains: string[] = [];

  for (const rawDomain of value.split("|")) {
    const clean = rawDomain.trim().toLowerCase();
    if (!clean) continue;
    if (clean.startsWith("~")) {
      const stripped = clean.slice(1);
      if (stripped && isPureAscii(stripped)) {
        excludedInitiatorDomains.push(stripped);
      }
    } else if (isPureAscii(clean)) {
      initiatorDomains.push(clean);
    }
  }

  return { initiatorDomains, excludedInitiatorDomains };
}

export function convertNetworkRuleToDnr(
  parsed: ParsedNetworkRule,
  nextId: number
): ConversionResult {
  const condition: RuleCondition = {};
  const includeTypes = new Set<ResourceType>();
  const excludeTypes = new Set<ResourceType>();

  let isImportant = false;
  let removeParams: string[] | null = null;
  let redirectStubPath: string | null = null;

  for (const [rawKey, rawVal] of Object.entries(parsed.options)) {
    const key = rawKey.toLowerCase();

    if (UNSUPPORTED_MODIFIERS.has(key)) {
      return { ok: false, reason: `unsupported_modifier:${key}` };
    }

    if (key === "third-party" || key === "3p") {
      condition.domainType = "thirdParty";
      continue;
    }

    if (key === "~third-party" || key === "first-party" || key === "1p") {
      condition.domainType = "firstParty";
      continue;
    }

    if (key === "match-case") {
      condition.isUrlFilterCaseSensitive = true;
      continue;
    }

    if (key === "important") {
      isImportant = true;
      continue;
    }

    if (key === "domain" || key === "from") {
      if (typeof rawVal !== "string" || !rawVal) {
        return { ok: false, reason: "invalid_domain_option" };
      }
      const { initiatorDomains, excludedInitiatorDomains } =
        parseDomainOption(rawVal);
      if (initiatorDomains.length > 0) {
        condition.initiatorDomains = initiatorDomains;
      }
      if (excludedInitiatorDomains.length > 0) {
        condition.excludedInitiatorDomains = excludedInitiatorDomains;
      }
      continue;
    }

    if (key === "removeparam") {
      if (typeof rawVal !== "string" || !rawVal || rawVal.startsWith("/")) {
        return { ok: false, reason: "unsupported_removeparam_regex" };
      }
      const params = rawVal
        .split("|")
        .map((p) => p.trim())
        .filter((p) => p.length > 0 && !p.startsWith("~"));
      if (params.length === 0) {
        return { ok: false, reason: "empty_removeparam" };
      }
      removeParams = params;
      continue;
    }

    if (key === "redirect" || key === "redirect-rule") {
      if (typeof rawVal !== "string") {
        return { ok: false, reason: "invalid_redirect_option" };
      }
      const normalizedStubKey = rawVal.replace(/:\d+$/, "").toLowerCase();
      const stub = REDIRECT_STUBS[normalizedStubKey];
      if (!stub) {
        return { ok: false, reason: `unknown_redirect_stub:${rawVal}` };
      }
      redirectStubPath = stub;
      continue;
    }

    if (key.startsWith("~")) {
      const mapped = RESOURCE_TYPE_ALIASES[key.slice(1)];
      if (mapped) {
        excludeTypes.add(mapped);
        continue;
      }
      return { ok: false, reason: `unknown_modifier:${key}` };
    }

    const mapped = RESOURCE_TYPE_ALIASES[key];
    if (mapped) {
      includeTypes.add(mapped);
      continue;
    }

    return { ok: false, reason: `unknown_modifier:${key}` };
  }

  // Chromium DNR forbids setting both resourceTypes and excludedResourceTypes
  if (includeTypes.size > 0 && excludeTypes.size > 0) {
    for (const ex of excludeTypes) {
      includeTypes.delete(ex);
    }
    if (includeTypes.size === 0) {
      return { ok: false, reason: "conflicting_resource_types" };
    }
    condition.resourceTypes = Array.from(includeTypes).sort();
  } else if (includeTypes.size > 0) {
    condition.resourceTypes = Array.from(includeTypes).sort();
  } else if (excludeTypes.size > 0) {
    condition.excludedResourceTypes = Array.from(excludeTypes).sort();
  }

  // Pattern handling
  const pattern = parsed.pattern.trim();
  if (parsed.isRegex) {
    if (!pattern) {
      return { ok: false, reason: "empty_regex" };
    }
    condition.regexFilter = pattern;
  } else if (pattern.length > 0) {
    if (!isPureAscii(pattern)) {
      return { ok: false, reason: "non_ascii_url_filter" };
    }
    condition.urlFilter = pattern;
  } else if (!removeParams) {
    return { ok: false, reason: "empty_pattern" };
  }

  // Build action + deterministic priority
  let action: RuleAction;
  let priority: number = DNR_PRIORITIES.GENERIC_BLOCK;

  if (parsed.isException) {
    action = { type: "allow" };
    priority = DNR_PRIORITIES.LIST_ALLOW;
  } else if (removeParams) {
    action = {
      type: "redirect",
      redirect: {
        transform: {
          queryTransform: { removeParams },
        },
      },
    };
    priority = DNR_PRIORITIES.TRANSFORM_OR_REDIRECT;
    if (!condition.resourceTypes && !condition.excludedResourceTypes) {
      condition.resourceTypes = ["main_frame", "sub_frame", "xmlhttprequest"];
    }
  } else if (redirectStubPath) {
    action = {
      type: "redirect",
      redirect: {
        extensionPath: redirectStubPath,
      },
    };
    priority = DNR_PRIORITIES.TRANSFORM_OR_REDIRECT;
  } else {
    action = { type: "block" };
    const isSpecific =
      Boolean(condition.initiatorDomains?.length) ||
      Boolean(condition.resourceTypes?.length) ||
      Boolean(condition.domainType);
    priority = isImportant
      ? DNR_PRIORITIES.IMPORTANT_BLOCK
      : isSpecific
      ? DNR_PRIORITIES.SPECIFIC_BLOCK
      : DNR_PRIORITIES.GENERIC_BLOCK;
  }

  return {
    ok: true,
    rule: {
      id: nextId,
      priority,
      action,
      condition,
    },
  };
}

export function getRuleDeduplicationKey(rule: DnrRule): string {
  return JSON.stringify({
    priority: rule.priority,
    action: rule.action,
    condition: rule.condition,
  });
}
