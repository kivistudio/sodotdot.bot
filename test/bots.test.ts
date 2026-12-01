import { describe, expect, test } from "vitest";
import data from "../src/bots.json";
import posthogUserAgents from "./fixtures/posthog-user-agents.json";
import { matchIp, matchUserAgent, isAiSource } from "../src/botlist";
import { parseCidr } from "../src/ip";

describe("bots.json source", () => {
  test("records the PostHog commit it came from and credits PostHog", () => {
    expect(data.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(data.source.repository).toBe("https://github.com/PostHog/posthog");
    expect(data.source.credit).toContain("PostHog");
    expect(data.source.license).toContain("Copyright (c) 2020-2026 PostHog Inc.");
    expect(data.source.license).toContain("Permission is hereby granted");
  });
});

describe("user-agent patterns", () => {
  test("every pattern compiles as a JavaScript regex", () => {
    for (const bot of data.bots) {
      expect(() => new RegExp(bot.pattern), bot.pattern).not.toThrow();
    }
  });

  test("every bot has PostHog's required fields", () => {
    for (const bot of data.bots) {
      expect(bot.name, bot.pattern).toBeTruthy();
      expect(bot.category, bot.pattern).toBeTruthy();
      expect(["Bot", "AI Agent", "Automation"]).toContain(bot.traffic_type);
      expect(bot.operator, bot.pattern).toBeTruthy();
    }
  });

  test("a longer pattern comes before any shorter pattern it contains, as PostHog requires", () => {
    const patterns = data.bots.map((b) => b.pattern);
    patterns.forEach((short, i) => {
      patterns.forEach((long, j) => {
        if (i !== j && long.includes(short) && short.length < long.length) {
          expect(j, `${long} before ${short}`).toBeLessThan(i);
        }
      });
    });
  });

  test("ip_check is only set where the operator publishes ranges", () => {
    const operators = new Set(data.ip_ranges.map((r) => r.operator));
    for (const bot of data.bots as Array<{ pattern: string; operator: string; ip_check?: boolean }>) {
      if (bot.ip_check) expect(operators.has(bot.operator), bot.pattern).toBe(true);
    }
  });

  test("ip_check is set exactly on the bots whose operator documents that bot's traffic comes from its ranges", () => {
    // Evidence per bot is in the Tasks 2-3 report (fix round 1).
    const checked = (data.bots as Array<{ pattern: string; ip_check?: boolean }>)
      .filter((b) => b.ip_check)
      .map((b) => b.pattern)
      .sort();
    expect(checked).toEqual(
      [
        "GPTBot", "OAI-SearchBot", "ChatGPT-User",
        "ClaudeBot",
        "PerplexityBot", "Perplexity-User",
        "Googlebot", "GoogleOther", "Google-CloudVertexBot", "Google-InspectionTool",
        "AdsBot-Google", "Mediapartners", "Google-Agent",
        "bingbot", "Bingbot",
        "Applebot/",
        "CCBot",
        "AhrefsBot",
      ].sort(),
    );
  });

  // PostHog's own fixture of real user agents (bot_ua_fixtures.py), grouped by the category
  // each must resolve to. "regular_browser" must resolve to nothing.
  const cases = Object.entries(posthogUserAgents as Record<string, string[]>).flatMap(([bucket, uas]) =>
    uas.map((ua) => [bucket, ua] as const),
  );
  test.each(cases)("PostHog fixture %s: %s", (bucket, ua) => {
    const bot = matchUserAgent(ua);
    if (bucket === "regular_browser") {
      expect(bot).toBeNull();
    } else {
      expect(bot?.category).toBe(bucket);
    }
  });

  test.each([
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot", "GPTBot", "GPTBot", "ai_crawler"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot", "ChatGPT-User", "ChatGPT", "ai_assistant"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.3; +https://openai.com/searchbot", "OAI-SearchBot", "OpenAI Search", "ai_search"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", "ClaudeBot", "Claude", "ai_crawler"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)", "Claude-User", "Claude User", "ai_assistant"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)", "Claude-SearchBot", "Claude Search", "ai_search"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)", "PerplexityBot", "Perplexity", "ai_search"],
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Googlebot", "Googlebot", "search_crawler"],
    ["Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Googlebot", "Googlebot", "search_crawler"],
    ["Mozilla/5.0 (compatible; Google-Extended; +https://developers.google.com/search/docs/crawling-indexing/google-extended)", "Google-Extended", "Google AI", "ai_crawler"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36", "bingbot", "Bingbot", "search_crawler"],
    ["CCBot/2.0 (https://commoncrawl.org/faq/)", "CCBot", "Common Crawl", "ai_crawler"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)", "Applebot/", "Applebot", "ai_search"],
    ["meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)", "meta-externalagent", "Meta AI", "ai_crawler"],
  ])("%s resolves to %s", (ua, pattern, name, category) => {
    const bot = matchUserAgent(ua);
    expect(bot?.pattern).toBe(pattern);
    expect(bot?.name).toBe(name);
    expect(bot?.category).toBe(category);
  });

  test("an ordinary browser resolves to nothing", () => {
    expect(
      matchUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      ),
    ).toBeNull();
  });

  test("whitespace pattern keeps re2's ASCII meaning of \\s", () => {
    // A non-breaking space is \s in JavaScript but not in re2.
    expect(matchUserAgent(" Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")).toBeNull();
    expect(matchUserAgent(" Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")?.category).toBe("headless_browser");
  });

  test("first pattern in PostHog's order wins", () => {
    // Contains both "Claude-User" and "ClaudeBot"; Claude-User is listed first.
    expect(matchUserAgent("Claude-User ClaudeBot")?.pattern).toBe("Claude-User");
  });

  test("an empty user agent is PostHog's no_user_agent", () => {
    expect(matchUserAgent("")?.category).toBe("no_user_agent");
  });
});

describe("IP ranges", () => {
  test("every network parses", () => {
    for (const r of data.ip_ranges) {
      for (const cidr of r.networks) expect(parseCidr(cidr), cidr).not.toBeNull();
    }
  });

  test("cover at least OpenAI, Google and Perplexity", () => {
    const operators = new Set(data.ip_ranges.map((r) => r.operator));
    for (const op of ["OpenAI", "Google", "Perplexity"]) expect(operators.has(op)).toBe(true);
  });

  test("an address resolves to the first definition whose ranges contain it", () => {
    expect(matchIp("66.249.66.1")?.name).toBe("Googlebot"); // 66.249.66.0/24
    expect(matchIp("2001:4860:4801:10::1")?.operator).toBe("Google");
    expect(matchIp("203.0.113.9")).toBeNull();
  });
});

describe("AI sources", () => {
  test("seeded from PostHog's AI channel", () => {
    for (const s of ["chatgpt.com", "chatgpt", "perplexity.ai", "claude.ai", "gemini.google.com", "copilot.microsoft.com"]) {
      expect(isAiSource(s)).toBe(true);
    }
  });
  test("lowercases and is an exact match", () => {
    expect(isAiSource("ChatGPT.com")).toBe(true);
    expect(isAiSource("notchatgpt.com")).toBe(false);
    expect(isAiSource("")).toBe(false);
  });
});
