(() => {
  if (window.__proBlockerCosmeticInstalled) return;
  window.__proBlockerCosmeticInstalled = true;

  const DOMAIN = location.hostname.toLowerCase();
  const STYLE_ID = "pro-blocker-cosmetic-style";
  let isPaused = false;
  let scriptletsEnabled = true;
  let cosmeticsEnabled = true;
  let antiPopunderEnabled = true;
  let overlaySweeperEnabled = true;
  let twitchGuardEnabled = true;
  let youtubeGuardEnabled = true;
  let autoCleanCopyEnabled = true;
  let fingerprintShieldEnabled = true;
  let effectiveProfile = "balanced";
  let activeSelectors = [];
  let activePickerHost = null;

  function syncSelectorsToMainWorld() {
    if (!document.documentElement) return;
    document.documentElement.dataset.proBlockerPaused = isPaused ? "1" : "0";
    document.documentElement.dataset.proBlockerProfile = effectiveProfile;
    document.documentElement.dataset.proBlockerScriptlets =
      !isPaused && scriptletsEnabled ? "1" : "0";
    document.documentElement.dataset.proBlockerCosmetics =
      !isPaused && cosmeticsEnabled ? "1" : "0";
    document.documentElement.dataset.proBlockerAntiPopunder =
      !isPaused && antiPopunderEnabled ? "1" : "0";
    document.documentElement.dataset.proBlockerTwitchGuard = twitchGuardEnabled ? "1" : "0";
    document.documentElement.dataset.proBlockerYoutubeGuard = youtubeGuardEnabled ? "1" : "0";
    document.documentElement.dataset.proBlockerFingerprint =
      !isPaused && fingerprintShieldEnabled && effectiveProfile !== "safe" ? "1" : "0";
    document.documentElement.dataset.proBlockerSelectors = JSON.stringify(
      isPaused || !cosmeticsEnabled ? [] : activeSelectors
    );
    try {
      sessionStorage.setItem(
        "__pb_scriptlets_off",
        isPaused || !scriptletsEnabled ? "1" : "0"
      );
      sessionStorage.setItem(
        "__pb_fp_off",
        isPaused || !fingerprintShieldEnabled || effectiveProfile === "safe" ? "1" : "0"
      );
    } catch {
      // Ignore sandboxed iframes without sessionStorage
    }
  }

  function unlockPageScrollIfStuck() {
    try {
      const htmlStyle = window.getComputedStyle(document.documentElement);
      const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
      const htmlLocked = htmlStyle.overflow === "hidden" || htmlStyle.overflowY === "hidden";
      const bodyLocked = Boolean(
        bodyStyle &&
          (bodyStyle.overflow === "hidden" ||
            bodyStyle.overflowY === "hidden" ||
            bodyStyle.position === "fixed")
      );
      if (htmlLocked) {
        document.documentElement.style.setProperty("overflow", "auto", "important");
      }
      if (bodyLocked && document.body) {
        document.body.style.setProperty("overflow", "auto", "important");
        if (bodyStyle?.position === "fixed") {
          document.body.style.setProperty("position", "static", "important");
        }
      }
    } catch {
      // Ignore style unlock errors
    }
  }

  function neutralizeMatchedElements() {
    if (isPaused || !cosmeticsEnabled || activeSelectors.length === 0) return;
    for (const sel of activeSelectors) {
      try {
        const matches = document.querySelectorAll(sel);
        for (const el of matches) {
          if (el.id === "pro-blocker-picker-host") continue;
          if (el instanceof HTMLDialogElement && el.open) {
            el.close();
          }
          const nestedDialogs = el.querySelectorAll?.("dialog[open]") ?? [];
          for (const dlg of nestedDialogs) {
            if (dlg instanceof HTMLDialogElement) dlg.close();
          }
          el.remove();
        }
      } catch {
        // Ignore invalid user selector
      }
    }
  }

  function applyCosmeticCss(selectors) {
    activeSelectors = Array.isArray(selectors) ? selectors : [];
    syncSelectorsToMainWorld();

    let styleEl = document.getElementById(STYLE_ID);
    if (activeSelectors.length === 0 || isPaused || !cosmeticsEnabled) {
      styleEl?.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = activeSelectors
      .map(
        (sel) =>
          `${sel}, ${sel}::backdrop { display: none !important; visibility: hidden !important; pointer-events: none !important; }`
      )
      .join("\n");

    neutralizeMatchedElements();
  }

  function isClickJackOverlay(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.id === "pro-blocker-picker-host" || el.dataset?.proBlockerUi) return false;

    const tag = el.tagName;
    if (tag !== "DIV" && tag !== "A" && tag !== "SPAN" && tag !== "INS" && tag !== "IFRAME") {
      return false;
    }

    const style = window.getComputedStyle(el);
    if (style.position !== "fixed" && style.position !== "absolute") return false;

    const zIndex = Number.parseInt(style.zIndex, 10);
    if (!Number.isFinite(zIndex) || zIndex < 9999) return false;

    const rect = el.getBoundingClientRect();
    const coversViewport =
      rect.width >= window.innerWidth * 0.72 &&
      rect.height >= window.innerHeight * 0.72;
    if (!coversViewport) return false;

    if (el.querySelector("video, input, form, [role='dialog']")) return false;
    const textLen = (el.textContent || "").trim().length;
    const isTransparent =
      style.opacity === "0" ||
      style.backgroundColor === "rgba(0, 0, 0, 0)" ||
      style.backgroundColor === "transparent";

    return (isTransparent && textLen < 20) || (tag === "A" && textLen === 0);
  }

  function sweepOverlays(root = document.body) {
    if (isPaused || !antiPopunderEnabled || !overlaySweeperEnabled || !root) return;
    const candidates = root.querySelectorAll("div, a, ins, iframe");
    for (const el of candidates) {
      if (isClickJackOverlay(el)) {
        el.remove();
      }
    }
  }

  let sweepTimer = null;
  function scheduleSweep() {
    if (sweepTimer) return;
    sweepTimer = setTimeout(() => {
      sweepTimer = null;
      sweepOverlays();
      neutralizeMatchedElements();
    }, 100);
  }

  function keepPickerOnTop() {
    if (!activePickerHost || !activePickerHost.isConnected) return;
    try {
      if (typeof activePickerHost.hidePopover === "function") {
        activePickerHost.hidePopover();
      }
      if (typeof activePickerHost.showPopover === "function") {
        activePickerHost.showPopover();
      }
    } catch {
      // Ignore if already transitioning
    }
  }

  function startOverlayObserver() {
    if (!document.documentElement) return;
    const observer = new MutationObserver((mutations) => {
      if (isPaused) return;
      let shouldCheckDialogs = false;
      let foreignDialogOpened = false;

      for (const m of mutations) {
        if (
          m.type === "attributes" &&
          m.target instanceof HTMLDialogElement &&
          m.target !== activePickerHost
        ) {
          shouldCheckDialogs = true;
          if (m.target.open) foreignDialogOpened = true;
          continue;
        }
        for (const node of m.addedNodes) {
          if (node === activePickerHost) continue;
          if (node instanceof HTMLDialogElement) {
            shouldCheckDialogs = true;
            if (node.open) foreignDialogOpened = true;
          } else if (node instanceof HTMLElement) {
            if (antiPopunderEnabled && overlaySweeperEnabled && isClickJackOverlay(node)) {
              node.remove();
            } else if (node.childElementCount > 0) {
              scheduleSweep();
            }
          }
        }
      }

      if (shouldCheckDialogs) {
        neutralizeMatchedElements();
      }
      if (foreignDialogOpened && activePickerHost) {
        keepPickerOnTop();
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });

    window.addEventListener(
      "DOMContentLoaded",
      () => {
        sweepOverlays();
        neutralizeMatchedElements();
      },
      { once: true }
    );
  }

  function buildCssSelector(el) {
    if (!(el instanceof Element)) return "";
    if (el.id && /^[a-zA-Z_-][a-zA-Z0-9_-]{1,40}$/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const parts = [];
    let current = el;
    let depth = 0;
    while (current && current !== document.body && current !== document.documentElement && depth < 4) {
      let segment = current.tagName.toLowerCase();
      const stableClasses = Array.from(current.classList)
        .filter((c) => c.length > 2 && c.length < 36 && !/^[a-z0-9]{8,}$/i.test(c))
        .slice(0, 2);
      if (stableClasses.length > 0) {
        segment += stableClasses.map((c) => `.${CSS.escape(c)}`).join("");
        parts.unshift(segment);
        if (document.querySelectorAll(parts.join(" > ")).length <= 3) break;
      } else {
        const parent = current.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter(
            (ch) => ch.tagName === current.tagName
          );
          if (siblings.length > 1) {
            segment += `:nth-of-type(${siblings.indexOf(current) + 1})`;
          }
        }
        parts.unshift(segment);
      }
      current = current.parentElement;
      depth++;
    }
    return parts.join(" > ");
  }

  // Top-Layer <dialog> Interactive Element Picker & Zapper (DevTools / uBlock style)
  let activeToolCleanup = null;

  function describeElementShort(el) {
    if (!(el instanceof Element)) return "";
    let label = el.tagName.toLowerCase();
    if (el.id && el.id.length <= 32) {
      label += `#${el.id}`;
    } else if (el.classList.length > 0) {
      const cls = Array.from(el.classList)
        .filter((c) => c.length > 1 && c.length <= 28)
        .slice(0, 2);
      if (cls.length > 0) label += `.${cls.join(".")}`;
    }
    return label;
  }

  function startInteractiveTool(mode) {
    if (window !== window.top) return;
    activeToolCleanup?.();

    const isPicker = mode === "picker";
    const host = document.createElement("div");
    host.id = "pro-blocker-picker-host";
    host.dataset.proBlockerUi = "1";
    host.setAttribute("popover", "manual");
    host.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;" +
      "margin:0;padding:0;border:none;background:transparent;overflow:visible;" +
      "z-index:2147483647;outline:none;pointer-events:none;";

    const helperStyle = document.createElement("style");
    helperStyle.id = "pro-blocker-picker-backdrop";
    helperStyle.textContent = `
      #pro-blocker-picker-host::backdrop { background: transparent !important; pointer-events: none !important; }
      html.pb-picker-cursor, html.pb-picker-cursor * { cursor: crosshair !important; }
    `;
    (document.head || document.documentElement).appendChild(helperStyle);
    document.documentElement.classList.add("pb-picker-cursor");

    const previewHideStyle = document.createElement("style");
    previewHideStyle.id = "pro-blocker-picker-preview-hide";
    (document.head || document.documentElement).appendChild(previewHideStyle);

    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .matches-layer {
          position: fixed;
          inset: 0;
          pointer-events: none;
        }
        .match-box {
          position: fixed;
          border: 2px dashed #f28b82;
          background: rgba(242, 139, 130, 0.22);
          border-radius: 6px;
          pointer-events: none;
        }
        .highlight {
          position: fixed;
          border: 2.5px solid ${isPicker ? "#f28b82" : "#fdd663"};
          background: ${isPicker ? "rgba(242, 139, 130, 0.24)" : "rgba(253, 214, 99, 0.25)"};
          box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 0 20px ${isPicker ? "rgba(242, 139, 130, 0.4)" : "rgba(253, 214, 99, 0.4)"};
          border-radius: 6px;
          pointer-events: none;
          transition: left 0.04s ease, top 0.04s ease, width 0.04s ease, height 0.04s ease;
          display: none;
        }
        .tooltip {
          position: fixed;
          display: none;
          align-items: center;
          gap: 8px;
          padding: 5px 11px;
          border-radius: 9px;
          background: rgba(18, 19, 22, 0.96);
          border: 1px solid ${isPicker ? "rgba(242, 139, 130, 0.72)" : "rgba(253, 214, 99, 0.72)"};
          color: #e8eaed;
          font: 500 12px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.6);
          pointer-events: none;
          white-space: nowrap;
          max-width: 75vw;
          overflow: hidden;
          text-overflow: ellipsis;
          z-index: 3;
        }
        .tip-tag {
          color: ${isPicker ? "#f28b82" : "#fdd663"};
          font-weight: 700;
        }
        .tip-size {
          color: #9aa0a6;
          font-size: 11px;
        }
        .panel {
          position: fixed;
          bottom: 20px;
          left: 50%;
          transform: translateX(-50%);
          width: min(620px, calc(100vw - 24px));
          background: rgba(24, 25, 28, 0.97);
          color: #e3e3e3;
          border: 1px solid rgba(168, 199, 250, 0.38);
          border-radius: 22px;
          padding: 14px 18px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          font: 13px/1.4 "Google Sans", Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          box-shadow: 0 14px 44px rgba(0, 0, 0, 0.76), 0 0 0 1px rgba(255, 255, 255, 0.05);
          pointer-events: auto;
          cursor: default;
          z-index: 5;
        }
        .panel-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
        .head-left {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;
          flex: 1;
        }
        .badge {
          background: ${isPicker ? "#0842A0" : "#4e3400"};
          color: ${isPicker ? "#d3e3fd" : "#fdd663"};
          font-size: 11.5px;
          font-weight: 600;
          padding: 4px 11px;
          border-radius: 999px;
          white-space: nowrap;
        }
        .match-pill {
          background: #282a2c;
          color: #c4c7c5;
          font-size: 11.5px;
          padding: 3px 10px;
          border-radius: 999px;
          white-space: nowrap;
        }
        .match-pill.has-hits {
          background: rgba(242, 139, 130, 0.16);
          color: #f28b82;
        }
        .live-tag {
          color: #a8c7fa;
          font: 500 12px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          min-width: 0;
        }
        .close-btn {
          width: 30px;
          height: 30px;
          border-radius: 50%;
          border: none;
          background: #282a2c;
          color: #c4c7c5;
          font-size: 14px;
          cursor: pointer;
          display: grid;
          place-items: center;
          flex-shrink: 0;
        }
        .close-btn:hover {
          background: #3a3d40;
          color: #fff;
        }
        .hint {
          font-size: 12.5px;
          color: #c4c7c5;
        }
        .selector-input {
          width: 100%;
          background: #131314;
          color: #e3e3e3;
          border: 1px solid #444746;
          border-radius: 12px;
          padding: 8px 12px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12.5px;
          outline: none;
        }
        .selector-input:focus {
          border-color: #a8c7fa;
        }
        .row {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .row-between {
          justify-content: space-between;
        }
        .btn {
          border: none;
          border-radius: 999px;
          padding: 7px 14px;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          transition: filter 0.12s ease, background 0.12s ease;
        }
        .btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
        .btn-primary {
          background: #a8c7fa;
          color: #062e6f;
        }
        .btn-primary:hover:not(:disabled) {
          filter: brightness(1.06);
        }
        .btn-danger {
          background: #f28b82;
          color: #410e0b;
        }
        .btn-tonal {
          background: #2d2f31;
          color: #e3e3e3;
        }
        .btn-tonal:hover:not(:disabled) {
          background: #3a3d40;
        }
        .btn-tonal.is-on {
          background: #0842a0;
          color: #d3e3fd;
        }
        .hidden {
          display: none !important;
        }
      </style>
      <div class="matches-layer" id="matches-layer"></div>
      <div class="highlight" id="hl"></div>
      <div class="tooltip" id="tip">
        <span class="tip-tag" id="tip-tag"></span>
        <span class="tip-size" id="tip-size"></span>
      </div>
      <div class="panel" id="panel">
        <div class="panel-head">
          <div class="head-left">
            <span class="badge">${isPicker ? "Selecionar elemento" : "Zapper rápido"}</span>
            <span class="match-pill" id="status-pill">${isPicker ? "Passe o mouse" : "0 removidos"}</span>
            <span class="live-tag" id="live-tag"></span>
          </div>
          <button class="close-btn" id="close-x" type="button" title="Fechar (Esc)">✕</button>
        </div>

        <div class="hint" id="hint">
          ${isPicker ? "Passe o mouse sobre qualquer bloco da página e clique para selecionar (Esc sai)." : "Clique em qualquer anúncio ou modal para remover na hora (Ctrl+Z desfaz · Esc sai)."}
        </div>

        <div id="picker-controls" class="hidden" style="display:flex;flex-direction:column;gap:8px;">
          <input class="selector-input" id="sel" spellcheck="false" />
          <div class="row row-between">
            <div class="row">
              <button class="btn btn-tonal" id="parent-btn" type="button" title="Expandir para o container pai">↑ Pai</button>
              <button class="btn btn-tonal" id="child-btn" type="button" title="Voltar para o elemento filho">↓ Filho</button>
              <button class="btn btn-tonal" id="preview-btn" type="button">Pré-visualizar</button>
              <button class="btn btn-tonal" id="repick-btn" type="button">Outro</button>
            </div>
            <div class="row">
              <button class="btn btn-tonal" id="cancel" type="button">Cancelar</button>
              <button class="btn btn-danger" id="save" type="button">Bloquear</button>
            </div>
          </div>
        </div>

        <div id="zapper-controls" class="${isPicker ? "hidden" : "row row-between"}">
          <button class="btn btn-tonal" id="undo-btn" type="button" disabled>Desfazer último (Ctrl+Z)</button>
          <button class="btn btn-primary" id="done-btn" type="button">Concluir (Esc)</button>
        </div>
      </div>
    `;

    document.documentElement.appendChild(host);
    activePickerHost = host;
    if (typeof host.showPopover === "function") {
      try {
        host.showPopover();
      } catch {
        // Fallback to fixed z-index overlay if popover API is restricted
      }
    }

    const matchesLayer = shadow.getElementById("matches-layer");
    const hl = shadow.getElementById("hl");
    const tip = shadow.getElementById("tip");
    const tipTag = shadow.getElementById("tip-tag");
    const tipSize = shadow.getElementById("tip-size");
    const statusPill = shadow.getElementById("status-pill");
    const hint = shadow.getElementById("hint");
    const liveTag = shadow.getElementById("live-tag");
    const pickerControls = shadow.getElementById("picker-controls");
    const selInput = shadow.getElementById("sel");
    const parentBtn = shadow.getElementById("parent-btn");
    const childBtn = shadow.getElementById("child-btn");
    const previewBtn = shadow.getElementById("preview-btn");
    const repickBtn = shadow.getElementById("repick-btn");
    const saveBtn = shadow.getElementById("save");
    const cancelBtn = shadow.getElementById("cancel");
    const closeX = shadow.getElementById("close-x");
    const undoBtn = shadow.getElementById("undo-btn");
    const doneBtn = shadow.getElementById("done-btn");

    let locked = false;
    let previewHidden = false;
    let hoveredEl = null;
    let selectedEl = null;
    const childHistory = [];
    const zappedStack = [];

    function isEventInsidePanel(ev) {
      if (ev.target === host || (ev.target instanceof Node && host.contains(ev.target))) {
        return true;
      }
      if (typeof ev.composedPath === "function") {
        const path = ev.composedPath();
        if (path.includes(host)) return true;
      }
      return false;
    }

    function pickElementUnderCursor(x, y, fallbackTarget) {
      const stack =
        typeof document.elementsFromPoint === "function"
          ? document.elementsFromPoint(x, y)
          : [document.elementFromPoint(x, y)].filter(Boolean);
      for (const el of stack) {
        if (
          !el ||
          el === host ||
          host.contains(el) ||
          el === document.documentElement ||
          el === document.body
        ) {
          continue;
        }
        return el;
      }
      if (
        fallbackTarget instanceof Element &&
        fallbackTarget !== host &&
        !host.contains(fallbackTarget) &&
        fallbackTarget !== document.documentElement &&
        fallbackTarget !== document.body
      ) {
        return fallbackTarget;
      }
      return null;
    }

    function positionHighlightAndTooltip(el) {
      if (!el || !el.isConnected) {
        hl.style.display = "none";
        tip.style.display = "none";
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) {
        hl.style.display = "none";
        tip.style.display = "none";
        return;
      }
      hl.style.display = "block";
      hl.style.left = `${Math.max(0, r.left)}px`;
      hl.style.top = `${Math.max(0, r.top)}px`;
      hl.style.width = `${r.width}px`;
      hl.style.height = `${r.height}px`;

      const shortName = describeElementShort(el);
      tipTag.textContent = shortName;
      tipSize.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
      tip.style.display = "inline-flex";

      const tipTop = r.top >= 36 ? r.top - 32 : Math.min(window.innerHeight - 38, r.bottom + 6);
      const tipLeft = Math.max(8, Math.min(r.left, window.innerWidth - 260));
      tip.style.top = `${tipTop}px`;
      tip.style.left = `${tipLeft}px`;
      liveTag.textContent = `${shortName} (${Math.round(r.width)}×${Math.round(r.height)})`;
    }

    function renderSelectorMatches(selector) {
      matchesLayer.innerHTML = "";
      previewHideStyle.textContent = "";
      if (!selector) {
        statusPill.textContent = "Seletor vazio";
        statusPill.classList.remove("has-hits");
        saveBtn.disabled = true;
        return;
      }
      try {
        const matched = Array.from(document.querySelectorAll(selector)).filter(
          (el) => el !== host && !host.contains(el)
        );
        const count = matched.length;
        statusPill.textContent =
          count === 1 ? "Afeta 1 elemento" : `Afeta ${count} elementos`;
        statusPill.classList.toggle("has-hits", count > 0);
        saveBtn.disabled = count === 0;

        if (previewHidden && count > 0) {
          previewHideStyle.textContent = `${selector} { display: none !important; visibility: hidden !important; }`;
          hl.style.display = "none";
          tip.style.display = "none";
          return;
        }

        for (const el of matched.slice(0, 30)) {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          const box = document.createElement("div");
          box.className = "match-box";
          box.style.left = `${r.left}px`;
          box.style.top = `${r.top}px`;
          box.style.width = `${r.width}px`;
          box.style.height = `${r.height}px`;
          matchesLayer.appendChild(box);
        }
      } catch {
        statusPill.textContent = "Seletor inválido";
        statusPill.classList.remove("has-hits");
        saveBtn.disabled = true;
      }
    }

    function selectElementForPicker(el) {
      selectedEl = el;
      locked = true;
      previewHidden = false;
      previewBtn.classList.remove("is-on");
      previewBtn.textContent = "Pré-visualizar";
      document.documentElement.classList.remove("pb-picker-cursor");

      const selector = buildCssSelector(el);
      hint.classList.add("hidden");
      pickerControls.classList.remove("hidden");
      selInput.value = selector;
      positionHighlightAndTooltip(el);
      renderSelectorMatches(selector);
      parentBtn.disabled =
        !el.parentElement ||
        el.parentElement === document.body ||
        el.parentElement === document.documentElement;
      childBtn.disabled = childHistory.length === 0;
      selInput.focus();
    }

    function unlockToHover() {
      locked = false;
      selectedEl = null;
      childHistory.length = 0;
      previewHidden = false;
      previewHideStyle.textContent = "";
      matchesLayer.innerHTML = "";
      previewBtn.classList.remove("is-on");
      previewBtn.textContent = "Pré-visualizar";
      document.documentElement.classList.add("pb-picker-cursor");
      pickerControls.classList.add("hidden");
      hint.classList.remove("hidden");
      statusPill.textContent = "Passe o mouse";
      statusPill.classList.remove("has-hits");
    }

    const cleanup = () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("pointerdown", onPointerGuard, true);
      window.removeEventListener("mousedown", onPointerGuard, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize, true);
      document.documentElement.classList.remove("pb-picker-cursor");
      activePickerHost = null;
      try {
        if (typeof host.hidePopover === "function") host.hidePopover();
      } catch {
        // Ignore
      }
      host.remove();
      helperStyle.remove();
      previewHideStyle.remove();
      activeToolCleanup = null;
    };

    const commitBlock = () => {
      const selector = selInput.value.trim();
      if (!selector) return;
      chrome.runtime.sendMessage(
        { type: "ADD_COSMETIC_RULE", domain: DOMAIN, selector },
        (res) => {
          if (res?.ok && Array.isArray(res.data?.selectors)) {
            applyCosmeticCss(res.data.selectors);
          } else {
            applyCosmeticCss([...activeSelectors, selector]);
          }
          unlockPageScrollIfStuck();
          cleanup();
        }
      );
    };

    const undoLastZap = () => {
      const last = zappedStack.pop();
      if (!last) return;
      try {
        if (last.parent && last.parent.isConnected) {
          last.parent.insertBefore(last.el, last.nextSibling);
        }
      } catch {
        // Ignore if parent structure changed
      }
      undoBtn.disabled = zappedStack.length === 0;
      statusPill.textContent =
        zappedStack.length === 1
          ? "1 removido"
          : `${zappedStack.length} removidos`;
    };

    const onScrollOrResize = () => {
      if (locked) {
        if (selectedEl && !previewHidden) positionHighlightAndTooltip(selectedEl);
        renderSelectorMatches(selInput.value.trim());
      } else if (hoveredEl) {
        positionHighlightAndTooltip(hoveredEl);
      }
    };

    const onMove = (ev) => {
      if (locked) return;
      if (isEventInsidePanel(ev)) {
        hl.style.display = "none";
        tip.style.display = "none";
        return;
      }
      const target = pickElementUnderCursor(ev.clientX, ev.clientY, ev.target);
      if (!target) {
        hoveredEl = null;
        hl.style.display = "none";
        tip.style.display = "none";
        return;
      }
      hoveredEl = target;
      positionHighlightAndTooltip(target);
    };

    const onPointerGuard = (ev) => {
      if (isEventInsidePanel(ev)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };

    const onClick = (ev) => {
      if (isEventInsidePanel(ev)) return;

      ev.preventDefault();
      ev.stopImmediatePropagation();

      const target = pickElementUnderCursor(ev.clientX, ev.clientY, ev.target) || hoveredEl;
      if (!target) return;

      if (!isPicker) {
        zappedStack.push({
          el: target,
          parent: target.parentNode,
          nextSibling: target.nextSibling,
        });
        if (target instanceof HTMLDialogElement && target.open) {
          target.close();
        }
        target.remove();
        unlockPageScrollIfStuck();
        hoveredEl = null;
        hl.style.display = "none";
        tip.style.display = "none";
        undoBtn.disabled = false;
        statusPill.textContent =
          zappedStack.length === 1
            ? "1 removido"
            : `${zappedStack.length} removidos`;
        statusPill.classList.add("has-hits");
        return;
      }

      if (locked) {
        childHistory.length = 0;
      }
      selectElementForPicker(target);
    };

    const onKeyDown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cleanup();
      } else if (ev.key === "Enter" && locked && document.activeElement !== cancelBtn) {
        ev.preventDefault();
        commitBlock();
      } else if (!isPicker && (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        undoLastZap();
      }
    };

    selInput.addEventListener("input", () => {
      renderSelectorMatches(selInput.value.trim());
    });

    parentBtn.addEventListener("click", () => {
      if (!selectedEl?.parentElement) return;
      const p = selectedEl.parentElement;
      if (p === document.body || p === document.documentElement) return;
      childHistory.push(selectedEl);
      selectElementForPicker(p);
    });

    childBtn.addEventListener("click", () => {
      const prev = childHistory.pop();
      if (!prev) return;
      selectElementForPicker(prev);
    });

    previewBtn.addEventListener("click", () => {
      previewHidden = !previewHidden;
      previewBtn.classList.toggle("is-on", previewHidden);
      previewBtn.textContent = previewHidden ? "Mostrar novamente" : "Pré-visualizar";
      renderSelectorMatches(selInput.value.trim());
      if (!previewHidden && selectedEl) {
        positionHighlightAndTooltip(selectedEl);
      }
    });

    repickBtn.addEventListener("click", unlockToHover);
    saveBtn.addEventListener("click", commitBlock);
    cancelBtn.addEventListener("click", cleanup);
    closeX.addEventListener("click", cleanup);
    doneBtn.addEventListener("click", cleanup);
    undoBtn.addEventListener("click", undoLastZap);

    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("pointerdown", onPointerGuard, true);
    window.addEventListener("mousedown", onPointerGuard, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize, true);
    activeToolCleanup = cleanup;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "START_PICKER") {
      startInteractiveTool("picker");
      sendResponse({ ok: true });
      return false;
    }
    if (message?.type === "START_ZAPPER") {
      startInteractiveTool("zapper");
      sendResponse({ ok: true });
      return false;
    }
    if (message?.type === "REFRESH_COSMETICS") {
      initCosmetics().then(() => sendResponse({ ok: true }));
      return true;
    }
    return false;
  });

  function cleanShareUrlIfMatched(rawText) {
    if (!rawText || /\s/.test(rawText)) return null;
    if (!/^https?:\/\//i.test(rawText)) return null;
    try {
      const u = new URL(rawText);
      const h = u.hostname.toLowerCase();
      const isTarget =
        h === "youtube.com" ||
        h.endsWith(".youtube.com") ||
        h === "youtu.be" ||
        h === "spotify.com" ||
        h.endsWith(".spotify.com") ||
        h === "instagram.com" ||
        h.endsWith(".instagram.com") ||
        h === "x.com" ||
        h === "twitter.com" ||
        h.endsWith(".twitter.com");
      if (!isTarget) return null;

      const scoped = new Set(["fbclid", "gclid", "gbraid", "wbraid", "msclkid", "igsh", "igshid"]);
      if (h.includes("youtube.com") || h === "youtu.be") {
        scoped.add("si");
        scoped.add("pp");
        scoped.add("feature");
      } else if (h.includes("spotify.com")) {
        scoped.add("si");
        scoped.add("nd");
        scoped.add("pt");
      } else if (h === "x.com" || h.endsWith("twitter.com")) {
        scoped.add("s");
        scoped.add("t");
      }

      let changed = false;
      for (const k of Array.from(u.searchParams.keys())) {
        const lower = k.toLowerCase();
        if (lower.startsWith("utm_") || scoped.has(lower)) {
          u.searchParams.delete(k);
          changed = true;
        }
      }
      return changed ? u.toString() : null;
    } catch {
      return null;
    }
  }

  document.addEventListener("copy", (ev) => {
    if (isPaused || !autoCleanCopyEnabled || !ev.clipboardData) return;
    const selected = window.getSelection()?.toString()?.trim() ?? "";
    const cleaned = cleanShareUrlIfMatched(selected);
    if (!cleaned) return;
    ev.clipboardData.setData("text/plain", cleaned);
    ev.preventDefault();
  });

  async function initCosmetics() {
    if (!DOMAIN) return;
    try {
      const local = await chrome.storage.local.get([
        "whitelistedDomains",
        "customCosmeticRules",
        "antiPopunderDisabledDomains",
        "twitchGuardEnabled",
        "youtubeGuardEnabled",
        "autoCleanCopyEnabled",
      ]);
      const whitelist = local.whitelistedDomains ?? {};
      const cosmeticMap = local.customCosmeticRules ?? {};
      const antiPopDisabled = local.antiPopunderDisabledDomains ?? {};

      isPaused = Boolean(whitelist[DOMAIN]);
      antiPopunderEnabled = !antiPopDisabled[DOMAIN];
      twitchGuardEnabled = local.twitchGuardEnabled !== false;
      youtubeGuardEnabled = local.youtubeGuardEnabled !== false;
      autoCleanCopyEnabled = local.autoCleanCopyEnabled !== false;
      applyCosmeticCss(cosmeticMap[DOMAIN] ?? []);

      if (!isPaused && antiPopunderEnabled && overlaySweeperEnabled) {
        sweepOverlays();
      }
    } catch {
      // Fallback via background
    }

    chrome.runtime.sendMessage(
      { type: "GET_SITE_RUNTIME_CONFIG", domain: DOMAIN },
      (response) => {
        if (chrome.runtime.lastError || !response?.ok) return;
        const cfg = response.data;
        isPaused = Boolean(cfg.isPaused);
        if (cfg.scriptletsEnabled !== undefined) {
          scriptletsEnabled = Boolean(cfg.scriptletsEnabled);
        }
        if (cfg.cosmeticsEnabled !== undefined) {
          cosmeticsEnabled = Boolean(cfg.cosmeticsEnabled);
        }
        antiPopunderEnabled = Boolean(cfg.antiPopunderEnabled);
        if (cfg.overlaySweeperEnabled !== undefined) {
          overlaySweeperEnabled = Boolean(cfg.overlaySweeperEnabled);
        }
        if (cfg.twitchGuardEnabled !== undefined) {
          twitchGuardEnabled = Boolean(cfg.twitchGuardEnabled);
        }
        if (cfg.youtubeGuardEnabled !== undefined) {
          youtubeGuardEnabled = Boolean(cfg.youtubeGuardEnabled);
        }
        if (cfg.autoCleanCopyEnabled !== undefined) {
          autoCleanCopyEnabled = Boolean(cfg.autoCleanCopyEnabled);
        }
        if (cfg.effectiveProfile) {
          effectiveProfile = String(cfg.effectiveProfile);
        }
        if (cfg.fingerprintShieldEnabled !== undefined) {
          fingerprintShieldEnabled = Boolean(cfg.fingerprintShieldEnabled);
        }
        applyCosmeticCss(cfg.selectors ?? []);
        if (!isPaused && antiPopunderEnabled && overlaySweeperEnabled) {
          sweepOverlays();
        }
      }
    );
  }

  initCosmetics();
  startOverlayObserver();
})();