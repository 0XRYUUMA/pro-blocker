import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(REPO_ROOT, "packages", "extension");
const DIST_DIR = path.join(REPO_ROOT, "dist");
const EXCLUDED_NAMES = new Set(["_metadata", "package.json", ".DS_Store", "Thumbs.db"]);

function copyCleanExtensionTree(srcDir, destDir) {
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (srcPath) => !EXCLUDED_NAMES.has(path.basename(srcPath)),
  });
}

function listArchiveEntries(zipPath) {
  const raw = execFileSync("tar", ["-tf", zipPath], { encoding: "utf8" });
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^\.\//, ""))
    .filter(Boolean);
}

function createArchive(stageDir, outZip) {
  if (process.platform !== "win32") {
    try {
      execFileSync("zip", ["-r", "-q", outZip, "."], { cwd: stageDir, stdio: "inherit" });
      return;
    } catch {
      // Fall back to bsdtar when zip CLI is unavailable
    }
  }
  execFileSync("tar", ["-a", "-c", "-f", outZip, "-C", stageDir, "."], {
    stdio: "inherit",
  });
}

function main() {
  const manifestPath = path.join(EXT_DIR, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const version = String(manifest.version || "0.0.0").trim();

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const outZip = path.join(DIST_DIR, `pro-blocker-v${version}.zip`);
  if (fs.existsSync(outZip)) {
    fs.rmSync(outZip, { force: true });
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "pro-blocker-pack-"));
  try {
    copyCleanExtensionTree(EXT_DIR, stageDir);
    createArchive(stageDir, outZip);

    const entries = listArchiveEntries(outZip);
    const hasManifestAtRoot = entries.includes("manifest.json");
    const forbidden = entries.filter((entry) =>
      entry.split("/").some((segment) => EXCLUDED_NAMES.has(segment))
    );

    if (!hasManifestAtRoot) {
      throw new Error("Arquivo gerado não contém manifest.json na raiz.");
    }
    if (forbidden.length > 0) {
      throw new Error(`Entradas proibidas encontradas no zip: ${forbidden.join(", ")}`);
    }

    const sizeBytes = fs.statSync(outZip).size;
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);
    console.log(
      `✓ Pacote limpo gerado: ${path.relative(REPO_ROOT, outZip)} (${entries.length} entradas, ${sizeMb} MB)`
    );
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

main();
