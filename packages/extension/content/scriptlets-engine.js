(() => {
  if (window.__proBlockerScriptletsInstalled) return;
  window.__proBlockerScriptletsInstalled = true;

  try {
    if (
      sessionStorage.getItem("__pb_scriptlets_off") === "1" ||
      document.documentElement?.dataset?.proBlockerScriptlets === "0" ||
      document.documentElement?.dataset?.proBlockerPaused === "1"
    ) {
      return;
    }
  } catch {
    // Ignore sandboxed frames without sessionStorage
  }

  const bundle = window.__PB_RULES__;
  if (!bundle) return;

  const hostname = location.hostname.toLowerCase();
  if (!hostname) return;

  function parsePattern(raw) {
    if (!raw) return null;
    if (raw.startsWith("/") && raw.lastIndexOf("/") > 0) {
      const last = raw.lastIndexOf("/");
      try {
        return new RegExp(raw.slice(1, last), raw.slice(last + 1));
      } catch {
        return null;
      }
    }
    return raw;
  }

  function matchesPattern(value, pattern) {
    if (!pattern) return true;
    if (pattern instanceof RegExp) return pattern.test(value);
    return value.includes(pattern);
  }

  function parseConstantValue(raw) {
    switch (raw) {
      case "undefined":
        return undefined;
      case "false":
        return false;
      case "true":
        return true;
      case "null":
        return null;
      case "0":
        return 0;
      case "1":
        return 1;
      case "''":
      case '""':
      case "emptyStr":
        return "";
      case "emptyObj":
        return {};
      case "emptyArr":
        return [];
      case "noopFunc":
        return () => {};
      case "trueFunc":
        return () => true;
      case "falseFunc":
        return () => false;
      default: {
        const num = Number(raw);
        return Number.isFinite(num) && raw.trim() !== "" ? num : raw;
      }
    }
  }

  function setConstant(chain, rawValue) {
    if (!chain) return;
    const val = parseConstantValue(rawValue);
    const parts = chain.split(".");
    let owner = window;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!owner[key] || typeof owner[key] !== "object") {
        owner[key] = {};
      }
      owner = owner[key];
    }
    const prop = parts[parts.length - 1];
    try {
      Object.defineProperty(owner, prop, {
        configurable: true,
        get: () => val,
        set: () => {},
      });
    } catch {
      // Ignore non-configurable properties
    }
  }

  function abortOnPropertyRead(chain) {
    if (!chain) return;
    const parts = chain.split(".");
    let owner = window;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!owner[key] || typeof owner[key] !== "object") {
        owner[key] = {};
      }
      owner = owner[key];
    }
    const prop = parts[parts.length - 1];
    const magic = `ProBlockerAbort_${Math.random().toString(36).slice(2)}`;
    try {
      Object.defineProperty(owner, prop, {
        configurable: true,
        get() {
          throw new ReferenceError(magic);
        },
        set() {},
      });
    } catch {
      // Ignore
    }
  }

  function setCookie(name, value) {
    if (!name) return;
    try {
      document.cookie = `${name}=${value ?? "1"}; path=/; max-age=86400; SameSite=Lax`;
    } catch {
      // Ignore restricted cookie contexts
    }
  }

  function setStorageItem(storage, key, value) {
    if (!key) return;
    try {
      if (value === "$remove$") {
        storage.removeItem(key);
      } else {
        storage.setItem(key, value ?? "1");
      }
    } catch {
      // Ignore storage quota / sandbox restrictions
    }
  }

  function preventFetch(propsNeedle) {
    if (typeof window.fetch !== "function") return;
    const nativeFetch = window.fetch.bind(window);
    const needle = propsNeedle ?? "";
    const isModeNoCors = needle.includes("mode:no-cors");
    const urlPattern = isModeNoCors ? null : parsePattern(needle);

    window.fetch = function guardedFetch(input, init) {
      try {
        if (isModeNoCors && init?.mode === "no-cors") {
          return Promise.resolve(new Response("", { status: 200 }));
        }
        if (urlPattern) {
          const url = typeof input === "string" ? input : input?.url ?? "";
          if (matchesPattern(url, urlPattern)) {
            return Promise.resolve(new Response("", { status: 200 }));
          }
        }
      } catch {
        // Fall through to native fetch
      }
      return nativeFetch(input, init);
    };
  }

  function preventSetTimeout(needleRaw, delayRaw) {
    const nativeSetTimeout = window.setTimeout.bind(window);
    const pattern = parsePattern(needleRaw);
    const targetDelay = delayRaw !== undefined && delayRaw !== "" ? Number(delayRaw) : null;

    window.setTimeout = function guardedSetTimeout(fn, delay, ...rest) {
      try {
        const fnStr = typeof fn === "function" ? Function.prototype.toString.call(fn) : String(fn ?? "");
        const delayMatch = targetDelay === null || Number(delay) === targetDelay;
        if (delayMatch && matchesPattern(fnStr, pattern)) {
          return 0;
        }
      } catch {
        // Ignore
      }
      return nativeSetTimeout(fn, delay, ...rest);
    };
  }

  function defuseAddEventListener(typeNeedleRaw, listenerNeedleRaw) {
    const typePat = parsePattern(typeNeedleRaw);
    const fnPat = parsePattern(listenerNeedleRaw);
    const nativeAdd = EventTarget.prototype.addEventListener;

    EventTarget.prototype.addEventListener = function guardedAdd(type, listener, options) {
      try {
        if (matchesPattern(String(type ?? ""), typePat)) {
          if (!fnPat) return;
          const fnStr =
            typeof listener === "function"
              ? Function.prototype.toString.call(listener)
              : String(listener ?? "");
          if (matchesPattern(fnStr, fnPat)) return;
        }
      } catch {
        // Ignore
      }
      return nativeAdd.call(this, type, listener, options);
    };
  }

  function removeAttr(attrsRaw, selector) {
    if (!attrsRaw || !selector) return;
    const attrs = attrsRaw.split("|").map((a) => a.trim()).filter(Boolean);
    const sweep = () => {
      try {
        for (const el of document.querySelectorAll(selector)) {
          for (const attr of attrs) {
            if (el.hasAttribute(attr)) el.removeAttribute(attr);
          }
        }
      } catch {
        // Ignore
      }
    };
    sweep();
    const obs = new MutationObserver(sweep);
    if (document.documentElement) {
      obs.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: attrs,
      });
    }
    window.addEventListener("DOMContentLoaded", sweep, { once: true });
  }

  function noWindowOpenIf(patternRaw) {
    const pat = parsePattern(patternRaw);
    const nativeOpen = window.open.bind(window);
    window.open = function guardedOpen(url, target, features) {
      const urlStr = String(url ?? "");
      if (matchesPattern(urlStr, pat)) {
        return { closed: true, close() {}, focus() {}, blur() {} };
      }
      return nativeOpen(url, target, features);
    };
  }

  function executeScriptlet(entry) {
    const [name, arg1, arg2] = entry;
    switch (name) {
      case "set-cookie":
      case "set-cookie-reload":
        setCookie(arg1, arg2);
        return true;
      case "set-local-storage-item":
        setStorageItem(window.localStorage, arg1, arg2);
        return true;
      case "set-session-storage-item":
        setStorageItem(window.sessionStorage, arg1, arg2);
        return true;
      case "set-constant":
      case "set":
        setConstant(arg1, arg2);
        return true;
      case "abort-on-property-read":
      case "aopr":
        abortOnPropertyRead(arg1);
        return true;
      case "prevent-fetch":
      case "no-fetch-if":
        preventFetch(arg1);
        return true;
      case "prevent-setTimeout":
      case "no-setTimeout-if":
      case "nostif":
        preventSetTimeout(arg1, arg2);
        return true;
      case "addEventListener-defuser":
      case "aeld":
        defuseAddEventListener(arg1, arg2);
        return true;
      case "remove-attr":
      case "ra":
        removeAttr(arg1, arg2);
        return true;
      case "no-window-open-if":
      case "nowoif":
        noWindowOpenIf(arg1);
        return true;
      default:
        return false;
    }
  }

  // Match exact hostname (including parent domain) + wildcard TLD prefixes (e.g., redecanais* matches redecanaisby.me)
  const matchedScriptlets = [];
  const matchedCss = [];

  const parts = hostname.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const candidate = parts.slice(i).join(".");
    const hit = bundle.exact?.[candidate];
    if (hit) {
      if (hit.s) matchedScriptlets.push(...hit.s);
      if (hit.c) matchedCss.push(...hit.c);
    }
  }

  const hostWithoutWww = hostname.replace(/^www\d*\./, "");
  for (const wc of bundle.wildcard ?? []) {
    if (
      hostWithoutWww === wc.p ||
      hostWithoutWww.startsWith(`${wc.p}.`) ||
      hostWithoutWww.startsWith(wc.p)
    ) {
      if (wc.s) matchedScriptlets.push(...wc.s);
      if (wc.c) matchedCss.push(...wc.c);
    }
  }

  let executedCount = 0;
  for (const s of matchedScriptlets) {
    if (executeScriptlet(s)) executedCount++;
  }

  // Inject compiled site-specific CSS immediately at document_start
  if (matchedCss.length > 0) {
    const style = document.createElement("style");
    style.id = "pro-blocker-compiled-css";
    style.textContent = matchedCss.join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  // Also neutralize any modal <dialog> matching compiled #id / .class rules immediately
  const blockedDialogSelectors = matchedCss
    .map((rule) => rule.split(",")[0]?.trim())
    .filter((sel) => sel && !sel.includes("{") && !sel.includes("html") && !sel.includes("body"));

  if (blockedDialogSelectors.length > 0 && typeof HTMLDialogElement !== "undefined") {
    const nativeShowModal = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function guardedCompiledShowModal() {
      if (this?.id !== "pro-blocker-picker-host") {
        for (const sel of blockedDialogSelectors) {
          try {
            if (this.matches(sel)) return;
          } catch {
            // Ignore
          }
        }
      }
      return nativeShowModal.call(this);
    };
  }

  if (document.documentElement) {
    document.documentElement.dataset.proBlockerScriptletsCount = String(executedCount);
  }
})();
