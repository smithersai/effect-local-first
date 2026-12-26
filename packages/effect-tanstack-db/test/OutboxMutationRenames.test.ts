import { startOfflineExecutor } from "@tanstack/offline-transactions"
import { Context, Effect, Layer, Metric, Schema, type Scope } from "effect"
import { describe, expect, test, vi } from "vitest"
import { Collection, Migrations, Outbox } from "../src/index.ts"
import { id, memoryStorage, Note, note, sqlite } from "./fixtures.ts"

const NoteV2 = Schema.Struct({ ...Note.fields, tags: Schema.Array(Schema.String) })
const payloadV1 = Migrations.payload({ key: "notes", versions: [Note] })
const payloadV2 = Migrations.payload({
  key: "notes",
  versions: [Note, NoteV2],
  migrations: [
    Migrations.step(
      Note,
      NoteV2,
      (row) => row.n < 0 ? new Migrations.Unmigratable({ reason: "negative" }) : { ...row, tags: [] }
    )
  ]
})

const upgrade = (
  mutations: ReadonlyArray<string>,
  renamed: Readonly<Record<string, string>>,
  payload: typeof payloadV1 | typeof payloadV2 = payloadV2
) =>
  Migrations.outbox(Migrations.registry({
    stores: [],
    outbox: { payloads: [payload], mutations, renamed, unstamped: { notes: 1 } }
  }))

const stored = (name: string) =>
  JSON.stringify({
    mutationFnName: name,
    mutations: [{ collectionId: "notes", type: "insert", modified: { ...note("a", 1), tags: [] } }],
    metadata: { versions: { notes: 2 } }
  })

const renamedTo = (result: Migrations.UpgradedWrite) => {
  expect(result._tag).toBe("Upgraded")
  if (result._tag === "Upgraded") return JSON.parse(result.value).mutationFnName
}

describe("outbox migration of stored mutation names", () => {
  test("renames a write even when its payload is at the current version", () => {
    const migration = upgrade(["publish"], { save: "publish" })
    expect(renamedTo(migration.write(stored("save")))).toBe("publish")
    expect(migration.write(stored("publish"))).toEqual({ _tag: "Current" })
  })

  test("uses the declared edge for each name in a chain", () => {
    const renamed = { save: "submit", submit: "publish" }
    const migration = upgrade(["submit", "publish"], renamed)
    expect(renamedTo(migration.write(stored("save")))).toBe("submit")
    expect(renamedTo(migration.write(stored("submit")))).toBe("publish")
    expect(upgrade(["publish"], renamed).write(stored("save"))).toEqual({ _tag: "Parked", reason: "mutation" })
  })

  test("a name inherited from Object is not an implicit rename", () => {
    const migration = upgrade(["constructor"], {})
    expect(migration.write(stored("constructor"))).toEqual({ _tag: "Current" })
    expect(migration.mutationName?.("constructor")).toBe("constructor")
  })

  test("applies both directions of a simultaneous swap", () => {
    const migration = upgrade(["save", "publish"], { save: "publish", publish: "save" })
    expect(renamedTo(migration.write(stored("save")))).toBe("publish")
    expect(renamedTo(migration.write(stored("publish")))).toBe("save")
  })
})

type Storage = Outbox.Options<never>["storage"]

// One SQLite key/value store survives across independent Outbox scopes.
const withStorage = async (use: (storage: Storage) => Promise<void>) => {
  const database = sqlite(":memory:")
  const { execute } = database
  try {
    await execute("CREATE TABLE outbox (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    await use({
      withLock: memoryStorage().withLock,
      get: async (key) =>
        (await execute<{ value: string }>("SELECT value FROM outbox WHERE key = ?", [key]))[0]?.value ?? null,
      keys: async () => (await execute<{ key: string }>("SELECT key FROM outbox")).map(({ key }) => key),
      set: async (key, value) => void await execute("INSERT OR REPLACE INTO outbox VALUES (?, ?)", [key, value]),
      setMany: async (entries) =>
        void await execute(
          "INSERT OR REPLACE INTO outbox SELECT value ->> 0, value ->> 1 FROM json_each(?)",
          [JSON.stringify(entries)]
        ),
      delete: async (key) => void await execute("DELETE FROM outbox WHERE key = ?", [key]),
      clear: async () => void await execute("DELETE FROM outbox")
    })
  } finally {
    database.close()
  }
}

