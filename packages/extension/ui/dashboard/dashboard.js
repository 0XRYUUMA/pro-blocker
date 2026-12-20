const navItems = document.querySelectorAll(".nav-item");
const tabPanels = document.querySelectorAll(".tab-panel");
const toastEl = document.getElementById("toast");

const kpiRulesets = document.getElementById("kpi-rulesets");
const kpiNetRules = document.getElementById("kpi-net-rules");
const kpiCosmetics = document.getElementById("kpi-cosmetics");
const kpiWhitelist = document.getElementById("kpi-whitelist");
const dashboardRulesets = document.getElementById("dashboard-rulesets");
const remoteSyncStatus = document.getElementById("remote-sync-status");
const remoteSyncBtn = document.getElementById("remote-sync-btn");
const dashboardTwitchToggle = document.getElementById("dashboard-twitch-toggle");
const dashboardYoutubeToggle = document.getElementById("dashboard-youtube-toggle");
const dashboardPrivacyToggle = document.getElementById("dashboard-privacy-toggle");
const dashboardAutocleanToggle = document.getElementById("dashboard-autoclean-toggle");
const shieldWebrtcToggle = document.getElementById("shield-webrtc-toggle");
const shieldHttpsToggle = document.getElementById("shield-https-toggle");
const shieldGpcToggle = document.getElementById("shield-gpc-toggle");
const shieldFpToggle = document.getElementById("shield-fp-toggle");
const shieldSandboxToggle = document.getElementById("shield-sandbox-toggle");
const sessionTotalChip = document.getElementById("session-total-chip");
const sessionStatsBody = document.getElementById("session-stats-body");

const netRuleForm = document.getElementById("net-rule-form");
const netRuleInput = document.getElementById("net-rule-input");
const netRulesList = document.getElementById("net-rules-list");

const cosmeticRuleForm = document.getElementById("cosmetic-rule-form");
const cosmeticDomainInput = document.getElementById("cosmetic-domain-input");
const cosmeticSelectorInput = document.getElementById("cosmetic-selector-input");
const cosmeticRulesList = document.getElementById("cosmetic-rules-list");

const whitelistForm = document.getElementById("whitelist-form");
const whitelistInput = document.getElementById("whitelist-input");
const whitelistList = document.getElementById("whitelist-list");

const loggerUnsupportedBanner = document.getElementById("logger-unsupported-banner");
const loggerSearch = document.getElementById("logger-search");
const loggerPauseBtn = document.getElementById("logger-pause-btn");
const loggerClearBtn = document.getElementById("logger-clear-btn");
const loggerTbody = document.getElementById("logger-tbody");

const exportBtn = document.getElementById("export-btn");
const importInput = document.getElementById("import-input");
const dashboardVersionBadge = document.getElementById("dashboard-version-badge");

if (dashboardVersionBadge && chrome.runtime?.getManifest) {
  dashboardVersionBadge.textContent = `v${chrome.runtime.getManifest().version}`;
}

let state = null;
let loggerEvents = [];
let loggerPaused = false;
let toastTimer = null;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2600);
}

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

// Navigation tabs
navItems.forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    navItems.forEach((b) => b.classList.toggle("is-active", b === btn));
    tabPanels.forEach((p) =>
      p.classList.toggle("is-active", p.id === `tab-${target}`)
    );
  });
});

