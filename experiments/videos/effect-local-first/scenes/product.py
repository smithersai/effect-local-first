"""Product: the repository's own quickstart, step by step, then its real output."""
import json
import pathlib

from draw import BG, CODE_BG, DEVICE, FAULT, INK, MUTED, PAPER, RULE, Scene, ease

DATA = pathlib.Path(__file__).resolve().parent.parent / "data"
CHECKS = json.loads((DATA / "local_checks.json").read_text())
SOURCE = "packages/effect-tanstack-db/examples/quickstart.ts"

# Excerpts are the file's own code, broken into shorter lines to fit. checks.py compares them with the source.
CODE = {
    "schema": ["export const Todo = Schema.Struct({", "  id: Schema.String,", "  title: Schema.String,",
               "  done: Schema.Boolean })", "", "const todos = yield* Collection.local({", '  id: "todos",', "  schema: Todo,",
               "  getKey: (todo) => todo.id })"],
    "query": ["const open = yield* LiveQuery.make((q) =>", "  q", "    .from({ todo: todos.tanstack })",
              "    .where(({ todo }) =>", "      Query.eq(todo.done, false))", "    .orderBy(({ todo }) => todo.title)",
              "    .select(({ todo }) => ({", "      id: todo.id, title: todo.title }))", ")", "yield* open.preload"],
    "insert": ["yield* todos.insert([", '  { id: "1", title: "Write the docs",', "    done: false },",
               '  { id: "2", title: "Ship it",', "    done: false }", "])", "const before = (yield* open.toArray)",
               "  .map(({ title }) => title)"],
    "update": ['yield* todos.update("1", (todo) => {', "  todo.done = true", "})", "const after = (yield* open.toArray)",
               "  .map(({ title }) => title)"],
    "duplicate": ["const duplicate = yield* Effect.flip(", "  todos.insert({", '    id: "2",', '    title: "Ship it again",',
                  "    done: false }))"],
}
LEFT, CW, RIGHT, RW = 56, 600, 692, 532


def opening(f, t):
    f.text(56, 74, "A todo list, and a query that keeps up", 46, "display", alpha=ease(t, 0, 0.5))
    f.text(58, 142, "The effect-tanstack-db quickstart, start to finish", 26, "regular", MUTED, alpha=ease(t, 0.3, 0.5))
    done = ease(t, 3.6, 0.4)
    table(f, 56, 270, 540, "todos", [("1", "Write the docs", done > 0.5, ease(t, 1.0), 0), ("2", "Ship it", False, ease(t, 1.4), 0)])
    # The finished row leaves the query while the table keeps it.
    a = ease(t, 1.8) * (1 - ease(t, 4.0, 0.6))
    result(f, 684, 270, 540, "open todos", [("Ship it", ease(t, 1.8), 0), ("Write the docs", a, 1)])


def table(f, x, y, w, name, rows, height=None):
    height = height or 210
    f.box(x, y, w, height, PAPER, radius=8)
    f.text(x + 22, y + 16, name, 20, "monobold", DEVICE, back=PAPER)
    f.text(x + 22, y + 52, "id", 17, "regular", MUTED, back=PAPER)
    f.text(x + 80, y + 52, "title", 17, "regular", MUTED, back=PAPER)
    f.text(x + w - 110, y + 52, "done", 17, "regular", MUTED, back=PAPER)
    f.line(x + 22, y + 80, x + w - 22, y + 80, RULE, 1.5)
    for i, (key, title, done, alpha, _) in enumerate(rows):
        ry = y + 94 + i * 48
        f.text(x + 22, ry + 6, key, 21, "mono", alpha=alpha, back=PAPER)
        f.text(x + 80, ry + 5, title, 21, "medium", alpha=alpha, back=PAPER)
        f.text(x + w - 110, ry + 6, "true" if done else "false", 20, "mono", DEVICE if done else MUTED, alpha=alpha, back=PAPER)


def result(f, x, y, w, name, rows, height=None):
    height = height or 210
    f.box(x, y, w, height, PAPER, DEVICE, 2, radius=8)
    f.text(x + 22, y + 16, name, 20, "monobold", DEVICE, back=PAPER)
    f.text(x + w - 22, y + 18, "live query", 17, "regular", MUTED, "ra", back=PAPER)
    f.line(x + 22, y + 52, x + w - 22, y + 52, RULE, 1.5)
    if all(alpha < 0.05 for _, alpha, _ in rows):
        f.text(x + 22, y + 78, "no rows yet", 21, "regular", MUTED, back=PAPER)
    for title, alpha, slot in rows:
        ry = y + 72 + slot * 48
        f.dot(x + 32, ry + 13, 5, DEVICE, alpha, back=PAPER)
        f.text(x + 52, ry, title, 21, "medium", alpha=alpha, back=PAPER)


