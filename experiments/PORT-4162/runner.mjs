import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads"
import { setImmediate as yieldNow } from "node:timers/promises"
import { Replica } from "./replica.mjs"

const handle = (r, mode, method, args) => {
  if (method === "apply") return r.apply(...args, mode, yieldNow)
  if (method === "view") return r.view(...args)
  throw new TypeError("Unknown method")
}

if (!isMainThread) {
  const r = new Replica()
  parentPort.on("message", async ({ id, method, args }) => {
    try {
      parentPort.postMessage({ id, value: await handle(r, workerData, method, args) })
    } catch (e) {
      parentPort.postMessage({ id, error: e.message })
    }
  })
}

export const modes = ["today-model", "one-parse", "main-sliced", "worker-bulk", "worker-sliced"]
export async function session(name) {
  if (!modes.includes(name)) throw new TypeError("Unknown session")
  const mode = { "today-model": "twice", "one-parse": "bulk", "main-sliced": "sliced",
    "worker-bulk": "bulk", "worker-sliced": "sliced" }[name]
  if (!name.startsWith("worker-")) {
    const r = new Replica()
    return {
      apply: (...args) => handle(r, mode, "apply", args),
      view: (...args) => handle(r, mode, "view", args),
      close: async () => {}
    }
  }
  const worker = new Worker(new URL(import.meta.url), { workerData: mode })
  let next = 0
  const waiting = new Map()
  const fail = e => {
    for (const p of waiting.values()) p.reject(e)
    waiting.clear()
  }
  worker.on("error", fail)
  worker.on("exit", code => fail(new Error("worker exited: " + code)))
  worker.on("message", ({ id, value, error }) => {
    const p = waiting.get(id)
    waiting.delete(id)
    if (error !== undefined) p.reject(new Error(error))
    else p.resolve(value)
  })
  const call = (method, args, transfer = []) => new Promise((resolve, reject) => {
    const id = next++
    waiting.set(id, { resolve, reject })
    try { worker.postMessage({ id, method, args }, transfer) }
    catch (e) { waiting.delete(id); reject(e) }
  })
  const s = {
    apply: (...args) => call("apply", args, [args[0]]),
    view: (...args) => call("view", args),
    close: () => worker.terminate()
  }
  try { await s.view() } catch (e) { await s.close(); throw e }
  return s
}

export const encode = s => new TextEncoder().encode(s).buffer
export const change = (op, id, fields = {}) => ({
  key: String(id), value: { id: String(id), ...fields }, headers: { operation: op }
})
export const end = { headers: { control: "up-to-date" } }
export const title = id => 'Task ' + id + ' café 📋 "{\\}" ' + "review the offline work queue. ".repeat(3)
export const seed = encode(JSON.stringify([
  ...Array.from({ length: 100 }, (_, id) => change("insert", id, { title: "Cached " + id, done: false })),
  end
]))
export function makeBody(n, cut = false) {
  const rows = Array.from({ length: n }, (_, id) =>
    change(id < 100 ? "update" : "insert", id, { title: title(id), done: id % 4 === 0 }))
  const json = JSON.stringify([...rows, end])
  return encode(cut ? json.slice(0, -7) : json)
}
