// The interim page: every dot and the counts, drawn from all visits on each request.
// Deliberately simple and inefficient, to show week 0's traffic until the real
// document lands (Tasks 8–10). Every stored value is escaped: paths and names come
// from visitors and could contain markup (plan, Easy to miss 5).

import type { StoredVisit } from "./db";

const TEAL = "#1f8a8a"; // people from a chatbot
const RED = "#c0392b"; // impersonators
const INK = "#6b6b6b"; // any company without a hue yet

// One hue per company (concept.md, Design). Shades within a family come with Task 8.
const OPERATOR_COLOUR: Record<string, string> = {
  OpenAI: "#2f6fdb",
  Anthropic: "#d9772b",
  Google: "#2e8b3a",
  Meta: "#b0307a",
  Microsoft: "#7546b5",
  Perplexity: "#b8901c",
  "Common Crawl": "#8a5a32",
  Apple: "#8a8a8a",
};

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function colour(v: StoredVisit): string {
  if (v.type === "person") return TEAL;
  if (v.check === "impersonator") return RED;
  return (v.operator && OPERATOR_COLOUR[v.operator]) || INK;
}

function name(v: StoredVisit): string {
  if (v.type === "person") return "Person from a chatbot";
  const who = v.operator ? `${v.bot} (${v.operator})` : String(v.bot);
  return v.check === "impersonator" ? `Claims to be ${who}` : who;
}

function utc(ts: number): string {
  return new Date(ts).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function label(v: StoredVisit): string {
  const parts = [name(v), v.type.replace("_", " "), `${v.path ?? "/"} at ${utc(v.ts)}`];
  if (v.country) parts.push(v.country);
  if (v.check && v.check !== "impersonator") parts.push(v.check);
  return parts.join(", ");
}

function dot(v: StoredVisit): string {
  const mark = v.type === "person" ? "*" : ".";
  return `<span class="d" style="color:${colour(v)}" title="${escapeHtml(label(v))}">${mark}</span>`;
}

export function renderPage(visits: StoredVisit[], counted: number): string {
  const groups = new Map<string, { visit: StoredVisit; n: number }>();
  for (const v of visits) {
    const key = `${name(v)}|${colour(v)}`;
    const g = groups.get(key);
    if (g) g.n++;
    else groups.set(key, { visit: v, n: 1 });
  }
  const key = [...groups.values()]
    .sort((a, b) => b.n - a.n)
    .map(({ visit, n }) => `<li><span style="color:${colour(visit)}">${visit.type === "person" ? "*" : "●"}</span> ${escapeHtml(name(visit))}: ${n}</li>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>so..|</title>
<style>
body { font: 18px/1.4 system-ui, sans-serif; margin: 2rem; color: #222; background: #fbf8f3; }
.doc { font-size: 36px; line-height: 1.3; word-break: break-all; }
.d { cursor: default; }
.caret { color: ${TEAL}; animation: blink 1s steps(1) infinite; }
@keyframes blink { 50% { opacity: 0; } }
.key { font-size: 14px; color: #555; margin-top: 2rem; }
.key ul { list-style: none; padding: 0; }
</style>
<p class="doc">so${visits.map(dot).join("")}<span class="caret">|</span></p>
<div class="key">
<p>${visits.length} visits drawn, ${counted} other bot requests counted. Hover a dot for details. Reload for new dots.</p>
<ul>
${key}
</ul>
</div>
</html>
`;
}
