// classify(request): who sent this request, and what (if anything) to store.
// The rules are docs/architecture.md, Decision 5. Signals are tried in this order, first match wins:
//   1. a known bot user agent (PostHog's patterns, in PostHog's order)
//   2. the ChatGPT agent signature (Signature-Agent: "https://chatgpt.com")
//   3. a client IP inside a published range
//   4. an AI referrer or utm_source (a person from a chatbot)
// The client IP is read only for the range check and never put in the result.
import { checkOperatorRanges, isAiSource, matchIp, matchUserAgent, signatureAgent } from "./botlist";
import { parseIp } from "./ip";
import type { Check, Classification, VisitMeta, VisitType } from "./types";

/** PostHog categories that get a dot, and the visit type each becomes. */
const DRAWN: Record<string, VisitType> = {
  ai_crawler: "learning",
  ai_search: "searching",
  ai_assistant: "answering",
  search_crawler: "search_engine",
};

function header(request: Request, name: string): string | undefined {
  const v = request.headers.get(name);
  return v === null || v === "" ? undefined : v;
}

function referrerHost(referrer: string): string | null {
  try {
    return new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isAiReferrer(referrer: string | undefined): boolean {
  if (!referrer) return false;
  const host = referrerHost(referrer);
  if (!host) return false;
  // PostHog matches the referring domain exactly; "www." is dropped as well so that
  // www.perplexity.ai counts the same as perplexity.ai.
  return isAiSource(host) || (host.startsWith("www.") && isAiSource(host.slice(4)));
}

export function classify(request: Request, now: number = Date.now()): Classification {
  const url = new URL(request.url);
  const userAgent = request.headers.get("User-Agent") ?? "";
  const referrer = header(request, "Referer");
  const utmSource = url.searchParams.get("utm_source") || undefined;
  const signature = header(request, "Signature-Agent");
  const ip = parseIp((request.headers.get("X-Real-IP") ?? "").trim());

  const base: VisitMeta = { path: url.pathname + url.search, user_agent: userAgent };
  if (referrer !== undefined) base.referrer = referrer;
  if (utmSource !== undefined) base.utm_source = utmSource;
  const country = header(request, "CDN-RequestCountryCode");
  if (country !== undefined) base.country = country;
  if (signature !== undefined) base.signature_agent = signature;

  // 1. A known bot user agent.
  const bot = matchUserAgent(userAgent);
  if (bot) {
    const type = DRAWN[bot.category];
    if (!type) return { kind: "count", category: bot.category };
    // Missing evidence isn't evidence of faking: with no usable client IP, no ranges
    // documented for this bot, or none in the client IP's family, the claim stays unverified.
    let check: Check = "unverified";
    if (bot.ip_check && ip) check = checkOperatorRanges(ip, bot.operator);
    return {
      kind: "visit",
      visit: {
        ts: now,
        type,
        bot: bot.name,
        meta: { ...base, operator: bot.operator, category: bot.category, traffic_type: bot.traffic_type, check },
        totalsKey: check === "impersonator" ? `imp:${bot.name}` : `${bot.operator}/${bot.name}`,
      },
    };
  }

  // 2. The ChatGPT agent signature. Stored as is; the signature itself is checked later.
  const agent = signature !== undefined ? signatureAgent(signature) : null;
  if (agent) {
    return {
      kind: "visit",
      visit: {
        ts: now,
        type: "browser_task",
        bot: agent.name,
        meta: { ...base, operator: agent.operator, traffic_type: agent.traffic_type, check: "unverified" },
        totalsKey: `${agent.operator}/${agent.name}`,
      },
    };
  }

  // 3. A browser user agent from a published range is that company's bot, as PostHog does.
  const range = ip ? matchIp(ip) : null;
  if (range) {
    const type = DRAWN[range.category];
    if (!type) return { kind: "count", category: range.category };
    return {
      kind: "visit",
      visit: {
        ts: now,
        type,
        bot: range.name,
        meta: {
          ...base,
          operator: range.operator,
          category: range.category,
          traffic_type: range.traffic_type,
          check: "verified",
        },
        totalsKey: `${range.operator}/${range.name}`,
      },
    };
  }

  // 4. A person who clicked through from a chatbot.
  if (isAiReferrer(referrer) || (utmSource !== undefined && isAiSource(utmSource))) {
    return { kind: "visit", visit: { ts: now, type: "person", bot: null, meta: base, totalsKey: "person" } };
  }

  return { kind: "ignore" };
}
