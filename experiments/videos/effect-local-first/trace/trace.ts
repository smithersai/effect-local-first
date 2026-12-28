/**
 * Follows shape requests through the real `ElectricCollection` and records what happens.
 *
 * The collection, retry policy, batch check, fence and TanStack DB are the project's own code. The server is NOT
 * Electric: it is a stand-in on 127.0.0.1 that speaks just enough of the shape log (handle, offset, schema and cursor
 * headers) to script one 503, one cut-short 200 and one good 200 for the same long poll.
 *
 * Usage, from a checkout after `pnpm install --frozen-lockfile`:
 *   node experiments/videos/effect-local-first/trace/trace.ts [output.json]
 */
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { pathToFileURL } from "node:url"
import { findPackageJSON } from "node:module"
import { dirname, join } from "node:path"

const electricPackage = new URL("../../../../packages/effect-electric/src/index.ts", import.meta.url)
const { ElectricCollection } = await import(electricPackage.href)
// The bundle sits outside the workspace packages, so `effect` is found from the package that depends on it.
const effectRoot = dirname(findPackageJSON("effect", electricPackage)!)
const effectExports = JSON.parse(readFileSync(join(effectRoot, "package.json"), "utf8")).exports["."]
const entry = typeof effectExports === "string" ? effectExports : effectExports.import ?? effectExports.default
const { Effect, Fiber, Schema, Stream, Tracer } = await import(
  pathToFileURL(join(effectRoot, typeof entry === "string" ? entry : entry.default)).href
)

type Entry = { readonly ms: number; readonly lane: string; readonly name: string; readonly detail: string }
const start = performance.now()
const log: Array<Entry> = []
const note = (lane: string, name: string, detail = "") =>
  void log.push({ ms: Math.round((performance.now() - start) * 10) / 10, lane, name, detail })

// --- the stand-in server -------------------------------------------------------------------------------------------
const insert = (id: string, title: string) => ({
  key: `"public"."todos"/"${id}"`,
  value: { id, title, done: false },
  headers: { operation: "insert" }
})
const upToDate = { headers: { control: "up-to-date" } }
const HANDLE = "stub-1"
const schemaHeader = JSON.stringify({
  id: { type: "text", pk_index: 0 },
  title: { type: "text" },
  done: { type: "bool" }
})

