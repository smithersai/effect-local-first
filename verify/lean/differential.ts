// Compare the real Electric controls against the checked Lean trace semantics.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { fenced } from "../../packages/effect-electric/src/internal/fence.ts"

const traces: number[][] = []
for (let a = 0; a <= 8; a++) {
  for (let b = 0; b <= 8; b++) {
    for (let c = 0; c <= 8; c++) traces.push([a, b, c])
  }
}
let seed = 0x1fbe2043
function next() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed
}
for (let i = 0; i < 8192; i++) {
  const length = 1 + next() % 96
  traces.push(Array.from({ length }, () => next() % 9))
}

const oracle = spawnSync(fileURLToPath(new URL(".lake/build/bin/fence-oracle", import.meta.url)), {
  input: traces.map(ops => ops.join(" ")).join("\n") + "\n",
  encoding: "utf8",
  maxBuffer: 8 * 1024 * 1024
})
if (oracle.error) throw oracle.error
assert.equal(oracle.status, 0, oracle.stderr)
const expected = oracle.stdout.split("\n")
assert.equal(expected.pop(), "")
assert.equal(expected.length, traces.length)
for (const [index, ops] of traces.entries()) {
  let live = true
  const seen: number[] = []
  const record = (n: number) => () => { seen.push(n) }
  const side = (n: number) => ({ set: record(n), delete: record(n + 1) })
  const controls = fenced({
    begin: record(1), write: record(2), commit: () => { seen.push(3); return false },
    truncate: record(4), metadata: { row: side(5), collection: side(7) }
  }, () => live)
  for (const op of ops) {
    switch (op) {
      case 0: live = false; break
      case 1: controls.begin(); break
      case 2: controls.write(); break
      case 3: if (controls.commit()) seen.push(9); break
      case 4: controls.truncate(); break
      case 5: controls.metadata.row.set(); break
      case 6: controls.metadata.row.delete(); break
      case 7: controls.metadata.collection.set(); break
      case 8: controls.metadata.collection.delete(); break
    }
  }
  assert.equal(seen.join(" "), expected[index], `trace ${index}: ${ops.join(" ")}`)
}
console.log(`Lean ↔ Electric fence: ${traces.length} traces passed`)
