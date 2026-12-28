import { Duration, Effect, Schedule } from "effect"
import { expect, test } from "vitest"
import { ShapeSource, SyncPolicy } from "../src/index.ts"

// The delays a policy waits, read step by step from the schedule.
const delays = (schedule: Schedule.Schedule<unknown>, steps: number) =>
  Effect.runPromise(Effect.gen(function*() {
    const step = yield* Schedule.toStep(schedule)
    const out: Array<number> = []
    for (let n = 0; n < steps; n++) out.push(Duration.toMillis((yield* step(0, undefined))[1]))
    return out
  }))

test("backoff doubles from initial to max, each delay jittered between 80% and 120%, and never ends", async () => {
  const waits = await delays(SyncPolicy.backoff({ initial: "100 millis", max: "1 second" }), 50)
  const ideal = [100, 200, 400, 800, ...Array.from({ length: 46 }, () => 1_000)]
  waits.forEach((wait, n) => {
    expect(wait).toBeGreaterThanOrEqual(ideal[n]! * 0.8)
    expect(wait).toBeLessThanOrEqual(ideal[n]! * 1.2)
  })
  expect(new Set(waits.slice(4)).size).toBeGreaterThan(1)
})

test("the default policy waits 1 second, doubling to 10 seconds", async () => {
  const waits = await delays(SyncPolicy.defaultPolicy, 6)
  ;[1_000, 2_000, 4_000, 8_000, 10_000, 10_000].forEach((ideal, n) => {
    expect(waits[n]).toBeGreaterThanOrEqual(ideal * 0.8)
    expect(waits[n]).toBeLessThanOrEqual(ideal * 1.2)
  })
})

// The delays a policy waits after each failure in `failures`, the schedule given each one as its input.
const delaysAfter = (
  schedule: Schedule.Schedule<unknown, ShapeSource.RequestFailed>,
  failures: ReadonlyArray<ShapeSource.RequestFailed>
) =>
  Effect.runPromise(Effect.gen(function*() {
    const step = yield* Schedule.toStep(schedule)
    const out: Array<number> = []
    for (const failure of failures) out.push(Duration.toMillis((yield* step(0, failure))[1]))
    return out
  }))

test("a failure's retry-after is the least the policy waits; without one the policy's own delay stands", async () => {
  const policy = SyncPolicy.respectingRetryAfter(Schedule.exponential("1 second"))
  const waits = await delaysAfter(policy, [
    new ShapeSource.RequestFailed({ status: 503, retryAfterMs: 5_000 }),
    new ShapeSource.RequestFailed({ status: 503, retryAfterMs: 5_000 }),
    new ShapeSource.RequestFailed({ status: 503 }),
    new ShapeSource.RequestFailed({ status: 503, retryAfterMs: 1_000 }),
    new ShapeSource.RequestFailed({})
  ])
  // The exponential policy alone waits 1, 2, 4, 8 and 16 seconds.
  expect(waits).toEqual([5_000, 5_000, 4_000, 8_000, 16_000])
})

test("the default policy waits at least a 503's retry-after, where it would retry after 1, 2 and 4 seconds", async () => {
  const policy = SyncPolicy.respectingRetryAfter(SyncPolicy.defaultPolicy)
  const waits = await delaysAfter(
    policy,
    [1, 2, 3].map(() => new ShapeSource.RequestFailed({ status: 503, retryAfterMs: 5_000 }))
  )
  waits.forEach((wait) => expect(wait).toBeGreaterThanOrEqual(5_000))
  expect(waits[2]).toBeLessThanOrEqual(5_000)
})

test("retry-after is read as delay seconds or an HTTP date, capped, and ignored when malformed", () => {
  const now = Date.parse("2026-11-02T10:00:00Z")
  expect(SyncPolicy.retryAfterMs("5", now)).toBe(5_000)
  expect(SyncPolicy.retryAfterMs(" 0 ", now)).toBe(0)
  expect(SyncPolicy.retryAfterMs("Mon, 02 Nov 2026 10:00:30 GMT", now)).toBe(30_000)
  expect(SyncPolicy.retryAfterMs("Mon, 02 Nov 2026 09:59:00 GMT", now)).toBe(0)
  expect(SyncPolicy.retryAfterMs("Tue, 03 Nov 2026 10:00:00 GMT", now)).toBe(SyncPolicy.MAX_RETRY_AFTER_MS)
  expect(SyncPolicy.retryAfterMs("Monday, 02-Nov-26 10:00:30 GMT", now)).toBe(30_000)
  expect(SyncPolicy.retryAfterMs("Mon Nov  2 10:00:30 2026", now)).toBe(30_000)
  expect(SyncPolicy.retryAfterMs("86400", now)).toBe(SyncPolicy.MAX_RETRY_AFTER_MS)
  for (
    const malformed of [
      undefined,
      null,
      "",
      "   ",
      "-1",
      "1.5",
      "5s",
      "soon",
      "wait 2099",
      "Mon, 32 Nov 2026 10:00:30 GMT",
      "Foo, 02 Nov 2026 10:00:30 GMT"
    ]
  ) {
    expect(SyncPolicy.retryAfterMs(malformed, now)).toBeUndefined()
  }
})

test("retry-after ignores a day its month doesn't have, and still reads a leap day", () => {
  const now = Date.parse("2026-02-28T10:00:00Z")
  const impossible = [
    "Sat, 31 Feb 2026 10:00:00 GMT",
    "Sun, 29 Feb 2026 10:00:00 GMT",
    "Fri, 31 Apr 2026 10:00:00 GMT",
    "Saturday, 31-Feb-26 10:00:00 GMT",
    "Sat Feb 31 10:00:00 2026",
    "Fri Apr 31 10:00:00 2026"
  ]
  for (const header of impossible) {
    expect(SyncPolicy.retryAfterMs(header, now), header).toBeUndefined()
  }
  expect(SyncPolicy.retryAfterMs("Tue, 29 Feb 2028 10:00:00 GMT", Date.parse("2028-02-29T09:59:30Z"))).toBe(30_000)
})

test("respectingRetryAfter keeps the schedule delay when retryAfterMs is 0", async () => {
  const policy = SyncPolicy.respectingRetryAfter(Schedule.exponential("250 millis"))
  const waits = await delaysAfter(policy, [
    new ShapeSource.RequestFailed({ status: 429, retryAfterMs: 0 }),
    new ShapeSource.RequestFailed({ status: 429, retryAfterMs: 1_000 })
  ])
  expect(waits).toEqual([250, 1_000])
})
