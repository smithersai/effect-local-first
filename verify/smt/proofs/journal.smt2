; A wait for a finite integral shard cursor either resumes immediately or is
; registered before advance() walks the set. The source contract orders batches.
(set-logic QF_LIA)
(declare-const started Bool)
(declare-const previous Int)
(declare-const committed Int)
(declare-const target Int)
(assert (=> started (<= previous committed)))
(define-fun immediate () Bool (and started (>= previous target)))
(define-fun awakened () Bool (and (not immediate) (not (> target committed))))
(check-sat)
; Both serializations of registering the waiter against this commit agree.
(assert (not (= (or immediate awakened) (>= committed target))))
(check-sat)
