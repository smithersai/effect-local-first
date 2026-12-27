import Std.Tactic

namespace LocalFirst.Migration

/-- The index of the migration function used at each loop iteration of
    Migrations.forward. The loop stops at schemaVersion, excluding it. -/
def indices (first start target : Nat) : List Nat :=
  (List.range (target - start)).map (fun offset => start + offset - first)

theorem indices_in_bounds (first start target index : Nat) (valid : first ≤ start)
    (member : index ∈ indices first start target) : index < target - first := by
  simp only [indices, List.mem_map, List.mem_range] at member
  obtain ⟨offset, bound, rfl⟩ := member
  omega

theorem visits_each_step (first start target version : Nat)
    (lo : start ≤ version) (hi : version < target) :
    version - first ∈ indices first start target := by
  simp only [indices, List.mem_map, List.mem_range]
  exact ⟨version - start, by omega, by omega⟩

theorem indices_length (first start target : Nat) :
    (indices first start target).length = target - start := by
  simp [indices]

/-- A valid forward migration takes consecutive functions in their original order. -/
theorem indices_at (first start target offset : Nat) (valid : first ≤ start)
    (step : offset < (indices first start target).length) :
    (indices first start target)[offset] = start - first + offset := by
  simp [indices]
  omega

/-- The exact half-open interval of function indices, including an empty plan. -/
theorem indices_membership_iff (first start target index : Nat) (valid : first ≤ start) :
    index ∈ indices first start target ↔ start - first ≤ index ∧ index < target - first := by
  simp only [indices, List.mem_map, List.mem_range]
  constructor
  · rintro ⟨offset, bound, rfl⟩
    omega
  · rintro ⟨lo, hi⟩
    exact ⟨index - (start - first), by omega, by omega⟩

/-- Stopping at an intermediate schema version and resuming visits exactly
    the same migration functions in the same order as upgrading directly. -/
theorem indices_split (first start middle target : Nat)
    (lo : start ≤ middle) (hi : middle ≤ target) :
    indices first start middle ++ indices first middle target =
      indices first start target := by
  unfold indices
  rw [show target - start = middle - start + (target - middle) by omega,
      List.range_add, List.map_append, List.map_map]
  congr 1
  apply List.map_congr_left
  intro i _
  simp only [Function.comp_apply]
  omega

end LocalFirst.Migration
