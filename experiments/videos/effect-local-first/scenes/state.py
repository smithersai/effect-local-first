"""State: where effect-local-first stands, from its commits, its manifests and the npm registry."""
import datetime as dt
import json
import pathlib

from draw import BG, DEVICE, FAULT, INK, MUTED, PAPER, RULE, SERVER, WAIT, Scene, ease, width

DATA = pathlib.Path(__file__).resolve().parent.parent / "data"
REG = json.loads((DATA / "registry.json").read_text())
CHECKS = json.loads((DATA / "local_checks.json").read_text())


def day(iso):
    return dt.date.fromisoformat(iso)


def nice(iso):
    d = day(iso)
    return f"{d.day} {d:%b %Y}"


TODAY = nice(REG["date"])
NEWER = REG["upstream"]["newer"]


def opening(f, t):
    f.text(56, 190, "effect-local-first", 76, "display", alpha=ease(t, 0, 0.5))
    f.text(60, 292, f"Where it stands on {TODAY}", 30, "regular", MUTED, alpha=ease(t, 0.4, 0.5))
    # Rows on the device, and the same rows on the server, joining up one at a time.
    for i in range(3):
        y = 420 + i * 40
        a = ease(t, 0.9 + i * 0.25, 0.4)
        f.box(60, y, 300, 28, DEVICE, radius=4, alpha=a)
        f.box(920, y, 300, 28, SERVER, radius=4, alpha=a)
        go = ease(t, 2.0 + i * 0.5, 0.8)
        f.line(372, y + 14, 372 + 536 * go, y + 14, RULE, 2, alpha=1 if go > 0 else 0)
        if 0 < go < 1:
            f.dot(908 - 536 * go, y + 14, 6, SERVER)
    f.text(60, 552, "on the device", 20, "medium", DEVICE, alpha=ease(t, 1.2))
    f.text(1220, 552, "in Postgres", 20, "medium", SERVER, "ra", alpha=ease(t, 1.2))


def parts(f, t):
    f.title("Two libraries, one path to the data", t)
    columns = [
        (56, "effect-tanstack-db", "Rows on the device", DEVICE,
         ["Collection: rows checked by a schema", "LiveQuery: results that stay current", "Persistence: rows kept in SQLite",
          "Outbox: writes kept until they are sent", "Migrations: stored rows moved between builds"]),
        (660, "effect-electric", "Rows from Postgres", SERVER,
         ["ElectricCollection: rows synced from a shape", "SyncPolicy: when to retry a request",
          "ShapeSource: where requests go", "ShapeProxy: shapes served by your own route"]),
    ]
    for n, (x, name, what, color, items) in enumerate(columns):
        a = ease(t, 0.3 + n * 2.6, 0.5)
        f.box(x, 118, 564, 330, PAPER, radius=8, alpha=a)
        f.text(x + 28, 146, name, 26, "monobold", color, alpha=a, back=PAPER)
        f.text(x + 28, 188, what, 20, "regular", MUTED, alpha=a, back=PAPER)
        for i, item in enumerate(items):
            b = ease(t, 0.8 + n * 2.6 + i * 0.25, 0.4)
            head, rest = item.split(": ")
            f.text(x + 28, 238 + i * 38, head, 20, "semibold", alpha=b, back=PAPER)
            f.text(x + 28 + width(head + " ", 20, "semibold") + 8, 238 + i * 38, rest, 20, alpha=b, back=PAPER)
    chain = [("Your app", INK), ("Rows on the device", DEVICE), ("Electric", SERVER), ("Postgres", SERVER)]
    x = 56
    for i, (name, color) in enumerate(chain):
        a = ease(t, 5.4 + i * 0.35, 0.4)
        w = 230
        f.box(x, 496, w, 56, PAPER, color, 2, alpha=a)
        f.text(x + w / 2, 524, name, 21, "medium", color, "mm", alpha=a, back=PAPER)
        if i < 3:
            f.arrow(x + w + 6, 524, x + w + 77, 524, alpha=ease(t, 5.6 + i * 0.35, 0.4))
        x += w + 83
    f.source("Source: package READMEs and src/ at commit 3e0a993, 18 Dec 2026")


