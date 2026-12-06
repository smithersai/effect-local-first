import os
import subprocess
from pathlib import Path

checks = {
    "audit-current": ["python3", "scripts/check-safety-audit.py"],
    "pins-current": ["python3", "verify/smt/run_smt_suite.py", "--check"],
}
with Path(os.environ["UPHILL_METRICS"]).open("a") as output:
    for name, command in checks.items():
        passed = subprocess.run(command).returncode == 0
        print(name, "pass" if passed else "fail", file=output)
