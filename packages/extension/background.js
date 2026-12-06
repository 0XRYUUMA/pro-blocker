import {
  RULESET_CATALOG,
  addCosmeticRule,
  addCustomNetworkRule,
  clearCosmeticRules,
  clearSiteOverride,
  exportFullBackup,
  extractHostname,
  getAntiPopunderDisabledMap,
  getAutoCleanCopyEnabled,
  getCosmeticRulesMap,
  getCustomNetworkRules,
  getEnabledRulesetsMap,
  getPrivacyEnhancementsEnabled,
  getPrivacyShieldSettings,
  getSessionPaused,
  getSiteOverridesMap,
  getStoredWhitelist,
  getTwitchGuardEnabled,
  getYoutubeGuardEnabled,
  importFullBackup,
  removeCosmeticRule,
  removeCustomNetworkRule,
  resolveEffectiveSiteConfig,
  setAntiPopunderForDomain,
  setAutoCleanCopyEnabled,
  setPrivacyEnhancementsEnabled,
  setRulesetEnabled,
  setSessionPause,
  setSiteOverride,
  setSiteWhitelist,
  setTwitchGuardEnabled,
  setYoutubeGuardEnabled,
  syncStateOnStartup,
  updateBadgeAppearance,
  updatePrivacyShieldSettings,
} from "./background/rules-manager.js";
import { cleanTrackingUrl } from "./background/url-cleaner.js";

const LOGGER_STORAGE_KEY = "recentLoggerEvents";
const MAX_LOGGER_EVENTS = 200;
const CONTEXT_MENU_COPY_CLEAN = "pro-blocker-copy-clean-link";
const loggerSupported = Boolean(
  chrome.declarativeNetRequest?.onRuleMatchedDebug
);

let loggerBuffer = [];

async function loadLoggerBuffer() {
  try {
    const res = await chrome.storage.session.get(LOGGER_STORAGE_KEY);
    if (Array.isArray(res[LOGGER_STORAGE_KEY])) {
      loggerBuffer = res[LOGGER_STORAGE_KEY];
    }
  } catch {
    loggerBuffer = [];
  }
}

loadLoggerBuffer();

function registerContextMenus() {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(
        {
          id: CONTEXT_MENU_COPY_CLEAN,
          title: "Copiar link limpo (Pro Blocker)",
          contexts: ["link"],
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    });
  } catch {
    // Ignore context menu registration errors in restricted contexts
  }
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_COPY_CLEAN || !info.linkUrl || !tab?.id) {
      return;
    }
    const { cleanedUrl } = cleanTrackingUrl(info.linkUrl);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (text) => {
          if (navigator.clipboard?.writeText) {
            return navigator.clipboard.writeText(text);
          }
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          return true;
        },
        args: [cleanedUrl],
      });
    } catch {
      // Tab may be restricted (chrome://, Web Store, etc.)
    }
  });
}

if (loggerSupported) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      url: info.request?.url ?? "",
      initiator: info.request?.initiator ?? "",
      resourceType: info.request?.type ?? "other",
      tabId: info.request?.tabId ?? -1,
      ruleId: info.rule?.ruleId ?? 0,
      rulesetId: info.rule?.rulesetId ?? "dynamic",
    };

    loggerBuffer.unshift(entry);
    if (loggerBuffer.length > MAX_LOGGER_EVENTS) {
      loggerBuffer.length = MAX_LOGGER_EVENTS;
    }

    chrome.storage.session.set({ [LOGGER_STORAGE_KEY]: loggerBuffer }).catch(() => {});
    chrome.runtime.sendMessage({ type: "LOGGER_EVENT", entry }).catch(() => {});
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
  syncStateOnStartup().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
  syncStateOnStartup().catch(console.error);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading" && tab.url) {
    const domain = extractHostname(tab.url);
    updateBadgeAppearance(tabId, domain).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    const domain = extractHostname(tab.url);
    await updateBadgeAppearance(tabId, domain);
  } catch {
    // Tab may have closed
  }
});

function computeSessionStats(events) {
  const byRuleset = {};
  const domainCounts = new Map();

  for (const ev of events) {
    const rs = ev.rulesetId || "dynamic";
    byRuleset[rs] = (byRuleset[rs] ?? 0) + 1;
    const host = extractHostname(ev.url);
    if (host) {
      domainCounts.set(host, (domainCounts.get(host) ?? 0) + 1);
    }
  }

  const topDomains = Array.from(domainCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([domain, count]) => ({ domain, count }));

  return {
    totalBlocked: events.length,
    byRuleset,
    topDomains,
  };
}

