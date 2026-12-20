export const REMOTE_QUICKFIXES_URL =
  "https://raw.githubusercontent.com/0XRYUUMA/pro-blocker/main/packages/extension/rulesets/remote-quickfixes.json";
export const BUNDLED_QUICKFIXES_PATH = "rulesets/remote-quickfixes.json";
export const REMOTE_ALARM_NAME = "pro-blocker-remote-quickfixes-sync";
export const REMOTE_SYNC_INTERVAL_MINUTES = 720;
export const REMOTE_DNR_RULE_ID_BASE = 450000;
export const MAX_REMOTE_DNR_RULES = 200;
export const REMOTE_STORAGE_KEY = "remoteQuickfixesState";

export const ALLOWED_REMOTE_SCRIPTLETS = new Set([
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

const ALLOWED_RESOURCE_TYPES = new Set([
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
]);

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const WILDCARD_PREFIX_RE = /^[a-z0-9][a-z0-9.-]*$/i;

function isAscii(str) {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function sanitizeSiteBucket(rawBucket) {
  if (!rawBucket || typeof rawBucket !== "object" || Array.isArray(rawBucket)) {
    return null;
  }
  const out = {};

  if (Array.isArray(rawBucket.s)) {
    const cleanScriptlets = [];
    for (const entry of rawBucket.s) {
      if (cleanScriptlets.length >= 100) break;
      if (!Array.isArray(entry) || entry.length === 0) continue;
      const name = typeof entry[0] === "string" ? entry[0].trim() : "";
      if (!name || !ALLOWED_REMOTE_SCRIPTLETS.has(name)) continue;
      if (!entry.every((arg) => typeof arg === "string")) continue;
      cleanScriptlets.push(entry.map((arg) => arg));
    }
    if (cleanScriptlets.length > 0) {
      out.s = cleanScriptlets;
    }
  }

  if (Array.isArray(rawBucket.c)) {
    const cleanCss = [];
    for (const rule of rawBucket.c) {
      if (cleanCss.length >= 100) break;
      if (typeof rule !== "string") continue;
      const trimmed = rule.trim();
      if (!trimmed || trimmed.length > 500) continue;
      cleanCss.push(trimmed);
    }
    if (cleanCss.length > 0) {
      out.c = cleanCss;
    }
  }

  return out.s || out.c ? out : null;
}

function sanitizeDomainArray(list, maxLen = 100) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const item of list) {
    if (out.length >= maxLen) break;
    if (typeof item !== "string") continue;
    const clean = item.trim().toLowerCase().replace(/\.+$/, "");
    if (clean && isAscii(clean) && DOMAIN_RE.test(clean)) {
      out.push(clean);
    }
  }
  return out.length > 0 ? out : null;
}

function sanitizeRemoteDnrRule(rawRule, id) {
  if (!rawRule || typeof rawRule !== "object" || Array.isArray(rawRule)) {
    return null;
  }
  const actionType = rawRule.action?.type;
  if (actionType !== "block" && actionType !== "allow") {
    return null;
  }

  const cond = rawRule.condition;
  if (!cond || typeof cond !== "object" || Array.isArray(cond)) {
    return null;
  }
  if (cond.regexFilter !== undefined) {
    return null;
  }

  const cleanCondition = {};
  if (typeof cond.urlFilter === "string") {
    const trimmedFilter = cond.urlFilter.trim();
    if (!trimmedFilter || !isAscii(trimmedFilter) || trimmedFilter.length > 512) {
      return null;
    }
    cleanCondition.urlFilter = trimmedFilter;
  }

  const reqDomains = sanitizeDomainArray(cond.requestDomains, 100);
  if (reqDomains) {
    cleanCondition.requestDomains = reqDomains;
  }

  if (!cleanCondition.urlFilter && !cleanCondition.requestDomains) {
    return null;
  }

  if (cond.domainType === "firstParty" || cond.domainType === "thirdParty") {
    cleanCondition.domainType = cond.domainType;
  }

  if (Array.isArray(cond.resourceTypes)) {
    const types = cond.resourceTypes.filter(
      (rt) => typeof rt === "string" && ALLOWED_RESOURCE_TYPES.has(rt)
    );
    if (types.length > 0) {
      cleanCondition.resourceTypes = Array.from(new Set(types));
    }
  }

  const initDomains = sanitizeDomainArray(cond.initiatorDomains, 100);
  if (initDomains) {
    cleanCondition.initiatorDomains = initDomains;
  }
  const exclInitDomains = sanitizeDomainArray(cond.excludedInitiatorDomains, 100);
  if (exclInitDomains) {
    cleanCondition.excludedInitiatorDomains = exclInitDomains;
  }
  const exclReqDomains = sanitizeDomainArray(cond.excludedRequestDomains, 100);
  if (exclReqDomains) {
    cleanCondition.excludedRequestDomains = exclReqDomains;
  }

  const rawPriority = Number(rawRule.priority);
  const priority =
    Number.isInteger(rawPriority) && rawPriority >= 1 && rawPriority <= 1000
      ? rawPriority
      : 10;

  return {
    id,
    priority,
    action: { type: actionType },
    condition: cleanCondition,
  };
}

export function validateRemoteQuickfixesPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  if (raw.schemaVersion !== 1) {
    return null;
  }

  const updatedAt =
    typeof raw.updatedAt === "string" ? raw.updatedAt.trim() : null;

  const popupDomains = [];
  if (Array.isArray(raw.popupDomains)) {
    const seen = new Set();
    for (const dom of raw.popupDomains) {
      if (popupDomains.length >= 500) break;
      if (typeof dom !== "string") continue;
      const clean = dom.trim().toLowerCase().replace(/\.+$/, "");
      if (clean && isAscii(clean) && DOMAIN_RE.test(clean) && !seen.has(clean)) {
        seen.add(clean);
        popupDomains.push(clean);
      }
    }
  }

  const exact = {};
  const wildcard = [];
  let bucketCount = 0;

  if (raw.siteRules && typeof raw.siteRules === "object" && !Array.isArray(raw.siteRules)) {
    if (
      raw.siteRules.exact &&
      typeof raw.siteRules.exact === "object" &&
      !Array.isArray(raw.siteRules.exact)
    ) {
      for (const [dom, rawBucket] of Object.entries(raw.siteRules.exact)) {
        if (bucketCount >= 200) break;
        const cleanDom = String(dom ?? "")
          .trim()
          .toLowerCase()
          .replace(/\.+$/, "");
        if (!cleanDom || !DOMAIN_RE.test(cleanDom)) continue;
        const sanitized = sanitizeSiteBucket(rawBucket);
        if (sanitized) {
          exact[cleanDom] = sanitized;
          bucketCount++;
        }
      }
    }

    if (Array.isArray(raw.siteRules.wildcard)) {
      for (const item of raw.siteRules.wildcard) {
        if (bucketCount >= 200) break;
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const prefix = typeof item.p === "string" ? item.p.trim().toLowerCase() : "";
        if (!prefix || !WILDCARD_PREFIX_RE.test(prefix)) continue;
        const sanitized = sanitizeSiteBucket(item);
        if (sanitized) {
          wildcard.push({ p: prefix, ...sanitized });
          bucketCount++;
        }
      }
    }
  }

  const dnrRules = [];
  if (Array.isArray(raw.dnrRules)) {
    for (const rule of raw.dnrRules) {
      if (dnrRules.length >= MAX_REMOTE_DNR_RULES) break;
      const sanitized = sanitizeRemoteDnrRule(
        rule,
        REMOTE_DNR_RULE_ID_BASE + dnrRules.length + 1
      );
      if (sanitized) {
        dnrRules.push(sanitized);
      }
    }
  }

  return {
    schemaVersion: 1,
    updatedAt,
    popupDomains,
    siteRules: { exact, wildcard },
    dnrRules,
  };
}

