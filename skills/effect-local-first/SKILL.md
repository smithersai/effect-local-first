---
name: effect-local-first
description: Write local-first data code in Effect v4 with @smthrs/effect-tanstack-db (TanStack DB collections, live queries, device persistence, a durable outbox and migrations as Effect services) and @smthrs/effect-electric (Postgres sync through Electric shapes). Use when an Effect program needs an in-memory or on-device collection, a live query as a Stream, typed mutation errors, or Electric sync, and when reading or changing code that imports either package.
---

# effect-local-first

Two in-process TypeScript libraries from [smithersai/effect-local-first](https://github.com/smithersai/effect-local-first):

- `@smthrs/effect-tanstack-db` wraps [TanStack DB](https://tanstack.com/db) for Effect. A collection is a scoped service, an Effect `Schema` checks every row, reads and writes are Effects with typed errors, and changes and query results are `Stream`s. It needs no server and no network.
- `@smthrs/effect-electric` builds on it and syncs a collection from Postgres through [Electric](https://electric-sql.com). It needs a Postgres database and an Electric service.

There is no MCP server and no command-line tool. Both libraries run inside your program, so an agent uses them by writing code.

## Install

Check the registry first:

```sh
npm view @smthrs/effect-tanstack-db version
```

If that prints a version, add the package and its peers at these supported versions: `effect` 4.1.1 || ^4.2.1, `@tanstack/db` 0.15.1 and `@tanstack/db-sqlite-persistence-core` 0.4.11. Add `@tanstack/offline-transactions` 1.1.3 for `Outbox` or when type-checking its declarations. Electric also needs `@electric-sql/client` 1.5.28 and `@tanstack/electric-db-collection` 0.6.2.

If it fails with `E404`, the first release has not shipped. Build the packages from a checkout instead:

```sh
pnpm install --frozen-lockfile
pnpm build
node tools/packed-consumer.mjs artifacts
```

This writes `artifacts/smthrs-effect-tanstack-db-0.1.0.tgz` and `artifacts/smthrs-effect-electric-0.1.0.tgz` after installing both in a clean consumer. Depend on a tarball by path.

When installing both tarballs, use the same override as `tools/packed-consumer.mjs` so Electric resolves the local TanStack DB build. Replace the example path with the absolute file URL of your tarball in the consumer’s `pnpm-workspace.yaml`.

```yaml
overrides:
  "@smthrs/effect-electric>@smthrs/effect-tanstack-db": "file:///absolute/path/to/artifacts/smthrs-effect-tanstack-db-0.1.0.tgz"
```

Use Node 26.4 or newer. For either installation route, copy the matching patch files from `patches/` and their `patchedDependencies` entries from `pnpm-workspace.yaml` into the consuming workspace. pnpm rejects unused patches.

- Always include `@tanstack/db` and `@tanstack/db-sqlite-persistence-core`.
- Include `@tanstack/offline-transactions` only if installed.
- Include `@tanstack/browser-db-sqlite-persistence` only if installed at 0.2.36.

## A collection, a live query and typed errors

`packages/effect-tanstack-db/examples/quickstart.ts` runs with `node examples/quickstart.ts` from the package directory. It uses no network and no file:

```ts
/**
 * The quickstart: an in-memory collection of todos checked by a schema, a live
 * query over it, typed mutations, and the query's rows as a stream.
 *
 * Run it with `node examples/quickstart.ts`.
 */
import { Collection, LiveQuery, Query } from "@smthrs/effect-tanstack-db"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"

/** A todo, as every row of the collection must be. */
export const Todo = Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean })
export type Todo = typeof Todo.Type

/**
 * Adds two todos, finishes one, and tries to add a duplicate. Returns the open
 * todos before and after, the first result the query's stream emits, and the
 * error the duplicate failed with.
 */
export const program = Effect.scoped(Effect.gen(function*() {
  const todos = yield* Collection.local({ id: "todos", schema: Todo, getKey: (todo) => todo.id })
  const open = yield* LiveQuery.make((q) =>
    q
      .from({ todo: todos.tanstack })
      .where(({ todo }) => Query.eq(todo.done, false))
      .orderBy(({ todo }) => todo.title)
      .select(({ todo }) => ({ id: todo.id, title: todo.title }))
  )
  yield* open.preload
  yield* todos.insert([
    { id: "1", title: "Write the docs", done: false },
    { id: "2", title: "Ship it", done: false }
  ])
  const before = (yield* open.toArray).map(({ title }) => title)
  yield* todos.update("1", (todo) => {
    todo.done = true
  })
  const after = (yield* open.toArray).map(({ title }) => title)
  const streamed = yield* Stream.runHead(open.rows)
  const duplicate = yield* Effect.flip(todos.insert({ id: "2", title: "Ship it again", done: false }))
  return {
    before,
    after,
    streamed: streamed._tag === "Some" ? streamed.value.map(({ title }) => title) : [],
    duplicate: `${duplicate._tag}:${duplicate.operation}`
  }
}))

if (import.meta.main) {
  console.log(await Effect.runPromise(program))
}
```

```text
{
  before: [ 'Ship it', 'Write the docs' ],
  after: [ 'Ship it' ],
  streamed: [ 'Ship it' ],
  duplicate: 'MutationRefused:insert'
}
```

## Rules for code that uses these libraries

- Create collections and live queries inside `Effect.scoped` or a `Layer`. Closing the scope cleans them up. Do not keep one in a module-level variable.
- Read and write through the Effects: `toArray`, `get`, `insert`, `update`, `delete`. Use the `tanstack` field for only two things: `from` in a live query, and a framework binding such as `@tanstack/react-db`. A mutation called on `tanstack` throws instead of failing with a typed error.
- The row schema must not transform. `Schema.NumberFromString` and similar are refused at compile time, because TanStack DB stores what a mutation passes.
- A write applies at once, before any server accepts it. `insert`, `update` and `delete` return a `Transaction`; `yield* transaction.persisted` waits for the handler and fails with `TransactionFailed` when the write rolled back.
- Call `preload` before the first `toArray` on a live query or a synced collection. A live query starts on its first read, `preload` or stream.
- `rows` streams whole results and may skip intermediate ones for a slow consumer. Use `changes()` when every change batch matters.
- Import Effect modules the way the examples do: `import * as Effect from "effect/Effect"`. These packages target Effect 4; Effect 3 code does not type-check against them.

`Query` exports `and`, `caseWhen`, `coalesce`, `eq`, `gt`, `gte`, `isNull`, `isUndefined`, `lt`, `lte`, `not` and `or`. They build query expressions and run nothing. Import anything else, such as types, from `@tanstack/db`.

## Errors

All are `Data.TaggedError`s on `Collection`, so `Effect.catchTag` narrows them.

| Error | Fields | Cause |
| --- | --- | --- |
| `MutationRefused` | `operation`, `cause` | A duplicate key, a key that is not there, a row the schema refused, or no handler for the operation. Nothing was applied. |
| `TransactionFailed` | `cause` | The mutation handler failed and the optimistic write rolled back. |
| `LoadFailed` | `cause` | A live query could not be built, or rows did not load. |

## Modules

| Module | Package | Use it for | Reference |
| --- | --- | --- | --- |
| `Collection` | `@smthrs/effect-tanstack-db` | `local` (in memory), `persisted` (on device), `make` (from a sync adapter). | `packages/effect-tanstack-db/docs/api.md` |
| `LiveQuery` | `@smthrs/effect-tanstack-db` | A query over collections: `toArray`, `rows`, `changes`, `setWindow`. | `packages/effect-tanstack-db/docs/api.md` |
| `Query` | `@smthrs/effect-tanstack-db` | Comparison and logic expressions for `where` and `select`. | `packages/effect-tanstack-db/docs/api.md` |
| `Persistence` | `@smthrs/effect-tanstack-db` | A `Layer` that keeps rows in SQLite on the device. | `packages/effect-tanstack-db/docs/api.md` |
| `Outbox` | `@smthrs/effect-tanstack-db` | Durable writes that are sent until they succeed or are refused. | `packages/effect-tanstack-db/docs/api.md` |
| `Migrations` | `@smthrs/effect-tanstack-db` | Versioned stores, and a lock that fails a test on an unversioned schema change. | `packages/effect-tanstack-db/docs/migrations.md` |
| `JournalCollection` | `@smthrs/effect-tanstack-db` | A collection projected from a local journal, with optimistic commands. | `packages/effect-tanstack-db/docs/api.md` |
| `Telemetry` | `@smthrs/effect-tanstack-db` | `withSpan` records the outcome while keeping the original result or failure with the caller. | `packages/effect-tanstack-db/docs/api.md#telemetrywithspan` |
| `ElectricCollection` | `@smthrs/effect-electric` | A collection synced from a Postgres shape, with a `sync` status stream. | `packages/effect-electric/docs/api.md` |
| `ShapeProxy` | `@smthrs/effect-electric` | A server route that serves shape requests and holds Electric's secret. | `packages/effect-electric/docs/shape-proxy.md` |
| `ShapeSource` | `@smthrs/effect-electric` | The sync service. `ShapeSource.layerFaulty()` replaces it in tests. | `packages/effect-electric/docs/api.md` |
| `SyncPolicy` | `@smthrs/effect-electric` | The retry `Schedule` for failed shape requests. | `packages/effect-electric/docs/sync-policy.md` |

## Tracing device operations

For an adapter that handles private rows, use `operation.pipe(Telemetry.withSpan("device.read"))`. The tracer receives a void success, a generic failure or defect, or an interruption. This filters only the exit of that span. Keep row values, credentials and device identifiers out of span names, attributes, links, events, nested spans and logs.

Collection and mutation labels default to `unknown`. Register a short list of public kinds with `Collection.TelemetryKinds` and public mutation names with the outbox option `telemetryNames`. Use static names such as `notes` and `save-note`. Never derive them from stored writes or tenant identifiers.

## Electric

`ElectricCollection.make` takes the same `id`, `schema` and `getKey` as a local collection, plus `shape: { url }`. Point `url` at your own server route that runs `ShapeProxy`, never at Electric directly: the proxy chooses the table and the allowed parameters and keeps Electric's secret off the device.

To test sync code without Postgres or Electric, provide `ShapeSource.layerFaulty()` and switch faults on and off. The package's own integration suite needs Docker, or `DATABASE_URL` and `ELECTRIC_URL`.

## Check your work

In a checkout of this repository, `pnpm check` type-checks, `pnpm lint` lints, and `pnpm --filter @smthrs/effect-tanstack-db test` runs the in-process suite with a 100% coverage gate. The quickstart above is `test/Examples.test.ts`, and `test/Skill.test.ts` holds this file to the code.
