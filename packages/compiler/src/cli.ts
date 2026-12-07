import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FILTER_LIST_SOURCES } from "./config/lists.js";
import { fetchFilterList } from "./fetchers/list-fetcher.js";
import {
  MV3_LIMITS,
  allocateAdaptiveRulesetBudgets,
  buildSiteRulesBundle,
  compileFilterList,
  getRuleDeduplicationKey,
  serializeSiteRulesToJs,
  validateDnrRuleset,
  type DnrRule,
  type ParsedCosmeticRule,
  type ParsedScriptletRule,
} from "./index.js";

interface CuratedRulesConfig {
  rulesets?: Record<string, Array<Omit<DnrRule, "id">>>;
  popupDomains?: string[];
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMPILER_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(COMPILER_ROOT, "..", "..");
const CACHE_DIR = path.join(COMPILER_ROOT, ".cache", "lists");
const FIXTURES_DIR = path.join(COMPILER_ROOT, "fixtures");
const OUTPUT_RULESETS_DIR = path.join(
  REPO_ROOT,
  "packages",
  "extension",
  "rulesets"
);

async function runFetch(): Promise<void> {
  console.log("Baixando listas de filtros configuradas...");
  for (const source of FILTER_LIST_SOURCES) {
    const result = await fetchFilterList(source, CACHE_DIR);
    console.log(
      `  ✓ ${source.name} (${result.fromCache ? "cache 304" : "atualizada"})`
    );
  }
}

async function runCompile(mode: "sample" | "live"): Promise<void> {
  await mkdir(OUTPUT_RULESETS_DIR, { recursive: true });
  const reports = [];
  const allCosmetics: ParsedCosmeticRule[] = [];
  const allScriptlets: ParsedScriptletRule[] = [];
  const allPopupDomains = new Set<string>();

  let curatedConfig: CuratedRulesConfig = {};
  try {
    const rawCurated = await readFile(
      path.join(COMPILER_ROOT, "src", "config", "curated-rules.json"),
      "utf-8"
    );
    curatedConfig = JSON.parse(rawCurated) as CuratedRulesConfig;
    for (const dom of curatedConfig.popupDomains ?? []) {
      const clean = String(dom ?? "").trim().toLowerCase();
      if (clean) allPopupDomains.add(clean);
    }
  } catch {
    // Optional curated rules
  }

  // Always merge local quickfixes fixture so verified site defusers stay included
  let localQuickfixDnrRules: DnrRule[] = [];
  let localQuickfixCosmetics: ParsedCosmeticRule[] = [];
  let localQuickfixScriptlets: ParsedScriptletRule[] = [];
  let localQuickfixPopupDomains: string[] = [];
  try {
    const localQuickFixes = await readFile(
      path.join(FIXTURES_DIR, "quickfixes-sample.txt"),
      "utf-8"
    );
    const localParsed = compileFilterList(localQuickFixes, {
      rulesetId: "local_quickfixes",
    });
    localQuickfixDnrRules = localParsed.dnrRules;
    localQuickfixCosmetics = localParsed.cosmeticRules;
    localQuickfixScriptlets = localParsed.scriptletRules;
    localQuickfixPopupDomains = localParsed.popupDomains;
    allCosmetics.push(...localQuickfixCosmetics);
    allScriptlets.push(...localQuickfixScriptlets);
    for (const dom of localQuickfixPopupDomains) {
      allPopupDomains.add(dom);
    }
  } catch {
    // Optional fixture
  }

  // Pass 1: measure full deduplicated candidate demand per list for adaptive MV3 capacity allocation
  const rawContents = new Map<string, string>();
  const demands: Array<{ rulesetId: string; ruleCount: number }> = [];

  for (const source of FILTER_LIST_SOURCES) {
    const inputPath =
      mode === "sample"
        ? path.join(FIXTURES_DIR, source.sampleFixture)
        : path.join(CACHE_DIR, `${source.id}.txt`);
    const content = await readFile(inputPath, "utf-8");
    rawContents.set(source.rulesetId, content);

    const probe = compileFilterList(content, {
      rulesetId: source.rulesetId,
      maxRules: Number.MAX_SAFE_INTEGER,
    });
    demands.push({
      rulesetId: source.rulesetId,
      ruleCount: probe.dnrRules.length,
    });
  }

  // Reserve 500 rules for hand-crafted static rulesets (cookies + telemetry)
  const adaptiveBudgets = allocateAdaptiveRulesetBudgets(
    demands,
    MV3_LIMITS.SAFE_EXTENSION_STATIC_BUDGET - 500,
    MV3_LIMITS.MAX_STATIC_RULES_PER_RULESET
  );

  // Pass 2: compile with adaptive capacity & impact prioritization
  for (const source of FILTER_LIST_SOURCES) {
    const content = rawContents.get(source.rulesetId) ?? "";
    const budget = adaptiveBudgets[source.rulesetId] ?? MV3_LIMITS.MAX_STATIC_RULES_PER_RULESET;
    const compiled = compileFilterList(content, {
      rulesetId: source.rulesetId,
      maxRules: budget,
      prioritizeByImpact: true,
    });

    for (const dom of compiled.popupDomains) {
      allPopupDomains.add(dom);
    }

    const curatedForRuleset = curatedConfig.rulesets?.[source.rulesetId] ?? [];
    let finalRules = compiled.dnrRules;
    let extraRulesAdded = false;

    if (
      source.rulesetId === "ruleset_quickfixes" &&
      mode === "live" &&
      localQuickfixDnrRules.length > 0
    ) {
      const existingKeys = new Set(finalRules.map((r) => getRuleDeduplicationKey(r)));
      let nextId = finalRules.reduce((max, r) => Math.max(max, r.id), 0) + 1;
      const missingLocalRules: DnrRule[] = [];
      for (const localRule of localQuickfixDnrRules) {
        const key = getRuleDeduplicationKey(localRule);
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          missingLocalRules.push({
            ...localRule,
            id: nextId++,
          });
        }
      }
      if (missingLocalRules.length > 0) {
        finalRules = [...finalRules, ...missingLocalRules];
        extraRulesAdded = true;
      }
    }

    if (curatedForRuleset.length > 0) {
      let nextId =
        finalRules.reduce((max, r) => Math.max(max, r.id), 0) + 1;
      const curatedWithIds: DnrRule[] = curatedForRuleset.map((r) => ({
        ...r,
        id: nextId++,
      }));
      finalRules = [...finalRules, ...curatedWithIds];
      extraRulesAdded = true;
    }

    const finalValidation =
      extraRulesAdded
        ? validateDnrRuleset(finalRules)
        : { errors: compiled.report.validationErrors };

    if (finalValidation.errors.length > 0) {
      console.error(
        `✗ Erros de validação em ${source.rulesetId}:`,
        finalValidation.errors
      );
      process.exitCode = 1;
      return;
    }

    const outPath = path.join(OUTPUT_RULESETS_DIR, `${source.rulesetId}.json`);
    await writeFile(outPath, JSON.stringify(finalRules, null, 2), "utf-8");
    reports.push({
      ...compiled.report,
      dnrRulesEmitted: finalRules.length,
      validationErrors: finalValidation.errors,
    });

    allCosmetics.push(...compiled.cosmeticRules);
    allScriptlets.push(...compiled.scriptletRules);

    console.log(
      `✓ ${source.rulesetId}.json — ${finalRules.length} regras DNR (teto adaptativo: ${budget}), ` +
        `${compiled.report.cosmeticRulesExtracted} cosméticas, ` +
        `${compiled.report.scriptletRulesExtracted} scriptlets, ` +
        `${compiled.popupDomains.length} domínios $popup, ` +
        `${compiled.report.duplicatesRemoved} duplicadas removidas`
    );
  }

