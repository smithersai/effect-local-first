import { expect, test } from "vitest"
import { wholeTransactions } from "../src/internal/wholeTransactions.ts"

const fixture = () => {
  const calls: Array<unknown> = []
  let generation = 0
  let receipt: unknown = true
  const record = (...args: Array<unknown>) => void calls.push(args)
  const side = (kind: string) => ({
    set: (key: string | number, data: unknown) => record(kind, "set", key, data),
    delete: (key: string | number) => record(kind, "delete", key),
    get: (key: string | number) => {
      record(kind, "get", key)
      return generation
    }
  })
  const core = {
    begin: () => record("begin"),
    write: (data: unknown) => record("write", data),
    truncate: (options?: object) => record("truncate", options),
    markReady: () => record("ready"),
    commit: (signal?: AbortSignal) => {
      record("commit", signal)
      return receipt
    },
    metadata: {
      row: side("row"),
      collection: {
        ...side("collection"),
        list: (prefix?: string) => {
          record("list", prefix)
          return [generation]
        }
      },
      persistence: {
        get revision() {
          return generation
        },
        reserveCommitTurn: () => record("reserve", generation),
        resumeSnapshot: {
          get version() {
            return generation
          },
          expectCurrentCommit: () => record("expect", generation)
        }
      }
    }
  }
  const config = wholeTransactions({ sync: (source: typeof core) => source })
  return {
    source: config.sync(core),
    another: () => config.sync(core),
    calls,
    advance: () => generation++,
    answer: (value: unknown) => {
      receipt = value
    }
  }
}

test("a deferred commit forwards the exact cancellation signal and pending receipt", () => {
  const { source, calls, answer } = fixture()
  const signal = new AbortController().signal
  const receipt = Promise.resolve(false)
  answer(receipt)
  source.begin()
  source.write("x")
  expect(source.commit(signal)).toBe(receipt)
  expect(calls).toStrictEqual([["begin"], ["write", "x"], ["commit", signal]])
  expect((calls[2] as Array<unknown>)[1]).toBe(signal)
})

test("a read-materialized commit preserves immediate refusal without retrying the batch", () => {
  const { source, calls, answer } = fixture()
  source.begin()
  source.metadata.collection.get("cursor")
  answer(false)
  expect(source.commit()).toBe(false)
  expect(calls).toEqual([["begin"], ["collection", "get", "cursor"], ["commit", undefined]])
})

test("a failed asynchronous receipt cannot strand the next deferred transaction", async () => {
  const { source, calls, answer } = fixture()
  source.begin()
  source.write("old")
  const failure = new Error("refused")
  answer(Promise.reject(failure))
  await expect(source.commit()).rejects.toBe(failure)
  answer(true)
  source.begin()
  source.write("new")
  expect(calls).toHaveLength(3)
  expect(source.commit()).toBe(true)
  expect(calls.slice(3)).toEqual([["begin"], ["write", "new"], ["commit", undefined]])
})

test("a collection prefix read flushes deletes and returns the current revision", () => {
  const { source, calls, advance } = fixture()
  source.begin()
  source.metadata.collection.delete("sync:old")
  source.metadata.row.delete(0)
  advance()
  expect(source.metadata.collection.list("sync:")).toEqual([1])
  expect(calls).toEqual([["begin"], ["collection", "delete", "sync:old"], ["row", "delete", 0], ["list", "sync:"]])
  source.commit()
})

test("a reservation resolves against the revision at materialization", () => {
  const { source, advance, calls } = fixture()
  source.begin()
  source.metadata.persistence.reserveCommitTurn()
  advance()
  source.metadata.persistence.resumeSnapshot.expectCurrentCommit()
  advance()
  source.metadata.persistence.reserveCommitTurn()
  expect(calls).toEqual([["begin"], ["reserve", 1], ["expect", 1], ["reserve", 2]])
  source.commit()
})

test("both persistence proxy getters remain live without triggering a flush", () => {
  const { source, advance, calls } = fixture()
  const { persistence } = source.metadata
  const snapshot = persistence.resumeSnapshot
  source.begin()
  source.write(1)
  advance()
  expect(persistence.revision).toBe(1)
  advance()
  expect(snapshot.version).toBe(2)
  expect(calls).toEqual([])
  source.commit()
})

test("a readiness notification does not force a pending batch to land", () => {
  const { source, calls } = fixture()
  source.begin()
  source.write("pending")
  source.markReady()
  expect(calls).toEqual([["ready"]])
  source.commit()
  expect(calls[2]).toEqual(["write", "pending"])
})

test("independent sync instances cannot consume each other's pending steps", () => {
  const { source, another, calls } = fixture()
  const peer = another()
  source.begin()
  source.write("a")
  peer.begin()
  peer.write("b")
  source.commit()
  peer.commit()
  expect(calls).toEqual([
    ["begin"],
    ["write", "a"],
    ["commit", undefined],
    ["begin"],
    ["write", "b"],
    ["commit", undefined]
  ])
})

test("a live parent resumes immediately after its deferred child flushes", () => {
  const { source, calls } = fixture()
  source.begin()
  source.metadata.row.get("a")
  source.begin()
  source.truncate({ retain: true })
  source.commit()
  source.metadata.row.set("a", 0)
  expect(calls).toStrictEqual([
    ["begin"],
    ["row", "get", "a"],
    ["begin"],
    ["truncate", { retain: true }],
    ["commit", undefined],
    ["row", "set", "a", 0]
  ])
  source.commit()
})

test("nested reservations do not reorder sibling metadata writes", () => {
  const { source, calls } = fixture()
  source.begin()
  source.metadata.collection.set("offset", 1)
  source.begin()
  source.metadata.persistence.reserveCommitTurn()
  source.metadata.collection.set("offset", 2)
  source.commit()
  source.metadata.collection.delete("offset")
  source.commit()
  expect(calls).toEqual([
    ["begin"],
    ["reserve", 0],
    ["collection", "set", "offset", 2],
    ["commit", undefined],
    ["begin"],
    ["collection", "set", "offset", 1],
    ["collection", "delete", "offset"],
    ["commit", undefined]
  ])
})

test("arbitrary-depth deferred frames unwind in reverse frame order with stable step order", () => {
  for (const depth of [1, 2, 4, 8, 16, 32]) {
    const { source, calls } = fixture()
    const expected: Array<unknown> = []
    for (let i = 0; i < depth; i++) {
      source.begin()
      source.write(i)
      source.metadata.row.set(i, { index: i })
    }
    expect(calls).toEqual([])
    for (let i = depth - 1; i >= 0; i--) {
      source.metadata.row.delete(i)
      source.commit()
      expected.push(["begin"], ["write", i], ["row", "set", i, { index: i }], ["row", "delete", i], [
        "commit",
        undefined
      ])
    }
    expect(calls).toEqual(expected)
  }
})

test("moving a metadata barrier through a mixed batch flushes exactly its prefix once", () => {
  for (let cut = 0; cut <= 30; cut++) {
    const { source, calls } = fixture()
    source.begin()
    const expected: Array<unknown> = [["begin"]]
    for (let i = 0; i <= 30; i++) {
      if (i === cut) {
        expect(calls).toEqual([])
        source.metadata.collection.list()
        expected.push(["list", undefined])
        expect(calls).toEqual(expected)
      }
      if (i % 2 === 0) {
        source.metadata.row.set(i, false)
        expected.push(["row", "set", i, false])
      } else {
        source.write(i)
        expected.push(["write", i])
      }
    }
    expect(calls).toEqual(expected)
    source.commit()
    expect(calls).toEqual([...expected, ["commit", undefined]])
  }
})
