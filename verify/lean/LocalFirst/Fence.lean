namespace LocalFirst.Fence

/-- A trace uses 0 to evict, 1..8 for begin, write, commit, truncate,
    row metadata set/delete and collection metadata set/delete. A forwarded
    commit returns false in the test controls; a fenced commit returns true
    (acknowledgement 9) without calling the underlying controls. -/
def observe (live : Bool) : List Nat → List Nat
  | [] => []
  | op :: rest =>
    if op = 0 then observe false rest
    else if live then op :: observe true rest
    else if op = 3 then 9 :: observe false rest
    else observe false rest

theorem after_evict (rest : List Nat) :
    observe true (0 :: rest) = observe false rest := by simp [observe]

theorem closed_only_acknowledges (ops : List Nat) :
    ∀ x ∈ observe false ops, x = 9 := by
  induction ops with
  | nil => simp [observe]
  | cons op rest ih =>
    by_cases zero : op = 0
    · simpa [observe, zero] using ih
    · by_cases commit : op = 3
      · simpa [observe, commit] using ih
      · simpa [observe, zero, commit] using ih

/-- With no eviction, every mutation is forwarded in its original order. -/
theorem live_order (ops : List Nat) (h : 0 ∉ ops) : observe true ops = ops := by
  induction ops with
  | nil => rfl
  | cons op rest ih =>
    have ne : op ≠ 0 := fun eq => h (eq ▸ List.mem_cons_self)
    have tail : 0 ∉ rest := fun mem => h (List.mem_cons_of_mem _ mem)
    simp [observe, ne, ih tail]

/-- An eviction-free prefix is forwarded in order. The suffix runs behind the closed fence. -/
theorem live_prefix_then_evict (ops rest : List Nat) (h : 0 ∉ ops) :
    observe true (ops ++ (0 :: rest)) = ops ++ observe false rest := by
  induction ops with
  | nil => simp [observe]
  | cons op tail ih =>
    have ne : op ≠ 0 := fun eq => h (eq ▸ List.mem_cons_self)
    have tail_ne : 0 ∉ tail := fun mem => h (List.mem_cons_of_mem _ mem)
    simp [observe, ne, ih tail_ne]

end LocalFirst.Fence