const single: Outbox.Leader = {
  requestLeadership: () => Promise.resolve(true),
  releaseLeadership: () => undefined,
  isLeader: () => true,
  onLeadershipChange: () => () => undefined
}

const offline = () => ({ ...Outbox.Online.always(), isOnline: () => false })

const runBuild = <Row extends Note, A, E>(
  storage: Storage,
  schema: Collection.RowSchema<Row>,
  options: Pick<Outbox.Options<never>, "mutations" | "upgrade" | "parked" | "principal"> & {
    readonly online?: Outbox.Online
  },
  use: (outbox: Outbox.Service, notes: Collection.Collection<Row, string>) => Effect.Effect<A, E, Scope.Scope>
) =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const notes = yield* Collection.local({ id: id("notes"), schema, getKey: (row) => row.id })
      const context = yield* Layer.build(Outbox.layer({
        start: startOfflineExecutor,
        collections: { notes },
        storage,
        leader: single,
        online: Outbox.Online.always(),
        ...options
      }))
      return yield* use(Context.get(context, Outbox.Outbox), notes)
    })).pipe(Effect.provide(Layer.succeed(Metric.MetricRegistry, new Map())))
  )

const queue = <Row extends Note>(
  outbox: Outbox.Service,
  notes: Collection.Collection<Row, string>,
  name: string,
  row: Row
) =>
  Effect.gen(function*() {
    const write = yield* outbox.transact(name, { idempotencyKey: row.id }, Effect.asVoid(notes.insert(row)))
    yield* write.admitted
    return write.id
  })

