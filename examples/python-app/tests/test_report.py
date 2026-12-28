import tempfile
import unittest
from pathlib import Path

from report import by_type, report


class ReportTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        for name, size in {"a.txt": 3, "b.TXT": 4, "ä.md": 10, "LICENSE": 1}.items():
            (self.folder / name).write_bytes(b"x" * size)

    def test_adds_sizes_by_ending(self) -> None:
        self.assertEqual(by_type(self.folder), {".txt": 7, ".md": 10, "(none)": 1})

    def test_shows_the_largest_first(self) -> None:
        lines = report(self.folder).splitlines()
        self.assertIn("Größe", lines[0])
        self.assertIn(".md", lines[2])
        self.assertIn("(none)", lines[-1])
