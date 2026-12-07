const domainLabel = document.getElementById("domain-label");
const statusChip = document.getElementById("status-chip");
const powerBtn = document.getElementById("power-btn");
const powerCaption = document.getElementById("power-caption");
const sessionBtn = document.getElementById("session-btn");
const diagToggleBtn = document.getElementById("diag-toggle-btn");
const reloadBtn = document.getElementById("reload-btn");
const diagCard = document.getElementById("diag-card");
const diagResetBtn = document.getElementById("diag-reset-btn");
const diagStep1Btn = document.getElementById("diag-step1-btn");
const diagStep2Btn = document.getElementById("diag-step2-btn");
const diagBlockedList = document.getElementById("diag-blocked-list");
const profileReason = document.getElementById("profile-reason");
const segButtons = document.querySelectorAll(".seg-btn");
const pickerBtn = document.getElementById("picker-btn");
const zapperBtn = document.getElementById("zapper-btn");
const antiPopunderToggle = document.getElementById("antipopunder-toggle");
const twitchGuardRow = document.getElementById("twitch-guard-row");
const twitchGuardToggle = document.getElementById("twitch-guard-toggle");
const youtubeGuardRow = document.getElementById("youtube-guard-row");
const youtubeGuardToggle = document.getElementById("youtube-guard-toggle");
const customRulesRow = document.getElementById("custom-rules-row");
const customRulesCount = document.getElementById("custom-rules-count");
const clearCosmeticsBtn = document.getElementById("clear-cosmetics-btn");
const manualSelectorInput = document.getElementById("manual-selector-input");
const manualSelectorBtn = document.getElementById("manual-selector-btn");
const whitelistMeta = document.getElementById("whitelist-meta");
const rulesetsListEl = document.getElementById("rulesets-list");
const popupTabs = document.querySelectorAll(".popup-tab");
const popupPanels = {
  site: document.getElementById("popup-panel-site"),
  lists: document.getElementById("popup-panel-lists"),
};
const listsCountBadge = document.getElementById("lists-count-badge");
const popupVersionBadge = document.getElementById("popup-version-badge");

if (popupVersionBadge && chrome.runtime?.getManifest) {
  popupVersionBadge.textContent = `v${chrome.runtime.getManifest().version}`;
}

let currentState = null;

const enableTransitions = () => document.body.classList.add("is-ready");
window.addEventListener("pointerdown", enableTransitions, { once: true, capture: true });
window.addEventListener("keydown", enableTransitions, { once: true, capture: true });

popupTabs.forEach((tabBtn) => {
  tabBtn.addEventListener("click", () => {
    const target = tabBtn.dataset.popupTab;
    popupTabs.forEach((btn) => {
      const active = btn === tabBtn;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    Object.entries(popupPanels).forEach(([key, panel]) => {
      panel?.classList.toggle("is-active", key === target);
    });
  });
});

function sendMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error ?? "Erro inesperado."));
        return;
      }
      resolve(response.data);
    });
  });
}

function showReloadHint() {
  if (currentState && !currentState.isInternalPage) {
    reloadBtn.classList.remove("hidden");
  }
}

async function loadTabBlockedRequests() {
  if (!currentState || currentState.isInternalPage || currentState.tabId === null) {
    diagBlockedList.innerHTML = "";
    return;
  }

  try {
    const data = await sendMessage({
      type: "GET_TAB_BLOCKED_REQUESTS",
      tabId: currentState.tabId,
    });
    diagBlockedList.innerHTML = "";

    if (!data.loggerSupported) {
      const msg = document.createElement("span");
      msg.className = "diag-empty";
      msg.textContent = "Logger detalhado requer modo desenvolvedor ativo no navegador.";
      diagBlockedList.append(msg);
      return;
    }

    if (!Array.isArray(data.requests) || data.requests.length === 0) {
      const msg = document.createElement("span");
      msg.className = "diag-empty";
      msg.textContent = "Nenhum bloqueio de rede registrado nesta aba.";
      diagBlockedList.append(msg);
      return;
    }

    for (const item of data.requests.slice(0, 5)) {
      const row = document.createElement("div");
      row.className = "diag-item";

      const host = document.createElement("span");
      host.className = "diag-host";
      host.title = item.url;
      host.textContent = `${item.host} (${item.resourceType})`;

      const allowBtn = document.createElement("button");
      allowBtn.className = "text-btn";
      allowBtn.type = "button";
      allowBtn.textContent = "Permitir";
      allowBtn.addEventListener("click", async () => {
        allowBtn.disabled = true;
        await sendMessage({
          type: "ADD_CUSTOM_NETWORK_RULE",
          raw: `@@||${item.host}^`,
        });
        allowBtn.textContent = "Liberado";
        showReloadHint();
      });

      row.append(host, allowBtn);
      diagBlockedList.append(row);
    }
  } catch (err) {
    diagBlockedList.innerHTML = "";
    const msg = document.createElement("span");
    msg.className = "diag-empty";
    msg.textContent = err.message;
    diagBlockedList.append(msg);
  }
}

