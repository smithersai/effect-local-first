import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const root = process.cwd()
const destination = resolve(process.argv[2] ?? "artifacts")
mkdirSync(destination, { recursive: true })
const consumer = mkdtempSync(join(tmpdir(), "effect-packed-consumer-"))
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: "inherit" })
const dependencies = {}
try {
  for (const directory of ["packages/effect-tanstack-db", "packages/effect-electric"]) {
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))
    run("pnpm", ["pack", "--pack-destination", destination], directory)
    Object.assign(dependencies, manifest.peerDependencies)
    dependencies[manifest.name] = pathToFileURL(join(destination, manifest.name.replace("@", "").replace("/", "-") + "-" + manifest.version + ".tgz")).href
  }
  const packageManager = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).packageManager
  const db = "@smthrs/effect-tanstack-db"
  const offline = "@tanstack/offline-transactions"
  const config = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8")
  const entries = config.split("patchedDependencies:\n")[1].split("\n")
  const install = (directory, deps) => {
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "packed-consumer", private: true, packageManager, dependencies: deps }))
    const patches = entries.filter((line) => Object.keys(deps).some((name) =>
      name.startsWith("@tanstack/") && line.includes(JSON.stringify(name + "@" + deps[name]) + ":")
    ))
    for (const name of ["@tanstack/db", "@tanstack/db-sqlite-persistence-core", offline]) {
      if (deps[name] && !patches.some((line) => line.includes(name + "@"))) throw Error(`Missing patch for ${name}@${deps[name]}`)
    }
    cpSync(join(root, "patches"), join(directory, "patches"), { recursive: true })
    const override = deps["@smthrs/effect-electric"]
      ? 'overrides:\n  "@smthrs/effect-electric>@smthrs/effect-tanstack-db": ' + JSON.stringify(deps[db]) + "\n"
      : ""
    const workspace = "packages: []\n" + override + "patchedDependencies:\n" + patches.join("\n") + "\n"
    writeFileSync(join(directory, "pnpm-workspace.yaml"), workspace)
    run("pnpm", ["install", "--ignore-scripts", "--no-frozen-lockfile"], directory)
  }
  // Exercise the minimal consumer before any optional dependencies are installed.
  const minimal = join(consumer, "minimal")
  const peers = JSON.parse(readFileSync("packages/effect-tanstack-db/package.json", "utf8")).peerDependencies
  delete peers[offline]
  install(minimal, { ...peers, [db]: dependencies[db] })
  run(process.execPath, ["--input-type=module", "-e", 'import { Collection } from "@smthrs/effect-tanstack-db"; if (typeof Collection.local !== "function") throw Error("Missing collection")'], minimal)
  install(consumer, dependencies)
  cpSync(join(root, "tools/packed-outbox.mjs"), join(consumer, "packed-outbox.mjs"))
  run(process.execPath, ["packed-outbox.mjs"], consumer)
  // Resolve the declarations through the installed export map, with no VibeLang tooling in the consumer.
  const typedConsumer = `
    import { SyncPolicy } from "@smthrs/effect-electric"
    import { Collection } from "@smthrs/effect-tanstack-db"
    import { Schema } from "effect"

    const delay: number | undefined = SyncPolicy.retryAfterMs("2", 0)
    // @ts-expect-error Retry-After is an HTTP header, not an already parsed duration.
    SyncPolicy.retryAfterMs(2, 0)
    Collection.local({
      id: "todos",
      schema: Schema.Struct({ id: Schema.String }),
      getKey: row => {
        // @ts-expect-error The schema provides only an id.
        row.title
        return row.id
      }
    })
  `
  const inputs = ["consumer.mts", "consumer.cts"]
  for (const file of inputs) writeFileSync(join(consumer, file), typedConsumer)
  run(process.execPath, [
    join(root, "node_modules/typescript/bin/tsc"),
    "--strict", "--module", "NodeNext", "--target", "ES2022", "--noEmit", ...inputs
  ], consumer)

  const checks = [
    "const fs = await load(\"node:fs\");",
    "const path = await load(\"node:path\");",
    "for (const pkg of [\"@smthrs/effect-tanstack-db\", \"@smthrs/effect-electric\"]) {",
    "  const dir = path.join(process.cwd(), \"node_modules\", pkg);",
    "  const raw = fs.readFileSync(path.join(dir, \"package.json\"), \"utf8\");",
    "  if (raw.includes(\"workspace:\")) throw Error(`Unresolved workspace protocol in ${pkg}`);",
    "  const manifest = JSON.parse(raw);",
    "  const rootExport = manifest.exports?.[\".\"];",
    "  if (!rootExport?.import?.types || !rootExport?.require?.types) throw Error(`Missing per-format types in ${pkg}`);",
    "  for (const rel of [rootExport.import.types, rootExport.import.default, rootExport.require.types, rootExport.require.default]) {",
    "    if (!fs.existsSync(path.join(dir, rel))) throw Error(`Missing packed artifact ${pkg}/${rel}`);",
    "  }",
    "}",
    "const {SyncPolicy} = await load(\"@smthrs/effect-electric\");",
    "const {Collection} = await load(\"@smthrs/effect-tanstack-db\");",
    "if (SyncPolicy.retryAfterMs(\"2\", 0) !== 2000 || typeof Collection.local !== \"function\") throw Error(\"Invalid local-first package exports\")"
  ].join(" ")
  for (const mode of ["module", "commonjs"]) {
    const load = mode === "module" ? "(s) => import(s)" : "(s) => require(s)"
    run(process.execPath, ["--input-type=" + mode, "-e", "const load = " + load + "; (async () => {" + checks + "})().catch(e => { console.error(e); process.exitCode = 1 })"], consumer)
  }
} finally {
  rmSync(consumer, { recursive: true, force: true })
}
