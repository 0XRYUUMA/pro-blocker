import { detectDefaultProfile, getProfileCapabilities } from "./site-profiles.js";
import {
  DEFAULT_PRIVACY_SHIELD,
  HARDENING_RULE_IDS,
  applyBrowserPrivacySettings,
  buildHardeningDnrRules,
} from "./privacy-controller.js";
import { getCachedRemoteDnrRules } from "./remote-updater.js";

export const RULESET_CATALOG = [
  {
    id: "ruleset_ads",
    name: "Anúncios",
    subtitle: "EasyList",
    defaultEnabled: true,
  },
  {
    id: "ruleset_privacy",
    name: "Privacidade & Trackers",
    subtitle: "EasyPrivacy + removeparam",
    defaultEnabled: true,
  },
  {
    id: "ruleset_ptbr",
    name: "Regional PT-BR",
    subtitle: "EasyList Portuguese",
    defaultEnabled: true,
  },
  {
    id: "ruleset_popups",
    name: "Pop-ups & Agressivos",
    subtitle: "uBlock Filters",
    defaultEnabled: true,
  },
  {
    id: "ruleset_quickfixes",
    name: "Quick Fixes & Anti-Adblock",
    subtitle: "Scriptlets + Defusers",
    defaultEnabled: true,
  },
  {
    id: "ruleset_cookies",
    name: "Banners de Cookies / LGPD",
    subtitle: "CMPs & avisos de consentimento",
    defaultEnabled: true,
  },
  {
    id: "ruleset_telemetry",
    name: "Telemetria & Gravação de Tela",
    subtitle: "Hotjar, Clarity, FullStory, Mixpanel",
    defaultEnabled: true,
  },
];

const WHITELIST_RULE_ID_BASE = 100000;
const SESSION_RULE_ID_BASE = 200000;
const CUSTOM_NET_RULE_ID_BASE = 300000;
const PRIVACY_RULE_ID_BASE = 400000;
const PRIVACY_RULE_IDS = [400001, 400002, 400003, 400004, 400005, 400006];

const CUSTOM_BLOCK_PRIORITY = 100;
const CUSTOM_ALLOW_PRIORITY = 150;
const SITE_WHITELIST_PRIORITY = 1000;
const PRIVACY_ENHANCEMENT_PRIORITY = 20;

const STORAGE_KEYS = {
  WHITELIST: "whitelistedDomains",
  RULESETS: "enabledRulesets",
  SESSION_PAUSED: "sessionPausedDomains",
  COSMETIC_RULES: "customCosmeticRules",
  CUSTOM_NET_RULES: "customNetworkRules",
  ANTI_POPUNDER_DISABLED: "antiPopunderDisabledDomains",
  TWITCH_GUARD: "twitchGuardEnabled",
  YOUTUBE_GUARD: "youtubeGuardEnabled",
  PRIVACY_ENHANCEMENTS: "privacyEnhancementsEnabled",
  AUTO_CLEAN_COPY: "autoCleanCopyEnabled",
  SITE_OVERRIDES: "siteOverrides",
  PRIVACY_SHIELD: "privacyShieldSettings",
};

export function extractHostname(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function deterministicRuleId(key, base) {
  let hash = 5381;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) + hash + key.charCodeAt(i)) >>> 0;
  }
  return base + (hash % 90000) + 1;
}

function buildAllowAllRule(id, domain) {
  return {
    id,
    priority: SITE_WHITELIST_PRIORITY,
    action: { type: "allowAllRequests" },
    condition: {
      urlFilter: `||${domain}^`,
      resourceTypes: ["main_frame"],
    },
  };
}

