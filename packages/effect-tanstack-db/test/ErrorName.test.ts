import { Data } from "effect"
import { describe, expect, test } from "vitest"
import { errorName } from "../src/internal/errorName.ts"

class Refused extends Data.TaggedError("Refused")<{}> {}
class Wrapper extends Data.TaggedError("Wrapper")<{ readonly cause: unknown }> {}

describe("errorName", () => {
  test("names a failure by its tag or its error's name, never its message", () => {
    expect(errorName(new Refused())).toBe("Refused")
    expect(errorName(new TypeError("someone's words"))).toBe("TypeError")
    expect(errorName("someone's words")).toBe("string")
    expect(errorName(undefined)).toBe("undefined")
  })

  test("names serialized errors only by a short identifier", () => {
    expect(errorName({ name: "@smthrs/platform-browser/PrepareFailed", message: "private text" })).toBe(
      "@smthrs/platform-browser/PrepareFailed"
    )
    for (const name of ["", "private text", 12, undefined]) expect(errorName({ name })).toBe("object")
    expect(errorName({})).toBe("object")
    expect(errorName(null)).toBe("object")
  })

  test("validates tags before logging and never coerces a tag object", () => {
    for (const tag of ["private text", "a".repeat(129), { toString: () => "PrivateIdentifier" }]) {
      expect(errorName({ _tag: tag })).toBe("object")
    }
  })

  test("terminates on cyclic wrapper causes", () => {
    const wrapper = { _tag: "UnknownError", cause: {} }
    wrapper.cause = { _tag: "UnknownError", cause: wrapper }
    expect(errorName(wrapper)).toBe("object")
    expect(errorName({ _tag: "UnknownError" })).toBe("undefined")
  })

  test("names a wrapper it is told to unwrap by what it wraps, however deep", () => {
    expect(errorName(new Wrapper({ cause: new Wrapper({ cause: new RangeError("x") }) }), ["Wrapper"])).toBe(
      "RangeError"
    )
    expect(errorName(new Wrapper({ cause: new RangeError("x") }))).toBe("Wrapper")
  })
})

test("accepts identifiers at the length limit and rejects longer serialized names", () => {
  const name = "A".repeat(128)
  expect(errorName({ _tag: name })).toBe(name)
  expect(errorName({ name })).toBe(name)
  expect(errorName({ name: `${name}A` })).toBe("object")
})
