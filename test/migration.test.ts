import { expect, test } from "vitest";
import { memoryDb } from "./helpers/db";

test("the migration creates every table and the ts index", async () => {
  const { client } = await memoryDb();
  const rows = await client.execute("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'");
  const names = rows.rows.map((r) => r.name);
  expect(names).toEqual(expect.arrayContaining(["visits", "daily_counts", "totals", "visits_ts"]));
});

test("visits has no column that could hold a client IP", async () => {
  const { client } = await memoryDb();
  const cols = (await client.execute("PRAGMA table_info(visits)")).rows.map((r) => r.name);
  expect(cols).toEqual(["id", "ts", "type", "bot", "meta"]);
});
