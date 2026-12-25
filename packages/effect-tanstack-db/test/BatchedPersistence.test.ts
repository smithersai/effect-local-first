import { createBrowserWASQLitePersistence } from "@tanstack/browser-db-sqlite-persistence"
import { createPersistedTableName } from "@tanstack/db-sqlite-persistence-core"
import { Effect, Exit, Layer } from "effect"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { describe, expect, test } from "vitest"
import { Collection, Persistence } from "../src/index.ts"
import { databaseFile, id, Note, note, persistenceOn } from "./fixtures.ts"

// The patched persistence sends schema and restore reads in batches, to a host that takes a whole batch at once (a
// database in a worker) or one statement at a time. Every collection of a program shares the one connection, so what a
// failed batch leaves behind reaches all of them. Each test closes nothing before it looks: closing a connection rolls
// back whatever it left open, which would hide a missing ROLLBACK.

type Statement = { readonly sql: string; readonly params?: ReadonlyArray<unknown> }

/** One SQLite connection; `before` sees each statement as it runs and may throw to refuse it. */
const connection = (path: string, whole: boolean, before: (sql: string) => void = () => {}) => {
  const database = new DatabaseSync(path)
  const run = ({ sql, params = [] }: Statement): ReadonlyArray<unknown> => {
    before(sql)
    const statement = database.prepare(sql)
    if (statement.columns().length > 0) return statement.all(...params as Array<SQLInputValue>)
    statement.run(...params as Array<SQLInputValue>)
    return []
  }
  // Each call is a round trip, as to a database in a worker, so other work of the program runs between two calls.
  const trip = () => new Promise<void>((resume) => setImmediate(resume))
  return {
    database,
    host: {
      execute: async <T>(sql: string, params: ReadonlyArray<unknown> = []) => {
        await trip()
        return run({ sql, params }) as ReadonlyArray<T>
      },
      ...(whole ?
        {
          executeBatch: async (statements: ReadonlyArray<Statement>) => {
            await trip()
            return statements.map(run)
          }
        } :
        {}),
      close: () => database.close()
    }
  }
}

const layerOf = (host: ReturnType<typeof connection>["host"]) =>
  Persistence.layer({ open: () => host, make: (database) => createBrowserWASQLitePersistence({ database }) })

const notes = (name: string) =>
  Collection.persisted({ id: name, schema: Note, getKey: (row) => row.id, schemaVersion: 1 })

const rows = (collection: Collection.Collection<Note, string>) =>
  Effect.map(collection.toArray, (all) => all.map(({ id, n }) => `${id}:${n}`).sort())

/** What the next program, over a connection of its own, restores. */
const reload = (path: string, name: string) =>
  Effect.runPromise(
    Effect.scoped(Effect.gen(function*() {
      const collection = yield* notes(name)
      yield* collection.restored
      return yield* rows(collection)
    })).pipe(Effect.provide(persistenceOn(path)))
  )

const columns = (database: DatabaseSync, table: string) =>
  database.prepare(`PRAGMA table_info(${table})`).all().map(({ name }) => name)