export function buildPrivacyEnhancementRules() {
  return [
    {
      id: PRIVACY_RULE_ID_BASE + 1,
      priority: PRIVACY_ENHANCEMENT_PRIORITY,
      action: { type: "block" },
      condition: {
        domainType: "thirdParty",
        resourceTypes: ["ping"],
      },
    },
    {
      id: PRIVACY_RULE_ID_BASE + 2,
      priority: PRIVACY_ENHANCEMENT_PRIORITY,
      action: {
        type: "redirect",
        redirect: {
          transform: {
            queryTransform: {
              removeParams: ["si", "pp"],
            },
          },
        },
      },
      condition: {
        requestDomains: [
          "youtube.com",
          "youtu.be",
          "m.youtube.com",
          "music.youtube.com",
        ],
        resourceTypes: ["main_frame"],
      },
    },
    {
      id: PRIVACY_RULE_ID_BASE + 3,
      priority: PRIVACY_ENHANCEMENT_PRIORITY,
      action: {
        type: "redirect",
        redirect: {
          transform: {
            queryTransform: {
              removeParams: ["si", "nd"],
            },
          },
        },
      },
      condition: {
        requestDomains: ["open.spotify.com"],
        resourceTypes: ["main_frame"],
      },
    },
    {
      id: PRIVACY_RULE_ID_BASE + 4,
      priority: PRIVACY_ENHANCEMENT_PRIORITY,
      action: {
        type: "redirect",
        redirect: {
          transform: {
            queryTransform: {
              removeParams: ["igsh", "igshid"],
            },
          },
        },
      },
      condition: {
        requestDomains: ["instagram.com", "www.instagram.com"],
        resourceTypes: ["main_frame"],
      },
    },
    {
      id: PRIVACY_RULE_ID_BASE + 5,
      priority: PRIVACY_ENHANCEMENT_PRIORITY,
      action: {
        type: "redirect",
        redirect: {
          transform: {
            queryTransform: {
              removeParams: ["s", "t"],
            },
          },
        },
      },
      condition: {
        requestDomains: ["x.com", "twitter.com", "mobile.twitter.com"],
        resourceTypes: ["main_frame"],
      },
    },
    {
      id: PRIVACY_RULE_ID_BASE + 6,
      priority: PRIVACY_ENHANCEMENT_PRIORITY,
      action: {
        type: "redirect",
        redirect: {
          transform: {
            queryTransform: {
              removeParams: [
                "utm_source",
                "utm_medium",
                "utm_campaign",
                "utm_term",
                "utm_content",
                "fbclid",
                "gclid",
                "msclkid",
              ],
            },
          },
        },
      },
      condition: {
        resourceTypes: ["main_frame"],
      },
    },
  ];
}

export function normalizeCustomNetworkRule(rawInput) {
  const trimmed = String(rawInput ?? "").trim();
  if (!trimmed) throw new Error("Regra vazia.");

  const isAllow = trimmed.startsWith("@@");
  let body = isAllow ? trimmed.slice(2).trim() : trimmed;
  if (!body) throw new Error("Padrão de URL inválido.");

  // If user typed a bare domain like "ads.example.com", wrap as ||ads.example.com^
  if (!body.includes("/") && !body.startsWith("||") && !body.startsWith("|")) {
    body = `||${body.replace(/^\.+|\.+$/g, "")}^`;
  }

  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) {
      throw new Error("A regra deve conter apenas caracteres ASCII.");
    }
  }

  const normalizedRaw = isAllow ? `@@${body}` : body;
  return {
    raw: normalizedRaw,
    isAllow,
    urlFilter: body,
  };
}

function buildCustomNetworkDnrRule(entry) {
  return {
    id: entry.id,
    priority: entry.isAllow ? CUSTOM_ALLOW_PRIORITY : CUSTOM_BLOCK_PRIORITY,
    action: { type: entry.isAllow ? "allow" : "block" },
    condition: {
      urlFilter: entry.urlFilter,
    },
  };
}

export async function getStoredWhitelist() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.WHITELIST);
  return data[STORAGE_KEYS.WHITELIST] ?? {};
}

export async function getSessionPaused() {
  const data = await chrome.storage.session.get(STORAGE_KEYS.SESSION_PAUSED);
  return data[STORAGE_KEYS.SESSION_PAUSED] ?? {};
}

export async function getCosmeticRulesMap() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.COSMETIC_RULES);
  return data[STORAGE_KEYS.COSMETIC_RULES] ?? {};
}

export async function getCustomNetworkRules() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.CUSTOM_NET_RULES);
  return Array.isArray(data[STORAGE_KEYS.CUSTOM_NET_RULES])
    ? data[STORAGE_KEYS.CUSTOM_NET_RULES]
    : [];
}

export async function getTwitchGuardEnabled() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.TWITCH_GUARD);
  return data[STORAGE_KEYS.TWITCH_GUARD] !== false;
}

export async function setTwitchGuardEnabled(enabled) {
  await chrome.storage.local.set({ [STORAGE_KEYS.TWITCH_GUARD]: Boolean(enabled) });
  return { twitchGuardEnabled: Boolean(enabled) };
}

