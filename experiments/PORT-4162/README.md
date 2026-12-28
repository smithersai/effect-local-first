# PORT-4162: scroll a cached Electric view during catch-up

An Effect application developer should be able to let someone reopen and scroll
a cached todo queue while a large server response catches up. The view must
keep serving the last committed version until the whole new batch is accepted.
A broken response must not advance the resume offset or expose its prefix.

## Source and scope

The public repository is owned under the Smithers AI organization namespace
(smithersai/effect-local-first); canonical main was
3e0a99300e4e8761642e9cd0f9c70be467558723. The repository was not archived,
its latest recorded push was 2026-12-18, and the open-PR listing was empty.
The package manifest, README, and todo example identify
@smthrs/effect-electric as an Effect/TanStack DB integration with schema
decoding, transaction confirmation and a persisted shape/resume cursor;
it is not a re-export of upstream Electric. The pinned docs describe
building it from checkout. Registry availability is not tested.

ElectricCollection.ts's normal finite log path at lines 346–403 reads the
body, decodes it and calls internal/Batch.ts (JSON.parse and envelope checks),
then returns a new Response for another parse by the Electric client.
Schema validation and installation happen downstream. This protects the
offset but there is no yield in either synchronous JSON parse. Subset
snapshots and bodyless replies take other paths. Whether this actually
blocks a browser depends on where the application runs the collection.

## Run offline

From this directory, using the system Node (tested on v24.22.2, Linux x64):

    node --test test.mjs
    node demo.mjs
    node bench.mjs 15

No install, package import, service, database, or browser is required. The demo
scrolls to row 50 during a cut catch-up, retries from cursor 1, and scrolls the
same window at cursor 2. The benchmark excludes worker startup, fixture
construction, storage, fetch, and paint. It runs two discarded warmups and
15 measured iterations per case/mode, rotating mode order. Each attempt starts
with the same 100 cached rows and owned bytes. Settlement includes applying or
rejecting the batch and fetching its first viewport; an 8 ms main-thread timer
gap is a scheduling proxy, not a browser frame measurement. Scroll delay
starts at a timer's intended deadline (12 ms into the attempt) and ends when
the requested viewport is received. Cached viewport counts on cut-tail can
also include scrolls after the rejection.

| Path | What it compares |
| --- | --- |
| today-model | Original model of the current boundary: parse/check, then parse again and stage the row changes. Not a timing of Effect or Electric. |
| one-parse | Best simple same-stack idea for small batches: share decoded input and avoid the second whole parse. |
| main-sliced | Strong same-thread alternative: yield between bounded input chunks; stage until complete. Still a JS collection on the UI-side event loop. |
| worker-bulk | Isolate a single whole parse; separates UI ticks from ingestion, but a remote viewport waits behind ingestion. |
| worker-sliced | A separate read model owns the rows and cursor; transfer bytes, yield while staging, serve only the requested small committed window, install all changes at once. |

Recorded sandbox run, nearest-rank p95 ms (with n=15, p95 is the maximum):

| Fixture | Metric | Today | One parse | Main sliced | Worker bulk | Worker sliced |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 200 changes, 42,458 bytes | settlement | 1.27 | 0.45 | 0.80 | 2.31 | 7.44 |
| 60,000 changes, 13,151,708 bytes | settlement | 220.16 | 126.63 | 194.91 | 154.32 | 260.99 |
| 60,000 valid | main timer gap | 220.47 | 126.94 | 21.94 | 19.10 | 19.81 |
| 60,000 valid | scheduled scroll | 208.51 | 115.00 | 0.78 | 134.28 | 10.97 |
| 60,000 cut tail | rejection settlement | 86.64 | 85.97 | 174.99 | 79.94 | 225.72 |
| 60,000 cut tail | scheduled scroll | 74.78 | 74.19 | 9.35 | 67.79 | 4.24 |

On valid catch-up, each sliced route served the previously committed window
on 15/15 scrolls; neither whole-parse route nor worker-bulk did so. Tests check
late syntax and schema failure, unchanged rows and cursor, exact replay,
deletes and partial updates, stale-cursor rejection, UTF-8/escape boundaries,
and old-window availability while a worker stages.

## Decision: STAY on the current stack

Pursue the smaller same-thread sliced experiment first, not a worker-owned
production data plane. Worker slicing made viewport reads possible during
staging, but main slicing did so faster on valid catch-up and settled sooner.
Keep the worker prototype for applications whose rendering workload could
make isolation worthwhile. Reconsider only if an actual mid-tier mobile
browser with the persisted collection and a representative rendering load
shows at least 2x lower p95 scroll delay than the best compatible main-thread
path and p95 scroll delay at most 16.7 ms during 10+ MiB catch-up, with p95
settlement no more than 1.5x that path, and zero cursor/row divergences in
1,000 deterministic disconnect/reload schedules.

This uses synthetic Electric-shaped todo messages with numeric-string keys,
in-memory rows/cursor, inserts, partial updates, deletes and one
up-to-date marker. It does not implement the upstream wire contract,
Effect schemas, durable SQLite/cross-tab ownership, production cursor
handles, resets, alternate transports, or mutation confirmation. It starts
after receiving a complete byte buffer and stages the full edit set; slicing
does not bound total memory or make a partial batch visible. The benchmark
does not establish Web Worker startup, browser scheduling, UI frames,
memory, or network/storage behavior. No production source changes.
