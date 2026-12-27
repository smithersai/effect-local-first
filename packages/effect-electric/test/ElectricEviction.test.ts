import { BrowserCollectionCoordinator } from "@tanstack/browser-db-sqlite-persistence"
import { Effect, Exit, Fiber, Layer, Schema, Scope, Stream } from "effect"
import { rmSync } from "node:fs"
import { expect, test, vi } from "vitest"
import { ElectricCollection, ShapeSource } from "../src/index.ts"
import * as Eviction from "../src/internal/eviction.ts"
import { databaseFile, eventually, persistenceOn, type Row, storedRows } from "./fixtures.ts"

const Note = Schema.Struct({ id: Schema.String, text: Schema.String, n: Schema.Number })

type Message = Parameters<BrowserCollectionCoordinator["publish"]>[1]
type Subscribe = Parameters<BrowserCollectionCoordinator["subscribe"]>
const isEviction = (message: Message) =>
  (message.payload as { readonly type?: unknown } | undefined)?.type === "smithers:electric:evict"

class Coordinator extends BrowserCollectionCoordinator {
  readonly evictions: Message[] = []
  readonly received = new Set<number>()
  holdEvictions = false
  mute = false

  override publish(id: string, message: Message) {
    if (isEviction(message)) {
      this.evictions.push(message)
      if (this.holdEvictions) return
    }
    super.publish(id, message)
  }

  override subscribe(id: Subscribe[0], receive: Subscribe[1]) {
    return super.subscribe(id, (message) => {
      if (this.mute) return
      if (isEviction(message)) this.received.add(message.ts)
      receive(message)
    })
  }

  replay(id: string, message: Message) {
    super.publish(id, message)
  }
}

// A source supplies one snapshot per fresh session and holds all other requests, including offline takeover.
const scripted = () => {
  const requests: URL[] = []
  let snapshot: { id: string; handle: string; offset: string } | undefined
  const source: ShapeSource.Source = {
    request: (url) =>
      Effect.suspend(() => {
        const parsed = new URL(url)
        requests.push(parsed)
        if (snapshot === undefined || parsed.searchParams.get("offset") !== "-1") return Effect.never
        const { id, handle, offset } = snapshot
        return Effect.succeed(Response.json([
          { key: `"notes"/"${id}"`, value: { id, text: id, n: "1" }, headers: { operation: "insert", txids: [1] } },
          { headers: { control: "up-to-date" } }
        ], {
          headers: {
            "electric-handle": handle,
            "electric-offset": offset,
            "electric-schema": JSON.stringify({ id: { type: "text" }, text: { type: "text" }, n: { type: "int4" } }),
            "electric-up-to-date": ""
          }
        }))
      })
  }
  return {
    requests,
    source,
    answer: (id: string, offset: string) => {
      snapshot = { id, handle: `shape-${id}`, offset }
    },
    offline: () => {
      snapshot = undefined
    }
  }
}

const onDevice = <E>(
  body: (path: string, id: string, device: string) => Effect.Effect<void, E, Scope.Scope>
) => {
  const path = databaseFile()
  return Effect.runPromise(Effect.scoped(body(path, `notes-${crypto.randomUUID()}`, `device-${crypto.randomUUID()}`)))
    .finally(() => rmSync(path, { force: true }))
}

const open = (path: string, id: string, device: string, script: ReturnType<typeof scripted>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const close = Scope.close(scope, Exit.void)
    yield* Effect.addFinalizer(() => close)
    const coordinator = new Coordinator({ dbName: device })
    const persistence = yield* Layer.build(persistenceOn(path, device, () => coordinator)).pipe(Scope.provide(scope))
    const notes = yield* ElectricCollection.make<Row>({
      id,
      schema: Note,
      getKey: (row) => row.id,
      shape: { url: `https://electric.test/v1/shape?table=${id}` },
      persist: { schemaVersion: 1 }
    }).pipe(
      Effect.provide(persistence),
      Effect.provideService(ShapeSource.ShapeSource, script.source),
      Scope.provide(scope)
    )
    return { notes, coordinator, close }
  })

const ready = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.timeout("5 seconds"))
const ids = (notes: ElectricCollection.ElectricCollection<Row>) => [...notes.tanstack.keys()]

