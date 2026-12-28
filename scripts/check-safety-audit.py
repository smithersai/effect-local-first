"""Check that every production source and dependency patch has a current review."""
from hashlib import sha256
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
HEADER = "| Reviewed source | SHA-256 | Tier | Boundary and evidence |"
ROW = re.compile(r"\| `([^`]+)` \| `([0-9a-f]{64})` \| \[(FV|FUZZ|TEST|ARG)\] \| (.+) \|")
LINK = re.compile(r"\[[^\]]+\]\(([^)]+)\)")


def main():
    sources = {
        path.relative_to(ROOT).as_posix(): path
        for pattern in ("packages/*/src/**/*", "patches/*.patch")
        for path in ROOT.glob(pattern)
        if path.is_file()
    }
    lines = (ROOT / "SAFETY.md").read_text().splitlines()
    if HEADER not in lines or not sources:
        sys.exit("Missing audit table or production sources")
    start = lines.index(HEADER)
    if lines[start + 1:start + 2] != ["| --- | --- | --- | --- |"]:
        sys.exit("Expected four-column separator after the audit header")
    entries = set()
    errors = []
    for line in lines[start + 2:]:
        if not line:
            continue
        match = ROW.fullmatch(line)
        if match is None:
            errors.append(f"Malformed audit entry: {line}")
            continue
        source, digest, tier, evidence = match.groups()
        if not evidence.strip():
            errors.append(f"Empty review rationale: {source}")
        if source in entries:
            errors.append(f"Duplicate audit: {source}")
        entries.add(source)
        path = sources.get(source)
        if path is None:
            errors.append(f"Source removed: {source}")
        elif sha256(path.read_bytes()).hexdigest() != digest:
            errors.append(f"Review changed source: {source}")
        links = LINK.findall(evidence)
        if tier != "ARG" and not links:
            errors.append(f"Missing evidence: {source}")
        if tier == "FV" and not any(link.endswith((".lean", ".smt2")) for link in links):
            errors.append(f"Missing formal evidence: {source}")
        for target in links:
            evidence_path = (ROOT / target).resolve()
            if not evidence_path.is_relative_to(ROOT) or not evidence_path.is_file():
                errors.append(f"Missing evidence for {source}: {target}")
            elif tier in ("TEST", "FUZZ") and not target.endswith(
                ".fuzz.test.ts" if tier == "FUZZ" else ".test.ts"
            ):
                errors.append(f"Wrong evidence type for {source}: {target}")
    errors.extend(f"Missing review: {source}" for source in sorted(sources.keys() - entries))
    if errors:
        sys.exit("\n".join(errors))
    print(f"{len(entries)} audit entries, 0 drift")


if __name__ == "__main__":
    main()
