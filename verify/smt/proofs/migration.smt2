; One successful forward() iteration for a known history. Dates outside this
; interval take the kept/reset path. The declaration bounds keep every integer
; operation here exactly representable by a JS number.
(set-logic QF_LIA)
(declare-const first Int)
(declare-const count Int)
(declare-const version Int)
(define-fun latest () Int (+ first (- count 1)))
(define-fun index () Int (- version first))
(assert (and (>= first 1) (>= count 2) (<= latest 9007199254740991)
             (<= first version) (< version latest)))
(check-sat)
; The edge exists, its destination schema exists, and exactly one fewer step remains.
(assert (not (and (<= 0 index) (< index (- count 1)) (< (+ index 1) count)
                  (<= (+ version 1) latest)
                  (= (- latest (+ version 1)) (- (- latest version) 1)))))
(check-sat)
