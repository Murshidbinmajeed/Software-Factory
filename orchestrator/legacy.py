"""One-time import of projects made before there was a database.

Runs when the database is first created. It reads the old folders
(projects/<name>/agents, project.json, runs, and library/) and leaves them
exactly as they are; the platform does not look at them again.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config, store
from .db import EventRow, LibraryWorkerRow, ProjectRow, RunRow, StepRow, TaskRow, UserRow
from .project import ProjectError, agents_in, check_name, clean_settings


def first_setup(s: Session) -> list[str]:
    """Create the local user and import old data. Does nothing the second time."""
    if s.scalar(select(UserRow.id).where(UserRow.name == store.LOCAL_USER)):
        return []
    user = UserRow(name=store.LOCAL_USER)
    s.add(user)
    s.flush()

    notes = []
    library = config.HOME / "library"
    if library.is_dir():
        for a in agents_in(library).values():
            s.add(LibraryWorkerRow(owner_id=user.id, name=a.name, **store._columns(a)))
    folders = sorted(config.PROJECTS.glob("*/agents")) if config.PROJECTS.is_dir() else []
    for folder in folders:
        name = folder.parent.name
        try:
            with s.begin_nested():  # one bad project does not spoil the rest
                runs = _import_project(s, user.id, name, folder.parent)
            notes.append(f"imported project {name} ({runs} runs)")
        except (ProjectError, ValueError, KeyError) as e:
            notes.append(f"could not import project {name}: {e}")
    return notes


def _import_project(s: Session, user: int, name: str, d: Path) -> int:
    settings = _text(d / "project.json")
    p = ProjectRow(owner_id=user, name=check_name(name), folder=name,
                   **clean_settings(json.loads(settings) if settings else {}))
    s.add(p)
    s.flush()
    store.add_team(s, p, agents_in(d / "agents"))
    runs = sorted(r for r in (d / "runs").iterdir() if r.is_dir()) if (d / "runs").is_dir() else []
    for r in runs:
        _import_run(s, p, r)
    return len(runs)


def _import_run(s: Session, p: ProjectRow, d: Path) -> None:
    events, calls = _lines(d / "events.jsonl"), _lines(d / "calls.jsonl")
    result, error = _text(d / "result.md"), _text(d / "error.md")
    created = datetime.strptime(d.name, "%Y%m%d-%H%M%S").timestamp()
    stamps = [e["ts"] for e in events if "ts" in e] or [created]
    if (d / "workspace").is_dir():  # runs from before projects kept one workspace
        workspace, files = d / "workspace", store.changed_files(d / "workspace", 0)
    else:
        workspace = store.workspace_of(p)
        files = store.changed_files(workspace, stamps[0], stamps[-1])
    run = RunRow(project_id=p.id, goal=_text(d / "goal.md") or d.name, workspace=str(workspace),
                 status="done" if result is not None else "stopped", result=result,
                 error=error if result is None else None, files=files[:300], created_at=created,
                 first_started_at=created, active_seconds=stamps[-1] - stamps[0])
    s.add(run)
    s.flush()

    tasks: dict[int, TaskRow] = {}
    for e in events:
        text, number, kind = e.get("text", ""), e.get("task"), e["kind"]
        s.add(EventRow(run_id=run.id, ts=e.get("ts", created), kind=kind, task=number,
                       sender=e.get("from", ""), recipient=e.get("to", ""), text=text))
        s.flush()  # keeps the events in order
        if kind == "task" and number is not None:
            # The key only has to differ from the ones the engine makes.
            tasks[number] = TaskRow(run_id=run.id, key=f"old-{number}", number=number,
                                    sender=e["from"], worker=e["to"], text=text)
        elif kind == "result" and number in tasks:
            tasks[number].state, tasks[number].result = "done", text
    s.add_all(tasks.values())
    for i, c in enumerate(calls):
        s.add(StepRow(run_id=run.id, task_key="old", seq=i, worker=c["agent"],
                      backend=c.get("backend", "claude"), cost_usd=c["cost_usd"],
                      seconds=c["seconds"], turns=c.get("turns", 0), created_at=created))


def _text(path: Path) -> str | None:
    return path.read_text(encoding="utf-8").strip() if path.exists() else None


def _lines(path: Path) -> list[dict]:
    return [json.loads(line) for line in (_text(path) or "").splitlines() if line]
