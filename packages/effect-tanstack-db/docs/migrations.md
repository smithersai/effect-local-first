---
title: "Migrations"
description: "Carry a device's stored collections and queued writes from one build of a program to the next: declare each store's versions, bring older rows forward before anything reads them, and fail a test when a schema changes without a new version."
---

A local-first program keeps data on the device that the next build must read:
rows in persisted collections and writes queued in the outbox. `Migrations`
makes each build declare what it stores and how each older shape becomes its
own, and keeps everything it can't bring forward instead of dropping it.

## Declare every store

```ts
import { Collection, Migrations } from "@smthrs/effect-tanstack-db"

// A collection only this device has: its versions, oldest first, and a pure migration between each pair.
const Drafts = Migrations.local({
  id: "drafts",
  versions: [DraftV1, Draft],
  migrations: [Migrations.step(DraftV1, Draft, (row) => ({ ...row, title: "" }))],
  getKey: (row) => row.id
})

// A collection the server fills: any schema change bumps its version, and its rows sync again.
const Messages = Migrations.synced({ id: "messages", version: 3, schema: Message, family: true })

// What the outbox's writes carry, by the collection key each write names.
const AskingPayload = Migrations.payload({ key: "asking", versions: [Asking] })

export const registry = Migrations.registry({
  stores: [Drafts, Messages],
  retired: [Migrations.retired({ id: "old-drafts", kind: "local", version: 1 })],
  outbox: { payloads: [AskingPayload], mutations: ["ask"], unstamped: { asking: 1 } }
})

const drafts = yield * Collection.persisted(Drafts) // the declaration is the collection's options
```

- A local store's version is the number of its versions, and `versions[n - 1]`
  is version `n`'s schema. A history with a missing migration, or one between
  the wrong versions, throws `InvalidDeclaration` as the program loads.
- A migration returns the next row, or `new Migrations.Unmigratable({ reason })`
  to refuse it. It never changes a row's key.
- `discard: true` marks a cache: a row that doesn't migrate is deleted and
  counted instead of kept, and the store needs no migrations.
- `first` is the version of the first schema listed, for a store whose earliest
  versions were never declared; a row stored at one of them is kept aside.
- Give `Persistence.layer` the registry: a persisted collection it doesn't
  declare, at that version and kind, dies with `Undeclared` as it opens.

## Bring the store forward before anything reads it

```ts
const report = yield * Migrations.apply(registry, Migrations.promiseSql(database))
```

`apply` reads TanStack DB's `collection_registry` and, for each stored
collection:

| Stored                        | Declared     | `apply`                                                                                                                                                                                                                              |
| ----------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| this build's version          | any          | nothing (`current`)                                                                                                                                                                                                                  |
| another version               | synced       | nothing (`resync`): the persistence drops its rows and resume state as it opens, and the source sends them again                                                                                                                     |
| an older version              | local        | in one `BEGIN IMMEDIATE` transaction, decodes each row with its version's schema, runs each migration, checks it with this build's schema, writes it back under a new row version, and records the collection's version (`migrated`) |
| a newer or undeclared version | local        | sets every row aside, and the collection starts empty at this build's version (`reset`)                                                                                                                                              |
| any                           | retired      | sets a local store's rows aside (`retired`)                                                                                                                                                                                          |
| any                           | not declared | nothing (`skipped`): a newer build's                                                                                                                                                                                                 |

Each time a row is set aside, `apply` appends an entry to `device_kept` with
its collection, key, version, stored value, timestamp (`kept_at`), and reason.
Reasons include `decode`, `invalid`, `key`, `defect`, `unreadable`, `newer`,
`unknown`, `retired`, and a migration's own reason. A later reset or retirement
can archive the same key and version again, even at the same timestamp.

On an existing database, `apply` upgrades the archive from its old primary
key on `(collection_id, key, version)` in a single SQLite transaction. The
upgrade copies every stored entry as-is, and older builds can still insert
using the same six columns. Later runs reuse the upgraded table without
rewriting its schema.

Each collection's archive inserts and row removals commit together. Local
migrations re-read the stored version inside the transaction, and repeating
a retirement finds an empty collection until a build writes new rows. In a
browser, `@smthrs/platform-browser`'s leader runs `apply` before any tab reads
the database.

```ts
BrowserRuntime.run({ name, sqlite, flows, registerFlows, prepare: Migrations.prepare(registry) })
```

The leader runs `prepare` as the durable flow `device/prepare`, once per
`registry.epoch`.

## The outbox

Each version in `unstamped` must be a whole number from 1 through the
declared payload version. The registry rejects other values before replay.

