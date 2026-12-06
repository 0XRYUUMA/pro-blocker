import type {
  ParsedCosmeticRule,
  ParsedLine,
  ParsedNetworkRule,
  ParsedScriptletRule,
} from "../types/dnr.js";

const COSMETIC_MARKERS = ["#@#", "#?#", "##"] as const;
const ADGUARD_SCRIPTLET_MARKER = "#%#//scriptlet(";

function splitDomains(domainPart: string): {
  domains: string[];
  excludedDomains: string[];
} {
  const domains: string[] = [];
  const excludedDomains: string[] = [];

  if (!domainPart.trim()) {
    return { domains, excludedDomains };
  }

  for (const token of domainPart.split(",")) {
    const clean = token.trim().toLowerCase();
    if (!clean) continue;
    if (clean.startsWith("~")) {
      const stripped = clean.slice(1);
      if (stripped) excludedDomains.push(stripped);
    } else {
      domains.push(clean);
    }
  }

  return { domains, excludedDomains };
}

function parseCosmeticOrScriptlet(
  line: string,
  lineNumber: number
): ParsedCosmeticRule | ParsedScriptletRule | null {
  // AdGuard scriptlet syntax: domain#%#//scriptlet('name', 'arg1', 'arg2')
  const agIdx = line.indexOf(ADGUARD_SCRIPTLET_MARKER);
  if (agIdx !== -1 && line.endsWith(")")) {
    const domainPart = line.slice(0, agIdx);
    if (!domainPart.includes("/") && !domainPart.includes(":")) {
      const rawArgs = line
        .slice(agIdx + ADGUARD_SCRIPTLET_MARKER.length, -1)
        .trim();
      const cleaned = rawArgs
        .split(",")
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
        .join(", ");
      const { domains, excludedDomains } = splitDomains(domainPart);
      return {
        kind: "scriptlet",
        raw: line,
        lineNumber,
        domains,
        excludedDomains,
        scriptlet: cleaned,
      };
    }
  }

  for (const marker of COSMETIC_MARKERS) {
    const idx = line.indexOf(marker);
    if (idx === -1) continue;

    const domainPart = line.slice(0, idx);
    if (domainPart.includes("/") || domainPart.includes(":")) {
      continue;
    }

    const body = line.slice(idx + marker.length).trim();
    if (!body) return null;

    const { domains, excludedDomains } = splitDomains(domainPart);

    if (marker === "##" && body.startsWith("+js(") && body.endsWith(")")) {
      return {
        kind: "scriptlet",
        raw: line,
        lineNumber,
        domains,
        excludedDomains,
        scriptlet: body.slice(4, -1).trim(),
      };
    }

    return {
      kind: "cosmetic",
      raw: line,
      lineNumber,
      domains,
      excludedDomains,
      selector: body,
      isException: marker === "#@#",
    };
  }

  return null;
}

function parseOptionsString(rawOptions: string): Record<string, string | boolean> {
  const options: Record<string, string | boolean> = {};
  for (const part of rawOptions.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) {
      options[trimmed.toLowerCase()] = true;
    } else {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const value = trimmed.slice(eqIdx + 1).trim();
      if (key) {
        options[key] = value;
      }
    }
  }
  return options;
}

function splitNetworkPatternAndOptions(ruleBody: string): {
  pattern: string;
  options: Record<string, string | boolean>;
  isRegex: boolean;
} {
  if (ruleBody.startsWith("/")) {
    const lastSlash = ruleBody.lastIndexOf("/");
    if (lastSlash > 0) {
      const afterRegex = ruleBody.slice(lastSlash + 1);
      if (afterRegex === "") {
        return {
          pattern: ruleBody.slice(1, lastSlash),
          options: {},
          isRegex: true,
        };
      }
      if (afterRegex.startsWith("$")) {
        return {
          pattern: ruleBody.slice(1, lastSlash),
          options: parseOptionsString(afterRegex.slice(1)),
          isRegex: true,
        };
      }
    }
  }

  const dollarIdx = ruleBody.lastIndexOf("$");
  if (dollarIdx === -1) {
    return { pattern: ruleBody, options: {}, isRegex: false };
  }

  const candidatePattern = ruleBody.slice(0, dollarIdx);
  const candidateOptions = ruleBody.slice(dollarIdx + 1);

  if (
    candidateOptions.length > 0 &&
    !candidateOptions.includes(" ") &&
    (!candidateOptions.includes("/") || candidateOptions.includes("="))
  ) {
    return {
      pattern: candidatePattern,
      options: parseOptionsString(candidateOptions),
      isRegex: false,
    };
  }

  return { pattern: ruleBody, options: {}, isRegex: false };
}

export function parseFilterLine(rawLine: string, lineNumber: number): ParsedLine {
  const line = rawLine.trim();

  if (line.length === 0) {
    return { kind: "empty", raw: rawLine, lineNumber };
  }

  if (
    line.startsWith("!") ||
    line.startsWith("[Adblock") ||
    (line.startsWith("#") && !line.startsWith("##") && !line.startsWith("#@#") && !line.startsWith("#?#"))
  ) {
    return { kind: "comment", raw: rawLine, lineNumber };
  }

  const cosmeticOrScriptlet = parseCosmeticOrScriptlet(line, lineNumber);
  if (cosmeticOrScriptlet) {
    return cosmeticOrScriptlet;
  }

  const isException = line.startsWith("@@");
  const ruleBody = isException ? line.slice(2) : line;
  const { pattern, options, isRegex } = splitNetworkPatternAndOptions(ruleBody);

  const parsed: ParsedNetworkRule = {
    kind: "network",
    raw: rawLine,
    lineNumber,
    isException,
    pattern,
    isRegex,
    options,
  };

  return parsed;
}

export function parseFilterText(content: string): ParsedLine[] {
  const lines = content.split(/\r?\n/);
  const result: ParsedLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    result.push(parseFilterLine(lines[i] ?? "", i + 1));
  }
  return result;
}
