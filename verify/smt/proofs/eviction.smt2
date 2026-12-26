; One watcher asks to evict the generation it observed. A holder may receive
; zero, one or two copies before draining commits and yielding its lock.
; Assumptions: versioned messages, successful atomic writes, unique markers,
; and a metadata-capable store. Legacy messages and I/O failure are outside
; this model. A refill changes the cursor and rows but not the wipe marker.
(set-logic QF_LIA)
(declare-const observed Int)
(declare-const durable Int)
(declare-const next1 Int)
(declare-const next2 Int)
(declare-const deliver1 Bool)
(declare-const deliver2 Bool)
(declare-const active Bool)
(declare-const refilled Bool)
(assert (distinct next1 next2 observed))
(assert (distinct next1 next2 durable))
(define-fun wipe1 () Bool (and deliver1 (= observed durable)))
(define-fun marker1 () Int (ite wipe1 next1 durable))
(define-fun wipe2 () Bool (and deliver2 (= observed marker1)))
(define-fun drained () Int (ite wipe2 next2 marker1))
(define-fun takeover () Bool (and active (= observed drained)))
(define-fun wipes () Int (+ (ite wipe1 1 0) (ite wipe2 1 0) (ite takeover 1 0)))
; A refill after a fulfilled request must survive takeover.
(define-fun fresh () Bool (and refilled (or wipe1 wipe2)))
(check-sat)
(assert (not (and
  (<= wipes 1)
  (=> (distinct durable observed) (= wipes 0))
  (=> (and active (= durable observed)) (= wipes 1))
  (=> fresh (not takeover))
  (=> (not active) (not takeover)))))
(check-sat)