test.each([false, true])(
  "a fulfilled watcher eviction preserves fresh rows on offline takeover (missed commits: %s)",
  async (missedCommits) => {
    await onDevice((path, id, device) =>
      Effect.gen(function*() {
        const writerSource = scripted()
        writerSource.answer("old", "0_1")
        const writer = yield* open(path, id, device, writerSource)
        yield* ready(writer.notes.preload)
        yield* ready(writer.notes.currentApplied)
        expect(ids(writer.notes)).toEqual(["old"])

        const offline = scripted()
        const watcher = yield* open(path, id, device, offline)
        yield* ready(watcher.notes.restored)
        yield* eventually(() => offline.requests.length === 1)
        expect(ids(watcher.notes)).toEqual(["old"])
        watcher.coordinator.mute = missedCommits

        writerSource.answer("fresh", "0_2")
        yield* watcher.notes.evict
        yield* eventually(() => offline.requests.length === 2 && writer.notes.tanstack.has("fresh"))
        yield* ready(writer.notes.currentApplied)
        if (!missedCommits) {
          yield* ready(watcher.notes.awaitRow((row) => row.id === "fresh", "4 seconds"))
          expect(ids(watcher.notes)).toEqual(["fresh"])
        }

        yield* writer.close
        watcher.coordinator.mute = false
        yield* eventually(() => offline.requests.length === 3)
        const takeover = offline.requests[2]!.searchParams
        // Only a tab that installed the refill can resume it. Missing a broadcast requires a new network
        // snapshot, but must never discard the writer's durable snapshot before that network responds.
        expect(takeover.get("offset")).toBe(missedCommits ? "-1" : "0_2")
        expect(takeover.get("handle")).toBe(missedCommits ? null : "shape-fresh")
        expect(storedRows(path, id)).toBe(1)
        yield* watcher.close

        const restored = yield* open(path, id, device, scripted())
        yield* ready(restored.notes.restored)
        expect(ids(restored.notes)).toEqual(["fresh"])
      })
    )
  }
)

test("an offline watcher wipes restored rows on takeover when the previous writer never got the request", async () => {
  await onDevice((path, id, device) =>
    Effect.gen(function*() {
      const writerSource = scripted()
      writerSource.answer("old", "0_1")
      const writer = yield* open(path, id, device, writerSource)
      yield* ready(writer.notes.preload)
      yield* ready(writer.notes.currentApplied)

      const offline = scripted()
      const watcher = yield* open(path, id, device, offline)
      yield* ready(watcher.notes.restored)
      yield* eventually(() => offline.requests.length === 1)
      expect(ids(watcher.notes)).toEqual(["old"])
      watcher.coordinator.holdEvictions = true
      yield* watcher.notes.evict
      yield* eventually(() => offline.requests.length === 2)
      expect(watcher.coordinator.evictions).toHaveLength(1)
      expect(storedRows(path, id)).toBe(1)

      yield* writer.close
      yield* eventually(() => offline.requests.length === 3 && storedRows(path, id) === 0)
      expect(offline.requests[2]!.searchParams.get("offset")).toBe("-1")
      expect(ids(watcher.notes)).toEqual([])
    })
  )
})

test("duplicate and stale eviction requests preserve a refill, and a new eviction still wipes it", async () => {
  await onDevice((path, id, device) =>
    Effect.gen(function*() {
      const writerSource = scripted()
      writerSource.answer("old", "0_1")
      const writer = yield* open(path, id, device, writerSource)
      yield* ready(writer.notes.preload)
      yield* ready(writer.notes.currentApplied)
      const watcher = yield* open(path, id, device, scripted())
      yield* ready(watcher.notes.restored)

      writerSource.answer("fresh", "0_2")
      yield* watcher.notes.evict
      const first = watcher.coordinator.evictions[0]!
      watcher.coordinator.replay(id, first)
      yield* ready(watcher.notes.awaitRow((row) => row.id === "fresh", "4 seconds"))
      yield* ready(writer.notes.currentApplied)
      expect(writerSource.requests.filter((url) => url.searchParams.get("offset") === "-1")).toHaveLength(2)

      // A replay after the refill must leave both the SQLite rows and the established writer session alone.
      writerSource.offline()
      const stale = { ...first, ts: first.ts + 1 }
      watcher.coordinator.replay(id, stale)
      yield* eventually(() => writer.coordinator.received.has(stale.ts))
      yield* Effect.sleep("100 millis")
      expect(ids(writer.notes)).toEqual(["fresh"])
      expect(storedRows(path, id)).toBe(1)
      expect(writerSource.requests.filter((url) => url.searchParams.get("offset") === "-1")).toHaveLength(2)

      yield* watcher.notes.evict
      yield* eventually(() => !watcher.notes.tanstack.has("fresh") && storedRows(path, id) === 0)
      expect(watcher.coordinator.evictions).toHaveLength(2)
    })
  )
})

