import { Effect, Queue } from "effect"
import { expect, test } from "vitest"
import { type Batch, openReplay } from "../examples/shapeReplay.vibe"
import { ShapeSource } from "../src/index.ts"

const initial = { id: "a", text: "first" }

const open = Effect.gen(function*() {
  const batches = yield* Queue.unbounded<Batch>()
  const delivered: Array<Batch> = []
  const offsets: Array<string | null> = []
  const source: ShapeSource.Source = {
    request: (href) =>
      Effect.gen(function*() {
        const offset = new URL(href).searchParams.get("offset")
        const messages = yield* Queue.take(batches)
        delivered.push(messages)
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
  const apply = yield* openReplay(id, batches, initial).pipe(
    Effect.provideService(ShapeSource.ShapeSource, source)
  )
  return { apply, offsets, delivered }
})

test("a shape advances offsets across a deletion and a replacement at the same key", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { apply, offsets } = yield* open
    expect(yield* apply(2, { operation: "delete", value: initial })).toEqual([])
    const replacement = { id: "a", text: "replacement" }
    expect(yield* apply(3, { operation: "insert", value: replacement })).toEqual([["a", "replacement"]])
    expect(offsets).toEqual(["-1", "1_0", "2_0"])
  })))
})

test("one delivered transaction exposes both an update and a new row", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { apply, delivered } = yield* open
    const rows = yield* apply(
      9,
      { operation: "update", value: { id: "a", text: "edited" } },
      { operation: "insert", value: { id: "b", text: "new" } }
    )
    expect(delivered[1]?.map((message) => message.headers)).toEqual([
      { operation: "update", txids: [9] },
      { operation: "insert", txids: [9] }
    ])
    expect(rows).toEqual([["a", "edited"], ["b", "new"]])
  })))
})
