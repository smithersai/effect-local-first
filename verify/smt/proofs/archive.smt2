; An archive is a bag of complete six-column records. Record ids model
; equality of all fields. Distinct records can share the old primary key.
; Consider an arbitrary record q, so the result also covers equal values
; and timestamps. Assume SQLite isolation, atomic rollback, and ordinary
; INSERT semantics on the replacement table (no uniqueness constraint).
; The initial count includes the rows copied from the legacy table.
(set-logic QF_AUFLIA)
(define-sort Bag () (Array Int Int))
(declare-const initial Bag)
(declare-const q Int)
(declare-const a Int)
(declare-const b Int)
(declare-const commitA Bool)
(declare-const commitB Bool)
(assert (>= (select initial q) 0))
(define-fun keep ((rows Bag) (record Int) (commit Bool)) Bag
  (ite commit (store rows record (+ 1 (select rows record))) rows))
(define-fun ab () Bag (keep (keep initial a commitA) b commitB))
(define-fun ba () Bag (keep (keep initial b commitB) a commitA))
(define-fun increment ((record Int) (commit Bool)) Int
  (ite (and commit (= record q)) 1 0))
(check-sat)
; A reset followed by retirement, or the reverse, preserves the same
; multiset and adds exactly the successful occurrences, even if a = b.
(assert (not (and
  (= (select ab q) (select ba q))
  (= (select ab q) (+ (select initial q) (increment a commitA) (increment b commitB)))
  (>= (select ab q) (select initial q)))))
(check-sat)
