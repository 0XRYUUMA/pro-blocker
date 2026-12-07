(() => {
  const IS_TEST_MODE = Boolean(globalThis.__PRO_BLOCKER_TEST_MODE__);
  if (!IS_TEST_MODE && typeof window !== "undefined") {
    if (window.__proBlockerScriptletsInstalled) return;
    window.__proBlockerScriptletsInstalled = true;
  }

  const ABORT_MAGIC = `ProBlockerAbort_${Math.random().toString(36).slice(2)}`;
  let abortSilencerInstalled = false;

  function ensureAbortErrorSilencer() {
    if (abortSilencerInstalled || typeof window === "undefined" || !window.addEventListener) return;
    abortSilencerInstalled = true;
    window.addEventListener(
      "error",
      (ev) => {
        const msg = String(ev?.message || ev?.error?.message || "");
        if (msg.includes(ABORT_MAGIC)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        }
      },
      true
    );
  }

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

  function expandCssEntry(entry) {
    const trimmed = String(entry ?? "").trim();
    if (!trimmed) return "";
    if (trimmed.includes("{")) {
      return trimmed;
    }
    return `${trimmed}, ${trimmed}::backdrop { display: none !important; visibility: hidden !important; pointer-events: none !important; }`;
  }

  function hasJsonPath(obj, pathStr) {
    if (!obj || typeof obj !== "object" || !pathStr) return false;
    const segments = pathStr.split(".").filter(Boolean);
    const check = (curr, idx) => {
      if (curr === null || curr === undefined) return false;
      if (idx === segments.length) return true;
      const seg = segments[idx];
      if (seg === "[]" || seg === "*") {
        if (Array.isArray(curr)) {
          return curr.some((item) => check(item, idx + 1));
        }
        if (typeof curr === "object") {
          return Object.values(curr).some((val) => check(val, idx + 1));
        }
        return false;
      }
      if (typeof curr !== "object" || !(seg in curr)) return false;
      return check(curr[seg], idx + 1);
    };
    return check(obj, 0);
  }

  function deleteJsonPath(obj, pathStr) {
    if (!obj || typeof obj !== "object" || !pathStr) return false;
    const segments = pathStr.split(".").filter(Boolean);
    let pruned = false;

    const walk = (curr, idx) => {
      if (!curr || typeof curr !== "object" || idx >= segments.length) return;
      const seg = segments[idx];
      const isLast = idx === segments.length - 1;

      if (seg === "[]" || seg === "*") {
        if (Array.isArray(curr)) {
          for (const item of curr) {
            if (!isLast) walk(item, idx + 1);
          }
        } else {
          for (const val of Object.values(curr)) {
            if (!isLast) walk(val, idx + 1);
          }
        }
        return;
      }

      if (isLast) {
        if (Object.prototype.hasOwnProperty.call(curr, seg)) {
          delete curr[seg];
          pruned = true;
        }
        return;
      }

      if (seg in curr) {
        walk(curr[seg], idx + 1);
      }
    };

    walk(obj, 0);
    return pruned;
  }

  function pruneJsonObject(obj, propsRaw, requiredRaw = "") {
    if (!obj || typeof obj !== "object" || typeof propsRaw !== "string") return false;
    const props = propsRaw.split(/\s+/).map((s) => s.trim()).filter(Boolean);
    if (props.length === 0) return false;

    if (requiredRaw && typeof requiredRaw === "string") {
      const reqs = requiredRaw.split(/\s+/).map((s) => s.trim()).filter(Boolean);
      if (reqs.length > 0 && !reqs.some((r) => hasJsonPath(obj, r))) {
        return false;
      }
    }

    let modified = false;
    for (const p of props) {
      if (deleteJsonPath(obj, p)) {
        modified = true;
      }
    }
    return modified;
  }

  const ENFORCED_HIDE_STYLES = [
    ["display", "none"],
    ["visibility", "hidden"],
    ["opacity", "0"],
    ["pointer-events", "none"],
    ["width", "0"],
    ["height", "0"],
    ["max-height", "0"],
    ["overflow", "hidden"],
    ["z-index", "-2147483648"],
  ];

  function matchesAnySelector(el, selectors) {
    if (!el || typeof el.matches !== "function" || !Array.isArray(selectors)) {
      return false;
    }
    for (const sel of selectors) {
      if (!sel) continue;
      try {
        if (el.matches(sel)) return true;
      } catch {
        // Ignore invalid or unsupported selectors
      }
    }
    return false;
  }

  function isDialogElement(el) {
    if (!el) return false;
    return (
      el.tagName === "DIALOG" ||
      (typeof HTMLDialogElement !== "undefined" && el instanceof HTMLDialogElement)
    );
  }

  function enforceHiddenElement(el) {
    if (
      !el ||
      el.id === "pro-blocker-picker-host" ||
      el.dataset?.proBlockerUi ||
      (typeof document !== "undefined" &&
        (el === document.documentElement || el === document.body)) ||
      el.tagName === "HTML" ||
      el.tagName === "BODY"
    ) {
      return false;
    }
    let changed = false;

    if (isDialogElement(el)) {
      if (el.open && typeof el.close === "function") {
        try {
          el.close();
          changed = true;
        } catch {
          // Ignore dialog close errors
        }
      }
      if (typeof el.hasAttribute === "function" && el.hasAttribute("open")) {
        try {
          el.removeAttribute("open");
          changed = true;
        } catch {
          // Ignore attribute errors
        }
      }
    }

    if (el.style && typeof el.style.setProperty === "function") {
      for (const [prop, val] of ENFORCED_HIDE_STYLES) {
        const currentVal =
          typeof el.style.getPropertyValue === "function"
            ? el.style.getPropertyValue(prop)
            : "";
        const currentPrio =
          typeof el.style.getPropertyPriority === "function"
            ? el.style.getPropertyPriority(prop)
            : "";
        if (currentVal !== val || currentPrio !== "important") {
          el.style.setProperty(prop, val, "important");
          changed = true;
        }
      }
    }

    if (el.dataset && el.dataset.proBlockerHidden !== "1") {
      el.dataset.proBlockerHidden = "1";
      changed = true;
    }

    return changed;
  }

  function restoreHiddenElement(el) {
    if (!el) return;
    if (el.style && typeof el.style.removeProperty === "function") {
      for (const [prop] of ENFORCED_HIDE_STYLES) {
        el.style.removeProperty(prop);
      }
    }
    if (el.dataset && "proBlockerHidden" in el.dataset) {
      delete el.dataset.proBlockerHidden;
    }
  }

  const AD_GATE_TEXT_PATTERNS = [
    /assista\s+(?:\d+\s+)?an[uú]ncios?/i,
    /navegue\s+sem\s+an[uú]ncios/i,
    /abrir\s+an[uú]ncio/i,
    /carregando\s+an[uú]ncio/i,
    /desative\s+(?:o\s+)?(?:seu\s+)?(?:adblock|bloqueador)/i,
    /disable\s+(?:your\s+)?ad\s*blocker?/i,
    /ad\s*block(?:er)?\s+(?:detected|detectado)/i,
    /alugue\s+a\s+api\s+xtream/i,
  ];

  const NON_GATE_TAGS = new Set([
    "HTML",
    "BODY",
    "MAIN",
    "HEADER",
    "NAV",
    "FOOTER",
    "ARTICLE",
  ]);

  function isBehavioralAdGateElement(el, win = typeof window !== "undefined" ? window : null) {
    if (
      !el ||
      el.id === "pro-blocker-picker-host" ||
      el.dataset?.proBlockerUi ||
      NON_GATE_TAGS.has(el.tagName)
    ) {
      return false;
    }

    if (
      typeof el.querySelector === "function" &&
      el.querySelector("video, audio, form, input, textarea, select")
    ) {
      return false;
    }

    const text = String(el.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length < 12 || text.length > 800) {
      return false;
    }

    const matchesText = AD_GATE_TEXT_PATTERNS.some((re) => re.test(text));
    if (!matchesText) {
      return false;
    }

    if (isDialogElement(el)) {
      return true;
    }

    let style = null;
    try {
      style = win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(el) : el.style;
    } catch {
      style = el.style;
    }
    if (!style || style.position !== "fixed") {
      return false;
    }

    const zIndex = Number.parseInt(style.zIndex, 10);
    if (!Number.isFinite(zIndex) || zIndex < 1000) {
      return false;
    }

    const rect =
      typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    const vw = Number(win?.innerWidth) || 1280;
    const vh = Number(win?.innerHeight) || 720;

    if (rect && rect.width >= vw * 0.45 && rect.height >= vh * 0.35) {
      return true;
    }
    if (zIndex >= 2147483640 && rect && rect.width >= vw * 0.5) {
      return true;
    }

    return false;
  }

  function unlockPageScroll(
    doc = typeof document !== "undefined" ? document : null,
    win = typeof window !== "undefined" ? window : null,
    removeInert = false
  ) {
    if (!doc) return false;
    let unlocked = false;

    const html = doc.documentElement;
    if (html && html.style) {
      let htmlStyle = null;
      try {
        htmlStyle = win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(html) : html.style;
      } catch {
        htmlStyle = html.style;
      }
      if (
        htmlStyle?.overflow === "hidden" ||
        htmlStyle?.overflow === "clip" ||
        htmlStyle?.overflowY === "hidden" ||
        htmlStyle?.overflowY === "clip"
      ) {
        html.style.setProperty("overflow-y", "auto", "important");
        unlocked = true;
      }
      if (htmlStyle?.position === "fixed") {
        html.style.setProperty("position", "static", "important");
        html.style.setProperty("height", "auto", "important");
        html.style.setProperty("max-height", "none", "important");
        unlocked = true;
      }
      if (htmlStyle?.touchAction === "none") {
        html.style.setProperty("touch-action", "auto", "important");
        unlocked = true;
      }
      if (html.classList?.contains?.("swal2-shown")) {
        html.classList.remove("swal2-shown");
        unlocked = true;
      }
    }

    const body = doc.body;
    if (body && body.style) {
      let bodyStyle = null;
      try {
        bodyStyle = win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(body) : body.style;
      } catch {
        bodyStyle = body.style;
      }
      if (
        bodyStyle?.overflow === "hidden" ||
        bodyStyle?.overflow === "clip" ||
        bodyStyle?.overflowY === "hidden" ||
        bodyStyle?.overflowY === "clip"
      ) {
        body.style.setProperty("overflow", "visible", "important");
        unlocked = true;
      }
      if (bodyStyle?.position === "fixed") {
        body.style.setProperty("position", "static", "important");
        body.style.setProperty("top", "auto", "important");
        body.style.setProperty("height", "auto", "important");
        body.style.setProperty("max-height", "none", "important");
        unlocked = true;
      }
      if (bodyStyle?.touchAction === "none") {
        body.style.setProperty("touch-action", "auto", "important");
        unlocked = true;
      }
      if (body.classList?.contains?.("swal2-shown")) {
        body.classList.remove("swal2-shown");
        unlocked = true;
      }
    }

    if (removeInert && typeof doc.querySelectorAll === "function") {
      for (const inertEl of doc.querySelectorAll("[inert]")) {
        if (inertEl.id === "pro-blocker-picker-host" || inertEl.dataset?.proBlockerUi) {
          continue;
        }
        inertEl.removeAttribute("inert");
        unlocked = true;
      }
    }

    return unlocked;
  }

  if (IS_TEST_MODE) {
    globalThis.__proBlockerScriptletsApi = {
      parsePattern,
      matchesPattern,
      expandCssEntry,
      pruneJsonObject,
      matchesAnySelector,
      enforceHiddenElement,
      restoreHiddenElement,
      isBehavioralAdGateElement,
      unlockPageScroll,
    };
    return;
  }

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

  function resolveSiteRulesBundle() {
    if (window.__PB_RULES__) {
      return window.__PB_RULES__;
    }
    if (window !== window.top) {
      try {
        if (window.top?.__PB_RULES__) {
          return window.top.__PB_RULES__;
        }
      } catch {
        // Cross-origin frame — fall back to lightweight frame bundle
      }
    }
    return window.__PB_FRAME_RULES__ || null;
  }

  const bundle = resolveSiteRulesBundle();
  if (!bundle) return;

  const hostname = location.hostname.toLowerCase();
  if (!hostname) return;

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

  function resolvePropertyChain(chain) {
    const parts = chain.split(".");
    let owner = window;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!owner[key] || typeof owner[key] !== "object") {
        owner[key] = {};
      }
      owner = owner[key];
    }
    return { owner, prop: parts[parts.length - 1] };
  }

  function setConstant(chain, rawValue) {
    if (!chain) return;
    const val = parseConstantValue(rawValue);
    const { owner, prop } = resolvePropertyChain(chain);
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
    ensureAbortErrorSilencer();
    const { owner, prop } = resolvePropertyChain(chain);
    try {
      Object.defineProperty(owner, prop, {
        configurable: true,
        get() {
          throw new ReferenceError(ABORT_MAGIC);
        },
        set() {},
      });
    } catch {
      // Ignore
    }
  }

  function abortOnPropertyWrite(chain) {
    if (!chain) return;
    ensureAbortErrorSilencer();
    const { owner, prop } = resolvePropertyChain(chain);
    let stored = owner[prop];
    try {
      Object.defineProperty(owner, prop, {
        configurable: true,
        get() {
          return stored;
        },
        set() {
          throw new ReferenceError(ABORT_MAGIC);
        },
      });
    } catch {
      // Ignore
    }
  }

  function abortCurrentScript(chain, searchRaw) {
    if (!chain) return;
    ensureAbortErrorSilencer();
    const searchPat = parsePattern(searchRaw);
    const { owner, prop } = resolvePropertyChain(chain);
    let stored = owner[prop];
    try {
      Object.defineProperty(owner, prop, {
        configurable: true,
        get() {
          const scriptText = document.currentScript?.textContent || "";
          if (!searchPat || matchesPattern(scriptText, searchPat)) {
            throw new ReferenceError(ABORT_MAGIC);
          }
          return stored;
        },
        set(val) {
          stored = val;
        },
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

  function wrapTimerGuard(fnName, needleRaw, delayRaw) {
    const nativeTimer = window[fnName]?.bind(window);
    if (!nativeTimer) return;
    const pattern = parsePattern(needleRaw);
    const targetDelay = delayRaw !== undefined && delayRaw !== "" ? Number(delayRaw) : null;

    window[fnName] = function guardedTimer(fn, delay, ...rest) {
      try {
        const fnStr =
          typeof fn === "function" ? Function.prototype.toString.call(fn) : String(fn ?? "");
        const delayMatch = targetDelay === null || Number(delay) === targetDelay;
        if (delayMatch && matchesPattern(fnStr, pattern)) {
          return 0;
        }
      } catch {
        // Ignore
      }
      return nativeTimer(fn, delay, ...rest);
    };
  }

  const jsonPruneSpecs = [];
  let jsonPruneHooked = false;

  function jsonPrune(propsRaw, requiredRaw = "") {
    if (!propsRaw) return;
    jsonPruneSpecs.push({ propsRaw, requiredRaw });
    if (jsonPruneHooked) return;
    jsonPruneHooked = true;

    const applyAllPrunes = (parsed) => {
      for (const spec of jsonPruneSpecs) {
        pruneJsonObject(parsed, spec.propsRaw, spec.requiredRaw);
      }
      return parsed;
    };

    const nativeParse = JSON.parse;
    JSON.parse = function guardedJsonParse(...args) {
      const result = nativeParse.apply(this, args);
      try {
        applyAllPrunes(result);
      } catch {
        // Ignore non-object values
      }
      return result;
    };

    if (typeof Response !== "undefined" && Response.prototype?.json) {
      const nativeRespJson = Response.prototype.json;
      Response.prototype.json = async function guardedResponseJson() {
        const result = await nativeRespJson.call(this);
        try {
          applyAllPrunes(result);
        } catch {
          // Ignore
        }
        return result;
      };
    }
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
      case "abort-on-property-write":
      case "aopw":
        abortOnPropertyWrite(arg1);
        return true;
      case "abort-current-script":
      case "acs":
        abortCurrentScript(arg1, arg2);
        return true;
      case "prevent-fetch":
      case "no-fetch-if":
        preventFetch(arg1);
        return true;
      case "prevent-setTimeout":
      case "no-setTimeout-if":
      case "nostif":
        wrapTimerGuard("setTimeout", arg1, arg2);
        return true;
      case "prevent-setInterval":
      case "no-setInterval-if":
      case "nosiif":
        wrapTimerGuard("setInterval", arg1, arg2);
        return true;
      case "json-prune":
      case "jp":
        jsonPrune(arg1, arg2);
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
  const seenScriptletKeys = new Set();
  const seenCssKeys = new Set();

  function addUniqueScriptlets(list) {
    const added = [];
    for (const s of list ?? []) {
      const key = JSON.stringify(s);
      if (!seenScriptletKeys.has(key)) {
        seenScriptletKeys.add(key);
        matchedScriptlets.push(s);
        added.push(s);
      }
    }
    return added;
  }

  function addUniqueCss(list) {
    let added = false;
    for (const c of list ?? []) {
      if (!seenCssKeys.has(c)) {
        seenCssKeys.add(c);
        matchedCss.push(c);
        added = true;
      }
    }
    return added;
  }

  const parts = hostname.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const candidate = parts.slice(i).join(".");
    const hit = bundle.exact?.[candidate];
    if (hit) {
      if (hit.s) addUniqueScriptlets(hit.s);
      if (hit.c) addUniqueCss(hit.c);
    }
  }

  const hostWithoutWww = hostname.replace(/^www\d*\./, "");
  for (const wc of bundle.wildcard ?? []) {
    if (
      hostWithoutWww === wc.p ||
      hostWithoutWww.startsWith(`${wc.p}.`) ||
      hostWithoutWww.startsWith(wc.p)
    ) {
      if (wc.s) addUniqueScriptlets(wc.s);
      if (wc.c) addUniqueCss(wc.c);
    }
  }

  try {
    const rawRemote = sessionStorage.getItem("__pb_remote_rules");
    if (rawRemote) {
      const parsedRemote = JSON.parse(rawRemote);
      if (parsedRemote?.host === hostname) {
        addUniqueScriptlets(parsedRemote.s);
        addUniqueCss(parsedRemote.c);
      }
    }
  } catch {
    // Ignore restricted storage frames
  }

  let executedCount = 0;
  for (const s of matchedScriptlets) {
    if (executeScriptlet(s)) executedCount++;
  }

  const COMPILED_STYLE_ID = "pro-blocker-compiled-css";
  let compiledCssText = "";
  let blockedHideSelectors = [];

  function rebuildCompiledCssState() {
    compiledCssText =
      matchedCss.length > 0 ? matchedCss.map(expandCssEntry).filter(Boolean).join("\n") : "";
    blockedHideSelectors = matchedCss
      .map((rule) => rule.trim())
      .filter((sel) => sel && !sel.includes("{") && !/\b(?:html|body)\b/i.test(sel));
  }
  rebuildCompiledCssState();

  function isCosmeticsDisabled() {
    const ds = document.documentElement?.dataset;
    return ds?.proBlockerPaused === "1" || ds?.proBlockerCosmetics === "0";
  }

  function isStrictMode() {
    const dsProfile = document.documentElement?.dataset?.proBlockerProfile;
    if (dsProfile === "strict") return true;
    if (dsProfile === "safe" || dsProfile === "balanced") return false;
    try {
      const cachedProfile = sessionStorage.getItem("__pb_profile");
      if (cachedProfile === "strict") return true;
      if (cachedProfile === "safe" || cachedProfile === "balanced") return false;
    } catch {
      // Ignore storage errors
    }
    return (
      hostWithoutWww === "redecanais" ||
      hostWithoutWww.startsWith("redecanais") ||
      hostWithoutWww.startsWith("redecanaistv")
    );
  }

  let gateNeutralizedOnPage = false;
  let lastRuntimeBlockAt = 0;
  function notifyRuntimeGateBlock(kind) {
    const now = Date.now();
    if (now - lastRuntimeBlockAt < 150) return;
    lastRuntimeBlockAt = now;
    try {
      window.dispatchEvent(
        new CustomEvent("pro-blocker:runtime-block", {
          detail: { kind, url: location.href, host: hostname },
        })
      );
    } catch {
      // Ignore dispatch errors
    }
  }

  function neutralizeGateElement(el, kind = null) {
    const changed = enforceHiddenElement(el);
    if (changed || isDialogElement(el)) {
      gateNeutralizedOnPage = true;
      unlockPageScroll(document, window, true);
      if (kind) notifyRuntimeGateBlock(kind);
    }
    return changed;
  }

  function sweepBehavioralAdGates() {
    if (isCosmeticsDisabled() || !isStrictMode() || !document.documentElement) return;
    const candidates = new Set();
    try {
      for (const el of document.querySelectorAll(
        'dialog, div[style*="fixed"], section[style*="fixed"], aside[style*="fixed"], [class*="modal"], [class*="dialog"], [class*="gate"], [id*="Fita"], [style*="214748364"]'
      )) {
        candidates.add(el);
      }
      if (document.body) {
        for (const child of document.body.children) {
          candidates.add(child);
        }
      }
    } catch {
      // Ignore query errors
    }

    for (const el of candidates) {
      if (isBehavioralAdGateElement(el, window)) {
        neutralizeGateElement(el, "ad-gate");
      }
    }
  }

  function enforceCompiledHideRules() {
    if (isCosmeticsDisabled()) return;
    for (const sel of blockedHideSelectors) {
      let matches;
      try {
        matches = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of matches) {
        if (el.id === "pro-blocker-picker-host" || el.dataset?.proBlockerUi) continue;
        if (isDialogElement(el)) {
          neutralizeGateElement(el);
          continue;
        }
        try {
          if (window.getComputedStyle(el).display !== "none") {
            enforceHiddenElement(el);
          }
        } catch {
          enforceHiddenElement(el);
        }
      }
    }
    sweepBehavioralAdGates();
    if (gateNeutralizedOnPage) {
      unlockPageScroll(document, window, false);
    }
  }

  let enforceTimer = null;
  function scheduleEnforce() {
    if (
      enforceTimer ||
      isCosmeticsDisabled() ||
      (blockedHideSelectors.length === 0 && !isStrictMode() && !gateNeutralizedOnPage)
    ) {
      return;
    }
    enforceTimer = setTimeout(() => {
      enforceTimer = null;
      enforceCompiledHideRules();
    }, 50);
  }

  function syncCompiledCss() {
    const disabled = isCosmeticsDisabled();
    const existing = document.getElementById(COMPILED_STYLE_ID);
    if (disabled) {
      existing?.remove();
      for (const hiddenEl of document.querySelectorAll('[data-pro-blocker-hidden="1"]')) {
        restoreHiddenElement(hiddenEl);
      }
      return;
    }

    if (compiledCssText) {
      const targetParent = document.head || document.documentElement;
      if (!existing) {
        const style = document.createElement("style");
        style.id = COMPILED_STYLE_ID;
        style.textContent = compiledCssText;
        targetParent?.appendChild(style);
      } else {
        if (existing.textContent !== compiledCssText) {
          existing.textContent = compiledCssText;
        }
        if (targetParent && targetParent.lastElementChild !== existing) {
          targetParent.appendChild(existing);
        }
      }
    }

    enforceCompiledHideRules();
  }

  syncCompiledCss();
  if (document.documentElement) {
    const dsObserver = new MutationObserver(() => {
      syncCompiledCss();
      if (!isCosmeticsDisabled() && isStrictMode()) {
        installActiveDomObserver();
      }
    });
    dsObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        "data-pro-blocker-paused",
        "data-pro-blocker-cosmetics",
        "data-pro-blocker-profile",
      ],
    });
  }

  // Neutralize any modal/non-modal <dialog> matching compiled hide rules or behavioral ad-gates immediately
  if (typeof HTMLDialogElement !== "undefined") {
    const wrapDialogMethod = (methodName) => {
      const nativeFn = HTMLDialogElement.prototype[methodName];
      if (typeof nativeFn !== "function") return;
      HTMLDialogElement.prototype[methodName] = function guardedCompiledDialogOpen() {
        if (
          !isCosmeticsDisabled() &&
          this?.id !== "pro-blocker-picker-host" &&
          !this?.dataset?.proBlockerUi
        ) {
          if (matchesAnySelector(this, blockedHideSelectors)) {
            neutralizeGateElement(this);
            return;
          }
          if (isStrictMode() && isBehavioralAdGateElement(this, window)) {
            neutralizeGateElement(this, "ad-gate");
            return;
          }
        }
        return nativeFn.call(this);
      };
    };
    wrapDialogMethod("showModal");
    wrapDialogMethod("show");
  }

  // Actively watch for dynamically injected ad-gate dialogs, high-specificity overrides, and scroll locks
  let domObserverInstalled = false;
  function installActiveDomObserver() {
    if (domObserverInstalled || !document.documentElement) return;
    if (blockedHideSelectors.length === 0 && !isStrictMode()) return;
    domObserverInstalled = true;

    const handleDialogNode = (node) => {
      if (isDialogElement(node)) {
        if (matchesAnySelector(node, blockedHideSelectors)) {
          neutralizeGateElement(node);
        } else if (isStrictMode() && isBehavioralAdGateElement(node, window)) {
          neutralizeGateElement(node, "ad-gate");
        }
      } else if (isStrictMode() && isBehavioralAdGateElement(node, window)) {
        neutralizeGateElement(node, "ad-gate");
      }

      if (typeof node.querySelectorAll === "function") {
        for (const dlg of node.querySelectorAll("dialog")) {
          if (matchesAnySelector(dlg, blockedHideSelectors)) {
            neutralizeGateElement(dlg);
          } else if (isStrictMode() && isBehavioralAdGateElement(dlg, window)) {
            neutralizeGateElement(dlg, "ad-gate");
          }
        }
      }
    };

    const domObserver = new MutationObserver((mutations) => {
      if (isCosmeticsDisabled()) return;
      let needSchedule = false;

      for (const m of mutations) {
        if (m.type === "attributes") {
          const target = m.target;
          if (!(target instanceof Element)) continue;
          if (target.id === "pro-blocker-picker-host" || target.dataset?.proBlockerUi) {
            continue;
          }
          if (
            gateNeutralizedOnPage &&
            (target === document.documentElement || target === document.body)
          ) {
            needSchedule = true;
            continue;
          }
          const alreadyEnforced =
            target.dataset?.proBlockerHidden === "1" &&
            target.style?.getPropertyValue("display") === "none" &&
            !(isDialogElement(target) && (target.open || target.hasAttribute("open")));
          if (alreadyEnforced) continue;
          if (matchesAnySelector(target, blockedHideSelectors)) {
            if (isDialogElement(target)) {
              neutralizeGateElement(target);
            } else {
              needSchedule = true;
            }
          } else if (isStrictMode() && isBehavioralAdGateElement(target, window)) {
            neutralizeGateElement(target, "ad-gate");
          }
          continue;
        }

        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.id === "pro-blocker-picker-host" || node.dataset?.proBlockerUi) continue;
          handleDialogNode(node);
          needSchedule = true;
        }
      }

      if (needSchedule) {
        scheduleEnforce();
      }
    });

    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "style", "class"],
    });
  }

  installActiveDomObserver();
  window.addEventListener("DOMContentLoaded", syncCompiledCss, { once: true });
  window.addEventListener("load", enforceCompiledHideRules, { once: true });

  window.addEventListener("pro-blocker:remote-rules", (ev) => {
    const detail = ev?.detail;
    if (!detail || typeof detail !== "object") return;
    const newScriptlets = addUniqueScriptlets(detail.s);
    for (const s of newScriptlets) {
      if (executeScriptlet(s)) executedCount++;
    }
    if (addUniqueCss(detail.c)) {
      rebuildCompiledCssState();
    }
    if (document.documentElement) {
      document.documentElement.dataset.proBlockerScriptletsCount = String(executedCount);
    }
    installActiveDomObserver();
    syncCompiledCss();
  });

  if (document.documentElement) {
    document.documentElement.dataset.proBlockerScriptletsCount = String(executedCount);
  }
})();