COMMITS = [  # date, short sha, what the commit says it did
    ("2026-11-30", "ceaa7f0", "Extracted from the", "Smithers monorepo"),
    ("2026-12-06", "8df534e", "Proofs, fuzzing, safety", "audit, benchmarks"),
    ("2026-12-07", "41583c6", "Skill for coding agents,", "corrected install steps"),
    ("2026-12-16", "4f436e1", "Checks run on every push", "and pull request"),
    ("2026-12-18", "3e0a993", "Dependencies refreshed,", "Node 26.15.1"),
]


def history(f, t):
    f.title("Under a month as its own repository", t)
    first, last = day("2026-11-30"), day("2026-12-25")
    left, right, y = 90, 1190, 350

    def at(date):
        return left + (right - left) * (day(date) - first).days / (last - first).days

    grow = ease(t, 0.3, 5.5)
    f.line(left, y, right, y, RULE, 4)
    f.line(left, y, left + (right - left) * grow, y, DEVICE, 4)
    slots = [(90, "up"), (290, "up"), (400, "down"), (660, "up"), (880, "down")]
    for (date, sha, one, two), (x, side) in zip(COMMITS, slots):
        px = at(date)
        a = ease(left + (right - left) * grow, px, 24) if px > left else ease(t, 0.3)
        f.dot(px, y, 9, DEVICE, a)
        top = 178 if side == "up" else 420
        f.line(px, y - 14 if side == "up" else y + 14, px, 282 if side == "up" else 412, RULE, 2, alpha=a)
        f.text(px - 6, top, nice(date)[:-5], 24, "semibold", alpha=a)
        f.text(px - 6, top + 34, one, 19, alpha=a)
        f.text(px - 6, top + 58, two, 19, alpha=a)
        f.text(px - 6, top + 84, sha, 16, "mono", MUTED, alpha=a)
    f.dot(right, y, 9, BG, 1, outline=DEVICE)
    f.text(right, y + 22, "25 Dec", 19, "medium", MUTED, "ma")
    f.source("Source: git log of main, 11 commits, 30 Nov to 18 Dec 2026. Both pull request refs are already in main.")


def adoption(f, t):
    f.title("What can be measured today", t)
    rows = [
        ("npm release", "none", "registry answers 404 for both package names", FAULT),
        ("npm downloads", "none", "nothing is published to download", FAULT),
        ("Users or customers", "unavailable", "the repository publishes no figure", MUTED),
        ("GitHub stars and forks", "unavailable", "the GitHub API could not be read for this video", MUTED),
        ("Growth over time", "unavailable", "no earlier figure to compare with", MUTED),
    ]
    for i, (what, value, why, color) in enumerate(rows):
        y = 128 + i * 88
        a = ease(t, 0.4 + i * 0.9, 0.5)
        f.line(56, y + 74, 1224, y + 74, RULE, 1.5, alpha=a)
        f.text(56, y + 20, what, 25, "medium", alpha=a)
        f.text(430, y + 20, value, 25, "semibold", color, alpha=a)
        f.text(690, y + 23, why, 21, "regular", MUTED, alpha=a)
    f.source(f"Source: registry.npmjs.org, asked {TODAY}")


def workflow(f, t):
    f.title("Using it now means building it yourself", t)
    steps = [
        ("pnpm install --frozen-lockfile", "Node 26.15.1 and pnpm 12.30.1", 0.4),
        ("pnpm build", "both packages, ESM and CommonJS", 1.8),
        ("node tools/packed-consumer.mjs artifacts", "packs, then installs both in a clean project", 3.2),
    ]
    for i, (command, note, start) in enumerate(steps):
        y = 122 + i * 92
        a = ease(t, start, 0.4)
        f.box(56, y, 700, 74, (18, 32, 43), radius=6, alpha=a)
        f.text(80, y + 24, "$ " + command, 21, "mono", (232, 240, 243), alpha=a, back=(18, 32, 43))
        f.text(786, y + 25, note, 20, "regular", MUTED, alpha=a)
    a = ease(t, 5.0, 0.5)
    f.text(56, 420, "Then, in your own workspace", 24, "semibold", alpha=a)
    for i, text in enumerate([
        "Depend on the two 0.1.0 tarballs by path.",
        "Copy the @tanstack patch files and their patchedDependencies entries.",
    ]):
        b = ease(t, 5.5 + i * 0.7, 0.4)
        f.dot(66, 478 + i * 42, 5, DEVICE, b)
        f.text(88, 464 + i * 42, text, 22, alpha=b)
    f.source("Source: README.md and skills/effect-local-first/SKILL.md. All three were run for this video, install with --ignore-scripts.")


