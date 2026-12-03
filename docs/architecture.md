# sodotdot.bot — architecture

Dec 1, 2026 · @Ela

How sodotdot.bot is built, and why it's built that way. What the site is, what gets a dot and how it looks are in [concept.md](concept.md). The step-by-step build is in [the v1 plan](2026-12-01-sodotdot-v1.md).

It's an experiment and a learning project, so each choice comes with the reasons and the alternatives, for anyone reading along and for me in a few months.

## How it works

One bunny.net Edge Script sees every request. It works out who sent it, answers from the cache where it can, and writes one row per drawn visit after it has answered.

```mermaid
---
title: One edge script sees every request and writes the document
---
flowchart LR
  bots["<b>Bots</b><br/>any path, any agent"]
  readers["<b>Readers</b><br/>browsers on the page<br/>poll /api/dots every 2 s"]

  subgraph bunny["bunny.net · sodotdot.bot"]
    direction TB
    script["<b>Edge script, runs before cache</b><br/>classifies the bot by its user agent and IP ranges<br/>answers first, then logs AI visits in waitUntil; counts the rest<br/>serves the document; new dots via /api/dots"]
    db[("<b>Bunny Database</b><br/>one row per visit, plus totals and daily counts<br/>libSQL (preview)")]
    cache["<b>Edge cache</b><br/>caches.default<br/>/ for 5 s, /api/dots for 1 s"]
    script -- "reads, writes" --> db
    script -- "recent answers" --> cache
  end

  bots -- "request" --> script
  readers -- "polls" --> script

  classDef highlight stroke-width:2px
  class script highlight
```

For each request the script:

1. **Classifies** it with one function, `classify(request)`, using PostHog's bot list and IP ranges (Decision 5). What each type means is in [concept.md, What gets a dot](concept.md#what-gets-a-dot).
2. **Answers.** Readers get the document as plain HTML, one `<button>` per dot, which screen readers and crawlers can read too. The page is cached for 5 s and the poll for 1 s, so the database is touched only by writes, by the page every 5 s, and by `/api/dots` once a second at most.
3. **Writes** after answering. The write is handed to `waitUntil`, so the bot never waits on the database (Decision 1). A failed write is logged and dropped: losing a dot is better than failing the page.

Whether a request makes a row depends only on who sent it. Only bots and chatbot click-throughs do, so a reader's own polls never draw. `/api/*` and `/.well-known/*` never create a row for anyone. A bot reading `/` does, which is how bots end up writing the document by reading it.

