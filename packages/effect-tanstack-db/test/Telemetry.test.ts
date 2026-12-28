import { Cause, Effect, Exit, Fiber, Latch, References, Tracer } from "effect"
import { expect, test } from "vitest"
import { Telemetry } from "../src/index.ts"

const capture = () => {
  const spans: Array<Tracer.NativeSpan> = []
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    }
  })
  return { spans, tracer }
}

test("span exits disclose the outcome and leave the original result, failure or defect with the caller", async () => {
  const { spans, tracer } = capture()
  const secret = { row: "private" }
  const trace = Telemetry.withSpan("write")
  await Effect.runPromise(
    Effect.gen(function*() {
      expect(yield* trace(Effect.succeed(secret))).toBe(secret)
      const failure = yield* Effect.exit(trace(Effect.fail(secret)))
      const defect = yield* Effect.exit(trace(Effect.die(secret)))
      expect(Exit.isFailure(failure) && Cause.squash(failure.cause)).toBe(secret)
      expect(Exit.isFailure(defect) && Cause.squash(defect.cause)).toBe(secret)
    }).pipe(Effect.provideService(Tracer.Tracer, tracer))
  )
  expect(spans.map(({ status }) => status._tag === "Ended" && status.exit)).toEqual([
    Exit.void,
    Exit.fail("Error"),
    Exit.die("Defect")
  ])
})

test("a cancelled operation ends its own span and preserves the trace tree and timing policy", async () => {
  const { spans, tracer } = capture()
  await Effect.runPromise(
    Effect.gen(function*() {
      const entered = yield* Latch.make()
      const fiber = yield* Effect.gen(function*() {
        yield* Effect.annotateCurrentSpan("attempt", 1)
        yield* entered.open
        return yield* Effect.never
      }).pipe(Telemetry.withSpan("send", { kind: "client" }), Effect.forkChild)
      yield* entered.await
      yield* Fiber.interrupt(fiber)
      expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
    }).pipe(
      Effect.withSpan("caller"),
      Effect.provideService(References.TracerTimingEnabled, false),
      Effect.provideService(Tracer.Tracer, tracer)
    )
  )
  const [caller, send] = spans
  expect(send?.parent).toMatchObject({ _tag: "Some", value: { spanId: caller!.spanId } })
  expect(send?.kind).toBe("client")
  expect(send?.attributes.get("attempt")).toBe(1)
  expect(send?.status).toMatchObject({ _tag: "Ended", startTime: 0n, endTime: 0n, exit: Exit.interrupt() })
})

test("a tracer that closed a span early is not ended twice", async () => {
  const { spans, tracer } = capture()
  const program = Effect.gen(function*() {
    const span = yield* Effect.currentSpan
    span.end(42n, Exit.void)
    return "original"
  })
  expect(
    await Effect.runPromise(program.pipe(Telemetry.withSpan("read"), Effect.provideService(Tracer.Tracer, tracer)))
  )
    .toBe("original")
  expect(spans[0]!.status).toMatchObject({ _tag: "Ended", endTime: 42n, exit: Exit.void })
})
