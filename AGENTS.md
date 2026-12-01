# Agent rules for sodotdot.bot

## Versions

- Use the latest stable version of every library, runtime and tool unless there is a stated reason not to (for example, a platform that doesn't support it yet). Write the reason next to the pin.
- Never take a version number from memory. Look it up at the time: `npm view <package> version` for npm packages, `mise latest <tool>` for runtimes, and the official release page for anything else.
- Don't write version numbers into plans or docs. Versions live only in the files that pin them (`package.json`, `package-lock.json`, `mise.toml`, the workflow).
- Prefer LTS for runtimes (Node). Never use alpha, beta or release-candidate versions.
- "Latest" means latest when you add or upgrade something, not a moving target. Pin exact versions (`mise.toml` for Node, `save-exact=true` for npm, plus `package-lock.json`) so nothing upgrades on its own. Upgrading is a deliberate change.

## Commands

- Before putting a CLI command in a doc, a plan or a script, check its subcommand and flags against `--help` for the installed version. If the tool isn't installed, check the official docs for that version. If neither settles it, mark the command as unverified.

## Writing docs and plans

- Do not write definite constrains such as "Never `meta` whole." without explanation. Favour including guidance without concrete example. When during planning you come across constraint without explanation clarify, do not assume.
