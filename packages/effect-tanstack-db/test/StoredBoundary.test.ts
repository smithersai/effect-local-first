import { DatabaseSync } from "node:sqlite"
import { expect, test } from "vitest"
import { decodeStored, encodeKey, encodeStored, quote } from "../src/internal/stored.ts"

const tag = "__tanstack_db_persisted_type__"
const round = (input: unknown) => decodeStored(encodeStored(input))

test("an invalid date tag maps to null without erasing the rest of a row", () => {
  expect(decodeStored(JSON.stringify({ id: 1, at: { [tag]: "date", value: "invalid" } })))
    .toStrictEqual({ id: 1, at: null })
})

test("a malformed bigint cannot silently become a rounded number", () => {
  expect(() => decodeStored(JSON.stringify({ [tag]: "bigint", value: "1.25" }))).toThrow(SyntaxError)
})

test("a future tag nested in an array refuses the complete migration document", () => {
  const text = JSON.stringify([{ a: 1 }, [{ [tag]: "future", value: "opaque" }]])
  expect(() => decodeStored(text)).toThrow("unreadable stored value: future")
})

test("a tag-shaped object with a non-text payload is decoded as a record", () => {
  const value = { [tag]: "date", value: { [tag]: "bigint", value: "123" } }
  expect(decodeStored(JSON.stringify(value))).toStrictEqual({ [tag]: "date", value: 123n })
})

test("undefined fields are omitted but array indices preserve their positions", () => {
  expect(round({ a: undefined, b: [undefined, 0, null, false] })).toStrictEqual({ b: [null, 0, null, false] })
})

test("encoding ignores inherited row fields and includes own enumerable fields", () => {
  const value = Object.assign(Object.create({ inherited: 1 }), { own: "visible" })
  Object.defineProperty(value, "hidden", { value: 2 })
  expect(round(value)).toStrictEqual({ own: "visible" })
})

test("native date values preserve milliseconds and timezone rollover independently of date-like text", () => {
  const stamp = "2026-01-01T00:10:30.123+08:00"
  const row = round({ date: new Date(stamp), stamp })
  expect(row).toStrictEqual({ date: new Date("2025-12-31T16:10:30.123Z"), stamp })
})

test("repeated values in a document do not become shared references when decoded", () => {
  const nested = { size: 12n }
  const rows = round([nested, nested]) as Array<typeof nested>
  expect(rows).toStrictEqual([nested, nested])
  expect(rows[0]).not.toBe(rows[1])
})

test("escaping a user tag remains stable across nested re-encodings", () => {
  for (const kind of ["string", "date", "nan", "bigint", "-infinity", "future"]) {
    let row: unknown = { [tag]: kind, value: "not a scalar" }
    for (let depth = 0; depth < 8; depth++) {
      row = { [tag]: kind, value: [row] }
      const encoded = encodeStored(row)
      expect(decodeStored(encoded)).toStrictEqual(row)
      expect(encodeStored(decodeStored(encoded))).toBe(encoded)
    }
  }
})

test("signed wide integers round trip across and beyond the safe JSON integer range", () => {
  for (let bits = 0n; bits <= 256n; bits += 4n) {
    const n = 1n << bits
    const values = [n - 1n, n, n + 1n, -n, -n - 1n]
    expect(round(values)).toStrictEqual(values)
  }
})

test("text keys cannot collide with numeric keys or keys that already contain a storage prefix", () => {
  const keys = new Set<string | number>()
  for (let n = -50; n <= 50; n++) {
    for (const key of [n, String(n), `n:${n}`, `s:${n}`, `s:n:${n}`]) keys.add(key)
  }
  expect(new Set([...keys].map(encodeKey)).size).toBe(keys.size)
})

test("quoted migration identifiers round trip through SQLite as a single exact column name", () => {
  const database = new DatabaseSync(":memory:")
  try {
    for (const left of ["", "\"", "a.b", "select", "咖啡"]) {
      for (const right of ["\"", "\"\"", " ", "note"]) {
        const key = left + right
        const statement = database.prepare(`select 1 as ${quote(key)}`)
        expect(statement.columns().map((column) => column.name)).toEqual([key])
      }
    }
  } finally {
    database.close()
  }
})
