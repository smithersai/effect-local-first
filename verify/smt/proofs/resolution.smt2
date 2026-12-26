; Rank -1 means no declaration. A match of length n is exact, and every
; matching family is a strict prefix (length < n). Registry ids are unique,
; so two matching declarations of the same length must name the same store.
; Assume prefix membership has been tested correctly. Model the resolver's
; fold over active and retired stores, with an exact return absorbing all
; later steps. Check an arbitrary adjacent swap after any reachable prefix.
(set-logic QF_LIA)
(declare-const n Int)
(declare-const best Int)
(declare-const a Int)
(declare-const b Int)
(declare-const aFamily Bool)
(declare-const bFamily Bool)
(define-fun valid ((x Int)) Bool (and (<= 0 x) (<= x n)))
(assert (and (<= -1 best) (<= best n) (valid a) (valid b)))
(define-fun step ((prior Int) (len Int) (member Bool)) Int
  (ite (or (= prior n) (= len n)) n
    (ite (and member (> len prior)) len prior)))
(define-fun ab () Int (step (step best a aFamily) b bFamily))
(define-fun ba () Int (step (step best b bFamily) a aFamily))
(define-fun exact () Bool (or (= best n) (= a n) (= b n)))
(check-sat)
(assert (not (and
  (= ab ba)
  (= (= ab n) exact)
  (>= ab best)
  (=> aFamily (>= ab a))
  (=> bFamily (>= ab b))
  (or (= ab best) (and (= ab a) (or aFamily (= a n)))
                  (and (= ab b) (or bFamily (= b n)))))))
(check-sat)
