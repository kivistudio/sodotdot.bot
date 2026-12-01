import { beforeEach, expect, test } from "vitest";
import { bumpDailyCount, recordVisit, type SqlClient } from "../src/db";
import type { Client } from "@libsql/client";
import type { Visit } from "../src/types";
import { memoryDb } from "./helpers/db";

let client: Client;
let sql: SqlClient;
beforeEach(async () => {
  ({ client, sql } = await memoryDb());
});

const visit = (over: Partial<Visit> = {}): Visit => ({
  ts: Date.UTC(2026, 11, 1, 12, 0, 0),
  type: "learning",
  bot: "GPTBot",
  totalsKey: "OpenAI/GPTBot",
  meta: {
    path: "/some/page?x=1",
    user_agent: "Mozilla/5.0 (compatible; GPTBot/1.2)",
    operator: "OpenAI",
    category: "ai_crawler",
    traffic_type: "Bot",
    check: "verified",
    country: "GB",
  },
  ...over,
});

const all = async (q: string) => (await client.execute(q)).rows;

test("a visit reads back with every field, full path and user agent included", async () => {
  const v = visit();
  await recordVisit(sql, v);
  const [row] = await all("SELECT * FROM visits");
  expect(row.ts).toBe(v.ts);
  expect(row.type).toBe("learning");
  expect(row.bot).toBe("GPTBot");
  expect(JSON.parse(row.meta as string)).toEqual(v.meta);
});

test("a person is stored with a null bot", async () => {
  await recordVisit(sql, visit({ type: "person", bot: null, totalsKey: "person", meta: { path: "/", user_agent: "x", referrer: "https://chatgpt.com/" } }));
  const [row] = await all("SELECT * FROM visits");
  expect(row.bot).toBeNull();
});

test("totals match the visits, one row per key", async () => {
  await recordVisit(sql, visit());
  await recordVisit(sql, visit({ ts: Date.UTC(2026, 11, 1, 12, 0, 1) }));
  await recordVisit(sql, visit({ type: "person", bot: null, totalsKey: "person" }));
  const totals = Object.fromEntries((await all("SELECT key, n FROM totals")).map((r) => [r.key, r.n]));
  expect(totals).toEqual({ "OpenAI/GPTBot": 2, person: 1 });
  expect((await all("SELECT count(*) AS c FROM visits"))[0].c).toBe(3);
});

test("a failed visit write leaves neither a visit nor a totals row", async () => {
  await client.execute("DROP TABLE totals");
  await expect(recordVisit(sql, visit())).rejects.toThrow();
  expect((await all("SELECT count(*) AS c FROM visits"))[0].c).toBe(0);
});

test("no IP is stored, even if one is smuggled into meta", async () => {
  const dirty = visit();
  (dirty.meta as unknown as Record<string, string>).ip = "203.0.113.9";
  (dirty as unknown as Record<string, string>).ip = "203.0.113.9";
  await recordVisit(sql, dirty);
  const dump = JSON.stringify(await all("SELECT * FROM visits"));
  expect(dump).not.toContain("203.0.113.9");
});

test("daily counts add up per UTC day and category", async () => {
  const late = Date.UTC(2026, 11, 1, 23, 59, 59);
  const early = Date.UTC(2026, 11, 2, 0, 0, 0);
  await bumpDailyCount(sql, late, "ai_crawler");
  await bumpDailyCount(sql, late, "ai_crawler");
  await bumpDailyCount(sql, late, "seo");
  await bumpDailyCount(sql, early, "ai_crawler");
  const rows = await all("SELECT day, category, n FROM daily_counts ORDER BY day, category");
  expect(rows.map((r) => [r.day, r.category, r.n])).toEqual([
    ["2026-12-01", "ai_crawler", 2],
    ["2026-12-01", "seo", 1],
    ["2026-12-02", "ai_crawler", 1],
  ]);
});
