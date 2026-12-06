; The terminal object branch of errorName never logs an unvalidated tag or
; fallback name. Abstract character-class matching by an arbitrary predicate:
; the selection property must hold for *every* classifier accepting "object".
; String length corresponds to JS length for ASCII identifiers.
(set-logic ALL)
(declare-fun identifierCharacters (String) Bool)
(assert (identifierCharacters "object"))
(define-fun identifier ((s String)) Bool
  (and (>= (str.len s) 1) (<= (str.len s) 128) (identifierCharacters s)))
(declare-const tag String)
(declare-const name String)
(declare-const hasTag Bool)
(declare-const hasName Bool)
(define-fun logged () String (ite (and hasTag (identifier tag)) tag
                                  (ite (and hasName (identifier name)) name "object")))
(check-sat)
(assert (not (and (identifier logged)
                  (=> (and (not (identifier tag)) (not (identifier name))) (= logged "object")))))
(check-sat)
