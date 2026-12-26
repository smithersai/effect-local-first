import { createBrowserWASQLitePersistence } from "@tanstack/browser-db-sqlite-persistence"
import { Effect, Exit, Schema, type Scope } from "effect"
import { describe, expect, test } from "vitest"
import { Collection, Migrations, Persistence } from "../src/index.ts"
import { databaseFile, id, Note, note, sqlite } from "./fixtures.ts"

const DraftV2 = Schema.Struct({ id: Schema.String, text: Schema.String, n: Schema.Number, title: Schema.String })
const toV2 = Migrations.step(Note, DraftV2, (row) => ({ ...row, title: "Draft" }))

const draft = (id: string) => Migrations.local({ id, versions: [Note], getKey: (row) => row.id })
const migratedDraft = (id: string) =>
  Migrations.local({ id, versions: [Note, DraftV2], migrations: [toV2], getKey: (row) => row.id })
const synced = (id: string, version = 1, family = true) => Migrations.synced({ id, version, schema: Note, family })
const retired = (id: string, kind: Migrations.Retired["kind"] = "local", family = false) =>
  Migrations.retired({ id, kind, version: 1, family })

describe("migration declaration resolution", () => {
  test("exact active and retired declarations take precedence over a containing family", () => {
    const root = synced("rooms")
    const local = draft("rooms:draft")
    const view = synced("rooms:view", 2, false)
    const oldDraft = retired("rooms:old-draft")
    const oldView = retired("rooms:old-view", "synced")
    const registry = Migrations.registry({ stores: [root, local, view], retired: [oldDraft, oldView] })
    for (const store of [local, view, oldDraft, oldView]) {
      expect(Migrations.declarationOf(registry, store.id)).toBe(store)
      expect(Migrations.declarationOf(registry, `${store.id}:other`)).toBe(root)
    }
    expect(Migrations.declarationOf(registry, "rooms-extra:other")).toBeUndefined()
  })

  test("the longest matching family wins across active and retired declarations in either order", () => {
    const root = synced("rooms")
    const privateRooms = synced("rooms:private", 2)
    const archived = retired("rooms:private:archive", "synced", true)
    const archivedOld = retired("rooms:private:archive:old", "synced", true)
    const restored = synced("rooms:private:archive:old:restored", 3)
    const first = Migrations.registry({ stores: [root, privateRooms, restored], retired: [archived, archivedOld] })
    const reversed = Migrations.registry({ stores: [restored, privateRooms, root], retired: [archivedOld, archived] })
    expect(reversed.epoch).toBe(first.epoch)
    for (const registry of [first, reversed]) {
      for (const family of [root, privateRooms, archived, archivedOld, restored]) {
        expect(Migrations.declarationOf(registry, family.id)).toBe(family)
        expect(Migrations.declarationOf(registry, `${family.id}:member`)).toBe(family)
      }
    }
  })

  test("validating an opening cannot fall back to a broader family's kind or version", () => {
    const root = synced("rooms")
    const local = draft("rooms:draft")
    const nested = synced("rooms:private", 2)
    const gone = retired("rooms:archive", "synced", true)
    const registry = Migrations.registry({ stores: [root, local, nested], retired: [gone] })
    expect(Migrations.declared(registry, local.id, "local", 1)).toBeUndefined()
    expect(Migrations.declared(registry, local.id, "synced", 1)).toBeInstanceOf(Migrations.Undeclared)
    expect(Migrations.declared(registry, `${nested.id}:member`, "synced", 2)).toBeUndefined()
    expect(Migrations.declared(registry, `${nested.id}:member`, "synced", 1)).toBeInstanceOf(Migrations.Undeclared)
    expect(Migrations.declared(registry, `${gone.id}:member`, "synced", 1)).toBeInstanceOf(Migrations.Undeclared)
  })

  test("preparation reruns for an overlapping registry while an unaffected registry keeps its epoch", () => {
    const root = synced("rooms")
    const local = draft("rooms:draft")
    // Epochs produced before the routing fix.
    expect(Migrations.prepare(Migrations.registry({ stores: [root] })).epoch).toBe(0x53c5c0a66ed4f)
    expect(Migrations.prepare(Migrations.registry({ stores: [root, local] })).epoch).not.toBe(0xdfb5b13c2fe06)
  })
})

