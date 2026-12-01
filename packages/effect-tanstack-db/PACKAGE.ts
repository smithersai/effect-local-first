import { Smithers as S } from "@smthrs/targets"
const cwd = "packages/effect-tanstack-db"
const sources = S.glob("src/**/*.ts")
const tests = S.glob("test/**/*.test.ts")
const check = S.Typecheck({
  cwd,
  deps: [],
  srcs: [sources, tests],
  tsconfig: S.file("tsconfig.test.json"),
  buildMode: false,
  incremental: false
})
const test = S.NodeTest({
  cwd,
  runner: S.testRunner([S.file("scripts/verify.mjs")]),
  srcs: [sources, tests, S.glob("scripts/**")],
  deps: [check]
})

export const Package = S.Package({ targets: { check, test } })
