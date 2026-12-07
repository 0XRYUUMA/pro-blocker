import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shouldClosePopunderTab } from "../../extension/background/popunder-guard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "../../extension");
const ANTI_POPUNDER_PATH = path.join(EXT_DIR, "content/anti-popunder.js");
const POPUPS_RULESET_PATH = path.join(EXT_DIR, "rulesets/ruleset_popups.json");
const POPUP_DOMAINS_PATH = path.join(EXT_DIR, "rulesets/popup-domains.js");
const COOKIES_RULESET_PATH = path.join(EXT_DIR, "rulesets/ruleset_cookies.json");

interface AntiPopunderApi {
  POPUNDER_GLOBALS: string[];
  getRegistrableDomain: (hostname: string) => string;
  isSameSiteUrl: (rawUrl: string, currentHref?: string) => boolean;
  isAllowedNonHttpScheme: (rawUrl: string) => boolean;
  isSafePopupDomain: (hostname: string) => boolean;
  shouldAllowWindowOpen: (
    urlStr: string,
    ctx?: {
      currentHref?: string;
      lastTrustedTime?: number;
      now?: number;
      lastTrustedAnchorHref?: string;
      lastTrustedIsExplicitAllow?: boolean;
    }
  ) => boolean;
  shouldBlockSyntheticAnchor: (
    anchorInfo?: {
      href?: string;
      target?: string;
      hasDownload?: boolean;
      isConnected?: boolean;
      isOverlay?: boolean;
      matchesClickedElement?: boolean;
    },
    ctx?: {
      currentHref?: string;
      lastTrustedTime?: number;
      now?: number;
    }
  ) => boolean;
  shouldBlockPushStateBurst: (
    timestamps: number[],
    now?: number,
    hasFreshGesture?: boolean
  ) => boolean;
  installPopunderGlobals: (win: Record<string, unknown>, isPausedFn: () => boolean) => void;
}

function loadAntiPopunderApi(): { code: string; api: AntiPopunderApi } {
  const code = fs.readFileSync(ANTI_POPUNDER_PATH, "utf8");
  const context: Record<string, unknown> = {
    globalThis: {},
    URL,
    console,
  };
  (context.globalThis as Record<string, unknown>).__PRO_BLOCKER_TEST_MODE__ = true;
  vm.runInNewContext(code, context, { filename: ANTI_POPUNDER_PATH });

  const api = (context.globalThis as Record<string, unknown>)
    .__proBlockerAntiPopunderApi as AntiPopunderApi;
  return { code, api };
}