describe("retirement lock checks", () => {
  test("a wrong-kind retirement is refused and a covering family cannot stand in for explicit retirement", () => {
    const root = synced("rooms")
    const local = draft("rooms:draft")
    const previous = Migrations.lock(Migrations.registry({ stores: [root, local] }), undefined).lock
    const wrong = Migrations.registry({ stores: [root], retired: [retired(local.id, "synced")] })
    const expected = [{ store: local.id, problem: "kind_changed" }]
    expect(Migrations.check(wrong, previous)).toEqual(expected)
    expect(Migrations.lock(wrong, previous).refused).toEqual(expected)
    expect(Migrations.check(Migrations.registry({ stores: [root] }), previous)).toEqual([
      { store: local.id, problem: "removed" }
    ])
  })

  test("a recorded exact local store cannot be widened even after a correct retirement was recorded", () => {
    const local = draft("rooms:draft")
    const previous = Migrations.lock(Migrations.registry({ stores: [local] }), undefined).lock
    const exact = Migrations.registry({ stores: [], retired: [retired(local.id)] })
    const recorded = Migrations.lock(exact, previous)
    expect(recorded.refused).toEqual([])
    expect(Migrations.check(exact, recorded.lock)).toEqual([])
    const widened = Migrations.registry({ stores: [], retired: [retired(local.id, "local", true)] })
    const expected = [{ store: local.id, problem: "family_changed" }]
    expect(Migrations.check(widened, previous)).toEqual(expected)
    expect(Migrations.lock(widened, recorded.lock).refused).toEqual(expected)
  })

  test("a legacy retired local family with no recorded active history can still be declared", () => {
    const gone = retired("old-drafts", "local", true)
    const registry = Migrations.registry({ stores: [], retired: [gone] })
    const recorded = Migrations.lock(registry, undefined)
    expect(recorded.refused).toEqual([])
    expect(Migrations.check(registry, recorded.lock)).toEqual([])
    expect(Migrations.declarationOf(registry, "old-drafts:one")).toBe(gone)
  })
})

const onDevice = <A, E>(
  path: string,
  registry: Migrations.Registry,
  effect: Effect.Effect<A, E, Scope.Scope | Persistence.Persistence>
) =>
  Effect.scoped(effect).pipe(
    Effect.provide(Persistence.layer({
      open: () => sqlite(path),
      make: (database) => createBrowserWASQLitePersistence({ database }),
      registry
    }))
  )

const writeDraft = (store: ReturnType<typeof draft>, row: Note) =>
  Effect.gen(function*() {
    const collection = yield* Collection.persisted(store)
    yield* collection.restored
    yield* (yield* collection.insert(row)).persisted
  })

const openSynced = (store: Migrations.Synced<Note>, collection: string, rows: ReadonlyArray<Note> = []) =>
  Collection.make<Note, string>(store.schema, {
    id: collection,
    getKey: (row) => row.id,
    sync: {
      sync: ({ begin, write, commit, markReady }) => {
        if (rows.length > 0) {
          begin()
          for (const row of rows) write({ type: "insert", value: row })
          commit()
        }
        markReady()
      }
    }
  }, { persist: { schemaVersion: store.schemaVersion } })

const applyOn = (path: string, registry: Migrations.Registry) => {
  const database = sqlite(path)
  return Effect.runPromise(
    Migrations.apply(registry, Migrations.promiseSql(database)).pipe(
      Effect.ensuring(Effect.sync(() => database.close()))
    )
  )
}

