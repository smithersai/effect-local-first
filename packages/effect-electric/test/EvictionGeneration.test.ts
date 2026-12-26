import type { PersistedCollectionPersistence } from "@tanstack/db-sqlite-persistence-core"
import { expect, test } from "vitest"
import { EVICT_GENERATION, evictionGeneration, freshSnapshot, readEviction } from "../src/internal/eviction.ts"

test("a legacy store without metadata retains its last observed wipe", async () => {
  const store = { adapter: {} } as PersistedCollectionPersistence
  expect(await readEviction(store, "notes", 1, "previous")).toBe("previous")
})

test("the scoped adapter wins over stale local metadata", async () => {
  const store = {
    resolvePersistenceForCollection: (request: unknown) => {
      expect(request).toEqual({ collectionId: "notes", mode: "sync-present", schemaVersion: 3 })
      return {
        adapter: {
          loadCollectionMetadata: async (target: unknown) => {
            expect(target).toEqual({ kind: "eager", collectionId: "notes" })
            return [{ key: "electric:resume", value: {} }, { key: EVICT_GENERATION, value: "new" }]
          }
        }
      }
    }
  } as unknown as PersistedCollectionPersistence
  expect(await readEviction(store, "notes", 3, "old")).toBe("new")
})

test("an empty table has no wipe even when this tab remembers one", async () => {
  const store = { adapter: { loadCollectionMetadata: async () => [] } } as unknown as PersistedCollectionPersistence
  expect(await readEviction(store, "notes", 1, "old")).toBeNull()
})

test("malformed generations are not durable markers", () => {
  for (const value of [null, undefined, 0, {}, ["id"]]) expect(evictionGeneration(value)).toBeNull()
})

test("a fresh snapshot does not change unrelated metadata or persist a reset", () => {
  const metadata = new Map<string, unknown>([["electric:resume", { kind: "resume" }], [EVICT_GENERATION, "g"]])
  const read = freshSnapshot((key) => metadata.get(key))
  expect(read("electric:resume")).toMatchObject({ kind: "reset" })
  expect(read(EVICT_GENERATION)).toBe("g")
  expect(read("other")).toBeUndefined()
  expect(metadata.get("electric:resume")).toEqual({ kind: "resume" })
})
