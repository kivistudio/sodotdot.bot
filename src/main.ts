// The edge entry point: wires the real runtime pieces into the handler. All behaviour is in
// src/handler.ts and src/routes.ts, which are tested without the Bunny runtime.
import * as BunnySDK from "@bunny.net/edgescript-sdk";
import { connect } from "@bunny.net/database-client";
import process from "node:process";
import { allVisits, bunnyClient, countedOnly, type SqlClient } from "./db";
import { handle } from "./handler";
import { renderPage } from "./page";

// A hung request would hold the copy open; a write that takes longer than this is dropped.
const DB_TIMEOUT_MS = 5000;

// One client per copy, made on the first write. connect() does no I/O.
// The URL and token are read here and passed in, rather than left to the client's own
// lookup of a global `process`, which the Bunny docs never show without importing node:process.
// If the URL is missing, connect() throws URL_MISSING; the handler logs it and drops the write,
// and the next write tries again.
let client: SqlClient | undefined;
function db(): SqlClient {
  client ??= bunnyClient(
    connect({
      url: process.env.BUNNY_DATABASE_URL,
      authToken: process.env.BUNNY_DATABASE_AUTH_TOKEN,
      timeout: DB_TIMEOUT_MS,
    }),
  );
  return client;
}

// On Bunny, keep the copy alive until the write settles. Elsewhere (a local Deno run) there is
// nothing to keep alive; the write's promise never rejects, so it is fine to leave it running.
function waitUntil(promise: Promise<unknown>): void {
  if (typeof Bunny !== "undefined") Bunny.v1.waitUntil(promise);
}

// The interim page (src/page.ts): when the router answers / with its placeholder, swap in
// every dot read from the database. If the read fails, the placeholder still goes out.
async function serve(request: Request): Promise<Response> {
  const response = handle(request, { db, waitUntil });
  if (response.status !== 200 || new URL(request.url).pathname !== "/") return response;
  try {
    const [visits, counted] = await Promise.all([allVisits(db()), countedOnly(db())]);
    const body = request.method === "HEAD" ? null : renderPage(visits, counted);
    return new Response(body, { status: 200, headers: response.headers });
  } catch (err) {
    console.error("sodotdot: page read failed:", err instanceof Error ? err.message : String(err));
    return response;
  }
}

BunnySDK.net.http.serve(serve);
