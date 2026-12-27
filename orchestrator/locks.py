"""A lock between processes: a file in data/ that only one of them can hold.

The system releases it when the process ends, also if it crashes. It works
between containers too, as long as they share the data volume on one computer.
"""

from __future__ import annotations

import sys
import time
from contextlib import contextmanager

from . import config


class LockFile:
    def __init__(self, name: str) -> None:
        self._name, self._file = name, None

    def acquire(self) -> bool:
        if self._file is not None:
            return True
        config.DATA.mkdir(parents=True, exist_ok=True)
        f = open(config.DATA / f"{self._name}.lock", "a+")
        try:
            if sys.platform == "win32":
                import msvcrt
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            f.close()
            return False
        self._file = f
        return True

    def release(self) -> None:
        if self._file is not None:
            self._file.close()
            self._file = None


@contextmanager
def one_at_a_time(name: str):
    """Wait for the lock, and hold it for the length of a `with` block."""
    lock = LockFile(name)
    while not lock.acquire():
        time.sleep(0.1)
    try:
        yield
    finally:
        lock.release()
