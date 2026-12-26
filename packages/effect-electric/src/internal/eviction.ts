/**
 * A wipe and its generation are committed in the same transaction. Electric can later replace its resume
 * record without losing the evidence that a watcher request was fulfilled.
 *
 * @since 0.3.0
 */

import type { PersistedCollectionPersistence } from "@tanstack/db-sqlite-persistence-core"

/**
 * The durable wipe marker shared by programs using this collection.
 *
 * @category internal
 * @since 0.3.0
 */
export const EVICT_GENERATION = "electric:eviction-generation"

/**
 * Read the marker, treating pre-marker metadata as the initial generation.
 *
 * @category internal
 * @since 0.3.0
 */
export const evictionGeneration = (value: unknown) => typeof value === "string" ? value : null

/**
 * Read the durable generation under the new writer’s lock after the previous writer drained its commits. A store without metadata can use only the last installed value.
 *
 * @category internal
 * @since 0.3.0
 */
export const readEviction = async (
  persistence: PersistedCollectionPersistence,
  collectionId: string,
  schemaVersion: number,
  installed: string | null
) => {
  const scoped = persistence.resolvePersistenceForCollection?.({ collectionId, mode: "sync-present", schemaVersion })
    ?? persistence
  const metadata = await scoped.adapter.loadCollectionMetadata?.({ kind: "eager", collectionId })
  return metadata === undefined
    ? installed
    : evictionGeneration(metadata.find(({ key }) => key === EVICT_GENERATION)?.value)
}

/**
 * Start a fresh snapshot without applying deltas to another generation. The override leaves the stored refill intact while offline and preserves every other metadata read.
 *
 * @category internal
 * @since 0.3.0
 */
export const freshSnapshot = (get: (key: string) => unknown) => (key: string) =>
  key === "electric:resume" ? { kind: "reset", updatedAt: Date.now() + 1 } : get(key)