function renderOverview() {
  const activeCount = state.rulesetsCatalog.filter((r) => r.enabled).length;
  const cosmeticTotal = Object.values(state.cosmeticRules).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );

  kpiRulesets.textContent = `${activeCount} / ${state.rulesetsCatalog.length}`;
  kpiNetRules.textContent = String(state.customNetworkRules.length);
  kpiCosmetics.textContent = String(cosmeticTotal);
  kpiWhitelist.textContent = String(state.whitelistedDomains.length);
  dashboardTwitchToggle.checked = Boolean(state.twitchGuardEnabled);
  dashboardYoutubeToggle.checked = Boolean(state.youtubeGuardEnabled);
  dashboardPrivacyToggle.checked = Boolean(state.privacyEnhancementsEnabled);
  dashboardAutocleanToggle.checked = Boolean(state.autoCleanCopyEnabled);

  const shield = state.privacyShield ?? {};
  shieldWebrtcToggle.checked = shield.webrtcLeakProtect !== false;
  shieldHttpsToggle.checked = shield.httpsUpgradeEnabled !== false;
  shieldGpcToggle.checked = shield.gpcHeadersEnabled !== false;
  shieldFpToggle.checked = shield.fingerprintShieldEnabled !== false;
  shieldSandboxToggle.checked = shield.disablePrivacySandbox !== false;

  const stats = state.sessionStats ?? { totalBlocked: 0, byRuleset: {}, topDomains: [] };
  sessionTotalChip.textContent = `${stats.totalBlocked} na sessão`;
  sessionStatsBody.innerHTML = "";
  if (!state.loggerSupported) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Estatísticas detalhadas ficam disponíveis com a extensão em modo desenvolvedor.";
    sessionStatsBody.append(empty);
  } else if (stats.topDomains.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Nenhum bloqueio registrado nesta sessão ainda.";
    sessionStatsBody.append(empty);
  } else {
    for (const item of stats.topDomains) {
      const row = document.createElement("div");
      row.className = "list-row";
      const domainEl = document.createElement("span");
      domainEl.className = "row-title mono";
      domainEl.textContent = item.domain;
      const countEl = document.createElement("span");
      countEl.className = "chip-muted";
      countEl.textContent = `${item.count}x`;
      row.append(domainEl, countEl);
      sessionStatsBody.append(row);
    }
  }

  dashboardRulesets.innerHTML = "";
  if (remoteSyncStatus) {
    const rf = state.remoteQuickfixes;
    if (rf?.lastError) {
      remoteSyncStatus.textContent = `Erro sync: ${rf.lastError}`;
    } else if (rf?.source === "bundled" && rf?.lastUpdatedAt) {
      const when = new Date(rf.lastUpdatedAt).toLocaleString("pt-BR");
      const total =
        (rf.counts?.dnrRules ?? 0) +
        (rf.counts?.exactSites ?? 0) +
        (rf.counts?.wildcardSites ?? 0);
      remoteSyncStatus.textContent = `Local (${total}) · ${when}${rf.remoteError ? ` (remoto: ${rf.remoteError})` : ""}`;
    } else if (rf?.lastUpdatedAt) {
      const when = new Date(rf.lastUpdatedAt).toLocaleString("pt-BR");
      const total =
        (rf.counts?.dnrRules ?? 0) +
        (rf.counts?.exactSites ?? 0) +
        (rf.counts?.wildcardSites ?? 0);
      remoteSyncStatus.textContent = `Remoto (${total}) · ${when}`;
    } else if (rf?.lastCheckedAt) {
      remoteSyncStatus.textContent = "Remoto em dia";
    } else {
      remoteSyncStatus.textContent = "Quick Fixes: local";
    }
  }
  for (const rs of state.rulesetsCatalog) {
    const row = document.createElement("div");
    row.className = "list-row";

    const copy = document.createElement("div");
    copy.className = "row-copy";
    copy.innerHTML = `<span class="row-title">${rs.name}</span><span class="row-sub">${rs.subtitle} (${rs.id})</span>`;

    const label = document.createElement("label");
    label.className = "m3-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = rs.enabled;
    input.addEventListener("change", async () => {
      try {
        await sendMessage({
          type: "TOGGLE_RULESET",
          rulesetId: rs.id,
          enabled: input.checked,
        });
        await refresh();
        showToast(`${rs.name} ${input.checked ? "ativada" : "desativada"}.`);
      } catch (err) {
        input.checked = !input.checked;
        showToast(err.message);
      }
    });

    const track = document.createElement("span");
    track.className = "m3-track";
    label.append(input, track);

    row.append(copy, label);
    dashboardRulesets.append(row);
  }
}

