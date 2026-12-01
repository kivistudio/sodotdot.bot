// The only module with SQL. Which database client is used is hidden here:
// everything below talks to `SqlClient`, and only `bunnyClient` knows Bunny's.
// Write side only. Reads come in a later task.

import { connect, type Database } from "@bunny.net/database-client";
import type { Visit, VisitMeta } from "./types";

export type SqlValue = string | number | null;
export interface SqlStatement {
  sql: string;
  args: readonly SqlValue[];
}

/** The one thing the writes need: run statements in a single all-or-nothing transaction. */
export interface SqlClient {
  batch(statements: readonly SqlStatement[]): Promise<void>;
}

/** Adapts Bunny's client. With no argument it reads BUNNY_DATABASE_URL and BUNNY_DATABASE_AUTH_TOKEN. */
export function bunnyClient(db: Database = connect()): SqlClient {
  return {
    async batch(statements) {
      await db.batch(statements.map((s) => db.prepare(s.sql).bind(...s.args)));
    },
  };
}

/** UTC calendar day, YYYY-MM-DD. */
function utcDay(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

// Every key VisitMeta allows. Anything else on the object is dropped, so an IP can't reach the database.
const META_KEYS = [
  "path",
  "user_agent",
  "operator",
  "category",
  "traffic_type",
  "check",
  "referrer",
  "utm_source",
  "country",
  "signature_agent",
] as const satisfies readonly (keyof VisitMeta)[];

// Fails typecheck if VisitMeta gains a key that is not listed above, which would otherwise be silently dropped on write.
type Unlisted = Exclude<keyof VisitMeta, (typeof META_KEYS)[number]>;
const allMetaKeysListed: [Unlisted] extends [never] ? true : never = true;
void allMetaKeysListed;

function metaJson(meta: VisitMeta): string {
  const out: Record<string, unknown> = {};
  for (const k of META_KEYS) if (meta[k] !== undefined) out[k] = meta[k];
  return JSON.stringify(out);
}

/** Insert a visit and bump its `totals` row in one transaction. */
export async function recordVisit(db: SqlClient, visit: Visit): Promise<void> {
  await db.batch([
    {
      sql: "INSERT INTO visits (ts, type, bot, meta) VALUES (?, ?, ?, ?)",
      args: [visit.ts, visit.type, visit.bot, metaJson(visit.meta)],
    },
    {
      sql: "INSERT INTO totals (key, n) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET n = n + 1",
      args: [visit.totalsKey],
    },
  ]);
}

/** Add one to the count for the UTC day of `ts` and this category. */
export async function bumpDailyCount(db: SqlClient, ts: number, category: string): Promise<void> {
  await db.batch([
    {
      sql: "INSERT INTO daily_counts (day, category, n) VALUES (?, ?, 1) ON CONFLICT (day, category) DO UPDATE SET n = n + 1",
      args: [utcDay(ts), category],
    },
  ]);
}
