import { Effect } from "effect"
import { expect, test } from "vitest"
import { ShapeSource } from "../src/index.ts"

test("a failed upstream cancellation cannot replace the simulated corrupt reply", async () => {
  let cancellations = 0
  let reads = 0
  const body = new ReadableStream<Uint8Array>({
    pull() {
      reads++
    },
    cancel() {
      cancellations++
      return Promise.reject(new Error("the upstream connection has already closed"))
    }
  }, { highWaterMark: 0 })
  const original = new Response(body, { status: 202, headers: { "electric-offset": "4_0" } })
  const response = await Effect.runPromise(
    Effect.gen(function*() {
      const source = yield* ShapeSource.ShapeSource
      const faults = yield* ShapeSource.Faults
      yield* faults.corrupt()
      return yield* source.request("https://example.test/v1/shape", {})
    }).pipe(
      Effect.provide(ShapeSource.layerFaulty()),
      Effect.provideService(ShapeSource.ShapeSource, { request: () => Effect.succeed(original) })
    )
  )
  expect(await response.text()).toBe("[{")
  expect(response.status).toBe(202)
  expect(response.headers.get("electric-offset")).toBe("4_0")
  expect(cancellations).toBe(1)
  expect(reads).toBe(0)
})