describe("migration routing on SQLite", () => {
  test("an exact local store migrates in place and reopens through the same registry", async () => {
    const path = databaseFile()
    const root = synced(id("rooms"))
    const old = draft(Migrations.member(root, "draft"))
    const before = note("a", 1, "offline edit")
    await Effect.runPromise(onDevice(path, Migrations.registry({ stores: [old] }), writeDraft(old, before)))

    const next = migratedDraft(old.id)
    const registry = Migrations.registry({ stores: [root, next] })
    const result = await applyOn(path, registry)
    expect(result.collections).toEqual([
      { collection: old.id, store: old.id, outcome: "migrated", from: 1, to: 2, migrated: 1, kept: 0, dropped: 0 }
    ])
    const rows = await Effect.runPromise(
      onDevice(
        path,
        registry,
        Effect.gen(function*() {
          const collection = yield* Collection.persisted(next)
          yield* collection.restored
          return yield* collection.toArray
        })
      )
    )
    expect(rows).toEqual([expect.objectContaining({ ...before, title: "Draft" })])
  })

  test("an exact retired local store archives its row and cannot reopen as a synced member", async () => {
    const path = databaseFile()
    const root = synced(id("rooms"), 2)
    const old = draft(Migrations.member(root, "obsolete-draft"))
    const previous = Migrations.registry({ stores: [old] })
    const before = note("a", 1, "keep this draft")
    await Effect.runPromise(onDevice(path, previous, writeDraft(old, before)))

    const registry = Migrations.registry({ stores: [root], retired: [retired(old.id)] })
    const first = await applyOn(path, registry)
    expect(first.collections).toEqual([
      { collection: old.id, store: old.id, outcome: "retired", from: 1, to: null, migrated: 0, kept: 1, dropped: 0 }
    ])
    const refused = await Effect.runPromiseExit(onDevice(path, registry, openSynced(root, old.id)))
    expect(Exit.isFailure(refused) && String(refused.cause)).toContain("Undeclared")

    const again = await applyOn(path, registry)
    expect(again.collections[0]).toMatchObject({ outcome: "retired", kept: 0 })
    const database = sqlite(path)
    try {
      const kept = await database.execute<{ key: string; version: number; value: string; reason: string }>(
        `SELECT key, version, value, reason FROM ${Migrations.KEPT_TABLE} WHERE collection_id = ?`,
        [old.id]
      )
      expect(kept.map(({ value, ...row }) => ({ ...row, value: JSON.parse(value) }))).toEqual([
        { key: "s:a", version: 1, value: before, reason: "retired" }
      ])
    } finally {
      database.close()
    }
  })

  test("a nested synced member resyncs and the outer family's sibling stays current", async () => {
    const path = databaseFile()
    const root = synced(id("rooms"))
    const nested = synced(Migrations.member(root, "private"), 2)
    const member = Migrations.member(nested, "one")
    const sibling = Migrations.member(root, "general")
    await Effect.runPromise(
      onDevice(
        path,
        Migrations.registry({ stores: [root] }),
        Effect.gen(function*() {
          yield* (yield* openSynced(root, member, [note("old", 1)])).preload
          yield* (yield* openSynced(root, sibling, [note("sibling", 1)])).preload
        })
      )
    )

    const registry = Migrations.registry({ stores: [root, nested] })
    const result = await applyOn(path, registry)
    expect(result.collections).toEqual([
      { collection: sibling, store: root.id, outcome: "current", from: 1, to: 1, migrated: 0, kept: 0, dropped: 0 },
      { collection: member, store: nested.id, outcome: "resync", from: 1, to: 2, migrated: 0, kept: 0, dropped: 0 }
    ])
    const fresh = note("fresh", 2)
    const rows = await Effect.runPromise(
      onDevice(
        path,
        registry,
        Effect.gen(function*() {
          const collection = yield* openSynced(nested, member, [fresh])
          yield* collection.preload
          return yield* collection.toArray
        })
      )
    )
    expect(rows).toEqual([expect.objectContaining(fresh)])
  })

  test("a nested retired family archives its member while an exact live store inside it still migrates", async () => {
    const path = databaseFile()
    const root = synced(id("rooms"))
    const archive = retired(Migrations.member(root, "archive"), "local", true)
    const closed = draft(`${archive.id}:closed`)
    const open = draft(`${archive.id}:open`)
    await Effect.runPromise(
      onDevice(
        path,
        Migrations.registry({ stores: [closed, open] }),
        Effect.gen(function*() {
          yield* writeDraft(closed, note("a", 1))
          yield* writeDraft(open, note("b", 2))
        })
      )
    )

    const next = migratedDraft(open.id)
    const registry = Migrations.registry({ stores: [root, next], retired: [archive] })
    const result = await applyOn(path, registry)
    expect(result.collections).toEqual([
      {
        collection: closed.id,
        store: archive.id,
        outcome: "retired",
        from: 1,
        to: null,
        migrated: 0,
        kept: 1,
        dropped: 0
      },
      { collection: open.id, store: next.id, outcome: "migrated", from: 1, to: 2, migrated: 1, kept: 0, dropped: 0 }
    ])
  })
})
