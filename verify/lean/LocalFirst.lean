import LocalFirst.DeliveryLaws
import LocalFirst.Fence
import LocalFirst.Journal
import LocalFirst.Migration
import LocalFirst.Redaction
import Lean

open Lean in
run_cmd do
  let claims := #[``LocalFirst.Fence.after_evict, ``LocalFirst.Fence.closed_only_acknowledges,
    ``LocalFirst.Fence.live_order, ``LocalFirst.Fence.live_prefix_then_evict,
    ``LocalFirst.Journal.reached_survives_stop,
    ``LocalFirst.Journal.monotone_resume, ``LocalFirst.Journal.stopped_before_target,
    ``LocalFirst.Migration.indices_in_bounds, ``LocalFirst.Migration.visits_each_step,
    ``LocalFirst.Migration.indices_length, ``LocalFirst.Migration.indices_at,
    ``LocalFirst.Migration.indices_membership_iff, ``LocalFirst.Migration.indices_split,
    ``LocalFirst.Redaction.message_noninterference, ``LocalFirst.Redaction.label_valid_or_fallback]
  for claim in claims do
    for dependency in ← collectAxioms claim do
      unless #[``propext, ``Quot.sound, ``Classical.choice].contains dependency do
        throwError "{claim} depends on disallowed axiom {dependency}"
  logInfo m!"Audited {claims.size} theorems across four invariant modules."
