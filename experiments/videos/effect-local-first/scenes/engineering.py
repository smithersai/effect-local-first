"""Engineering: one long poll through ElectricCollection, failed twice on purpose, drawn from data/trace.json."""
import json
import pathlib

from draw import BG, CODE_BG, DEVICE, FAULT, INK, MUTED, PAPER, RULE, SERVER, WAIT, Scene, ease, mix

DATA = pathlib.Path(__file__).resolve().parent.parent / "data"
TRACE = json.loads((DATA / "trace.json").read_text())
CHECKS = json.loads((DATA / "local_checks.json").read_text())
LOG = TRACE["log"]
CUT = next(s for s in TRACE["spans"] if s.get("electric.shape.complete") is False)
WHOLE = [s for s in TRACE["spans"] if s.get("electric.shape.rows") == 1][-1]
COLLECTION = "packages/effect-electric/src/ElectricCollection.ts"
BATCH = "packages/effect-electric/src/internal/Batch.ts"
# The third row's batch as the stand-in server sends it, and the part that arrived.
BODY = json.dumps([
    {"key": '"public"."todos"/"3"', "value": {"id": "3", "title": "Tell someone", "done": False},
     "headers": {"operation": "insert"}},
    {"headers": {"control": "up-to-date"}},
], separators=(",", ":"))
ARRIVED = BODY[:CUT["electric.shape.bytes"]]

# Excerpts of the project's own code; checks.py compares each with its source, ignoring only whitespace.
CODE = {
    "attempt": (COLLECTION, [
        "if (response.status >= 500 ||", "    response.status === 429) {"], [
        "const retryAfterMs = SyncPolicy.retryAfterMs(",
        '  response.headers.get("retry-after"),',
        "  yield* Clock.currentTimeMillis", ")",
        "return yield* new RequestFailed({", "  status: response.status, retryAfterMs })"]),
    "comment": (COLLECTION, [
        "// Electric 1.5.28 takes a response's handle and offset from its headers",
        "// before it parses the body"]),
    "read": (COLLECTION, [
        "const body = yield* Effect.tryPromise({", "  try: () => response.arrayBuffer(),"], [
        "const rows = rowsIn(new TextDecoder().decode(body))"], [
        "if (rows === undefined || headless)", "  return new Unreadable({", "    status: response.status,",
        "    bytes: body.byteLength })"]),
    "rowsIn": (BATCH, [
        "try {", "  const batch: unknown = JSON.parse(body)", "  if (!Array.isArray(batch)) return undefined"], [
        "} catch {", "  return undefined", "}"]),
    "reconnect": (COLLECTION, [
        "yield* woken.release", "if (halted) {", "  session!.cleanup()", "  startSession(controls!)", "}",
        "yield* restart.open"]),
}


def lines(key):
    """An excerpt's parts, with an ellipsis where source lines are left out."""
    out = []
    for i, part in enumerate(CODE[key][1:]):
        out += (["// ..."] if i else []) + part
    return out


def when(lane, name, nth=0, detail=None):
    found = [e["ms"] for e in LOG if e["lane"] == lane and e["name"] == name and (detail is None or detail in e["detail"])]
    return found[nth] / 1000


FAILED, STOPPED, RECONNECT = when("sync", "Failed"), when("sync", "Stopped"), when("app", "reconnect")
CUT_AT = when("server", "200", detail="cut")
RETRIED = min(e["ms"] for e in LOG if e["lane"] == "sync" and e["name"] == "Sent" and e["ms"] / 1000 > FAILED) / 1000
WHOLE_AT, ROWS_3 = when("server", "200", detail="1 insert"), when("rows", "3")


