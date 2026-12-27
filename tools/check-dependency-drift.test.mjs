import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join, resolve } from "node:path"
import test from "node:test"

test("report drift but distinguish it from an incomplete check", { skip: process.platform === "win32" }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "drift-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const write = (directory, contents) => {
    const path = join(cwd, "packages", directory)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, "package.json"), contents)
  }
  write("effect-tanstack-db", JSON.stringify({
    devDependencies: { effect: "1", "@tanstack/db": "2", "@tanstack/offline-transactions": "1" }
  }))
  write("effect-electric", JSON.stringify({ devDependencies: { "@electric-sql/client": "1" } }))
  const npm = join(cwd, "npm")
  const run = () => spawnSync(process.execPath, [resolve("tools/check-dependency-drift.mjs")], {
    cwd, encoding: "utf8", env: { PATH: cwd + delimiter + process.env.PATH }
  })
  writeFileSync(npm, `#!/bin/sh\necho '"1"'\n`, { mode: 0o755 })
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /effect 1 matches latest/)
  assert.match(result.stdout, /@tanstack\/db 2 differs from latest 1/)
  writeFileSync(npm, "#!/bin/sh\nexit 2\n")
  assert.notEqual(run().status, 0)
  write("effect-tanstack-db", "{")
  assert.match(run().stderr, /SyntaxError/)
})
