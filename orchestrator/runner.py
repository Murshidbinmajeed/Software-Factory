"""The runner: takes queued runs from the database and works on them.

It is one background thread that looks at the database about once a second:
start queued runs while there is room, and stop runs the owner wants stopped.
Requests ("run this", "stop that", "approved") are never handed to the runner
directly; they are written to the database, and the runner finds them there.
That is why they survive a restart, and why the web server and the command
line can work side by side, or in containers of their own.

Only one runner may be active per installation. A lock file decides which;
another one waits and takes over when the first goes away.
"""

from __future__ import annotations

import threading
import time
import traceback

from . import config, credentials, db, mcp, store
from .backends import Cancelled, describe
from .db import ProjectRow, RunRow
from .engine import Run
from .locks import LockFile
from .project import ProjectError


STATUS_S = 5  # how often it says that it is still there


class Runner:
    def __init__(self, only: int | None = None):
        self.only = only  # work on this one run and leave the rest of the queue alone
        self._lock_file = LockFile("runner")
        self._leading = False
        self._said = 0.0  # when it last said that it is there
        self._active: dict[int, tuple[threading.Thread, threading.Event]] = {}
        self._wake = threading.Event()
        self._closing = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="runner", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def wake(self) -> None:
        """Look at the database now instead of at the next tick."""
        self._wake.set()

    def shutdown(self) -> None:
        """Stop working. Runs in progress become "interrupted" and can be resumed."""
        self._closing.set()
        self.wake()
        self._thread.join(timeout=10)
        active = list(self._active.values())
        for _, cancel in active:
            cancel.set()
        for thread, _ in active:
            thread.join(timeout=20)
        if self._leading:
            with db.write() as s:
                store.runner_gone(s)
        self._lock_file.release()

    def _loop(self) -> None:
        while not self._closing.is_set():
            try:
                self._tick()
            except Exception:  # e.g. the database is briefly unavailable: try again
                traceback.print_exc()
            self._wake.wait(timeout=1)
            self._wake.clear()

    def _tick(self) -> None:
        if not self._leading:
            if not self._lock_file.acquire():
                return
            with db.write() as s:
                store.recover(s)
            self._leading = True

        if time.time() - self._said >= STATUS_S:
            with db.write() as s:
                store.runner_here(s, [b["name"] for b in describe() if b["installed"]])
            self._said = time.time()
        if self.only is None:
            self._start_check()

        for run_id, (thread, _) in list(self._active.items()):
            if not thread.is_alive():
                del self._active[run_id]

        with db.read() as s:
            stops, waiting = store.stop_requests(s), store.waiting_runs(s)
        for run_id in stops & self._active.keys():
            self._active[run_id][1].set()

        # A run that waits for the owner costs nothing, so it does not count.
        while len(self._active.keys() - waiting) < config.MAX_PARALLEL_RUNS:
            with db.write() as s:
                run_id = store.next_run(s, self.only)
            if run_id is None:
                break
            cancel = threading.Event()
            thread = threading.Thread(target=self._work, args=(run_id, cancel),
                                      name=f"run-{run_id}", daemon=True)
            self._active[run_id] = (thread, cancel)
            thread.start()

    def _start_check(self) -> None:
        """"Test connection" of an MCP server, asked by a web backend that runs elsewhere."""
        with db.read() as s:
            if not store.check_waiting(s):
                return
        with db.write() as s:
            check = store.next_check(s)
        if check:
            threading.Thread(target=self._check_server, args=check, name="mcp-check", daemon=True).start()

    def _check_server(self, check_id: int, user: int, name: str) -> None:
        tools, error = [], ""
        try:
            with db.read() as s:
                server = store.mcp_server(s, user, name)
            tools = mcp.list_tools(server)
        except ProjectError as e:
            error = str(e)
        except Exception as e:  # details could hold a key
            error = f"unexpected problem: {type(e).__name__}"
        with db.write() as s:
            store.finish_check(s, check_id, tools, error)

    def _work(self, run_id: int, cancel: threading.Event) -> None:
        run, result, error = None, None, None
        try:
            with db.read() as s:
                row = s.get(RunRow, run_id)
                started = row.first_started_at
                project = store.runnable_project(s, s.get(ProjectRow, row.project_id))
            run = Run(project, run_id, cancel)
            result = run.execute()
            status = "done"
        except Cancelled:
            status = "interrupted" if self._closing.is_set() else "stopped"
        except Exception as e:
            status, error = "failed", str(e) or type(e).__name__
            if run:
                error = run.guard.hide(error)
        files = findings = None
        if run and not run.question:  # look for keys however the run ended: the files are there either way
            files = store.changed_files(run.workspace, started)
            try:
                findings = credentials.scan(run.workspace, files, run.guard)
            except Exception:  # must never keep a run from being finished
                traceback.print_exc()
        with db.write() as s:
            store.finish_run(s, run_id, status, result, error, files, findings)
        self.wake()  # there may be room for the next one
