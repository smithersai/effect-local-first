import { startOfflineExecutor } from "@tanstack/offline-transactions"
import { Context, Deferred, Effect, Layer, Metric, Scope } from "effect"
import { expect, test, vi } from "vitest"
import { Collection, Outbox } from "../src/index.ts"
import { id, memoryStorage, Note, note, webLocks, withLogs } from "./fixtures.ts"

type MutationInput = Parameters<Outbox.Mutation<never>>[0]

const singleLeader: Outbox.Leader = {
  requestLeadership: () => Promise.resolve(true),
  releaseLeadership: () => undefined,
  isLeader: () => true,
  onLeadershipChange: () => () => undefined
}

const offline = () => {
  const detector = Outbox.Online.always()
  let online = false
  return {
    ...detector,
    isOnline: () => online,
    connect: () => {
      online = true
      detector.notifyOnline()
    },
    disconnect: () => {
      online = false
    }
  }
}

const start = (
  storage: Outbox.Options<never>["storage"],
  mutation: Outbox.Mutation<never>,
  options: Pick<Outbox.Options<never>, "leader" | "principal"> & {
    readonly online?: Outbox.Online
    readonly collection?: string
  } = {}
) =>
  Effect.gen(function*() {
    const notes = yield* Collection.local({
      id: options.collection ?? id("notes"),
      schema: Note,
      getKey: (row) => row.id
    })
    const context = yield* Layer.build(Outbox.layer({
      start: startOfflineExecutor,
      collections: { notes },
      storage,
      leader: options.leader ?? singleLeader,
      online: options.online ?? Outbox.Online.always(),
      ...(options.principal === undefined ? {} : { principal: options.principal }),
      telemetryNames: ["save"],
      mutations: { save: mutation }
    }))
    const outbox = Context.get(context, Outbox.Outbox)
    const save = (key: string) =>
      outbox.transact("save", { idempotencyKey: key }, Effect.asVoid(notes.insert(note(key, 1))))
    return { notes, outbox, save }
  })