The visitor's IP is read only for the range check, never stored in a dot or shown, because it can be a person's own address ([concept.md, Privacy](concept.md#privacy)). Be conscious of that whenever something new wants it.

The deploy side, from GitHub to the edge, is in [Deploy pipeline](#deploy-pipeline).

### What an edge server is

A normal website lives on one server in one place. Every visitor's request travels there and back, so someone in Sydney waits longer than someone next door.

A CDN like bunny.net instead runs servers in many cities around the world, each called an edge location (or PoP, point of presence). A visitor's request goes to the nearest one. "The edge" just means that ring of servers close to visitors, as opposed to one central server.

An Edge Script is code that runs on those edge servers. Each location runs its own copy, started on demand in a small sandbox (an isolate), and stopped again when it's idle. That has a few consequences that shape this whole design:

- **Copies don't share memory.** The copy in Frankfurt has no idea what the copy in New York just saw. Nothing can be kept "in the server" for everyone, so every dot has to go through the database (Decision 3).
- **Each location has its own cache.** `caches.default` is per region, so a cached page in London doesn't help a reader in Tokyo. Each region asks the database once when its copy expires.
- **The database is in one place.** Bunny Database's primary is in London, so a write from a far-away edge location takes a trip there. That's one reason the write happens after the answer (Decision 1): the bot doesn't feel the distance.
- **Copies come and go.** A copy can be stopped at any time, so the script keeps nothing it can't lose. `waitUntil` exists because of this: it asks the platform to keep the copy alive until the write is done.

### Data model

| Table                                         | Columns                                                                                                                                                                                                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `visits`                                      | `id` integer key, `ts` (ms, UTC), `type`, `bot`, `meta` (JSON: path, user agent, operator, category, traffic type, check (verified, impersonator or unverified), referrer, country, signature header, and anything added later) | Index on `ts`. Only what the page sorts or groups by is a real column. The rest lives in `meta`, so a new detail needs no migration. Name, operator, category and traffic type are copied in at visit time, so a later change to PostHog's list doesn't rewrite history. The documentation link and description describe the bot, not the visit, so they're read from `bots.json` when the page is drawn. |
| `daily_counts`                                | `day`, `category`, `n`                                                                                                                                                                                                          | One upsert per request from any other bot.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `totals`                                      | `key`, `n`                                                                                                                                                                                                                      | One row per Key entry (`person`, `imp:<bot>` or `<operator>/<bot>`), bumped in the same transaction as each visit. Not read in v1. It's there from day one so pages (Decision 4) need no second migration.                                                                                                                                                                                                                                                                      |
| `events.yaml` (in the repo, not the database) | A list of entries: `at` (UTC time), `text`, optional `link`                                                                                                                                                                     | Checked against a schema and converted to JSON at build, then bundled into the script (Decision 6).                                                                                                                                                                                                                                                                                                                                                                             |

The full path and user agent are stored for every drawn visit from day one, so visits can be reclassified later without losing history.

### Endpoints

| Method and path            | Returns                                                                  | Cache                               | Makes a dot                                                                             |
| -------------------------- | ------------------------------------------------------------------------ | ----------------------------------- | --------------------------------------------------------------------------------------- |
| `GET /`                    | HTML: the whole document in v1; later the newest two pages               | 5 s                                 | If the visitor is a bot or a chatbot click-through                                      |
| `GET /robots.txt`          | Allows every bot                                                         | 1 hour                              | Same rule                                                                               |
| `GET /api/dots` | HTML: the `<button>`s for dots from the last 120 s, oldest first | 1 s, one key for everyone | Never |
| `GET /api/dots?after=<id>` | HTML: the `<button>`s for up to 1,000 dots after that id, and whether there are more | 1 s | Never |
| `GET /p/<n>` (later)       | HTML: dots with ids n×1000+1 to (n+1)×1000, and an "earlier" link        | 1 year when full, 5 s while filling | Same rule as `/`                                                                        |
| Any other path             | 404 page                                                                 | Short                               | Same rule as `/`, so a bot asking for a missing page still gets a dot showing that path |

### Route rules

- **One resource, two views.** `/api/dots` is the shared recent window that keeps polling cheap. `?after=` is the cursor a waking tab uses.
- **No routes for what the browser can count.** The Key and "Last edit by" are in the first HTML, and the browser updates them from each new dot.
- **Bounded answers.** `?after=` returns at most 1,000 dots. If `more` is true, the tab reloads the page instead of paging.
- **Explicit fields.** Each dot's `<button>` carries what its card shows (`id, ts, type, bot, operator, category, traffic_type, description, documentation_url, path, country, check, colour`) and its Key group as data attributes, built from an allow-list. `check` is verified, impersonator or unverified, and `colour` is the dot's shade. Never `meta` as a whole, so nothing private leaks by accident.
- **Read-only.** Only `GET` and `HEAD`. Anything else gets `405` with `Allow: GET, HEAD`. Writes never come through a route: they happen as a side effect of a visit.
- **Plain errors.** Errors answer with the right status code and a short message.
- **Headers set on purpose.** Every response sets `Cache-Control` and `Content-Type` with a charset. The script sits in front of the cache, so how long anything is kept should be a decision, not a default.
- **One cache copy per route.** Query strings don't split the cache. `/?utm_source=chatgpt.com` is classified from its full URL, which is how a person from a chatbot is spotted, but it's served the same cached `/` as everyone else.
- **Leave `/.well-known/*` alone.** It's never classified or logged. A standalone script has no origin server to pass it to, so week 0 checks that certificate renewal still works (see [Risks](#risks-and-open-questions)).
- **No version prefix.** The page and the API ship in the same deploy, so they can't drift apart. Add `/v1/` if anyone else ever uses the API.
- **Jost from Bunny Fonts.** One `<link>` to `https://fonts.bunny.net/css?family=jost:400,500`, plus a `preconnect` to the same host. No font route, no storage zone, no domain list (Decision 7).

### Times

Everything is stored and sent in UTC. Readers see times in their own timezone: the browser converts them with its built-in date formatting. The server can't know a reader's timezone, so the HTML itself carries UTC. That's what crawlers and anyone without JavaScript get. The browser rewrites the visible times and labels when the page loads, and on every new dot.

### Colours

Each company has a hue family ([concept.md, Design](concept.md#design)). A bot's shade within the family is picked by its position in PostHog's list, so it stays the same from one deploy to the next. "Readable as a small dot" is measured as at least 3:1 contrast against the background, WCAG's minimum for non-text graphics. Teal and red are never used for bots, because they mean a person and an impersonator.

### Code and tooling

- TypeScript for the script and the build, plain JavaScript for the browser code. No framework.
- Dots are rendered only on the server. The poll returns ready-made `<button>` HTML, so the browser never builds a dot itself and live dots match the first page exactly (Decision 3).
- Tests run against an in-memory libSQL database (`@libsql/client`) with the same migration file, so the schema is tested before it ever reaches Bunny.
- esbuild bundles the script, the generated JSON and the inline page CSS and JavaScript into one file, because the deploy action takes a single file.
- `bots.json` is a file in the repo, refreshed by hand for now (Decision 5).
- Node (LTS) is pinned to an exact version in `mise.toml`, and CI installs from the same file, so local and CI can't drift. How versions are chosen is in [AGENTS.md](AGENTS.md).
- The database needs one migration, applied once with the bunny CLI. After that, new details go in `meta` (see [Data model](#data-model)).

### Deploy pipeline

Every transform happens in one GitHub Actions workflow, which ends in bunny.net's own [deploy action](https://bunny.net/docs/scripting/github-actions). That action deploys whatever file it's given, so an earlier step can generate it and the build costs nothing extra. It runs on every push to `main`:

1. **Test.** Including the checks on `bots.json`: every pattern compiles, and a sample of real user agents resolves to the right bots.
2. **Events.** Check `events.yaml` against its schema and convert it to `events.json`.
3. **Bundle.** Combine the script, both JSON files and the inline page HTML, CSS and JavaScript into one file.
4. **Deploy.** `BunnyWay/actions/deploy-script` publishes that file, using the script ID and deploy key stored as repository secrets.

If any step fails, nothing deploys and the live site keeps its last version. So a typo in `events.yaml` or a broken bot pattern can never take the site down.

Later, fetching PostHog's list could move into this workflow and run weekly, so new AI bots appear without anyone refreshing `bots.json` (Decision 5).

### Bunny Shield

Bunny Shield's free Basic plan sits in front of the pull zone. Its settings, and the date the WAF leaves learning mode, are in the v1 plan (Update, 3 Dec 2026, and "Bunny Shield"). The rule behind them: verified bots are set to Allow, never Block, because a blocked bot never reaches the script and is never recorded.

### PostHog on the page

Why it's there, as a comparison with what the script sees, is in [concept.md, Must have 8](concept.md#must-have). How:

- The PostHog JavaScript snippet on EU Cloud, with `cookieless_mode: "always"`, so it stores nothing in cookies or browser storage and the site needs no cookie banner. Cookieless server hash mode is switched on in the project settings ([PostHog](https://posthog.com/docs/product-analytics/cookieless-tracking)).
- Loaded after the page has rendered, so it doesn't count against the 1 s first render. Pageviews only: no autocapture and no session recordings.

## Decisions

Each big choice, what else was on the table, and why it went this way. Decided on 1 Dec 2026, unless a decision says otherwise.

### 1. One script, before the cache

**The problem.** Most websites sit behind a cache. The cache keeps a copy of each page and hands it to visitors itself, so the website's own server doesn't have to build the page every time. That's what makes websites cheap and fast. But it also means the server never hears about those visits. For this site that's fatal: the cache would quietly answer the very bot visits the site exists to show.

So the one hard requirement is that some code of ours sees every request, before the cache answers it.

**The options.**

- **A regular server in one place, with a cache in front.** The usual setup. But the cache answers most requests without telling the server, so most bot visits would go unseen.
- **A regular server in one place, with no cache.** Every request reaches the server, so nothing is missed. But now it's a computer that has to run all day, be kept updated and stay online, and every visitor's request travels to wherever it is. Someone far away waits longer, which makes the 1 s goal harder.
- **Read the cache's logs afterwards.** The cache keeps a log of every request, which could be collected and turned into dots. But logs arrive minutes late, and the goal is a dot within 5 s.
- **A small script that runs inside the cache itself (chosen).** bunny.net lets you run a short piece of code on its own servers, the ones that hold the cache (see [What an edge server is](#what-an-edge-server-is)). With "Run script before cache" switched on, [the script runs on every request, even the ones the cache could answer](https://bunny.net/docs/scripting/before-cache). It looks at who's asking, notes the visit, and then still uses the cache, through `caches.default`, to answer quickly.

**Why.** It's the only option that sees every visit as it happens without running a server. There's no computer to keep updated, it costs per request (about $0.30 per million: $0.20 for requests, about $0.10 for running time at 5 ms each), it deploys from a push to GitHub, and the visitor's country comes with each request for free.

**Answer first, write after.** Noting the visit means writing to a database, which can be slow. So the script answers first and writes afterwards. `Bunny.v1.waitUntil` [keeps the script alive after the answer has gone](https://bunny.net/docs/scripting/runtime) until the write is done, so a bot never waits on the database.

**What it costs.** Every request is a billed script request, cached or not, and that includes the page's own polls (Decision 3 keeps them down). The limits to stay inside are [128 MB memory, 50 subrequests and 10 MB of script per request](https://bunny.net/docs/scripting/limits). One pull zone setting matters: if **Cache expiration time** is set to "Override: do not cache", `caches.default` silently stores nothing and every request goes to the database ([bunny docs](https://bunny.net/docs/scripting/cache)). It must stay on "Respect origin Cache-Control", so the script's own `Cache-Control` decides.

### 2. Bunny Database

**The shape of the work.** About one write per drawn visit and very few reads, because the page and the poll are cached. The data is small: about 100 bytes a row, 36 MB a year at 1,000 visits a day. Losing a few seconds of dots in a failure is fine.

**The choice.** Bunny Database, primary region in Europe (London), no read replicas. The script reaches it with [`@bunny.net/database-client`](https://bunny.net/docs/database/tools/database-client), Bunny's own client, which needs nothing but `fetch`. Its URL and token are script secrets added from the dashboard ([bunny docs](https://bunny.net/docs/database/connect/scripting)). The client is very new, so all SQL stays in one module, `src/db.ts`, which hides which client is used. Tests use `@libsql/client` against an in-memory database, since Bunny Database is libSQL underneath.

- **Price:** [free in public preview](https://bunny.net/database/); then $0.30 per million rows written, $0.30 per billion read, $0.10 per GB per region a month. About $0.30 in writes at 1M visits a month, under the $1 account minimum.
- **Status:** public preview since 3 Feb 2026, no SLA, no GA date.
- **Limits:** [50 databases, 1 GB each](https://bunny.net/docs/database/limits), raisable on request.
- **Durability:** [hourly snapshots; up to 10 s of writes lost if the primary fails](https://bunny.net/docs/database/durability-and-consistency).

**Why.** It bills per row, and this site writes very few rows. It's also the same vendor as the script: one bill, no second service.

**What it costs.** No self-serve backup or export is documented, so Bunny's hourly snapshots are the only copy until a weekly `SELECT` dump of `visits` to a file in Edge Storage arrives ([concept.md, Later](concept.md#later)). Bunny's real weak point is in [Risks](#risks-and-open-questions) below. If Bunny turns out badly, a libSQL host such as Turso would be the smallest move, because it speaks the same protocol. Turso's pricing isn't checked here.

### 3. One shared poll, not push

**The problem.** Open tabs need new dots within about 5 s, and must catch up when they wake. Push sounds right: the server tells the browser when a dot arrives. But bunny.net runs the script on many edge servers around the world, and they don't share memory. The server a reader is connected to never learns that a bot visited a different one. So new dots always have to be fetched from the database or the cache, whatever carries them to the browser. Something has to ask, on a timer.

**The choice.** The browser asks. One shared route, and the browser does the rest.

- `GET /api/dots` returns the last 120 s of dots, cached for 1 s under one key for everyone. A tab polls every 2 s while visible and stops while hidden. A thousand readers still cost about one database read a second per edge location.
- A tab that wakes calls `GET /api/dots?after=<last id>` straight away and types in what it missed. If a poll fails, the next one uses `?after=` too, so no dot is skipped. The same goes for a tab that stayed visible but was throttled (a laptop lid, a busy phone) for so long that the 120 s window may have moved past its last dot.
- The poll answers with the new dots as ready-made `<button>` HTML, the same markup as the first page. The browser puts them before the caret, skipping any it already has. No framework, no build step.
- The Key and "Last edit by" are counted in the first HTML, then updated in the browser from each new button's data attributes.

|              | One shared poll (chosen)                                                                                                                                                   | Server-sent events                                                                                                                                                                                                                      | Poll the whole page and diff it |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Moving parts | One cached route, about 30 lines of browser code                                                                                                                           | A heartbeat at least every 30 s or the edge closes the stream after about 2 minutes of silence, `waitUntil` on the stream, reconnects, because [there is no guaranteed maximum duration](https://bunny.net/docs/cdn/server-sent-events) | Little, but see below           |
| Cost         | Each poll is a billed request. One tab left open for a month is about 1.3 million requests, roughly $0.26 at [$0.20 per million](https://docs.bunny.net/scripting/pricing) | [Streams are billed for CPU time and requests, not connection time](https://bunny.net/docs/cdn/server-sent-events), so far fewer requests per tab                                                                                       | Grows with every dot            |
| Delay        | Up to about 3 s: the 2 s poll plus the 1 s cache                                                                                                                           | The same, because the stream waits on the same timer                                                                                                                                                                                    | The same                        |
| Catch-up     | `?after=`                                                                                                                                                                  | `EventSource` reconnects by itself and resumes with `Last-Event-ID`                                                                                                                                                                     | Whole page                      |

**Why.** Server-sent events look like push, but because the edge servers don't share memory the stream still polls, just on the server. Dots don't arrive any sooner. The real gains are fewer billed requests per open tab and built-in resume. At early traffic that's cents a month, and the shared poll has fewer ways to fail. It's also untested whether a long stream runs into the [50 subrequests per request](https://bunny.net/docs/scripting/limits) limit. Diffing the whole page was rejected outright: the download grows with every dot, and replacing the page every 2 s can close a pinned card or move scroll and focus.

**What it costs.** The poll sends HTML rather than JSON, which is a little bigger and means there's no JSON API. Nobody else uses one, and it keeps rendering and escaping in one place, on the server. Switch to server-sent events if polling becomes most of the bill. The browser change is small: an `EventSource` feeding the same insert function.

### 4. One page now, pages of 1,000 dots later

**The problem.** The page opens at the caret, and the caret is the last thing in the HTML. A browser can't scroll to the end of a document it hasn't finished downloading, so the whole page must arrive before the reader sees anything useful. Every dot makes the page longer.

How long is too long? Lighthouse's simulated mid-range phone (1.6 Mbps, 150 ms round trips) fits about 80 KB into that first second. At about 17 bytes per dot compressed, that's about 4,000–5,000 dots. Past that, goal 2 fails. Much later, building the page holds every row in the script's 128 MB, which is estimated to run out at 80,000–150,000 dots, and each cache miss reads every row.

**The choice.** v1 ships one page of every dot anyway, because traffic is expected to be small. It's built so the switch is cheap: `/` gets its dots from one function, `documentDots()`, and `totals` is written from the first visit. The tripwire is 3,000 dots or a missed Lighthouse check, whichever comes first.

**Later, pages.** Page _n_ holds ids n×1000+1 to (n+1)×1000. Ids only grow, so a full page never changes and can be cached for a year at `/p/<n>`. `/` shows the newest full page plus the one still filling: 1,000–2,000 dots, however old the site. Scrolling up loads earlier pages, down to `/p/0`, which starts with so. Each page has a plain "earlier" link, so crawlers and screen readers can still read the whole history as HTML. The Key reads `totals` instead of counting rows. Live updates don't change.

| Option                                    | Verdict                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Pages of 1,000 dots (chosen, when needed) | `/` stays small for good, and history stays plain HTML. About 60–100 lines.                                                      |
| Cache `/` longer                          | Fewer reads, but the size and memory limits stay.                                                                                |
| Slimmer buttons, details loaded on click  | About 2× smaller: moves the 1 s limit from about day 5 to about day 9 at 1,000 a day. Worth adding on top of pages, not instead. |
| History as JSON, only newest dots in HTML | History stops being plain HTML for crawlers and screen readers.                                                                  |
| Draw dots on a canvas                     | No `<button>` per dot, which breaks hover, focus and screen readers.                                                             |

### 5. PostHog's bot list, copied into the repo

**The problem.** Classification decides what becomes a dot and what colour it is. Telling bots apart means knowing hundreds of user agents, and new AI bots appear every month. Early notes wanted to send every visit to PostHog. The better idea is to borrow only PostHog's list, which it keeps up to date for its own product.

**The choice.** PostHog's [`bot_definitions.py`](https://github.com/PostHog/posthog/blob/master/products/web_analytics/backend/hogql_queries/bot_definitions.py) is converted into `bots.json`, a file in the repo that gets bundled with the script. It maps user-agent patterns to PostHog's six fields: name, category, traffic_type (Bot, AI Agent or Automation), operator, and the optional documentation_url and description. The IP ranges come from PostHog's `bot_ip_definitions.py` and `bot_ip_networks.py`, which its own refresh script keeps current, converted at the same time. `bots.json` records which PostHog commit it came from.

For now, the conversion is done by hand: an AI agent reads PostHog's files and writes `bots.json` when asked, and the change is reviewed like any other. PostHog does publish a JSON copy (`livestream/bot/definitions.json`), but it's cut down for their Go service: no operator, documentation link or description, no regex patterns and no IP ranges, so it isn't enough. Doing it by hand keeps a Python step out of every deploy while the project is small. Code outside PostHog's `ee/` folder is [MIT Expat](https://github.com/PostHog/posthog/blob/master/LICENSE), so copying it with credit is allowed.

One function, `classify(request)`, holds every rule. Patterns are tried in PostHog's order, which runs from specific to general, and the first match wins. Across signals the order is: a known bot user agent, then the ChatGPT agent signature, then an IP inside a published range, then an AI referrer or `utm_source`.

| Signal                                                                                                                                                                                                                                                                    | Result                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Category `ai_crawler`                                                                                                                                                                                                                                                     | Learning                                              |
| Category `ai_search`                                                                                                                                                                                                                                                      | Searching                                             |
| Category `ai_assistant`                                                                                                                                                                                                                                                   | Answering                                             |
| Category `search_crawler`                                                                                                                                                                                                                                                 | Search engine                                         |
| `Signature-Agent: "https://chatgpt.com"` header present                                                                                                                                                                                                                   | Browser task (stored; the signature is checked later) |
| An AI referrer (chatgpt.com, perplexity.ai, claude.ai, gemini.google.com, copilot.microsoft.com and others) or an AI `utm_source` on the landing URL, such as `utm_source=chatgpt.com`. The rules PostHog uses for its AI channel, kept as one list seeded from PostHog's | Person from a chatbot (teal caret)                    |
| Any other bot category                                                                                                                                                                                                                                                    | Counter only                                          |
| User agent names a bot, IP outside that company's published ranges                                                                                                                                                                                                        | Impersonator (red dot)                                |
| User agent names a bot whose company publishes no ranges                                                                                                                                                                                                                  | That bot, unverified                                  |
| Browser user agent, IP inside a company's published ranges                                                                                                                                                                                                                | That company's bot, as PostHog does                   |

|               | Converted list in the script (chosen) | Send events to PostHog                                         | Hand-written list    |
| ------------- | ------------------------------------- | -------------------------------------------------------------- | -------------------- |
| Moving parts  | One JSON file                         | A second service, an API key, a query back for the page        | One file             |
| Latency       | None                                  | A network call per visit, plus a delay before data can be read | None                 |
| Stays current | Refreshed when asked; automatic later | Yes                                                            | Drifts unless tended |
| Cost          | None                                  | Free tier, then per event                                      | None                 |

**Why.** Sending events keeps the list current without a rebuild, but adds a vendor, a call per visit and a read path the page doesn't need. A hand-written list is simplest but goes stale as new AI agents appear. Converting PostHog's list gets their upkeep for free. When PostHog adds a bot, picking it up is a data change, not a code change: refresh `bots.json` and push.

The client IP comes from the `X-Real-IP` header bunny.net adds to each request ([bunny docs](https://bunny.net/docs/cdn/request-headers-to-origin)). Week 0 confirms it reaches the script. If a request arrives with no client IP at all, a bot that names itself is unverified, never an impersonator: missing evidence isn't evidence of faking.

**What it costs.** PostHog's patterns are written for a different regex engine (re2) than the script's JavaScript, and the two don't agree on everything. So the tests check every pattern against a sample of user agents, and a deploy fails on any difference. The list also goes stale between refreshes, which is fine at this size.

### 6. Events in a YAML file

**The problem.** Events ("posted on Hacker News") explain a burst of dots. They're added by hand, rarely, maybe from a phone. I don't want to touch the database to add one. Events may gain fields later, such as a link, and the script on the edge should stay small.

**The choice.** `events.yaml` in the repo. The build checks every entry against a small schema, converts the file to JSON and bundles it, so the edge never reads YAML. Times are written in UTC, one unambiguous clock, and readers see them in their own timezone (see [Times](#times)). Nothing goes in the database.

```yaml
# Write times in UTC; readers see them in their own timezone. A link is optional.
- at: "2026-12-03 14:05"
  text: posted on Hacker News
  link: https://news.ycombinator.com/
```

|                      | YAML (chosen)                                    | JSON                                | One line per event (`.txt`)  | CSV                                 |
| -------------------- | ------------------------------------------------ | ----------------------------------- | ---------------------------- | ----------------------------------- |
| Editing by hand      | Easy, comments allowed                           | Fiddly: quotes, commas, no comments | Easiest                      | Commas inside the text need quoting |
| Adding a field later | A new key                                        | A new key                           | Changes the line format      | A new column for every row          |
| Traps                | Unquoted values can be read as dates or booleans | A trailing comma breaks the file    | None, until the format grows | Quoting                             |
| Cost on the edge     | None: converted at build                         | None                                | A small custom parser        | A small parser                      |

**Why.** JSON is what the script wants, but it's the worst to type by hand, and a missing comma would break a deploy. Plain text is the nicest to type, but becomes a custom format once links arrive. YAML is pleasant to write and grows by adding keys. Its known trap, that `2026-12-03` silently turns into a date, is covered by quoting the time and checking the schema at build. An entry that doesn't match fails the build, so a typo never reaches the site. If events ever need more than a time, text and a link, a Markdown file per event would read better.

### 7. Jost from Bunny Fonts

**The problem.** The site uses Jost, the Short Obsessions typeface, in two weights: regular for so and the dots, medium for the menu labels. The earlier plan was one shared font host for all Short Obsessions sites, so a reader who had visited one site would already have the font for the next.

**Why that plan fell apart.** Browsers stopped sharing cached files between sites. [Since Chrome 86, a cached file is keyed by the site that loaded it](https://developer.chrome.com/blog/http-cache-partitioning), and Safari did it earlier. This is a privacy fix: a shared cache let one site guess where you'd been by timing how fast a file loaded. So a font downloaded on shortobsessions.com is downloaded again on sodotdot.bot, whoever hosts it. The shared host's one promise is gone.

**The choice.** Load Jost from [Bunny Fonts](https://fonts.bunny.net/family/jost), bunny.net's free font service. It has Jost in normal and italic, weights 100 to 900, under the OFL. Bunny says it keeps [zero logs, shares no data and runs on European systems](https://bunny.net/fonts), and it needs no account.

|          | Bunny Fonts (chosen)                                                                                                      | Shared Short Obsessions font host              | Each site serves its own copy    |
| -------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------- |
| Setup    | One `<link>` tag                                                                                                          | Storage zone, pull zone, domain, CORS list     | One file per site                |
| Files    | [A static file per weight and character set](https://fonts.bunny.net/css?family=jost:400,500,400i), loaded only when used | The four variable files from the design system | The four variable files          |
| Requests | One more host to connect to                                                                                               | One more host to connect to                    | Same host as the page            |
| Upkeep   | None                                                                                                                      | The domain list, as sites are added            | Copying the files into each repo |

**Why.** With the shared cache gone, the shared host is the most work for no gain. Serving a copy from the site itself is fastest, with no extra host, but every repo needs its own copy. Bunny Fonts is the least work, and any other Short Obsessions site can use the same line. Losing the variable files doesn't matter with two weights.

**What it costs.** One more connection before the text shows in Jost, softened with `preconnect`. And the Jost is Bunny's copy, not the design system's. If the first render misses the 1 s goal, switch this site to its own copy.

### 8. Who visits and why: bunny.net's CDN logs

Decided on 3 Dec 2026.

**The problem.** The script keeps a row only for drawn visits and a daily count for other bots. Everything else, including bots PostHog's list doesn't know, leaves no trace. To learn who visits and why, more has to be kept somewhere.

**The options.**

- **A new `requests` table** with a row for every request, written in the same batch as today's writes. It would carry `classify`'s verdict, but it means a second migration and one more write per request on the hot path.
- **bunny.net's CDN logs (chosen).** Checked on 3 Dec through the Logging API (`https://logging.bunnycdn.com/v2/pullzones/7117028/logs`): the logs include requests the Edge Script answered, 404s too, with time, path, status, user agent, referrer, country, ASN, JA4 fingerprint and the IP with its last octet removed ([bunny: logging](https://docs.bunny.net/cdn/logging), [Logging API](https://bunny.net/docs/api-reference/cdn-logging)).

**Why.** It's the simplest: no new table, no migration and no extra write on the hot path. Classifying the logged requests can be done later, from the logs.

**What it costs.** The logs don't carry the script's `classify` verdict, so it has to be worked out again. The IP check can't be fully redone, because the logged IP is missing its last octet. Logs are kept 3 days. To keep them longer, Permanent Log Storage (pull zone → Security → Logging) writes them as gzipped files to a Storage zone ([bunny: permanent storage](https://bunny.net/docs/cdn/logging/permanent-storage)). bunny advises a separate Storage zone, because the files can be reached through any pull zone attached to it. bunny doesn't state the cost. It isn't turned on yet: that's Ela's call.

PostHog on the page (Task 13) stays planned, for people only.

## Running cost

A million bot visits cost well under the $1 a month bunny.net minimum, so the domain will be most of the bill.

| Item                                 | Price                                                                                                                | Per 1M visits         | Source                                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------ |
| Edge Scripting, requests             | $0.20 per 1M                                                                                                         | $0.20                 | [bunny docs](https://docs.bunny.net/scripting/pricing) |
| Edge Scripting, CPU (assume 5 ms)    | $0.02 per 1,000 CPU-seconds                                                                                          | $0.10                 | [bunny docs](https://docs.bunny.net/scripting/pricing) |
| CDN traffic (assume 5 KB a response) | From $0.01/GB in Europe and North America                                                                            | $0.05                 | [bunny pricing](https://www.bunny.net/pricing)         |
| Bunny Database                       | Free in public preview; then $0.30 per million rows written, $0.30 per billion read, $0.10 per GB per region a month | About $0.30 once paid | [bunny.net](https://bunny.net/database/)               |
| bunny.net account minimum            | $1 a month                                                                                                           | —                     | [bunny docs](https://docs.bunny.net/billing/add-funds) |

Readers cost money too. Because the script runs before the cache, every poll is a billed request: one tab left open polling every 2 s makes about 1.3 million requests a month, roughly $0.26. That's why polling stops while a tab is hidden.

A monthly spend limit on bunny.net stops a scraper flood from running up a bill ([concept.md, Must have 7](concept.md#must-have)).

## Risks and open questions

The main risk, too little traffic to look alive, is in [concept.md](concept.md#risks-open-questions-and-phasing). These are the technical ones.

**Bunny Database is still in preview.** On 25 Aug 2026 a [controller outage](https://pulsetic.com/status/bunny-net/incidents/6682/) of about 8.4 hours stopped idle databases waking. A quiet site goes idle often. While the database can't wake, the page still serves its cached copy: visits are lost, not the site. Revisit when Bunny publishes GA terms, or after a second outage like it (Decision 2). Bunny's move to paid pricing is the one outside date to watch.

**Certificate renewal.** bunny.net's [before-cache docs](https://bunny.net/docs/scripting/before-cache) warn that a script which answers `/.well-known/*` can break automatic certificate renewal (ACME). The script leaves those paths alone, but a standalone script has no origin to hand them to, so whether bunny.net handles them before the script runs is unconfirmed. Week 0 checks that a certificate is issued with the script live.

**Pull zone cache setting.** If the pull zone's **Cache expiration time** is ever set to "Override: do not cache", the script's cache silently stops working and every request reads the database (Decision 1). Nothing breaks visibly; only the bill and the database load go up.

**Polling cost.** Each open tab adds billed requests (Decision 3). Switch to server-sent events if polling becomes most of the bill.

**Page size.** The tripwire for pages: 3,000 dots or a missed Lighthouse check (Decision 4).

### Open questions

- [ ] **Blocking:** does a standalone script running before the cache serve a `caches.default` hit cheaply, or does it query the database each time? (week 0) bunny.net's [cache docs](https://bunny.net/docs/scripting/cache) say a `match()` hit returns the stored response without running anything else, and that cached entries aren't shared between regions, which suggests yes. Week 0 confirms it.

## Sources

Opened 1 Dec 2026.

- [Bunny Database product page and pricing](https://bunny.net/database/)
- [Bunny Database limits](https://bunny.net/docs/database/limits)
- [Bunny Database durability and consistency](https://bunny.net/docs/database/durability-and-consistency)
- [Connecting from Edge Scripting](https://bunny.net/docs/database/connect/scripting)
- [Bunny Database client](https://bunny.net/docs/database/tools/database-client)
- [Bunny product release stages](https://bunny.net/docs/product-release-stages)
- [bunny.net status: Database controller outage, 25 Aug 2026](https://pulsetic.com/status/bunny-net/incidents/6682/)
- [Edge Scripting: run before cache](https://bunny.net/docs/scripting/before-cache)
- [Edge Scripting runtime, `waitUntil`](https://bunny.net/docs/scripting/runtime)
- [Edge Scripting limits](https://bunny.net/docs/scripting/limits)
- [Edge Scripting: Cache API](https://bunny.net/docs/scripting/cache)
- [Edge Scripting pricing](https://docs.bunny.net/scripting/pricing)
- [bunny.net pricing](https://www.bunny.net/pricing)
- [bunny.net $1 monthly minimum](https://docs.bunny.net/billing/add-funds)
- [bunny.net geo header `CDN-RequestCountryCode`](https://docs.bunny.net/scripting/standalone/examples/geo-routing)
- [PostHog bot definitions](https://github.com/PostHog/posthog/blob/master/products/web_analytics/backend/hogql_queries/bot_definitions.py) and [license](https://github.com/PostHog/posthog/blob/master/LICENSE)
- [Bunny Edge Scripting: server-sent events](https://bunny.net/docs/cdn/server-sent-events)
- [Bunny Edge Scripting: GitHub Actions deploy](https://bunny.net/docs/scripting/github-actions)
- [Bunny Fonts: Jost](https://fonts.bunny.net/family/jost)
- [Chrome: HTTP cache partitioning](https://developer.chrome.com/blog/http-cache-partitioning)
- [PostHog: bot and traffic detection](https://posthog.com/docs/web-analytics/bot-detection)
- [PostHog: cookieless tracking](https://posthog.com/docs/product-analytics/cookieless-tracking)
- [OpenAI: crawlers and their IP ranges](https://developers.openai.com/api/docs/bots)
- [OpenAI: ChatGPT agent allowlisting](https://help.openai.com/en/articles/11845367-chatgpt-agent-allowlisting)

Opened 3 Dec 2026:

- [bunny.net: CDN logging](https://docs.bunny.net/cdn/logging)
- [bunny.net: CDN Logging API](https://bunny.net/docs/api-reference/cdn-logging)
- [bunny.net: permanent log storage](https://bunny.net/docs/cdn/logging/permanent-storage)