def opening(f, t):
    f.text(56, 84, "A download that stops halfway", 58, "display", alpha=ease(t, 0, 0.5))
    f.text(58, 166, "What effect-electric does with the rows that were in it", 27, "regular", MUTED, alpha=ease(t, 0.4, 0.5))
    y, x0, x1 = 390, 300, 980
    f.box(56, 320, 210, 140, PAPER, SERVER, 2, radius=8)
    f.text(161, 390, "server", 26, "semibold", SERVER, "mm", back=PAPER)
    f.box(1014, 320, 210, 140, PAPER, DEVICE, 2, radius=8)
    f.text(1119, 390, "device", 26, "semibold", DEVICE, "mm", back=PAPER)
    f.line(x0, y, x1, y, RULE, 4)
    # The message travels and only its first part gets through.
    go = ease(t, 1.2, 2.6)
    head = x0 + (x1 - x0) * go
    kept = CUT["electric.shape.bytes"] / WHOLE["electric.shape.bytes"]
    size = 440
    broken = t > 2.9
    tail = max(x0, head - (size * kept if broken else size))
    if head > tail:
        f.line(tail, y, head, y, SERVER, 14)
    if broken:
        a = ease(t, 2.9, 0.3)
        f.line(628, y - 34, 652, y + 34, FAULT, 5, a)
        f.text(640, y - 62, f"{CUT['electric.shape.bytes']} of {WHOLE['electric.shape.bytes']} bytes arrive", 23, "semibold", FAULT, "mm", alpha=a)


NODES = [  # x, y, name, where, color
    (56, 190, "Electric", "reads Postgres", SERVER), (298, 190, "ShapeSource", "ShapeSource.ts", DEVICE),
    (540, 190, "attempt", "ElectricCollection.ts", DEVICE), (782, 190, "rowsIn", "internal/Batch.ts", DEVICE),
    (1024, 190, "ShapeStream", "Electric's client", SERVER), (1024, 410, "fenced", "internal/fence.ts", DEVICE),
    (782, 410, "Collection", "TanStack DB rows", DEVICE),
]


def path(f, t):
    f.title("The path of one response", t)
    reach = 0.3 + t * 0.95
    for i, (x, y, name, where, color) in enumerate(NODES):
        a = ease(reach, i + 0.2, 0.5)
        f.box(x, y, 200, 96, PAPER, color, 2, radius=8, alpha=a)
        f.text(x + 100, y + 36, name, 24, "monobold" if i not in (0,) else "semibold", color, "mm", alpha=a, back=PAPER)
        f.text(x + 100, y + 68, where, 17, "regular", MUTED, "mm", alpha=a, back=PAPER)
        grow = ease(reach, i + 0.7, 0.4)
        if i < 4:
            f.arrow(x + 204, y + 48, x + 238, y + 48, grow=grow)
        elif i == 4:
            f.arrow(x + 100, y + 100, x + 100, 406, grow=grow)
        elif i == 5:
            f.arrow(x - 4, y + 48, x - 38, y + 48, grow=grow)
    f.line(540, 172, 540 + 442 * ease(t, 7.2, 0.7), 172, WAIT, 4, alpha=1 if t > 7.2 else 0)
    f.text(761, 148, "the check happens here", 21, "semibold", WAIT, "mm", alpha=ease(t, 7.4, 0.5))
    notes = ["ShapeSource sends the request with fetch.", "attempt reads the whole body before anyone else.",
             "rowsIn checks every message in it.", "fenced lets only the current session write."]
    for i, text in enumerate(notes):
        a = ease(t, 1.6 + i * 1.3, 0.5)
        f.text(56, 398 + i * 36, text, 21, alpha=a)
    f.source("Drawn from packages/effect-electric/src at 3e0a993")


def retry(f, t):
    f.title("First failure: the server answers 503", t)
    f.code(56, 112, 560, 350, lines("attempt"), 18, t=t, label="ElectricCollection.ts, attempt", leading=1.72)
    # The default policy, computed from SyncPolicy.ts: 1 s doubling to 10 s, each wait jittered 80 to 120 percent.
    waits = [min(2 ** n, 10) for n in range(6)]
    left, base, top = 706, 470, 160
    f.text(660, 116, "Default wait before each retry, in seconds", 19, "medium", MUTED)
    for s in (0, 4, 8, 12):
        y = base - (base - top) * s / 12
        f.line(left, y, 1224, y, RULE, 1.5)
        f.text(left - 12, y, str(s), 18, "regular", MUTED, "rm")
    for n, wait in enumerate(waits):
        a = ease(t, 1.2 + n * 0.45, 0.5)
        x = left + 24 + n * 84
        h = (base - top) * wait / 12 * a
        f.box(x, base - h, 44, h, WAIT, radius=2)
        lo, hi = (base - (base - top) * wait * k / 12 for k in (0.8, 1.2))
        f.line(x + 60, lo, x + 60, hi, INK, 2, alpha=a)
        for v in (lo, hi):
            f.line(x + 55, v, x + 65, v, INK, 2, alpha=a)
        f.text(x + 22, base + 12, str(n + 1), 18, "regular", MUTED, "ma")
    f.text(1224, base + 40, "retry number; whiskers show the jitter", 17, "regular", MUTED, "ra")
    a = ease(t, 5.4, 0.5)
    f.text(56, 486, "In the traced run", 22, "semibold", alpha=a)
    f.text(56, 522, f"retry-after asked for 1 s. The retry left after {RETRIED - FAILED:.2f} s.", 21, alpha=a)
    f.source("Chart computed from SyncPolicy.ts, not measured. Trace: trace/trace.ts, local stand-in server.")