function renderState(state) {
  currentState = state;
  whitelistMeta.textContent =
    state.whitelistCount === 1
      ? "1 exceção"
      : `${state.whitelistCount} exceções`;

  if (state.isInternalPage) {
    domainLabel.textContent = "Página interna";
    statusChip.textContent = "Inativo";
    statusChip.className = "status-chip chip-paused";
    powerBtn.className = "power-fab";
    powerBtn.disabled = true;
    sessionBtn.disabled = true;
    diagToggleBtn.disabled = true;
    diagCard.classList.add("hidden");
    pickerBtn.disabled = true;
    zapperBtn.disabled = true;
    antiPopunderToggle.disabled = true;
    customRulesRow.classList.add("hidden");
    twitchGuardRow.classList.add("hidden");
    youtubeGuardRow.classList.add("hidden");
    profileReason.textContent = "Indisponível";
    segButtons.forEach((b) => {
      b.disabled = true;
      b.classList.remove("is-active");
    });
    powerCaption.textContent = "O navegador restringe extensões nesta página";
  } else {
    domainLabel.textContent = state.domain;
    powerBtn.disabled = false;
    pickerBtn.disabled = false;
    zapperBtn.disabled = false;
    diagToggleBtn.disabled = false;
    antiPopunderToggle.disabled = state.isWhitelisted || state.isSessionPaused;
    antiPopunderToggle.checked = state.antiPopunderEnabled;
    twitchGuardRow.classList.toggle("hidden", !state.isTwitchDomain);
    twitchGuardToggle.checked = Boolean(state.twitchGuardEnabled);
    youtubeGuardRow.classList.toggle("hidden", !state.isYoutubeDomain);
    youtubeGuardToggle.checked = Boolean(state.youtubeGuardEnabled);
    sessionBtn.disabled = state.isWhitelisted;

    profileReason.textContent = state.isProfileOverridden
      ? "Manual"
      : `Auto: ${state.profileReason ?? "Padrão"}`;
    segButtons.forEach((btn) => {
      btn.disabled = state.isWhitelisted || state.isSessionPaused;
      btn.classList.toggle("is-active", btn.dataset.profile === state.effectiveProfile);
    });

    const hasDiagOverride = Boolean(
      state.siteOverride?.disableScriptlets ||
        state.siteOverride?.disableCosmetics ||
        state.siteOverride?.disableAntiPopunder
    );
    diagResetBtn.classList.toggle("hidden", !state.siteOverride);
    diagStep1Btn.classList.toggle(
      "is-applied",
      Boolean(state.siteOverride?.disableScriptlets)
    );
    diagStep2Btn.classList.toggle(
      "is-applied",
      Boolean(state.siteOverride?.disableCosmetics)
    );
    diagToggleBtn.textContent = hasDiagOverride
      ? "Diagnóstico ativo"
      : "Quebrou?";

    if (state.customCosmeticCount > 0) {
      customRulesRow.classList.remove("hidden");
      customRulesCount.textContent =
        state.customCosmeticCount === 1
          ? "1 regra salva"
          : `${state.customCosmeticCount} regras salvas`;
    } else {
      customRulesRow.classList.add("hidden");
    }

    if (state.isWhitelisted) {
      statusChip.textContent = "Pausado";
      statusChip.className = "status-chip chip-paused";
      powerBtn.className = "power-fab";
      powerBtn.setAttribute("aria-pressed", "false");
      powerCaption.textContent = "Site na whitelist permanente";
      sessionBtn.textContent = "Pausar sessão";
    } else if (state.isSessionPaused) {
      statusChip.textContent = "Sessão";
      statusChip.className = "status-chip chip-session";
      powerBtn.className = "power-fab is-session";
      powerBtn.setAttribute("aria-pressed", "false");
      powerCaption.textContent = "Pausado até fechar o navegador";
      sessionBtn.textContent = "Retomar agora";
    } else {
      statusChip.textContent = "Protegido";
      statusChip.className = "status-chip chip-active";
      powerBtn.className = "power-fab is-on";
      powerBtn.setAttribute("aria-pressed", "true");
      powerCaption.textContent =
        state.effectiveProfile === "safe"
          ? "Modo Leve (apenas DNR) neste site"
          : "Proteção ativa neste site";
      sessionBtn.textContent = "Pausar sessão";
    }
  }

  const enabledRulesetsCount = state.rulesetsCatalog.filter((r) => r.enabled).length;
  if (listsCountBadge) {
    listsCountBadge.textContent = `${enabledRulesetsCount}/${state.rulesetsCatalog.length}`;
  }

  rulesetsListEl.innerHTML = "";
  for (const rs of state.rulesetsCatalog) {
    const row = document.createElement("div");
    row.className = "list-row";

    const copy = document.createElement("div");
    copy.className = "row-copy";

    const title = document.createElement("span");
    title.className = "row-title";
    title.textContent = rs.name;

    const sub = document.createElement("span");
    sub.className = "row-sub";
    sub.textContent = rs.subtitle;

    copy.append(title, sub);

    const label = document.createElement("label");
    label.className = "m3-switch";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = rs.enabled;
    input.addEventListener("change", async () => {
      input.disabled = true;
      try {
        await sendMessage({
          type: "TOGGLE_RULESET",
          rulesetId: rs.id,
          enabled: input.checked,
        });
        rs.enabled = input.checked;
        if (listsCountBadge) {
          const activeNow = state.rulesetsCatalog.filter((r) => r.enabled).length;
          listsCountBadge.textContent = `${activeNow}/${state.rulesetsCatalog.length}`;
        }
        showReloadHint();
      } catch (err) {
        input.checked = !input.checked;
        console.error(err);
      } finally {
        input.disabled = false;
      }
    });

    const track = document.createElement("span");
    track.className = "m3-track";

    label.append(input, track);
    row.append(copy, label);
    rulesetsListEl.append(row);
  }
}

