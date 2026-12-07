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
import {
  getRegistrableDomain,
  shouldClosePopunderTab,
} from "./background/popunder-guard.js";
import {
  REMOTE_ALARM_NAME,
  REMOTE_SYNC_INTERVAL_MINUTES,
  getCachedRemotePopupDomains,
  getRemoteQuickfixesState,
  getRemoteSiteRulesForDomain,
  syncRemoteQuickfixes,
} from "./background/remote-updater.js";
import { COMPILED_POPUP_DOMAINS } from "./rulesets/popup-domains.js";

const LOGGER_STORAGE_KEY = "recentLoggerEvents";
const MAX_LOGGER_EVENTS = 200;
const CONTEXT_MENU_COPY_CLEAN = "pro-blocker-copy-clean-link";
const CONTEXT_MENU_BLOCK_ELEMENT = "pro-blocker-block-element";
const loggerSupported = Boolean(
  chrome.declarativeNetRequest?.onRuleMatchedDebug
);

let loggerBuffer = [];
let remotePopupDomainsCache = new Set();
const trustedExternalLinkByTab = new Map();
const recentOpenedTabs = new Map();

async function refreshRemotePopupDomainsCache() {
  try {
    remotePopupDomainsCache = await getCachedRemotePopupDomains();
  } catch {
    remotePopupDomainsCache = new Set();
  }
}

async function ensureRemoteSyncAlarm() {
  if (!chrome.alarms) return;
  try {
    const existing = await chrome.alarms.get(REMOTE_ALARM_NAME);
    if (!existing) {
      chrome.alarms.create(REMOTE_ALARM_NAME, {
        periodInMinutes: REMOTE_SYNC_INTERVAL_MINUTES,
      });
    }
    const state = await getRemoteQuickfixesState();
    const staleMs = REMOTE_SYNC_INTERVAL_MINUTES * 60 * 1000;
    if (!state.lastCheckedAt || Date.now() - state.lastCheckedAt > staleMs) {
      syncRemoteQuickfixes()
        .then(() => refreshRemotePopupDomainsCache())
        .catch(() => {});
    }
  } catch {
    // Ignore alarms setup issues
  }
}

refreshRemotePopupDomainsCache();
ensureRemoteSyncAlarm();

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
      chrome.contextMenus.create(
        {
          id: CONTEXT_MENU_BLOCK_ELEMENT,
          title: "Bloquear elemento (Pro Blocker)",
          contexts: ["page", "frame", "selection", "link", "image", "video", "audio"],
          documentUrlPatterns: ["http://*/*", "https://*/*"],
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
    if (info.menuItemId === CONTEXT_MENU_BLOCK_ELEMENT && tab?.id) {
      chrome.tabs.sendMessage(
        tab.id,
        { type: "START_PICKER" },
        { frameId: 0 },
        () => void chrome.runtime.lastError
      );
      return;
    }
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
  ensureRemoteSyncAlarm();
  syncStateOnStartup().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
  ensureRemoteSyncAlarm();
  syncStateOnStartup().catch(console.error);
});

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === REMOTE_ALARM_NAME) {
      syncRemoteQuickfixes()
        .then(() => refreshRemotePopupDomainsCache())
        .catch(() => {});
    }
  });
}

const POPUNDER_REDIRECT_HOSTS = [
  "wkbc21.com",
  "wkbc42.com",
  "acscdn.com",
  "onclkds.com",
  "pemsrv.com",
  "profitablegatecpm.com",
  "highperformanceformat.com",
  "go.xlirdr.com",
  "go.rmhfrtnd.com",
  "popads.net",
  "popcash.net",
  "realsrv.com",
  "tsyndicate.com",
  "directyp.org",
  "aarems.org",
  "nresystems.com",
];

function isKnownPopunderRedirectHost(rawHostname) {
  const host = String(rawHostname ?? "").trim().toLowerCase().replace(/\.+$/, "");
  if (!host) return false;
  if (
    POPUNDER_REDIRECT_HOSTS.some(
      (blocked) => host === blocked || host.endsWith(`.${blocked}`)
    )
  ) {
    return true;
  }
  const parts = host.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const suffix = parts.slice(i).join(".");
    if (COMPILED_POPUP_DOMAINS.has(suffix) || remotePopupDomainsCache.has(suffix)) {
      return true;
    }
  }
  return false;
}

function recordRuntimeBlockEvent(kind, url, initiator, tabId) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    url: String(url || ""),
    initiator: String(initiator || ""),
    resourceType: String(kind || "popup"),
    tabId: typeof tabId === "number" ? tabId : -1,
    ruleId: 0,
    rulesetId: "runtime_popunder",
  };
  loggerBuffer.unshift(entry);
  if (loggerBuffer.length > MAX_LOGGER_EVENTS) {
    loggerBuffer.length = MAX_LOGGER_EVENTS;
  }
  chrome.storage.session.set({ [LOGGER_STORAGE_KEY]: loggerBuffer }).catch(() => {});
  chrome.runtime.sendMessage({ type: "LOGGER_EVENT", entry }).catch(() => {});
}