function getTabBlockedRequests(tabId) {
  if (typeof tabId !== "number" || tabId < 0) return [];
  const seen = new Set();
  const result = [];

  for (const ev of loggerBuffer) {
    if (ev.tabId !== tabId) continue;
    const host = extractHostname(ev.url) ?? ev.url;
    const key = `${host}|${ev.rulesetId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      host,
      url: ev.url,
      rulesetId: ev.rulesetId,
      resourceType: ev.resourceType,
      timestamp: ev.timestamp,
    });
    if (result.length >= 12) break;
  }

  return result;
}

async function handleGetPopupState() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const domain = extractHostname(tab?.url);
  const [
    whitelist,
    sessionPaused,
    rulesets,
    cosmeticMap,
    antiPopunderDisabled,
    siteOverrides,
    twitchGuardEnabled,
    youtubeGuardEnabled,
  ] = await Promise.all([
    getStoredWhitelist(),
    getSessionPaused(),
    getEnabledRulesetsMap(),
    getCosmeticRulesMap(),
    getAntiPopunderDisabledMap(),
    getSiteOverridesMap(),
    getTwitchGuardEnabled(),
    getYoutubeGuardEnabled(),
  ]);

  const customRulesForSite = domain ? (cosmeticMap[domain] ?? []) : [];
  const resolved = resolveEffectiveSiteConfig(domain, {
    whitelist,
    sessionPaused,
    antiPopunderDisabled,
    siteOverrides,
  });

  const tabId = tab?.id ?? null;
  const tabBlockedCount =
    tabId !== null ? loggerBuffer.filter((ev) => ev.tabId === tabId).length : 0;

  return {
    tabId,
    domain,
    isInternalPage: !domain,
    ...resolved,
    twitchGuardEnabled,
    youtubeGuardEnabled,
    isTwitchDomain: Boolean(
      domain && (domain === "twitch.tv" || domain.endsWith(".twitch.tv"))
    ),
    isYoutubeDomain: Boolean(
      domain && (domain === "youtube.com" || domain.endsWith(".youtube.com"))
    ),
    customCosmeticCount: customRulesForSite.length,
    whitelistCount: Object.keys(whitelist).length,
    tabBlockedCount,
    loggerSupported,
    rulesetsCatalog: RULESET_CATALOG.map((rs) => ({
      ...rs,
      enabled: Boolean(rulesets[rs.id]),
    })),
  };
}

async function handleGetDashboardState() {
  const [
    whitelist,
    rulesets,
    cosmeticMap,
    customNetworkRules,
    twitchGuardEnabled,
    youtubeGuardEnabled,
    privacyEnhancementsEnabled,
    autoCleanCopyEnabled,
    siteOverrides,
    privacyShield,
  ] = await Promise.all([
    getStoredWhitelist(),
    getEnabledRulesetsMap(),
    getCosmeticRulesMap(),
    getCustomNetworkRules(),
    getTwitchGuardEnabled(),
    getYoutubeGuardEnabled(),
    getPrivacyEnhancementsEnabled(),
    getAutoCleanCopyEnabled(),
    getSiteOverridesMap(),
    getPrivacyShieldSettings(),
  ]);

  await loadLoggerBuffer();

  return {
    loggerSupported,
    loggerEvents: loggerBuffer,
    sessionStats: computeSessionStats(loggerBuffer),
    whitelistedDomains: Object.keys(whitelist).sort(),
    cosmeticRules: cosmeticMap,
    customNetworkRules,
    twitchGuardEnabled,
    youtubeGuardEnabled,
    privacyEnhancementsEnabled,
    autoCleanCopyEnabled,
    siteOverrides,
    privacyShield,
    rulesetsCatalog: RULESET_CATALOG.map((rs) => ({
      ...rs,
      enabled: Boolean(rulesets[rs.id]),
    })),
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case "GET_POPUP_STATE": {
        sendResponse({ ok: true, data: await handleGetPopupState() });
        return;
      }

      case "GET_DASHBOARD_STATE": {
        sendResponse({ ok: true, data: await handleGetDashboardState() });
        return;
      }

      case "GET_SITE_RUNTIME_CONFIG": {
        const domain = String(message.domain ?? "").toLowerCase();
        const [
          whitelist,
          sessionPaused,
          cosmeticMap,
          antiPopunderDisabled,
          siteOverrides,
          twitchGuardEnabled,
          youtubeGuardEnabled,
          autoCleanCopyEnabled,
          privacyShield,
        ] = await Promise.all([
          getStoredWhitelist(),
          getSessionPaused(),
          getCosmeticRulesMap(),
          getAntiPopunderDisabledMap(),
          getSiteOverridesMap(),
          getTwitchGuardEnabled(),
          getYoutubeGuardEnabled(),
          getAutoCleanCopyEnabled(),
          getPrivacyShieldSettings(),
        ]);
        const resolved = resolveEffectiveSiteConfig(domain, {
          whitelist,
          sessionPaused,
          antiPopunderDisabled,
          siteOverrides,
        });
        sendResponse({
          ok: true,
          data: {
            ...resolved,
            twitchGuardEnabled,
            youtubeGuardEnabled,
            autoCleanCopyEnabled,
            fingerprintShieldEnabled:
              !resolved.isPaused &&
              resolved.effectiveProfile !== "safe" &&
              Boolean(privacyShield.fingerprintShieldEnabled),
            selectors: cosmeticMap[domain] ?? [],
          },
        });
        return;
      }

      case "SET_SITE_OVERRIDE": {
        const override = await setSiteOverride(message.domain, message.patch);
        sendResponse({ ok: true, data: { siteOverride: override } });
        return;
      }

      case "CLEAR_SITE_OVERRIDE": {
        await clearSiteOverride(message.domain);
        sendResponse({ ok: true, data: { siteOverride: null } });
        return;
      }

      case "GET_TAB_BLOCKED_REQUESTS": {
        await loadLoggerBuffer();
        sendResponse({
          ok: true,
          data: {
            loggerSupported,
            requests: getTabBlockedRequests(message.tabId),
          },
        });
        return;
      }

      case "TOGGLE_SITE_WHITELIST": {
        const { domain, allow, tabId } = message;
        const result = await setSiteWhitelist(domain, Boolean(allow));
        if (tabId) await updateBadgeAppearance(tabId, domain);
        sendResponse({ ok: true, data: result });
        return;
      }

      case "TOGGLE_SESSION_PAUSE": {
        const { domain, paused, tabId } = message;
        const result = await setSessionPause(domain, Boolean(paused));
        if (tabId) await updateBadgeAppearance(tabId, domain);
        sendResponse({ ok: true, data: result });
        return;
      }

      case "TOGGLE_TWITCH_GUARD": {
        const result = await setTwitchGuardEnabled(Boolean(message.enabled));
        sendResponse({ ok: true, data: result });
        return;
      }

      case "TOGGLE_YOUTUBE_GUARD": {
        const result = await setYoutubeGuardEnabled(Boolean(message.enabled));
        sendResponse({ ok: true, data: result });
        return;
      }

      case "TOGGLE_PRIVACY_ENHANCEMENTS": {
        const result = await setPrivacyEnhancementsEnabled(Boolean(message.enabled));
        sendResponse({ ok: true, data: result });
        return;
      }

      case "TOGGLE_AUTO_CLEAN_COPY": {
        const result = await setAutoCleanCopyEnabled(Boolean(message.enabled));
        sendResponse({ ok: true, data: result });
        return;
      }

      case "UPDATE_PRIVACY_SHIELD": {
        const updated = await updatePrivacyShieldSettings(message.patch);
        sendResponse({ ok: true, data: { privacyShield: updated } });
        return;
      }

      case "TOGGLE_ANTI_POPUNDER": {
        const { domain, enabled } = message;
        const result = await setAntiPopunderForDomain(domain, Boolean(enabled));
        sendResponse({ ok: true, data: result });
        return;
      }

      case "ADD_COSMETIC_RULE": {
        const { domain, selector } = message;
        const selectors = await addCosmeticRule(domain, selector);
        sendResponse({ ok: true, data: { selectors } });
        return;
      }

      case "REMOVE_COSMETIC_RULE": {
        const { domain, selector } = message;
        const map = await removeCosmeticRule(domain, selector);
        sendResponse({ ok: true, data: { cosmeticRules: map } });
        return;
      }

      case "CLEAR_COSMETIC_RULES": {
        const { domain } = message;
        await clearCosmeticRules(domain);
        sendResponse({ ok: true, data: { selectors: [] } });
        return;
      }

      case "ADD_CUSTOM_NETWORK_RULE": {
        const rules = await addCustomNetworkRule(message.raw);
        sendResponse({ ok: true, data: { customNetworkRules: rules } });
        return;
      }

      case "REMOVE_CUSTOM_NETWORK_RULE": {
        const rules = await removeCustomNetworkRule(message.ruleId);
        sendResponse({ ok: true, data: { customNetworkRules: rules } });
        return;
      }

      case "TOGGLE_RULESET": {
        const { rulesetId, enabled } = message;
        const updated = await setRulesetEnabled(rulesetId, Boolean(enabled));
        sendResponse({ ok: true, data: updated });
        return;
      }

      case "CLEAR_LOGGER_EVENTS": {
        loggerBuffer = [];
        await chrome.storage.session.set({ [LOGGER_STORAGE_KEY]: [] });
        sendResponse({ ok: true, data: [] });
        return;
      }

      case "EXPORT_BACKUP": {
        sendResponse({ ok: true, data: await exportFullBackup() });
        return;
      }

      case "IMPORT_BACKUP": {
        sendResponse({ ok: true, data: await importFullBackup(message.payload) });
        return;
      }

      default:
        sendResponse({ ok: false, error: "Mensagem desconhecida." });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message ?? String(err) });
  });

  return true;
});