def setup(f, t):
    f.title("Start from a checkout", t)
    lines = [("$ node --version", 0.4, INK), (f"v{CHECKS['node']}", 1.0, None), ("$ pnpm install --frozen-lockfile", 1.8, INK),
             ("$ cd packages/effect-tanstack-db", 3.4, INK), ("$ node examples/quickstart.ts", 4.6, INK)]
    f.box(56, 118, 1168, 290, CODE_BG, radius=8)
    for i, (text, start, kind) in enumerate(lines):
        n = round(len(text) * ease(t, start, 0.7)) if kind else len(text)
        f.text(86, 146 + i * 50, text[:n], 24, "mono", (232, 240, 243) if kind else (150, 171, 184),
               alpha=1 if kind else ease(t, start, 0.2), back=CODE_BG)
    f.text(56, 450, "What the example needs", 23, "semibold", alpha=ease(t, 5.4))
    f.text(56, 490, "Node 26.15.1 or newer, and pnpm.", 21, alpha=ease(t, 5.7))
    f.text(56, 524, "No server, no database and no network once installed. The rows live in memory.", 21, alpha=ease(t, 6.0))
    f.source("Source: package.json engines field and README.md at 3e0a993")


def step(title, key, right, marks=()):
    def draw(f, t):
        f.title(title, t)
        f.code(LEFT, 112, CW, 64 + len(CODE[key]) * 34.4, CODE[key], 20, t=t, label="examples/quickstart.ts", marks=marks, leading=1.72)
        right(f, t)
        f.source(f"Code: {SOURCE}, line breaks added")
    return draw


def schema_side(f, t):
    table(f, RIGHT, 112, RW, "todos", [])
    for i, (head, text) in enumerate([("schema", "the shape every row must have"), ("getKey", "which field identifies a row"),
                                      ("yield*", "runs the Effect and hands back its result")]):
        a = ease(t, 2.4 + i * 1.1, 0.5)
        f.text(RIGHT, 364 + i * 56, head, 21, "monobold", alpha=a)
        f.text(RIGHT + 110, 363 + i * 56, text, 21, alpha=a)


def query_side(f, t):
    table(f, RIGHT, 112, RW, "todos", [])
    f.arrow(RIGHT + RW / 2, 326, RIGHT + RW / 2, 350, DEVICE, 3, grow=ease(t, 1.6))
    if t > 2.0:
        result(f, RIGHT, 354, RW, "open", [])


def insert_side(f, t):
    a, b = ease(t, 2.0), ease(t, 2.5)
    table(f, RIGHT, 112, RW, "todos", [("1", "Write the docs", False, a, 0), ("2", "Ship it", False, b, 0)])
    f.arrow(RIGHT + RW / 2, 326, RIGHT + RW / 2, 350, DEVICE, 3)
    result(f, RIGHT, 354, RW, "open", [("Ship it", ease(t, 3.4), 0), ("Write the docs", ease(t, 3.4), 1)])


def update_side(f, t):
    done = t > 2.2
    table(f, RIGHT, 112, RW, "todos", [("1", "Write the docs", done, 1, 0), ("2", "Ship it", False, 1, 0)])
    f.arrow(RIGHT + RW / 2, 326, RIGHT + RW / 2, 350, DEVICE, 3)
    result(f, RIGHT, 354, RW, "open", [("Ship it", 1, 0), ("Write the docs", 1 - ease(t, 3.0, 0.7), 1)])


def duplicate_side(f, t):
    table(f, RIGHT, 112, RW, "todos", [("1", "Write the docs", True, 1, 0), ("2", "Ship it", False, 1, 0)])
    a = ease(t, 2.4)
    f.box(RIGHT, 354, RW, 210, PAPER, FAULT, 2, radius=8, alpha=a)
    f.text(RIGHT + 22, 372, "MutationRefused", 24, "monobold", FAULT, alpha=a, back=PAPER)
    f.text(RIGHT + 22, 420, 'operation: "insert"', 20, "mono", alpha=a, back=PAPER)
    f.text(RIGHT + 22, 466, "Key 2 is already taken, so nothing changes.", 21, alpha=ease(t, 3.2), back=PAPER)
    f.text(RIGHT + 22, 500, "The failure is a typed value, not a throw.", 21, alpha=ease(t, 3.8), back=PAPER)