function renderCustomRules() {
  // Network rules
  netRulesList.innerHTML = "";
  if (state.customNetworkRules.length === 0) {
    netRulesList.innerHTML =
      '<div class="empty-state">Nenhuma regra de rede manual cadastrada.</div>';
  } else {
    for (const rule of state.customNetworkRules) {
      const row = document.createElement("div");
      row.className = "list-row";

      const left = document.createElement("div");
      const badgeClass = rule.isAllow ? "badge-allow" : "badge-block";
      const badgeLabel = rule.isAllow ? "Exceção" : "Bloquear";
      left.innerHTML = `<span class="badge ${badgeClass}">${badgeLabel}</span><span class="mono"></span>`;
      left.querySelector(".mono").textContent = rule.raw;

      const delBtn = document.createElement("button");
      delBtn.className = "btn-danger-text";
      delBtn.type = "button";
      delBtn.textContent = "Remover";
      delBtn.addEventListener("click", async () => {
        await sendMessage({ type: "REMOVE_CUSTOM_NETWORK_RULE", ruleId: rule.id });
        await refresh();
        showToast("Regra removida.");
      });

      row.append(left, delBtn);
      netRulesList.append(row);
    }
  }

  // Cosmetic rules
  cosmeticRulesList.innerHTML = "";
  const cosmeticEntries = Object.entries(state.cosmeticRules).flatMap(
    ([domain, selectors]) =>
      (Array.isArray(selectors) ? selectors : []).map((selector) => ({
        domain,
        selector,
      }))
  );

  if (cosmeticEntries.length === 0) {
    cosmeticRulesList.innerHTML =
      '<div class="empty-state">Nenhuma regra cosmética customizada salva.</div>';
  } else {
    for (const item of cosmeticEntries) {
      const row = document.createElement("div");
      row.className = "list-row";

      const copy = document.createElement("div");
      copy.className = "row-copy";
      const title = document.createElement("span");
      title.className = "row-title";
      title.textContent = item.domain;
      const sub = document.createElement("span");
      sub.className = "row-sub mono";
      sub.textContent = item.selector;
      copy.append(title, sub);

      const delBtn = document.createElement("button");
      delBtn.className = "btn-danger-text";
      delBtn.type = "button";
      delBtn.textContent = "Remover";
      delBtn.addEventListener("click", async () => {
        await sendMessage({
          type: "REMOVE_COSMETIC_RULE",
          domain: item.domain,
          selector: item.selector,
        });
        await refresh();
        showToast("Filtro cosmético removido.");
      });

      row.append(copy, delBtn);
      cosmeticRulesList.append(row);
    }
  }

  // Whitelist
  whitelistList.innerHTML = "";
  if (state.whitelistedDomains.length === 0) {
    whitelistList.innerHTML =
      '<div class="empty-state">Nenhum site na whitelist permanente.</div>';
  } else {
    for (const domain of state.whitelistedDomains) {
      const row = document.createElement("div");
      row.className = "list-row";

      const label = document.createElement("span");
      label.className = "row-title mono";
      label.textContent = domain;

      const delBtn = document.createElement("button");
      delBtn.className = "btn-danger-text";
      delBtn.type = "button";
      delBtn.textContent = "Reativar proteção";
      delBtn.addEventListener("click", async () => {
        await sendMessage({
          type: "TOGGLE_SITE_WHITELIST",
          domain,
          allow: false,
        });
        await refresh();
        showToast(`Proteção reativada em ${domain}.`);
      });

      row.append(label, delBtn);
      whitelistList.append(row);
    }
  }
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString("pt-BR", { hour12: false });
}