describe("parked write delivery across builds", () => {
  test("routes a newly parked legacy write while sendable writes at both versions use the new mutation", () =>
    withStorage(async (storage) => {
      const legacy = note("legacy", 1)
      const blocked = note("blocked", -1)
      const current = { ...note("current", 2), tags: ["native"] }
      const blockedId = await runBuild(storage, Note, {
        mutations: { save: () => Effect.die("offline") },
        online: offline()
      }, (outbox, notes) => Effect.andThen(queue(outbox, notes, "save", legacy), queue(outbox, notes, "save", blocked)))
      const original = await storage.get(`tx:${blockedId}`)
      expect(original).toEqual(expect.any(String))
      const migration = upgrade(["publish"], { save: "publish" })
      // A current write made by the new build shares the backlog with the older build's retained writes.
      await withStorage(async (fresh) => {
        const currentId = await runBuild(fresh, NoteV2, {
          mutations: { publish: () => Effect.die("offline") },
          upgrade: migration,
          online: offline()
        }, (outbox, notes) => queue(outbox, notes, "publish", current))
        const value = await fresh.get(`tx:${currentId}`)
        expect(value).toEqual(expect.any(String))
        await storage.set(`tx:${currentId}`, value!)
      })

      const sent = vi.fn()
      const oldHandler = vi.fn(() => Effect.succeed(false))
      const newHandler = vi.fn((_write: Outbox.Parked) => Effect.succeed(false))
      const listed = await runBuild(storage, NoteV2, {
        mutations: { publish: (params) => Effect.sync(() => void sent(params)) },
        upgrade: migration,
        parked: { save: oldHandler, publish: newHandler }
      }, (outbox) =>
        Effect.gen(function*() {
          yield* Effect.promise(() =>
            vi.waitFor(async () => {
              expect(sent).toHaveBeenCalledTimes(2)
              expect((await storage.keys()).filter((key) => key.startsWith("tx:"))).toEqual([])
            })
          )
          return yield* outbox.parked
        }))

      expect(sent).toHaveBeenCalledWith({ idempotencyKey: legacy.id, rows: [{ ...legacy, tags: [] }] })
      expect(sent).toHaveBeenCalledWith({ idempotencyKey: current.id, rows: [current] })
      const parked = { id: blockedId, name: "publish", reason: "negative", rows: [blocked] }
      expect(oldHandler).not.toHaveBeenCalled()
      expect(newHandler.mock.calls).toEqual([[parked]])
      expect(listed).toEqual([parked])
      const retained = await storage.get(`parked:${blockedId}`)
      expect(JSON.parse(retained!).write).toBe(original)

      const accept = vi.fn((_write: Outbox.Parked) => Effect.succeed(true))
      expect(
        await runBuild(storage, NoteV2, {
          mutations: { publish: () => Effect.die("parked write replayed") },
          upgrade: migration,
          parked: { publish: accept }
        }, (outbox) => outbox.parked)
      ).toEqual([])
      expect(accept.mock.calls).toEqual([[parked]])
      expect(await storage.get(`parked:${blockedId}`)).toBeNull()
    }))

  test("a failed handoff follows the rename on restart and remains sealed to other principals", () =>
    withStorage(async (storage) => {
      const principal = (owner: string): Outbox.Principal => ({ now: () => owner, ownsUnstamped: () => false })
      const row = note("draft", -1)
      const writeId = await runBuild(storage, Note, {
        mutations: { save: () => Effect.die("offline") },
        upgrade: upgrade(["save"], {}, payloadV1),
        online: offline(),
        principal: principal("owner")
      }, (outbox, notes) =>
        Effect.gen(function*() {
          const writeId = yield* queue(outbox, notes, "save", row)
          expect(yield* Effect.flip(outbox.handoff(row.id, Effect.fail("no receipt"), "save"))).toBe("no receipt")
          expect(yield* outbox.parked).toEqual([{ id: writeId, name: "save", reason: "withdrawn", rows: [row] }])
          return writeId
        }))

      const retained = await storage.get(`parked:${writeId}`)
      expect(await storage.get(`tx:${writeId}`)).toBeNull()
      const sent = vi.fn()
      const accept = vi.fn((_write: Outbox.Parked) => Effect.succeed(true))
      const next = {
        mutations: { publish: (params: Parameters<Outbox.Mutation<never>>[0]) => Effect.sync(() => void sent(params)) },
        upgrade: upgrade(["publish"], { save: "publish" }),
        parked: { publish: accept }
      }
      expect(await runBuild(storage, NoteV2, { ...next, principal: principal("other") }, (outbox) => outbox.parked))
        .toEqual([])
      expect(accept).not.toHaveBeenCalled()
      expect(await storage.get(`parked:${writeId}`)).toBe(retained)

      expect(await runBuild(storage, NoteV2, { ...next, principal: principal("owner") }, (outbox) => outbox.parked))
        .toEqual([])
      expect(accept.mock.calls).toEqual([[{ id: writeId, name: "publish", reason: "withdrawn", rows: [row] }]])
      expect(sent).not.toHaveBeenCalled()
      expect(await storage.get(`parked:${writeId}`)).toBeNull()
    }))

  test("a simultaneous swap routes each parked write to its declared destination on every restart", () =>
    withStorage(async (storage) => {
      const saved = note("saved", -1)
      const published = note("published", -2)
      const noSend = vi.fn(() => Effect.die("parked write replayed"))
      const mutations = { save: noSend, publish: noSend }
      const [savedId, publishedId] = await runBuild(
        storage,
        Note,
        { mutations, online: offline() },
        (outbox, notes) =>
          Effect.all([queue(outbox, notes, "save", saved), queue(outbox, notes, "publish", published)] as const)
      )
      const migration = upgrade(["save", "publish"], { save: "publish", publish: "save" })
      const takeSave = vi.fn((_write: Outbox.Parked) => Effect.succeed(false))
      const takePublish = vi.fn((_write: Outbox.Parked) => Effect.succeed(false))
      const options = { mutations, upgrade: migration, parked: { save: takeSave, publish: takePublish } }
      const expectedSave = { id: publishedId, name: "save", reason: "negative", rows: [published] }
      const expectedPublish = { id: savedId, name: "publish", reason: "negative", rows: [saved] }

      const first = await runBuild(storage, NoteV2, options, (outbox) => outbox.parked)
      const second = await runBuild(storage, NoteV2, options, (outbox) => outbox.parked)
      expect(first).toHaveLength(2)
      expect(first).toEqual(expect.arrayContaining([expectedSave, expectedPublish]))
      expect(second).toEqual(first)
      expect(takeSave.mock.calls).toEqual([[expectedSave], [expectedSave]])
      expect(takePublish.mock.calls).toEqual([[expectedPublish], [expectedPublish]])
      expect(noSend).not.toHaveBeenCalled()
    }))
})
