const text = new TextDecoder()
const operations = new Set(["insert", "update", "delete"])
const object = x => x !== null && typeof x === "object" && !Array.isArray(x)
const fail = reason => { throw new Error(reason) }
const ws = ch => ch === " " || ch === "\t" || ch === "\r" || ch === "\n"

function whole(s) {
  let batch
  try { batch = JSON.parse(s) } catch { fail("wire") }
  if (!Array.isArray(batch)) fail("wire")
  return batch
}

function envelope(m) {
  if (!object(m) || !object(m.headers)) fail("wire")
  if (typeof m.key === "string" && object(m.value) && operations.has(m.headers.operation)) {
    return m.headers.operation
  }
  if (!("key" in m) && m.headers.control === "up-to-date") return "end"
  fail("wire")
}

// Array framing only. Each completed object still goes through the native JSON parser.
// Do not accept a trailing comma or anything beyond the closing bracket.
export async function scan(bytes, visit, yieldNow, quantum = 65536) {
  if (!Number.isSafeInteger(quantum) || quantum < 1) fail("quantum")
  const decoder = new TextDecoder()
  let state = "array", depth = 0, quoted = false, escape = false, prefix = ""
  const read = s => {
    let start = state === "object" ? 0 : -1
    for (let i = 0; i < s.length; i++) {
      const c = s[i]
      if (state === "object") {
        if (quoted) {
          if (escape) escape = false
          else if (c === "\\") escape = true
          else if (c === '"') quoted = false
        } else if (c === '"') quoted = true
        else if (c === "{") depth++
        else if (c === "}" && --depth === 0) {
          let message
          try { message = JSON.parse(prefix + s.slice(start, i + 1)) } catch { fail("wire") }
          prefix = ""
          start = -1
          state = "delimiter"
          visit(message)
        }
        continue
      }
      if (ws(c)) continue
      if (state === "array" && c === "[") state = "first"
      else if ((state === "first" || state === "next") && c === "{") {
        state = "object"
        start = i
        depth = 1
      } else if ((state === "first" || state === "delimiter") && c === "]") state = "closed"
      else if (state === "delimiter" && c === ",") state = "next"
      else fail("wire")
    }
    if (start >= 0 && state === "object") {
      prefix += s.slice(start)
      if (prefix.length > 1024 * 1024) fail("wire")
    }
  }
  for (let i = 0; i < bytes.length; i += quantum) {
    read(decoder.decode(bytes.subarray(i, i + quantum), { stream: true }))
    if (i + quantum < bytes.length) await yieldNow()
  }
  read(decoder.decode())
  if (state !== "closed") fail("wire")
}

const own = (x, key) => Object.hasOwn(x, key)
export class Replica {
  #rows = new Map()
  #cursor = 0
  #busy = false

  view(start = 0, width = 40) {
    const rows = []
    for (let id = start; id < start + width; id++) {
      const row = this.#rows.get(id)
      if (row) rows.push({ ...row })
    }
    return { cursor: this.#cursor, size: this.#rows.size, rows }
  }

  async apply(buffer, from, to, mode, yieldNow) {
    if (this.#busy) return { ok: false, reason: "busy" }
    if (from !== this.#cursor || !Number.isSafeInteger(to) || to <= from) {
      return { ok: false, reason: "cursor" }
    }
    this.#busy = true
    try {
      const bytes = new Uint8Array(buffer)
      const edits = new Map()
      let ended = false
      const visit = m => {
        const op = envelope(m)
        if (ended) fail("wire")
        if (op === "end") { ended = true; return }
        const v = m.value
        const id = Number(m.key)
        if (!Number.isSafeInteger(id) || id < 0 || String(id) !== m.key || v.id !== m.key) fail("row")
        const old = edits.has(id) ? edits.get(id) : this.#rows.get(id)
        if (op === "delete") {
          edits.set(id, undefined)
          return
        }
        if ((op === "insert" && old !== undefined) || (op === "update" && old === undefined) ||
            (own(v, "title") && typeof v.title !== "string") ||
            (own(v, "done") && typeof v.done !== "boolean")) fail("row")
        const title = own(v, "title") ? v.title : old?.title
        const done = own(v, "done") ? v.done : old?.done
        if (title === undefined || done === undefined) fail("row")
        edits.set(id, { id: v.id, title, done })
      }
      if (mode === "sliced") await scan(bytes, visit, yieldNow)
      else if (mode === "bulk" || mode === "twice") {
        if (mode === "twice") {
          for (const m of whole(text.decode(bytes))) envelope(m)
          // Model the accepted body being handed back to a separate downstream parser.
        }
        for (const m of whole(text.decode(bytes))) visit(m)
      } else throw new TypeError("Unknown mode")
      // No yield, observable callback, or cursor change before all bytes and rows validate.
      for (const [id, row] of edits) {
        if (row === undefined) this.#rows.delete(id)
        else this.#rows.set(id, row)
      }
      this.#cursor = to
      return { ok: true }
    } catch (e) {
      if (e.message !== "wire" && e.message !== "row") throw e
      return { ok: false, reason: e.message }
    } finally {
      this.#busy = false
    }
  }
}