export async function getYoutubeGuardEnabled() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.YOUTUBE_GUARD);
  return data[STORAGE_KEYS.YOUTUBE_GUARD] !== false;
}

export async function setYoutubeGuardEnabled(enabled) {
  await chrome.storage.local.set({ [STORAGE_KEYS.YOUTUBE_GUARD]: Boolean(enabled) });
  return { youtubeGuardEnabled: Boolean(enabled) };
}

export async function getPrivacyEnhancementsEnabled() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PRIVACY_ENHANCEMENTS);
  return data[STORAGE_KEYS.PRIVACY_ENHANCEMENTS] !== false;
}

export async function setPrivacyEnhancementsEnabled(enabled) {
  const next = Boolean(enabled);
  await chrome.storage.local.set({ [STORAGE_KEYS.PRIVACY_ENHANCEMENTS]: next });
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: PRIVACY_RULE_IDS,
    addRules: next ? buildPrivacyEnhancementRules() : [],
  });
  return { privacyEnhancementsEnabled: next };
}

export async function getAutoCleanCopyEnabled() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.AUTO_CLEAN_COPY);
  return data[STORAGE_KEYS.AUTO_CLEAN_COPY] !== false;
}

export async function setAutoCleanCopyEnabled(enabled) {
  await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_CLEAN_COPY]: Boolean(enabled) });
  return { autoCleanCopyEnabled: Boolean(enabled) };
}

export async function getPrivacyShieldSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PRIVACY_SHIELD);
  const stored = data[STORAGE_KEYS.PRIVACY_SHIELD];
  return {
    ...DEFAULT_PRIVACY_SHIELD,
    ...(stored && typeof stored === "object" ? stored : {}),
  };
}

export async function updatePrivacyShieldSettings(patch) {
  const current = await getPrivacyShieldSettings();
  const next = { ...current };
  if (patch && typeof patch === "object") {
    for (const key of Object.keys(DEFAULT_PRIVACY_SHIELD)) {
      if (typeof patch[key] === "boolean") {
        next[key] = patch[key];
      }
    }
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.PRIVACY_SHIELD]: next });
  await applyBrowserPrivacySettings(next);
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: HARDENING_RULE_IDS,
    addRules: buildHardeningDnrRules(next),
  });
  return next;
}

export async function getAntiPopunderDisabledMap() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ANTI_POPUNDER_DISABLED);
  return data[STORAGE_KEYS.ANTI_POPUNDER_DISABLED] ?? {};
}

export async function getSiteOverridesMap() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SITE_OVERRIDES);
  return data[STORAGE_KEYS.SITE_OVERRIDES] ?? {};
}

export async function setSiteOverride(domain, patch) {
  const cleanDomain = String(domain ?? "").trim().toLowerCase();
  if (!cleanDomain) throw new Error("Domínio inválido.");

  const map = await getSiteOverridesMap();
  const current = map[cleanDomain] && typeof map[cleanDomain] === "object" ? map[cleanDomain] : {};
  const next = { ...current };

  if (patch && typeof patch === "object") {
    if (patch.profile === "safe" || patch.profile === "balanced" || patch.profile === "strict") {
      next.profile = patch.profile;
    } else if (patch.profile === null) {
      delete next.profile;
    }

    for (const flag of ["disableScriptlets", "disableCosmetics", "disableAntiPopunder"]) {
      if (typeof patch[flag] === "boolean") {
        if (patch[flag]) next[flag] = true;
        else delete next[flag];
      }
    }
  }

  if (Object.keys(next).length === 0) {
    delete map[cleanDomain];
  } else {
    map[cleanDomain] = next;
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.SITE_OVERRIDES]: map });
  return map[cleanDomain] ?? null;
}

export async function clearSiteOverride(domain) {
  const cleanDomain = String(domain ?? "").trim().toLowerCase();
  if (!cleanDomain) return null;
  const map = await getSiteOverridesMap();
  delete map[cleanDomain];
  await chrome.storage.local.set({ [STORAGE_KEYS.SITE_OVERRIDES]: map });
  return null;
}

