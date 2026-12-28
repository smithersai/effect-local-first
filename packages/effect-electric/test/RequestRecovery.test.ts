import { Effect, Fiber, Latch, Logger, Metric, References, Schedule, Schema, Stream } from "effect"
import { expect, test } from "vitest"
import { ElectricCollection, ShapeSource } from "../src/index.ts"

const good = (batch: Array<unknown> = []) =>
  Response.json([...batch, { headers: { control: "up-to-date" } }], {
    headers: {
      "electric-handle": "private-handle",
      "electric-offset": "1_0",
      "electric-schema": JSON.stringify({ id: { type: "text" } })
    }
  })

// Drive the real client through a finite script. Any following long poll waits for scope cleanup.
const run = (
  replies: Array<Response | ShapeSource.RequestFailed>,
  until: "ready" | "stopped" = "ready",
  parse: (value: string) => string = (value) => value
) => {
  const warnings: Array<unknown> = []
  const logger = Logger.make(({ fiber, message }) => {
    if (Array.isArray(message) && message[0] === "electric.shape.stopped") {
      warnings.push(fiber.getRef(References.CurrentLogAnnotations))
    }
  })
  return Effect.runPromise(
    Effect.gen(function*() {
      const attempts: Array<string | null> = []
      const events: Array<ElectricCollection.SyncEvent> = []
      yield* Effect.scoped(Effect.gen(function*() {
        const polling = yield* Latch.make()
        const source: ShapeSource.Source = {
          request: (url) =>
            Effect.suspend(() => {
              const answer = replies.shift()
              if (answer === undefined) return Effect.andThen(polling.open, Effect.never)
              attempts.push(new URL(url).searchParams.get("offset"))
              return answer instanceof Response ? Effect.succeed(answer) : Effect.fail(answer)
            })
        }
        const notes = yield* ElectricCollection.make({
          id: `notes:private-${crypto.randomUUID()}`,
          schema: Schema.Struct({ id: Schema.String }),
          getKey: (row) => row.id,
          shape: { url: "https://private.test/v1/shape", params: { table: "notes" }, parser: { text: parse } },
          retry: Schedule.recurs(replies.length - 1)
        }).pipe(Effect.provideService(ShapeSource.ShapeSource, source))
        if (until === "ready") {
          yield* notes.preload
          yield* polling.await
        } else {
          const stopped = yield* notes.sync.pipe(
            Stream.takeUntil((event) => event._tag === "Stopped"),
            Stream.runForEach((event) => Effect.sync(() => events.push(event))),
            Effect.forkScoped({ startImmediately: true })
          )
          yield* notes.preload.pipe(Effect.ignore, Effect.forkScoped)
          yield* Fiber.join(stopped)
        }
      }))
      const metrics = (yield* Metric.snapshot).flatMap((metric) =>
        metric.type === "Counter" && metric.id.startsWith("electric_shape_")
          ? [[metric.id, metric.attributes, metric.state.count]]
          : []
      )
      return { attempts, events, metrics, warnings }
    }).pipe(Effect.provideService(Metric.MetricRegistry, new Map()), Effect.provide(Logger.layer([logger])))
  )
}

test("a stalled 503 body cannot delay Failed, retry or recovery, even if cancellation never settles", async () => {
  let reads = 0
  let cancellations = 0
  const body = new ReadableStream<Uint8Array>({
    pull() {
      reads++
    },
    cancel() {
      cancellations++
      return new Promise<void>(() => {})
    }
  }, { highWaterMark: 0 })
  const result = await run([new Response(body, { status: 503 }), good()])
  expect(reads).toBe(0)
  expect(cancellations).toBe(1)
  expect(result.attempts).toEqual(["-1", "-1"])
  expect(result.metrics).toEqual([
    ["electric_shape_request_failures", { collection: "notes", status: "503" }, 1],
    ["electric_shape_request_recoveries", { collection: "notes" }, 1]
  ])
})

