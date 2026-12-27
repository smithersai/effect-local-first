import type { PersistedCollectionPersistence } from "@tanstack/db-sqlite-persistence-core"
import { expect, test, vi } from "vitest"
import { EVICT_GENERATION, freshSnapshot, readEviction } from "../src/internal/eviction.ts"
import { fenced } from "../src/internal/fence.ts"

const controls = () => ({
  begin: vi.fn(() => {}),
  write: vi.fn((_message: object) => {}),
  truncate: vi.fn((_options?: object) => {}),
  commit: vi.fn((_signal?: AbortSignal): unknown => false),
  metadata: null
})

test("a rejected commit retains its signal and rejection before eviction", () => {
  const base = controls()
  const signal = AbortSignal.abort()
  expect(fenced(base, () => true).commit(signal)).toBe(false)
  expect(base.commit.mock.calls[0]![0]).toBe(signal)
})

test("a commit already handed to the core keeps its original receipt after eviction", async () => {
  let live = true
  const base = controls()
  let resolve!: (value: boolean) => void
  const pending = new Promise<boolean>((done) => (resolve = done))
  base.commit.mockReturnValue(pending)
  const source = fenced(base, () => live)
  const before = source.commit()
  live = false
  expect(source.commit()).toBe(true)
  expect(before).toBe(pending)
  resolve(false)
  expect(await before).toBe(false)
  expect(base.commit).toHaveBeenCalledTimes(1)
})

test("a thrown write escapes unchanged and does not disable the fence", () => {
  const base = controls()
  const error = new Error("write refused")
  base.write.mockImplementationOnce(() => {
    throw error
  })
  const source = fenced(base, () => true)
  expect(() => source.write({})).toThrow(error)
  const next = { id: 2 }
  source.write(next)
  expect(base.write.mock.calls[1]![0]).toBe(next)
})

test("captured methods check liveness at invocation, including after a reentrant eviction", () => {
  let live = true
  const base = controls()
  const { begin, write, commit } = fenced(base, () => live)
  base.begin.mockImplementation(() => {
    live = false
    write({ id: "nested" })
  })
  begin()
  expect(base.begin).toHaveBeenCalledOnce()
  expect(base.write).not.toHaveBeenCalled()
  expect(commit()).toBe(true)
})

test("a replacement writer can still truncate through shared controls with the original options", () => {
  const base = controls()
  const stale = fenced(base, () => false)
  const next = fenced(base, () => true)
  const options = { preserveMetadata: true }
  stale.truncate()
  next.truncate(options)
  expect(base.truncate).toHaveBeenCalledOnce()
  expect(base.truncate.mock.calls[0]![0]).toBe(options)
  expect(next.metadata).toBeNull()
})

test("metadata methods keep their receiver and numeric row keys distinct from text keys", () => {
  const row = {
    rows: new Map<string | number, unknown>(),
    set(key: string | number, value: unknown) {
      this.rows.set(key, value)
    },
    delete(key: string | number) {
      this.rows.delete(key)
    }
  }
  const source = fenced({ ...controls(), metadata: { row, collection: row } }, () => true)
  source.metadata.row.set(0, "numeric")
  source.metadata.row.set("0", "text")
  source.metadata.row.delete(0)
  expect([...row.rows]).toEqual([["0", "text"]])
})

const store = (loadCollectionMetadata: () => Promise<unknown>) =>
  ({ adapter: { loadCollectionMetadata } }) as unknown as PersistedCollectionPersistence

test("an adapter read error cannot masquerade as a known installed generation", async () => {
  const error = new Error("read failed")
  const persistence = store(async () => {
    throw error
  })
  await expect(readEviction(persistence, "notes", 1, "old")).rejects.toBe(error)
})

test("a failed scope resolution never consults the unscoped adapter", async () => {
  const load = vi.fn(async () => [])
  const error = new Error("wrong scope")
  const persistence = {
    ...store(load),
    resolvePersistenceForCollection: () => {
      throw error
    }
  }
  await expect(readEviction(persistence, "notes", 2, null)).rejects.toBe(error)
  expect(load).not.toHaveBeenCalled()
})

test("a resume record alone cannot stand in for an eviction marker", async () => {
  const persistence = store(async () => [{ key: "electric:resume", value: "resume" }])
  expect(await readEviction(persistence, "notes", 1, "old")).toBeNull()
})

test("successive lock acquisitions reread generation even when the adapter is reused", async () => {
  let generation = "first"
  const persistence = store(async () => [{ key: EVICT_GENERATION, value: generation }])
  const first = await readEviction(persistence, "notes", 1, null)
  generation = "second"
  expect(first).toBe("first")
  expect(await readEviction(persistence, "notes", 1, first)).toBe("second")
})

test("reset shadows a broken resume read without masking unrelated storage failures", () => {
  const failure = new Error("unreadable")
  const get = vi.fn((_key: string) => {
    throw failure
  })
  const read = freshSnapshot(get)
  expect(read("electric:resume")).toMatchObject({ kind: "reset" })
  expect(get).not.toHaveBeenCalled()
  expect(() => read("electric:resume:other")).toThrow(failure)
})

test("reset timestamps stay ahead of a resume written in the same clock tick", () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(123)
  try {
    const read = freshSnapshot(() => undefined)
    expect(read("electric:resume")).toEqual({ kind: "reset", updatedAt: 124 })
    now.mockReturnValue(200)
    expect(read("electric:resume")).toEqual({ kind: "reset", updatedAt: 201 })
  } finally {
    now.mockRestore()
  }
})
