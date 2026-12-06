export interface FilterListSource {
  id: string;
  rulesetId: string;
  name: string;
  category: "ads" | "privacy" | "annoyances" | "regional";
  url: string;
  sampleFixture: string;
  enabledByDefault: boolean;
}

export const FILTER_LIST_SOURCES: FilterListSource[] = [
  {
    id: "easylist",
    rulesetId: "ruleset_ads",
    name: "EasyList",
    category: "ads",
    url: "https://easylist.to/easylist/easylist.txt",
    sampleFixture: "easylist-sample.txt",
    enabledByDefault: true,
  },
  {
    id: "easyprivacy",
    rulesetId: "ruleset_privacy",
    name: "EasyPrivacy",
    category: "privacy",
    url: "https://easylist.to/easylist/easyprivacy.txt",
    sampleFixture: "privacy-sample.txt",
    enabledByDefault: true,
  },
  {
    id: "easylist-portuguese",
    rulesetId: "ruleset_ptbr",
    name: "EasyList Portuguese (PT-BR)",
    category: "regional",
    url: "https://easylist-downloads.adblockplus.org/easylistportuguese.txt",
    sampleFixture: "ptbr-sample.txt",
    enabledByDefault: true,
  },
  {
    id: "ublock-filters",
    rulesetId: "ruleset_popups",
    name: "uBlock Filters (Pop-ups & Agressivos)",
    category: "annoyances",
    url: "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt",
    sampleFixture: "popups-sample.txt",
    enabledByDefault: true,
  },
  {
    id: "ublock-quick-fixes",
    rulesetId: "ruleset_quickfixes",
    name: "uBlock Quick Fixes & Anti-Adblock",
    category: "annoyances",
    url: "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt",
    sampleFixture: "quickfixes-sample.txt",
    enabledByDefault: true,
  },
];
