import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  detectDefaultProfile,
  getProfileCapabilities,
} from "../../extension/background/site-profiles.js";
import {
  cleanTrackingUrl,
  isAutoCleanShareDomain,
} from "../../extension/background/url-cleaner.js";
import {
  DEFAULT_PRIVACY_SHIELD,
  HARDENING_RULE_IDS,
  buildHardeningDnrRules,
} from "../../extension/background/privacy-controller.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "../../extension");

describe("Smart Site Profiles", () => {
  it("classifica bancos, governo e trabalho como modo Leve (safe)", () => {
    expect(detectDefaultProfile("www.itau.com.br").profile).toBe("safe");
    expect(detectDefaultProfile("acesso.gov.br").profile).toBe("safe");
    expect(detectDefaultProfile("mail.google.com").profile).toBe("safe");
    expect(detectDefaultProfile("nubank.com.br").profile).toBe("safe");

    expect(getProfileCapabilities("safe")).toEqual({
      scriptlets: false,
      cosmetics: false,
      antiPopunder: false,
      overlaySweeper: false,
      cookieBannerHide: false,
    });
  });

  it("classifica plataformas de vídeo e streaming como Máximo (strict)", () => {
    expect(detectDefaultProfile("www.twitch.tv").profile).toBe("strict");
    expect(detectDefaultProfile("player.twitch.tv").profile).toBe("strict");
    expect(detectDefaultProfile("redecanaisby.me").profile).toBe("strict");

    expect(getProfileCapabilities("strict").scriptlets).toBe(true);
    expect(getProfileCapabilities("strict").antiPopunder).toBe(true);
  });

  it("usa perfil Padrão (balanced) para sites gerais", () => {
    expect(detectDefaultProfile("noticias.exemplo.com.br").profile).toBe(
      "balanced"
    );
    expect(getProfileCapabilities("balanced").cosmetics).toBe(true);
  });
});

describe("URL Cleaner & Scoped Params", () => {
  it("remove parâmetros de rastreio globais e escopados sem quebrar links válidos", () => {
    const yt = cleanTrackingUrl(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc123&t=42s"
    );
    expect(yt.changed).toBe(true);
    expect(yt.cleanedUrl).toBe(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"
    );

    const sp = cleanTrackingUrl(
      "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=xyz987"
    );
    expect(sp.changed).toBe(true);
    expect(sp.cleanedUrl).toBe(
      "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"
    );

    const ig = cleanTrackingUrl(
      "https://www.instagram.com/reel/C12345/?igsh=MW9kZ2Q=&utm_source=ig_web_copy_link"
    );
    expect(ig.changed).toBe(true);
    expect(ig.cleanedUrl).toBe("https://www.instagram.com/reel/C12345/");

    const x = cleanTrackingUrl("https://x.com/user/status/12345?s=20&t=abcdef");
    expect(x.changed).toBe(true);
    expect(x.cleanedUrl).toBe("https://x.com/user/status/12345");
  });

  it("preserva parâmetros de busca ?s= fora de X/Twitter", () => {
    const blog = cleanTrackingUrl("https://meublog.com.br/?s=adblock&utm_source=rss");
    expect(blog.changed).toBe(true);
    expect(blog.cleanedUrl).toBe("https://meublog.com.br/?s=adblock");
  });

  it("identifica domínios de compartilhamento para limpeza automática", () => {
    expect(isAutoCleanShareDomain("https://youtu.be/abc?si=1")).toBe(true);
    expect(isAutoCleanShareDomain("https://open.spotify.com/track/1?si=2")).toBe(
      true
    );
    expect(isAutoCleanShareDomain("https://www.instagram.com/p/1/?igsh=3")).toBe(
      true
    );
    expect(isAutoCleanShareDomain("https://banco.gov.br/login")).toBe(false);
  });
});

describe("Extension Assets Sanity", () => {
  it("valida ruleset_cookies.json e youtube-guard.js", () => {
    const cookiesRules = JSON.parse(
      fs.readFileSync(path.join(EXT_DIR, "rulesets/ruleset_cookies.json"), "utf8")
    );
    expect(Array.isArray(cookiesRules)).toBe(true);
    expect(cookiesRules.length).toBeGreaterThanOrEqual(10);
    for (const r of cookiesRules) {
      expect(typeof r.id).toBe("number");
      expect(r.action?.type).toBe("block");
    }

    const ytGuardCode = fs.readFileSync(
      path.join(EXT_DIR, "content/youtube-guard.js"),
      "utf8"
    );
    expect(() => new vm.Script(ytGuardCode)).not.toThrow();

    const telemetryRules = JSON.parse(
      fs.readFileSync(path.join(EXT_DIR, "rulesets/ruleset_telemetry.json"), "utf8")
    );
    expect(Array.isArray(telemetryRules)).toBe(true);
    expect(telemetryRules.length).toBeGreaterThanOrEqual(15);
    for (const r of telemetryRules) {
      expect(typeof r.id).toBe("number");
      expect(r.action?.type).toBe("block");
      expect(r.condition?.domainType).toBe("thirdParty");
    }

    const privacyShieldCode = fs.readFileSync(
      path.join(EXT_DIR, "content/privacy-shield.js"),
      "utf8"
    );
    expect(() => new vm.Script(privacyShieldCode)).not.toThrow();
  });
});

describe("Privacy Shield Controller (VPN-Lite)", () => {
  it("gera regras DNR de endurecimento (Sec-GPC, X-Client-Data, HTTPS-First) com exclusões locais", () => {
    expect(DEFAULT_PRIVACY_SHIELD.webrtcLeakProtect).toBe(true);
    const rules = buildHardeningDnrRules(DEFAULT_PRIVACY_SHIELD);
    expect(rules.map((r) => r.id)).toEqual(HARDENING_RULE_IDS);

    const gpcRule = rules.find((r) => r.id === 410001);
    expect(gpcRule?.action.type).toBe("modifyHeaders");
    expect(gpcRule?.condition.resourceTypes).toEqual(["main_frame", "sub_frame"]);
    expect(gpcRule?.action.requestHeaders).toEqual(
      expect.arrayContaining([
        { header: "Sec-GPC", operation: "set", value: "1" },
      ])
    );

    const xClientRule = rules.find((r) => r.id === 410002);
    expect(xClientRule?.condition.domainType).toBe("thirdParty");
    expect(xClientRule?.condition.requestDomains).toContain("google.com");

    const httpsRule = rules.find((r) => r.id === 410003);
    expect(httpsRule?.action.type).toBe("upgradeScheme");
    expect(httpsRule?.condition.excludedRequestDomains).toContain("localhost");
    expect(httpsRule?.condition.excludedRequestDomains).toContain("127.0.0.1");

    const disabledRules = buildHardeningDnrRules({
      ...DEFAULT_PRIVACY_SHIELD,
      gpcHeadersEnabled: false,
      httpsUpgradeEnabled: false,
    });
    expect(disabledRules).toHaveLength(0);
  });
});
