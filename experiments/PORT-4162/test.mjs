import assert from "node:assert/strict"
import { test } from "node:test"
import { scan } from "./replica.mjs"
import { change, encode, end, makeBody, modes, seed, session } from "./runner.mjs"

async function fingerprint(s, first, n) {
  const rows = []
  for (let i = first; i < n; i += 40) rows.push(...(await s.view(i, Math.min(40, n - i))).rows)
  return rows
}

for (const mode of modes) {
  test(mode + ": late failures leave rows and cursor intact; retry is exact", async () => {
    const s = await session(mode)
    const wire = items => encode(JSON.stringify(items))
    try {
      assert.deepEqual(await s.apply(seed.slice(0), 0, 1), { ok: true })
      const before = await fingerprint(s, 0, 100)
      assert.deepEqual(before[0], { id: "0", title: "Cached 0", done: false })
      for (const [bytes, reason] of [
        [makeBody(600, true), "wire"],
        [wire([change("delete", 1), change("update", 3, { done: "bad" }), end]), "row"],
        [wire([change("delete", 1), { headers: { control: "must-refetch" } }, end]), "wire"],
        [encode(JSON.stringify([change("delete", 1)]).slice(0, -1) + ",]"), "wire"]
      ]) {
        assert.deepEqual(await s.apply(bytes, 1, 2), { ok: false, reason })
        assert.deepEqual(await fingerprint(s, 0, 100), before)
        assert.equal((await s.view()).cursor, 1)
        assert.equal((await s.view()).size, 100)
      }
      const delta = [change("delete", 1), change("update", 0, { done: true }),
        change("insert", 100, { title: "New 📋", done: false }), end]
      assert.deepEqual(await s.apply(wire(delta), 1, 2), { ok: true })
      const expected = [{ ...before[0], done: true }, ...before.slice(2),
        { id: "100", title: "New 📋", done: false }]
      assert.deepEqual(await fingerprint(s, 0, 110), expected)
      assert.deepEqual(await s.apply(wire(delta), 1, 2), { ok: false, reason: "cursor" })
      assert.deepEqual(await s.apply(wire([]), 2, 3), { ok: true })
      assert.deepEqual(await s.view(100, 2), { cursor: 3, size: 100, rows: [expected.at(-1)] })
    } finally { await s.close() }
  })
}
test("split every byte including UTF-8 and escapes; reject broken array framing", async () => {
  const valid = [change("insert", 1, { title: 'é 📋 "\\" \\\\ } {', done: true, extra: [[{}]] }), end]
  const input = new Uint8Array(encode(" \n" + JSON.stringify(valid) + "\t "))
  for (let quantum = 1; quantum <= 48; quantum++) {
    const got = []
    await scan(input, x => got.push(x), async () => {}, quantum)
    assert.deepEqual(got, valid)
  }
  for (const s of ["", "{}", "[7]", "[null]", "[{},]", "[{}{}]", "[{}] x", "[{]", "[[{}]]", "]",
                   '[{"x":[1,]}]', '[{"x":"\\q"}]', '[{"x":"}]']) {
    await assert.rejects(scan(new Uint8Array(encode(s)), () => {}, async () => {}, 1), /wire/)
  }
})
test("worker can serve a scrolled committed viewport during staging; rejects concurrent apply", async () => {
  const s = await session("worker-sliced")
  try {
    await s.apply(seed.slice(0), 0, 1)
    const bytes = makeBody(12000)
    const p = s.apply(bytes, 1, 2)
    assert.equal(bytes.byteLength, 0)
    const q = s.view(50, 1)
    const concurrent = s.apply(seed.slice(0), 1, 3)
    assert.deepEqual(await q, { cursor: 1, size: 100, rows: [{ id: "50", title: "Cached 50", done: false }] })
    assert.deepEqual(await concurrent, { ok: false, reason: "busy" })
    assert.deepEqual(await p, { ok: true })
    assert.equal((await s.view(50, 1)).cursor, 2)
  } finally { await s.close() }
})