powerBtn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage) return;

  if (currentState.isSessionPaused && !currentState.isWhitelisted) {
    await sendMessage({
      type: "TOGGLE_SESSION_PAUSE",
      domain: currentState.domain,
      paused: false,
      tabId: currentState.tabId,
    });
  } else {
    await sendMessage({
      type: "TOGGLE_SITE_WHITELIST",
      domain: currentState.domain,
      allow: !currentState.isWhitelisted,
      tabId: currentState.tabId,
    });
  }

  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
  showReloadHint();
});

sessionBtn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage || currentState.isWhitelisted) {
    return;
  }

  await sendMessage({
    type: "TOGGLE_SESSION_PAUSE",
    domain: currentState.domain,
    paused: !currentState.isSessionPaused,
    tabId: currentState.tabId,
  });

  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
  showReloadHint();
});

segButtons.forEach((btn) => {
  btn.addEventListener("click", async () => {
    if (!currentState || currentState.isInternalPage) return;
    const profile = btn.dataset.profile;
    await sendMessage({
      type: "SET_SITE_OVERRIDE",
      domain: currentState.domain,
      patch: { profile },
    });
    const next = await sendMessage({ type: "GET_POPUP_STATE" });
    renderState(next);
    showReloadHint();
  });
});

diagToggleBtn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage) return;
  const opening = diagCard.classList.contains("hidden");
  diagCard.classList.toggle("hidden", !opening);
  if (opening) {
    await loadTabBlockedRequests();
  }
});