test("rejected, locked, closed and absent bodies preserve the HTTP failure through policy exhaustion", async () => {
  const rejected = new ReadableStream({ cancel: () => Promise.reject(new Error("private reply")) })
  const closed = new ReadableStream({ start: (controller) => controller.close() })
  const locked = new Response(new ReadableStream(), { status: 429 })
  const reader = locked.body!.getReader()
  try {
    const result = await run([
      new Response(rejected, { status: 429 }),
      locked,
      new Response(closed, { status: 429 }),
      new Response(null, { status: 429 })
    ], "stopped")
    expect(result.events.map((event) => event._tag === "Failed" ? event.status : event._tag)).toEqual([
      "Sent",
      429,
      "Sent",
      429,
      "Sent",
      429,
      "Sent",
      429,
      "Stopped"
    ])
    expect(result.warnings).toEqual([{ collection: "notes", status: "429", error: "FetchError" }])
    expect(result.metrics).toEqual([
      ["electric_shape_request_failures", { collection: "notes", status: "429" }, 4],
      ["electric_shape_stops", { collection: "notes", status: "429" }, 1]
    ])
  } finally {
    reader.releaseLock()
  }
})

test("a network failure and a broken successful body count twice and recover once without a subscriber", async () => {
  const dropped = new ReadableStream({ pull: (controller) => controller.error(new Error("private row")) })
  const result = await run([new ShapeSource.RequestFailed({}), new Response(dropped), good()])
  expect(result.metrics).toEqual([
    ["electric_shape_request_failures", { collection: "notes", status: "network" }, 2],
    ["electric_shape_request_recoveries", { collection: "notes" }, 1]
  ])
})

test("a normal first load and interrupted long poll report neither failure nor recovery", async () => {
  expect((await run([good()])).metrics).toEqual([])
})

test("custom sources cannot turn invalid statuses into unbounded labels", async () => {
  const invalid = [123.5, 42, 1000].map((status) => new ShapeSource.RequestFailed({ status }))
  const result = await run([...invalid, good()])
  expect(result.metrics).toEqual([
    ["electric_shape_request_failures", { collection: "notes", status: "other" }, 3],
    ["electric_shape_request_recoveries", { collection: "notes" }, 1]
  ])
})

test("a retry ending in a refusal or an unreadable batch never counts as recovery", async () => {
  for (const response of [new Response(null, { status: 403 }), new Response("[")]) {
    const result = await run([new ShapeSource.RequestFailed({}), response], "stopped")
    expect(result.metrics.map(([id]) => id)).toEqual(["electric_shape_request_failures", "electric_shape_stops"])
  }
})

test("a parser's custom name and tag remain on the event and cannot enter the stop warning", async () => {
  const failure = Object.assign(new Error("private message"), { name: "PrivateName", _tag: "PrivateTag" })
  const change = { key: "a", value: { id: "private row" }, headers: { operation: "insert" } }
  const result = await run([new ShapeSource.RequestFailed({}), good([change])], "stopped", () => {
    throw failure
  })
  // The wire request succeeded before parsing failed. Recovery cannot attest to installation.
  expect(result.metrics.map(([id]) => id)).toEqual([
    "electric_shape_request_failures",
    "electric_shape_request_recoveries",
    "electric_shape_stops"
  ])
  expect(result.events.at(-1)).toMatchObject({ _tag: "Stopped", error: { cause: failure } })
  expect(result.warnings).toEqual([{ collection: "notes", status: "none", error: "Error" }])
})

test("stop warnings distinguish exhausted network attempts, unreadable batches and rejected rows", async () => {
  const change = { key: "a", value: { id: null }, headers: { operation: "insert" } }
  for (
    const [reply, error] of [
      [new ShapeSource.RequestFailed({}), "RequestFailed"],
      [new Response("["), "Unreadable"],
      [good([change]), "SchemaError"]
    ] as const
  ) {
    const result = await run([reply], "stopped")
    expect(result.warnings).toEqual([{ collection: "notes", status: "none", error }])
  }
})
