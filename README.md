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

## Tests

`npm test` runs the tests against an in-memory database built from the same migration. `npm run typecheck` checks the types.
