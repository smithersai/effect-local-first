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

end LocalFirst.Migration