function renderLogger() {
  loggerUnsupportedBanner.classList.toggle("hidden", state.loggerSupported);
  const query = loggerSearch.value.trim().toLowerCase();

  const filtered = query
    ? loggerEvents.filter(
        (ev) =>
          ev.url.toLowerCase().includes(query) ||
          ev.rulesetId.toLowerCase().includes(query) ||
          ev.resourceType.toLowerCase().includes(query)
      )
    : loggerEvents;

  loggerTbody.innerHTML = "";
  if (filtered.length === 0) {
    loggerTbody.innerHTML =
      '<tr><td colspan="5" class="empty-state">Nenhum evento registrado ainda. Navegue em uma aba para ver bloqueios em tempo real.</td></tr>';
    return;
  }

  for (const ev of filtered.slice(0, 120)) {
    const tr = document.createElement("tr");

    const tdTime = document.createElement("td");
    tdTime.className = "mono";
    tdTime.textContent = formatTime(ev.timestamp);

    const tdType = document.createElement("td");
    tdType.textContent = ev.resourceType;

    const tdRule = document.createElement("td");
    tdRule.className = "mono";
    tdRule.textContent = `${ev.rulesetId} #${ev.ruleId}`;

    const tdUrl = document.createElement("td");
    tdUrl.className = "mono url-cell";
    tdUrl.title = ev.url;
    tdUrl.textContent = ev.url;

    const tdAction = document.createElement("td");
    const allowBtn = document.createElement("button");
    allowBtn.className = "btn-tonal";
    allowBtn.style.padding = "4px 10px";
    allowBtn.style.fontSize = "11.5px";
    allowBtn.type = "button";
    allowBtn.textContent = "+ Exceção";
    allowBtn.addEventListener("click", async () => {
      try {
        const host = new URL(ev.url).hostname;
        await sendMessage({
          type: "ADD_CUSTOM_NETWORK_RULE",
          raw: `@@||${host}^`,
        });
        await refresh();
        showToast(`Exceção criada para ${host}.`);
      } catch (err) {
        showToast(err.message);
      }
    });
    tdAction.append(allowBtn);

    tr.append(tdTime, tdType, tdRule, tdUrl, tdAction);
    loggerTbody.append(tr);
  }
}

// Form handlers
netRuleForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    await sendMessage({
      type: "ADD_CUSTOM_NETWORK_RULE",
      raw: netRuleInput.value,
    });
    netRuleInput.value = "";
    await refresh();
    showToast("Regra de rede aplicada.");
  } catch (err) {
    showToast(err.message);
  }
});

cosmeticRuleForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    await sendMessage({
      type: "ADD_COSMETIC_RULE",
      domain: cosmeticDomainInput.value,
      selector: cosmeticSelectorInput.value,
    });
    cosmeticSelectorInput.value = "";
    await refresh();
    showToast("Regra cosmética salva.");
  } catch (err) {
    showToast(err.message);
  }
});

whitelistForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    await sendMessage({
      type: "TOGGLE_SITE_WHITELIST",
      domain: whitelistInput.value,
      allow: true,
    });
    whitelistInput.value = "";
    await refresh();
    showToast("Domínio adicionado à whitelist.");
  } catch (err) {
    showToast(err.message);
  }
});

loggerSearch.addEventListener("input", renderLogger);

loggerPauseBtn.addEventListener("click", () => {
  loggerPaused = !loggerPaused;
  loggerPauseBtn.textContent = loggerPaused ? "Retomar" : "Pausar";
});

loggerClearBtn.addEventListener("click", async () => {
  await sendMessage({ type: "CLEAR_LOGGER_EVENTS" });
  loggerEvents = [];
  renderLogger();
  showToast("Logger limpo.");
});

exportBtn.addEventListener("click", async () => {
  const backup = await sendMessage({ type: "EXPORT_BACKUP" });
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pro-blocker-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Backup JSON exportado.");
});

importInput.addEventListener("change", async () => {
  const file = importInput.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    await sendMessage({ type: "IMPORT_BACKUP", payload: parsed });
    await refresh();
    showToast("Backup restaurado com sucesso!");
  } catch (err) {
    showToast(`Falha ao importar: ${err.message}`);
  } finally {
    importInput.value = "";
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "LOGGER_EVENT" && !loggerPaused) {
    loggerEvents.unshift(message.entry);
    if (loggerEvents.length > 200) loggerEvents.length = 200;
    renderLogger();
  }
});

