import LocalFirst.Fence

/-- Each line is one independent trace. Invalid operations are rejected. -/
def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  repeat
    let line ← stdin.getLine
    if line.isEmpty then break
    let some ops := (line.trimAscii.toString.splitOn " ").mapM String.toNat?
      | throw (IO.userError "expected space-separated operation codes")
    if ops.any (· > 8) then throw (IO.userError "unknown operation")
    stdout.putStrLn (String.intercalate " " ((LocalFirst.Fence.observe true ops).map toString))
