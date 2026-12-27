# Daily Gardening Prompt - `smithersai/effect-local-first`

Run a thorough, maintainer-grade daily gardening pass on `smithersai/effect-local-first`. Act as an owner of the repository: verify every claim against live code and tests, land small high-signal improvements cleanly on `main` via isolated `jj` clones/workspaces (never invoke `git` directly), and clearly flag blockers that need human judgment.

## 1. Dead Code, Stray Artifacts & Loose Ends
- Audit `packages/effect-tanstack-db/`, `packages/effect-electric/`, `patches/`, and `tools/` for dead code, circular imports (`pnpm circular`), and Effect LS warnings (`EK*`).
- Intentionally preserve upstream bug report drafts (`packages/effect-electric/electric-client-offset-bug.md` and `packages/effect-tanstack-db/tanstack-db-hydration-cycle-bug.md`).
- Keep `pnpm lint` (`eslint src examples --max-warnings=0 && dprint check`) clean across both workspace packages.

## 2. Unblocked Open Issues & Pull Requests
- Triage open PRs and issues; close resolved items with exact commit SHAs.
- Compare upstream releases of `effect`, `@tanstack/db`, `@tanstack/offline-transactions`, `@electric-sql/client`, `vibelang` and `@smthrs/*` against the manifests, overrides and resolved versions in `pnpm-lock.yaml`. Check whether each patch listed in `pnpm-workspace.yaml` still applies or can be retired.

## 3. Strict Docs & API Parity
- Keep root `README.md`, `packages/effect-tanstack-db/{README.md,docs/README.md,docs/api.md}` (all 7 root namespaces including `JournalCollection`), and `packages/effect-electric/docs/api.md` (`ShapeSource`, `applied`, `currentApplied`, `onValidatedResponse`, `cacheNamespace`, `rowAccess`) strictly synchronized with exported source symbols.

## 4. Tests (100% Coverage Gate) & Packed Consumer Verification
- Run `pnpm check`, `pnpm circular`, `pnpm lint`, `pnpm --filter @smthrs/effect-tanstack-db test` (**100% Stmts/Branches/Funcs/Lines** coverage gate), `pnpm --filter @smthrs/effect-electric test` (with Postgres + Electric when Docker or `DATABASE_URL`/`ELECTRIC_URL` is available, or standalone unit suites otherwise), `pnpm build`, and `node tools/packed-consumer.mjs`.
- Add concurrency, cancellation, out-of-order submit, and retry-policy edge-case tests while preserving 100% coverage.

## 5. Graduated Deterministic Smithers Cloud Crons
The following recurring checks have already graduated into deterministic Smithers Cloud workflows in `.smithers/workflows/` (registered in `.smithers/factory.json`):
- **`gardening`** (`0 9 * * *` America/Los_Angeles + manual): Daily gardening verification (prompt check, `pnpm check`, `pnpm circular`, `pnpm lint`, 100% coverage `effect-tanstack-db` tests, `effect-electric` tests, `pnpm build`, and `node tools/packed-consumer.mjs`).
- **`deps-rebuild`** (`35 5 * * *` America/Los_Angeles + manual): Checks `effect` / `@tanstack/db` / `@electric-sql/client` drift, runs `pnpm check`, `pnpm lint`, 100% coverage tests, `pnpm build`, and `node tools/packed-consumer.mjs`.

## 6. Report & Flag Blockers
End every gardening run with:
1. Exact pushed commit SHAs and verification summary (`check`, `circular`, `lint`, `test` 100% coverage, `build`, `packed-consumer`).
2. PRs/issues triaged with evidence.
3. Upstream `@tanstack/db` patch migration or Docker/Postgres service runner notes clearly flagged for Will.
