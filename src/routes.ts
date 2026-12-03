// The router: which answer a request gets, and whether its visit may be recorded.
// Rules are docs/architecture.md, Endpoints and Route rules. No database here:
// every answer in this file is built from the request alone.

/** What the router decided. `record` says whether the handler may classify and write. */
export interface Routed {
  response: Response;
  record: boolean;
}

// Cache times from the Endpoints table. Every response sets Cache-Control on purpose,
// because the script sits in front of the cache.
const CACHE_PAGE = "public, max-age=5"; // GET /: 5 s
const CACHE_ROBOTS = "public, max-age=3600"; // GET /robots.txt: 1 hour
const CACHE_NOT_FOUND = "public, max-age=60"; // any other path: "Short", chosen as 60 s
// Not in the Endpoints table. A 405 and a /.well-known/* answer aren't kept anywhere:
// a stored 404 under /.well-known/acme-challenge/ could outlive the challenge it hid.
const NO_STORE = "no-store";

const HTML = "text/html; charset=utf-8";
const TEXT = "text/plain; charset=utf-8";

// Placeholder until the document is drawn (Task 10): so| and nothing else, no fonts.
// The title keeps the name so..|; the document starts so, then the visits.
const PLACEHOLDER = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>so..|</title>
<p>so|</p>
</html>
`;

const ROBOTS = `User-agent: *
Allow: /
`;

/** True for `prefix` itself and anything under `prefix/`. */
function under(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + "/");
}

function answer(method: string, status: number, type: string, cache: string, body: string, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  headers.set("Content-Type", type);
  headers.set("Cache-Control", cache);
  return new Response(method === "HEAD" ? null : body, { status, headers });
}

export function route(request: Request): Routed {
  const method = request.method;
  // Read-only: anything but GET and HEAD is refused before it is looked at.
  if (method !== "GET" && method !== "HEAD") {
    return {
      response: answer("GET", 405, TEXT, NO_STORE, "Method not allowed\n", { Allow: "GET, HEAD" }),
      record: false,
    };
  }

  // Routes match the path only, so a query string never picks a different answer.
  const path = new URL(request.url).pathname;

  // Left alone: never classified or logged. There is no origin to pass it to, so it gets
  // the 404. Whether certificate renewal still works is an open risk (architecture.md, Risks).
  if (under(path, "/.well-known")) {
    return { response: answer(method, 404, TEXT, NO_STORE, "Not found\n"), record: false };
  }
  // No API routes yet; whatever they become, /api/* never records.
  if (under(path, "/api")) {
    return { response: answer(method, 404, TEXT, CACHE_NOT_FOUND, "Not found\n"), record: false };
  }

  if (path === "/") return { response: answer(method, 200, HTML, CACHE_PAGE, PLACEHOLDER), record: true };
  if (path === "/robots.txt") return { response: answer(method, 200, TEXT, CACHE_ROBOTS, ROBOTS), record: true };
  // A bot asking for a missing page still gets a dot showing that path.
  return { response: answer(method, 404, TEXT, CACHE_NOT_FOUND, "Not found\n"), record: true };
}
