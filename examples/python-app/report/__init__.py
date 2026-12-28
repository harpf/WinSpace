"""Small report about the files in a folder."""

from pathlib import Path

from tabulate import tabulate


def by_type(folder: Path) -> dict[str, int]:
    """Total size of the files directly in a folder, by their ending."""
    sizes: dict[str, int] = {}
    for file in folder.iterdir():
        if file.is_file():
            kind = file.suffix.lower() or "(none)"
            sizes[kind] = sizes.get(kind, 0) + file.stat().st_size
    return sizes


def report(folder: Path) -> str:
    rows = sorted(by_type(folder).items(), key=lambda row: (-row[1], row[0]))
    return tabulate(rows, headers=["Type", "Größe"], tablefmt="github")
