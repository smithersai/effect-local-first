import LocalFirst.Fence
import LocalFirst.Journal
import Lean

namespace LocalFirst.Fence

/-- Splitting a closed writer's trace into network batches cannot change its acknowledgements. -/
theorem closed_append (xs ys : List Nat) :
    observe false (xs ++ ys) = observe false xs ++ observe false ys := by
  induction xs with
  | nil => simp [observe]
  | cons op rest ih =>
    by_cases zero : op = 0
    · simp [observe, zero, ih]
    · by_cases commit : op = 3
      · simp [observe, commit, ih]
      · simp [observe, zero, commit, ih]

/-- After eviction every attempted commit gets exactly one acknowledgement. -/
theorem closed_length (ops : List Nat) :
    (observe false ops).length = (ops.filter (fun op => decide (op = 3))).length := by
  induction ops with
  | nil => simp [observe]
  | cons op rest ih =>
    by_cases zero : op = 0
    · simp [observe, zero, ih]
    · by_cases commit : op = 3
      · simp [observe, commit, ih]
      · simp [observe, zero, commit, ih]

/-- Repeated eviction anywhere after the first is observationally silent. -/
theorem duplicate_evict (between rest : List Nat) :
    observe true (0 :: (between ++ (0 :: rest))) = observe true (0 :: (between ++ rest)) := by
  rw [after_evict, after_evict, closed_append, closed_append]
  simp [observe]

end LocalFirst.Fence

namespace LocalFirst.Journal

/-- Only a present and sufficiently advanced cursor releases a wait, even at target zero. -/
theorem resume_iff (cursor : Option Nat) (target : Nat) (stopped : Bool) :
    wait cursor target stopped = .resume ↔ ∃ n, cursor = some n ∧ target ≤ n := by
  cases cursor with
  | none => cases stopped <;> simp [wait]
  | some n =>
    by_cases reached : target ≤ n <;> cases stopped <;> simp [wait, reached]

/-- A later acknowledged target subsumes every earlier one, independently of stop timing. -/
theorem earlier_target (cursor : Option Nat) (early late : Nat) (before after : Bool)
    (ordered : early ≤ late) (ack : wait cursor late before = .resume) :
    wait cursor early after = .resume := by
  obtain ⟨n, present, reached⟩ := (resume_iff cursor late before).mp ack
  exact (resume_iff cursor early after).mpr ⟨n, present, Nat.le_trans ordered reached⟩

/-- Unfinished waits reject on shutdown, including before the first cursor is installed. -/
theorem shutdown_pending (cursor : Option Nat) (target : Nat)
    (pending : wait cursor target false = .pending) :
    wait cursor target true = .reject := by
  unfold wait at *
  split at pending
  · contradiction
  · rename_i h
    simp [h]

end LocalFirst.Journal

open Lean in
run_cmd do
  let claims := #[``LocalFirst.Fence.closed_append, ``LocalFirst.Fence.closed_length,
    ``LocalFirst.Fence.duplicate_evict, ``LocalFirst.Journal.resume_iff,
    ``LocalFirst.Journal.earlier_target, ``LocalFirst.Journal.shutdown_pending]
  for claim in claims do
    for dependency in ← collectAxioms claim do
      unless #[``propext, ``Quot.sound, ``Classical.choice].contains dependency do
        throwError "{claim} depends on disallowed axiom {dependency}"