async function refresh() {
  state = await sendMessage({ type: "GET_DASHBOARD_STATE" });
  loggerEvents = state.loggerEvents ?? [];
  renderOverview();
  renderCustomRules();
  renderLogger();
}

dashboardTwitchToggle.addEventListener("change", async () => {
  try {
    await sendMessage({
      type: "TOGGLE_TWITCH_GUARD",
      enabled: dashboardTwitchToggle.checked,
    });
    showToast(
      `Modo Twitch ${dashboardTwitchToggle.checked ? "ativado" : "desativado"}.`
    );
  } catch (err) {
    dashboardTwitchToggle.checked = !dashboardTwitchToggle.checked;
    showToast(err.message);
  }
});

dashboardYoutubeToggle.addEventListener("change", async () => {
  try {
    await sendMessage({
      type: "TOGGLE_YOUTUBE_GUARD",
      enabled: dashboardYoutubeToggle.checked,
    });
    showToast(
      `Modo YouTube ${dashboardYoutubeToggle.checked ? "ativado" : "desativado"}.`
    );
  } catch (err) {
    dashboardYoutubeToggle.checked = !dashboardYoutubeToggle.checked;
    showToast(err.message);
  }
});

dashboardPrivacyToggle.addEventListener("change", async () => {
  try {
    await sendMessage({
      type: "TOGGLE_PRIVACY_ENHANCEMENTS",
      enabled: dashboardPrivacyToggle.checked,
    });
    showToast(
      `Anti-Beacon & Limpeza DNR ${dashboardPrivacyToggle.checked ? "ativados" : "desativados"}.`
    );
  } catch (err) {
    dashboardPrivacyToggle.checked = !dashboardPrivacyToggle.checked;
    showToast(err.message);
  }
});

dashboardAutocleanToggle.addEventListener("change", async () => {
  try {
    await sendMessage({
      type: "TOGGLE_AUTO_CLEAN_COPY",
      enabled: dashboardAutocleanToggle.checked,
    });
    showToast(
      `Limpeza ao copiar ${dashboardAutocleanToggle.checked ? "ativada" : "desativada"}.`
    );
  } catch (err) {
    dashboardAutocleanToggle.checked = !dashboardAutocleanToggle.checked;
    showToast(err.message);
  }
});

function bindShieldToggle(el, key, label) {
  el?.addEventListener("change", async () => {
    try {
      await sendMessage({
        type: "UPDATE_PRIVACY_SHIELD",
        patch: { [key]: el.checked },
      });
      showToast(`${label} ${el.checked ? "ativado" : "desativado"}.`);
    } catch (err) {
      el.checked = !el.checked;
      showToast(err.message);
    }
  });
}

bindShieldToggle(shieldWebrtcToggle, "webrtcLeakProtect", "WebRTC Anti-IP-Leak");
bindShieldToggle(shieldHttpsToggle, "httpsUpgradeEnabled", "HTTPS-First");
bindShieldToggle(shieldGpcToggle, "gpcHeadersEnabled", "Sec-GPC & Cabeçalhos 3P");
bindShieldToggle(shieldFpToggle, "fingerprintShieldEnabled", "Anti-Fingerprinting");
bindShieldToggle(shieldSandboxToggle, "disablePrivacySandbox", "Bloqueio Privacy Sandbox");

remoteSyncBtn?.addEventListener("click", async () => {
  remoteSyncBtn.disabled = true;
  try {
    const res = await sendMessage({ type: "SYNC_REMOTE_QUICKFIXES", force: true });
    await refresh();
    if (res?.lastError) {
      showToast(`Falha na sincronização: ${res.lastError}`);
    } else if (res?.source === "bundled") {
      showToast(
        `Quick Fixes locais aplicados${res.remoteError ? ` (remoto indisponível: ${res.remoteError})` : ""}.`
      );
    } else {
      showToast("Quick Fixes remotos sincronizados.");
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    remoteSyncBtn.disabled = false;
  }
});

refresh().catch((err) => showToast(err.message));
