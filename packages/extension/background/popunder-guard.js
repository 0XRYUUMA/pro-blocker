export const SAFE_POPUP_DOMAINS = [
  "accounts.google.com",
  "appleid.apple.com",
  "login.microsoftonline.com",
  "login.live.com",
  "auth0.com",
  "okta.com",
  "paypal.com",
  "stripe.com",
  "mercadopago.com.br",
  "mercadolivre.com.br",
  "pagseguro.uol.com.br",
  "github.com",
  "discord.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "whatsapp.com",
  "t.me",
  "telegram.org",
  "steamcommunity.com",
  "store.steampowered.com",
  "epicgames.com",
  "twitch.tv",
  "youtube.com",
  "youtu.be",
];

const TWO_LABEL_CCTLDS = new Set([
  "com.br",
  "org.br",
  "net.br",
  "gov.br",
  "edu.br",
  "co.uk",
  "org.uk",
  "ac.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.ar",
  "com.mx",
  "com.tr",
  "co.in",
  "com.cn",
]);

export const STRICT_POPUNDER_MAX_AGE_MS = 8000;

export function getRegistrableDomain(rawHostname) {
  const clean = String(rawHostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!clean || clean === "localhost" || /^[\d.:[\]]+$/.test(clean)) {
    return clean;
  }
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_LABEL_CCTLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

export function isSafePopupHost(rawHostname) {
  const clean = String(rawHostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!clean) return false;
  for (const safe of SAFE_POPUP_DOMAINS) {
    if (clean === safe || clean.endsWith(`.${safe}`)) {
      return true;
    }
  }
  return false;
}

export function shouldClosePopunderTab({
  openerDomain,
  openerProfile,
  targetUrl,
  isKnownPopupHost = false,
  trustedLinkDomain = null,
  createdAgeMs = 0,
}) {
  if (isKnownPopupHost) {
    return { shouldClose: true, reason: "known-popup-host" };
  }

  if (openerProfile !== "strict" || !openerDomain) {
    return { shouldClose: false, reason: null };
  }

  if (!Number.isFinite(createdAgeMs) || createdAgeMs < 0 || createdAgeMs > STRICT_POPUNDER_MAX_AGE_MS) {
    return { shouldClose: false, reason: null };
  }

  const trimmedUrl = String(targetUrl ?? "").trim();
  if (!trimmedUrl) {
    return { shouldClose: false, reason: null };
  }

  let parsed;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    return { shouldClose: false, reason: null };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { shouldClose: false, reason: null };
  }

  const targetHost = parsed.hostname.toLowerCase();
  if (!targetHost) {
    return { shouldClose: false, reason: null };
  }

  const openerBase = getRegistrableDomain(openerDomain);
  const targetBase = getRegistrableDomain(targetHost);
  if (openerBase && targetBase === openerBase) {
    return { shouldClose: false, reason: null };
  }

  if (isSafePopupHost(targetHost)) {
    return { shouldClose: false, reason: null };
  }

  if (trustedLinkDomain && targetBase === trustedLinkDomain) {
    return { shouldClose: false, reason: null };
  }

  return { shouldClose: true, reason: "strict-heuristic" };
}