/** One stand-in per client: a cold read, then a 503, a cut-short batch, and the same batch whole. */
const standIn = async (record: (name: string, detail: string) => void) => {
  let polls = 0
  const third = JSON.stringify([insert("3", "Tell someone"), upToDate])
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://stub")
    const live = url.searchParams.get("live") === "true"
    const offset = url.searchParams.get("offset")!
    const answer = (status: number, next: string, body: string, what: string, extra: Record<string, string> = {}) => {
      record(String(status), what)
      response.writeHead(status, {
        "content-type": "application/json",
        "electric-handle": HANDLE,
        "electric-offset": next,
        "electric-schema": schemaHeader,
        ...(live ? { "electric-cursor": String(polls) } : {}),
        ...extra
      })
      response.end(body)
    }
    record("request", `offset=${offset}${live ? " live" : ""}`)
    if (offset === "-1") {
      const cold = [insert("1", "Write the docs"), insert("2", "Ship it"), upToDate]
      return answer(200, "1_0", JSON.stringify(cold), "2 inserts")
    }
    if (offset === "1_0") {
      // Before the row exists a catch-up read has nothing new; afterwards every read from 1_0 is owed the third row.
      if (!live && polls < 2) return answer(200, "1_0", JSON.stringify([upToDate]), "0 changes")
      polls += 1
      if (polls === 1) return answer(503, "1_0", "", "retry-after: 1", { "retry-after": "1" })
      if (polls === 2) return answer(200, "2_0", third.slice(0, 40), "body cut at 40 bytes")
      return answer(200, "2_0", third, "1 insert")
    }
    // From 2_0 nothing is new: a catch-up read says so, and a long poll waits until its client goes away.
    if (!live) return answer(200, "2_0", JSON.stringify([upToDate]), "0 changes")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/shape`,
    close: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}
const observed = await standIn((name, detail) => note("server", name, detail))

// --- the program under observation -----------------------------------------------------------------------------------
const Todo = Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean })
const spans: Array<Record<string, unknown>> = []
const tracer = Tracer.make({
  span: (options: any) => {
    const span = new Tracer.NativeSpan(options)
    const end = span.end.bind(span)
    span.end = (time: bigint, exit: unknown) => {
      end(time, exit as never)
      if (span.name === "electric.shape.request") spans.push(Object.fromEntries(span.attributes))
    }
    return span
  }
})

const program = Effect.scoped(Effect.gen(function*() {
  const todos = yield* ElectricCollection.make({
    id: "todos",
    schema: Todo,
    getKey: (todo: { id: string }) => todo.id,
    shape: { url: observed.url, params: { table: "todos" } }
  })
  yield* todos.sync.pipe(
    Stream.runForEach((event: any) =>
      Effect.sync(() => note("sync", event._tag, event.status === undefined ? "" : String(event.status)))
    ),
    Effect.forkScoped({ startImmediately: true })
  )
  const titles = Effect.map(todos.toArray, (rows: ReadonlyArray<{ title: string }>) => rows.map((r) => r.title).sort())
  const stopped = yield* todos.sync.pipe(
    Stream.filter((event: any) => event._tag === "Stopped"),
    Stream.runHead,
    Effect.forkScoped({ startImmediately: true })
  )
  yield* todos.preload
  const first = yield* titles
  note("rows", String(first.length), "after preload")
  yield* Fiber.join(stopped)
  const held = yield* titles
  note("rows", String(held.length), "while stopped")
  // A pause a person would take before pressing "reconnect"; the shape does not restart by itself.
  yield* Effect.sleep("600 millis")
  const arrived = yield* todos.awaitRow((row: { id: string }) => row.id === "3", "10 seconds").pipe(
    Effect.forkScoped({ startImmediately: true })
  )
  note("app", "reconnect")
  yield* todos.reconnect
  yield* Fiber.join(arrived)
  const last = yield* titles
  note("rows", String(last.length), "after reconnect")
  return { first, held, last }
})).pipe(Effect.withTracer(tracer), Effect.timeout("20 seconds"))

const rows: any = await Effect.runPromise(program as never)
observed.close()

// --- what must be true for the video to say it ------------------------------------------------------------------------
assert.deepEqual(rows.first, ["Ship it", "Write the docs"])
assert.deepEqual(rows.held, rows.first)
assert.deepEqual(rows.last, ["Ship it", "Tell someone", "Write the docs"])
const requested = (entries: ReadonlyArray<{ readonly name: string; readonly detail: string }>) => {
  const cut = entries.findIndex((entry) => entry.detail.startsWith("body cut"))
  assert.ok(cut > 0, "the cut-short batch was served")
  return entries.slice(cut).find((entry) => entry.name === "request")!.detail
}
const server = log.filter((entry) => entry.lane === "server")
const nextOffset = requested(server)
assert.match(nextOffset, /^offset=1_0/, "the cut batch is asked for again")
assert.ok(log.some((entry) => entry.name === "Failed" && entry.detail === "503"))
assert.ok(log.some((entry) => entry.name === "Stopped"))
const refused = spans.filter((span) => span["electric.shape.complete"] === false)
assert.equal(refused.length, 1)

// --- the same faults, met by the pinned client alone ------------------------------------------------------------------
// `onError: () => ({})` is the client's documented "retry" answer; nothing from this repository is in the way.
const clientFile = join(dirname(findPackageJSON("@electric-sql/client", electricPackage)!), "package.json")
const client = JSON.parse(readFileSync(clientFile, "utf8"))
const { ShapeStream } = await import(pathToFileURL(join(dirname(clientFile), client.exports["."].import.default ?? client.exports["."].import)).href)
const bareLog: Array<{ readonly name: string; readonly detail: string }> = []
const bareServer = await standIn((name, detail) => void bareLog.push({ name, detail }))
const abort = new AbortController()
const bareRows = new Set<string>()
const stream = new ShapeStream({
  url: bareServer.url,
  params: { table: "todos" },
  signal: abort.signal,
  onError: () => ({})
})
stream.subscribe((messages: ReadonlyArray<any>) => {
  for (const message of messages) if (message.value !== undefined) bareRows.add(message.value.title)
}, () => {})
await new Promise((resolve) => setTimeout(resolve, 5_000))
abort.abort()
bareServer.close()
const bare = {
  client: `@electric-sql/client ${client.version}`,
  waitedMs: 5_000,
  nextOffset: requested(bareLog),
  rows: [...bareRows].sort(),
  log: bareLog
}

const result = { node: process.version, server: "local stand-in, not Electric", nextOffset, rows, log, spans, bare }
const text = JSON.stringify(result, null, 2) + "\n"
if (process.argv[2]) writeFileSync(process.argv[2], text)
console.log(text)
process.exit(0)
