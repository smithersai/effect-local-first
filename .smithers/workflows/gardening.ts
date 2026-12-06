import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const promptCheck = CiJob.make("gardening-prompt", {
  steps: [
    {
      name: "verify-prompt",
      run: "test -s .smithers/prompts/gardening.md && head -n 5 .smithers/prompts/gardening.md"
    }
  ]
})

const checkAndLint = CiJob.make("check-and-lint", {
  steps: [
    { name: "install", run: "pnpm install --frozen-lockfile", timeoutSeconds: 300 },
    { name: "typecheck", run: "pnpm run check", timeoutSeconds: 300 },
    { name: "circular", run: "pnpm run circular" },
    { name: "lint", run: "pnpm run lint", timeoutSeconds: 300 }
  ]
})

const testAndPack = CiJob.make("test-and-pack", {
  needs: ["check-and-lint"],
  steps: [
    { name: "install", run: "pnpm install --frozen-lockfile", timeoutSeconds: 300 },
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

export default Flow.make("gardening", {
  description: "Daily effect-local-first gardening: verify prompt, typecheck, circular check, lint, 100% coverage tests, build, and packed-consumer.",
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
    promptCheck: CiJob.Result,
    checkAndLint: CiJob.Result,
    testAndPack: CiJob.Result
  }),
  body: (run) =>
    Node.all({
      promptCheck: promptCheck.call(run),
      checkAndLint: checkAndLint.call(run),
      testAndPack: testAndPack.call(run)
    })
})
