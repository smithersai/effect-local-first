// Executed inside the fresh packed consumer. Each worker owns both SQLite files
// exclusively until it exits. No worker inherits an executor, receipt or lock.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Collection, Outbox } from "@smthrs/effect-tanstack-db"
import { startOfflineExecutor } from "@tanstack/offline-transactions"
import { Context, Effect, Layer, Schema } from "effect"

const seed = Number(process.env.OUTBOX_SEED ?? 20261228)
assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff)
let state = seed
const draw = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n
const alphabet = ["a", "λ", "\n", "\t", "\\", '"', "🐝", "e\u0301", "0", " "]
const row = id => ({
  id, value: draw(1_000_000) - 500_000,
  text: Array.from({ length: draw(64) }, () => alphabet[draw(alphabet.length)]).join("")
})
const pending = Array.from({ length: 16 }, (_, i) => row(`note-${i}`))
const other = row("other")
const tail = row("tail")
const final = row("final")

function sqliteStorage(db) {
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)")
  const put = db.prepare("INSERT OR REPLACE INTO kv VALUES(?, ?)")
  return {
    withLock: (name, action) => navigator.locks.request(name, action),
    get: async key => db.prepare("SELECT v FROM kv WHERE k=?").get(key)?.v ?? null,
    set: async (key, value) => void put.run(key, value),
    setMany: async entries => {
      db.exec("BEGIN IMMEDIATE")
      try {
        for (const entry of entries) put.run(...entry)
        db.exec("COMMIT")
      } catch (error) {
        db.exec("ROLLBACK")
        throw error
      }
    },
    delete: async key => void db.prepare("DELETE FROM kv WHERE k=?").run(key),
    clear: async () => db.exec("DELETE FROM kv"),
    // Deliberately enumerate in reverse insertion order to exercise admission order.
    keys: async () => db.prepare("SELECT k FROM kv ORDER BY rowid DESC").all().map(r => r.k)
  }
}

async function worker(phase) {
  const queue = new DatabaseSync("queue.sqlite")
  const ledger = new DatabaseSync("ledger.sqlite")
  ledger.exec(`
    CREATE TABLE IF NOT EXISTS attempts(owner TEXT, key TEXT, payload TEXT);
    CREATE TABLE IF NOT EXISTS applied(owner TEXT, key TEXT, payload TEXT, PRIMARY KEY(owner, key));
  `)
  const storage = sqliteStorage(queue)
  const owner = phase === "other" ? "bob" : "alice"
  const committed = Promise.withResolvers()
  const save = ({ idempotencyKey, rows }) => Effect.gen(function*() {
    const entry = [owner, idempotencyKey, JSON.stringify(rows)]
    ledger.prepare("INSERT INTO attempts VALUES(?, ?, ?)").run(...entry)
    ledger.prepare("INSERT OR IGNORE INTO applied VALUES(?, ?, ?)").run(...entry)
    if (phase === "crash") {
      // Keep the executor between a committed external effect and its acknowledgement.
      committed.resolve()
      yield* Effect.never
    }
  })
  try {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const notes = yield* Collection.local({
        id: "notes", getKey: note => note.id,
        schema: Schema.Struct({ id: Schema.String, value: Schema.Number, text: Schema.String })
      })
      const context = yield* Layer.build(Outbox.layer({
        start: startOfflineExecutor, collections: { notes }, storage,
        principal: { now: () => owner, ownsUnstamped: () => false },
        mutations: { save }, online: Outbox.Online.always()
      }))
      const outbox = Context.get(context, Outbox.Outbox)
      const batch = { crash: pending, other: [other], drain: [tail], reopen: [final] }[phase]
      for (const note of batch) {
        const write = yield* outbox.transact("save", { idempotencyKey: note.id }, Effect.asVoid(notes.insert(note)))
        yield* write.admitted
        if (phase !== "crash") yield* write.settled
      }
      if (phase === "crash") {
        yield* Effect.promise(() => committed.promise)
        process.kill(process.pid, "SIGKILL")
      }
    })))
  } finally {
    queue.close()
    ledger.close()
  }
}

function restartTest() {
  const cwd = mkdtempSync(join(tmpdir(), "outbox-restart-"))
  const run = phase => {
    const child = spawnSync(process.execPath, [import.meta.filename, phase], {
      cwd, encoding: "utf8", timeout: 30_000
    })
    assert.ifError(child.error)
    const output = `${phase}, seed ${seed}\n${child.stdout}\n${child.stderr}`
    assert.equal(child.signal, phase === "crash" ? "SIGKILL" : null, output)
    assert.equal(child.status, phase === "crash" ? null : 0, output)
  }
  const read = (name, sql) => {
    const db = new DatabaseSync(join(cwd, name + ".sqlite"), { readOnly: true })
    try {
      return db.prepare(sql).all()
    } finally {
      db.close()
    }
  }
  const queued = () => read("queue", "SELECT k,v FROM kv WHERE k LIKE 'tx:%' ORDER BY rowid")
  const deliveries = table => read("ledger", `SELECT * FROM ${table} ORDER BY rowid`)
    .map(({ owner, key, payload }) => [owner, key, JSON.parse(payload)])
  const event = note => [note === other ? "bob" : "alice", note.id, [note]]
  try {
    console.log("Packed SQLite outbox restart, seed", seed)
    run("crash")
    const before = queued()
    assert.equal(before.length, pending.length)
    assert.deepEqual(deliveries("attempts"), [event(pending[0])])
    run("other")
    assert.deepEqual(queued(), before)
    const prefix = [pending[0], other]
    assert.deepEqual(deliveries("attempts"), prefix.map(event))
    run("drain")
    assert.deepEqual(queued(), [])
    const attempts = [...prefix, ...pending, tail]
    const applied = [...prefix, ...pending.slice(1), tail]
    assert.deepEqual(deliveries("attempts"), attempts.map(event))
    assert.deepEqual(deliveries("applied"), applied.map(event))
    run("reopen")
    assert.deepEqual(queued(), [])
    assert.deepEqual(deliveries("attempts"), [...attempts, final].map(event))
    assert.deepEqual(deliveries("applied"), [...applied, final].map(event))
    console.log("Packed SQLite outbox restart passed")
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

if (process.argv[2]) await worker(process.argv[2])
else restartTest()
