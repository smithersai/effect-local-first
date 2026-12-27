import { Effect, Queue, Schema } from "effect"
import { expect, test } from "vitest"
import { ElectricCollection, ShapeSource } from "../src/index.ts"

const Note = Schema.Struct({ id: Schema.String, text: Schema.String })
const change = (operation: string, id: string, text: string, txid: number) => ({
  key: `"notes"/"${id}"`,
  value: { id, text },
  headers: { operation, txids: [txid] }
})

const open = Effect.gen(function*() {
  const batches = yield* Queue.unbounded<Array<object>>()
  const offsets: Array<string | null> = []
  const source: ShapeSource.Source = {
    request: (href) =>
      Effect.gen(function*() {
        const offset = new URL(href).searchParams.get("offset")
        const messages = yield* Queue.take(batches)
        offsets.push(offset)
        return Response.json([...messages, { headers: { control: "up-to-date" } }], {
          headers: {
            "electric-handle": "notes",
            "electric-offset": `${offsets.length}_0`,
            "electric-cursor": String(offsets.length),
            "electric-schema": JSON.stringify({ id: { type: "text" }, text: { type: "text" } })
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
  yield* Queue.offer(batches, [change("insert", "a", "first", 1)])
  yield* notes.preload
  const apply = (txid: number, messages: Array<object>) =>
    Effect.gen(function*() {
      yield* Queue.offer(batches, messages)
      yield* notes.awaitTxId(txid, "3 seconds")
      return (yield* notes.toArray).map(({ id, text }) => [id, text]).sort()
    })
  return { apply, offsets }
})

test("a shape advances offsets across a deletion and a replacement at the same key", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { apply, offsets } = yield* open
    expect(yield* apply(2, [change("delete", "a", "first", 2)])).toEqual([])
    expect(yield* apply(3, [change("insert", "a", "replacement", 3)])).toEqual([["a", "replacement"]])
    expect(offsets).toEqual(["-1", "1_0", "2_0"])
  })))
})

test("one delivered transaction exposes both an update and a new row", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { apply } = yield* open
    expect(yield* apply(9, [change("update", "a", "edited", 9), change("insert", "b", "new", 9)]))
      .toEqual([["a", "edited"], ["b", "new"]])
  })))
})
