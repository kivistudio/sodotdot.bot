// The only module with SQL. Which database client is used is hidden here:
// everything below talks to `SqlClient`, and only `bunnyClient` knows Bunny's.
// Writes, plus a simple read of everything for the interim page (src/page.ts).

import { connect, type Database } from "@bunny.net/database-client";
import type { Visit, VisitMeta } from "./types";

export type SqlValue = string | number | null;
export interface SqlStatement {
  sql: string;
  args: readonly SqlValue[];
}

export type SqlRow = Record<string, SqlValue>;

/** Run statements in a single all-or-nothing transaction, and read rows. */
export interface SqlClient {
  batch(statements: readonly SqlStatement[]): Promise<void>;
  all(statement: SqlStatement): Promise<SqlRow[]>;
}

/** Adapts Bunny's client. With no argument it reads BUNNY_DATABASE_URL and BUNNY_DATABASE_AUTH_TOKEN. */
export function bunnyClient(db: Database = connect()): SqlClient {
  return {
    async batch(statements) {
      await db.batch(statements.map((s) => db.prepare(s.sql).bind(...s.args)));
    },
    async all(statement) {
      return db.prepare(statement.sql).bind(...statement.args).all<SqlRow>();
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

/** A stored visit, as the interim page reads it. Only allow-listed meta fields come back. */
export interface StoredVisit {
  id: number;
  ts: number;
  type: string;
  bot: string | null;
  operator?: string;
  check?: string;
  path?: string;
  country?: string;
}

/** Every visit, oldest first. Inefficient on purpose: the interim page until Task 8. */
export async function allVisits(db: SqlClient): Promise<StoredVisit[]> {
  const rows = await db.all({
    sql: `SELECT id, ts, type, bot,
            json_extract(meta, '$.operator') AS operator,
            json_extract(meta, '$.check') AS "check",
            json_extract(meta, '$.path') AS path,
            json_extract(meta, '$.country') AS country
          FROM visits ORDER BY id`,
    args: [],
  });
  return rows.map((r) => {
    const v: StoredVisit = { id: Number(r.id), ts: Number(r.ts), type: String(r.type), bot: r.bot == null ? null : String(r.bot) };
    if (r.operator != null) v.operator = String(r.operator);
    if (r.check != null) v.check = String(r.check);
    if (r.path != null) v.path = String(r.path);
    if (r.country != null) v.country = String(r.country);
    return v;
  });
}

/** How many requests from other bots were counted, in total. */
export async function countedOnly(db: SqlClient): Promise<number> {
  const [row] = await db.all({ sql: "SELECT COALESCE(SUM(n), 0) AS n FROM daily_counts", args: [] });
  return Number(row?.n ?? 0);
}
