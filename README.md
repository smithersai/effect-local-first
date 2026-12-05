# Effect local-first

[Effect TanStack DB](packages/effect-tanstack-db/README.md) supplies schema-checked collections, journal projections, persisted queries, migrations and an outbox. [Effect Electric](packages/effect-electric/README.md) syncs those collections with PostgreSQL.

Run `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm lint`, `pnpm circular`, `pnpm build`, and `pnpm test`. Electric integration tests use Docker or the PostgreSQL and Electric endpoints set by `DATABASE_URL` and `ELECTRIC_URL`.

The TanStack patches under patches/ implement incremental query publication, pending transaction recovery, and SQLite batching. Consuming pnpm workspaces must copy the matching patch files and patchedDependencies entries into their own root.

## Release

The manual [release workflow](.github/workflows/release.yml) verifies the source, installs the packed output in a clean consumer, and publishes that same tarball. Configure the npm GitHub Actions trusted publisher for this repository with workflow filename `release.yml` and environment `npm-publish`. Publish TanStack DB before Electric at a new dependency version.
