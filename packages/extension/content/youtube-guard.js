(() => {
  if (window.__proBlockerYoutubeGuardInstalled) return;
  window.__proBlockerYoutubeGuardInstalled = true;

  const STYLE_ID = "pro-blocker-youtube-css";

  const isDisabled = () =>
    document.documentElement?.dataset?.proBlockerPaused === "1" ||
    document.documentElement?.dataset?.proBlockerYoutubeGuard === "0";

  function syncStyle() {
    const existing = document.getElementById(STYLE_ID);
    if (isDisabled()) {
      existing?.remove();
      return;
    }
    if (existing) return;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      ytd-ad-slot-renderer,
      ytd-banner-promo-renderer,
      ytd-promoted-sparkles-web-renderer,
      ytd-companion-slot-renderer,
      ytd-in-feed-ad-layout-renderer,
      #masthead-ad,
      #player-ads,
      ytd-merch-shelf-renderer,
      ytd-enforcement-message-view-model,
      tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) {
        display: none !important;
      }
    `;
    (document.head || document.documentElement)?.appendChild(style);
  }

  function sweepYoutubeAnnoyances() {
    if (isDisabled()) return;

    const closeButtons = document.querySelectorAll(
      ".ytp-ad-overlay-close-button, .ytp-ad-skip-button-modern"
    );
    for (const btn of closeButtons) {
      if (btn instanceof HTMLElement) {
        try {
          btn.click();
        } catch {
          // Ignore click errors
        }
      }
    }

    const enforcement = document.querySelector("ytd-enforcement-message-view-model");
    if (enforcement) {
      const dialog = enforcement.closest("tp-yt-paper-dialog");
      if (dialog) dialog.remove();
      for (const backdrop of document.querySelectorAll("tp-yt-iron-overlay-backdrop")) {
        backdrop.remove();
      }
      const video = document.querySelector("video");
      if (video && video.paused) {
        video.play().catch(() => {});
      }
    }
  }

  function startObserver() {
    syncStyle();
    if (!document.documentElement) return;

    let scheduled = false;
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "attributes" && m.target === document.documentElement) {
          syncStyle();
          return;
        }
      }
      if (isDisabled() || scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        sweepYoutubeAnnoyances();
      }, 150);
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-pro-blocker-paused", "data-pro-blocker-youtube-guard"],
    });
  }

  if (document.documentElement) {
    startObserver();
  } else {
    window.addEventListener("DOMContentLoaded", startObserver, { once: true });
  }
})();
