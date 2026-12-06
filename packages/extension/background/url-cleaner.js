const GLOBAL_TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "igshid",
  "igsh",
  "ref_src",
  "ref_url",
]);

function matchesHost(hostname, domains) {
  return domains.some((d) => hostname === d || hostname.endsWith(`.${d}`));
}

function getScopedParamsForHost(hostname) {
  const scoped = new Set();

  if (matchesHost(hostname, ["youtube.com", "youtu.be"])) {
    scoped.add("si");
    scoped.add("pp");
    scoped.add("feature");
  }
  if (matchesHost(hostname, ["spotify.com"])) {
    scoped.add("si");
    scoped.add("nd");
    scoped.add("pt");
  }
  if (matchesHost(hostname, ["x.com", "twitter.com"])) {
    scoped.add("s");
    scoped.add("t");
  }
  if (/(?:^|\.)amazon\.[a-z.]+$/i.test(hostname)) {
    scoped.add("ref");
    scoped.add("ref_");
    scoped.add("pd_rd_r");
    scoped.add("pd_rd_w");
    scoped.add("pd_rd_wg");
    scoped.add("pf_rd_p");
    scoped.add("pf_rd_r");
    scoped.add("qid");
    scoped.add("sr");
  }
  if (/(?:^|\.)mercadoli(?:vre|bre)\.[a-z.]+$/i.test(hostname)) {
    scoped.add("matt_tool");
    scoped.add("matt_word");
    scoped.add("pdp_filters");
  }

  return scoped;
}

export function cleanTrackingUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { cleanedUrl: String(rawUrl ?? ""), removedParams: [], changed: false };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { cleanedUrl: rawUrl, removedParams: [], changed: false };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { cleanedUrl: rawUrl, removedParams: [], changed: false };
  }

  const hostname = parsed.hostname.toLowerCase();
  const scopedParams = getScopedParamsForHost(hostname);
  const removedParams = [];

  for (const key of Array.from(parsed.searchParams.keys())) {
    const lower = key.toLowerCase();
    const isGlobal = lower.startsWith("utm_") || GLOBAL_TRACKING_PARAMS.has(lower);
    const isScoped = scopedParams.has(lower);
    if (isGlobal || isScoped) {
      parsed.searchParams.delete(key);
      removedParams.push(key);
    }
  }

  if (removedParams.length === 0) {
    return { cleanedUrl: rawUrl, removedParams: [], changed: false };
  }

  return {
    cleanedUrl: parsed.toString(),
    removedParams,
    changed: true,
  };
}

export function isAutoCleanShareDomain(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return matchesHost(host, [
      "youtube.com",
      "youtu.be",
      "spotify.com",
      "instagram.com",
      "x.com",
      "twitter.com",
    ]);
  } catch {
    return false;
  }
}
