"""PORT-4164: exact ordered windows from a local projection. Python 3.10+ / SQLite 3.37+."""
import argparse
from bisect import bisect, bisect_left, insort
from dataclasses import dataclass
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import resource
import shutil
import sqlite3
from statistics import median
import subprocess
import sys
from tempfile import mkdtemp
from time import perf_counter_ns

PAGE = """SELECT id, bucket, priority, title FROM task
          WHERE bucket = ? AND (priority, id) > (?, ?)
          ORDER BY priority, id LIMIT ?"""


@dataclass(frozen=True)
class Window:
    bucket: int
    after: tuple[int, int] = (-1, -1)
    limit: int = 32

    def __post_init__(self):
        if self.bucket not in range(8) or not 1 <= self.limit <= 100:
            raise ValueError("invalid window")


@dataclass(frozen=True)
class Receipt:
    through: int
    pages: tuple


FIRST = (Window(0), Window(1))


def connect(path):
    return sqlite3.connect(path, isolation_level=None)


def seed(path, count, indexed=True):
    db = connect(path)
    db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE fence (slot INTEGER PRIMARY KEY CHECK(slot=1), through INTEGER NOT NULL) STRICT;
        INSERT INTO fence VALUES (1, 0);
        CREATE TABLE task (id INTEGER PRIMARY KEY, bucket INTEGER NOT NULL CHECK(bucket BETWEEN 0 AND 7),
                           priority INTEGER NOT NULL CHECK(priority >= 0), title TEXT NOT NULL) STRICT;
        BEGIN;
    """)
    db.executemany("INSERT INTO task VALUES (?, ?, ?, ?)",
                   ((i, i % 8, 1 + i * 811 % 997, f"Task {i:07d} " + "x" * 96)
                    for i in range(1, count + 1)))
    if indexed:
        db.execute("CREATE INDEX task_window ON task(bucket, priority, id)")
    db.execute("COMMIT")
    db.close()


def through(db):
    return db.execute("SELECT through FROM fence WHERE slot=1").fetchone()[0]


def commit(db, changes):
    """Single projection writer. Each change is (id, bucket, priority, title), or (id,) to delete."""
    db.execute("BEGIN IMMEDIATE")
    try:
        for row in changes:
            if len(row) == 1:
                db.execute("DELETE FROM task WHERE id=?", row)
            else:
                db.execute("""INSERT INTO task VALUES (?, ?, ?, ?)
                              ON CONFLICT(id) DO UPDATE SET bucket=excluded.bucket,
                              priority=excluded.priority, title=excluded.title""", row)
        seq = db.execute("UPDATE fence SET through=through+1 WHERE slot=1 RETURNING through").fetchone()[0]
        db.execute("COMMIT")
        return seq
    except BaseException:
        db.execute("ROLLBACK")
        raise


def collect(db, windows, midpoint=None):
    """Raw reads; use read() to make the entire receipt one SQLite snapshot."""
    seq = through(db)
    pages = []
    for i, window in enumerate(windows):
        if i == 1 and midpoint is not None:
            midpoint()
        pages.append(tuple(db.execute(PAGE, (window.bucket, *window.after, window.limit))))
    return Receipt(seq, tuple(pages))


def read(db, windows=FIRST, midpoint=None):
    db.execute("BEGIN")
    try:
        return collect(db, windows, midpoint)
    finally:
        db.execute("ROLLBACK")  # read-only transaction; releases the snapshot


class Native:
    def __init__(self, db):
        self.db = db

    def advance(self, seq, changes):
        pass

    def frame(self, windows):
        return read(self.db, windows)


class Bounded(Native):
    """Best-case on-demand adapter proxy: same index and fence, keyed visible subset only."""
    def frame(self, windows):
        frame = read(self.db, windows)
        self.rows = {row[0]: row for page in frame.pages for row in page}
        return Receipt(frame.through, tuple(tuple(self.rows[row[0]] for row in page) for page in frame.pages))


class Eager:
    """JournalCollection snapshot-shape proxy, with a resident sorted index and incremental updates."""
    def __init__(self, db):
        db.execute("BEGIN")
        try:
            self.seq = through(db)
            self.rows = {r[0]: r for r in db.execute("SELECT id, bucket, priority, title FROM task")}
        finally:
            db.execute("ROLLBACK")
        self.keys = [[] for _ in range(8)]
        for ident, bucket, rank, _ in self.rows.values():
            self.keys[bucket].append((rank, ident))
        for keys in self.keys:
            keys.sort()

    def advance(self, seq, changes):
        for row in changes:
            ident = row[0]
            old = self.rows.pop(ident, None)
            if old is not None:
                keys, key = self.keys[old[1]], (old[2], ident)
                keys.pop(bisect_left(keys, key))
            if len(row) != 1:
                self.rows[ident] = row
                insort(self.keys[row[1]], (row[2], ident))
        self.seq = seq

    def frame(self, windows):
        pages = []
        for window in windows:
            keys = self.keys[window.bucket]
            pos = bisect(keys, window.after)
            pages.append(tuple(self.rows[k[1]] for k in keys[pos:pos + window.limit]))
        return Receipt(self.seq, tuple(pages))


MODES = {"eager": Eager, "bounded": Bounded, "native": Native}


def millis(start):
    return (perf_counter_ns() - start) / 1e6


def worker(path, mode, size):
    start = perf_counter_ns()
    reader = connect(path)
    model = MODES[mode](reader)
    frame = model.frame(FIRST)
    out = {"first": millis(start), "first_rows": size if mode == "eager" else sum(map(len, frame.pages))}
    observed = [frame]
    writer = connect(path)
    deep = tuple(Window(b, writer.execute(
        """SELECT priority, id FROM task WHERE bucket=? ORDER BY priority, id LIMIT 1 OFFSET ?""",
        (b, (size // 8) * 9 // 10)).fetchone()) for b in (0, 1))
    for group in ("deep", "quiet", "visible"):
        elapsed = []
        for i in range(20):
            if group == "deep":
                windows = deep
                start = perf_counter_ns()
            else:
                windows = FIRST
                if group == "quiet":
                    changes = [(size + 1, 7, i, f"background {i}")]
                else:
                    changes = [(size + 2, i % 2, 0, f"move {i}"),
                               (size + 3, 1 - i % 2, 0, f"move {i}")]
                seq = commit(writer, changes)
                start = perf_counter_ns()
                model.advance(seq, changes)
            seen = model.frame(windows)
            elapsed.append(millis(start))
            observed.append(seen)
        out[group] = elapsed
    out["rss"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024  # Linux KiB -> MiB
    out["fingerprint"] = sha256(repr(observed).encode()).hexdigest()
    reader.close()
    writer.close()
    return out


def bench(sizes, reps):
    directory = Path(mkdtemp(prefix="port4164-data-"))
    for size in sizes:
        scratch = directory / "run.sqlite"
        original = directory / f"base-{size}.sqlite"
        seed(original, size)
        plain = directory / f"plain-{size}.sqlite"
        seed(plain, size, indexed=False)
        print(f"ROWS {size}", flush=True)
        for dbpath in (original, plain):
            db = connect(dbpath)
            plan = " | ".join(row[3] for row in db.execute("EXPLAIN QUERY PLAN " + PAGE, (0, -1, -1, 32)))
            assert ("USING INDEX task_window" in plan) == (dbpath == original), plan
            print("PLAN", dbpath == original, plan, flush=True)
            db.close()
        results = {m: [] for m in (*MODES, "no_index")}
        for i in range(reps):
            order = list(results)
            for mode in order[i % len(order):] + order[:i % len(order)]:
                shutil.copyfile(plain if mode == "no_index" else original, scratch)
                result = subprocess.check_output([sys.executable, __file__, "worker", str(scratch),
                                                  "native" if mode == "no_index" else mode, str(size)])
                results[mode].append(json.loads(result))
        fingerprints = {r["fingerprint"] for runs in results.values() for r in runs}
        assert len(fingerprints) == 1, fingerprints
        print("EXACT RECEIPT TRACE", fingerprints.pop(), "frames/run", 61, flush=True)
        print("MODE first_ms(median,min,max) peak_rss_MiB(median) first_rows"
              " deep_ms(p50,p95) quiet_ms(p50,p95) visible_ms(p50,p95)")
        for mode, runs in results.items():
            first = [r["first"] for r in runs]
            def stats(key):
                values = sorted(v for r in runs for v in r[key])
                return f"{median(values):.3f},{values[ceil(.95 * len(values)) - 1]:.3f}"
            print(mode, f"{median(first):.3f},{min(first):.3f},{max(first):.3f}",
                  f"{median(r['rss'] for r in runs):.2f}", runs[0]["first_rows"],
                  *(stats(key) for key in ("deep", "quiet", "visible")), flush=True)


def demo():
    path = Path(mkdtemp(prefix="port4164-demo-")) / "queue.sqlite"
    seed(path, 0)
    writer, reader = connect(path), connect(path)
    commit(writer, [(1, 0, 1, "Review invoice"), (2, 0, 3, "Check shipment"),
                    (3, 1, 1, "Confirm delivery")])
    for _ in range(2):
        frame = read(reader, (Window(0, limit=2), Window(1, limit=2)))
        print(json.dumps({"through": frame.through,
                          "triage": [r[3] for r in frame.pages[0]],
                          "in_review": [r[3] for r in frame.pages[1]]}))
        if frame.through == 1:
            commit(writer, [(1, 1, 0, "Review invoice"), (4, 0, 1, "Confirm address")])
    reader.close()
    writer.close()


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"]:
        print(json.dumps(worker(sys.argv[2], sys.argv[3], int(sys.argv[4]))))
    else:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("job", choices=("demo", "bench"))
        parser.add_argument("--sizes", nargs="+", type=int, default=[50000, 300000])
        parser.add_argument("--reps", type=int, default=5)
        args = parser.parse_args()
        if args.job == "demo":
            demo()
        elif args.reps < 1 or any(n < 80 for n in args.sizes):
            parser.error("bench needs positive repetitions and at least 80 rows per fixture")
        else:
            bench(args.sizes, args.reps)
