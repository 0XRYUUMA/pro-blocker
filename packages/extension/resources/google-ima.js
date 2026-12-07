(() => {
  const g = (window.google = window.google || {});
  if (g.ima) return;
  const noop = () => {};
  class EventDispatcher {
    addEventListener() {}
    removeEventListener() {}
  }
  class AdsManager extends EventDispatcher {
    init() {}
    start() {}
    stop() {}
    pause() {}
    resume() {}
    resize() {}
    destroy() {}
    setVolume() {}
    getVolume() {
      return 0;
    }
    getRemainingTime() {
      return 0;
    }
    getCuePoints() {
      return [];
    }
  }
  class AdsLoader extends EventDispatcher {
    constructor() {
      super();
      this._listeners = {};
    }
    addEventListener(type, fn) {
      if (type === "adsManagerLoaded" && typeof fn === "function") {
        setTimeout(() => {
          try {
            fn({ getAdsManager: () => new AdsManager() });
          } catch {
            // Ignore player handler errors
          }
        }, 0);
      }
    }
    contentComplete() {}
    requestAds() {}
    destroy() {}
    getSettings() {
      return g.ima.settings;
    }
  }
  g.ima = {
    AdDisplayContainer: class {
      initialize() {}
      destroy() {}
    },
    AdsLoader,
    AdsManager,
    AdsRequest: class {},
    AdsRenderingSettings: class {},
    AdEvent: {
      Type: {
        ALL_ADS_COMPLETED: "allAdsCompleted",
        COMPLETE: "complete",
        CONTENT_PAUSE_REQUESTED: "contentPauseRequested",
        CONTENT_RESUME_REQUESTED: "contentResumeRequested",
        LOADED: "loaded",
        SKIPPED: "skipped",
        STARTED: "started",
      },
    },
    AdsManagerLoadedEvent: { Type: { ADS_MANAGER_LOADED: "adsManagerLoaded" } },
    AdErrorEvent: { Type: { AD_ERROR: "adError" } },
    ViewMode: { NORMAL: "normal", FULLSCREEN: "fullscreen" },
    OmidAccessMode: { FULL: "full", LIMITED: "limited", DOMAIN: "domain" },
    settings: {
      setLocale: noop,
      setVpaidMode: noop,
      setDisableCustomPlaybackForIOS10Plus: noop,
      setNumRedirects: noop,
      setPlayerType: noop,
      setPlayerVersion: noop,
      setAutoPlayAdBreaks: noop,
    },
    dai: { StreamManager: EventDispatcher },
  };
})();
