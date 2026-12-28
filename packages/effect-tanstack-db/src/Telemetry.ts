/**
 * Tracing for work that handles rows, HTTP responses and device data.
 *
 * @since 0.4.0
 */

import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as References from "effect/References"
import type * as Tracer from "effect/Tracer"

// A tracer can retain the entire Exit, including failure annotations. Project it
// before span.end, leaving the original value and cause with the caller.
const outcome = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return Exit.void
  if (Exit.hasDies(exit)) return Exit.die("Defect")
  if (Exit.hasFails(exit)) return Exit.fail("Error")
  return Exit.interrupt()
}

/**
 * Trace an operation without recording its result, exception or error payload.
 * Only the exit is projected. Use static names and public attributes and links.
 * Annotations, logs and nested spans supplied by the caller are unchanged.
 *
 * @category tracing
 * @since 0.4.0
 */
export const withSpan =
  (name: string, options?: Tracer.SpanOptionsNoTrace) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Tracer.ParentSpan>> =>
    Effect.acquireUseRelease(
      Effect.makeSpan(name, options),
      (span) => Effect.withParentSpan(self, span),
      (span, exit) =>
        Effect.gen(function*() {
          if (span.status._tag === "Ended") return
          const time = (yield* References.TracerTimingEnabled) ? yield* Clock.currentTimeNanos : 0n
          span.end(time, outcome(exit))
        })
    )
