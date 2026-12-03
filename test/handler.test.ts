import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Client } from "@libsql/client";
import { handle, type HandlerDeps } from "../src/handler";
import type { SqlClient } from "../src/db";
import { classify } from "../src/classify";
import { memoryDb } from "./helpers/db";

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const GPTBOT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot";
const AHREFS = "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)";
const CLIENT_IP = "203.0.113.9"; // TEST-NET-3, in nobody's ranges

function req(path: string, ua: string, method = "GET") {
  return new Request(`https://sodotdot.bot${path}`, {
    method,
    headers: { "User-Agent": ua, "X-Real-IP": CLIENT_IP },
  });
}

let client: Client;
let sql: SqlClient;
let pending: Promise<unknown>[];
let dbCalls: number;
let deps: HandlerDeps;

beforeEach(async () => {
  ({ client, sql } = await memoryDb());
  pending = [];
  dbCalls = 0;
  deps = {
    db: () => {
      dbCalls++;
      return sql;
    },
    waitUntil: (p) => {
      pending.push(p);
    },
    now: () => NOW,
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const settle = () => Promise.all(pending);
const rows = async (q: string) => (await client.execute(q)).rows;

describe("answer first, write after", () => {
  test("a bot gets its answer before its visit is written, and the row exists afterwards", async () => {
    // Hold every write until the test lets it go.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const events: string[] = [];
    deps.db = () => ({ all: sql.all,
      async batch(statements) {
        await gate;
        await sql.batch(statements);
        events.push("written");
      },
    });

    const response = handle(req("/", GPTBOT), deps);
    events.push("answered");

    // The answer is complete while the write is still held.
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<p>so|</p>");
    expect(pending).toHaveLength(1);
    expect(await rows("SELECT * FROM visits")).toHaveLength(0);

    release();
    await settle();
    expect(events).toEqual(["answered", "written"]);

    const [row] = await rows("SELECT * FROM visits");
    expect(row.ts).toBe(NOW);
    expect(row.type).toBe("learning");
    expect(row.bot).toBe("GPTBot");
    expect(JSON.parse(row.meta as string).path).toBe("/");
    expect((await rows("SELECT key, n FROM totals"))[0]).toMatchObject({ key: "imp:GPTBot", n: 1 }); // the test IP is outside OpenAI's ranges
  });

  test("the write goes through waitUntil, not the answer", async () => {
    let held: Promise<unknown> | undefined;
    deps.waitUntil = (p) => {
      held = p; // nothing awaits the write until the test does
    };
    const response = handle(req("/", GPTBOT), deps);
    expect(response.status).toBe(200);
    expect(held).toBeDefined();
    expect(dbCalls).toBe(0); // the database hasn't been touched when the answer is returned
    await held;
    expect(dbCalls).toBe(1);
  });
});

describe("a throw before the write doesn't break the answer", () => {
  test("when waitUntil throws, the answer still goes out and the error is logged without the IP", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.waitUntil = () => {
      throw new TypeError("Bunny.v1.waitUntil is not a function");
    };
    const response = handle(req("/", GPTBOT), deps);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<p>so|</p>");
    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain("waitUntil is not a function");
    expect(logged).not.toContain(CLIENT_IP);
    expect(logged).not.toContain("GPTBot/1.2");
  });

  test("when classify throws, the answer still goes out, nothing is written and the error is logged without the IP", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.classify = () => {
      throw new Error("bad list");
    };
    const response = handle(req("/missing", GPTBOT), deps);
    expect(response.status).toBe(404);
    expect(pending).toHaveLength(0);
    expect(dbCalls).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain("bad list");
    expect(logged).not.toContain(CLIENT_IP);
    expect(logged).not.toContain("GPTBot/1.2");
  });
});

describe("who records what", () => {
  test("another bot only bumps the daily count", async () => {
    handle(req("/", AHREFS), deps);
    await settle();
    expect(await rows("SELECT * FROM visits")).toHaveLength(0);
    expect(await rows("SELECT * FROM totals")).toHaveLength(0);
    expect((await rows("SELECT day, category, n FROM daily_counts"))[0]).toMatchObject({
      day: "2026-12-01",
      category: "seo_crawler",
      n: 1,
    });
  });

  test("a reader's browser records nothing and never touches the database", async () => {
    const response = handle(req("/", CHROME), deps);
    expect(response.status).toBe(200);
    await settle();
    expect(dbCalls).toBe(0);
    expect(await rows("SELECT * FROM visits")).toHaveLength(0);
    expect(await rows("SELECT * FROM daily_counts")).toHaveLength(0);
  });

  test.each(["/api/dots", "/api/dots?after=1", "/.well-known/acme-challenge/x", "/.well-known/security.txt"])(
    "%s never records anything, even for a bot",
    async (path) => {
      for (const ua of [GPTBOT, AHREFS]) handle(req(path, ua), deps);
      await settle();
      expect(dbCalls).toBe(0);
      expect(pending).toHaveLength(0);
      expect(await rows("SELECT * FROM visits")).toHaveLength(0);
      expect(await rows("SELECT * FROM daily_counts")).toHaveLength(0);
    },
  );

  test("/.well-known/* is never classified; other paths are", async () => {
    const spy = vi.fn(classify);
    deps.classify = spy;
    handle(req("/.well-known/acme-challenge/x", GPTBOT), deps);
    handle(req("/.well-known", GPTBOT), deps);
    expect(spy).not.toHaveBeenCalled();
    handle(req("/missing", GPTBOT), deps);
    expect(spy).toHaveBeenCalledTimes(1);
    await settle();
  });

  test("a bot asking for a missing path gets the 404 and still makes a row with that path", async () => {
    const response = handle(req("/no/such/page?x=1", GPTBOT), deps);
    expect(response.status).toBe(404);
    await settle();
    const [row] = await rows("SELECT * FROM visits");
    expect(JSON.parse(row.meta as string).path).toBe("/no/such/page?x=1");
  });

  test("/?utm_source=chatgpt.com is recorded as a person from a chatbot", async () => {
    const response = handle(req("/?utm_source=chatgpt.com", CHROME), deps);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<p>so|</p>");
    await settle();
    const [row] = await rows("SELECT * FROM visits");
    expect(row.type).toBe("person");
    expect(row.bot).toBeNull();
    const meta = JSON.parse(row.meta as string);
    expect(meta.path).toBe("/?utm_source=chatgpt.com");
    expect(meta.utm_source).toBe("chatgpt.com");
    expect((await rows("SELECT key, n FROM totals"))[0]).toMatchObject({ key: "person", n: 1 });
  });

  test("a bot's HEAD request is still a visit", async () => {
    const response = handle(req("/", GPTBOT, "HEAD"), deps);
    expect(response.body).toBeNull();
    await settle();
    expect(await rows("SELECT * FROM visits")).toHaveLength(1);
  });

  test("a bot's POST gets 405 and records nothing", async () => {
    const response = handle(req("/", GPTBOT, "POST"), deps);
    expect(response.status).toBe(405);
    await settle();
    expect(dbCalls).toBe(0);
  });

  test("the client IP is never stored", async () => {
    handle(req("/", GPTBOT), deps);
    handle(req("/?utm_source=chatgpt.com", CHROME), deps);
    await settle();
    for (const row of await rows("SELECT * FROM visits")) {
      expect(JSON.stringify(row)).not.toContain(CLIENT_IP);
    }
  });
});

describe("a database failure doesn't break the answer", () => {
  test("when connecting throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.db = () => {
      throw new Error("URL_MISSING");
    };
    const response = handle(req("/", GPTBOT), deps);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<p>so|</p>");
    await expect(settle()).resolves.toBeDefined();
    expect(error).toHaveBeenCalledTimes(1);
  });

  test("when the write fails, it is logged and dropped, and the IP isn't logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.db = () => ({ all: sql.all,
      batch: () => Promise.reject(new Error("NETWORK")),
    });
    for (const ua of [GPTBOT, AHREFS]) {
      const response = handle(req("/missing", ua), deps);
      expect(response.status).toBe(404);
    }
    await expect(settle()).resolves.toBeDefined();
    expect(error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(error.mock.calls)).toContain("NETWORK");
    expect(JSON.stringify(error.mock.calls)).not.toContain(CLIENT_IP);
  });

  test("a failed write doesn't stop the next one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = true;
    deps.db = () => ({ all: sql.all,
      batch: (s) => (fail ? ((fail = false), Promise.reject(new Error("TIMEOUT"))) : sql.batch(s)),
    });
    handle(req("/", GPTBOT), deps);
    handle(req("/", GPTBOT), deps);
    await settle();
    expect(await rows("SELECT * FROM visits")).toHaveLength(1);
  });
});
