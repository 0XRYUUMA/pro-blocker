import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, "../packages/extension");

async function run() {
  const { chromium } = await import("playwright");
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pro-blocker-e2e-"));

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      "--no-sandbox",
    ],
  });

  try {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent("serviceworker", {
        timeout: 15000,
      });
    }

    const swUrl = serviceWorker.url();
    const match = /^chrome-extension:\/\/([^/]+)\//.exec(swUrl);
    assert.ok(match, `Service worker URL inesperada: ${swUrl}`);
    const extensionId = match[1];

    // 1. Verify Popup opens with zero runtime errors
    const popupPage = await context.newPage();
    const popupErrors = [];
    popupPage.on("pageerror", (err) => popupErrors.push(err.message));
    await popupPage.goto(`chrome-extension://${extensionId}/ui/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });
    await popupPage.waitForSelector("#domain-label");
    await popupPage.waitForSelector("#diag-toggle-btn");
    assert.equal(popupErrors.length, 0, `Erros no popup: ${popupErrors.join("; ")}`);

    // 2. Verify Dashboard opens with zero runtime errors
    const dashPage = await context.newPage();
    const dashErrors = [];
    dashPage.on("pageerror", (err) => dashErrors.push(err.message));
    await dashPage.goto(
      `chrome-extension://${extensionId}/ui/dashboard/dashboard.html`,
      { waitUntil: "domcontentloaded" }
    );
    await dashPage.waitForSelector("#dashboard-rulesets .list-row", {
      timeout: 15000,
    });
    await dashPage.waitForSelector("#dashboard-privacy-toggle", {
      state: "attached",
    });
    await dashPage.waitForSelector("#shield-webrtc-toggle", {
      state: "attached",
    });
    assert.equal(dashErrors.length, 0, `Erros no dashboard: ${dashErrors.join("; ")}`);

    console.log(
      `Playwright E2E OK — Extension ID ${extensionId}, Popup e Dashboard renderizados sem erros.`
    );
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
