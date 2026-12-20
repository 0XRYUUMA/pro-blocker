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
import {
  REMOTE_DNR_RULE_ID_BASE,
  buildRemoteDnrRules,
  matchRemoteSiteRules,
  syncRemoteQuickfixes,
  validateRemoteQuickfixesPayload,
} from "../../extension/background/remote-updater.js";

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
    expect(detectDefaultProfile("www.redecanais.is").profile).toBe("strict");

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

    for (const stubName of ["google-ima.js", "fuckadblock.js"]) {
      const stubCode = fs.readFileSync(path.join(EXT_DIR, "resources", stubName), "utf8");
      expect(() => new vm.Script(stubCode)).not.toThrow();
    }
  });

  it("poda adPlacements/playerAds/adSlots em respostas SPA do YouTube Guard", () => {
    const ytCode = fs.readFileSync(path.join(EXT_DIR, "content/youtube-guard.js"), "utf8");
    const ctx: Record<string, unknown> = { globalThis: {}, console };
    (ctx.globalThis as Record<string, unknown>).__PRO_BLOCKER_TEST_MODE__ = true;
    vm.runInNewContext(ytCode, ctx);

    const api = (ctx.globalThis as Record<string, unknown>).__proBlockerYoutubeGuardApi as {
      pruneYoutubePlayerData: (obj: Record<string, unknown>) => boolean;
    };

    const payload = {
      videoDetails: { videoId: "abc" },
      adPlacements: [{ ad: 1 }],
      playerAds: [{ ad: 2 }],
      adSlots: [{ ad: 3 }],
      playerResponse: {
        adPlacements: [{ ad: 4 }],
        streamingData: { formats: [] },
      },
    };
    expect(api.pruneYoutubePlayerData(payload)).toBe(true);
    expect(payload).not.toHaveProperty("adPlacements");
    expect(payload).not.toHaveProperty("playerAds");
    expect(payload).not.toHaveProperty("adSlots");
    expect(payload.playerResponse).not.toHaveProperty("adPlacements");
    expect(payload.videoDetails).toEqual({ videoId: "abc" });
    expect(api.pruneYoutubePlayerData({ videoDetails: { videoId: "clean" } })).toBe(false);
  });

  it("expande CSS compacto e executa json-prune com wildcard no scriptlets-engine.js", () => {
    const scriptletsCode = fs.readFileSync(
      path.join(EXT_DIR, "content/scriptlets-engine.js"),
      "utf8"
    );
    expect(() => new vm.Script(scriptletsCode)).not.toThrow();

    const ctx: Record<string, unknown> = { globalThis: {}, console };
    (ctx.globalThis as Record<string, unknown>).__PRO_BLOCKER_TEST_MODE__ = true;
    vm.runInNewContext(scriptletsCode, ctx);

    const api = (ctx.globalThis as Record<string, unknown>).__proBlockerScriptletsApi as {
      expandCssEntry: (entry: string) => string;
      pruneJsonObject: (obj: unknown, propsRaw: string, requiredRaw?: string) => boolean;
      parsePattern: (raw: string) => RegExp | string | null;
      matchesPattern: (value: string, pattern: RegExp | string | null) => boolean;
      matchesAnySelector: (el: unknown, selectors: string[]) => boolean;
      enforceHiddenElement: (el: unknown) => boolean;
      restoreHiddenElement: (el: unknown) => void;
    };

    expect(api.expandCssEntry("#ad-slot")).toContain("#ad-slot::backdrop");
    expect(api.expandCssEntry("body { overflow: auto }")).toBe("body { overflow: auto }");

    const sample = {
      data: { items: [{ title: "ok", adTag: "x" }, { title: "ok2", adTag: "y" }] },
      adBreak: true,
    };
    expect(api.pruneJsonObject(sample, "adBreak data.items.[].adTag", "data.items")).toBe(true);
    expect(sample).not.toHaveProperty("adBreak");
    expect(sample.data.items[0]).not.toHaveProperty("adTag");
    expect(sample.data.items[1]).not.toHaveProperty("adTag");
    expect(sample.data.items[0]?.title).toBe("ok");

    // Regex pattern & active ad-gate <dialog> enforcement (RedeCanais)
    const popPat = api.parsePattern("/redirect\\.api|ads-gate|\\/iptv\\//i");
    expect(Object.prototype.toString.call(popPat)).toBe("[object RegExp]");
    expect((popPat as RegExp).flags).toBe("i");
    expect(api.matchesPattern("https://www.redecanais.is/iptv/", popPat)).toBe(true);
    expect(api.matchesPattern("https://www.redecanais.is/ads-gate.php", popPat)).toBe(true);
    expect(api.matchesPattern("https://www.redecanais.is/filmes/", popPat)).toBe(false);

    const styleStore = new Map<string, { value: string; priority: string }>();
    let closedCalled = false;
    let openAttrRemoved = false;
    const mockDialog = {
      tagName: "DIALOG",
      id: "rciln4fai",
      open: true,
      dataset: {} as Record<string, string>,
      matches: (sel: string) => sel === ".rc-ad-dlg" || sel === "dialog.rc-ad-dlg",
      close: () => {
        closedCalled = true;
        mockDialog.open = false;
      },
      hasAttribute: (attr: string) => attr === "open" && !openAttrRemoved,
      removeAttribute: (attr: string) => {
        if (attr === "open") openAttrRemoved = true;
      },
      style: {
        getPropertyValue: (p: string) => styleStore.get(p)?.value ?? "",
        getPropertyPriority: (p: string) => styleStore.get(p)?.priority ?? "",
        setProperty: (p: string, v: string, prio = "") => {
          styleStore.set(p, { value: v, priority: prio });
        },
        removeProperty: (p: string) => {
          styleStore.delete(p);
        },
      },
    };

    expect(api.matchesAnySelector(mockDialog, ["#other", ".rc-ad-dlg"])).toBe(true);
    expect(api.enforceHiddenElement(mockDialog)).toBe(true);
    expect(closedCalled).toBe(true);
    expect(openAttrRemoved).toBe(true);
    expect(mockDialog.dataset.proBlockerHidden).toBe("1");
    expect(styleStore.get("display")).toEqual({ value: "none", priority: "important" });
    expect(api.enforceHiddenElement(mockDialog)).toBe(false);

    api.restoreHiddenElement(mockDialog);
    expect(mockDialog.dataset.proBlockerHidden).toBeUndefined();
    expect(styleStore.has("display")).toBe(false);
  });

  it("compila regras de RedeCanais em site-rules-data.js, frame-rules-data.js, ruleset_quickfixes.json e manifest.json", () => {
    const loadBundle = (filename: string, globalVar: string) => {
      const code = fs.readFileSync(path.join(EXT_DIR, "rulesets", filename), "utf8");
      const sandbox: Record<string, unknown> = { window: {} };
      vm.runInNewContext(code, sandbox);
      return (sandbox.window as Record<string, unknown>)[globalVar] as {
        exact: Record<string, { s?: string[][]; c?: string[] }>;
        wildcard: Array<{ p: string; s?: string[][]; c?: string[] }>;
      };
    };

    const siteBundle = loadBundle("site-rules-data.js", "__PB_RULES__");
    const frameBundle = loadBundle("frame-rules-data.js", "__PB_FRAME_RULES__");

    for (const bundle of [siteBundle, frameBundle]) {
      const rc = bundle.wildcard.find((w) => w.p === "redecanais");
      expect(rc).toBeDefined();
      expect(rc?.c).toEqual(
        expect.arrayContaining([
          "dialog.rc-ad-dlg",
          ".rc-ad-dlg",
          "dialog:has(.rc-ad-abrir)",
          "dialog:has(.rc-pg)",
          "#rcFitaInstant",
          ".rc-modal-ui",
          "html { overflow-y: auto !important; height: auto !important; }",
          "body { overflow: visible !important; height: auto !important; position: static !important; }",
        ])
      );
      expect(rc?.s).toEqual(
        expect.arrayContaining([
          ["prevent-fetch", "/ads-gate\\.php/"],
          ["nowoif", "/redirect\\.api|ads-gate|\\/iptv\\//i"],
          ["aeld", "wheel", "preventDefault"],
        ])
      );
    }

    const quickfixesRules = JSON.parse(
      fs.readFileSync(path.join(EXT_DIR, "rulesets/ruleset_quickfixes.json"), "utf8")
    ) as Array<{ condition?: { urlFilter?: string } }>;
    expect(
      quickfixesRules.some((r) =>
        r.condition?.urlFilter?.includes("cdn.jsdelivr.net/npm/disable-devtool")
      )
    ).toBe(true);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8")
    ) as {
      permissions?: string[];
      content_scripts: Array<{
        js?: string[];
        all_frames?: boolean;
        world?: string;
      }>;
    };
    expect(manifest.permissions).toContain("alarms");
    const frameScriptEntry = manifest.content_scripts.find((entry) =>
      entry.js?.includes("content/scriptlets-engine.js")
    );
    expect(frameScriptEntry).toBeDefined();
    expect(frameScriptEntry?.all_frames).toBe(true);
    expect(frameScriptEntry?.world).toBe("MAIN");
    expect(frameScriptEntry?.js).toContain("rulesets/frame-rules-data.js");
  });

  it("detecta ad-gates comportamentais e destrava scroll sem prender body em overflow:auto", () => {
    const scriptletsCode = fs.readFileSync(
      path.join(EXT_DIR, "content/scriptlets-engine.js"),
      "utf8"
    );
    const ctx: Record<string, unknown> = { globalThis: {}, console };
    (ctx.globalThis as Record<string, unknown>).__PRO_BLOCKER_TEST_MODE__ = true;
    vm.runInNewContext(scriptletsCode, ctx);

    const api = (ctx.globalThis as Record<string, unknown>)
      .__proBlockerScriptletsApi as {
      enforceHiddenElement: (el: unknown) => boolean;
      isBehavioralAdGateElement: (el: unknown, win?: unknown) => boolean;
      unlockPageScroll: (doc: unknown, win?: unknown, removeInert?: boolean) => boolean;
    };

    const makeStyle = (initial: Record<string, string> = {}) => {
      const map = new Map<string, { value: string; priority: string }>();
      for (const [k, v] of Object.entries(initial)) {
        map.set(k, { value: v, priority: "" });
      }
      return {
        get overflow() {
          return map.get("overflow")?.value ?? "";
        },
        get overflowY() {
          return map.get("overflow-y")?.value ?? "";
        },
        get position() {
          return map.get("position")?.value ?? "";
        },
        get zIndex() {
          return map.get("z-index")?.value ?? "";
        },
        get touchAction() {
          return map.get("touch-action")?.value ?? "";
        },
        getPropertyValue: (p: string) => map.get(p)?.value ?? "",
        getPropertyPriority: (p: string) => map.get(p)?.priority ?? "",
        setProperty: (p: string, v: string, prio = "") => {
          map.set(p, { value: v, priority: prio });
        },
        removeProperty: (p: string) => {
          map.delete(p);
        },
        _map: map,
      };
    };

    const mockWin = {
      innerWidth: 1280,
      innerHeight: 720,
      getComputedStyle: (el: { style: unknown }) => el.style,
    };

    // 1. Randomized <dialog> ad-gate without known classes
    const randomDialog = {
      tagName: "DIALOG",
      id: "x91a",
      dataset: {},
      textContent: "Assista 4 anúncios e navegue sem anúncios por 20 minutos. Abrir anúncio",
      querySelector: () => null,
      style: makeStyle(),
    };
    expect(api.isBehavioralAdGateElement(randomDialog, mockWin)).toBe(true);

    // 2. Fixed high-z-index div overlay with "Abrir anúncio"
    const fixedDiv = {
      tagName: "DIV",
      id: "overlay99",
      dataset: {},
      textContent: "Carregando anúncio... Abrir anúncio",
      querySelector: () => null,
      style: makeStyle({ position: "fixed", "z-index": "2147483647" }),
      getBoundingClientRect: () => ({ width: 1280, height: 720 }),
    };
    expect(api.isBehavioralAdGateElement(fixedDiv, mockWin)).toBe(true);

    // 3. Rejects login modal with form/input, video container, or long content
    const loginDialog = {
      ...randomDialog,
      querySelector: (sel: string) => (sel.includes("form") ? {} : null),
    };
    expect(api.isBehavioralAdGateElement(loginDialog, mockWin)).toBe(false);

    const longArticle = {
      tagName: "DIV",
      id: "content",
      dataset: {},
      textContent: "Assista anúncios ".repeat(80),
      querySelector: () => null,
      style: makeStyle({ position: "fixed", "z-index": "9999" }),
      getBoundingClientRect: () => ({ width: 1280, height: 720 }),
    };
    expect(api.isBehavioralAdGateElement(longArticle, mockWin)).toBe(false);

    // 4. enforceHiddenElement refuses HTML and BODY
    const htmlEl = {
      tagName: "HTML",
      id: "",
      dataset: {},
      classList: { contains: () => true, remove: () => {} },
      style: makeStyle({ overflow: "hidden", "overflow-y": "hidden" }),
    };
    const bodyEl = {
      tagName: "BODY",
      id: "",
      dataset: {},
      classList: { contains: () => true, remove: () => {} },
      style: makeStyle({ overflow: "hidden", position: "fixed", "touch-action": "none" }),
    };
    expect(api.enforceHiddenElement(htmlEl)).toBe(false);
    expect(api.enforceHiddenElement(bodyEl)).toBe(false);

    // 5. unlockPageScroll sets overflow-y:auto on html and overflow:visible (not auto) on body + strips inert
    let inertRemoved = false;
    const inertMain = {
      id: "app",
      dataset: {},
      removeAttribute: (attr: string) => {
        if (attr === "inert") inertRemoved = true;
      },
    };
    const mockDoc = {
      documentElement: htmlEl,
      body: bodyEl,
      querySelectorAll: (sel: string) => (sel === "[inert]" ? [inertMain] : []),
    };

    expect(api.unlockPageScroll(mockDoc, mockWin, true)).toBe(true);
    expect(htmlEl.style._map.get("overflow-y")).toEqual({ value: "auto", priority: "important" });
    expect(bodyEl.style._map.get("overflow")).toEqual({ value: "visible", priority: "important" });
    expect(bodyEl.style._map.get("position")).toEqual({ value: "static", priority: "important" });
    expect(bodyEl.style._map.get("touch-action")).toEqual({ value: "auto", priority: "important" });
    expect(inertRemoved).toBe(true);
  });

  it("valida remote-quickfixes.json e rejeita payloads ou scriptlets maliciosos", () => {
    const rawRemote = JSON.parse(
      fs.readFileSync(path.join(EXT_DIR, "rulesets/remote-quickfixes.json"), "utf8")
    );
    const validated = validateRemoteQuickfixesPayload(rawRemote);
    expect(validated).not.toBeNull();
    expect(validated?.popupDomains).toContain("directyp.org");

    const dnrRules = buildRemoteDnrRules(validated);
    expect(dnrRules.length).toBeGreaterThan(0);
    expect(dnrRules[0]?.id).toBe(REMOTE_DNR_RULE_ID_BASE + 1);

    const matched = matchRemoteSiteRules(validated, "www.redecanais.is");
    expect(matched.c).toContain(".rc-ad-dlg");
    expect(matched.s.some((s) => s[0] === "nowoif")).toBe(true);

    const globoMatched = matchRemoteSiteRules(validated, "valor.globo.com");
    expect(globoMatched.c).toContain(".banner-fix-cls");
    expect(globoMatched.c).toContain("glb-ad");
    expect(globoMatched.c).toContain('[data-ad-unit]');

    // Invalid schemaVersion
    expect(validateRemoteQuickfixesPayload({ schemaVersion: 2 })).toBeNull();

    // Disallowed scriptlet, regexFilter, and redirect action are stripped safely
    const hostile = validateRemoteQuickfixesPayload({
      schemaVersion: 1,
      siteRules: {
        exact: {
          "evil.example": {
            s: [
              ["eval-arbitrary-js", "alert(1)"],
              ["set-constant", "ads", "false"],
            ],
            c: [".ad-box"],
          },
        },
        wildcard: [],
      },
      dnrRules: [
        {
          priority: 10,
          action: { type: "redirect", redirect: { url: "https://evil.com" } },
          condition: { urlFilter: "||example.com^" },
        },
        {
          priority: 10,
          action: { type: "block" },
          condition: { regexFilter: ".*" },
        },
        {
          priority: 10,
          action: { type: "block" },
          condition: { urlFilter: "||tracker.example^", domainType: "thirdParty" },
        },
      ],
    });
    expect(hostile?.siteRules.exact["evil.example"]?.s).toEqual([
      ["set-constant", "ads", "false"],
    ]);
    expect(hostile?.dnrRules).toHaveLength(1);
    expect(hostile?.dnrRules[0]?.condition.urlFilter).toBe("||tracker.example^");
  });

  it("usa fallback local de rulesets/remote-quickfixes.json quando o remoto retorna HTTP 404", async () => {
    const bundledRaw = JSON.parse(
      fs.readFileSync(path.join(EXT_DIR, "rulesets/remote-quickfixes.json"), "utf8")
    );
    const originalFetch = globalThis.fetch;
    const originalChrome = (globalThis as { chrome?: unknown }).chrome;
    const storageMap = new Map<string, unknown>();
    let updatedDnrRules: unknown[] = [];

    try {
      (globalThis as { chrome: unknown }).chrome = {
        runtime: {
          getURL: (p: string) => `chrome-extension://test-id/${p}`,
        },
        storage: {
          local: {
            get: async (key: string) => ({ [key]: storageMap.get(key) }),
            set: async (obj: Record<string, unknown>) => {
              for (const [k, v] of Object.entries(obj)) {
                storageMap.set(k, v);
              }
            },
          },
        },
        declarativeNetRequest: {
          updateDynamicRules: async ({ addRules }: { addRules: unknown[] }) => {
            updatedDnrRules = addRules;
          },
        },
      };

      globalThis.fetch = (async (url: string | URL | Request) => {
        const href = String(url);
        if (href.startsWith("chrome-extension://test-id/rulesets/remote-quickfixes.json")) {
          return new Response(JSON.stringify(bundledRaw), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const summary = await syncRemoteQuickfixes({ force: true });
      expect(summary.lastError).toBeNull();
      expect(summary.remoteError).toBe("HTTP 404");
      expect(summary.source).toBe("bundled");
      expect(summary.counts.exactSites).toBeGreaterThanOrEqual(2);
      expect(updatedDnrRules.length).toBeGreaterThan(0);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalChrome === undefined) {
        delete (globalThis as { chrome?: unknown }).chrome;
      } else {
        (globalThis as { chrome?: unknown }).chrome = originalChrome;
      }
    }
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