export function resolveEffectiveSiteConfig(domain, context) {
  const cleanDomain = String(domain ?? "").trim().toLowerCase();
  const detected = detectDefaultProfile(cleanDomain);
  const override = cleanDomain ? context.siteOverrides?.[cleanDomain] ?? null : null;
  const effectiveProfile = override?.profile ?? detected.profile;
  const caps = getProfileCapabilities(effectiveProfile);

  const isWhitelisted = Boolean(cleanDomain && context.whitelist?.[cleanDomain]);
  const isSessionPaused = Boolean(cleanDomain && context.sessionPaused?.[cleanDomain]);
  const isPaused = isWhitelisted || isSessionPaused;

  const antiPopDisabledByDomain = Boolean(
    cleanDomain && context.antiPopunderDisabled?.[cleanDomain]
  );

  return {
    isWhitelisted,
    isSessionPaused,
    isPaused,
    defaultProfile: detected.profile,
    profileReason: detected.reason,
    effectiveProfile,
    isProfileOverridden: Boolean(override?.profile),
    siteOverride: override,
    scriptletsEnabled: !isPaused && caps.scriptlets && !override?.disableScriptlets,
    cosmeticsEnabled: !isPaused && caps.cosmetics && !override?.disableCosmetics,
    antiPopunderEnabled:
      !isPaused &&
      caps.antiPopunder &&
      !antiPopDisabledByDomain &&
      !override?.disableAntiPopunder,
    overlaySweeperEnabled:
      !isPaused &&
      caps.overlaySweeper &&
      !antiPopDisabledByDomain &&
      !override?.disableAntiPopunder &&
      !override?.disableCosmetics,
    cookieBannerHide: !isPaused && caps.cookieBannerHide && !override?.disableCosmetics,
  };
}

export async function addCustomNetworkRule(rawInput) {
  const parsed = normalizeCustomNetworkRule(rawInput);
  const existing = await getCustomNetworkRules();

  if (existing.some((r) => r.raw === parsed.raw)) {
    return existing;
  }

  const id = deterministicRuleId(parsed.raw, CUSTOM_NET_RULE_ID_BASE);
  const entry = {
    id,
    raw: parsed.raw,
    isAllow: parsed.isAllow,
    urlFilter: parsed.urlFilter,
    createdAt: Date.now(),
  };

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [id],
    addRules: [buildCustomNetworkDnrRule(entry)],
  });

  const next = [entry, ...existing];
  await chrome.storage.local.set({ [STORAGE_KEYS.CUSTOM_NET_RULES]: next });
  return next;
}

export async function removeCustomNetworkRule(ruleId) {
  const id = Number(ruleId);
  const existing = await getCustomNetworkRules();
  const next = existing.filter((r) => r.id !== id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [id],
  });
  await chrome.storage.local.set({ [STORAGE_KEYS.CUSTOM_NET_RULES]: next });
  return next;
}

export async function addCosmeticRule(domain, selector) {
  const cleanDomain = domain.trim().toLowerCase();
  const cleanSelector = selector.trim();
  if (!cleanDomain || !cleanSelector) return [];
  const map = await getCosmeticRulesMap();
  const list = Array.isArray(map[cleanDomain]) ? map[cleanDomain] : [];
  if (!list.includes(cleanSelector)) {
    list.push(cleanSelector);
    map[cleanDomain] = list;
    await chrome.storage.local.set({ [STORAGE_KEYS.COSMETIC_RULES]: map });
  }
  return list;
}

export async function removeCosmeticRule(domain, selector) {
  const cleanDomain = domain.trim().toLowerCase();
  const map = await getCosmeticRulesMap();
  const list = Array.isArray(map[cleanDomain]) ? map[cleanDomain] : [];
  const next = list.filter((s) => s !== selector);
  if (next.length === 0) {
    delete map[cleanDomain];
  } else {
    map[cleanDomain] = next;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.COSMETIC_RULES]: map });
  return map;
}

export async function clearCosmeticRules(domain) {
  const cleanDomain = domain.toLowerCase();
  const map = await getCosmeticRulesMap();
  delete map[cleanDomain];
  await chrome.storage.local.set({ [STORAGE_KEYS.COSMETIC_RULES]: map });
  return [];
}

export async function setAntiPopunderForDomain(domain, enabled) {
  const cleanDomain = domain.toLowerCase();
  const disabledMap = await getAntiPopunderDisabledMap();
  if (enabled) {
    delete disabledMap[cleanDomain];
  } else {
    disabledMap[cleanDomain] = true;
  }
  await chrome.storage.local.set({
    [STORAGE_KEYS.ANTI_POPUNDER_DISABLED]: disabledMap,
  });
  return { antiPopunderEnabled: enabled };
}

