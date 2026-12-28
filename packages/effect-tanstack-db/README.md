# `@smthrs/effect-tanstack-db`

TanStack DB for Effect programs. A collection is a scoped service whose rows an
Effect `Schema` checks, its reads and mutations are Effects with typed errors,
and its changes and live query results are `Stream`s. The TanStack DB
collection stays available for framework bindings such as `@tanstack/react-db`,
so a view layer renders the same live queries the Effect program writes to.
`Persistence` keeps a collection's rows on the device in SQLite, `JournalCollection` projects a local shard journal with optimistic command submission, and `Outbox`
stores writes durably and sends them until they succeed or are refused, or
until the program takes one back before it is sent. `Migrations` carries both
across builds: each store declares its versions, and each build brings what an
older one stored to its own before anything reads it.

**Documentation:** [`docs/`](docs/README.md)

## Install

This release uses the TanStack patches in the [workspace setup](https://github.com/smithersai/effect-local-first/blob/main/README.md). Apply the matching patches in the consuming workspace before using persistence, incremental live queries, or the outbox.

`@smthrs/effect-tanstack-db` is not on npm yet. Run `npm view @smthrs/effect-tanstack-db version`: a version number means the first release has shipped and the dependencies below install as written. Until then, build the tarball from a checkout of this repository with `pnpm install --frozen-lockfile`, `pnpm build` and `node tools/packed-consumer.mjs artifacts`, and depend on `artifacts/smthrs-effect-tanstack-db-0.1.0.tgz` by path.

Install the library with its matching peer dependencies.

```json
{
  "dependencies": {
    "@smthrs/effect-tanstack-db": "0.1.0",
    "@tanstack/db": "0.15.1",
    "@tanstack/db-sqlite-persistence-core": "0.4.11",
    "effect": "4.1.1 || ^4.2.1"
  }
}
```

For `Outbox`, install `@tanstack/offline-transactions@1.1.3`. TypeScript also
resolves its types through the root export when checking declarations. If
you only need the types, install it as a development dependency and include
its matching workspace patch. JavaScript callers that use only collections
can omit it.

For `Persistence`, add a host persistence package such as
`@tanstack/browser-db-sqlite-persistence` 0.2.36.
The package imports no Node built-in and takes
every host capability as an argument, so it runs in a browser, a Worker, Node
and Bun.

## Quickstart

```ts
import { Collection, LiveQuery, Query } from "@smthrs/effect-tanstack-db"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

const Todo = Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean })

const program = Effect.scoped(Effect.gen(function*() {
  const todos = yield* Collection.local({ id: "todos", schema: Todo, getKey: (todo) => todo.id })
  const open = yield* LiveQuery.make((q) =>
    q.from({ todo: todos.tanstack }).where(({ todo }) => Query.eq(todo.done, false))
  )
  yield* open.preload
  yield* todos.insert({ id: "1", title: "Write the docs", done: false })
  yield* todos.update("1", (todo) => {
    todo.done = true
  })
  return yield* open.toArray
}))

console.log(await Effect.runPromise(program)) // []
```

When the scope closes, the collection and the live query are cleaned up.
The [full quickstart](https://github.com/smithersai/effect-local-first/blob/main/packages/effect-tanstack-db/examples/quickstart.ts)
runs from this package's directory in a repository checkout with
`node examples/quickstart.ts`.

## Tracing device operations

For a read that returns private rows, use `read.pipe(Telemetry.withSpan("device.read"))`.
The caller receives the original result or failure. The tracer sees the outcome
without the payload. Keep span attributes, nested spans and logs free of row data.
See [the tracing contract](docs/api.md#telemetrywithspan) and
[public collection labels](docs/api.md#collectiontelemetrykinds).

## Learn more

- [Overview](docs/README.md): what the package guarantees, and how it fits a
  sync adapter.
- [API reference](docs/api.md): every export, `Persistence`, `Outbox` and
  `Migrations` included.
- [Migrations](docs/migrations.md): declaring each store's versions, bringing
  a device forward on every deploy, and the lock that fails a test on a schema
  change without a version.
- [Frameworks](docs/frameworks.md): rendering live queries with React or
  another binding.
