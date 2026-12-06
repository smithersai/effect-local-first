namespace LocalFirst.Redaction

/-- Finite acyclic errorName inputs. A tagged wrapper holds a cause. Name
    and tag validation and the wrapper allowlist are supplied as policies. -/
inductive Failure where
  | plain (name message : String)
  | wrapped (tag name message : String) (cause : Failure)

def label (valid unwrap : String → Bool) : Failure → String
  | .plain name _ => if valid name then name else "object"
  | .wrapped tag name _ cause =>
    if valid tag then
      if unwrap tag then label valid unwrap cause else tag
    else if valid name then name else "object"

def mapMessages (f : String → String) : Failure → Failure
  | .plain n m => .plain n (f m)
  | .wrapped t n m c => .wrapped t n (f m) (mapMessages f c)

/-- Replacing *every* message in a finite cause chain leaves its log label
    unchanged, independently of the tag/name validation policy. -/
theorem message_noninterference (valid unwrap : String → Bool) (f : String → String)
    (failure : Failure) :
    label valid unwrap (mapMessages f failure) = label valid unwrap failure := by
  induction failure with
  | plain n m => rfl
  | wrapped t n m c ih => simp only [mapMessages, label, ih]

theorem label_valid_or_fallback (valid unwrap : String → Bool) (failure : Failure) :
    valid (label valid unwrap failure) = true ∨ label valid unwrap failure = "object" := by
  induction failure with
  | plain n m =>
    by_cases h : valid n = true <;> simp [label, h]
  | wrapped t n m c ih =>
    by_cases ht : valid t = true
    · by_cases hu : unwrap t = true
      · simpa [label, ht, hu] using ih
      · simp [label, ht, hu]
    · by_cases hn : valid n = true <;> simp [label, ht, hn]

end LocalFirst.Redaction