describe.each([
  { host: "takes a whole batch", whole: true },
  { host: "takes one statement at a time", whole: false }
])("over a database that $host", ({ whole }) => {
  test("a collection whose tables fail half made harms neither its neighbour's write nor its own retry", async () => {
    const path = databaseFile()
    const healthy = id("healthy")
    const failing = id("failing")
    const table = createPersistedTableName(failing)
    const armed = { now: false }
    let duringBootstrap: () => void = () => {}
    const { database, host } = connection(path, whole, (sql) => {
      if (!armed.now) return
      if (sql.includes(table) && /^CREATE TABLE/.test(sql)) duringBootstrap()
      if (/^CREATE TRIGGER/.test(sql.trim())) {
        armed.now = false
        throw new Error("disk full")
      }
    })
    await Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        // A second persistence over the same connection: only the connection's own queue keeps their statements apart.
        const other = yield* Layer.build(layerOf(host))
        const neighbour = yield* notes(healthy).pipe(Effect.provide(other))
        yield* neighbour.restored
        yield* Effect.flatMap(neighbour.insert(note("before", 1)), (write) => write.persisted)

        // The neighbour writes while the failing collection's transaction is open on their shared connection.
        let write: Promise<void> | undefined
        duringBootstrap = () => {
          write = Effect.runPromise(
            Effect.flatMap(neighbour.insert(note("during", 2)), (written) => Effect.asVoid(written.persisted))
          )
        }
        armed.now = true
        const refused = yield* Effect.scoped(
          Effect.flatMap(notes(failing), (collection) => Effect.exit(collection.restored))
        )
        expect(Exit.isFailure(refused)).toBe(true)
        expect(write).toBeDefined()
        yield* Effect.promise(() => write!)

        expect(database.isTransaction).toBe(false)
        expect(database.prepare("SELECT name FROM sqlite_master WHERE name = ?").get(table)).toBeUndefined()

        const retried = yield* notes(failing)
        yield* retried.restored
        yield* Effect.flatMap(retried.insert(note("retried", 3)), (written) => written.persisted)
      })).pipe(Effect.provide(layerOf(host)))
    )
    expect(await reload(path, healthy)).toEqual(["before:1", "during:2"])
    expect(await reload(path, failing)).toEqual(["retried:3"])
  })

  test("a database that couldn't be set up once is set up by the next collection to open", async () => {
    const path = databaseFile()
    const name = id("after-setup")
    let refusals = 0
    const { database, host } = connection(path, whole, (sql) => {
      if (refusals === 0 && /^CREATE TABLE IF NOT EXISTS leader_term/.test(sql.trim())) {
        refusals++
        throw new Error("database is busy")
      }
    })
    await Effect.runPromise(
      Effect.scoped(Effect.gen(function*() {
        const refused = yield* Effect.scoped(
          Effect.flatMap(notes(id("before-setup")), (collection) => Effect.exit(collection.restored))
        )
        expect(refusals).toBe(1)
        expect(Exit.isFailure(refused)).toBe(true)
        expect(database.isTransaction).toBe(false)
        // Nothing of the refused setup stays, although the statements before the refusal had run.
        expect(database.prepare("SELECT name FROM sqlite_master").all()).toEqual([])

        const collection = yield* notes(name)
        yield* collection.restored
        yield* Effect.flatMap(collection.insert(note("a", 1)), (written) => written.persisted)
      })).pipe(Effect.provide(layerOf(host)))
    )
    expect(await reload(path, name)).toEqual(["a:1"])
  })

  test("a database an older release made gains the columns it lacks and keeps its rows", async () => {
    const path = databaseFile()
    const name = id("older")
    const open = (write: Note) => {
      const { host } = connection(path, whole)
      return Effect.runPromise(
        Effect.scoped(Effect.gen(function*() {
          const collection = yield* notes(name)
          yield* collection.restored
          const restored = yield* rows(collection)
          yield* Effect.flatMap(collection.insert(write), (written) => written.persisted)
          return restored
        })).pipe(Effect.provide(layerOf(host)))
      )
    }
    await open(note("a", 1))
    // The three tables whose later columns the persistence adds, as they were before those columns.
    const added = {
      cache_generation_claim: ["logical_id", "expires_at_ms"],
      applied_tx: ["replay_json", "replay_requires_full_reload"],
      collection_version: ["key_set_evidence_available", "key_set_evidence_incompatible"]
    }
    const older = new DatabaseSync(path)
    try {
      for (const { name } of older.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) {
        older.exec(`DROP TRIGGER "${String(name)}"`)
      }
      for (const [table, names] of Object.entries(added)) {
        for (const column of names) older.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`)
        expect(columns(older, table)).not.toEqual(expect.arrayContaining(names))
      }
    } finally {
      older.close()
    }

    expect(await open(note("b", 2))).toEqual(["a:1"])
    const upgraded = new DatabaseSync(path)
    try {
      for (const [table, names] of Object.entries(added)) {
        expect(columns(upgraded, table)).toEqual(expect.arrayContaining(names))
      }
    } finally {
      upgraded.close()
    }
    expect(await reload(path, name)).toEqual(["a:1", "b:2"])
  })

  test("a program left on an older schema version can't take the leadership term a newer one holds", async () => {
    const path = databaseFile()
    const name = id("term")
    const { database, host } = connection(path, whole)
    try {
      const at = (schemaVersion: number) => {
        const { adapter } = createBrowserWASQLitePersistence({ database: host })
          .resolvePersistenceForCollection!({ collectionId: name, mode: "sync-present", schemaVersion })
        return (observed: number) => adapter.reserveLeadershipTerm!({ kind: "eager", collectionId: name }, observed)
      }
      const term = () =>
        database.prepare("SELECT latest_term AS term FROM leader_term WHERE collection_id = ?").get(name)?.["term"]
      const older = at(1)
      expect(await older(0)).toMatchObject({ latestTerm: 1 })
      // A term another program was seen to hold is passed, and a lower one never moves the stored term back.
      expect(await older(5)).toMatchObject({ latestTerm: 6 })
      expect(await older(2)).toMatchObject({ latestTerm: 7 })

      const newer = at(2)
      const { latestTerm } = await newer(7)
      expect(term()).toBe(latestTerm)
      await expect(older(50)).rejects.toThrow("Schema version mismatch")
      expect(term()).toBe(latestTerm)
      expect(await newer(latestTerm)).toMatchObject({ latestTerm: latestTerm + 1 })
    } finally {
      database.close()
    }
  })

  test("a restart resumes from the exact stream position, cursor and rows of the last commit", async () => {
    const path = databaseFile()
    const name = id("resume")
    const target = { kind: "eager", collectionId: name } as const
    const { database, host } = connection(path, whole)
    try {
      const at = (schemaVersion: number) =>
        createBrowserWASQLitePersistence({ database: host })
          .resolvePersistenceForCollection!({ collectionId: name, mode: "sync-present", schemaVersion }).adapter
      const writer = at(1)
      const commit = (term: number, seq: number, rowVersion: number, row: Note, cursor: string) =>
        writer.applyCommittedTx(target, {
          txId: `${term}/${seq}`,
          term,
          seq,
          rowVersion,
          mutations: [{ type: "insert", key: row.id, value: row }],
          collectionMetadataMutations: [{ type: "set", key: "cursor", value: cursor }]
        })
      // The earlier term reached a higher sequence: the position is the latest term's own, not the highest stored.
      await commit(2, 40, 8, note("a", 1), "offset-a")
      await commit(3, 4, 9, note("b", 2), "offset-b")

      const position = { latestTerm: 3, latestSeq: 4, latestRowVersion: 9 }
      const cursor = [{ key: "cursor", value: "offset-b" }]
      const restarted = at(1)
      const snapshot = await restarted.loadResumeSnapshot(target)
      expect(snapshot).toMatchObject({ ...position, resetEpoch: 0, collectionMetadata: cursor })
      expect(snapshot.rows.map(({ key, value }) => [key, value]).sort()).toEqual([
        ["a", note("a", 1)],
        ["b", note("b", 2)]
      ])
      expect(await restarted.getStreamPosition!(target)).toEqual(position)
      expect(await restarted.loadCollectionMetadata!(target)).toEqual(cursor)

      // A newer build resets the collection, and the older program must not resume over what it now holds.
      expect(await at(2).loadResumeSnapshot(target)).toMatchObject({ rows: [], collectionMetadata: [], resetEpoch: 1 })
      await expect(restarted.loadResumeSnapshot(target)).rejects.toThrow("Schema version mismatch")
      await expect(restarted.loadCollectionMetadata!(target)).rejects.toThrow("Schema version mismatch")
      await expect(restarted.getStreamPosition!(target)).rejects.toThrow("Schema version mismatch")
    } finally {
      database.close()
    }
  })
})
