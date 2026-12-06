export const PROFILE_LABELS = {
  safe: "Leve",
  balanced: "Padrão",
  strict: "Máximo",
};

const SAFE_EXACT_OR_SUFFIX = [
  "gov.br",
  "edu.br",
  "itau.com.br",
  "bradesco.com.br",
  "bb.com.br",
  "caixa.gov.br",
  "nubank.com.br",
  "santander.com.br",
  "inter.co",
  "bancointer.com.br",
  "c6bank.com.br",
  "btgpactual.com",
  "sicredi.com.br",
  "sicoob.com.br",
  "mercadopago.com.br",
  "pagseguro.uol.com.br",
  "paypal.com",
  "stripe.com",
  "mail.google.com",
  "docs.google.com",
  "drive.google.com",
  "calendar.google.com",
  "meet.google.com",
  "slack.com",
  "teams.microsoft.com",
  "outlook.live.com",
  "outlook.office.com",
  "notion.so",
  "figma.com",
  "github.com",
  "gitlab.com",
];

const STRICT_EXACT_OR_SUFFIX = [
  "twitch.tv",
  "crunchyroll.com",
  "dailymotion.com",
  "kick.com",
];

const STRICT_PREFIXES = ["redecanais", "redecanaistv"];

function matchesDomainSuffix(hostname, suffix) {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

export function detectDefaultProfile(rawHostname) {
  const hostname = String(rawHostname ?? "")
    .trim()
    .toLowerCase()
    .replace(/^www\d*\./, "");

  if (!hostname) {
    return { profile: "balanced", reason: "Padrão" };
  }

  for (const suffix of SAFE_EXACT_OR_SUFFIX) {
    if (matchesDomainSuffix(hostname, suffix)) {
      return { profile: "safe", reason: "Banco / Governo / Trabalho" };
    }
  }

  for (const suffix of STRICT_EXACT_OR_SUFFIX) {
    if (matchesDomainSuffix(hostname, suffix)) {
      return { profile: "strict", reason: "Vídeo / Streaming" };
    }
  }

  for (const prefix of STRICT_PREFIXES) {
    if (
      hostname === prefix ||
      hostname.startsWith(`${prefix}.`) ||
      hostname.startsWith(prefix)
    ) {
      return { profile: "strict", reason: "Vídeo / Streaming" };
    }
  }

  return { profile: "balanced", reason: "Padrão" };
}

export function getProfileCapabilities(profile) {
  if (profile === "safe") {
    return {
      scriptlets: false,
      cosmetics: false,
      antiPopunder: false,
      overlaySweeper: false,
      cookieBannerHide: false,
    };
  }

  if (profile === "strict") {
    return {
      scriptlets: true,
      cosmetics: true,
      antiPopunder: true,
      overlaySweeper: true,
      cookieBannerHide: true,
    };
  }

  return {
    scriptlets: true,
    cosmetics: true,
    antiPopunder: true,
    overlaySweeper: true,
    cookieBannerHide: true,
  };
}
