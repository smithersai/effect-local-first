import { expect, test } from "vitest"
import { rowsIn } from "../src/internal/Batch.ts"
import { fenced } from "../src/internal/fence.ts"

const changes = Array.from({ length: 128 }, (_, pos) => ({ pos, value: String(pos) }))
const moves = JSON.stringify([
  { headers: { event: "move-out", patterns: changes } },
  { headers: { event: "move-in", patterns: changes } },
  { headers: { control: "snapshot-end", xmin: "1", xmax: "129", xip_list: changes.map(({ value }) => value) } }
])

test("validate a partition change followed by a snapshot boundary", async ({ bench }) => {
  expect(rowsIn(moves)).toBe(0)
  await bench("validate move patterns and snapshot transactions", () => {
    rowsIn(moves)
  }).run({ time: 120, warmupTime: 30 })
})

test("fence a batch evicted during row application", async ({ bench }) => {
  let applied = 0
  const source = fenced({
    begin: () => {},
    write: (_row: object) => void applied++,
    truncate: () => {},
    commit: (): boolean => false
  }, () => applied < 64)
  const replay = () => {
    applied = 0
    source.begin()
    for (const change of changes) source.write(change)
    return source.commit()
  }
  expect(replay()).toBe(true)
  expect(applied).toBe(64)
  await bench("apply prefix and discard tail", () => {
    replay()
  }).run({ time: 120, warmupTime: 30 })
})