describe("Anti-Popunder & Click-Hijack Shield", () => {
  const { code, api } = loadAntiPopunderApi();

  it("faz parse limpo de anti-popunder.js sem erros de sintaxe", () => {
    expect(() => new vm.Script(code)).not.toThrow();
  });

  it("normaliza domínios registráveis incluindo ccTLDs de 2 rótulos", () => {
    expect(api.getRegistrableDomain("www.baixetorrenthd.org")).toBe("baixetorrenthd.org");
    expect(api.getRegistrableDomain("cdn.baixetorrenthd.org")).toBe("baixetorrenthd.org");
    expect(api.getRegistrableDomain("sub.itau.com.br")).toBe("itau.com.br");
    expect(api.getRegistrableDomain("shop.example.co.uk")).toBe("example.co.uk");
  });

  it("bloqueia window.open de anúncio mesmo após clique em link legítimo same-site", () => {
    const now = 100_000;
    const baseCtx = {
      currentHref: "https://www.baixetorrenthd.org/",
      lastTrustedTime: now - 120,
      now,
      lastTrustedAnchorHref: "https://www.baixetorrenthd.org/filme/",
      lastTrustedIsExplicitAllow: false,
    };

    // Caso exato que vazava: clique num link do próprio site dispara window.open para rede popunder
    expect(api.shouldAllowWindowOpen("https://wkbc21.com/pop?z=11426706", baseCtx)).toBe(false);
    expect(api.shouldAllowWindowOpen("about:blank", baseCtx)).toBe(false);
    expect(api.shouldAllowWindowOpen("", baseCtx)).toBe(false);

    // Sem gesto confiável recente, links externos genéricos também são bloqueados
    expect(
      api.shouldAllowWindowOpen("https://www.imdb.com/title/tt123", {
        currentHref: "https://www.baixetorrenthd.org/",
        lastTrustedTime: now - 5000,
        now,
        lastTrustedAnchorHref: "https://www.imdb.com/title/tt123",
        lastTrustedIsExplicitAllow: false,
      })
    ).toBe(false);

    // Casos legítimos devem continuar funcionando
    expect(
      api.shouldAllowWindowOpen("https://www.baixetorrenthd.org/detalhes", baseCtx)
    ).toBe(true);
    expect(api.shouldAllowWindowOpen("magnet:?xt=urn:btih:123456", baseCtx)).toBe(true);
    expect(api.shouldAllowWindowOpen("blob:https://www.baixetorrenthd.org/123", baseCtx)).toBe(
      true
    );
    expect(api.shouldAllowWindowOpen("https://accounts.google.com/o/oauth2/auth", baseCtx)).toBe(
      true
    );
    expect(
      api.shouldAllowWindowOpen("https://www.imdb.com/title/tt123/fullcredits", {
        ...baseCtx,
        lastTrustedAnchorHref: "https://www.imdb.com/title/tt123",
      })
    ).toBe(true);
  });

  it("bloqueia âncoras sintéticas/desconectadas/overlay preservando download, magnet e links clicados", () => {
    const now = 200_000;
    const ctx = {
      currentHref: "https://www.baixetorrenthd.org/",
      lastTrustedTime: now - 100,
      now,
    };

    // Âncora desconectada apontando para domínio popunder
    expect(
      api.shouldBlockSyntheticAnchor(
        {
          href: "https://wkbc21.com/pop",
          target: "_blank",
          hasDownload: false,
          isConnected: false,
          isOverlay: false,
          matchesClickedElement: false,
        },
        ctx
      )
    ).toBe(true);

    // Overlay transparente injetado sobre a página
    expect(
      api.shouldBlockSyntheticAnchor(
        {
          href: "https://random-ad.xyz",
          target: "_blank",
          hasDownload: false,
          isConnected: true,
          isOverlay: true,
          matchesClickedElement: true,
        },
        ctx
      )
    ).toBe(true);

    // Download explícito cross-origin, magnet, same-site e link externo realmente clicado passam
    expect(
      api.shouldBlockSyntheticAnchor(
        {
          href: "https://cdn.other.com/f.torrent",
          target: "_blank",
          hasDownload: true,
          isConnected: false,
          isOverlay: false,
          matchesClickedElement: false,
        },
        ctx
      )
    ).toBe(false);

    expect(
      api.shouldBlockSyntheticAnchor(
        {
          href: "magnet:?xt=urn:btih:abcdef",
          target: "",
          hasDownload: false,
          isConnected: false,
          isOverlay: false,
          matchesClickedElement: false,
        },
        ctx
      )
    ).toBe(false);

    expect(
      api.shouldBlockSyntheticAnchor(
        {
          href: "https://www.baixetorrenthd.org/outro-filme",
          target: "_blank",
          hasDownload: false,
          isConnected: false,
          isOverlay: false,
          matchesClickedElement: false,
        },
        ctx
      )
    ).toBe(false);

    expect(
      api.shouldBlockSyntheticAnchor(
        {
          href: "https://www.imdb.com/title/tt999",
          target: "_blank",
          hasDownload: false,
          isConnected: true,
          isOverlay: false,
          matchesClickedElement: true,
        },
        ctx
      )
    ).toBe(false);
  });

  it("trava window.aclib com configurable: false e respeita modo pausado", () => {
    let paused = false;
    const mockWin: Record<string, unknown> = {};
    api.installPopunderGlobals(mockWin, () => paused);

    mockWin.aclib = { runPop: () => "boom" };
    expect(mockWin.aclib).toBeUndefined();

    expect(() => {
      Object.defineProperty(mockWin, "aclib", { value: { runPop: () => "bypass" } });
    }).toThrow(TypeError);
    expect(mockWin.aclib).toBeUndefined();

    paused = true;
    expect((mockWin.aclib as { runPop: () => string }).runPop()).toBe("boom");
  });

  it("inclui regras curadas de redes popunder em ruleset_popups.json e popup-domains.js", () => {
    const raw = fs.readFileSync(POPUPS_RULESET_PATH, "utf8");
    const rules = JSON.parse(raw) as Array<{
      id: number;
      action?: { type?: string };
      condition?: { requestDomains?: string[]; resourceTypes?: string[]; domainType?: string };
    }>;

    expect(Array.isArray(rules)).toBe(true);
    const thirdPartyPopRule = rules.find(
      (r) =>
        r.action?.type === "block" &&
        r.condition?.domainType === "thirdParty" &&
        r.condition?.requestDomains?.includes("wkbc21.com")
    );
    const mainFramePopRule = rules.find(
      (r) =>
        r.action?.type === "block" &&
        r.condition?.resourceTypes?.includes("main_frame") &&
        r.condition?.requestDomains?.includes("wkbc21.com")
    );

    expect(thirdPartyPopRule?.condition?.requestDomains).toEqual(
      expect.arrayContaining([
        "wkbc21.com",
        "wkbc42.com",
        "acscdn.com",
        "adcash.com",
        "directyp.org",
        "aarems.org",
        "nresystems.com",
      ])
    );
    expect(mainFramePopRule?.condition?.requestDomains).toEqual(
      expect.arrayContaining([
        "wkbc21.com",
        "wkbc42.com",
        "popads.net",
        "popcash.net",
        "directyp.org",
        "aarems.org",
        "nresystems.com",
      ])
    );

    const popupDomainsSrc = fs.readFileSync(POPUP_DOMAINS_PATH, "utf8");
    expect(popupDomainsSrc).toContain("COMPILED_POPUP_DOMAINS");
    expect(popupDomainsSrc).toContain("wkbc21.com");
    expect(popupDomainsSrc).toContain("directyp.org");
    expect(popupDomainsSrc).toContain("aarems.org");
    expect(popupDomainsSrc).toContain("nresystems.com");
  });

  it("bloqueia rajada de history.pushState sem gesto (back-button hijack) e inclui LGPD do G1 em ruleset_cookies.json", () => {
    const now = 500_000;
    expect(api.shouldBlockPushStateBurst([now - 400, now - 200, now], now, false)).toBe(true);
    expect(api.shouldBlockPushStateBurst([now - 400, now - 200, now], now, true)).toBe(false);
    expect(api.shouldBlockPushStateBurst([now - 4000, now - 200, now], now, false)).toBe(false);

    const cookieRules = JSON.parse(fs.readFileSync(COOKIES_RULESET_PATH, "utf8")) as Array<{
      id: number;
      condition?: { urlFilter?: string; requestDomains?: string[] };
    }>;
    expect(
      cookieRules.some(
        (r) =>
          r.condition?.requestDomains?.includes("s3.glbimg.com") &&
          r.condition?.urlFilter?.includes("lgpd-lib")
      )
    ).toBe(true);
    expect(
      cookieRules.some((r) => r.condition?.urlFilter?.includes("tag.goadopt.io"))
    ).toBe(true);
    expect(
      cookieRules.some((r) =>
        r.condition?.urlFilter?.includes("fundingchoicesmessages.google.com")
      )
    ).toBe(true);
  });

  it("aplica heurística de popunder em perfil Máximo preservando cliques externos legítimos", () => {
    // Unknown third-party ad domain opened rapidly from strict site -> close
    expect(
      shouldClosePopunderTab({
        openerDomain: "www.redecanais.is",
        openerProfile: "strict",
        targetUrl: "https://brand-new-popunder-999.xyz/go",
        isKnownPopupHost: false,
        trustedLinkDomain: null,
        createdAgeMs: 450,
      })
    ).toEqual({ shouldClose: true, reason: "strict-heuristic" });

    // Same-site navigation -> keep open
    expect(
      shouldClosePopunderTab({
        openerDomain: "www.redecanais.is",
        openerProfile: "strict",
        targetUrl: "https://redecanais.is/filmes",
        isKnownPopupHost: false,
        trustedLinkDomain: null,
        createdAgeMs: 450,
      }).shouldClose
    ).toBe(false);

    // Safe OAuth/social popup -> keep open
    expect(
      shouldClosePopunderTab({
        openerDomain: "www.redecanais.is",
        openerProfile: "strict",
        targetUrl: "https://accounts.google.com/o/oauth2/auth",
        isKnownPopupHost: false,
        trustedLinkDomain: null,
        createdAgeMs: 450,
      }).shouldClose
    ).toBe(false);

    // Genuinely clicked external link -> keep open
    expect(
      shouldClosePopunderTab({
        openerDomain: "www.redecanais.is",
        openerProfile: "strict",
        targetUrl: "https://redetoons.vip/",
        isKnownPopupHost: false,
        trustedLinkDomain: "redetoons.vip",
        createdAgeMs: 450,
      }).shouldClose
    ).toBe(false);

    // Tab older than 8s -> keep open
    expect(
      shouldClosePopunderTab({
        openerDomain: "www.redecanais.is",
        openerProfile: "strict",
        targetUrl: "https://brand-new-popunder-999.xyz/go",
        isKnownPopupHost: false,
        trustedLinkDomain: null,
        createdAgeMs: 9000,
      }).shouldClose
    ).toBe(false);

    // Balanced/safe profiles don't close unknown domains heuristically
    expect(
      shouldClosePopunderTab({
        openerDomain: "noticias.exemplo.com.br",
        openerProfile: "balanced",
        targetUrl: "https://parceiro.exemplo.com/",
        isKnownPopupHost: false,
        trustedLinkDomain: null,
        createdAgeMs: 200,
      }).shouldClose
    ).toBe(false);

    // Known popup host always closes
    expect(
      shouldClosePopunderTab({
        openerDomain: "noticias.exemplo.com.br",
        openerProfile: "balanced",
        targetUrl: "https://directyp.org/ad",
        isKnownPopupHost: true,
        trustedLinkDomain: "directyp.org",
        createdAgeMs: 200,
      })
    ).toEqual({ shouldClose: true, reason: "known-popup-host" });
  });
});
