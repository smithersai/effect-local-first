import assert from "node:assert/strict"
import { makeBody, modes, seed, session, title } from "./runner.mjs"

const repeats = Number(process.argv[2] ?? 15)
if (!Number.isInteger(repeats) || repeats < 1 || repeats > 100) throw new Error("repeats must be 1–100")
const metrics = ["settle", "maxTickGap", "scrollDelay"]
const scenarios = [["small", 200, false], ["catch-up", 60000, false], ["cut-tail", 60000, true]]
const quantile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.ceil(p * xs.length) - 1].toFixed(2)
async function measure(s, fixture, n, cut) {
  await s.apply(seed.slice(0), 0, 1)
  const body = fixture.slice(0) // same new, exclusively owned bytes for each mode, before timing
  const started = performance.now()
  let previous = started, maxTickGap = 0, finished = false, settle
  // An 8ms renderer-thread pulse is a scheduling proxy, not a frame measurement.
  const ticks = new Promise(resolve => {
    const tick = () => {
      const now = performance.now()
      maxTickGap = Math.max(maxTickGap, now - previous)
      previous = now
      if (finished) resolve()
      else setTimeout(tick, 8)
    }
    setTimeout(tick, 8)
  })
  const due = started + 12
  const scroll = new Promise((resolve, reject) => setTimeout(async () => {
    try {
      const frame = await s.view(50, 1)
      const delay = Math.max(0, performance.now() - due)
      assert(frame.cursor === 1 || (!cut && frame.cursor === 2))
      assert.deepEqual(frame.rows[0], { id: "50",
        title: frame.cursor === 1 ? "Cached 50" : title(50), done: false })
      resolve({ delay, old: frame.cursor === 1 })
    } catch (e) { reject(e) }
  }, 12))
  try {
    const result = await s.apply(body, 1, 2)
    const view = await s.view(0, 40)
    settle = performance.now() - started
    assert.deepEqual(result, cut ? { ok: false, reason: "wire" } : { ok: true })
    assert.equal(view.cursor, cut ? 1 : 2)
    assert.equal(view.size, cut ? 100 : n)
    assert.deepEqual(view.rows, Array.from({ length: 40 }, (_, i) => ({
      id: String(i), title: cut ? "Cached " + i : title(i), done: !cut && i % 4 === 0
    })))
    const tail = await s.view(n - 1, 1)
    assert.deepEqual(tail.rows, cut ? [] : [{ id: String(n - 1), title: title(n - 1), done: (n - 1) % 4 === 0 }])
  } finally { finished = true; await ticks }
  const interaction = await scroll
  return { settle, maxTickGap, scrollDelay: interaction.delay, old: interaction.old }
}
console.log("node", process.version, "platform", process.platform, process.arch, "n", repeats,
  "ms nearest-rank p50/p95; cached = scroll returned previous committed viewport")
for (const [label, n, cut] of scenarios) {
  const fixture = makeBody(n, cut)
  const seq = (i, j) => modes[(i + j) % modes.length]
  const logs = Object.fromEntries(modes.map(m => [m, []]))
  for (let i = -2; i < repeats; i++) {
    for (let j = 0; j < modes.length; j++) {
      const mode = seq(i + 2, j)
      const s = await session(mode)
      try {
        const row = await measure(s, fixture, n, cut)
        if (i >= 0) logs[mode].push(row)
      } finally { await s.close() }
    }
  }
  console.log(label, n, fixture.byteLength, "bytes", metrics.join(" | "), "| cached")
  for (const m of modes) {
    const rows = logs[m]
    const summary = metrics.map(k => {
      const xs = rows.map(r => r[k])
      return quantile(xs, 0.5) + "/" + quantile(xs, 0.95)
    })
    console.log(m, ...summary, rows.filter(r => r.old).length + "/" + repeats)
  }
}