  // Emit synchronous compiled scriptlets + site cosmetics bundle for document_start MAIN world
  const siteBundle = buildSiteRulesBundle(allCosmetics, allScriptlets);
  const siteBundlePath = path.join(OUTPUT_RULESETS_DIR, "site-rules-data.js");
  await writeFile(siteBundlePath, serializeSiteRulesToJs(siteBundle), "utf-8");
  console.log(
    `✓ site-rules-data.js — ${Object.keys(siteBundle.exact).length} domínios exatos, ` +
      `${siteBundle.wildcard.length} wildcards de TLD compilados`
  );

  // Emit lightweight frame bundle (local quickfixes) for all_frames cross-origin iframes
  const frameBundle = buildSiteRulesBundle(
    localQuickfixCosmetics,
    localQuickfixScriptlets
  );
  const frameBundlePath = path.join(OUTPUT_RULESETS_DIR, "frame-rules-data.js");
  await writeFile(
    frameBundlePath,
    serializeSiteRulesToJs(frameBundle, "__PB_FRAME_RULES__"),
    "utf-8"
  );
  console.log(
    `✓ frame-rules-data.js — ${Object.keys(frameBundle.exact).length} domínios exatos, ` +
      `${frameBundle.wildcard.length} wildcards de TLD compilados para iframes`
  );

