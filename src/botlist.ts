// Lookups over bots.json (PostHog's bot list, converted once by hand; see README).
// Only classify uses this module.
import data from "./bots.json";
import { inCidr, parseCidr, parseIp, type Cidr, type Ip } from "./ip";

export interface BotDef {
  pattern: string;
  name: string;
  category: string;
  traffic_type: string;
  operator: string;
  documentation_url?: string;
  description?: string;
  /** The operator publishes ranges covering this bot, so a claim to be it can be checked. */
  ip_check?: boolean;
}

export interface IpDef {
  key: string;
  name: string;
  category: string;
  traffic_type: string;
  operator: string;
  documentation_url: string | null;
}

export interface SignatureAgent {
  value: string;
  name: string;
  operator: string;
  traffic_type: string;
  documentation_url?: string;
}

const bots = (data.bots as BotDef[]).map((def) => ({ def, re: new RegExp(def.pattern) }));

// PostHog appends "^$" after its patterns so a missing user agent is its own category.
const NO_USER_AGENT: BotDef = {
  pattern: "^$",
  name: "",
  category: "no_user_agent",
  traffic_type: "Automation",
  operator: "",
};

/** PostHog's order: the first pattern that matches anywhere in the user agent wins. */
export function matchUserAgent(ua: string): BotDef | null {
  for (const { def, re } of bots) if (re.test(ua)) return def;
  return ua === "" ? NO_USER_AGENT : null;
}

const ranges = data.ip_ranges.map(({ networks, ...def }) => ({
  def: def as IpDef,
  cidrs: networks.map((n) => {
    const c = parseCidr(n);
    if (!c) throw new Error(`bots.json: bad network ${n}`);
    return c;
  }),
}));

const rangesByOperator = new Map<string, Cidr[]>();
for (const r of ranges) {
  rangesByOperator.set(r.def.operator, [...(rangesByOperator.get(r.def.operator) ?? []), ...r.cidrs]);
}

/** The first IP definition, in PostHog's order, whose ranges contain the address. */
export function matchIp(ip: Ip | string): IpDef | null {
  const addr = typeof ip === "string" ? parseIp(ip) : ip;
  if (!addr) return null;
  for (const r of ranges) if (r.cidrs.some((c) => inCidr(addr, c))) return r.def;
  return null;
}

/** Whether the address is inside any range the operator publishes. */
export function inOperatorRanges(ip: Ip, operator: string): boolean {
  return (rangesByOperator.get(operator) ?? []).some((c) => inCidr(ip, c));
}

const aiSources = new Set(data.ai_sources.map((s) => s.toLowerCase()));

/** PostHog's AI channel: an exact, case-insensitive match on a utm_source value or a referrer host. */
export function isAiSource(value: string): boolean {
  return value !== "" && aiSources.has(value.toLowerCase());
}

export function signatureAgent(value: string): SignatureAgent | null {
  // Signature-Agent is a structured-field string, so it normally arrives quoted.
  const unquoted = value.trim().replace(/^"(.*)"$/, "$1");
  return (data.signature_agents as SignatureAgent[]).find((s) => s.value === unquoted) ?? null;
}