diagStep1Btn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage) return;
  const disable = !currentState.siteOverride?.disableScriptlets;
  await sendMessage({
    type: "SET_SITE_OVERRIDE",
    domain: currentState.domain,
    patch: { disableScriptlets: disable, disableAntiPopunder: disable },
  });
  if (currentState.tabId) {
    await chrome.tabs.reload(currentState.tabId);
  }
  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
});

diagStep2Btn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage) return;
  const disable = !currentState.siteOverride?.disableCosmetics;
  await sendMessage({
    type: "SET_SITE_OVERRIDE",
    domain: currentState.domain,
    patch: { disableCosmetics: disable },
  });
  if (currentState.tabId) {
    await chrome.tabs.reload(currentState.tabId);
  }
  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
});

diagResetBtn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage) return;
  await sendMessage({
    type: "CLEAR_SITE_OVERRIDE",
    domain: currentState.domain,
  });
  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
  showReloadHint();
});

twitchGuardToggle.addEventListener("change", async () => {
  await sendMessage({
    type: "TOGGLE_TWITCH_GUARD",
    enabled: twitchGuardToggle.checked,
  });
  showReloadHint();
});

youtubeGuardToggle.addEventListener("change", async () => {
  await sendMessage({
    type: "TOGGLE_YOUTUBE_GUARD",
    enabled: youtubeGuardToggle.checked,
  });
  showReloadHint();
});

antiPopunderToggle.addEventListener("change", async () => {
  if (!currentState || currentState.isInternalPage) return;
  await sendMessage({
    type: "TOGGLE_ANTI_POPUNDER",
    domain: currentState.domain,
    enabled: antiPopunderToggle.checked,
  });
  showReloadHint();
});

pickerBtn.addEventListener("click", () => {
  if (!currentState?.tabId || currentState.isInternalPage) return;
  chrome.runtime.sendMessage(
    { type: "LAUNCH_INTERACTIVE_TOOL", tabId: currentState.tabId, mode: "picker" },
    () => {
      void chrome.runtime.lastError;
      window.close();
    }
  );
});

zapperBtn.addEventListener("click", () => {
  if (!currentState?.tabId || currentState.isInternalPage) return;
  chrome.runtime.sendMessage(
    { type: "LAUNCH_INTERACTIVE_TOOL", tabId: currentState.tabId, mode: "zapper" },
    () => {
      void chrome.runtime.lastError;
      window.close();
    }
  );
});

clearCosmeticsBtn.addEventListener("click", async () => {
  if (!currentState || currentState.isInternalPage) return;
  await sendMessage({
    type: "CLEAR_COSMETIC_RULES",
    domain: currentState.domain,
  });
  if (currentState.tabId) {
    chrome.tabs.sendMessage(currentState.tabId, { type: "REFRESH_COSMETICS" });
  }
  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
});

reloadBtn.addEventListener("click", async () => {
  if (!currentState?.tabId) return;
  await chrome.tabs.reload(currentState.tabId);
  window.close();
});

async function init() {
  try {
    const state = await sendMessage({ type: "GET_POPUP_STATE" });
    renderState(state);
    document.body.classList.add("is-loaded");
  } catch (err) {
    domainLabel.textContent = "Erro ao carregar";
    powerCaption.textContent = err.message;
    document.body.classList.add("is-loaded");
  }
}

async function handleAddManualSelector() {
  if (!currentState || currentState.isInternalPage) return;
  const selector = manualSelectorInput.value.trim();
  if (!selector) return;
  await sendMessage({
    type: "ADD_COSMETIC_RULE",
    domain: currentState.domain,
    selector,
  });
  manualSelectorInput.value = "";
  if (currentState.tabId) {
    chrome.tabs.sendMessage(currentState.tabId, { type: "REFRESH_COSMETICS" });
  }
  const next = await sendMessage({ type: "GET_POPUP_STATE" });
  renderState(next);
}

manualSelectorBtn.addEventListener("click", handleAddManualSelector);
manualSelectorInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") handleAddManualSelector();
});

const openDashboardBtn = document.getElementById("open-dashboard-btn");
openDashboardBtn?.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

init();
