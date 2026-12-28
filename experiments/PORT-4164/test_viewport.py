from pathlib import Path
import random
import sqlite3
from tempfile import mkdtemp
import unittest

from viewport import Bounded, Eager, FIRST, Receipt, Window, collect, commit, connect, read, seed


class ViewportTest(unittest.TestCase):
    def fixture(self, count):
        path = Path(mkdtemp(prefix="port4164-test-")) / "test.sqlite"
        seed(path, count)
        return path

    def open(self, path):
        db = connect(path)
        self.addCleanup(db.close)
        return db

    def test_differential_inserts_updates_deletes_ties_and_empty_windows(self):
        path = self.fixture(80)
        writer, reader = self.open(path), self.open(path)
        eager, bounded = Eager(reader), Bounded(reader)
        expected = {i: (i, i % 8, 1 + i * 811 % 997, f"Task {i:07d} " + "x" * 96)
                    for i in range(1, 81)}
        rng = random.Random(4164)
        for i in range(1, 201):
            changes = []
            for _ in range(rng.randrange(10)):
                ident = rng.randrange(1, 120)
                if rng.randrange(3) == 0:
                    changes.append((ident,))
                    expected.pop(ident, None)
                else:
                    row = ident, rng.randrange(4), rng.randrange(5), f"title-{i}-{ident}"
                    changes.append(row)
                    expected[ident] = row
            self.assertEqual(commit(writer, changes), i)
            eager.advance(i, changes)
            windows = (Window(rng.randrange(4), (rng.randrange(5), rng.randrange(120)), rng.randrange(1, 20)),
                       Window(1), Window(7, (1000, 0), 1))
            groups = [sorted((r for r in expected.values() if r[1] == w.bucket and (r[2], r[0]) > w.after),
                             key=lambda r: (r[2], r[0]))[:w.limit] for w in windows]
            oracle = Receipt(i, tuple(map(tuple, groups)))
            self.assertEqual(read(reader, windows), oracle)
            self.assertEqual(eager.frame(windows), oracle)
            self.assertEqual(bounded.frame(windows), oracle)

    def test_concurrent_move_is_not_torn_and_unfenced_control_is_torn(self):
        path = self.fixture(0)
        writer, reader = self.open(path), self.open(path)
        before = (1, 0, 0, "moving")
        after = (1, 1, 0, "moving")
        commit(writer, [before])
        self.assertEqual(read(reader, FIRST, lambda: commit(writer, [after])), Receipt(1, ((before,), ())))
        self.assertEqual(read(reader), Receipt(2, ((), (after,))))
        commit(writer, [before])
        torn = collect(reader, FIRST, lambda: commit(writer, [after]))
        self.assertEqual(torn, Receipt(3, ((before,), (after,))))
        self.assertNotEqual(torn, read(reader))

    def test_failed_batch_and_reopen(self):
        path = self.fixture(0)
        writer, reader = connect(path), connect(path)
        try:
            safe = (1, 0, 2, "kept")
            commit(writer, [safe])
            with self.assertRaises(sqlite3.IntegrityError):
                commit(writer, [(1,), (2, 8, 0, "invalid")])
            self.assertEqual(read(reader), Receipt(1, ((safe,), ())))
        finally:
            writer.close()
            reader.close()
        self.assertEqual(read(self.open(path)), Receipt(1, ((safe,), ())))

    def test_keyset_anchor_survives_insert_before_it_and_anchor_deletion(self):
        path = self.fixture(0)
        writer, reader = self.open(path), self.open(path)
        a, b, c = (1, 0, 1, "a"), (2, 0, 1, "b"), (3, 0, 1, "c")
        commit(writer, [c, a, b])
        self.assertEqual(read(reader, (Window(0, limit=2),)).pages, ((a, b),))
        commit(writer, [(4, 0, 0, "ahead"), (2,)])
        self.assertEqual(read(reader, (Window(0, (1, 2), 2),)).pages, ((c,),))


if __name__ == "__main__":
    unittest.main()
