import { describe, expect, test } from "vitest";
import { route } from "../src/routes";

const get = (path: string, method = "GET") => new Request(`https://sodotdot.bot${path}`, { method });

function expectHeadersSetOnPurpose(res: Response) {
  expect(res.headers.get("Cache-Control")).toBeTruthy();
  expect(res.headers.get("Content-Type")).toMatch(/;\s*charset=utf-8$/i);
}

describe("/", () => {
  test("is the placeholder: plain HTML with so| only, no fonts, cached 5 s", async () => {
    const { response, record } = route(get("/"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=5");
    const body = await response.text();
    expect(body).toContain("<p>so|</p>");
    expect(body).not.toMatch(/<link|<script|<style|font/i);
    // Strip tags: the only visible text is so|
    const text = body.replace(/<title>.*<\/title>/s, "").replace(/<[^>]*>/g, "").trim();
    expect(text).toBe("so|");
    expect(record).toBe(true);
  });

  test("a query string is served the same /", async () => {
    const { response, record } = route(get("/?utm_source=chatgpt.com"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=5");
    expect(await response.text()).toContain("<p>so|</p>");
    expect(record).toBe(true);
  });
});

describe("/robots.txt", () => {
  test("allows every bot, cached 1 hour", async () => {
    const { response, record } = route(get("/robots.txt"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
    const body = await response.text();
    expect(body).toMatch(/^User-agent: \*$/m);
    expect(body).toMatch(/^Allow: \/$/m);
    expect(body).not.toMatch(/Disallow/i);
    expect(record).toBe(true);
  });
});

describe("any other path", () => {
  test("is a 404 with a short cache, and still records", async () => {
    const { response, record } = route(get("/no/such/page?x=1"));
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect((await response.text()).length).toBeGreaterThan(0);
    expect(record).toBe(true);
  });

  test.each(["/api", "/api/", "/api/dots", "/api/dots?after=3"])("%s never records", (path) => {
    const { response, record } = route(get(path));
    expect(response.status).toBe(404);
    expect(record).toBe(false);
  });

  test.each(["/.well-known", "/.well-known/acme-challenge/abc"])("%s is a 404 that is never stored and never records", (path) => {
    const { response, record } = route(get(path));
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(record).toBe(false);
  });

  test("a path that only starts with the same letters is an ordinary 404", () => {
    expect(route(get("/apix")).record).toBe(true);
    expect(route(get("/.well-knownx")).record).toBe(true);
  });
});

describe("methods", () => {
  test("HEAD answers like GET with no body", async () => {
    const head = route(get("/", "HEAD")).response;
    const getRes = route(get("/")).response;
    expect(head.status).toBe(200);
    expect(head.headers.get("Cache-Control")).toBe(getRes.headers.get("Cache-Control"));
    expect(head.headers.get("Content-Type")).toBe(getRes.headers.get("Content-Type"));
    expect(head.body).toBeNull();
    expect(route(get("/missing", "HEAD")).response.status).toBe(404);
  });

  test.each(["POST", "PUT", "DELETE", "PATCH", "OPTIONS"])("%s gets 405 with Allow: GET, HEAD and records nothing", async (method) => {
    const { response, record } = route(get("/", method));
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expectHeadersSetOnPurpose(response);
    expect(record).toBe(false);
  });
});

test("every response sets Cache-Control and a charset", () => {
  for (const [path, method] of [
    ["/", "GET"],
    ["/", "HEAD"],
    ["/robots.txt", "GET"],
    ["/missing", "GET"],
    ["/api/dots", "GET"],
    ["/.well-known/acme-challenge/x", "GET"],
    ["/", "POST"],
  ]) {
    expectHeadersSetOnPurpose(route(get(path, method)).response);
  }
});
