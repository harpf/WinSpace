# Example: Python application

A small program with one package from PyPI. Python does not have to be installed on the computer: WinSpace loads the
version named in `winspace.yaml` for this project only.

1. Install WinSpace, open **this folder** in VS Code and trust it. The space starts by itself: it removes `.venv`, creates
   it again and installs the packages.
2. Run "WinSpace: Run Task" and choose `test` or `start`.
3. Run "WinSpace: Open Terminal" and try `python --version` or `python -m report ..`.

| File | Purpose |
| --- | --- |
| `winspace.yaml` | The environment: version of Python, folder to remove, setup and tasks |
| `winspace.lock` | Written by WinSpace: address and checksum of Python. It belongs in the repository. |
| `requirements.txt` | Packages with exact versions and checksums |
| `report/`, `tests/` | The program and its tests |

- **`.venv` must be under `clean`.** It points to the Python of its space and does not work after that has ended.
- **Git on the computer,** or `git` under `tools`, is needed here, because WinSpace asks it before removing the folder under `clean`.
- Without VS Code: `winspace exec -- cmd /d /c python -m unittest`, see the [command line](../../docs/command-line.md).
