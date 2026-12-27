import { Effect } from "effect"
import { expect, test } from "vitest"
import { Collection, LiveQuery, Query } from "../src/index.ts"
import { id, Note, note } from "./fixtures.ts"

const open = Effect.gen(function*() {
  const source = yield* Collection.local({
    id: id("rank"),
    schema: Note,
    getKey: (row) => row.id,
    initialData: [note("a", 3), note("b", 2), note("c", 1), note("d", 0)]
  })
  const view = yield* LiveQuery.make((q) =>
    q.from({ row: source.tanstack }).where(({ row }) => Query.gt(row.n, 0))
      .orderBy(({ row }) => row.n, "desc").limit(2)
  )
  yield* view.preload
  const ids = Effect.map(view.toArray, (rows) => rows.map(({ id }) => id))
  expect(yield* ids).toEqual(["a", "b"])
  return { source, view, ids }
})

test("a row crossing the predicate displaces the boundary row and restores it on exit", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { source, ids } = yield* open
    yield* (yield* source.update("d", (draft) => {
      draft.n = 4
    })).persisted
    expect(yield* ids).toEqual(["d", "a"])
    yield* (yield* source.update("d", (draft) => {
      draft.n = 0
    })).persisted
    expect(yield* ids).toEqual(["a", "b"])
  })))
})

test("a bulk delete refills the ranked window and a recycled key takes its new rank", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { source, ids } = yield* open
    yield* (yield* source.delete(["a", "b"])).persisted
    expect(yield* ids).toEqual(["c"])
    yield* (yield* source.insert(note("b", 6, "new"))).persisted
    expect(yield* ids).toEqual(["b", "c"])
  })))
})

test("widening after a hidden reorder reads the latest rank and keeps the filter", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { source, view, ids } = yield* open
    yield* view.setWindow({ limit: 1 })
    yield* (yield* source.update("c", (draft) => {
      draft.n = 2.5
    })).persisted
    expect(yield* ids).toEqual(["a"])
    yield* view.setWindow({ limit: 4 })
    expect(yield* ids).toEqual(["a", "c", "b"])
  })))
})
