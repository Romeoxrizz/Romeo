# Romeo repository guide

Use `skills/romeo/SKILL.md` for Romeo development. From this directory, replace
`romeo` in its commands with `node src/cli.js`.

- Start with `node src/cli.js agent context syntax` or `agent context ai`.
- Verify a program with `node src/cli.js agent verify FILE`.
- Run `npm test` for compiler and tooling changes.
- Run `node tools/verify-bootstrap.mjs` for native backend changes when a C compiler is available.
- Keep examples executable and report unavailable hardware or dependencies.
