# Sources

All read on 25 December 2026. Repository paths are at commit `3e0a99300e4e8761642e9cd0f9c70be467558723` (18 December 2026), which was `main` on that day.

## State

| Claim | Source |
| --- | --- |
| Two packages and what each part does | `README.md`, `packages/effect-tanstack-db/README.md`, `packages/effect-electric/README.md`, `packages/effect-electric/docs/README.md` |
| Extracted on 30 November 2026 | Commit `ceaa7f0`, "Extract the TanStack DB and Electric Effect adapters from smithers@b27d6b95153a" |
| Proofs, fuzzing, safety audit and benchmarks, 6 December | Commit `8df534e` |
| Agent skill and corrected install steps, 7 December | Commit `41583c6` |
| Checks on pushes and pull requests, 16 December | Commit `4f436e1` |
| Dependencies and Node 26.15.1, 18 December | Commits `36fd9fd` and `924e4a6`, merged as `3e0a993` |
| 11 commits on `main` | `git log` of `main` |
| Neither package is on npm | <https://registry.npmjs.org/@smthrs%2Feffect-tanstack-db> and <https://registry.npmjs.org/@smthrs%2Feffect-electric>, both 404; the package READMEs say the same |
| Install route and patches | `README.md`, `skills/effect-local-first/SKILL.md`, `pnpm-workspace.yaml`, `patches/` |
| TanStack DB releases after 0.15.1 | <https://registry.npmjs.org/@tanstack%2Fdb>, field `time` |
| Other libraries: first release, latest release, Effect dependency | <https://registry.npmjs.org/rxdb>, <https://registry.npmjs.org/@rocicorp%2Fzero>, <https://registry.npmjs.org/@powersync%2Fweb>, <https://registry.npmjs.org/@livestore%2Flivestore>, <https://registry.npmjs.org/jazz-tools> |

Unavailable: users, customers and growth (no published figure), GitHub stars and forks (the API could not be read from the rendering machine). "First on npm" is the oldest version the registry still lists.

## Product

| Claim | Source |
| --- | --- |
| Code | `packages/effect-tanstack-db/examples/quickstart.ts` |
| Output | `node examples/quickstart.ts`, Node 26.15.1 |
| Test | `npx vitest run test/Examples.test.ts --coverage.enabled=false`: 1 file, 2 tests passed |
| Node version | `packages/effect-tanstack-db/package.json`, `engines` |

## Engineering

| Claim | Source |
| --- | --- |
| `attempt`, `reconnect`, sessions | `packages/effect-electric/src/ElectricCollection.ts` |
| Batch check | `packages/effect-electric/src/internal/Batch.ts` |
| Fence | `packages/effect-electric/src/internal/fence.ts` |
| Default waits, jitter, one-minute cap on `retry-after` | `packages/effect-electric/src/SyncPolicy.ts` |
| Why the body is read first | The comment above `attempt`, and `packages/effect-electric/electric-client-offset-bug.md` |
| The run and the comparison | `trace/trace.ts`, output in `data/trace.json` |

## Commands run for `data/local_checks.json`

Node 26.15.1 and pnpm 12.30.1, on Linux x64.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile --ignore-scripts` | exit 0 |
| `npx vitest run` in `packages/effect-tanstack-db` | 30 files, 410 tests passed, 100% coverage |
| `npx vitest run test/Batch.test.ts test/BatchValidation.test.ts test/fence.test.ts test/SyncPolicy.test.ts test/ShapeSource.test.ts --coverage.enabled=false` in `packages/effect-electric` | 5 files, 75 tests passed |
| `pnpm build` | exit 0 |
| `node tools/packed-consumer.mjs artifacts` | exit 0, two tarballs |
| `python3 scripts/check-safety-audit.py` | 29 audit entries, 0 drift |

The Electric suites that need Postgres and Electric were not run.