test("evicting after a cleanup waits for the restarted collection's wipe", async () => {
  await onDevice((path, id, device) =>
    Effect.gen(function*() {
      const source = scripted()
      source.answer("old", "0_1")
      const { notes } = yield* open(path, id, device, source)
      yield* ready(notes.preload)
      yield* ready(notes.currentApplied)
      source.offline()
      yield* Effect.promise(() => notes.tanstack.cleanup())
      expect(storedRows(path, id)).toBe(1)

      const before = source.requests.length
      let done = false
      const evicting = yield* notes.evict.pipe(
        Effect.andThen(Effect.sync(() => {
          done = true
        })),
        Effect.forkScoped({ startImmediately: true })
      )
      // Stored rows are restored asynchronously, so the wipe cannot have happened yet.
      expect(done).toBe(false)
      yield* ready(Fiber.join(evicting))
      yield* eventually(() => storedRows(path, id) === 0 && source.requests.length > before)
      expect(source.requests.at(-1)!.searchParams.get("offset")).toBe("-1")
    })
  )
})

test("older watchers without a generation still request a wipe", async () => {
  await onDevice((path, id, device) =>
    Effect.gen(function*() {
      const source = scripted()
      source.answer("old", "0_1")
      const writer = yield* open(path, id, device, source)
      yield* ready(writer.notes.preload)
      yield* ready(writer.notes.currentApplied)
      source.offline()
      const watcher = yield* open(path, id, device, scripted())
      yield* ready(watcher.notes.restored)
      watcher.coordinator.holdEvictions = true
      yield* watcher.notes.evict
      const request = watcher.coordinator.evictions[0]!
      watcher.coordinator.replay(id, { ...request, payload: { type: "smithers:electric:evict" } } as Message)
      yield* eventually(() => storedRows(path, id) === 0)
    })
  )
})

test.each(["close", "evict", "reject", "retry"])(
  "a delayed takeover cannot start a stale session after %s",
  async (action) => {
    let release!: () => void
    const pending = new Promise<null>((resolve, reject) => {
      release = () =>
        action === "reject" || action === "retry"
          ? reject(new Error("metadata temporarily unavailable"))
          : resolve(null)
    })
    const read = vi.spyOn(Eviction, "readEviction").mockReturnValueOnce(pending)
    try {
      await onDevice((path, id, device) =>
        Effect.gen(function*() {
          const source = scripted()
          source.answer("old", "0_1")
          const writer = yield* open(path, id, device, source)
          yield* ready(writer.notes.preload)
          yield* ready(writer.notes.currentApplied)
          const offline = scripted()
          const watcher = yield* open(path, id, device, offline)
          yield* ready(watcher.notes.restored)
          yield* eventually(() => offline.requests.length === 1)
          watcher.coordinator.holdEvictions = true
          yield* watcher.notes.evict
          yield* eventually(() => offline.requests.length === 2)
          yield* writer.close
          yield* eventually(() => read.mock.calls.length === 1)
          if (action === "retry") {
            release()
            yield* ready(watcher.notes.sync.pipe(Stream.filter((event) => event._tag === "Stopped"), Stream.runHead))
            expect(storedRows(path, id)).toBe(1)
            yield* watcher.notes.reconnect
            yield* eventually(() => offline.requests.length === 3 && storedRows(path, id) === 0)
            expect(read).toHaveBeenCalledTimes(2)
            return
          }
          if (action === "close") yield* watcher.close
          else {
            yield* watcher.notes.evict
            yield* eventually(() => offline.requests.length === 3 && storedRows(path, id) === 0)
          }
          release()
          yield* Effect.sleep("50 millis")
          if (action === "reject") expect(watcher.notes.tanstack.status).not.toBe("error")
          expect(offline.requests).toHaveLength(action === "close" ? 2 : 3)
          expect(storedRows(path, id)).toBe(action === "close" ? 1 : 0)
        })
      )
    } finally {
      release()
      read.mockRestore()
    }
  }
)

test("a new watcher evicts a previously refilled database after both programs restart", async () => {
  await onDevice((path, id, device) =>
    Effect.gen(function*() {
      const original = scripted()
      original.answer("old", "0_1")
      const first = yield* open(path, id, device, original)
      yield* ready(first.notes.preload)
      yield* ready(first.notes.currentApplied)
      original.answer("refill", "0_2")
      yield* first.notes.evict
      yield* eventually(() => first.notes.tanstack.has("refill"))
      yield* ready(first.notes.currentApplied)
      yield* first.close
      const writer = yield* open(path, id, device, scripted())
      yield* ready(writer.notes.restored)
      const watcher = yield* open(path, id, device, scripted())
      yield* ready(watcher.notes.restored)
      expect(ids(watcher.notes)).toEqual(["refill"])
      yield* watcher.notes.evict
      yield* eventually(() => storedRows(path, id) === 0 && !writer.notes.tanstack.has("refill"))
      expect(watcher.coordinator.evictions).toHaveLength(1)
    })
  )
})
