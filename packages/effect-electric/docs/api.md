---
title: "API reference"
description: "Every export of @smthrs/effect-electric: the ElectricCollection, ShapeSource, SyncPolicy and ShapeProxy namespaces, their models, constructors and errors."
---

The package root exports four namespaces and nothing else:

```ts
import { ElectricCollection, ShapeProxy, ShapeSource, SyncPolicy } from "@smthrs/effect-electric"
```

## `ElectricCollection`

### `ElectricCollection.make`

```ts
function make<A extends Row<unknown>, E = never, R = never>(
  options: Options<A, E, R> & { readonly persist: Collection.Persist }
): Effect.Effect<ElectricCollection<A>, never, Scope.Scope | R | Persistence.Persistence>
function make<A extends Row<unknown>, E = never, R = never>(
  options: Options<A, E, R> & { readonly persist?: undefined }
): Effect.Effect<ElectricCollection<A>, never, Scope.Scope | R>
```

A collection synced from an Electric shape, cleaned up when the scope closes.

- Every synced row is decoded by `schema`, column by column, because Electric
  sends an update's changed columns only. A row with a column that doesn't
  decode stops the shape (`Stopped`, with no status).
- Its mutation handlers and its shape requests run with
  `Effect.runPromiseWith` and the services of the fiber that runs `make`, so
  they share its logger, tracer, metrics and `HttpClient`. `R` is what the
  handlers need. They stop when the scope closes.
- Every shape request goes through the `ShapeSource` service in the context
  of the fiber that ran `make`: Electric through `fetch` unless a program
  provides another source.
- A request that fails on the network, or with a 5xx or 429, waits on `retry`
  and is sent again. See [The sync policy](sync-policy.md).
- A 2xx batch of the shape's log (every response but progressive mode's
  subset snapshots) is read in full before Electric sees it, because Electric
  takes a response's offset before it reads the body. One that breaks off failed on
  the network. One that ends but isn't a whole batch (cut short, empty, or
  not Electric's), or that lacks Electric's headers, stops the shape, with no
  status, before Electric takes its offset, so `reconnect` sends the same
  request again and no row is skipped.
- A row the schema refuses stops the shape too, with no status, after Electric
  took its batch's offset. `reconnect` then ends the shape's session and starts
  one from the last batch the collection committed, so the batch is asked for
  again: its rows arrive once they all decode, and until then it stops the
  shape again.
- Each request records one `electric.shape.request` span.

  | Attribute                   | Value                                |
  | --------------------------- | ------------------------------------ |
  | `electric.collection`       | Registered public kind or `unknown`. |
  | `electric.shape.live`       | Whether this is a live request.      |
  | `electric.shape.phase`      | `first`, `catch-up` or `live`.       |
  | `http.response.status_code` | HTTP response status.                |
  | `electric.shape.bytes`      | Bytes read from the batch.           |
  | `electric.shape.complete`   | Whether the body was a whole batch.  |
  | `electric.shape.rows`       | Rows changed by a whole batch.       |

  Request and `electric.shape.evict` spans use the same public collection kind.
  They omit collection ids, query values, handles, offsets and row content.
  The tracer receives the outcome without the HTTP response or original failure
  payload. The sync policy and Electric still receive their usual results.
  Update dashboards that used cursor attributes to group by phase and check
  `complete` for malformed batches.