export function buildRemoteDnrRules(payload) {
  if (!payload || !Array.isArray(payload.dnrRules)) return [];
  return payload.dnrRules.slice(0, MAX_REMOTE_DNR_RULES).map((rule, idx) => ({
    ...rule,
    id: REMOTE_DNR_RULE_ID_BASE + idx + 1,
  }));
}

export function matchRemoteSiteRules(payload, rawHostname) {
  const s = [];
  const c = [];
  const hostname = String(rawHostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!hostname || !payload?.siteRules) {
    return { s, c };
  }

  const exactMap = payload.siteRules.exact ?? {};
  const parts = hostname.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const candidate = parts.slice(i).join(".");
    const hit = exactMap[candidate];
    if (hit) {
      if (Array.isArray(hit.s)) s.push(...hit.s);
      if (Array.isArray(hit.c)) c.push(...hit.c);
    }
  }

  const hostWithoutWww = hostname.replace(/^www\d*\./, "");
  for (const wc of payload.siteRules.wildcard ?? []) {
    if (
      hostWithoutWww === wc.p ||
      hostWithoutWww.startsWith(`${wc.p}.`) ||
      hostWithoutWww.startsWith(wc.p)
    ) {
      if (Array.isArray(wc.s)) s.push(...wc.s);
      if (Array.isArray(wc.c)) c.push(...wc.c);
    }
  }

  return { s, c };
}