const scoped = <A, E>(program: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.scoped(program).pipe(Effect.provide(Layer.succeed(Metric.MetricRegistry, new Map())))

const attempts = (outcome: string) =>
  Effect.map(Metric.value(Metric.withAttributes(Outbox.attempts, { name: "save", outcome })), ({ count }) => count)

const until = (assertion: () => void) => vi.waitFor(assertion, { timeout: 4_000, interval: 5 })

test("a synchronous mutation throw is a final, logged defect and the next write still sends", async () => {
  const storage = memoryStorage()
  const defect = Object.assign(new Error("private mutation details"), { name: "OutboxRetry" })
  let threw = false
  const mutation = vi.fn(({ idempotencyKey }: MutationInput) => {
    if (idempotencyKey === "bad" && !threw) {
      threw = true
      throw defect
    }
    return Effect.void
  })
  const { logs } = await withLogs(scoped(Effect.gen(function*() {
    const { notes, save } = yield* start(storage, mutation)
    const bad = yield* save("bad")
    yield* bad.admitted
    const failure = yield* Effect.flip(bad.settled)
    expect(failure.cause).toMatchObject({ name: "OutboxDefect", message: "The write failed with a defect." })
    expect(yield* notes.toArray).toEqual([])
    expect(storage.entries.has(`tx:${bad.id}`)).toBe(false)

    yield* (yield* save("next")).settled
    expect(yield* attempts("defect")).toBe(1)
  })))

  expect(mutation.mock.calls.map(([params]) => params.idempotencyKey)).toEqual(["bad", "next"])
  expect(logs).toContainEqual(expect.objectContaining({
    message: ["outbox write failed"],
    level: "Error",
    annotations: { name: "save", outcome: "defect", "error.type": "Error" }
  }))
  expect(JSON.stringify(logs)).not.toContain(defect.message)
  expect(JSON.stringify(logs)).not.toContain(defect.name)
})

test("a withdrawn write can reach the send claim without invoking its mutation callback", async () => {
  const storage = memoryStorage()
  const network = offline()
  const mutation = vi.fn((_: MutationInput) => Effect.void)

  await Effect.runPromise(scoped(Effect.gen(function*() {
    const { outbox, save } = yield* start(storage, mutation, { online: network })
    const withdrawn = yield* save("withdrawn")
    yield* withdrawn.admitted
    const next = yield* save("next")
    yield* next.admitted
    yield* outbox.withdraw("withdrawn")
    expect((yield* Effect.flip(withdrawn.settled)).cause).toMatchObject({ name: "OutboxWithdrawn" })

    network.connect()
    yield* next.settled
    expect(yield* attempts("withdrawn")).toBe(1)
  })))

  expect(mutation.mock.calls).toEqual([[{ idempotencyKey: "next", rows: [note("next", 1)] }]])
})

test("a returning leader settles a write delivered by its successor without rebuilding the mutation", async () => {
  const storage = memoryStorage()
  const lock = webLocks()
  const name = id("outbox")
  const collection = id("notes")
  const network = offline()
  const firstMutation = vi.fn(() => Effect.andThen(Effect.sync(network.disconnect), Effect.fail(new Outbox.Retry({}))))
  const successorMutation = vi.fn((_: MutationInput) => Effect.void)

  await Effect.runPromise(scoped(Effect.gen(function*() {
    const first = yield* Outbox.lockLeader({ lock, name })
    const { save } = yield* start(storage, firstMutation, { leader: first, collection, online: network })
    const write = yield* save("shared")
    yield* write.admitted
    const key = `tx:${write.id}`
    network.connect()
    yield* Effect.promise(() => until(() => expect(JSON.parse(storage.entries.get(key) ?? "{}").retryCount).toBe(1)))

    yield* Effect.scoped(Effect.gen(function*() {
      const successor = yield* Outbox.lockLeader({ lock, name })
      yield* start(storage, successorMutation, { leader: successor, collection })
      yield* successor.take
      yield* Effect.promise(() => until(() => expect(storage.entries.has(key)).toBe(false)))
    }))

    yield* Effect.promise(() => until(() => expect(first.isLeader()).toBe(true)))
    network.connect()
    yield* write.settled
    expect(yield* attempts("sent_elsewhere")).toBe(1)
  })))

  expect(firstMutation).toHaveBeenCalledTimes(1)
  expect(successorMutation.mock.calls).toEqual([[{ idempotencyKey: "shared", rows: [note("shared", 1)] }]])
})

test("a principal change before the claim seals the write before its rows reach the callback", async () => {
  const storage = memoryStorage()
  const network = offline()
  const mutation = vi.fn(() => Effect.void)
  let owner = "first"
  const principal = { now: () => owner, ownsUnstamped: () => false }

  await Effect.runPromise(scoped(Effect.gen(function*() {
    const { save } = yield* start(storage, mutation, { online: network, principal })
    const write = yield* save("private")
    yield* write.admitted
    owner = "second"
    network.connect()

    expect((yield* Effect.flip(write.settled)).cause).toMatchObject({ name: "OutboxSealed" })
    expect(storage.entries.has(`tx:${write.id}`)).toBe(true)
    expect(yield* attempts("sealed")).toBe(1)
  })))

  expect(mutation).not.toHaveBeenCalled()
})

test("a pending send lookup gates callback construction and a rejected lookup still allows the send", async () => {
  const backing = memoryStorage()
  const network = offline()
  const mutation = vi.fn(() => Effect.void)

  await Effect.runPromise(scoped(Effect.gen(function*() {
    const reading = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    let blockedKey: string | undefined
    const storage = {
      ...backing,
      async get(key: string) {
        if (key === blockedKey) {
          blockedKey = undefined
          await Effect.runPromise(Effect.andThen(Deferred.succeed(reading, undefined), Deferred.await(release)))
          throw new Error("storage unavailable")
        }
        return backing.get(key)
      }
    }
    const { save } = yield* start(storage, mutation, { online: network })
    const write = yield* save("waiting")
    yield* write.admitted
    blockedKey = `tx:${write.id}`
    network.connect()
    yield* Deferred.await(reading)
    const callsWhileReading = mutation.mock.calls.length
    yield* Deferred.succeed(release, undefined)

    yield* write.settled
    expect(callsWhileReading).toBe(0)
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(yield* attempts("sent")).toBe(1)
  })))
})

test("a typed retry reconstructs the mutation once per attempt with the original rows and key", async () => {
  const storage = memoryStorage()
  const executed: Array<number> = []
  let constructed = 0
  const mutation = vi.fn((_: MutationInput) => {
    const attempt = ++constructed
    return Effect.andThen(
      Effect.sync(() => void executed.push(attempt)),
      attempt === 1 ? Effect.fail(new Outbox.Retry({ status: 400 })) : Effect.void
    )
  })

  await Effect.runPromise(scoped(Effect.gen(function*() {
    const { outbox, save } = yield* start(storage, mutation)
    const write = yield* save("retry")
    yield* write.admitted
    const key = `tx:${write.id}`
    yield* Effect.promise(() => until(() => expect(JSON.parse(storage.entries.get(key) ?? "{}").retryCount).toBe(1)))
    yield* outbox.retryNow
    yield* write.settled
    expect(storage.entries.has(key)).toBe(false)
    expect(yield* attempts("retry")).toBe(1)
    expect(yield* attempts("sent")).toBe(1)
  })))

  const params = { idempotencyKey: "retry", rows: [note("retry", 1)] }
  expect(mutation.mock.calls).toEqual([[params], [params]])
  expect(executed).toEqual([1, 2])
})