- With `persist`, the collection keeps its rows and Electric's resume state
  (the shape's handle and offset) on the device through
  `@smthrs/effect-tanstack-db`'s `Persistence`. The next program restores the
  rows before the network answers (`restored`), and its first shape request
  resumes from the stored handle and offset instead of the start. A new
  `schemaVersion` drops the rows kept under the old one and syncs from the
  start. Synced rows are stored a moment after they show, so a program closed
  at once may sync them again next time. With `Persistence`'s `lock`, one of
  the programs sharing the database stores the shape's rows and every other
  one watches (`Collection.make`): a watcher's rows come from the database, so
  its `awaitTxId` and `awaitMatch`, which follow its own stream, can answer
  before the row shows there. Wait for a row with `awaitRow` instead.
- `evict` is for a reader who may no longer read the shape, such as one whose
  role was taken away: every row the collection holds goes from memory and
  from the device in one sync transaction, which also stores Electric's
  `reset` resume state. Electric's sync session ends, its requests aborted,
  and a batch it was still applying never lands; a new session syncs the
  shape from the start (`offset=-1`) once its `ShapeSource` answers: a
  `ShapeSource.gated` source keeps the reader's requests waiting until they
  may read again. The next collection made over the same id restores nothing.
  A watcher's rows go once the program storing them evicts too.

### `ElectricCollection.Options<A, E, R>`

```ts
interface Options<A extends object, E, R> {
  readonly id: string
  readonly schema: RowSchema<A>
  readonly getKey: (row: A) => Key
  readonly shape: Pick<ShapeStreamOptions, "url" | "params" | "headers" | "columnMapper" | "parser">
  readonly syncMode?: "eager" | "progressive"
  readonly persist?: Collection.Persist
  readonly retry?: Schedule.Schedule<unknown, ShapeSource.RequestFailed>
  readonly onValidatedResponse?: (response: Response) => Effect.Effect<void>
  readonly onInsert?: (params: Persist<A>) => Effect.Effect<void, E, R>
  readonly onUpdate?: (params: Persist<A>) => Effect.Effect<void, E, R>
  readonly onDelete?: (params: Persist<A>) => Effect.Effect<void, E, R>
}
```

| Option                 | Is                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | The collection's id.                                                                                                                                                                                                                                                                                                                                       |
| `schema`               | The rows' `RowSchema`.                                                                                                                                                                                                                                                                                                                                     |
| `getKey`               | A row's key.                                                                                                                                                                                                                                                                                                                                               |
| `shape`                | Where the shape is and how its rows are read: Electric's own `url`, `params`, `headers`, `columnMapper` and `parser`. Its retry and error options belong to this package.                                                                                                                                                                                  |
| `syncMode`             | `eager` (the default): the whole shape before the collection is ready. `progressive`: what queries ask for first, then the whole shape. Either way the collection holds every row of the shape, so a device can read all of it without the network. Progressive sync sends subset requests and needs a direct Electric URL; use `eager` with `ShapeProxy`. |
| `persist`              | `{ schemaVersion }`: keep the rows and Electric's resume state on the device through `Persistence`, which the collection then needs.                                                                                                                                                                                                                       |
| `retry`                | The sync policy. Defaults to `SyncPolicy.defaultPolicy`.                                                                                                                                                                                                                                                                                                   |
| `onValidatedResponse`  | Receives the original `Response` once a 2xx batch passes wire checks (before Electric applies it).                                                                                                                                                                                                                                                         |
| `onInsert`             | Persists optimistic inserts. It must not succeed until Electric has delivered them (`awaitTxId` or `awaitMatch`); failing rolls them back.                                                                                                                                                                                                                 |
| `onUpdate`, `onDelete` | The same, for updates and deletes.                                                                                                                                                                                                                                                                                                                         |

### `ElectricCollection.ElectricCollection<A>`

```ts
interface ElectricCollection<A extends object>
  extends Collection.Collection<A, Key, ElectricCollectionUtils<Row<unknown>>>
{
  readonly sync: Stream.Stream<SyncEvent>
  readonly applied: Stream.Stream<void>
  readonly currentApplied: Effect.Effect<void>
  readonly reconnect: Effect.Effect<void>
  readonly evict: Effect.Effect<void>
  readonly awaitTxId: (txid: number, timeout: Duration.Input) => Effect.Effect<void, AwaitTimeout | SyncFailed>
  readonly awaitMatch: (
    match: (change: Delivered<A>) => boolean,
    timeout: Duration.Input
  ) => Effect.Effect<void, AwaitTimeout | SyncFailed>
}
```

Everything a `Collection` from `@smthrs/effect-tanstack-db` has, `restored`
included, and:

| Field            | Does                                                                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sync`           | The shape's sync status: each request's outcome, and the shape stopping. A stream started late begins with the latest event.                                                  |
| `applied`        | Installed sync transactions whose resume cursor matches the latest accepted response, after schema decoding; no replay.                                                       |
| `currentApplied` | Waits for the latest accepted response's rows and resume cursor to be installed, including an empty batch. A late caller also observes an already installed current response. |
| `reconnect`      | Sends every request waiting out the policy now, and restarts a stopped shape where it stopped.                                                                                |
| `evict`          | Drops every row, in memory and, with `persist`, on the device, resets the stored resume state, and syncs the shape again from the start. Span `electric.shape.evict`.         |
| `awaitTxId`      | Waits until Electric delivers Postgres transaction `txid` and TanStack DB has applied it.                                                                                     |
| `awaitMatch`     | Waits until Electric delivers a change `match` accepts and TanStack DB has applied it. A change already applied and still among the collection's recent messages counts.      |

Both waits fail with `AwaitTimeout` after `timeout`, and with `SyncFailed` when
the wait ends any other way, such as the collection being cleaned up.
Both support `Duration.infinity`. For waits longer than 2,147,483,647
milliseconds, the adapter waits in successive intervals until delivery,
cleanup or the end of the requested duration.

`applied` follows actual collection installation, including a persisted watcher's
coordinator receipts and empty snapshots. A watcher's successful network batch
alone cannot report recovery while its writer is stalled. A reset or a receipt
for an older cursor after a failed request cannot report recovery either.
Installation and successful source decoding may arrive in either order; both
are required before recovery is reported.
Each accepted response emits at most once, even if its cursor is installed again.
`currentApplied` remains pending through failed or stopped requests and is
interruptible; a caller also reads `sync` to handle a terminal refusal.

### `ElectricCollection.SyncEvent`

```ts
type SyncEvent =
  | { readonly _tag: "Sent" }
  | { readonly _tag: "Succeeded" }
  | { readonly _tag: "Failed"; readonly status?: number }
  | { readonly _tag: "Stopped"; readonly error: SyncFailed }
```

| Event       | When                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Sent`      | A shape request went out.                                                                                                      |
| `Succeeded` | It was answered with a 2xx and a whole batch.                                                                                  |
| `Failed`    | It failed on the network (no `status`), its body breaking off included, or with a 5xx or 429, and waits on the policy.         |
| `Stopped`   | Electric gave up on the shape: a 4xx, a response it couldn't read or decode, or a policy that ended. It waits for `reconnect`. |

A request Electric aborts, and a 4xx or a batch that isn't whole before
`Stopped`, report neither `Succeeded` nor `Failed`.

### Sync metrics and warnings

The following counters work even when nobody reads `sync`. Each carries
`collection`, which defaults to `unknown`. To group logs, counters and spans
by public kind, import `Collection` from `@smthrs/effect-tanstack-db` and apply
`Effect.provideService(Collection.TelemetryKinds, ["notes"])` when creating
the collection. This selects `notes` for `notes:opaque-id`. Use only a small
static list of lowercase ASCII words joined by hyphens, with at most 32
characters per kind. Unregistered and unqualified ids report `unknown`.

- `ElectricCollection.requestFailures` (`electric_shape_request_failures`)
  counts each `Failed` attempt. Its `status` is the HTTP code or `network`
  for a network failure, including a broken response body.
- `ElectricCollection.requestRecoveries` (`electric_shape_request_recoveries`)
  counts a request once when the same request succeeds after retries. Two
  failed attempts followed by a complete response add two failures and one
  recovery. Concurrent subset requests count independently. A new session
  after a stop starts a new request. Use `applied` to confirm installation
  because decoding can still fail after a transport recovery.
- `ElectricCollection.stops` (`electric_shape_stops`) counts each `Stopped`
  with the HTTP `status` or `none`. Exhausting the retry policy counts both
  the last failed attempt and the stop. A direct 403 counts only a stop.

Invalid HTTP status labels from custom sources are grouped as `other`.
If you also use `FetchFailures`, the same network failure can appear in
both sets of metrics. Avoid summing them.

A stop also emits the Warn log `electric.shape.stopped` with `collection`,
`status` and a fixed `error` category (`FetchError`, `RequestFailed`,
`Unreadable`, `SchemaError` or `Error`). Parser-supplied names, tags and
messages stay out of this warning. Treat the original cause on
`Stopped.error` as sensitive.

### `ElectricCollection.Delivered<A>`

```ts
interface Delivered<A> {
  readonly operation: "insert" | "update" | "delete"
  readonly value: Partial<A>
}
```

One change as `awaitMatch` sees it. An update carries only the columns that
changed, so `value` is partial.

### `ElectricCollection.Persist<A>`

```ts
interface Persist<A extends object> {
  readonly rows: ReadonlyArray<A>
  readonly collection: ElectricCollection<A>
}
```

What a mutation handler receives: the new rows for an insert or update, the
deleted rows for a delete, and the collection, to await the write with.

### `ElectricCollection.RowSchema<A>`

```ts
type RowSchema<A> = Collection.RowSchema<A> & { readonly fields: Schema.Struct.Fields }
```

A `Schema.Struct` that checks rows without transforming them.

### `ElectricCollection.statusOf`

```ts
const statusOf: (failure: unknown) => Option.Option<number>
```

The HTTP status Electric or a proxy answered, if a failure carries one: an
Electric `FetchError`, or a `SyncFailed` with a status, anywhere in its `cause`
chain, within its first 8 levels. Use it on a `LoadFailed` from a collection or live
query over the shape.

### `ElectricCollection.snakeCamelMapper`

Electric's mapper between `snake_case` columns and `camelCase` fields,
re-exported as it is. It is pure configuration for `shape.columnMapper`:

```ts
shape: { url, columnMapper: ElectricCollection.snakeCamelMapper() }
```

### `ElectricCollection.Key`

```ts
type Key = string | number
```

### Errors

| Error          | Fields                              | When                                                                                                                                                                                                                                          |
| -------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SyncFailed`   | `cause: unknown`, `status?: number` | Electric stopped the shape, or a wait ended because it did. `status` is the 4xx, or the 5xx or 429 a policy gave up on; without one, the request failed on the network after the policy gave up, or the response couldn't be read or decoded. |
| `AwaitTimeout` | none                                | Electric didn't deliver what `awaitTxId` or `awaitMatch` waited for in time.                                                                                                                                                                  |

## `ShapeSource`

The service an Electric collection sends its shape requests through: the
source of its shape stream. Without a layer it is `fetchSource`.

```ts
interface Source {
  readonly cacheNamespace?: string | undefined
  readonly request: (url: string, init: RequestInit) => Effect.Effect<Response, RequestFailed>
}
const ShapeSource: Context.Reference<Source>
const fetchSource: Source
class RequestFailed extends Data.TaggedError("RequestFailed")<{
  readonly status?: number
  readonly retryAfterMs?: number
}> {}
```

| Export          | Is                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ShapeSource`   | The service, a `Context.Reference` whose default is `fetchSource`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `fetchSource`   | The real source: each request sent with the `fetch` in Effect's `FetchHttpClient.Fetch`, the global one unless a program provides one, with `cache: "no-store"`, so the HTTP cache never answers or keeps a shape request. A live request (a long poll) is sent with `priority: "low"`, so on a page whose shapes hold all six of a browser's HTTP/1.1 connections to an origin, its other requests take the next free connection instead of queueing behind the long polls. |
| `RequestFailed` | A shape request failed on the network (no `status`) or with a 5xx or 429, with its `retry-after` as `retryAfterMs`. The sync policy is stepped with it.                                                                                                                                                                                                                                                                                                                      |

### Opening a shape on demand: `gated`

```ts
const gated: (source: Source, open: Stream.Stream<boolean>) => Source
```

`gated` is `source` with each request (the first, a live one, a reconnect)
waiting until `open`'s latest value is `true`. While it waits nothing reaches
the network and the collection stays loading; it never reads as empty. A
request already sent runs to its end, and the next one waits again. Give it a
stream that starts with its current value, such as a `SubscriptionRef`'s
`changes` or a live query's rows: open while someone is signed in, or while a
view shows the shape's rows. A stream that ends without `true` leaves requests
waiting until the collection closes.

```ts
const runs = Effect.gen(function*() {
  const signedIn = SubscriptionRef.changes(session).pipe(Stream.map((session) => session.signedIn))
  const source = ShapeSource.gated(yield* ShapeSource.ShapeSource, signedIn)
  return yield* ElectricCollection.make(options).pipe(Effect.provideService(ShapeSource.ShapeSource, source))
})
```

`fetchSource` combines the caller's abort signal with Effect interruption.
Interruption before headers cancels the request; the caller's signal remains
connected after headers, so closing a collection during a body read cancels
that read and releases its connection. A missing or `null` caller signal uses
Effect interruption alone.

### Testing unhappy paths: `layerFaulty` and `Faults`

```ts
type Requests = "all" | "live"
interface Switches {
  readonly down: (requests?: Requests) => Effect.Effect<void>
  readonly refuse: (status?: number, requests?: Requests) => Effect.Effect<void>
  readonly stall: (requests?: Requests) => Effect.Effect<void>
  readonly corrupt: (requests?: Requests) => Effect.Effect<void>
  readonly cut: (bytes: number, requests?: Requests) => Effect.Effect<void>
  readonly drop: (bytes: number, requests?: Requests) => Effect.Effect<void>
  readonly heal: Effect.Effect<void>
  readonly sent: Effect.Effect<ReadonlyArray<URL>>
}
class Faults extends Context.Service<Faults, Switches>()(...) {}
const layerFaulty: (start?: (switches: Switches) => Effect.Effect<void>) => Layer.Layer<Faults | ...>
```

`layerFaulty` is the test implementation of `ShapeSource`: the source in place
when the layer is built, behind switches. Healthy, it is that source unchanged.
Test what a program does when sync fails by providing it, and keep every
happy-path test on the real source. Nothing intercepts a request: the
collection asks the faulty source, as it asks the real one.

| Switch    | Effect                                                                                       |
| --------- | -------------------------------------------------------------------------------------------- |
| `down`    | Requests fail on the network and never reach Electric, as when a device is offline.          |
| `refuse`  | Requests are answered with `status` (default 400) and never reach Electric, as by a gateway. |
| `stall`   | Responses that arrive from Electric, a long poll's included, are held until `heal`.          |
| `corrupt` | Responses come back with Electric's status and headers and a body cut short.                 |
| `cut`     | Responses keep Electric's status and headers; the body ends after its first `bytes` bytes.   |
| `drop`    | Responses keep Electric's status and headers; reading the body fails after `bytes` bytes.    |
| `heal`    | Back to the real source; held responses go through.                                          |
| `sent`    | Every request's URL, in order.                                                               |

`requests` narrows a fault to live requests: the long polls that follow the
shape. A negative `bytes` counts back from the body's end, so `cut(-1)` drops
only the closing `]`.
`down` and `refuse` act when a request starts; `stall`, `corrupt`, `cut` and
`drop` when its response arrives. `start` throws switches before anything uses the source, for
a program that must open with sync already failing.

```ts
const program = Effect.gen(function*() {
  const faults = yield* ShapeSource.Faults
  const todos = yield* ElectricCollection.make({ id: "todos", schema: Todo, getKey: (todo) => todo.id, shape })
  yield* faults.down()
  // ... the program's offline behavior ...
  yield* faults.heal
}).pipe(Effect.provide(ShapeSource.layerFaulty()))
```

## `SyncPolicy`

```ts
interface Backoff {
  readonly initial: Duration.Input
  readonly max: Duration.Input
}

const backoff: (options: Backoff) => Schedule.Schedule<Duration.Duration>
const defaultPolicy: Schedule.Schedule<Duration.Duration>
const MAX_RETRY_AFTER_MS: number
const retryAfterMs: (header: string | null | undefined, nowMs: number) => number | undefined
const respectingRetryAfter: <Out, E, R>(
  policy: Schedule.Schedule<Out, RequestFailed, E, R>
) => Schedule.Schedule<Out, RequestFailed, E, R>
```

`retryAfterMs` reads a `retry-after` header (delay seconds or an HTTP date) in
milliseconds, at most `MAX_RETRY_AFTER_MS` (1 minute), or `undefined` when it
is absent or malformed. `respectingRetryAfter` waits at least each failure's
`retryAfterMs`; every collection applies it to its `retry`.

`backoff` waits `initial`, doubling after each failure in a row up to `max`,
forever, each wait jittered to between 80% and 120% of its delay.
`defaultPolicy` is `backoff({ initial: "1 second", max: "10 seconds" })`. See
[The sync policy](sync-policy.md).

## `ShapeProxy`

```ts
const make: <R = never>(
  options: Options<R>
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | HttpClient.HttpClient | R
>

const config: (options?: { readonly url?: string }) => Config.Config<Connection>

const defaultMetric: Metric.Counter<number>
const responses: Metric.Counter<number>
const defaultMaxGuardedBodyBytes: number

class Upstream extends Context.Service<Upstream, HttpClient.HttpClient>()(
  "@smthrs/effect-electric/ShapeProxy/Upstream"
) {}

class Refused extends Data.TaggedError("Refused")<{
  readonly status: 401 | 403 | 503
  readonly upstream?: "database" | "access"
  readonly retryAfter?: number
}> {}
```

| Model        | Fields                                                                                                                                                                                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Connection` | `url: string`, `secret?: Redacted<string>`, `secretAs?: SecretAs`, `sourceId?: string`                                                                                                                                                                                                               |
| `SecretAs`   | `"parameter"` (Electric's `secret` query parameter; the default) or `"bearer"` (`authorization: Bearer <secret>`, for a gateway in front of Electric)                                                                                                                                                |
| `Shape`      | `table: string`, `where?: string`, `params?: Readonly<Record<string, string>>`, `columns?: ReadonlyArray<string>` (the only columns sent; every column when omitted)                                                                                                                                 |
| `Cache`      | `"no-store"` (every response `private, no-store`; the default) or `"public"` (Electric's caching headers pass through, unless `rowAccess` is set)                                                                                                                                                    |
| `Options<R>` | everything in `Connection`, and `shape: Shape \| Effect<Shape, Refused, R>`, `rowAccess?: { keyColumns, allows, retryIfDenied?, validate? }`, `cache?: Cache`, `maxGuardedBodyBytes?: number` (16 MiB, `defaultMaxGuardedBodyBytes`, unless set), `name?: string`, `metric?: Metric.Counter<number>` |

`make` serves one shape, fixed or decided per request, and answers a
`Refused` with its status; `config` reads `ELECTRIC_URL`, `ELECTRIC_SECRET`,
`ELECTRIC_SECRET_AS` and `ELECTRIC_SOURCE_ID`; `defaultMetric` is the `electric_shape_requests` counter
`make` updates when `metric` is omitted; `Upstream` is the `HttpClient`
`make` calls Electric with in place of the request's own, when the host
provides one. `make` sends Electric one canonical URL per request, its
parameters sorted by name. See
[Proxy shapes through your server](shape-proxy.md).