def upstream(f, t):
    f.title(f"{len(NEWER)} TanStack DB releases since the pinned one", t)
    first, last = day("2026-10-15"), day("2026-12-25")
    left, right, base, top = 110, 1190, 520, 150

    def x(date):
        return left + (right - left) * (day(date) - first).days / (last - first).days

    def y(count):
        return base - (base - top) * count / 13

    for count in (0, 4, 8, 12):
        f.line(left, y(count), right, y(count), RULE, 1.5)
        f.text(left - 14, y(count), str(count), 18, "regular", MUTED, "rm")
    for month, label in (("2026-11-01", "1 Nov"), ("2026-12-01", "1 Dec"), ("2026-12-25", "25 Dec")):
        f.text(x(month), base + 14, label, 18, "regular", MUTED, "ma")
    reach = left + (right - left) * ease(t, 0.8, 5.5)
    px, py = x(REG["upstream"]["pinDate"]), y(0)
    count = 0
    points = [(x(r["date"]), i + 1) for i, r in enumerate(NEWER)] + [(right, len(NEWER))]
    for qx, n in points:
        end = min(qx, reach)
        if end > px:
            f.line(px, py, end, py, SERVER, 4)
        if qx > reach:
            break
        f.line(qx, py, qx, y(n), SERVER, 4)
        px, py, count = qx, y(n), n
    f.dot(x(REG["upstream"]["pinDate"]), y(0), 9, FAULT)
    f.text(x(REG["upstream"]["pinDate"]) - 8, base + 13, "0.15.1, pinned", 19, "semibold", FAULT)
    f.line(min(reach, px), py, reach, py, SERVER, 4)
    a = ease(t, 6.4, 0.5)
    f.text(right, y(12) - 32, f"latest: {REG['upstream']['latest']}", 20, "semibold", SERVER, "ra", alpha=a)
    f.text(left, 112, "Releases published after 0.15.1", 18, "regular", MUTED)
    b = ease(t, 7.4, 0.5)
    f.text(right, 434, "Four patches to TanStack packages", 21, "semibold", alpha=b, anchor="ra")
    f.text(right, 464, "have to move with any upgrade.", 21, alpha=b, anchor="ra")
    f.source(f"Source: registry.npmjs.org/@tanstack/db, {TODAY}; pnpm-workspace.yaml and patches/ at 3e0a993")


LABELS = {"rxdb": "RxDB", "@rocicorp/zero": "Zero", "@powersync/web": "PowerSync",
          "@livestore/livestore": "LiveStore", "jazz-tools": "Jazz"}


