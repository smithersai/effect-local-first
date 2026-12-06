; Nonzero integers represent distinct response objects. The accepted response
; stays fixed across one decode callback and one metadata install callback.
(set-logic QF_LIA)
(declare-const accepted Int)
(declare-const batch Int)
(declare-const decoded Int)
(declare-const certified Int)
(declare-const handle Int)
(declare-const offset Int)
(declare-const installedHandle Int)
(declare-const installedOffset Int)
(declare-const isResume Bool)
(declare-const oldMatch Bool)
(define-fun matched () Bool
  (and isResume (= installedHandle handle) (= installedOffset offset)))
(define-fun deliver () Int (ite (= batch accepted) batch decoded))
(define-fun certify ((d Int) (c Int) (m Bool)) Int
  (ite (and (distinct accepted 0) (distinct c accepted) (= d accepted) m) accepted c))
(define-fun decodeFirst () Int
  (certify deliver (certify deliver certified oldMatch) matched))
(define-fun installFirst () Int
  (certify deliver (certify decoded certified matched) matched))
; Start with neither receipt: this episode is a new response.
(assert (and (distinct accepted 0) (distinct certified accepted)
             (distinct decoded accepted) (not oldMatch)))
(check-sat)
; Delivery order cannot alter the result. Wrong-identity callbacks and incorrect
; installed cursors cannot certify this response even when the other receipt is valid.
(assert (not (and (= decodeFirst installFirst)
                  (= (= decodeFirst accepted) (and (= batch accepted) matched)))))
(check-sat)