def trap(f, t):
    f.title("Second failure: a 200 whose body is cut", t)
    f.box(56, 116, 1168, 262, PAPER, radius=8)
    f.text(84, 136, "HTTP 200", 24, "monobold", SERVER, back=PAPER)
    f.text(84, 186, "electric-handle: stub-1", 21, "mono", alpha=ease(t, 0.5), back=PAPER)
    f.box(76, 214, 330, 38, mix(WAIT, PAPER, 0.22), radius=4, alpha=ease(t, 3.4), back=PAPER)
    f.text(84, 221, "electric-offset: 2_0", 21, "monobold", alpha=ease(t, 0.7), back=mix(mix(WAIT, PAPER, 0.22), PAPER, ease(t, 3.4)))
    f.text(430, 222, "says: you now have everything up to 2_0", 20, "medium", WAIT, alpha=ease(t, 3.4), back=PAPER)
    f.line(84, 270, 1196, 270, RULE, 1.5)
    n = round(len(ARRIVED) * ease(t, 1.2, 1.4))
    f.text(84, 296, ARRIVED[:n], 21, "mono", back=PAPER)
    a = ease(t, 2.7, 0.3)
    end = 84 + 21 * 0.602 * len(ARRIVED)
    f.line(end + 8, 286, end + 8, 330, FAULT, 4, a, PAPER)
    f.text(end + 26, 297, "the body ends here", 21, "semibold", FAULT, alpha=a, back=PAPER)
    b = ease(t, 5.6, 0.5)
    f.text(56, 408, "The source says why this is a trap", 22, "semibold", alpha=b)
    if b > 0.01:
        f.code(56, 446, 1168, 108, lines("comment"), 20, t=t - 5.8, leading=1.7)
    f.source("Comment: ElectricCollection.ts, attempt. Body: the stand-in server's third-row batch, cut at 40 bytes.")


def guard(f, t):
    f.title("The guard: read it all, check it, then pass it on", t)
    f.code(56, 112, 640, 350, lines("read"), 18, t=t, label="ElectricCollection.ts, attempt", leading=1.72, marks=(5, 6) if t > 6.2 else ())
    f.code(720, 112, 504, 274, lines("rowsIn"), 17, t=t - 2.6, label="internal/Batch.ts, rowsIn", leading=1.72, marks=(1, 5) if t > 4.6 else ())
    a = ease(t, 6.6, 0.5)
    f.text(720, 420, "40 bytes are not valid JSON,", 22, "semibold", FAULT, alpha=a)
    f.text(720, 454, "so rowsIn returns undefined and Electric's", 21, alpha=a)
    f.text(720, 484, "client never sees the response.", 21, alpha=a)
    f.source(f"Code: {COLLECTION} and {BATCH}, shortened")


def restart(f, t):
    f.title("The shape stops, and waits to be told", t)
    f.code(56, 112, 540, 290, lines("reconnect"), 20, t=t, label="ElectricCollection.ts, reconnect", leading=1.72, marks=(3,) if t > 4.8 else ())
    steps = [("Stopped", "the sync stream reports it, with the cause", FAULT, 0.6), ("Rows stay", "both rows already held can still be read", DEVICE, 2.0),
             ("reconnect", "the old session is cleaned up", INK, 4.6), ("New session", "starts from the last batch that was stored", DEVICE, 5.8)]
    for i, (head, text, color, start) in enumerate(steps):
        a = ease(t, start, 0.5)
        y = 122 + i * 84
        f.dot(650, y + 15, 8, color, a)
        if i < 3:
            f.line(650, y + 30, 650, y + 84, RULE, 2, ease(t, steps[i + 1][3], 0.4))
        f.text(680, y, head, 24, "semibold", color, alpha=a)
        f.text(680, y + 34, text, 21, alpha=a)
    a = ease(t, 7.4, 0.5)
    f.text(56, 486, "Last stored offset: 1_0. The cut response said 2_0, and that was never taken.", 23, "medium", alpha=a)
    f.source(f"Code: {COLLECTION}")


