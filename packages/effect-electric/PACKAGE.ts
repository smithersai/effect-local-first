import { Smithers as S } from "@smthrs/targets"
const cwd = "packages/effect-electric"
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
const securityReview = S.SecurityReview({
  cwd,
  include: ["src/**", "docs/**", "README.md"],
  checks: [
    {
      id: "shape-allowlist",
      title: "The shape proxy forwards only the protocol allowlist and host-chosen shape parameters",
      threat:
        "A browser widens what it reads from Electric by sending table, where, params, columns or replica itself.",
      lookFor: [
        "A browser query parameter outside the protocol allowlist reaching the upstream URL.",
        "The host's table, where or params appended before the browser's, or the browser's value winning a duplicate."
      ],
      paths: ["src/ShapeProxy.ts"]
    },
    {
      id: "secret-opacity",
      title: "Electric's secret never reaches a log line, span attribute, metric or response",
      threat: "Anyone who reads the host's telemetry or a proxied response learns the Electric secret.",
      lookFor: [
        "The secret appended as a plain string where an HTTP client span records url.full.",
        "A log annotation, span attribute or response header carrying the secret or the upstream URL."
      ],
      paths: ["src/ShapeProxy.ts"]
    }
  ]
})

export const Package = S.Package({ targets: { check, test, ...securityReview } })
