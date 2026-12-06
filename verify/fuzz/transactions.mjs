// Two tab sources share a persisted core. The scheduler interleaves individual API calls,
// including hydration between writes. Only committed transactions may reach that core.
import assert from "node:assert/strict"
import { wholeTransactions } from "../../packages/effect-tanstack-db/src/internal/wholeTransactions.ts"

const count = Number(process.argv[2] ?? 4096)
assert.ok(Number.isSafeInteger(count) && count > 0)
for (let seed = 1; seed <= count; seed++) {
  let state = seed
  const pick = n => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state / 2 ** 32 * n)
  }
  let revision = 0
  let open
  const actual = []
  const expected = []
  const core = {
    metadata: { row: {}, collection: {}, persistence: { resumeSnapshot: {} } },
    begin() {
      assert.equal(open, undefined)
      open = { revision, steps: [] }
    },
    write(row) { open.steps.push(row) },
    truncate() { open.steps.push(null) },
    commit() {
      assert.equal(open.revision, revision, 'crossed hydration cycle in seed ' + seed)
      actual.push(open.steps)
      open = undefined
      return true
    }
  }
  const tabs = Array.from({ length: 2 }, () => wholeTransactions({ sync: params => params }).sync(core))
  const pending = [undefined, undefined]
  const commit = i => {
    assert.equal(tabs[i].commit(), true)
    expected.push(pending[i])
    pending[i] = undefined
    assert.deepEqual(actual, expected, 'commit mismatch in seed ' + seed)
  }
  for (let step = 0; step < 64; step++) {
    const i = pick(2)
    const op = pick(5)
    if (op === 0) revision++
    else if (!pending[i]) {
      tabs[i].begin()
      pending[i] = []
    } else if (op === 1) commit(i)
    else if (op === 2) {
      tabs[i].truncate()
      pending[i].push(null)
    } else {
      tabs[i].write(step)
      pending[i].push(step)
    }
    assert.equal(open, undefined, 'partially visible transaction in seed ' + seed)
  }
  for (let i = 0; i < tabs.length; i++) if (pending[i]) commit(i)
}
console.log(count + ' interleaved transaction traces passed')
