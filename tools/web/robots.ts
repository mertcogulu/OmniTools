/** robots.txt generation (RFC 9309) with checks for common mistakes. */

export interface RobotsGroup {
  /** User-agent tokens, such as "*" or "Googlebot". */
  agents: string[];
  disallow: string[];
  allow: string[];
  /** Seconds; null when unset. Google ignores it, Bing and Yandex respect it. */
  crawlDelay: number | null;
}

export interface RobotsInput {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export type RobotsIssue =
  | { kind: "no_agent"; group: number }
  | { kind: "bad_path"; group: number; path: string }
  | { kind: "bad_sitemap"; url: string }
  | { kind: "crawl_delay"; group: number }
  | { kind: "blocks_all"; group: number }
  | { kind: "empty_group"; group: number };

/** Crawlers that collect pages for training AI models, by their documented user-agent tokens. */
export const AI_CRAWLERS = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot", "PerplexityBot", "Bytespider", "meta-externalagent"];

export const PRESETS: Record<"allow_all" | "block_all" | "block_ai" | "block_private", RobotsInput> = {
  allow_all: { groups: [{ agents: ["*"], disallow: [], allow: [], crawlDelay: null }], sitemaps: [] },
  block_all: { groups: [{ agents: ["*"], disallow: ["/"], allow: [], crawlDelay: null }], sitemaps: [] },
  block_ai: {
    groups: [
      { agents: ["*"], disallow: [], allow: [], crawlDelay: null },
      { agents: [...AI_CRAWLERS], disallow: ["/"], allow: [], crawlDelay: null },
    ],
    sitemaps: [],
  },
  block_private: { groups: [{ agents: ["*"], disallow: ["/admin/", "/login", "/cart", "/search", "/*?sessionid="], allow: [], crawlDelay: null }], sitemaps: [] },
};

const clean = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);

export function buildRobots(input: RobotsInput): { text: string; issues: RobotsIssue[] } {
  const issues: RobotsIssue[] = [];
  const blocks: string[] = [];
  input.groups.forEach((g, i) => {
    const agents = clean(g.agents);
    const disallow = clean(g.disallow);
    const allow = clean(g.allow);
    if (!agents.length) {
      issues.push({ kind: "no_agent", group: i });
      return;
    }
    for (const p of [...disallow, ...allow]) if (!/^[/*]/.test(p) || /\s/.test(p)) issues.push({ kind: "bad_path", group: i, path: p });
    if (g.crawlDelay !== null) issues.push({ kind: "crawl_delay", group: i });
    if (agents.includes("*") && disallow.includes("/") && !allow.length) issues.push({ kind: "blocks_all", group: i });
    const lines = agents.map((a) => `User-agent: ${a}`);
    // Allow lines first: more specific rules win anyway, but this reads better.
    lines.push(...allow.map((p) => `Allow: ${p}`), ...disallow.map((p) => `Disallow: ${p}`));
    // A group needs at least one rule; an empty Disallow means "allow everything".
    if (!allow.length && !disallow.length) {
      lines.push("Disallow:");
      if (!agents.includes("*")) issues.push({ kind: "empty_group", group: i });
    }
    if (g.crawlDelay !== null) lines.push(`Crawl-delay: ${g.crawlDelay}`);
    blocks.push(lines.join("\n"));
  });
  const sitemaps = clean(input.sitemaps);
  for (const s of sitemaps) {
    let ok = false;
    try {
      ok = /^https?:$/.test(new URL(s).protocol);
    } catch {
      ok = false;
    }
    if (!ok) issues.push({ kind: "bad_sitemap", url: s });
  }
  if (sitemaps.length) blocks.push(sitemaps.map((s) => `Sitemap: ${s}`).join("\n"));
  return { text: blocks.join("\n\n") + (blocks.length ? "\n" : ""), issues };
}
