"""Exercise the audit on a disposable copy, including invalid reviews."""
from hashlib import sha256
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class AuditTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.script = self.root / "scripts/check-safety-audit.py"
        self.script.parent.mkdir()
        shutil.copyfile(Path(__file__).with_name(self.script.name), self.script)
        self.source = self.root / "packages/effect-test/src/index.ts"
        self.source.parent.mkdir(parents=True)
        self.source.write_bytes(b"")
        self.review = self.root / "SAFETY.md"
        digest = sha256(b"").hexdigest()
        self.row = f"| `packages/effect-test/src/index.ts` | `{digest}` | [ARG] | Justification |"
        self.review.write_text("| Reviewed source | SHA-256 | Tier | Boundary and evidence |\n| --- | --- | --- | --- |\n" + self.row + "\n")

    def check(self, status, message):
        result = subprocess.run([sys.executable, self.script], cwd=self.root.parent,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, status, result.stderr)
        self.assertIn(message, result.stdout + result.stderr)

    def test_audited_then_changed(self):
        self.check(0, "0 drift")
        self.source.write_bytes(b"changed")
        self.check(1, "packages/effect-test/src/index.ts")

    def test_hidden_row_in_place_of_separator(self):
        self.review.write_text(self.review.read_text().replace("| --- | --- | --- | --- |", self.row))
        self.check(1, "separator")

    def test_duplicate(self):
        with self.review.open("a") as stream:
            stream.write(self.row + "\n")
        self.check(1, "Duplicate audit")

    def test_missing_rationale(self):
        self.review.write_text(self.review.read_text().replace("Justification", " "))
        self.check(1, "Empty review rationale")


if __name__ == "__main__":
    unittest.main()
