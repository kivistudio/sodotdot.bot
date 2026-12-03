# so..| — bot visits as a document

Dec 1, 2026 · @Ela

This is what sodotdot.bot is, why it exists, and how it looks and behaves. How it's built, and why it's built that way, is in [architecture.md](architecture.md). It replaces [the first spec](https://claude.ai/artifact/SKsba9yRqszdKMvhhkeJMb), which got a few things wrong once I looked closer. The [prototype](https://claude.ai/artifact/HLUjrR7fMPpoiWDH8nZhD8#artboard-Main) shows the look.

It's an experiment, and a way to learn how bots read the web.

## What it is

so..| is a document that types itself. Each time an AI bot visits the site, a dot is typed at the cursor, like a character. A second with no bot is nothing: it takes no space and isn't stored. So the text is only visits, in the order they arrived, and traffic that normally stays hidden in server logs becomes something you can read.

It looks like a file open in vim: one continuous document, oldest at the top, the caret at the end. The document starts with so, the first visits type its two dots, and the caret moves on as bots arrive. so stays at the top and scrolls out of view as the text grows.

**Goals**

1. Every AI bot visit appears as a dot within 5 seconds, showing who sent it.
2. The document opens at the caret in under a second on a mid-range phone.
3. A push to GitHub deploys, in under 2 minutes.
4. Running costs stay under £5 a month (domain excluded) at up to a million bot requests.

## What gets a dot

Bots that work for AI, plus the search engines whose crawl also feeds AI answers, plus people who arrive from a chatbot. Every other bot is counted, but not drawn.

| Type | What it does | Examples |
| --- | --- | --- |
| Learning | Collects text to train models | GPTBot, ClaudeBot, CCBot, Bytespider, meta-externalagent |
| Searching | Indexes the site for AI search | OAI-SearchBot, Claude-SearchBot, PerplexityBot |
| Answering | Fetches the page because a person asked a chatbot about it | ChatGPT-User, Claude-User, Perplexity-User |
| Browser task | A browser agent doing a task for a person | ChatGPT agent |
| Search engine | Classic crawler whose copy also feeds AI answers | Googlebot, bingbot, Applebot, DuckDuckBot, YandexBot |
| Impersonator | Uses a bot's name from a network its company doesn't use | "GPTBot" from a hosting company |
| Person from a chatbot | A human who clicked through from a chatbot's answer | Referrer chatgpt.com, perplexity.ai, claude.ai, gemini.google.com |

Search engines are in because Google has no separate AI crawler. Google-Extended is only a robots.txt token over Googlebot's crawl, and that crawl feeds Search, AI Overviews and AI Mode alike ([ppc.land](https://ppc.land/google-extended/), [SiteSpeak](https://sitespeak.ai/ai-overview-glossary/robots-txt-and-googlebot)).

### What can honestly be known about a visit

- **Who:** every request carries a user agent, a line of text where the visitor says what it is. Bots name themselves there ("GPTBot"). The site looks the name up in PostHog's open-source [bot definitions](https://github.com/PostHog/posthog/blob/master/products/web_analytics/backend/hogql_queries/bot_definitions.py) to find the bot's company and what kind of bot it is.
- **Real or fake:** anyone can write "GPTBot" in a user agent. What they can't fake is where the request comes from. OpenAI publishes the IP addresses its crawlers use ([OpenAI](https://developers.openai.com/api/docs/bots)), as do Google, Microsoft, Apple and Perplexity ([PostHog](https://posthog.com/docs/web-analytics/bot-detection)). So a "GPTBot" from OpenAI's addresses is verified, and one from a hosting company is an impersonator. Companies that publish no addresses can't be checked, so their bots show as unverified. ChatGPT's agent signs its requests instead, with a `Signature-Agent: "https://chatgpt.com"` header ([OpenAI](https://help.openai.com/en/articles/11845367-chatgpt-agent-allowlisting)). Checking that signature comes later.
- **Country:** bunny.net, which runs the site, adds the visitor's country to every request ([bunny docs](https://docs.bunny.net/scripting/standalone/examples/geo-routing)). For AI bots this is nearly always where the cloud server sits, not where a person is.
- **Which person or question: unknowable.** When a chatbot fetches a page to answer someone, the request says neither who asked nor what. The only trace of a person is a click-through from a chatbot's answer, which is what the teal asterisk shows.

### Privacy

Be conscious of it. An IP address can be a person's own, because some bots borrow home internet connections (residential proxies) to look less like bots. So an IP is kept or shown only with a clear reason. Today it's used only to check a bot is real, and never shown. This is guidance, not a hard rule.

## Design

- **One typed dot per visit.** Every dot is typed, not drawn: Jost's own full stop, at the same size as so, in type twice the body size so a dot is easy to hover and tap. Each is in its bot's colour.
- **Colours.** One hue family per company, a different shade for each of its bots: OpenAI blues, Anthropic oranges, Google greens, Meta magentas, Microsoft purples, Perplexity mustards, Common Crawl browns, Apple greys. Any other company's bots are ink grey until they earn a hue. Teal is kept for people and red for impersonators, so no bot uses either. That's why Perplexity, whose brand colour is teal, gets mustard. Every shade must stay readable as a small dot on the warm white. The shades get adjusted once week 0 shows who actually comes.
- **People are a teal asterisk.** A person from a chatbot is a typed teal \*, so it isn't mistaken for the caret. Events use the same asterisk in ink.
- **Impersonators are red**, whatever name they use.
- **Events** are a typed asterisk (\*) in ink, among the dots at the time they happened: "posted on Hacker News". A burst of dots then has its cause beside it.
- **The caret** is the logo's |, blinking after the last dot. The page opens scrolled to it. You can scroll back up to find so and see how the document began.
- **An empty document** (the first day) shows so and the caret, nothing else.
- **Hover, focus or tap a dot** to see its card: bot, company, type, path, time to the second in your own timezone, country, PostHog's category and traffic type, a one-line description when there is one, a link to the bot's documentation, and whether it's verified, an impersonator ("Claims to be GPTBot, from a network OpenAI doesn't use") or unverified. A click pins the card, with Copy and Close.
- **Key** lists every visitor that has come so far, with its dot and visit count. A visitor appears only after its first visit. It also explains the teal asterisk, the red dot and the ink asterisk.
- **Menu bar:** About, Key, and "Last edit by GPTBot (OpenAI), 12 s ago", in Short Obsessions' uppercase labels. It stays fixed at the top while the document scrolls, so About and the Key are always in reach. No filters, zoom or search: the Key and the card do the explaining.
- **A tab that slept** types in the dots it missed when it wakes, oldest first, one at a time.
- **Look:** borrowed from *short obsessions* (Jost, ink on warm white, the teal caret), but a separate site, and as plain as a hello-world HTML page: so and the dots at the top left in 36 px type, twice the 18 px body type, a thin rule under the menu, nothing else. No time rows, gutter or day lines.

### Not yet in the prototype

The [prototype](https://claude.ai/artifact/HLUjrR7fMPpoiWDH8nZhD8#artboard-Main) shows only the document of dots, the menu bar and the card, with placeholder bots and colours. Its About and Key don't open anything yet. These are built from the text above, matching its look (Jost, ink on warm white, the uppercase labels, the card's layout):

- The **Key panel** (Must have 4).
- The **impersonator**: a red dot and its card (Must have 1).
- The **unverified** label on the card (Must have 1).
- The **teal asterisk** and its card (Must have 2).
- The **event asterisk** and its card, with text, time and optional link (Nice to have).
- **About** linking out to the note on shortobsessions.com (Nice to have).
- The **new card fields**: category, traffic type, description and documentation link (Must have 3).
- The **colour families** above, in place of the placeholders.

## How it works, briefly

```mermaid
flowchart LR
  bot["<b>A bot visits</b><br/>any page"] --> script["<b>A small program at the edge</b><br/>works out who it is<br/>and notes the visit"]
  script --> doc["<b>A dot is typed</b><br/>into the document"]
  you["<b>You, reading</b>"] -- "asks for new dots<br/>every 2 s" --> script
```

Every request to the site passes through one small program on bunny.net's servers, before anything else happens. It works out who sent the request, answers it, and then notes the visit if it's one that gets a dot. Your browser asks for new dots every 2 seconds and types them in. The details, and why it's done this way rather than another, are in [architecture.md](architecture.md).

## Requirements

### Must have

1. **Every request is seen and sorted.**
   - A visit from an AI bot, a search engine or a chatbot click-through is noted within 5 s.
   - Any other bot only adds one to a daily count: no dot.
   - A reader's own browser never makes a dot.
   - The bot never waits for the note to be written.
   - **Real or fake.** A bot from a company that publishes its addresses is checked against them: verified if inside, an impersonator (red dot, "Claims to be GPTBot, from a network OpenAI doesn't use") if outside. Bots from other companies keep their colour, and the card says "Unverified". Like PostHog, a browser-looking request from a company's published addresses counts as that company's bot.
2. **The document.** so at the top left in 36 px type, twice the body type, then one typed full stop per visit in its bot's colour, oldest first, a teal \* for each person from a chatbot, and the blinking caret after the last dot. It opens scrolled to the caret in under 1 s on a mid-range phone over 4G. No time rows, gutter or day lines. Each dot or asterisk is a real button with a label, so screen readers and crawlers can read it.
3. **Dot details.** The card in Design on hover, focus or tap. A click pins it, with Copy and Close.
4. **Key.** Only visitors that have come, each with its dot and visit count, kept up to date as dots arrive.
5. **Live updates.**
   - A new dot appears in an open tab within 5 s of the visit.
   - The page stops asking for dots while its tab is hidden.
   - A tab that wakes types in what it missed, oldest first, about 20 a second, speeding up so the catch-up never takes more than 3 s.
6. **Menu bar.** About, Key and "Last edit by", as in the prototype, fixed at the top.
7. **Spend limit** set on the bunny.net account before the domain goes live, so a flood of scrapers can't run up a bill.
8. **PostHog web analytics on the page, for comparison.** The site itself sees every request. PostHog's snippet sees only what runs JavaScript: people, and the few bots that do. Comparing PostHog's AI channel with the teal asterisks shows how much each misses. It runs without cookies, so no cookie banner, loads after the page has shown, and counts pageviews only. Set-up is in [architecture.md, PostHog on the page](architecture.md#posthog-on-the-page).

### Later

**Nice to have, in v1 if there's time:**

- **About** in the menu bar links to a note on shortobsessions.com explaining the dot types. The note lives there, so sodotdot.bot needs no About page of its own.
- **Events** typed into the document by hand ("posted on Hacker News"), from a file in the repo. A push publishes them. Each appears as an asterisk in ink among the dots at its time, and opens the same card as a dot, with the text, time and an optional link. The Key explains the asterisk. ([architecture.md, Decision 6](architecture.md#6-events-in-a-yaml-file))

**Later, designed for now:**

- Splitting the document into pages of 1,000 dots, once it gets too big to open in a second ([architecture.md, Decision 4](architecture.md#4-one-page-now-pages-of-1000-dots-later)).
- Checking ChatGPT agent's request signatures.
- Printing an hour or a day as a poster.
- A weekly backup of the visits, somewhere I control.
- New AI bots from PostHog's list showing up on their own. For now the list is refreshed by hand when I ask.

### Not doing

| Not doing | Why |
| --- | --- |
| Blocking bots | The site welcomes them. Blocking would empty the document. |
| Showing raw IP addresses | An IP can be a person's own address. |
| Protocols other than HTTP (SSH, FTP) | The site only sees web requests. |
| Accounts, comments, filters, zoom or search | The Key and the card explain the dots. Anything more breaks the plain-document look. |

## Risks, open questions and phasing

**The main risk is too little traffic to look alive.** Scanners find a new domain quickly once its security certificate appears in public Certificate Transparency logs, but AI crawlers come only once other sites link to it. Testing this is cheap: week 0 below.

The technical risks and the one open question are in [architecture.md](architecture.md#risks-and-open-questions).

**What I hope to learn, and how I'll know it works**

| What | Target | How | When |
| --- | --- | --- | --- |
| Distinct AI bots seen | At least 5 | Distinct bots of type learning, searching or answering | End of week 0 |
| Drawn visits a day | At least 50, enough to look alive | Daily count | Week 0, then weekly |
| First render on a mid-range phone | Under 1 s | Lighthouse mobile, simulated 4G | Before launch, then monthly |
| Push to live | Under 2 min | From GitHub push to the new version answering | Each deploy |
| Monthly bill | Under £5, domain excluded | bunny.net invoice | Monthly |
| Answering bots and chatbot click-throughs | Any at all, growing month on month | Answering dots, plus teal asterisks | Monthly from month 2 |

**Phasing.** No hard deadline. The step-by-step build is in [the v1 plan](docs/superpowers/plans/2026-12-01-sodotdot-v1.md).

1. **Week 0, half a day:** register sodotdot.bot, set the spend limit, and put up a version that only logs visits. A week of real traffic answers the main risk, and gives the design real colours and densities.
2. **v1, 2–3 days:** the document, dot details, Key, live updates and the PostHog comparison. Then events, if there's time.
3. **Later:** pages of 1,000 dots once the document passes 3,000 dots or misses the 1 s goal. Then the rest of Later, in any order.

## Sources

Opened 1 Dec 2026.

- [PostHog bot definitions](https://github.com/PostHog/posthog/blob/master/products/web_analytics/backend/hogql_queries/bot_definitions.py)
- [PostHog: bot and traffic detection](https://posthog.com/docs/web-analytics/bot-detection)
- [OpenAI: crawlers and their IP ranges](https://developers.openai.com/api/docs/bots)
- [OpenAI: ChatGPT agent allowlisting](https://help.openai.com/en/articles/11845367-chatgpt-agent-allowlisting)
- [bunny.net geo header](https://docs.bunny.net/scripting/standalone/examples/geo-routing)
- [Google-Extended (ppc.land)](https://ppc.land/google-extended/) and [robots.txt and Googlebot (SiteSpeak)](https://sitespeak.ai/ai-overview-glossary/robots-txt-and-googlebot)
