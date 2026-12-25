import { makeBody, seed, session } from "./runner.mjs"
const s = await session("worker-sliced")
try {
  await s.apply(seed.slice(0), 0, 1)
  const cut = s.apply(makeBody(12000, true), 1, 2)
  console.log("scroll while catching up:", await s.view(50, 1))
  console.log("cut tail:", await cut, "cursor:", (await s.view()).cursor)
  console.log("retry from committed cursor:", await s.apply(makeBody(12000), 1, 2))
  console.log("scroll after install:", await s.view(50, 1))
} finally { await s.close() }
