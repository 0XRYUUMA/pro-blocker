(() => {
  const IS_TEST_MODE = Boolean(globalThis.__PRO_BLOCKER_TEST_MODE__);
  if (!IS_TEST_MODE && typeof window !== "undefined") {
    if (window.__proBlockerYoutubeGuardInstalled) return;
    window.__proBlockerYoutubeGuardInstalled = true;
  }

  const AD_KEYS = ["adPlacements", "playerAds", "adSlots", "adBreakHeartbeatParams"];

  function pruneYoutubePlayerData(obj) {
    if (!obj || typeof obj !== "object") return false;
    let modified = false;

    const stripTarget = (target) => {
      if (!target || typeof target !== "object") return;
      for (const key of AD_KEYS) {
        if (Object.prototype.hasOwnProperty.call(target, key)) {
          delete target[key];
          modified = true;
        }
      }
    };

    if (Array.isArray(obj)) {
      for (const item of obj) {
        if (pruneYoutubePlayerData(item)) modified = true;
      }
      return modified;
    }

    stripTarget(obj);
    if (obj.playerResponse && typeof obj.playerResponse === "object") {
      stripTarget(obj.playerResponse);
    }
    return modified;
  }

  if (IS_TEST_MODE) {
    globalThis.__proBlockerYoutubeGuardApi = {
      pruneYoutubePlayerData,
    };
    return;
  }

  const STYLE_ID = "pro-blocker-youtube-css";
  const PLAYER_API_RE = /\/youtubei\/v1\/(?:player|next|reel\/reel_item_watch)\b/i;

  const isDisabled = () =>
    document.documentElement?.dataset?.proBlockerPaused === "1" ||
    document.documentElement?.dataset?.proBlockerYoutubeGuard === "0";

  // 1. Prune YouTube ad payloads during SPA navigation
  if (typeof window.fetch === "function") {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async function guardedYoutubeFetch(input, init) {
      const res = await nativeFetch(input, init);
      try {
        if (isDisabled() || !res || !res.ok) return res;
        const url = typeof input === "string" ? input : input?.url ?? input?.href ?? "";
        if (!PLAYER_API_RE.test(url)) return res;

        const contentType = res.headers?.get?.("content-type") || "";
        if (!contentType.includes("json")) return res;

        const data = await res.clone().json();
        if (!pruneYoutubePlayerData(data)) return res;

        const headers = new Headers(res.headers);
        headers.delete("content-length");
        return new Response(JSON.stringify(data), {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      } catch {
        return res;
      }
    };
  }

  if (typeof Response !== "undefined" && Response.prototype?.json) {
    const nativeRespJson = Response.prototype.json;
    Response.prototype.json = async function guardedYoutubeResponseJson() {
      const data = await nativeRespJson.call(this);
      try {
        if (!isDisabled() && data && typeof data === "object") {
          pruneYoutubePlayerData(data);
        }
      } catch {
        // Ignore non-mutable objects
      }
      return data;
    };
  }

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

  let mutedForAd = false;
  let savedPriorMute = false;

  function restoreAdMute(video) {
    if (!mutedForAd) return;
    if (video) {
      try {
        video.muted = savedPriorMute;
      } catch {
        // Ignore audio state errors
      }
    }
    mutedForAd = false;
  }

  function sweepYoutubeAnnoyances() {
    if (isDisabled()) {
      restoreAdMute(document.querySelector("video"));
      return;
    }

    const skipOrCloseButtons = document.querySelectorAll(
      ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-overlay-close-button"
    );
    for (const btn of skipOrCloseButtons) {
      if (btn instanceof HTMLElement) {
        try {
          btn.click();
        } catch {
          // Ignore click errors
        }
      }
    }

    const adPlayer = document.querySelector(".html5-video-player.ad-showing");
    const video = document.querySelector(".html5-video-player video") || document.querySelector("video");
    if (adPlayer && video instanceof HTMLVideoElement) {
      if (!mutedForAd) {
        savedPriorMute = Boolean(video.muted);
        mutedForAd = true;
      }
      if (!video.muted) {
        video.muted = true;
      }
      if (
        Number.isFinite(video.duration) &&
        video.duration > 0 &&
        video.duration < 600 &&
        video.currentTime < video.duration - 0.25
      ) {
        try {
          video.currentTime = Math.max(0, video.duration - 0.1);
        } catch {
          // Ignore seek restrictions while loading
        }
      }
    } else {
      restoreAdMute(video instanceof HTMLVideoElement ? video : null);
    }

    const enforcement = document.querySelector("ytd-enforcement-message-view-model");
    if (enforcement) {
      const dialog = enforcement.closest("tp-yt-paper-dialog");
      if (dialog) dialog.remove();
      for (const backdrop of document.querySelectorAll("tp-yt-iron-overlay-backdrop")) {
        backdrop.remove();
      }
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
          if (isDisabled()) {
            restoreAdMute(document.querySelector("video"));
          }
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
