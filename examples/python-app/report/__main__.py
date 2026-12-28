import sys
from pathlib import Path

from . import report

print(report(Path(sys.argv[1] if len(sys.argv) > 1 else ".")))