def field(f, t):
    f.title("Local-first libraries already on npm", t)
    cols = [(56, "Library"), (380, "First on npm"), (610, "Latest release"), (960, "Asks for Effect?")]
    for x, name in cols:
        f.text(x, 118, name, 18, "medium", MUTED)
    f.line(56, 148, 1224, 148, INK, 2)
    rows = [(LABELS[k], nice(v["first"]), f"{v['latest']}, {nice(v['latestDate'])[:-5]}",
             {"none": "no", "peer": "yes, peer dependency", "optional peer": "optional peer"}[v["effect"]], k)
            for k, v in REG["field"].items()]
    rows.append(("effect-local-first", "not published", "0.1.0, unreleased", "yes, peer dependency", None))
    late = ease(t, 6.0, 0.5)
    for i, (name, first, latest, effect, key) in enumerate(rows):
        y = 162 + i * 68
        a = ease(t, 0.4 + i * 0.35, 0.4)
        back = BG
        if key is None:
            back = PAPER
            f.box(40, y - 4, 1200, 60, PAPER, DEVICE, 2, alpha=a)
        elif effect.startswith(("yes", "opt")):
            back = tuple(round(b + (p - b) * late) for p, b in zip(PAPER, BG))
            f.box(40, y - 4, 1200, 60, PAPER, radius=6, alpha=late)
        strong = effect.startswith(("yes", "opt"))
        f.text(56, y + 14, name, 23, "semibold", DEVICE if key is None else INK, alpha=a, back=back)
        f.text(380, y + 15, first, 21, alpha=a, back=back)
        f.text(610, y + 15, latest, 21, alpha=a, back=back)
        f.text(960, y + 15, effect, 21, "semibold" if strong else "regular", INK if strong else MUTED, alpha=a, back=back)
    f.source(f"Source: each package's registry.npmjs.org record, {TODAY}. A selection, not a ranking or a market share.")


def next_check(f, t):
    f.title("The next thing to look for", t)
    f.box(56, 128, 1168, 170, (18, 32, 43), radius=8)
    typed = "$ npm view @smthrs/effect-tanstack-db version"
    n = round(len(typed) * ease(t, 0.3, 1.6))
    f.text(84, 162, typed[:n], 25, "mono", (232, 240, 243), back=(18, 32, 43))
    f.text(84, 226, "npm error code E404", 25, "mono", (240, 150, 130), alpha=ease(t, 2.3, 0.3), back=(18, 32, 43))
    for i, (head, rest, color) in enumerate([
        ("A version number", "the first release has shipped, and downloads can be counted.", DEVICE),
        ("A move off 0.15.1", "the TanStack patches were carried forward or retired.", SERVER),
        ("A published user figure", "adoption can be reported instead of left blank.", WAIT),
    ]):
        a = ease(t, 3.0 + i * 0.9, 0.5)
        y = 346 + i * 74
        f.text(56, y + 10, head, 23, "semibold", color, alpha=a)
        f.text(400, y + 11, rest, 22, alpha=a)
    f.source(f"Source: registry.npmjs.org returned 404 for this package on {TODAY}")


SCENES = [
    Scene("opening", 7.5, [(0.3, 7.3, "effect-local-first keeps an app's rows on the device and in step with Postgres. This is its state in late December 2026.")], opening),
    Scene("parts", 11, [(0.2, 5.2, "It is two TypeScript libraries for programs written with Effect. One holds rows on the device."),
                        (5.4, 10.8, "The other syncs those rows from Postgres, through a service called Electric.")], parts),
    Scene("history", 11, [(0.2, 5.4, "It left the Smithers monorepo on 30 November. Proofs, fuzzing and a safety audit came a week later."),
                          (5.6, 10.8, "Checks on every push followed, and the last commit on main is from 18 December.")], history),
    Scene("adoption", 11, [(0.2, 5.2, "Neither package is on npm, so there are no downloads to count."),
                           (5.4, 10.8, "User numbers, stars and growth could not be sourced, so they are marked unavailable.")], adoption),
    Scene("workflow", 10.5, [(0.2, 5.0, "You can still use it: install, build, and pack two tarballs from a checkout."),
                             (5.2, 10.3, "Your workspace must also carry the project's TanStack patches, which several features need.")], workflow),
    Scene("upstream", 12, [(0.2, 6.2, f"Meanwhile TanStack DB keeps moving. This project pins version 0.15.1, from 18 October."),
                           (6.4, 11.8, f"{len(NEWER)} releases have followed, now 1.0 release candidates. Upgrading means moving four patches too.")], upstream),
    Scene("field", 12.5, [(0.2, 5.8, "Established alternatives are on npm, and the five shown have all released since 23 November."),
                          (6.0, 12.3, "Effect alone does not set it apart: LiveStore requires Effect, and Jazz supports it as an option.")], field),
    Scene("next", 9, [(0.2, 4.4, "So the state is: built and tested, but not released."),
                      (4.6, 8.8, "One npm command will tell you when that changes.")], next_check),
]
