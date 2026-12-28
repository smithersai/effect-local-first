# Effect local-first

[Effect TanStack DB](packages/effect-tanstack-db/README.md) supplies schema-checked collections, journal projections, persisted queries, migrations and an outbox. [Effect Electric](packages/effect-electric/README.md) syncs those collections with PostgreSQL.

Run `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm lint`, `pnpm circular`, `pnpm build`, and `pnpm test`. Electric integration tests use Docker or the PostgreSQL and Electric endpoints set by `DATABASE_URL` and `ELECTRIC_URL`.

The TanStack patches under patches/ implement incremental query publication, pending transaction recovery, and SQLite batching. Consuming pnpm workspaces must copy the matching patch files and patchedDependencies entries into their own root.

## Collection telemetry

Collection metrics, warnings and Electric request and eviction spans now share
a public collection kind. By default all collections aggregate under `unknown`.
To retain separate series, provide a small static list of public prefixes at
collection creation. With the setting below, `notes:account:room` reports
`notes`. Unqualified ids and unregistered prefixes stay under `unknown`.

```ts
import { Collection } from "@smthrs/effect-tanstack-db"
import * as Effect from "effect/Effect"

program.pipe(Effect.provideService(Collection.TelemetryKinds, ["notes", "issue-summaries"]))
```

Keep the original storage ids and lock names. Update dashboards to use
[request phase and batch counts](packages/effect-electric/docs/api.md#sync-metrics-and-warnings).
Request spans omit raw queries, handles and offsets. The
[collection API](packages/effect-tanstack-db/docs/api.md#collectiontelemetrykinds)
describes the allowed prefixes.

## VibeLang examples

The [open todos example](packages/effect-tanstack-db/examples/openTodos.vibe) uses a schema and an Effect block to insert two rows, complete one and observe the live query. The [TypeScript quickstart](packages/effect-tanstack-db/examples/quickstart.ts) performs the same steps. Both leave `Ship it` open and report `MutationRefused:insert` for the duplicate key.

The [Electric replay example](packages/effect-electric/examples/shapeReplay.vibe) assigns one transaction ID to a nonempty batch of changes. It waits for that transaction before reading the rows. The [TypeScript test](packages/effect-electric/test/ShapeReplay.test.ts) supplies an offline shape source.

After installing from the workspace root, run both examples through their TypeScript tests.

```sh
pnpm check
pnpm --dir packages/effect-tanstack-db exec vitest run --coverage.enabled=false test/Examples.test.ts
pnpm --dir packages/effect-electric exec vitest run --coverage.enabled=false test/ShapeReplay.test.ts
```

Keep the compiler, runtime and Vite plugin at 0.0.16 for Effect 4.2.1. Give each example a distinct filename stem because `.vibe` and `.ts` both emit `.js`. Only the development examples need VibeLang. Run `pnpm build` and `node tools/packed-consumer.mjs` to verify the ESM and CommonJS packages from JavaScript and stock TypeScript.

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
| Lean | Journal waiters, Electric fence ordering, migration indices and log-message independence | 15 audited theorems in 4 model modules |
| Z3 | Journal wakeups, Electric response certification and eviction, collection resolution, forward migration, archive multiplicity and error labels | 7 satisfiable premise sets, 7 unsatisfiable counterexample queries, 21 source pins |
| Differential and concurrency fuzzing | Lean and TypeScript fence observations, plus two transaction sources interleaved with hydration | 8,921 differential traces and 4,096 transaction schedules |
| Safety audit | Complete file inventory for package source and dependency patches | 31 entries, zero digest drift |
| Batch benchmark | Valid batch count and rejection of a malformed final message | 40 fresh processes per mode, all returned the expected results |

`node tools/packed-consumer.mjs` also checks outbox recovery from a process killed between a committed SQLite write and its acknowledgement. The next process uses a different owner and must leave the queue intact. Reopening as the original owner must replay in admission order with the original keys and values. The first write is attempted twice. The destination uses those keys to apply it once. Reproduce the generated rows with `OUTBOX_SEED=20261228 node tools/packed-consumer.mjs` after `pnpm build`. The test removes both temporary databases on exit.

Run `pnpm test` for the package suites. In `verify/lean`, run `lake build && node differential.ts`. From the root, run `python3 verify/smt/run_smt_suite.py`, `python3 scripts/check-safety-audit.py`, and `node verify/fuzz/transactions.mjs`.

Run `node bench/batch.mjs` after installing dependencies. Each observation times one valid and one malformed 200-message batch after module loading. The cold measurement uses the first call pair in a fresh process. The warm measurement follows 50 untimed pairs in a separate fresh process. The runner alternates mode order and reports median, p95, p99 and IQR in milliseconds per pair. In Cloudflare run `a9226f114b4468ef5f904438`, the median was 13.026 ms cold and 1.376 ms warm.

## Shared lifecycle code

[Smithers SDK](https://github.com/smithersai/smithers/tree/336083539453b78bc6d6153049e9ea1bdde4ab1a) maintains the
Electric shape responses, public telemetry kinds, writer elections and their lifecycle tests. This package pins those files locally so
tests and builds work offline. `pnpm check:lifecycle` verifies their bytes against
[`tools/sdk-lifecycle.sha256`](tools/sdk-lifecycle.sha256).

To update, land the source and fixture changes in Smithers first. Copy every
listed file from the same SDK revision, relative to the linked directory.
Update both revision links, regenerate the checksums and run `pnpm check` and
`pnpm test`. Keep client-specific behavior outside the pinned files.

## Tested behavior

The [shape replay tests](packages/effect-electric/test/ShapeReplay.test.ts) check that deleting a row and replacing it under the same key advances the offset. A delivered transaction containing an update and an insert exposes both changes.

Run the linked tests from the repository root after installing dependencies.

```sh
pnpm --dir packages/effect-electric exec vitest run --maxWorkers=1 --coverage.enabled=false test/Batch.test.ts test/BatchBoundary.test.ts test/BatchValidation.test.ts test/ShapeReplay.test.ts
```

If you change a linked test, update this page in the same change. [How Smithers checks the links](https://github.com/smithersai/action/blob/2c1ef951d3fdb397325333f7c3a26429e5a315af/docs/impact.md)
