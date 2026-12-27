import { expect, test } from "vitest"
import { decodeStored, encodeStored } from "../src/internal/stored.ts"

const rows = Array.from({ length: 100 }, (_, id) => ({
  id,
  history: [{ time: new Date(1_700_000_000_000 + id), amount: (1n << 80n) + BigInt(id) }],
  values: [NaN, Infinity, -Infinity, null],
  __tanstack_db_persisted_type__: "app"
}))
const encoded = rows.map(encodeStored)

test("read a page of tagged migration documents", async ({ bench }) => {
  expect(encoded.map(decodeStored)).toStrictEqual(rows)
  await bench("decode dates, wide integers, non-finites and escaped fields", () => {
    encoded.map(decodeStored)
  }).run({ time: 120, warmupTime: 30 })
})

test("serialize an upgraded page before SQLite writes", async ({ bench }) => {
  const upgraded = rows.map((row) => ({ ...row, version: 2 }))
  expect(upgraded.map(encodeStored).map(decodeStored)).toStrictEqual(upgraded)
  await bench("encode migrated objects as separate records", () => {
    upgraded.map(encodeStored)
  }).run({ time: 120, warmupTime: 30 })
})