export async function getEnabledRulesetsMap() {
  const activeIds = new Set(
    await chrome.declarativeNetRequest.getEnabledRulesets()
  );
  const result = {};
  for (const rs of RULESET_CATALOG) {
    result[rs.id] = activeIds.has(rs.id);
  }
  return result;
}

export async function syncStateOnStartup() {
  await chrome.declarativeNetRequest.setExtensionActionOptions({
    displayActionCountAsBadgeText: true,
  });

  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.RULESETS,
    STORAGE_KEYS.WHITELIST,
    STORAGE_KEYS.CUSTOM_NET_RULES,
    STORAGE_KEYS.PRIVACY_ENHANCEMENTS,
    STORAGE_KEYS.PRIVACY_SHIELD,
  ]);

  if (stored[STORAGE_KEYS.RULESETS]) {
    const savedMap = stored[STORAGE_KEYS.RULESETS];
    const enableRulesetIds = [];
    const disableRulesetIds = [];
    for (const rs of RULESET_CATALOG) {
      if (savedMap[rs.id] === false) {
        disableRulesetIds.push(rs.id);
      } else {
        enableRulesetIds.push(rs.id);
      }
    }
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds,
      disableRulesetIds,
    });
  }

  const whitelist = stored[STORAGE_KEYS.WHITELIST] ?? {};
  const customNetRules = Array.isArray(stored[STORAGE_KEYS.CUSTOM_NET_RULES])
    ? stored[STORAGE_KEYS.CUSTOM_NET_RULES]
    : [];
  const privacyEnhancementsEnabled =
    stored[STORAGE_KEYS.PRIVACY_ENHANCEMENTS] !== false;
  const privacyShield = {
    ...DEFAULT_PRIVACY_SHIELD,
    ...(stored[STORAGE_KEYS.PRIVACY_SHIELD] &&
    typeof stored[STORAGE_KEYS.PRIVACY_SHIELD] === "object"
      ? stored[STORAGE_KEYS.PRIVACY_SHIELD]
      : {}),
  };

  await applyBrowserPrivacySettings(privacyShield);

  const existingDynamic = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existingDynamic.map((r) => r.id);

  const remoteDnrRules = await getCachedRemoteDnrRules();

  const addRules = [
    ...Object.entries(whitelist).map(([domain, ruleId]) =>
      buildAllowAllRule(Number(ruleId), domain)
    ),
    ...customNetRules.map((entry) => buildCustomNetworkDnrRule(entry)),
    ...(privacyEnhancementsEnabled ? buildPrivacyEnhancementRules() : []),
    ...buildHardeningDnrRules(privacyShield),
    ...remoteDnrRules,
  ];

  if (removeRuleIds.length > 0 || addRules.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds,
      addRules,
    });
  }
}

export async function setSiteWhitelist(domain, allow) {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain) throw new Error("Domínio inválido.");
  const whitelist = await getStoredWhitelist();
  const ruleId =
    whitelist[cleanDomain] ?? deterministicRuleId(cleanDomain, WHITELIST_RULE_ID_BASE);

  if (allow) {
    whitelist[cleanDomain] = ruleId;
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ruleId],
      addRules: [buildAllowAllRule(ruleId, cleanDomain)],
    });
  } else {
    delete whitelist[cleanDomain];
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ruleId],
    });
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.WHITELIST]: whitelist });
  return { whitelisted: allow, whitelistCount: Object.keys(whitelist).length };
}

export async function setSessionPause(domain, paused) {
  const cleanDomain = domain.toLowerCase();
  const sessionMap = await getSessionPaused();
  const ruleId =
    sessionMap[cleanDomain] ?? deterministicRuleId(cleanDomain, SESSION_RULE_ID_BASE);

  if (paused) {
    sessionMap[cleanDomain] = ruleId;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [buildAllowAllRule(ruleId, cleanDomain)],
    });
  } else {
    delete sessionMap[cleanDomain];
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
    });
  }

  await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_PAUSED]: sessionMap });
  return { sessionPaused: paused };
}

