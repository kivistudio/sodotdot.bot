import { describe, expect, test } from "vitest";
import { renderPage } from "../src/page";
import { allVisits, countedOnly, recordVisit, bumpDailyCount } from "../src/db";
import { memoryDb } from "./helpers/db";
import type { StoredVisit } from "../src/db";

const gpt: StoredVisit = { id: 1, ts: Date.UTC(2026, 11, 1, 14, 5, 9), type: "learning", bot: "GPTBot", operator: "OpenAI", check: "verified", path: "/", country: "GB" };

describe("interim page", () => {
  test("an empty database shows so.. and the caret only", () => {
    const html = renderPage([], 0);
    expect(html).toContain('<p class="doc">so..<span class="caret">|</span></p>');
  });

  test("one dot per visit, in order, before the caret, with a label", () => {
    const person: StoredVisit = { id: 2, ts: gpt.ts + 1000, type: "person", bot: null, path: "/?utm_source=chatgpt.com" };
    const html = renderPage([gpt, person], 3);
    expect(html).toMatch(/so\.\.<span[^>]*>\.<\/span><span[^>]*>\|<\/span><span class="caret">/);
    expect(html).toContain("GPTBot (OpenAI), learning, / at 2026-12-01 14:05:09 UTC, GB, verified");
    expect(html).toContain("2 visits drawn, 3 other bot requests counted");
  });

  test("an impersonator is red and claims to be the bot", () => {
    const html = renderPage([{ ...gpt, check: "impersonator" }], 0);
    expect(html).toContain("Claims to be GPTBot (OpenAI)");
    expect(html).toContain("color:#c0392b");
  });

  test("text that looks like code stays text", () => {
    const html = renderPage([{ ...gpt, path: '/"><script>alert(1)</script>', bot: "<b>x</b>" }], 0);
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;script&gt;");
  });

  test("reads back what was recorded, oldest first, without the user agent", async () => {
    const { sql } = await memoryDb();
    await recordVisit(sql, { ts: 1, type: "learning", bot: "GPTBot", totalsKey: "OpenAI/GPTBot", meta: { path: "/a", user_agent: "UA", operator: "OpenAI", check: "verified", country: "GB" } });
    await recordVisit(sql, { ts: 2, type: "person", bot: null, totalsKey: "person", meta: { path: "/b", user_agent: "UA2" } });
    await bumpDailyCount(sql, 3, "http_client");
    await bumpDailyCount(sql, 4, "http_client");
    const visits = await allVisits(sql);
    expect(visits).toEqual([
      { id: 1, ts: 1, type: "learning", bot: "GPTBot", operator: "OpenAI", check: "verified", path: "/a", country: "GB" },
      { id: 2, ts: 2, type: "person", bot: null, path: "/b" },
    ]);
    expect(await countedOnly(sql)).toBe(2);
  });
});
