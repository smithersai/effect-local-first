import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const depsDriftCheck = CiJob.make("effect-tanstack-drift-check", {
  steps: [
    {
      name: "check-pinned-and-latest-versions",
      run: "node -e 'const fs = process.getBuiltinModule(\"node:fs\"); const db = JSON.parse(fs.readFileSync(\"packages/effect-tanstack-db/package.json\", \"utf8\")); const el = JSON.parse(fs.readFileSync(\"packages/effect-electric/package.json\", \"utf8\")); console.log(\"Pinned effect:\", db.peerDependencies?.effect, \"@tanstack/db:\", db.peerDependencies?.[\"@tanstack/db\"], \"@tanstack/offline-transactions:\", db.peerDependencies?.[\"@tanstack/offline-transactions\"], \"@electric-sql/client:\", el.peerDependencies?.[\"@electric-sql/client\"]);' && npm view effect dist-tags --json || true && npm view @tanstack/db dist-tags --json || true"
    }
  ]
})

const verifyAndPack = CiJob.make("verify-and-pack", {
  needs: ["effect-tanstack-drift-check"],
  steps: [
    { name: "install", run: "pnpm install --frozen-lockfile", timeoutSeconds: 300 },
    { name: "check", run: "pnpm run check", timeoutSeconds: 300 },
    { name: "circular", run: "pnpm run circular" },
    { name: "lint", run: "pnpm run lint", timeoutSeconds: 300 },
    { name: "test-tanstack-db-100pct", run: "pnpm --filter @smthrs/effect-tanstack-db test", timeoutSeconds: 300 },
    {
      name: "test-electric",
      run: "if [ -n \"${DATABASE_URL:-}\" ] || (command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1); then pnpm --filter @smthrs/effect-electric test; else (cd packages/effect-electric && pnpm exec vitest run --coverage.enabled=false test/Batch.test.ts test/BatchValidation.test.ts test/BrowserBundle.test.ts test/ShapeProxy.test.ts test/ShapeProxyCanonical.test.ts test/ShapeSource.test.ts test/Sqlite.test.ts test/SyncPolicy.test.ts test/fence.test.ts); fi",
      timeoutSeconds: 600
    },
    { name: "build", run: "pnpm run build", timeoutSeconds: 300 },
    { name: "packed-consumer", run: "node tools/packed-consumer.mjs /tmp/effect-local-first-packed", timeoutSeconds: 300 }
  ]
})

export default Flow.make("deps-rebuild", {
  description: "Check effect and @tanstack/db dependency drift, run 100% coverage tests, lint, build, and verify packed-consumer tarballs.",
  capabilities: ["sandbox:job"],
  modelInvocable: true,
  payload: {
    run: Schema.String,
    repo: Schema.String,
    sha: Schema.String,
    ref: Schema.String,
    event: Schema.String
  },
  success: Schema.Struct({
    depsDriftCheck: CiJob.Result,
    verifyAndPack: CiJob.Result
  }),
  body: (run) =>
    Node.all({
      depsDriftCheck: depsDriftCheck.call(run),
      verifyAndPack: verifyAndPack.call(run)
    })
})