export async function setRulesetEnabled(rulesetId, enabled) {
  const valid = RULESET_CATALOG.some((r) => r.id === rulesetId);
  if (!valid) {
    throw new Error(`Ruleset desconhecido: ${rulesetId}`);
  }

  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: enabled ? [rulesetId] : [],
    disableRulesetIds: enabled ? [] : [rulesetId],
  });

  const currentMap = await getEnabledRulesetsMap();
  await chrome.storage.local.set({ [STORAGE_KEYS.RULESETS]: currentMap });
  return currentMap;
}

export async function exportFullBackup() {
  const [
    whitelistedDomains,
    customCosmeticRules,
    customNetworkRules,
    enabledRulesets,
    antiPopunderDisabledDomains,
    twitchGuardEnabled,
    youtubeGuardEnabled,
    privacyEnhancementsEnabled,
    autoCleanCopyEnabled,
    siteOverrides,
    privacyShieldSettings,
  ] = await Promise.all([
    getStoredWhitelist(),
    getCosmeticRulesMap(),
    getCustomNetworkRules(),
    getEnabledRulesetsMap(),
    getAntiPopunderDisabledMap(),
    getTwitchGuardEnabled(),
    getYoutubeGuardEnabled(),
    getPrivacyEnhancementsEnabled(),
    getAutoCleanCopyEnabled(),
    getSiteOverridesMap(),
    getPrivacyShieldSettings(),
  ]);

  return {
    app: "Pro Blocker",
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    data: {
      whitelistedDomains,
      customCosmeticRules,
      customNetworkRules,
      enabledRulesets,
      antiPopunderDisabledDomains,
      twitchGuardEnabled,
      youtubeGuardEnabled,
      privacyEnhancementsEnabled,
      autoCleanCopyEnabled,
      siteOverrides,
      privacyShieldSettings,
    },
  };
}

export async function importFullBackup(payload) {
  if (!payload || typeof payload !== "object" || !payload.data) {
    throw new Error("Arquivo de backup inválido.");
  }
  const d = payload.data;

  await chrome.storage.local.set({
    [STORAGE_KEYS.WHITELIST]:
      d.whitelistedDomains && typeof d.whitelistedDomains === "object"
        ? d.whitelistedDomains
        : {},
    [STORAGE_KEYS.COSMETIC_RULES]:
      d.customCosmeticRules && typeof d.customCosmeticRules === "object"
        ? d.customCosmeticRules
        : {},
    [STORAGE_KEYS.CUSTOM_NET_RULES]: Array.isArray(d.customNetworkRules)
      ? d.customNetworkRules
      : [],
    [STORAGE_KEYS.RULESETS]:
      d.enabledRulesets && typeof d.enabledRulesets === "object"
        ? d.enabledRulesets
        : {},
    [STORAGE_KEYS.ANTI_POPUNDER_DISABLED]:
      d.antiPopunderDisabledDomains &&
      typeof d.antiPopunderDisabledDomains === "object"
        ? d.antiPopunderDisabledDomains
        : {},
    [STORAGE_KEYS.TWITCH_GUARD]: d.twitchGuardEnabled !== false,
    [STORAGE_KEYS.YOUTUBE_GUARD]: d.youtubeGuardEnabled !== false,
    [STORAGE_KEYS.PRIVACY_ENHANCEMENTS]: d.privacyEnhancementsEnabled !== false,
    [STORAGE_KEYS.AUTO_CLEAN_COPY]: d.autoCleanCopyEnabled !== false,
    [STORAGE_KEYS.SITE_OVERRIDES]:
      d.siteOverrides && typeof d.siteOverrides === "object"
        ? d.siteOverrides
        : {},
    [STORAGE_KEYS.PRIVACY_SHIELD]:
      d.privacyShieldSettings && typeof d.privacyShieldSettings === "object"
        ? { ...DEFAULT_PRIVACY_SHIELD, ...d.privacyShieldSettings }
        : { ...DEFAULT_PRIVACY_SHIELD },
  });

  await syncStateOnStartup();
  return { imported: true };
}

export async function updateBadgeAppearance(tabId, domain) {
  if (!tabId) return;
  const [whitelist, sessionPaused] = await Promise.all([
    getStoredWhitelist(),
    getSessionPaused(),
  ]);
  const isPaused = Boolean(domain && (whitelist[domain] || sessionPaused[domain]));
  await chrome.action.setBadgeBackgroundColor({
    tabId,
    color: isPaused ? "#5F6368" : "#1A73E8",
  });
}
