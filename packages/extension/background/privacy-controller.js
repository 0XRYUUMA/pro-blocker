export const HARDENING_RULE_ID_BASE = 410000;
export const HARDENING_RULE_IDS = [410001, 410002, 410003];
const HARDENING_PRIORITY = 25;

export const DEFAULT_PRIVACY_SHIELD = {
  webrtcLeakProtect: true,
  httpsUpgradeEnabled: true,
  gpcHeadersEnabled: true,
  fingerprintShieldEnabled: true,
  disablePrivacySandbox: true,
};

export function buildHardeningDnrRules(settings = DEFAULT_PRIVACY_SHIELD) {
  const cfg = { ...DEFAULT_PRIVACY_SHIELD, ...(settings ?? {}) };
  const rules = [];

  if (cfg.gpcHeadersEnabled) {
    // Scope Sec-GPC/DNT to document requests so normal video/image fetches don't inflate DNR badge count
    rules.push({
      id: HARDENING_RULE_ID_BASE + 1,
      priority: HARDENING_PRIORITY,
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          { header: "Sec-GPC", operation: "set", value: "1" },
          { header: "DNT", operation: "set", value: "1" },
        ],
      },
      condition: {
        resourceTypes: ["main_frame", "sub_frame"],
      },
    });

    // Chrome only attaches X-Client-Data to Google-owned endpoints; scoping avoids matching every third-party CDN asset
    rules.push({
      id: HARDENING_RULE_ID_BASE + 2,
      priority: HARDENING_PRIORITY,
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          { header: "X-Client-Data", operation: "remove" },
        ],
      },
      condition: {
        domainType: "thirdParty",
        requestDomains: [
          "google.com",
          "doubleclick.net",
          "googlesyndication.com",
          "google-analytics.com",
          "googletagmanager.com",
          "gstatic.com",
        ],
        resourceTypes: [
          "sub_frame",
          "xmlhttprequest",
          "script",
          "image",
          "ping",
        ],
      },
    });
  }

  if (cfg.httpsUpgradeEnabled) {
    rules.push({
      id: HARDENING_RULE_ID_BASE + 3,
      priority: HARDENING_PRIORITY,
      action: { type: "upgradeScheme" },
      condition: {
        urlFilter: "http://*",
        resourceTypes: ["main_frame"],
        excludedRequestDomains: [
          "localhost",
          "127.0.0.1",
          "local",
          "lan",
          "internal",
          "home.arpa",
        ],
      },
    });
  }

  return rules;
}

async function safePrivacySet(settingObj, value) {
  if (!settingObj || typeof settingObj.set !== "function") return false;
  try {
    await settingObj.set({ value });
    return true;
  } catch {
    return false;
  }
}

export async function applyBrowserPrivacySettings(settings = DEFAULT_PRIVACY_SHIELD) {
  const cfg = { ...DEFAULT_PRIVACY_SHIELD, ...(settings ?? {}) };
  const privacyApi = typeof chrome !== "undefined" ? chrome.privacy : null;
  if (!privacyApi) {
    return { supported: false };
  }

  const results = {};

  results.webrtc = await safePrivacySet(
    privacyApi.network?.webRTCIPHandlingPolicy,
    cfg.webrtcLeakProtect ? "disable_non_proxied_udp" : "default"
  );

  results.hyperlinkAuditing = await safePrivacySet(
    privacyApi.websites?.hyperlinkAuditingEnabled,
    !cfg.gpcHeadersEnabled
  );

  if (cfg.disablePrivacySandbox) {
    results.topics = await safePrivacySet(privacyApi.websites?.topicsEnabled, false);
    results.fledge = await safePrivacySet(privacyApi.websites?.fledgeEnabled, false);
    results.adMeasurement = await safePrivacySet(
      privacyApi.websites?.adMeasurementEnabled,
      false
    );
  } else {
    results.topics = await safePrivacySet(privacyApi.websites?.topicsEnabled, true);
    results.fledge = await safePrivacySet(privacyApi.websites?.fledgeEnabled, true);
    results.adMeasurement = await safePrivacySet(
      privacyApi.websites?.adMeasurementEnabled,
      true
    );
  }

  return { supported: true, results };
}
