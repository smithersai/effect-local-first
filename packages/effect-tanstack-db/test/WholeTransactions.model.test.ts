import { expect, test } from "vitest"
import { wholeTransactions } from "../src/internal/wholeTransactions.ts"

// Exhaustive bounded refinement check, not an unbounded proof. Every enabled event sequence of DEPTH events, with at
// most NESTING open transactions, runs against the production wrapper and the pure model below. Assumption: the core
// is a stack of transactions stamped with the hydration cycle at begin, and refuses a commit from another cycle.

const DEPTH = 6
const NESTING = 2
const events = ["begin", "write", "truncate", "set", "reserve", "get", "expect", "commit", "hydrate"] as const
type Event = typeof events[number]
type Frame = { readonly steps: Array<string>; stamp: number | undefined }
type State = { revision: number; readonly frames: Array<Frame>; readonly output: Array<unknown> }
type Source = Record<Exclude<Event, "hydrate">, (label: string) => void>
type Wrap = typeof wholeTransactions

const initial = (): State => ({ revision: 0, frames: [], output: [] })

/** The specification: a transaction is stamped by its first read, or else at its commit. */
const model = (state: State, event: Event, label: string) => {
  const top = state.frames.at(-1)
  if (event === "hydrate") state.revision++
  else if (event === "begin") state.frames.push({ steps: [], stamp: undefined })
  else if (event === "commit") {
    state.frames.pop()
    state.output.push(["commit", [...top!.steps], (top!.stamp ?? state.revision) === state.revision])
  } else if (event === "get" || event === "expect") {
    top!.stamp ??= state.revision
    state.output.push([event, [...top!.steps]])
  } else top!.steps.push(label)
}

/** The production wrapper over a recording core. */
const production = (state: State, wrap: Wrap): Source => {
  const step = (label: unknown) => void state.frames.at(-1)!.steps.push(String(label))
  const read = (name: string) => () => void state.output.push([name, [...state.frames.at(-1)!.steps]])
  const core = {
    begin: () => void state.frames.push({ steps: [], stamp: state.revision }),
    write: step,
    truncate: step,
    commit: () => {
      const top = state.frames.pop()!
      state.output.push(["commit", top.steps, top.stamp === state.revision])
    },
    metadata: {
      row: { get: read("get"), set: step, delete: step },
      collection: { get: read("get"), set: step, delete: step, list: read("get") },
      persistence: {
        reserveCommitTurn: () => step("reserve"),
        resumeSnapshot: { expectCurrentCommit: read("expect") }
      }
    }
  }
  const source = wrap({ sync: (params: typeof core) => params }).sync(core)
  return {
    begin: () => source.begin(),
    write: (label) => source.write(label),
    truncate: (label) => source.truncate(label),
    set: (label) => source.metadata.row.set(label),
    reserve: () => source.metadata.persistence.reserveCommitTurn(),
    get: () => source.metadata.row.get(),
    expect: () => source.metadata.persistence.resumeSnapshot.expectCurrentCommit(),
    commit: () => source.commit()
  }
}

/** Whether production refines the model on `trace`; `mapped` also relates the core's open frames to the model's. */
const refines = (trace: ReadonlyArray<Event>, wrap: Wrap, mapped: boolean) => {
  const spec = initial()
  const core = initial()
  const source = production(core, wrap)
  return trace.every((event, index) => {
    const label = event === "reserve" ? event : `${event}${index}`
    model(spec, event, label)
    if (event === "hydrate") core.revision++
    else source[event](label)
    const live = spec.frames.filter((frame) => frame.stamp !== undefined)
    return JSON.stringify(core.output) === JSON.stringify(spec.output) &&
      (!mapped || JSON.stringify(core.frames) === JSON.stringify(live))
  })
}

/** Every enabled trace of exactly `depth` events. A prefix is checked as part of each trace that extends it. */
function* traces(depth: number, open = 0, prefix: ReadonlyArray<Event> = []): Generator<ReadonlyArray<Event>> {
  if (prefix.length === depth) return yield prefix
  for (const event of events) {
    if (event === "begin" ? open === NESTING : event !== "hydrate" && open === 0) continue
    yield* traces(depth, open + (event === "begin" ? 1 : event === "commit" ? -1 : 0), [...prefix, event])
  }
}

test("every bounded trace of the production wrapper refines the transaction model", () => {
  let checked = 0
  let failure: ReadonlyArray<Event> | undefined
  for (const trace of traces(DEPTH)) {
    checked++
    if (!refines(trace, wholeTransactions, true)) {
      failure = trace
      break
    }
  }
  expect(failure).toBeUndefined()
  expect(checked).toBeGreaterThan(10_000)
  console.log(`${checked} traces`)
})

test("an unwrapped source has a shortest counterexample: a hydration inside its transaction", () => {
  const unwrapped: Wrap = (config) => config
  const shortest = [1, 2, 3].flatMap((depth) => [...traces(depth)]).find((trace) => !refines(trace, unwrapped, false))
  expect(shortest).toEqual(["begin", "hydrate", "commit"])
})
