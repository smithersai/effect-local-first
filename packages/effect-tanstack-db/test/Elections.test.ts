import * as Effect from "effect/Effect"
import { describe, expect, test } from "vitest"
import * as Elections from "../src/internal/elections.ts"

const run = Effect.runPromise

/** Lets every fiber that can run do so, without a clock. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Starts a report and says whether it has answered yet. */
const reporting = (elections: Elections.Elections) => {
  const state = { answered: false }
  const roles = run(elections.report).then((counts) => {
    state.answered = true
    return counts
  })
  return { state, roles }
}

describe("elections", () => {
  test("a report waits for every election begun before it, whatever order they settle in", async () => {
    const elections = Elections.make()
    const first = await run(elections.begin)
    const second = await run(elections.begin)
    const third = await run(elections.begin)
    const { roles, state } = reporting(elections)

    await run(third.took("watcher"))
    await run(first.took("writer"))
    await settle()
    expect(state.answered).toBe(false)

    await run(second.took("watcher"))
    expect(await roles).toEqual({ writers: 1, watchers: 2 })
  })

  test("an election that ends without a role counts as neither and releases the report", async () => {
    const elections = Elections.make()
    const abandoned = await run(elections.begin)
    const won = await run(elections.begin)
    await run(won.took("writer"))
    const { roles, state } = reporting(elections)
    await settle()
    expect(state.answered).toBe(false)

    await run(abandoned.ended)
    expect(await roles).toEqual({ writers: 1, watchers: 0 })
  })

  test("a later role or the end never rewrites the first role, and only the change is logged at Info", async () => {
    const elections = Elections.make()
    const election = await run(elections.begin)
    expect(await run(election.took("watcher"))).toBe(false)
    expect(await run(election.took("writer"))).toBe(true)
    await run(election.ended)
    expect(await run(elections.report)).toEqual({ writers: 0, watchers: 1 })
  })

  test("an election begun while a report waits is not counted, does not hold it, and logs its own first role", async () => {
    const elections = Elections.make()
    const early = await run(elections.begin)
    const { roles } = reporting(elections)
    await settle()
    const late = await run(elections.begin)

    expect(await run(early.took("writer"))).toBe(false)
    expect(await roles).toEqual({ writers: 1, watchers: 0 })
    expect(await run(late.took("writer"))).toBe(true)
    expect(await run(elections.report)).toEqual({ writers: 1, watchers: 0 })
  })

  test("collections share elections by service, and another service's never hold a report", async () => {
    const service = {}
    const other = {}
    const election = await run(Elections.of(service).begin)
    await run(Elections.of(other).begin)
    await run(election.took("watcher"))

    expect(Elections.of(service)).toBe(Elections.of(service))
    expect(await run(Elections.of(service).report)).toEqual({ writers: 0, watchers: 1 })
  })
})
