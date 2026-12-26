# Effect local-first

[Effect TanStack DB](packages/effect-tanstack-db/README.md) supplies schema-checked collections, journal projections, persisted queries, migrations and an outbox. [Effect Electric](packages/effect-electric/README.md) syncs those collections with PostgreSQL.

Run `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm lint`, `pnpm circular`, `pnpm build`, and `pnpm test`. Electric integration tests use Docker or the PostgreSQL and Electric endpoints set by `DATABASE_URL` and `ELECTRIC_URL`.

The TanStack patches under patches/ implement incremental query publication, pending transaction recovery, and SQLite batching. Consuming pnpm workspaces must copy the matching patch files and patchedDependencies entries into their own root.

## Use from a coding agent

[`skills/effect-local-first/SKILL.md`](skills/effect-local-first/SKILL.md) teaches a coding agent to write Effect code against both packages: the install check, the quickstart with its output, the rules for scopes, mutations and live queries, the typed errors, and a map of every module. Install it into Claude Code, Codex, Cursor or any agent the [skills CLI](https://github.com/vercel-labs/skills) supports:

```sh
npx skills add smithersai/effect-local-first
```

There is no MCP server. Both libraries run inside the program that imports them, so an agent uses them by writing code. `packages/effect-tanstack-db/test/Skill.test.ts` runs the quickstart the skill shows and compares the skill's module, error and version lists to the code. The skill is not in the npm tarballs.

Neither package is on npm yet. The skill and both package READMEs give the registry check and the build-from-checkout route.

## Release

The manual [release workflow](.github/workflows/release.yml) verifies the source, installs the packed output in a clean consumer, and publishes that same tarball. Configure the npm GitHub Actions trusted publisher for this repository with workflow filename `release.yml` and environment `npm-publish`. Publish TanStack DB before Electric at a new dependency version.

## Verification

| Gate | What it checks | Verified result |
| --- | --- | --- |
| Lean | Journal waiters, Electric fence ordering, migration indices and log-message independence | 10 audited theorems in 4 model modules |
| Z3 | Journal wakeups, Electric response certification and eviction, collection resolution, forward migration, archive multiplicity and error labels | 7 satisfiable premise sets, 7 unsatisfiable counterexample queries, 21 source pins |
| Differential and concurrency fuzzing | Lean and TypeScript fence observations, plus two transaction sources interleaved with hydration | 8,921 differential traces and 4,096 transaction schedules |
| Safety audit | Complete file inventory for package source and dependency patches | 30 entries, zero digest drift |
| Batch benchmark | Valid batch count and rejection of a malformed final message | 40 fresh processes per mode, all returned the expected results |

Run `pnpm test` for the package suites. In `verify/lean`, run `lake build && node differential.ts`. From the root, run `python3 verify/smt/run_smt_suite.py`, `python3 scripts/check-safety-audit.py`, and `node verify/fuzz/transactions.mjs`.

Run `node bench/batch.mjs` after installing dependencies. Each observation times one valid and one malformed 200-message batch after module loading. The cold measurement uses the first call pair in a fresh process. The warm measurement follows 50 untimed pairs in a separate fresh process. The runner alternates mode order and reports median, p95, p99 and IQR in milliseconds per pair. In Cloudflare run `a9226f114b4468ef5f904438`, the median was 13.026 ms cold and 1.376 ms warm.
