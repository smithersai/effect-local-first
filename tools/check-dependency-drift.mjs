import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

// Compare exact versions used by workspace tests. Peer ranges can span releases.
const sources = [
  ["effect-tanstack-db", ["effect", "@tanstack/db", "@tanstack/offline-transactions"]],
  ["effect-electric", ["@electric-sql/client"]]
]
const pinned = new Map()
for (const [directory, names] of sources) {
  const { devDependencies } = JSON.parse(readFileSync(`packages/${directory}/package.json`, "utf8"))
  for (const name of names) {
    const version = devDependencies?.[name]
    if (!version) throw Error(`Missing ${name} version in ${directory}`)
    pinned.set(name, version)
  }
}
for (const [name, version] of pinned) {
  const latest = JSON.parse(execFileSync("npm", ["view", name, "dist-tags.latest", "--json"], {
    encoding: "utf8",
    timeout: 30000
  }))
  if (typeof latest !== "string" || !latest) throw Error(`Missing latest version for ${name}`)
  console.log(`${name} ${version} ${version === latest ? "matches latest" : "differs from latest " + latest}`)
}
