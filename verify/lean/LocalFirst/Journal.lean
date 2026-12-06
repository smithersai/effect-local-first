namespace LocalFirst.Journal

inductive Outcome | resume | reject | pending deriving DecidableEq

/-- JournalCollection.wait tests the applied cursor before its stopped flag. -/
def wait (cursor : Option Nat) (target : Nat) (stopped : Bool) : Outcome :=
  if cursor.any (fun n => decide (target ≤ n)) then .resume
  else if stopped then .reject else .pending

theorem reached_survives_stop (cursor target : Nat) (h : target ≤ cursor) :
    wait (some cursor) target true = .resume := by simp [wait, h]

theorem monotone_resume (old new target : Nat) (step : old ≤ new)
    (ack : wait (some old) target false = .resume) :
    wait (some new) target true = .resume := by
  by_cases h : target ≤ old
  · exact reached_survives_stop new target (Nat.le_trans h step)
  · simp [wait, h] at ack

theorem stopped_before_target (cursor target : Nat) (h : cursor < target) :
    wait (some cursor) target true = .reject := by
  simp [wait, Nat.not_le_of_lt h]

end LocalFirst.Journal
