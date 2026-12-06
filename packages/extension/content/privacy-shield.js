(() => {
  if (window.__proBlockerPrivacyShieldInstalled) return;
  window.__proBlockerPrivacyShieldInstalled = true;

  function isShieldDisabled() {
    const ds = document.documentElement?.dataset;
    if (
      ds?.proBlockerPaused === "1" ||
      ds?.proBlockerFingerprint === "0" ||
      ds?.proBlockerProfile === "safe"
    ) {
      return true;
    }
    try {
      if (sessionStorage.getItem("__pb_fp_off") === "1") return true;
    } catch {
      // Ignore restricted storage frames
    }
    return false;
  }

  // 1. Neutralize Battery Status API (classic silent fingerprinting vector)
  if (typeof navigator !== "undefined" && typeof navigator.getBattery === "function") {
    const nativeGetBattery = navigator.getBattery.bind(navigator);
    const genericBattery = Object.freeze({
      charging: true,
      chargingTime: 0,
      dischargingTime: Infinity,
      level: 1.0,
      onchargingchange: null,
      onchargingtimechange: null,
      ondischargingtimechange: null,
      onlevelchange: null,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    });

    try {
      Object.defineProperty(navigator, "getBattery", {
        configurable: true,
        value: function guardedGetBattery() {
          if (isShieldDisabled()) {
            return nativeGetBattery();
          }
          return Promise.resolve(genericBattery);
        },
      });
    } catch {
      // Ignore if non-configurable
    }
  }

  // 2. Sanitize pre-permission mediaDevices.enumerateDevices() (never breaks active calls)
  if (
    typeof navigator !== "undefined" &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.enumerateDevices === "function"
  ) {
    const nativeEnumerate = navigator.mediaDevices.enumerateDevices.bind(
      navigator.mediaDevices
    );
    try {
      Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
        configurable: true,
        value: async function guardedEnumerateDevices() {
          const devices = await nativeEnumerate();
          if (isShieldDisabled() || !Array.isArray(devices) || devices.length === 0) {
            return devices;
          }
          // If the user already granted permission, at least one device carries a non-empty label
          const hasPermission = devices.some((d) => Boolean(d?.label));
          if (hasPermission) {
            return devices;
          }
          return [
            {
              deviceId: "",
              groupId: "",
              kind: "audioinput",
              label: "",
              toJSON() {
                return { deviceId: "", groupId: "", kind: "audioinput", label: "" };
              },
            },
          ];
        },
      });
    } catch {
      // Ignore if non-configurable
    }
  }
})();