def timeline(f, t):
    f.title("The whole run, as recorded", t)
    left, right, span = 210, 1190, 2.0

    def x(s):
        return left + (right - left) * s / span

    now = ease(t, 0.5, 8.0) * span if t < 8.5 else span
    # ease() slows at both ends; the sweep is only a reveal, positions come from the trace.
    for s in (0, 0.5, 1.0, 1.5, 2.0):
        f.line(x(s), 130, x(s), 520, RULE, 1.2)
        f.text(x(s), 530, f"{s:.1f} s", 18, "regular", MUTED, "ma")
    for y, name in ((190, "Server answers"), (318, "Sync state"), (446, "Rows held")):
        f.text(56, y, name, 20, "semibold", anchor="lm")
    answers = [(when("server", "200"), "200, 2 rows", DEVICE, 0, "la"), (when("server", "503"), "503", FAULT, 1, "la"),
               (CUT_AT, "200, cut", FAULT, 0, "ra"), (WHOLE_AT, "200, whole", DEVICE, 0, "ra")]
    for s, label, color, low, anchor in answers:
        if now >= s:
            f.dot(x(s), 190, 8, color)
            f.text(x(s) + (12 if anchor == "la" else -12), 206 if low else 152, label, 19, "medium", color, anchor)
    states = [(0, FAILED, DEVICE, ""), (FAILED, RETRIED, WAIT, f"waiting {RETRIED - FAILED:.2f} s"), (RETRIED, STOPPED, DEVICE, ""),
              (STOPPED, RECONNECT, FAULT, "stopped"), (RECONNECT, span, DEVICE, "synced")]
    for a, b, color, label in states:
        if now > a:
            f.box(x(a), 296, max(1, x(min(b, now)) - x(a) - 1), 44, color, radius=0)
            if label and now > a + (b - a) * 0.9:
                f.text((x(a) + x(b)) / 2, 318, label, 19, "semibold", (255, 255, 255), "mm", back=color)
    if now > RECONNECT:
        f.text(x(RECONNECT) - 8, 268, "app calls reconnect", 18, "medium", INK, "rm")
        f.line(x(RECONNECT), 256, x(RECONNECT), 294, INK, 2)
    two = when("rows", "2")

    def row(n):
        return 490 - n * 30

    points = [(0, 0), (two, 2), (ROWS_3, 3), (span, 3)]
    for (a, n), (b, m) in zip(points, points[1:]):
        if now > a:
            f.line(x(a), row(n), x(min(b, now)), row(n), DEVICE, 4)
        if now >= b:
            f.line(x(b), row(n), x(b), row(m), DEVICE, 4)
    if now > 0.5:
        f.text(x(0.5) + 10, row(2) + 10, "2 rows, readable throughout", 19, "medium", DEVICE)
    if now >= span:
        f.text(right, row(3) - 28, "3 rows", 19, "medium", DEVICE, "ra")
    f.source(f"data/trace.json: one run, Node {CHECKS['node']}, real collection code, local stand-in server in place of Electric")


