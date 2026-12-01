// Shared shapes between classify (Task 3), the SQL module (Task 4) and the
// edge entry point (Task 5). See docs/architecture.md, Data model and Decision 5.

/** What a drawn visit is. The `type` column in `visits`. */
export type VisitType =
  | "learning" // PostHog category ai_crawler
  | "searching" // ai_search
  | "answering" // ai_assistant
  | "browser_task" // Signature-Agent: "https://chatgpt.com"
  | "search_engine" // search_crawler
  | "person"; // a human arriving from a chatbot (referrer or utm_source)

/**
 * Whether a bot's claim was checked against its company's published IP ranges.
 * An impersonator keeps the type of the bot it claims to be; `check` is what
 * makes it red.
 */
export type Check = "verified" | "impersonator" | "unverified";

/** Everything in the `meta` JSON column. New details are added here, never as columns. */
export interface VisitMeta {
  path: string; // path plus query string, as requested
  user_agent: string;
  operator?: string; // PostHog's operator, e.g. "OpenAI"
  category?: string; // PostHog's category, e.g. "ai_crawler"
  traffic_type?: string; // PostHog's traffic_type: "Bot", "AI Agent" or "Automation"
  check?: Check; // absent for people
  referrer?: string;
  utm_source?: string;
  country?: string; // from bunny's CDN-RequestCountryCode header
  signature_agent?: string; // raw Signature-Agent header, checked later
}

/** One row to write to `visits`. The client IP is never part of it. */
export interface Visit {
  ts: number; // ms since epoch, UTC
  type: VisitType;
  bot: string | null; // PostHog's bot name; null for a person
  meta: VisitMeta;
  /** The `totals` row to bump: "person", "imp:<bot>" or "<operator>/<bot>". */
  totalsKey: string;
}

export type Classification =
  | { kind: "visit"; visit: Visit } // gets a dot
  | { kind: "count"; category: string } // any other bot: daily count only
  | { kind: "ignore" }; // an ordinary visitor