function summarizeRemoteState(state) {
  const payload = state?.payload ?? null;
  return {
    lastCheckedAt: state?.lastCheckedAt ?? null,
    lastUpdatedAt: state?.lastUpdatedAt ?? payload?.updatedAt ?? null,
    lastError: state?.lastError ?? null,
    remoteError: state?.remoteError ?? null,
    source: state?.source ?? null,
    counts: {
      popupDomains: payload?.popupDomains?.length ?? 0,
      exactSites: payload?.siteRules?.exact
        ? Object.keys(payload.siteRules.exact).length
        : 0,
      wildcardSites: payload?.siteRules?.wildcard?.length ?? 0,
      dnrRules: payload?.dnrRules?.length ?? 0,
    },
  };
}

export async function getRemoteQuickfixesState() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return summarizeRemoteState(null);
  }
  const data = await chrome.storage.local.get(REMOTE_STORAGE_KEY);
  return summarizeRemoteState(data[REMOTE_STORAGE_KEY] ?? null);
}

async function loadRawRemoteState() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return null;
  }
  const data = await chrome.storage.local.get(REMOTE_STORAGE_KEY);
  return data[REMOTE_STORAGE_KEY] ?? null;
}

export async function getCachedRemoteDnrRules() {
  const raw = await loadRawRemoteState();
  return buildRemoteDnrRules(raw?.payload ?? null);
}

export async function getCachedRemotePopupDomains() {
  const raw = await loadRawRemoteState();
  return new Set(raw?.payload?.popupDomains ?? []);
}

export async function getRemoteSiteRulesForDomain(domain) {
  const raw = await loadRawRemoteState();
  return matchRemoteSiteRules(raw?.payload ?? null, domain);
}

export function getAllRemoteRuleIds() {
  const ids = [];
  for (let i = 1; i <= MAX_REMOTE_DNR_RULES; i++) {
    ids.push(REMOTE_DNR_RULE_ID_BASE + i);
  }
  return ids;
}

async function loadBundledQuickfixesPayload() {
  if (typeof chrome === "undefined" || !chrome.runtime?.getURL) {
    return null;
  }
  const url = chrome.runtime.getURL(BUNDLED_QUICKFIXES_PATH);
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} (local)`);
  }
  const parsedJson = await resp.json();
  return validateRemoteQuickfixesPayload(parsedJson);
}

export async function syncRemoteQuickfixes({ force = false } = {}) {
  const existing = await loadRawRemoteState();
  const now = Date.now();
  const headers = { Accept: "application/json" };
  if (!force && existing?.etag) {
    headers["If-None-Match"] = existing.etag;
  }

  let remoteError = null;
  try {
    const resp = await fetch(REMOTE_QUICKFIXES_URL, {
      method: "GET",
      headers,
      cache: "no-store",
    });

    if (resp.status === 304 && existing?.payload) {
      const nextState = {
        ...existing,
        lastCheckedAt: now,
        lastError: null,
        remoteError: null,
        source: existing.source ?? "remote",
      };
      await chrome.storage.local.set({ [REMOTE_STORAGE_KEY]: nextState });
      return summarizeRemoteState(nextState);
    }

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const parsedJson = await resp.json();
    const validated = validateRemoteQuickfixesPayload(parsedJson);
    if (!validated) {
      throw new Error("Payload remoto inválido.");
    }

    const nextRules = buildRemoteDnrRules(validated);
    if (chrome.declarativeNetRequest?.updateDynamicRules) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: getAllRemoteRuleIds(),
        addRules: nextRules,
      });
    }

    const nextState = {
      etag: resp.headers.get("etag") || existing?.etag || null,
      lastCheckedAt: now,
      lastUpdatedAt: now,
      lastError: null,
      remoteError: null,
      source: "remote",
      payload: validated,
    };
    await chrome.storage.local.set({ [REMOTE_STORAGE_KEY]: nextState });
    return summarizeRemoteState(nextState);
  } catch (err) {
    remoteError = err?.message ?? String(err);
  }

  try {
    const bundledValidated = await loadBundledQuickfixesPayload();
    if (bundledValidated) {
      const nextRules = buildRemoteDnrRules(bundledValidated);
      if (chrome.declarativeNetRequest?.updateDynamicRules) {
        await chrome.declarativeNetRequest.updateDynamicRules({
          removeRuleIds: getAllRemoteRuleIds(),
          addRules: nextRules,
        });
      }

      const nextState = {
        etag: existing?.etag ?? null,
        lastCheckedAt: now,
        lastUpdatedAt: now,
        lastError: null,
        remoteError,
        source: "bundled",
        payload: bundledValidated,
      };
      await chrome.storage.local.set({ [REMOTE_STORAGE_KEY]: nextState });
      return summarizeRemoteState(nextState);
    }
  } catch {
    // Fall through to report remoteError below
  }

  const nextState = {
    ...(existing ?? {}),
    lastCheckedAt: now,
    lastError: remoteError,
    remoteError,
  };
  if (chrome.storage?.local) {
    await chrome.storage.local.set({ [REMOTE_STORAGE_KEY]: nextState });
  }
  return summarizeRemoteState(nextState);
}