def compare(f, t):
    f.title("The same two failures, without the guard", t)
    bare = TRACE["bare"]
    cols = [(56, "Electric client alone", bare["client"], bare["nextOffset"], len(bare["rows"]), FAULT, 0.4),
            (660, "With effect-electric", "ElectricCollection.make", TRACE["nextOffset"], len(TRACE["rows"]["last"]), DEVICE, 3.4)]
    names = ["Write the docs", "Ship it", "Tell someone"]
    for x, head, what, offset, count, color, start in cols:
        a = ease(t, start, 0.5)
        f.box(x, 112, 564, 440, PAPER, radius=8, alpha=a)
        f.text(x + 28, 132, head, 26, "semibold", color, alpha=a, back=PAPER)
        f.text(x + 28, 170, what, 18, "mono", MUTED, alpha=a, back=PAPER)
        b = ease(t, start + 0.8, 0.5)
        f.text(x + 28, 216, "asks next from", 21, alpha=b, back=PAPER)
        f.text(x + 200, 206, offset.split("=")[1].split()[0], 34, "monobold", color, alpha=b, back=PAPER)
        for i, name in enumerate(names):
            c = ease(t, start + 1.4 + i * 0.3, 0.4)
            y = 276 + i * 62
            got = i < count
            f.box(x + 28, y, 508, 48, mix(DEVICE, PAPER, 0.16) if got else PAPER, None if got else FAULT, 2, radius=5, alpha=c, back=PAPER)
            f.text(x + 48, y + 11, name, 21, "medium", INK if got else FAULT, alpha=c, back=mix(DEVICE, PAPER, 0.16) if got else PAPER)
            if not got:
                f.text(x + 516, y + 12, "not delivered", 20, "semibold", FAULT, "ra", alpha=c, back=PAPER)
        f.text(x + 28, 484, f"{count} of 3 rows", 30, "display", color, alpha=ease(t, start + 2.2, 0.5), back=PAPER)
    f.source("Same stand-in server and faults. The client alone was given 5 s and onError: () => ({}).")


def limits(f, t):
    f.title("What this run does and does not show", t)
    unit = CHECKS["electricUnit"]
    rows = [("Shown", "Collection, retry policy, batch check and session restart are the project's code.", DEVICE),
            ("Shown", f"{unit['passed']} of {unit['tests']} tests pass in the five suites that need no server.", DEVICE),
            ("Not shown", "A real Electric or Postgres. The server was a small script on this machine.", FAULT),
            ("Not shown", "Speed. The timings come from a single local run.", FAULT)]
    for i, (head, text, color) in enumerate(rows):
        a = ease(t, 0.3 + i * 1.1, 0.5)
        y = 128 + i * 78
        f.text(56, y, head, 24, "semibold", color, alpha=a)
        f.text(220, y + 1, text, 23, alpha=a)
        f.line(56, y + 52, 1224, y + 52, RULE, 1.5, alpha=a)
    f.text(56, 468, "$ node experiments/videos/effect-local-first/trace/trace.ts", 25, "mono", alpha=ease(t, 5.0, 0.6))
    f.source("Suites: " + ", ".join(unit["files"]) + f". Run on 25 Dec 2026 at 3e0a993.")


SCENES = [
    Scene("opening", 7, [(0.3, 6.8, "Something between the server and a device cuts a sync response short. What happens to the rows that were in it?")], opening),
    Scene("path", 10, [(0.2, 4.6, "In effect-electric, a response passes through a few named parts on its way to the rows."),
                       (4.8, 9.8, "The important one is attempt. It sits between the network and Electric's own client.")], path),
    Scene("retry", 10, [(0.2, 4.8, "We failed one request twice. The first time, the server answered 503."),
                        (5.0, 9.8, "The policy waits, never less than the server's retry-after, up to a minute, then asks again.")], retry),
    Scene("trap", 10.5, [(0.2, 5.2, "The second answer looks fine: status 200. But the body ends early, as if a proxy had closed it."),
                         (5.4, 10.3, "Electric's client moves its offset before reading the body, so it can skip these rows.")], trap),
    Scene("guard", 10.5, [(0.2, 5.4, "So attempt reads the whole body first, and rowsIn checks that it is a complete batch."),
                          (5.6, 10.3, "This one is not. It becomes Unreadable, and the new offset is never taken.")], guard),
    Scene("restart", 10, [(0.2, 4.4, "The shape stops and says so. Rows already on the device stay readable."),
                          (4.6, 9.8, "When the app calls reconnect, a new session asks again from the last stored batch.")], restart),
    Scene("timeline", 12, [(0.2, 5.8, "Here is that run on a clock: a 503, a wait of about a second, then the cut response."),
                           (6.0, 11.8, "The app reconnects, the same batch comes back whole, and the third row lands.")], timeline),
    Scene("compare", 10.5, [(0.2, 5.0, "Electric's client alone, given the same failures, asks from 2_0 and misses the third row."),
                            (5.2, 10.3, "With the guard, the next request starts at 1_0 and all three rows arrive.")], compare),
    Scene("limits", 9, [(0.2, 4.6, "The server here was a stand-in, so this shows the client's side only."),
                        (4.8, 8.8, "The trace script is in this bundle. Run it to repeat the test.")], limits),
]
