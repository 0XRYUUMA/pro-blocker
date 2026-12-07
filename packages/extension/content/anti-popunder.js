(() => {
  const IS_TEST_MODE = Boolean(globalThis.__PRO_BLOCKER_TEST_MODE__);
  if (!IS_TEST_MODE && typeof window !== "undefined") {
    if (window.__proBlockerMainInstalled) return;
    window.__proBlockerMainInstalled = true;
  }

  const GESTURE_WINDOW_MS = 1500;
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

  const SAFE_POPUP_DOMAINS = [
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

  const POPUNDER_GLOBALS = [
    "_pop",
    "popns",
    "atOptions",
    "aclib",
    "popMagic",
    "betterJsPop",
    "exoPop",
    "adsbyjuicy",
    "zfgloadedpopup",
    "zfgloadedpushopt",
    "p_pop",
    "AdProvider",
  ];

  function getRegistrableDomain(hostname) {
    const clean = String(hostname ?? "").trim().toLowerCase().replace(/\.+$/, "");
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

  function isAllowedNonHttpScheme(rawUrl) {
    const trimmed = String(rawUrl ?? "").trim();
    return /^(?:magnet|mailto|tel|blob|data):/i.test(trimmed);
  }

  function isSameSiteUrl(rawUrl, currentHref = "https://localhost/") {
    const trimmed = String(rawUrl ?? "").trim();
    if (!trimmed || trimmed.toLowerCase() === "about:blank") return false;
    try {
      const current = new URL(currentHref);
      const target = new URL(trimmed, current.href);
      if (target.protocol !== "http:" && target.protocol !== "https:") {
        return false;
      }
      return getRegistrableDomain(target.hostname) === getRegistrableDomain(current.hostname);
    } catch {
      return false;
    }
  }

  function isSafePopupDomain(hostname) {
    const clean = String(hostname ?? "").trim().toLowerCase().replace(/\.+$/, "");
    if (!clean) return false;
    for (const domain of SAFE_POPUP_DOMAINS) {
      if (clean === domain || clean.endsWith(`.${domain}`)) {
        return true;
      }
    }
    return false;
  }

  function shouldAllowWindowOpen(urlStr, ctx = {}) {
    const trimmed = typeof urlStr === "string" ? urlStr.trim() : String(urlStr ?? "").trim();
    const currentHref = ctx.currentHref || "https://localhost/";
    const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
    const lastTrustedTime = Number(ctx.lastTrustedTime || 0);
    const freshGesture =
      lastTrustedTime > 0 && now - lastTrustedTime >= 0 && now - lastTrustedTime <= GESTURE_WINDOW_MS;

    if (isAllowedNonHttpScheme(trimmed)) return true;

    if (!trimmed || trimmed.toLowerCase() === "about:blank") {
      return Boolean(freshGesture && ctx.lastTrustedIsExplicitAllow);
    }

    if (isSameSiteUrl(trimmed, currentHref)) return true;

    let targetUrl;
    try {
      targetUrl = new URL(trimmed, currentHref);
    } catch {
      return false;
    }

    if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") {
      return false;
    }

    if (!freshGesture) return false;
    if (ctx.lastTrustedIsExplicitAllow) return true;
    if (isSafePopupDomain(targetUrl.hostname)) return true;

    if (ctx.lastTrustedAnchorHref) {
      try {
        const anchorUrl = new URL(ctx.lastTrustedAnchorHref, currentHref);
        if (getRegistrableDomain(anchorUrl.hostname) === getRegistrableDomain(targetUrl.hostname)) {
          return true;
        }
      } catch {
        // Ignore malformed clicked href
      }
    }

    return false;
  }

  function shouldBlockSyntheticAnchor(anchorInfo = {}, ctx = {}) {
    const href = typeof anchorInfo.href === "string" ? anchorInfo.href.trim() : "";
    const currentHref = ctx.currentHref || "https://localhost/";

    if (!href || anchorInfo.hasDownload || isAllowedNonHttpScheme(href)) {
      return false;
    }
    if (isSameSiteUrl(href, currentHref)) {
      return false;
    }

    let targetUrl;
    try {
      targetUrl = new URL(href, currentHref);
    } catch {
      return false;
    }

    if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") {
      return false;
    }

    if (anchorInfo.isOverlay) return true;

    const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
    const lastTrustedTime = Number(ctx.lastTrustedTime || 0);
    const freshGesture =
      lastTrustedTime > 0 && now - lastTrustedTime >= 0 && now - lastTrustedTime <= GESTURE_WINDOW_MS;

    if (isSafePopupDomain(targetUrl.hostname) && freshGesture) {
      return false;
    }

    const targetAttr =
      typeof anchorInfo.target === "string" ? anchorInfo.target.trim().toLowerCase() : "";

    if (!anchorInfo.isConnected || !anchorInfo.matchesClickedElement) {
      return true;
    }

    if (targetAttr && targetAttr !== "_self" && !anchorInfo.matchesClickedElement) {
      return true;
    }

    return false;
  }

  function shouldBlockPushStateBurst(timestamps, now = Date.now(), hasFreshGesture = false) {
    if (hasFreshGesture) return false;
    if (!Array.isArray(timestamps) || timestamps.length < 3) return false;
    let recentCount = 0;
    for (const ts of timestamps) {
      if (Number.isFinite(ts) && now - ts >= 0 && now - ts <= GESTURE_WINDOW_MS) {
        recentCount++;
      }
    }
    return recentCount >= 3;
  }

  function installPopunderGlobals(win, isPausedFn) {
    if (!win) return;
    for (const globalName of POPUNDER_GLOBALS) {
      let storedVal;
      try {
        if (globalName in win) {
          const existing = win[globalName];
          if (existing !== undefined) {
            storedVal = existing;
          }
        }
        Object.defineProperty(win, globalName, {
          configurable: false,
          enumerable: false,
          get() {
            return isPausedFn() ? storedVal : undefined;
          },
          set(val) {
            storedVal = val;
          },
        });
      } catch {
        // Ignore if already locked or non-configurable
      }
    }
  }

  if (IS_TEST_MODE) {
    globalThis.__proBlockerAntiPopunderApi = {
      POPUNDER_GLOBALS,
      getRegistrableDomain,
      isSameSiteUrl,
      isAllowedNonHttpScheme,
      isSafePopupDomain,
      shouldAllowWindowOpen,
      shouldBlockSyntheticAnchor,
      shouldBlockPushStateBurst,
      installPopunderGlobals,
    };
    return;
  }

  const isPaused = () =>
    document.documentElement?.dataset?.proBlockerPaused === "1" ||
    document.documentElement?.dataset?.proBlockerAntiPopunder === "0";

  // 1. Block showModal() on any <dialog> matched by user's saved cosmetic rules
  if (typeof HTMLDialogElement !== "undefined" && HTMLDialogElement.prototype.showModal) {
    const nativeShowModal = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function guardedShowModal() {
      if (this?.id !== "pro-blocker-picker-host" && !isPaused()) {
        try {
          const raw = document.documentElement?.dataset?.proBlockerSelectors;
          if (raw) {
            const selectors = JSON.parse(raw);
            for (const sel of selectors) {
              if (this.matches(sel)) {
                return;
              }
            }
          }
        } catch {
          // Ignore malformed selector
        }
      }
      return nativeShowModal.call(this);
    };
  }

  // 2. Neutralize common anti-adblock bait flags & lock popunder library globals
  const safeDefine = (obj, prop, value) => {
    try {
      Object.defineProperty(obj, prop, {
        configurable: true,
        get: () => value,
        set: () => {},
      });
    } catch {
      // Ignore non-configurable properties
    }
  };

  safeDefine(window, "canRunAds", true);
  safeDefine(window, "isAdBlockActive", false);
  safeDefine(window, "adBlockDetected", false);
  installPopunderGlobals(window, isPaused);

  // 3. Trusted-gesture tracking & invisible clickjack overlay anchor neutralization
  let lastTrustedTarget = null;
  let lastTrustedTime = 0;
  let lastTrustedAnchorHref = "";
  let lastTrustedIsExplicitAllow = false;

  function getGestureContext() {
    return {
      currentHref: location.href,
      lastTrustedTime,
      now: Date.now(),
      lastTrustedAnchorHref,
      lastTrustedIsExplicitAllow,
    };
  }

  function isSuspiciousOverlayAnchor(el) {
    if (typeof HTMLAnchorElement === "undefined" || !(el instanceof HTMLAnchorElement)) {
      return false;
    }
    const href = (el.getAttribute("href") || el.href || "").trim();
    if (!href || isAllowedNonHttpScheme(href) || isSameSiteUrl(href, location.href)) {
      return false;
    }
    let parsed;
    try {
      parsed = new URL(href, location.href);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (isSafePopupDomain(parsed.hostname)) {
      return false;
    }

    try {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const opacity = Number.parseFloat(style.opacity);
      if (
        (Number.isFinite(opacity) && opacity < 0.05) ||
        style.visibility === "hidden" ||
        style.display === "none" ||
        (rect.width <= 2 && rect.height <= 2)
      ) {
        return true;
      }

      const textLen = (el.textContent || "").trim().length;
      const coversViewport =
        rect.width >= window.innerWidth * 0.65 && rect.height >= window.innerHeight * 0.65;
      if (
        coversViewport &&
        textLen < 30 &&
        !el.querySelector("video, input, form, [role='dialog']")
      ) {
        return true;
      }

      const zIndex = Number.parseInt(style.zIndex, 10);
      const positioned = style.position === "fixed" || style.position === "absolute";
      const transparentBg =
        style.backgroundColor === "rgba(0, 0, 0, 0)" || style.backgroundColor === "transparent";
      const hasVisibleMedia = Boolean(el.querySelector("img, svg, picture, canvas, video, i"));

      if (
        positioned &&
        Number.isFinite(zIndex) &&
        zIndex >= 100 &&
        textLen === 0 &&
        !hasVisibleMedia &&
        transparentBg
      ) {
        return true;
      }
    } catch {
      return false;
    }

    return false;
  }

  let lastRuntimeBlockReportAt = 0;
  function notifyRuntimeBlock(kind, rawUrl = "") {
    if (typeof window === "undefined" || typeof CustomEvent === "undefined") return;
    const now = Date.now();
    if (now - lastRuntimeBlockReportAt < 150) return;
    lastRuntimeBlockReportAt = now;
    let fullUrl = String(rawUrl ?? "").trim();
    let host = location.hostname;
    if (fullUrl) {
      try {
        const parsed = new URL(fullUrl, location.href);
        fullUrl = parsed.href;
        host = parsed.hostname || host;
      } catch {
        // Keep rawUrl
      }
    } else {
      fullUrl = location.href;
    }
    try {
      window.dispatchEvent(
        new CustomEvent("pro-blocker:runtime-block", {
          detail: { kind, url: fullUrl, host },
        })
      );
    } catch {
      // Ignore event dispatch errors
    }
  }

  let lastTrustedLinkNoticeAt = 0;
  function notifyTrustedExternalLink(rawHref) {
    if (!rawHref || isSameSiteUrl(rawHref, location.href) || isAllowedNonHttpScheme(rawHref)) {
      return;
    }
    const now = Date.now();
    if (now - lastTrustedLinkNoticeAt < 100) return;
    try {
      const parsed = new URL(rawHref, location.href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
      lastTrustedLinkNoticeAt = now;
      window.dispatchEvent(
        new CustomEvent("pro-blocker:trusted-link", {
          detail: { host: parsed.hostname },
        })
      );
    } catch {
      // Ignore invalid href
    }
  }

  function recordTrustedPointer(ev) {
    if (!ev.isTrusted) return;
    const rawTarget = ev.target instanceof Element ? ev.target : null;
    const anchor = rawTarget?.closest?.("a[href]") ?? null;

    if (!isPaused() && anchor && isSuspiciousOverlayAnchor(anchor)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      notifyRuntimeBlock("overlay-anchor", anchor.href || "");
      anchor.remove();
      lastTrustedTarget = null;
      lastTrustedTime = 0;
      lastTrustedAnchorHref = "";
      lastTrustedIsExplicitAllow = false;
      return;
    }

    lastTrustedTarget = ev.target;
    lastTrustedTime = Date.now();
    lastTrustedAnchorHref = anchor?.href || "";
    lastTrustedIsExplicitAllow = Boolean(
      rawTarget?.closest?.("button[data-allow-popup], [data-allow-popup]")
    );

    if (!isPaused() && anchor?.href) {
      notifyTrustedExternalLink(anchor.href);
    }
  }

  function blockSuspiciousOverlayClick(ev) {
    if (isPaused()) return;
    const rawTarget = ev.target instanceof Element ? ev.target : null;
    const anchor = rawTarget?.closest?.("a[href]") ?? null;
    if (anchor && isSuspiciousOverlayAnchor(anchor)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      notifyRuntimeBlock("overlay-click", anchor.href || "");
      anchor.remove();
    }
  }

  window.addEventListener("pointerdown", recordTrustedPointer, true);
  window.addEventListener("mousedown", recordTrustedPointer, true);
  window.addEventListener("click", blockSuspiciousOverlayClick, true);
  window.addEventListener("auxclick", blockSuspiciousOverlayClick, true);

  function buildFakeWindowProxy(urlStr) {
    return {
      closed: false,
      close() {},
      focus() {},
      blur() {},
      postMessage() {},
      location: {
        href: urlStr,
        replace() {},
        assign() {},
      },
      document: {
        write() {},
        writeln() {},
        open() {},
        close() {},
      },
    };
  }

  function matchesTrustedTarget(el) {
    if (!el || !lastTrustedTarget || Date.now() - lastTrustedTime > GESTURE_WINDOW_MS) {
      return false;
    }
    if (el === lastTrustedTarget) return true;
    try {
      return typeof el.contains === "function" && lastTrustedTarget instanceof Node && el.contains(lastTrustedTarget);
    } catch {
      return false;
    }
  }

  function checkAndBlockAnchor(anchor) {
    const href = anchor.getAttribute("href") || anchor.href || "";
    const target = anchor.getAttribute("target") || anchor.target || "";
    return shouldBlockSyntheticAnchor(
      {
        href,
        target,
        hasDownload: typeof anchor.hasAttribute === "function" && anchor.hasAttribute("download"),
        isConnected: Boolean(anchor.isConnected),
        isOverlay: isSuspiciousOverlayAnchor(anchor),
        matchesClickedElement: matchesTrustedTarget(anchor),
      },
      getGestureContext()
    );
  }

  // 4. Multi-vector API guards (installable on main window and same-origin iframe contentWindows)
  function installWindowGuards(win) {
    if (!win || win.__proBlockerWindowGuarded) return;
    win.__proBlockerWindowGuarded = true;

    installPopunderGlobals(win, isPaused);

    if (typeof win.open === "function") {
      const nativeOpen = win.open.bind(win);
      win.open = function guardedOpen(url, target, features) {
        if (isPaused()) {
          return nativeOpen(url, target, features);
        }
        const urlStr = typeof url === "string" ? url : String(url ?? "");
        if (shouldAllowWindowOpen(urlStr, getGestureContext())) {
          return nativeOpen(url, target, features);
        }
        notifyRuntimeBlock("window-open", urlStr);
        return buildFakeWindowProxy(urlStr);
      };
    }

    if (win.HTMLAnchorElement?.prototype?.click) {
      const nativeAnchorClick = win.HTMLAnchorElement.prototype.click;
      win.HTMLAnchorElement.prototype.click = function guardedAnchorClick() {
        if (!isPaused() && checkAndBlockAnchor(this)) {
          notifyRuntimeBlock("synthetic-anchor", this.href || "");
          return;
        }
        return nativeAnchorClick.call(this);
      };
    }

    if (win.HTMLElement?.prototype?.click) {
      const nativeElClick = win.HTMLElement.prototype.click;
      win.HTMLElement.prototype.click = function guardedElementClick() {
        if (
          !isPaused() &&
          typeof win.HTMLAnchorElement !== "undefined" &&
          this instanceof win.HTMLAnchorElement &&
          checkAndBlockAnchor(this)
        ) {
          notifyRuntimeBlock("synthetic-anchor", this.href || "");
          return;
        }
        return nativeElClick.call(this);
      };
    }

    if (win.EventTarget?.prototype?.dispatchEvent) {
      const nativeDispatch = win.EventTarget.prototype.dispatchEvent;
      win.EventTarget.prototype.dispatchEvent = function guardedDispatchEvent(event) {
        if (
          !isPaused() &&
          typeof win.HTMLAnchorElement !== "undefined" &&
          this instanceof win.HTMLAnchorElement &&
          event?.type === "click" &&
          event?.isTrusted === false &&
          checkAndBlockAnchor(this)
        ) {
          notifyRuntimeBlock("synthetic-dispatch", this.href || "");
          return false;
        }
        return nativeDispatch.call(this, event);
      };
    }

    if (win.HTMLFormElement?.prototype) {
      const formProto = win.HTMLFormElement.prototype;
      const shouldBlockFormSubmit = (form) => {
        if (isPaused() || !form) return false;
        const target = (form.getAttribute?.("target") || form.target || "").trim().toLowerCase();
        if (!target || target === "_self") return false;
        const action = (form.getAttribute?.("action") || form.action || "").trim();
        if (!action || isAllowedNonHttpScheme(action) || isSameSiteUrl(action, location.href)) {
          return false;
        }
        let parsed;
        try {
          parsed = new URL(action, location.href);
        } catch {
          return false;
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
        if (isSafePopupDomain(parsed.hostname)) return false;
        return !matchesTrustedTarget(form);
      };

      if (typeof formProto.submit === "function") {
        const nativeSubmit = formProto.submit;
        formProto.submit = function guardedFormSubmit() {
          if (shouldBlockFormSubmit(this)) {
            notifyRuntimeBlock("form-popunder", this.action || "");
            return;
          }
          return nativeSubmit.call(this);
        };
      }
      if (typeof formProto.requestSubmit === "function") {
        const nativeRequestSubmit = formProto.requestSubmit;
        formProto.requestSubmit = function guardedFormRequestSubmit(submitter) {
          if (shouldBlockFormSubmit(this)) {
            notifyRuntimeBlock("form-popunder", this.action || "");
            return;
          }
          return nativeRequestSubmit.call(this, submitter);
        };
      }
    }

    if (win === window.top && win.history && typeof win.history.pushState === "function") {
      const nativePushState = win.history.pushState.bind(win.history);
      let pushStateTimestamps = [];
      win.history.pushState = function guardedPushState(state, unused, urlArg) {
        if (!isPaused()) {
          const now = Date.now();
          const hasFreshGesture = lastTrustedTime > 0 && now - lastTrustedTime <= GESTURE_WINDOW_MS;
          if (hasFreshGesture) {
            pushStateTimestamps = [];
          } else {
            pushStateTimestamps = pushStateTimestamps.filter((ts) => now - ts <= GESTURE_WINDOW_MS);
            pushStateTimestamps.push(now);
            if (shouldBlockPushStateBurst(pushStateTimestamps, now, false)) {
              notifyRuntimeBlock("history-hijack", typeof urlArg === "string" ? urlArg : location.href);
              return;
            }
          }
        }
        return nativePushState(state, unused, urlArg);
      };
    }

    if (typeof win.Notification !== "undefined" && typeof win.Notification.requestPermission === "function") {
      const nativeReqPerm = win.Notification.requestPermission.bind(win.Notification);
      win.Notification.requestPermission = function guardedRequestPermission(cb) {
        const safeProfile = document.documentElement?.dataset?.proBlockerProfile === "safe";
        const now = Date.now();
        const hasGesture = lastTrustedTime > 0 && now - lastTrustedTime <= 2000;
        if (!isPaused() && !safeProfile && !hasGesture) {
          notifyRuntimeBlock("notification-spam", location.href);
          if (typeof cb === "function") {
            try {
              cb("denied");
            } catch {
              // Ignore legacy callback error
            }
          }
          return Promise.resolve("denied");
        }
        return nativeReqPerm(cb);
      };
    }

    if (win.HTMLIFrameElement?.prototype) {
      try {
        const desc = Object.getOwnPropertyDescriptor(
          win.HTMLIFrameElement.prototype,
          "contentWindow"
        );
        if (desc?.get) {
          Object.defineProperty(win.HTMLIFrameElement.prototype, "contentWindow", {
            configurable: true,
            enumerable: desc.enumerable,
            get() {
              const childWin = desc.get.call(this);
              if (childWin) {
                try {
                  installWindowGuards(childWin);
                } catch {
                  // Cross-origin frame — already guarded by all_frames: true
                }
              }
              return childWin;
            },
          });
        }
      } catch {
        // Ignore if contentWindow property cannot be wrapped
      }
    }
  }

  installWindowGuards(window);
})();
