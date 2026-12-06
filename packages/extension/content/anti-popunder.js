(() => {
  if (window.__proBlockerMainInstalled) return;
  window.__proBlockerMainInstalled = true;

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

  // 2. Neutralize common anti-adblock bait flags safely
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

  for (const globalName of ["_pop", "popns", "atOptions", "aclib"]) {
    try {
      Object.defineProperty(window, globalName, {
        configurable: true,
        get: () => undefined,
        set: () => {},
      });
    } catch {
      // Ignore
    }
  }

  // 3. Guard window.open against click-hijacking / popunder redirects
  const nativeOpen = window.open.bind(window);
  let lastClickTarget = null;
  let lastClickTime = 0;

  window.addEventListener(
    "pointerdown",
    (ev) => {
      lastClickTarget = ev.target;
      lastClickTime = Date.now();
    },
    true
  );

  function isSameSite(rawUrl) {
    if (!rawUrl || rawUrl === "about:blank") return false;
    try {
      const target = new URL(rawUrl, location.href);
      return target.hostname === location.hostname;
    } catch {
      return false;
    }
  }

  function clickedExplicitLink() {
    if (!lastClickTarget || Date.now() - lastClickTime > 1200) return false;
    const el =
      lastClickTarget instanceof Element
        ? lastClickTarget.closest("a[href], button[data-allow-popup]")
        : null;
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const coversScreen =
      rect.width >= window.innerWidth * 0.75 &&
      rect.height >= window.innerHeight * 0.75;
    return !coversScreen;
  }

  window.open = function guardedOpen(url, target, features) {
    if (isPaused()) {
      return nativeOpen(url, target, features);
    }

    const urlStr = typeof url === "string" ? url : String(url ?? "");
    const sameOrigin = isSameSite(urlStr);

    if (sameOrigin || clickedExplicitLink()) {
      return nativeOpen(url, target, features);
    }

    return {
      closed: true,
      close() {},
      focus() {},
      blur() {},
      postMessage() {},
      document: { write() {}, close() {} },
    };
  };
})();