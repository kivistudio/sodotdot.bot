# sodotdot.bot

A document that types itself: each AI-bot visit becomes a dot. What it is: [docs/concept.md](docs/concept.md). How it's built: [docs/architecture.md](docs/architecture.md). The build plan: [docs/2026-12-01-sodotdot-v1.md](docs/2026-12-01-sodotdot-v1.md).

## Setup, once

On a fresh machine, from the repo folder:

1. `mise install` installs the pinned Node and bunny CLI from `mise.toml`.
2. `npm ci` installs the pinned npm packages.
3. `bunny login` signs in to bunny.net in the browser.
4. `bunny db link` links this folder to the existing `sodotdot` database. Don't run `bunny db create` again: it would make a second database.

The database and its one migration already exist. To create them from scratch (done once, on 1 Dec 2026):

```bash
bunny db create --name sodotdot --primary UK --link --token --save-env --template none
bunny db migrations apply --dry-run
bunny db migrations apply
```

`--save-env` writes a full-access database token to `.env`, which `.gitignore` keeps out of git.

## Looking at the data

- `bunny db studio` opens a visual explorer in the browser.
- `bunny db shell "<SQL>"` runs one query, for example `bunny db shell "SELECT type, bot, meta FROM visits ORDER BY id DESC LIMIT 10"`.

## Week 0 questions

Is there enough traffic to look alive? (docs/concept.md, "What I hope to learn": at least 5 distinct AI bots by the end of week 0, at least 50 drawn visits a day.)

```bash
# Distinct AI bots seen (learning, searching or answering), not counting impersonators
bunny db shell "SELECT COUNT(DISTINCT bot) AS ai_bots FROM visits WHERE type IN ('learning','searching','answering') AND json_extract(meta,'$.check') <> 'impersonator'"

# Drawn visits a day (UTC)
bunny db shell "SELECT date(ts/1000,'unixepoch') AS day, COUNT(*) AS drawn FROM visits GROUP BY day ORDER BY day"
```

## Bot data

Who counts as which bot comes from [PostHog](https://posthog.com)'s open-source bot list: its user-agent patterns, the IP ranges bot operators publish, and its list of AI referrers. PostHog keeps the list current for its own web analytics, and sodotdot.bot borrows it. Thank you, PostHog. It's copied into `src/bots.json`, which records the PostHog commit it came from and PostHog's MIT licence (PostHog's code outside `ee/` is MIT Expat).

To refresh it, ask an agent to redo the conversion described in docs/architecture.md, Decision 5: read PostHog's `bot_definitions.py`, `bot_ip_definitions.py`, `bot_ip_networks.py` and `posthog/models/channel_type/ai_sources.py` at the latest commit, rewrite `src/bots.json` in the same shape (keeping `ip_check`, `signature_agents` and the noted pattern changes), and copy `bot_ua_fixtures.py` into `test/fixtures/posthog-user-agents.json`. Then run the tests and review the diff like any other change.

`ip_check: true` marks the bots whose traffic their company's published ranges cover. Only those can be caught as impersonators; every other named bot is stored as unverified.

## Tests

`npm test` runs the tests against an in-memory database built from the same migration. `npm run typecheck` checks the types.

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`: install tools from `mise.toml`, `npm ci`, test, typecheck, build `dist/script.js`, then publish it with bunny.net's deploy action. If a step fails, nothing is published and the live site keeps its last version.

The repository needs two secrets, `BUNNY_SCRIPT_ID` and `BUNNY_DEPLOY_KEY`, both on the script's page in the bunny.net dashboard. `npm run build` builds the bundle locally.

## Roll back

Every publish creates a deployment, and an earlier one can be published again: in the dashboard under the script's Deployments tab, or with `bunny scripts deployments list` then `bunny scripts deployments publish <release>`. Rolling back doesn't change `main`, so the next push deploys again: revert the commit too if the bad change should stay out.
