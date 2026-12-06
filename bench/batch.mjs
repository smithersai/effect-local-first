import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { performance } from "node:perf_hooks"
import { fileURLToPath } from "node:url"

const samples = 40
if (process.argv[2]) {
  const { rowsIn } = await import("../packages/effect-electric/src/internal/Batch.ts")
  const messages = Array.from({ length: 199 }, (_, i) => ({
    key: String(i), value: { id: i }, headers: { operation: i % 2 ? "update" : "insert" }
  }))
  const valid = JSON.stringify([...messages, { headers: { control: "up-to-date" } }])
  const malformed = JSON.stringify([...messages, { headers: { operation: "insert" } }])
  function sample() {
    const start = performance.now()
    const count = rowsIn(valid)
    const rejected = rowsIn(malformed)
    const elapsed = performance.now() - start
    assert.equal(count, messages.length)
    assert.equal(rejected, undefined)
    return elapsed
  }
  if (process.argv[2] === "warm") {
    for (let i = 0; i < 50; i++) sample()
  }
  console.log(sample())
} else {
  const results = { cold: [], warm: [] }
  for (let i = 0; i < samples; i++) {
    for (const mode of i % 2 ? ["warm", "cold"] : ["cold", "warm"]) {
      const result = execFileSync(process.execPath, [fileURLToPath(import.meta.url), mode], { encoding: "utf8" })
      const ms = Number(result.trim())
      assert.ok(Number.isFinite(ms) && ms > 0)
      results[mode].push(ms)
    }
  }
  for (const [mode, values] of Object.entries(results)) {
    values.sort((a, b) => a - b)
    const q = p => values[Math.ceil(values.length * p) - 1]
    console.log(JSON.stringify({ mode, samples, unit: "ms/pair", median: (values[19] + values[20]) / 2,
      p95: q(0.95), p99: q(0.99), iqr: q(0.75) - q(0.25) }))
  }
}
