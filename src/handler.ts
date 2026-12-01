// One request in, one response out, and the visit written after (architecture.md, Decision 1).
// Nothing here knows about the Bunny runtime: src/main.ts passes in the real pieces.

import { classify as realClassify } from "./classify";
import { bumpDailyCount, recordVisit, type SqlClient } from "./db";
import { route } from "./routes";

export interface HandlerDeps {
  /** Returns the database client. Called only when there is something to write; may throw. */
  db: () => SqlClient;
  /** Keeps the copy alive until the promise settles. On Bunny: Bunny.v1.waitUntil. */
  waitUntil: (promise: Promise<unknown>) => void;
  /** ms since epoch. Defaults to Date.now. */
  now?: () => number;
  /** Defaults to src/classify.ts. Injectable so tests can see when it is called. */
  classify?: typeof realClassify;
}

/**
 * Answers the request. Any write is handed to `deps.waitUntil` and is never awaited here.
 * The returned promise of that write never rejects: a failure is logged and dropped.
 */
export function handle(request: Request, deps: HandlerDeps): Response {
  const { response, record } = route(request);
  if (record) {
    // Nothing on the way to the write may stop the answer: a throw from classify or from
    // the runtime's waitUntil is logged and the visit dropped.
    try {
      const ts = (deps.now ?? Date.now)();
      const classified = (deps.classify ?? realClassify)(request, ts);
      if (classified.kind !== "ignore") deps.waitUntil(write(deps, classified, ts));
    } catch (err) {
      console.error("sodotdot: visit dropped before writing:", describe(err));
    }
  }
  return response;
}

type Writable = Exclude<ReturnType<typeof realClassify>, { kind: "ignore" }>;

async function write(deps: HandlerDeps, classified: Writable, ts: number): Promise<void> {
  // Let the answer go first: nothing below starts until the handler has returned.
  await Promise.resolve();
  try {
    const db = deps.db();
    if (classified.kind === "visit") await recordVisit(db, classified.visit);
    else await bumpDailyCount(db, ts, classified.category);
  } catch (err) {
    // Losing a dot is better than failing the page. Only the error is logged, never
    // the request, so the client IP can't reach the logs.
    console.error(`sodotdot: ${classified.kind} write dropped:`, describe(err));
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return `${err.name}${typeof code === "string" ? ` ${code}` : ""}: ${err.message}`;
  }
  return String(err);
}
