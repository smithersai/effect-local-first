"""Check source spans before asking Z3 for satisfiable hypotheses and unsatisfiable negations."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REQUIRED = {
    "archive": {"schema", "append", "upgrade", "reset", "retire"},
    "journal": {"wait", "advance", "commit"},
    "electric": {"certify", "deliver", "install"},
    "eviction": {"wipe", "accept", "takeover", "read"},
    "migration": {"declaration", "history", "forward", "dispatch"},
    "resolution": {"select"},
    "redaction": {"errorName"},
}


def check():
    pins = json.loads((HERE / "model_pins.json").read_text())
    if set(pins) != REQUIRED.keys():
        raise ValueError("model inventory mismatch")
    if {p.stem for p in (HERE / "proofs").glob("*.smt2")} != REQUIRED.keys():
        raise ValueError("proof inventory mismatch")
    for model, spans in pins.items():
        if set(spans) != REQUIRED[model]:
            raise ValueError(f"{model}: source inventory mismatch")
        for scope, pin in spans.items():
            source = (ROOT / pin["path"]).read_bytes()
            start, end = (pin[key].encode() for key in ("start", "end"))
            if source.count(start) != 1:
                raise ValueError(f"{model}/{scope}: missing or ambiguous start")
            left = source.index(start)
            right = source.index(end, left + len(start)) + len(end)
            if hashlib.sha256(source[left:right]).hexdigest() != pin["sha256"]:
                raise ValueError(f"{model}/{scope}: production source drift")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check production source pins without running Z3")
    args = parser.parse_args()
    check()
    print(f"{sum(map(len, REQUIRED.values()))} source pins verified", flush=True)
    if args.check:
        return
    for model in sorted(REQUIRED):
        proof = HERE / "proofs" / f"{model}.smt2"
        result = subprocess.run(["z3", "-T:30", str(proof)], capture_output=True, text=True, timeout=35)
        if result.returncode or result.stderr or result.stdout.splitlines() != ["sat", "unsat"]:
            raise ValueError(f"{model}: expected sat, unsat; received {result.stdout!r} {result.stderr!r}")
        print(f"{model}: sat hypotheses, unsat counterexample")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.TimeoutExpired) as exc:
        sys.exit(str(exc))