def run(f, t):
    f.title("Run it and compare", t)
    f.box(56, 112, 1168, 452, CODE_BG, radius=8)
    command = "$ node examples/quickstart.ts"
    f.text(86, 138, command[:round(len(command) * ease(t, 0.2, 1.0))], 23, "mono", (232, 240, 243), back=CODE_BG)
    notes = {1: "both open todos, by title", 2: "the finished one has left", 3: "the same rows, as a Stream",
             4: "the second id 2 was refused"}
    for i, line in enumerate(CHECKS["quickstart"].split("\n")):
        y = 198 + i * 56
        f.text(86, y, line, 23, "mono", (236, 190, 116) if i in notes else (232, 240, 243), alpha=ease(t, 1.5, 0.2), back=CODE_BG)
        if i in notes:
            f.text(800, y + 1, notes[i], 22, "medium", (126, 200, 227), alpha=ease(t, 2.4 + (i - 1) * 1.3, 0.4), back=CODE_BG)
    f.source(f"Output captured on 25 Dec 2026 at 3e0a993, Node {CHECKS['node']}")


def proof(f, t):
    f.title("How to tell it worked", t)
    f.box(56, 118, 1168, 186, CODE_BG, radius=8)
    f.text(86, 146, "$ npx vitest run test/Examples.test.ts --coverage.enabled=false", 23, "mono", (232, 240, 243), back=CODE_BG)
    test = CHECKS["examplesTest"]
    f.text(86, 202, f"Test Files  {test['files']} passed ({test['files']})", 23, "mono", (140, 214, 180), alpha=ease(t, 1.2, 0.3), back=CODE_BG)
    f.text(86, 246, f"     Tests  {test['passed']} passed ({test['tests']})", 23, "mono", (140, 214, 180), alpha=ease(t, 1.2, 0.3), back=CODE_BG)
    for i, (head, text) in enumerate([
        ("Your output", "has the same four fields with the same values."),
        ("The test", "runs the file with node and checks that output."),
        ("Next", "Collection.persisted keeps rows in SQLite after a restart."),
    ]):
        a = ease(t, 2.4 + i * 1.5, 0.5)
        f.text(56, 350 + i * 68, head, 24, "semibold", DEVICE, alpha=a)
        f.text(270, 351 + i * 68, text, 23, alpha=a)
    f.source("Test run on 25 Dec 2026 at 3e0a993. Collection.persisted is not demonstrated in this video.")


SCENES = [
    Scene("opening", 7, [(0.3, 6.8, "Finish a todo and it leaves the list of open ones. Here is that example in effect-tanstack-db, from code to checked output.")], opening),
    Scene("setup", 9.5, [(0.2, 5.0, "The packages are not on npm yet, so start from a checkout of the repository."),
                         (5.2, 9.3, "Install once. After that, this example needs no server and no network.")], setup),
    Scene("schema", 9.5, [(0.2, 4.6, "First, describe a todo with an Effect Schema."),
                          (4.8, 9.3, "Collection.local makes an in-memory table whose rows must match it.")],
          step("1. Make a collection", "schema", schema_side)),
    Scene("query", 9.5, [(0.2, 4.6, "Next, ask for the todos that are not done, sorted by title."),
                         (4.8, 9.3, "This is a live query. You write it once and it follows the collection.")],
          step("2. Ask a live question", "query", query_side)),
    Scene("insert", 9, [(0.2, 4.4, "Insert two todos. Both are open, so both show up in the query."),
                        (4.6, 8.8, "They come back as Ship it, then Write the docs, because the query sorts by title.")],
          step("3. Add two rows", "insert", insert_side)),
    Scene("update", 8, [(0.2, 3.6, "Now mark the first one done."),
                        (3.8, 7.8, "The collection still has two rows. The query drops to one, with no refresh.")],
          step("4. Finish one", "update", update_side, marks=(1,))),
    Scene("duplicate", 9, [(0.2, 4.2, "Then try to insert a second row with id 2."),
                           (4.4, 8.8, "It is refused with a typed error. Effect.flip turns that error into a value to print.")],
          step("5. Break a rule on purpose", "duplicate", duplicate_side, marks=(2,))),
    Scene("run", 10, [(0.2, 4.6, "This is the real output from running the file."),
                      (4.8, 9.8, "Each line matches one step: two open, one open, the same as a stream, and the refusal.")], run),
    Scene("proof", 9.5, [(0.2, 4.8, "If your four lines match, it worked. The repository has a test for exactly this."),
                         (5.0, 9.3, "To keep rows after a restart, look at Collection.persisted next.")], proof),
]