async function maybeClosePopunderTab(tab, candidateUrl) {
  if (!tab || typeof tab.id !== "number") {
    return;
  }
  const trackedOpener = recentOpenedTabs.get(tab.id);
  const openerTabId =
    typeof tab.openerTabId === "number" ? tab.openerTabId : trackedOpener?.openerTabId;
  if (typeof openerTabId !== "number") {
    return;
  }

  const targetHost = extractHostname(candidateUrl);
  if (!targetHost) return;
  const isKnownPopup = isKnownPopunderRedirectHost(targetHost);

  try {
    const [
      openerTab,
      whitelist,
      sessionPaused,
      antiPopunderDisabled,
      siteOverrides,
    ] = await Promise.all([
      chrome.tabs.get(openerTabId).catch(() => null),
      getStoredWhitelist(),
      getSessionPaused(),
      getAntiPopunderDisabledMap(),
      getSiteOverridesMap(),
    ]);
    const openerDomain = extractHostname(openerTab?.url);
    let openerProfile = "balanced";
    if (openerDomain) {
      const cfg = resolveEffectiveSiteConfig(openerDomain, {
        whitelist,
        sessionPaused,
        antiPopunderDisabled,
        siteOverrides,
      });
      if (cfg.isPaused || !cfg.antiPopunderEnabled) {
        return;
      }
      openerProfile = cfg.effectiveProfile;
    }

    const trustedEntry = trustedExternalLinkByTab.get(openerTabId);
    const trustedLinkDomain =
      trustedEntry && Date.now() <= trustedEntry.expiresAt
        ? trustedEntry.domain
        : null;
    const createdAgeMs = trackedOpener
      ? Date.now() - trackedOpener.createdAt
      : 0;

    const decision = shouldClosePopunderTab({
      openerDomain,
      openerProfile,
      targetUrl: candidateUrl,
      isKnownPopupHost: isKnownPopup,
      trustedLinkDomain,
      createdAgeMs,
    });
    if (!decision.shouldClose) return;

    await chrome.tabs.remove(tab.id);
    recentOpenedTabs.delete(tab.id);
    recordRuntimeBlockEvent(
      decision.reason || "popup",
      candidateUrl,
      openerTab?.url || openerDomain || "",
      openerTabId
    );
  } catch {
    // Tab may already be closed or inaccessible
  }
}

chrome.tabs.onCreated.addListener((tab) => {
  if (typeof tab?.id === "number" && typeof tab?.openerTabId === "number") {
    const now = Date.now();
    for (const [id, info] of recentOpenedTabs.entries()) {
      if (now - info.createdAt > 15000) {
        recentOpenedTabs.delete(id);
      }
    }
    recentOpenedTabs.set(tab.id, {
      openerTabId: tab.openerTabId,
      createdAt: now,
    });
  }
  const candidateUrl = tab?.pendingUrl || tab?.url || "";
  if (candidateUrl) {
    maybeClosePopunderTab(tab, candidateUrl).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  recentOpenedTabs.delete(tabId);
  trustedExternalLinkByTab.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const candidateUrl = changeInfo.url || tab?.pendingUrl || tab?.url || "";
  if (candidateUrl) {
    maybeClosePopunderTab(tab, candidateUrl).catch(() => {});
  }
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
    remoteQuickfixes,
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
    getRemoteQuickfixesState(),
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
    remoteQuickfixes,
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
          enabledRulesets,
          remoteSiteRules,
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
          getEnabledRulesetsMap(),
          getRemoteSiteRulesForDomain(domain),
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
            cookiesRulesetEnabled: Boolean(enabledRulesets.ruleset_cookies),
            fingerprintShieldEnabled:
              !resolved.isPaused &&
              resolved.effectiveProfile !== "safe" &&
              Boolean(privacyShield.fingerprintShieldEnabled),
            selectors: cosmeticMap[domain] ?? [],
            remoteSiteRules,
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

      case "LAUNCH_INTERACTIVE_TOOL": {
        const targetTabId = Number(message.tabId);
        const msgType = message.mode === "zapper" ? "START_ZAPPER" : "START_PICKER";
        sendResponse({ ok: true });
        if (Number.isInteger(targetTabId)) {
          let targetWindowId = null;
          try {
            const tab = await chrome.tabs.get(targetTabId);
            targetWindowId = tab?.windowId ?? null;
            if (typeof targetWindowId === "number") {
              await chrome.windows.update(targetWindowId, { focused: true });
            }
            await chrome.tabs.update(targetTabId, { active: true });
          } catch {
            // Ignore focus or tab lookup errors
          }
          setTimeout(() => {
            if (typeof targetWindowId === "number") {
              chrome.windows.update(targetWindowId, { focused: true }).catch(() => {});
            }
            chrome.tabs.sendMessage(
              targetTabId,
              { type: msgType },
              { frameId: 0 },
              () => void chrome.runtime.lastError
            );
          }, 60);
        }
        return;
      }

      case "CANCEL_INTERACTIVE_TOOL": {
        const senderTabId = _sender?.tab?.id;
        if (typeof senderTabId === "number") {
          chrome.tabs.sendMessage(
            senderTabId,
            { type: "STOP_INTERACTIVE_TOOL" },
            { frameId: 0 },
            () => void chrome.runtime.lastError
          );
        }
        sendResponse({ ok: true });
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

      case "RECORD_TRUSTED_LINK": {
        const senderTabId = _sender?.tab?.id;
        const linkDomain = getRegistrableDomain(message.host);
        if (typeof senderTabId === "number" && linkDomain) {
          trustedExternalLinkByTab.set(senderTabId, {
            domain: linkDomain,
            expiresAt: Date.now() + 5000,
          });
        }
        sendResponse({ ok: true });
        return;
      }

      case "SYNC_REMOTE_QUICKFIXES": {
        const status = await syncRemoteQuickfixes({ force: Boolean(message.force) });
        await refreshRemotePopupDomainsCache();
        sendResponse({ ok: true, data: status });
        return;
      }

      case "RECORD_RUNTIME_BLOCK": {
        recordRuntimeBlockEvent(
          message.kind || "popup",
          message.url || _sender?.tab?.url || "",
          _sender?.tab?.url || message.host || "",
          _sender?.tab?.id
        );
        sendResponse({ ok: true });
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
