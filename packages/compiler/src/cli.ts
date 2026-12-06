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
  serializeSiteRulesToJs,
  type ParsedCosmeticRule,
  type ParsedScriptletRule,
} from "./index.js";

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

  // Always merge local quickfixes fixture so verified site defusers stay included
  try {
    const localQuickFixes = await readFile(
      path.join(FIXTURES_DIR, "quickfixes-sample.txt"),
      "utf-8"
    );
    const localParsed = compileFilterList(localQuickFixes, {
      rulesetId: "local_quickfixes",
    });
    allCosmetics.push(...localParsed.cosmeticRules);
    allScriptlets.push(...localParsed.scriptletRules);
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

    if (compiled.report.validationErrors.length > 0) {
      console.error(
        `✗ Erros de validação em ${source.rulesetId}:`,
        compiled.report.validationErrors
      );
      process.exitCode = 1;
      return;
    }

    const outPath = path.join(OUTPUT_RULESETS_DIR, `${source.rulesetId}.json`);
    await writeFile(outPath, JSON.stringify(compiled.dnrRules, null, 2), "utf-8");
    reports.push(compiled.report);

    allCosmetics.push(...compiled.cosmeticRules);
    allScriptlets.push(...compiled.scriptletRules);

    console.log(
      `✓ ${source.rulesetId}.json — ${compiled.report.dnrRulesEmitted} regras DNR (teto adaptativo: ${budget}), ` +
        `${compiled.report.cosmeticRulesExtracted} cosméticas, ` +
        `${compiled.report.scriptletRulesExtracted} scriptlets, ` +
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