  // Emit lightweight remote-quickfixes.json for background auto-update via GitHub
  const remotePopupDomainSet = new Set<string>();
  for (const dom of curatedConfig.popupDomains ?? []) {
    const clean = String(dom ?? "").trim().toLowerCase();
    if (clean) remotePopupDomainSet.add(clean);
  }
  for (const dom of localQuickfixPopupDomains) {
    const clean = String(dom ?? "").trim().toLowerCase();
    if (clean) remotePopupDomainSet.add(clean);
  }
  const remoteDnrRules = localQuickfixDnrRules
    .filter(
      (r) =>
        (r.action.type === "block" || r.action.type === "allow") &&
        !r.condition.regexFilter
    )
    .map((r) => ({
      priority: r.priority,
      action: r.action,
      condition: r.condition,
    }));
  const remotePayload = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    popupDomains: Array.from(remotePopupDomainSet).sort(),
    siteRules: frameBundle,
    dnrRules: remoteDnrRules,
  };
  await writeFile(
    path.join(OUTPUT_RULESETS_DIR, "remote-quickfixes.json"),
    JSON.stringify(remotePayload, null, 2),
    "utf-8"
  );
  console.log(
    `✓ remote-quickfixes.json — ${remotePayload.popupDomains.length} domínios popunder, ` +
      `${remotePayload.dnrRules.length} regras DNR, ${frameBundle.wildcard.length} wildcards`
  );

  const sortedPopupDomains = Array.from(allPopupDomains).sort();
  const popupDomainsJs =
    "/* Auto-generated by @pro-blocker/compiler — do not edit manually */\n" +
    `export const COMPILED_POPUP_DOMAINS = new Set(${JSON.stringify(sortedPopupDomains)});\n`;
  await writeFile(path.join(OUTPUT_RULESETS_DIR, "popup-domains.js"), popupDomainsJs, "utf-8");
  console.log(`✓ popup-domains.js — ${sortedPopupDomains.length} domínios $popup/$popunder`);

  const reportPath = path.join(OUTPUT_RULESETS_DIR, "compilation-report.json");
  await writeFile(reportPath, JSON.stringify(reports, null, 2), "utf-8");
  console.log(`Relatório salvo em ${path.relative(REPO_ROOT, reportPath)}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  if (command === "fetch") {
    await runFetch();
    return;
  }

  if (command === "compile") {
    const modeArg = args.find((a) => a.startsWith("--mode="));
    const mode = modeArg === "--mode=live" ? "live" : "sample";
    await runCompile(mode);
    return;
  }

  console.log("Uso:");
  console.log("  tsx src/cli.ts fetch");
  console.log("  tsx src/cli.ts compile --mode=sample|live");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
