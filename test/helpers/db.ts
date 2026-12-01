import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient, type Client } from "@libsql/client";
import type { SqlClient, SqlValue } from "../../src/db";

const migrationsDir = join(import.meta.dirname, "../../migrations");

/** In-memory database with the real migration files applied, in order. */
export async function memoryDb(): Promise<{ client: Client; sql: SqlClient }> {
  const client = createClient({ url: ":memory:" });
  for (const file of readdirSync(migrationsDir).filter((f: string) => f.endsWith(".sql")).sort()) {
    await client.executeMultiple(readFileSync(join(migrationsDir, file), "utf8"));
  }
  const sql: SqlClient = {
    async batch(statements) {
      await client.batch(
        statements.map((s) => ({ sql: s.sql, args: [...s.args] })),
        "write",
      );
    },
    async all(statement) {
      const result = await client.execute({ sql: statement.sql, args: [...statement.args] });
      return result.rows.map((row) => Object.fromEntries(result.columns.map((c) => [c, row[c] as SqlValue])));
    },
  };
  return { client, sql };
}
