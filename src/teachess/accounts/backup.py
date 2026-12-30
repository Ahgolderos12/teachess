"""Daily copies of every database, so a mistake or a damaged file does not lose the games.

`<folder>/2026-12-30/` holds that day's copy of each file, at its path below the data folder.
The copies are on the same disk unless the folder is somewhere else (TEACHESS_BACKUP_DIR).
"""

import logging
import shutil
import sqlite3
import threading
from collections.abc import Callable
from contextlib import closing
from datetime import date
from pathlib import Path

log = logging.getLogger(__name__)

KEPT_DAYS = 7
CHECK_SECONDS = 3600.0


def back_up(files: dict[str, Path], folder: Path, today: date) -> bool:
    """Copy each database (name in the backup -> file) unless today's copy exists already."""
    target = folder / today.isoformat()
    if target.exists():
        return False
    partial = folder / f"{target.name}.partial"
    shutil.rmtree(partial, ignore_errors=True)
    for name, source in files.items():
        if not source.is_file():
            continue
        copy = partial / name
        copy.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        # SQLite's own backup: consistent even while the file is being written.
        with (
            closing(sqlite3.connect(source, timeout=30)) as old,
            closing(sqlite3.connect(copy)) as new,
        ):
            old.backup(new)
    if not partial.exists():
        return False
    partial.rename(target)  # only complete copies get the final name
    for old_day in _days(folder)[:-KEPT_DAYS]:
        shutil.rmtree(old_day, ignore_errors=True)
    return True


def _days(folder: Path) -> list[Path]:
    """Complete copies, oldest first. Anything else in the folder is left alone."""

    def is_day(path: Path) -> bool:
        try:
            return path.is_dir() and date.fromisoformat(path.name).isoformat() == path.name
        except ValueError:
            return False

    return sorted(path for path in folder.iterdir() if is_day(path))


def forget_folder(folder: Path, name: str) -> None:
    """Remove a deleted account's data from every copy."""
    for day in _days(folder) if folder.is_dir() else []:
        shutil.rmtree(day / name, ignore_errors=True)


class BackupService:
    def __init__(self, files: Callable[[], dict[str, Path]], folder: Path):
        self._files = files
        self._folder = folder
        self._stop = threading.Event()

    def start(self) -> None:
        threading.Thread(target=self._loop, name="backup", daemon=True).start()

    def stop(self) -> None:
        self._stop.set()

    def _loop(self) -> None:
        while True:
            try:
                back_up(self._files(), self._folder, date.today())
            except Exception:  # noqa: BLE001 - tomorrow's copy must still be tried
                log.exception("Backup failed")
            if self._stop.wait(CHECK_SECONDS):
                return
