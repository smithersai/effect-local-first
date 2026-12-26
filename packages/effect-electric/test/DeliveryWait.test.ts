import { TimeoutWaitingForMatchError, TimeoutWaitingForTxIdError } from "@tanstack/electric-db-collection"
import { Duration, Effect, Exit, Fiber, Queue, Schema, Scope } from "effect"
import { expect, test, vi } from "vitest"
import { ElectricCollection, ShapeSource } from "../src/index.ts"

const Note = Schema.Struct({ id: Schema.String })
const maximum = 2_147_483_647

// A real adapter and a scripted shape. The next live batch is held until the waiter starts.
const open = Effect.gen(function*() {
  const live = yield* Queue.unbounded<void>()
  let offset = 0
  const source: ShapeSource.Source = {
    request: (href) =>
      Effect.gen(function*() {
        const messages: Array<object> = []
        if (new URL(href).searchParams.get("live") === "true") {
          yield* Queue.take(live)
          messages.push({
            key: "\"notes\"/\"a\"",
            value: { id: "a" },
            headers: { operation: "insert", txids: [7] }
          })
        }
        messages.push({ headers: { control: "up-to-date" } })
        return Response.json(messages, {
          headers: {
            "electric-handle": "notes",
            "electric-offset": `${++offset}_0`,
            "electric-cursor": String(offset),
            "electric-schema": JSON.stringify({ id: { type: "text" } })
          }
        })
      })
  }
  const id = `notes-${crypto.randomUUID()}`
  const notes = yield* ElectricCollection.make<typeof Note.Type>({
    id,
    schema: Note,
    getKey: (row) => row.id,
    shape: { url: "https://electric.test/v1/shape", params: { table: id } }
  }).pipe(Effect.provideService(ShapeSource.ShapeSource, source))
  yield* notes.preload
  return { notes, live }
})

const run = <A, E>(program: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(program))

for (const method of ["awaitTxId", "awaitMatch"] as const) {
  test.each([Duration.infinity, Duration.millis(maximum + 100)])(
    `${method} waits for a later batch with a duration beyond one host timer (%s)`,
    async (timeout) => {
      await run(Effect.gen(function*() {
        const { notes, live } = yield* open
        const wait = method === "awaitTxId"
          ? notes.awaitTxId(7, timeout)
          : notes.awaitMatch(({ value }) => value.id === "a", timeout)
        const waiting = yield* Effect.forkScoped(wait)
        yield* Effect.sleep("50 millis")
        yield* Queue.offer(live, undefined)
        yield* Fiber.join(waiting).pipe(Effect.timeout("3 seconds"))
        expect((yield* notes.toArray).map((row) => row.id)).toEqual(["a"])
      }))
    }
  )
}

// Simulate elapsed adapter deadlines without waiting 25 days per interval.
test.each([maximum, maximum + 1, maximum * 2 + 25])("uses the exact finite budget of %i ms", async (timeout) => {
  await run(Effect.gen(function*() {
    const { notes } = yield* open
    const calls: Array<number> = []
    const utils = notes.tanstack.utils as { awaitTxId: (id: number, delay: number) => Promise<boolean> }
    const timer = vi.spyOn(utils, "awaitTxId").mockImplementation((id, delay) => {
      calls.push(delay)
      return Promise.reject(new TimeoutWaitingForTxIdError(id))
    })
    try {
      const failure = yield* Effect.flip(notes.awaitTxId(7, timeout))
      expect(failure._tag).toBe("AwaitTimeout")
      expect(calls.reduce((total, n) => total + n, 0)).toBe(timeout)
      expect(calls).toHaveLength(Math.ceil(timeout / maximum))
      expect(calls.every((n) => n > 0 && n <= maximum)).toBe(true)
    } finally {
      timer.mockRestore()
    }
  }))
})

test.each([Duration.infinity, Duration.millis(maximum + 1)])(
  "delivery can complete during a later interval (%s)",
  async (duration) => {
    await run(Effect.gen(function*() {
      const { notes } = yield* open
      const utils = notes.tanstack.utils as { awaitTxId: (id: number, delay: number) => Promise<boolean> }
      const timer = vi.spyOn(utils, "awaitTxId")
        .mockRejectedValueOnce(new TimeoutWaitingForTxIdError(7))
        .mockResolvedValueOnce(true)
      try {
        yield* notes.awaitTxId(7, duration)
        expect(timer.mock.calls).toEqual([[7, maximum], [7, duration === Duration.infinity ? maximum : 1]])
      } finally {
        timer.mockRestore()
      }
    }))
  }
)

test("an infinite wait stops on a sync failure without renewing the timer", async () => {
  await run(Effect.gen(function*() {
    const { notes } = yield* open
    const utils = notes.tanstack.utils as { awaitTxId: (id: number, delay: number) => Promise<boolean> }
    const cause = new Error("stream stopped")
    const timer = vi.spyOn(utils, "awaitTxId").mockRejectedValueOnce(cause)
    try {
      expect(yield* Effect.flip(notes.awaitTxId(7, Duration.infinity))).toMatchObject({ _tag: "SyncFailed", cause })
      expect(timer.mock.calls).toEqual([[7, maximum]])
    } finally {
      timer.mockRestore()
    }
  }))
})

// JavaScript callers can still pass an invalid duration. Conversion errors stay in the typed failure channel.
test.each(["awaitMatch", "awaitTxId"] as const)("%s preserves a duration conversion failure", async (method) => {
  await run(Effect.gen(function*() {
    const { notes } = yield* open
    const invalid = "not a duration" as Duration.Input
    const wait = method === "awaitMatch" ? notes.awaitMatch(() => true, invalid) : notes.awaitTxId(7, invalid)
    expect(yield* Effect.flip(wait)).toMatchObject({ _tag: "SyncFailed", cause: expect.any(Error) })
  }))
})

test.each(["awaitTxId", "awaitMatch"] as const)(
  "%s releases an infinite wait on collection cleanup",
  async (method) => {
    await run(Effect.gen(function*() {
      const scope = yield* Scope.make()
      const { notes } = yield* Scope.provide(open, scope)
      const wait = method === "awaitMatch"
        ? notes.awaitMatch(() => false, Duration.infinity)
        : notes.awaitTxId(7, Duration.infinity)
      const waiting = yield* Effect.forkScoped(Effect.flip(wait), { startImmediately: true })
      yield* Scope.close(scope, Exit.void)
      const result = yield* Fiber.join(waiting).pipe(Effect.timeout("3 seconds"))
      expect(result._tag).toBe("SyncFailed")
    }))
  }
)

test("awaitMatch renews a timed-out interval with the same predicate", async () => {
  await run(Effect.gen(function*() {
    const { notes } = yield* open
    type Predicate = (message: unknown) => boolean
    const utils = notes.tanstack.utils as { awaitMatch: (match: Predicate, delay: number) => Promise<boolean> }
    const timer = vi.spyOn(utils, "awaitMatch")
      .mockRejectedValueOnce(new TimeoutWaitingForMatchError())
      .mockImplementationOnce((match) =>
        Promise.resolve(match({
          key: "a",
          value: { id: "a" },
          headers: { operation: "insert" }
        }))
      )
    const seen: Array<string | undefined> = []
    try {
      yield* notes.awaitMatch(({ value }) => {
        seen.push(value.id)
        return value.id === "a"
      }, maximum + 5)
      expect(timer.mock.calls.map(([, delay]) => delay)).toEqual([maximum, 5])
      expect(seen).toEqual(["a"])
    } finally {
      timer.mockRestore()
    }
  }))
})
