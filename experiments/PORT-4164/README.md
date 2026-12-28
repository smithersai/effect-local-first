# PORT-4164: disk-native viewport receipts

For Effect developers building an offline review queue: show two exact, ordered
32-row panes from an existing projection, and keep them current at a common
journal cursor without loading the full collection into the app on startup.

## Baseline and decision

Base: smithersai/effect-local-first at 3e0a99300e4e8761642e9cd0f9c70be467558723.
`packages/effect-tanstack-db/src/JournalCollection.ts:1–19,59–96,226–239`:
the local SQLite projection owns durability; the API starts with all rows,
then applies whole batches to a TanStack collection before readiness.
`src/LiveQuery.ts:81–97,140–174` already provides ordered windows; windowing the
result does not change that source snapshot contract. This is scoped to the
journal-backed read surface, not a claim about every TanStack source.
`docs/frameworks.md:10–22` shows the consumer of the live view.

* **Today:** eager journal mirror then indexed, incremental live results. The
  eager reference models that topology; it is not Effect/TanStack performance.
* **Best current-stack pilot:** give a dedicated on-demand adapter a read-only
  handle to the local projection. Hydrate only the requested indexed windows
  at a shared fence, then publish the bounded keyed rows through the existing
  Effect/TanStack binding. The bounded reference models the read and keyed
  subset, not the integration. No general journal API change is implied.
* **Different:** publish a single immutable, ordered, database-native receipt
  with its projection cursor. SQL is the view engine, not the seed of another
  row graph. It can jump straight to a fresh receipt after a pause without
  replaying intervening deltas in the reader. For an ordered continuation the
  anchor is the last (priority, id) pair, not an offset. It defines a cut in
  the latest snapshot, not a promise to visit every row across changing data.

**EXPERIMENT** with the bounded adapter first; do not switch the graph. Before
a disk-native pilot graduates, the real target client must return two
schema-checked 32-row panes within 100 ms p95 of opening a prebuilt 300k-row
projection (30 fresh processes, representative device), add under 24 MiB to
idle RSS, and match an oracle with zero mixed receipts across 10,000 commits.
Compare against the real bounded adapter, including the binding. Switch this
read surface only if the native path also cuts p95 time or incremental RSS by
at least 2× versus that adapter, or achieves atomic two-pane delivery where
the adapter demonstrably cannot. Keep the existing graph and write path for
arbitrary or optimistic queries.

## Run (Linux, Python 3.10+, SQLite 3.37+, no dependencies)

```sh
cd experiments/PORT-4164
python3 viewport.py demo
python3 -m unittest -v
python3 viewport.py bench --sizes 50000 300000 --reps 5
```

The demo moves an item between panes atomically. The slice exposes a pull
receipt to call at commit notification or navigation, not a transport or a UI
binding. Use one read connection per caller; the midpoint callback is just a
test seam. An app would discard out-of-order receipts when its view changes.
There is no migration, write adapter, Effect Schema, optimistic overlay,
index-build timed budget, browser/OPFS result, cold-storage guarantee, or
runtime performance claim about installed upstream packages.

The first-frame timer includes connection, any hydration/index construction
in app memory and two panes; it excludes interpreter start and fixture/index
creation on disk. Each mode runs in a fresh process on a copy of the same
logical fixture; no OS cache flush. Peak RSS is an absolute process high-water
mark, not heap or incremental RSS. Warm samples time deep keyset reads and
commit-return-to-receipt after off-screen and visible batches; writer commit
time is excluded equally. Missing-index runs and a deliberately unfenced read
are negative controls. Exact trace fingerprints must agree across variants,
and an independent oracle checks randomized updates in tests.
