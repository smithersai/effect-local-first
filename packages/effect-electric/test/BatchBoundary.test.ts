import { expect, test } from "vitest"
import { rowsIn } from "../src/internal/Batch.ts"

const row = { key: "a", headers: { operation: "update" }, value: { id: "a" } }
const control = { headers: { control: "up-to-date" } }
const event = { headers: { event: "move-out", patterns: [{ pos: 0, value: "a" }] } }
const count = (...messages: Array<unknown>) => rowsIn(JSON.stringify(messages))

test("a change without a key cannot fall through to its control header", () => {
  expect(count({ headers: { operation: "insert", control: "up-to-date" }, value: {} })).toBeUndefined()
})

test("a keyed event cannot hide a missing operation", () => {
  expect(count({ ...event, key: "a", value: {} })).toBeUndefined()
})

test("an incomplete snapshot cannot masquerade as a valid move", () => {
  expect(count({ headers: { ...event.headers, control: "snapshot-end" } })).toBeUndefined()
})

test("change documents are opaque even when a column resembles an invalid wire message", () => {
  expect(count({ ...row, value: { headers: null, old_value: [null], tags: false, nested: [event] } })).toBe(1)
})

test("move patterns require text values even at valid positions", () => {
  expect(count({ headers: { event: "move-in", patterns: [{ pos: 1, value: 42 }] } })).toBeUndefined()
})

test("a nullable old row is different from an absent old row", () => {
  expect(count(row)).toBe(1)
  expect(count({ ...row, old_value: null })).toBeUndefined()
})

test("active conditions must be booleans rather than wire-format integers", () => {
  expect(count({ ...row, headers: { ...row.headers, active_conditions: [true, 0] } })).toBeUndefined()
})

test("a malformed removal invalidates an otherwise valid tag update", () => {
  expect(count({ ...row, headers: { ...row.headers, tags: ["new"], removed_tags: ["old", null] } })).toBeUndefined()
})

test("a must-refetch boundary still requires an unsigned global LSN", () => {
  expect(count({ headers: { control: "must-refetch", global_last_seen_lsn: 23 } })).toBeUndefined()
})

test("every partition of a mixed stream preserves its total change count", () => {
  const messages = Array.from({ length: 35 }, (_, i) => [row, event, row, control, event][i % 5])
  for (let cut = 0; cut <= messages.length; cut++) {
    const left = count(...messages.slice(0, cut))
    const right = count(...messages.slice(cut))
    expect([left, right]).not.toContain(undefined)
    expect(left! + right!).toBe(14)
  }
})

test("a corrupt tag anywhere in a long batch invalidates its entire offset", () => {
  const messages = Array.from({ length: 25 }, (_, i) => i % 2 ? event : row)
  for (let i = 0; i <= messages.length; i++) {
    const malformed = { ...row, headers: { ...row.headers, tags: ["a", 1] } }
    expect(count(...messages.slice(0, i), malformed, ...messages.slice(i))).toBeUndefined()
  }
})

test("no strict prefix of a serialized batch with escaped delimiters can advance the cursor", () => {
  const body = JSON.stringify([{ ...row, value: { text: "\"]},[{🚲", lines: "x\ny" } }, event, control])
  expect(rowsIn(body)).toBe(1)
  for (let length = 0; length < body.length; length++) expect(rowsIn(body.slice(0, length))).toBeUndefined()
})
