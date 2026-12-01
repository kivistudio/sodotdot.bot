import { describe, expect, test } from "vitest";
import { classify } from "../src/classify";
import data from "../src/bots.json";
import { checkOperatorRanges, matchIp } from "../src/botlist";
import { parseCidr, parseIp } from "../src/ip";
import type { Classification, Visit } from "../src/types";

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const UA = {
  gptbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot",
  oaiSearch: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.3; +https://openai.com/searchbot",
  chatgptUser: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  meta: "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  claudeCode: "claude-code/2.0.14",
  ahrefs: "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
};

/**
 * An IPv4 address from a PostHog IP definition that no earlier definition also covers
 * (OpenAI's lists overlap, and the earlier definition wins, as in PostHog).
 */
function ipIn(key: string): string {
  const def = data.ip_ranges.find((r) => r.key === key);
  for (const cidr of def?.networks ?? []) {
    const addr = cidr.split("/")[0];
    if (!cidr.includes(":") && matchIp(addr)?.key === key) return addr;
  }
  throw new Error(`no IPv4 address unique to ${key}`);
}
const OUTSIDE = "203.0.113.9"; // TEST-NET-3, in nobody's ranges

function req(opts: { ua?: string | null; ip?: string | null; url?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers(opts.headers);
  if (opts.ua !== null) headers.set("User-Agent", opts.ua ?? CHROME);
  if (opts.ip != null) headers.set("X-Real-IP", opts.ip);
  return new Request(opts.url ?? "https://sodotdot.bot/", { headers });
}

function visitOf(c: Classification): Visit {
  expect(c.kind).toBe("visit");
  if (c.kind !== "visit") throw new Error("not a visit");
  return c.visit;
}

describe("a known bot user agent, from its company's ranges, is verified", () => {
  test.each([
    ["ai_crawler → learning", UA.gptbot, "openai-gptbot", "learning", "GPTBot", "OpenAI", "ai_crawler"],
    ["ai_search → searching", UA.oaiSearch, "openai-searchbot", "searching", "OpenAI Search", "OpenAI", "ai_search"],
    ["ai_assistant → answering", UA.chatgptUser, "openai-chatgpt-user", "answering", "ChatGPT", "OpenAI", "ai_assistant"],
    ["search_crawler → search engine", UA.googlebot, "google-common-crawlers", "search_engine", "Googlebot", "Google", "search_crawler"],
  ])("%s", (_label, ua, rangeKey, type, bot, operator, category) => {
    const v = visitOf(classify(req({ ua, ip: ipIn(rangeKey) }), NOW));
    expect(v.type).toBe(type);
    expect(v.bot).toBe(bot);
    expect(v.totalsKey).toBe(`${operator}/${bot}`);
    expect(v.ts).toBe(NOW);
    expect(v.meta).toMatchObject({ operator, category, check: "verified", user_agent: ua });
    expect(v.meta.traffic_type).toBeTruthy();
  });

  test("any of the company's published ranges verifies the claim", () => {
    const v = visitOf(classify(req({ ua: UA.gptbot, ip: ipIn("openai-chatgpt-user") }), NOW));
    expect(v.meta.check).toBe("verified");
    expect(v.bot).toBe("GPTBot");
  });

  test("an IPv6 address inside the ranges verifies", () => {
    const v6 = data.ip_ranges.find((r) => r.key === "google-common-crawlers")!.networks.find((n) => n.includes(":"))!;
    const v = visitOf(classify(req({ ua: UA.googlebot, ip: v6.split("/")[0] + "1" }), NOW));
    expect(v.meta.check).toBe("verified");
  });
});

describe("impersonator", () => {
  test("a bot name from outside its company's ranges keeps the claimed type and is marked impersonator", () => {
    const v = visitOf(classify(req({ ua: UA.gptbot, ip: OUTSIDE }), NOW));
    expect(v.type).toBe("learning");
    expect(v.bot).toBe("GPTBot");
    expect(v.meta.check).toBe("impersonator");
    expect(v.meta.operator).toBe("OpenAI");
    expect(v.totalsKey).toBe("imp:GPTBot");
  });

  test("another company's published range doesn't verify it", () => {
    const v = visitOf(classify(req({ ua: UA.gptbot, ip: ipIn("google-common-crawlers") }), NOW));
    expect(v.meta.check).toBe("impersonator");
  });
});

describe("unverified", () => {
  test("a bot whose company publishes no ranges", () => {
    const v = visitOf(classify(req({ ua: UA.meta, ip: OUTSIDE }), NOW));
    expect(v.type).toBe("learning");
    expect(v.bot).toBe("Meta AI");
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe("Meta/Meta AI");
  });

  test("a bot its company's ranges don't cover (Claude Code runs on people's machines)", () => {
    const v = visitOf(classify(req({ ua: UA.claudeCode, ip: OUTSIDE }), NOW));
    expect(v.type).toBe("answering");
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe("Anthropic/Claude Code");
  });

  test.each([
    ["missing", null],
    ["empty", ""],
    ["unparseable", "not-an-ip"],
  ])("no client IP (%s): a bot that names itself is unverified, never an impersonator", (_l, ip) => {
    const v = visitOf(classify(req({ ua: UA.gptbot, ip }), NOW));
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe("OpenAI/GPTBot");
  });

  test("an X-Real-IP with a port counts as no client IP", () => {
    const v = visitOf(classify(req({ ua: UA.gptbot, ip: "20.171.206.10:443" }), NOW));
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe("OpenAI/GPTBot");
  });

  test("an IPv6 client against a company that publishes only IPv4 ranges can't be checked", () => {
    // OpenAI publishes no IPv6 ranges.
    expect(data.ip_ranges.filter((r) => r.operator === "OpenAI").flatMap((r) => r.networks).some((n) => n.includes(":"))).toBe(false);
    const v = visitOf(classify(req({ ua: UA.gptbot, ip: "2001:db8::1" }), NOW));
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe("OpenAI/GPTBot");
  });

  test("an IPv6 client outside a company's IPv6 ranges is still an impersonator", () => {
    // Google publishes IPv6 ranges.
    const v = visitOf(classify(req({ ua: UA.googlebot, ip: "2001:db8::1" }), NOW));
    expect(v.meta.check).toBe("impersonator");
  });

  test("an IPv4 client against a company that publishes only IPv6 ranges can't be checked", () => {
    expect(checkOperatorRanges(parseIp("203.0.113.9")!, "OnlyV6", [parseCidr("2001:db8::/32")!])).toBe("unverified");
    expect(checkOperatorRanges(parseIp("2001:db9::1")!, "OnlyV6", [parseCidr("2001:db8::/32")!])).toBe("impersonator");
    expect(checkOperatorRanges(parseIp("2001:db8::1")!, "OnlyV6", [parseCidr("2001:db8::/32")!])).toBe("verified");
  });

  test.each([
    ["Claude-User", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)", "Anthropic/Claude User"],
    ["Claude-SearchBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)", "Anthropic/Claude Search"],
  ])("%s from outside Anthropic's list is unverified (the list only describes the crawler)", (_l, ua, key) => {
    const v = visitOf(classify(req({ ua, ip: OUTSIDE }), NOW));
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe(key);
  });

  test("ClaudeBot from outside Anthropic's list is an impersonator", () => {
    const v = visitOf(
      classify(req({ ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", ip: OUTSIDE }), NOW),
    );
    expect(v.meta.check).toBe("impersonator");
    expect(v.totalsKey).toBe("imp:Claude");
  });
});

describe("ChatGPT agent signature", () => {
  test.each(['"https://chatgpt.com"', "https://chatgpt.com"])("Signature-Agent: %s → browser task", (sig) => {
    const v = visitOf(classify(req({ ip: OUTSIDE, headers: { "Signature-Agent": sig } }), NOW));
    expect(v.type).toBe("browser_task");
    expect(v.bot).toBe("ChatGPT agent");
    expect(v.meta.signature_agent).toBe(sig);
    expect(v.meta.operator).toBe("OpenAI");
    expect(v.meta.check).toBe("unverified");
    expect(v.totalsKey).toBe("OpenAI/ChatGPT agent");
  });

  test("another signer isn't the ChatGPT agent", () => {
    expect(classify(req({ ip: OUTSIDE, headers: { "Signature-Agent": '"https://example.com"' } }), NOW)).toEqual({
      kind: "ignore",
    });
  });

  test("a known bot user agent comes first", () => {
    const v = visitOf(
      classify(req({ ua: UA.chatgptUser, ip: ipIn("openai-chatgpt-user"), headers: { "Signature-Agent": '"https://chatgpt.com"' } }), NOW),
    );
    expect(v.type).toBe("answering");
    expect(v.meta.signature_agent).toBe('"https://chatgpt.com"');
  });

  test("it comes before the IP ranges", () => {
    const v = visitOf(
      classify(req({ ip: ipIn("openai-chatgpt-user"), headers: { "Signature-Agent": '"https://chatgpt.com"' } }), NOW),
    );
    expect(v.type).toBe("browser_task");
  });
});

describe("a browser user agent from a published range is that company's bot", () => {
  test.each([
    ["openai-gptbot", "learning", "GPTBot", "OpenAI"],
    ["google-common-crawlers", "search_engine", "Googlebot", "Google"],
    ["anthropic-claude", "learning", "Claude", "Anthropic"],
    ["perplexitybot", "searching", "Perplexity", "Perplexity"],
  ])("%s", (key, type, bot, operator) => {
    const v = visitOf(classify(req({ ua: CHROME, ip: ipIn(key) }), NOW));
    expect(v.type).toBe(type);
    expect(v.bot).toBe(bot);
    expect(v.meta.operator).toBe(operator);
    expect(v.meta.check).toBe("verified");
    expect(v.meta.user_agent).toBe(CHROME);
    expect(v.totalsKey).toBe(`${operator}/${bot}`);
  });

  test("a range of a bot outside the drawn categories is counted", () => {
    expect(classify(req({ ua: CHROME, ip: ipIn("ahrefsbot") }), NOW)).toEqual({ kind: "count", category: "seo_crawler" });
  });

  test("it comes before an AI referrer", () => {
    const v = visitOf(
      classify(req({ ip: ipIn("openai-gptbot"), headers: { Referer: "https://chatgpt.com/" } }), NOW),
    );
    expect(v.bot).toBe("GPTBot");
  });
});

describe("a person from a chatbot", () => {
  test.each(["https://chatgpt.com/", "https://www.perplexity.ai/", "https://claude.ai/", "https://gemini.google.com/app", "https://copilot.microsoft.com/"])(
    "by referrer %s",
    (referrer) => {
      const v = visitOf(classify(req({ ip: OUTSIDE, headers: { Referer: referrer } }), NOW));
      expect(v.type).toBe("person");
      expect(v.bot).toBeNull();
      expect(v.totalsKey).toBe("person");
      expect(v.meta.referrer).toBe(referrer);
      expect(v.meta.check).toBeUndefined();
      expect(v.meta.operator).toBeUndefined();
    },
  );

  test.each(["chatgpt.com", "ChatGPT", "perplexity.ai", "claude.ai"])("by utm_source=%s", (source) => {
    const v = visitOf(classify(req({ ip: OUTSIDE, url: `https://sodotdot.bot/?utm_source=${source}` }), NOW));
    expect(v.type).toBe("person");
    expect(v.meta.utm_source).toBe(source);
    expect(v.totalsKey).toBe("person");
  });

  test("a non-AI referrer or utm_source isn't", () => {
    expect(classify(req({ ip: OUTSIDE, headers: { Referer: "https://www.google.com/" } }), NOW)).toEqual({ kind: "ignore" });
    expect(classify(req({ ip: OUTSIDE, url: "https://sodotdot.bot/?utm_source=newsletter" }), NOW)).toEqual({ kind: "ignore" });
    expect(classify(req({ ip: OUTSIDE, headers: { Referer: "https://notchatgpt.com/" } }), NOW)).toEqual({ kind: "ignore" });
  });

  test("a bot user agent comes first", () => {
    const v = visitOf(classify(req({ ua: UA.meta, ip: OUTSIDE, headers: { Referer: "https://chatgpt.com/" } }), NOW));
    expect(v.type).toBe("learning");
    expect(v.meta.referrer).toBe("https://chatgpt.com/");
  });
});

describe("another bot is counted only", () => {
  test.each([
    [UA.ahrefs, "seo_crawler"],
    ["curl/8.1.2", "http_client"],
    ["", "no_user_agent"],
    [null, "no_user_agent"],
  ])("%j → %s", (ua, category) => {
    expect(classify(req({ ua, ip: OUTSIDE }), NOW)).toEqual({ kind: "count", category });
  });

  test("even with an AI referrer", () => {
    expect(classify(req({ ua: UA.ahrefs, ip: OUTSIDE, headers: { Referer: "https://chatgpt.com/" } }), NOW)).toEqual({
      kind: "count",
      category: "seo_crawler",
    });
  });
});

test("an ordinary visitor is ignored", () => {
  expect(classify(req({ ip: OUTSIDE }), NOW)).toEqual({ kind: "ignore" });
  expect(classify(req({ ip: null }), NOW)).toEqual({ kind: "ignore" });
});

describe("what a visit captures", () => {
  test("path with query string, country, and never the IP", () => {
    const ip = ipIn("openai-gptbot");
    const v = visitOf(
      classify(
        req({
          ua: UA.gptbot,
          ip,
          url: "https://sodotdot.bot/notes/a%20b?x=1&utm_source=chatgpt.com",
          headers: { "CDN-RequestCountryCode": "US" },
        }),
        NOW,
      ),
    );
    expect(v.meta.path).toBe("/notes/a%20b?x=1&utm_source=chatgpt.com");
    expect(v.meta.country).toBe("US");
    expect(v.meta.utm_source).toBe("chatgpt.com");
    expect(JSON.stringify(v)).not.toContain(ip);
  });

  test("a bare path, and no country when bunny sends none", () => {
    const v = visitOf(classify(req({ ua: UA.meta, ip: OUTSIDE, url: "https://sodotdot.bot/" }), NOW));
    expect(v.meta.path).toBe("/");
    expect(v.meta.country).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain(OUTSIDE);
  });

  test("defaults ts to now", () => {
    const before = Date.now();
    const v = visitOf(classify(req({ ua: UA.meta })));
    expect(v.ts).toBeGreaterThanOrEqual(before);
    expect(v.ts).toBeLessThanOrEqual(Date.now());
  });
});