```ts
Outbox.layer({
  ...host.outbox,
  collections,
  mutations,
  upgrade: Migrations.outbox(registry),
  parked: { ask: (write) => showAsNotSent(write) }
})
```

- **Stamp.** `transact` stores each payload's version in the write's metadata.
  A write from before stamping takes the declared `unstamped` versions.
- **Upgrade.** Before the library loads the stored writes, each one an older
  build made is brought to this build's payload versions and stored again.
  Rows are decoded from the outbox serializer's value encoding before schema
  checks; upgraded writes retain dates, Temporal values and objects with their
  own `__type` field. Older value encodings are read using their original
  meaning and upgraded writes use encoding `3`.
  Upgrading twice writes the same bytes. A write the storage fails to upgrade
  or park stays stored and unsent; a later start carries it.
- **Park.** A write naming a mutation or collection this build doesn't have, at
  a newer or unknown version, or whose row won't decode or a migration refuses,
  moves to `parked:<id>`. The library never loads it. `parked` hands each one to
  its feature as the outbox starts; `Outbox.parked` lists them and `discard`
  deletes one.

## Fail a test on a schema change without a version

```ts
const recorded = JSON.parse(readFileSync("schemas.lock.json", "utf8"))
expect(Migrations.check(registry, recorded)).toEqual([])
// To record new versions: writeFileSync("schemas.lock.json", JSON.stringify(Migrations.snapshot(Migrations.lock(registry, recorded).lock)))
```

The lock holds each store's fingerprint by version: a hash of its schema's JSON
Schema document, with keys and required fields in order. `check` reports:

| Problem                   | Means                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `changed_without_version` | The schema of a recorded version changed: add a version, and for a local store or payload a migration |
| `history_changed`         | An older version's schema was edited                                                                  |
| `version_went_back`       | The store is at a lower version than one recorded                                                     |
| `kind_changed`            | A store changed between local and synced                                                              |
| `removed`                 | A recorded store or payload is no longer declared, nor retired                                        |
| `mutation_removed`        | A recorded mutation name is gone, neither renamed nor retired                                         |
| `unrecorded`              | A version the lock doesn't have yet                                                                   |

`lock` records new versions beside the old ones and never rewrites a
fingerprint. The lock retains the history of a retired store even after
the registry stops listing it. If that store returns, the same version
and kind checks apply. Recording the active store clears its retirement
marker. Any problem other than `unrecorded` appears in `refused`.
Checks outside JSON Schema, such as a custom filter, do not change the
fingerprint.

## Observability

Check `device_migrations` by `store` and `outcome`, then inspect
`device_rows_kept` by `store` and `reason`. The latter counts rows set aside
or discarded. A custom migration refusal counts as `unmigratable`. The
original reason is available locally in `device_kept` for retained rows.

The `device.migrate` log reports the outcome, versions and counts of migrated,
kept and dropped rows. Look at Warn for rows set aside or dropped, Debug for
a current collection and Info for other outcomes. The collection and store
fields use a public kind from [Collection.TelemetryKinds](api.md#collectiontelemetrykinds)
or `unknown`. Missing declarations use `undeclared` for the store. Update
queries that filter on a store id. The application report still includes
ids. The `device.migrate` span omits the report and failure payloads.
Use `device_migrate_ms` for run duration and `outbox_carried` for stored writes.

Each local collection's transaction rolls back if `apply` fails, dies or is
interrupted. Rollback finishes before the interrupted fiber stops, so the host
can reuse the same connection and retry without inheriting a partial migration.

## Limits

- `apply` reads and writes TanStack DB's SQLite layout as
  `@tanstack/db-sqlite-persistence-core` 0.4.11 stores it; the suites run it
  against that persistence, so an upgrade that changes the layout fails them.
- Values are written back as the persistence encodes them: JSON, with bigints,
  dates and non-finite numbers tagged. A row holding a value tagged with
  another type, such as a Temporal value, is kept aside, not rewritten.

Persist `Migrations.snapshot(lock)` for parallel authoring: it sorts ids and
mutation names and omits the derived epoch. Both this snapshot and older locks
with an epoch are accepted by `check` and `lock`. Runtime build comparison still
uses `registry.epoch`; no device ledger or stored row changes.

Schema fingerprints retain the union grouping used by deployed Effect `4.0.5` locks. Upgrading to Effect `4.1.1` does not change a lock solely because its JSON Schema emitter flattens equivalent `anyOf` alternatives. Keep recorded versions and their fingerprints; do not regenerate old lock entries for this dependency upgrade.
