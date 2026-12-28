import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import * as Package from "../src/index.ts"

// The agent skill at skills/effect-local-first/SKILL.md, held to the code it describes.

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const read = (relative: string) => readFileSync(path(relative), "utf8")
const skill = read("../../../skills/effect-local-first/SKILL.md")
const names = (text: string) => [...text.matchAll(/`(\w+)`/g)].map((match) => match[1])

test("the skill has the frontmatter the skills CLI reads", () => {
  const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(skill)
  expect(front?.[1]).toBe("effect-local-first")
  expect(front?.[2]?.length ?? 0).toBeGreaterThan(100)
  expect(front?.[2]?.length ?? 0).toBeLessThanOrEqual(1024)
})

test("the skill shows the quickstart unchanged, followed by what node prints", () => {
  const shown = skill.indexOf("```ts\n" + read("../examples/quickstart.ts") + "```\n")
  expect(shown).toBeGreaterThan(-1)
  const output = /```\n\n```text\n([\s\S]*?)```\n/.exec(skill.slice(shown))
  const printed = execFileSync(process.execPath, [path("../examples/quickstart.ts")], { encoding: "utf8" })
  expect(output?.[1]).toBe(printed)
})

test("the module table lists every export of both packages and nothing else", () => {
  const listed = [...skill.matchAll(/^\| `(\w+)` \| `(@smthrs\/[\w-]+)` \|/gm)].map((match) =>
    `${match[2]}:${match[1]}`
  )
  const electric = [...read("../../effect-electric/src/index.ts").matchAll(/^export \* as (\w+) from/gm)]
    .map((match) => `@smthrs/effect-electric:${match[1]}`)
  const own = Object.keys(Package).map((name) => `@smthrs/effect-tanstack-db:${name}`)
  expect(electric).toHaveLength(4)
  expect([...listed].sort()).toEqual([...own, ...electric].sort())
})

test("the API reference imports every public namespace from the package root", () => {
  const api = read("../docs/api.md")
  const imported = /import \{([^}]+)\} from "@smthrs\/effect-tanstack-db"/.exec(api)?.[1]
  const names = imported?.split(",").map((name) => name.trim()).filter(Boolean)
  expect(names?.sort()).toEqual(Object.keys(Package).sort())
})

test("the skill names the Query expressions and the errors the package exports", () => {
  const expressions = /`Query` exports ([^.]+)\./.exec(skill)?.[1] ?? ""
  expect(names(expressions).sort()).toEqual(Object.keys(Package.Query).sort())
  const errors = [...skill.matchAll(/^\| `(\w+)` \| `\w+`(?:, `\w+`)? \| /gm)].map((match) => match[1])
  expect(errors).toEqual(["MutationRefused", "TransactionFailed", "LoadFailed"])
  for (const error of errors) expect(Package.Collection).toHaveProperty(error ?? "")
})

test("the skill gives the peer versions the manifest pins, and the install the READMEs give", () => {
  const manifest = JSON.parse(read("../package.json")) as { readonly peerDependencies: Record<string, string> }
  for (const [name, version] of Object.entries(manifest.peerDependencies)) {
    expect(skill).toContain("`" + name + "` " + version)
  }
  const check = "npm view @smthrs/effect-tanstack-db version"
  const build = "node tools/packed-consumer.mjs artifacts"
  for (const text of [skill, read("../README.md"), read("../../effect-electric/README.md")]) {
    expect(text).toContain(build)
  }
  expect(skill).toContain(check)
  expect(read("../README.md")).toContain(check)
  expect(read("../../../README.md")).toContain("npx skills add smithersai/effect-local-first")
})
