"""The database: its tables, and how to open a session on it.

The database is the master copy of everything except the work itself (the
files in each project's workspace) and the shipped templates.

    users ── projects ── workers
         │           ├── links (which other projects it may ask)
         │           └── runs ── tasks, steps, approvals, events, requests
         ├── library_workers, library_teams
         ├── mcp_servers
         └── skills

To change a table: edit the class here, then create a migration with
    python -m orchestrator migration "what changed"
Migrations are applied automatically when the platform starts.
"""

from __future__ import annotations

import time
from contextlib import contextmanager
from pathlib import Path

from sqlalchemy import JSON, ForeignKey, Text, UniqueConstraint, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

from . import config


class Base(DeclarativeBase):
    pass


def _child_of(table: str) -> Mapped[int]:
    return mapped_column(ForeignKey(f"{table}.id", ondelete="CASCADE"), index=True)


class UserRow(Base):
    """Who owns projects. For now there is exactly one: "local"."""
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)
    created_at: Mapped[float] = mapped_column(default=time.time)


class ProjectRow(Base):
    __tablename__ = "projects"
    __table_args__ = (UniqueConstraint("owner_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = _child_of("users")
    name: Mapped[str]
    folder: Mapped[str]  # its own folder under projects/, never shared or reused
    workspace: Mapped[str] = mapped_column(default="")  # an outside folder, or "" for its own
    budget_usd: Mapped[float] = mapped_column(default=0.0)
    max_calls: Mapped[int] = mapped_column(default=60)
    backend: Mapped[str] = mapped_column(default="claude")
    model: Mapped[str] = mapped_column(default="")
    created_at: Mapped[float] = mapped_column(default=time.time)


class WorkerFields:
    """What describes a worker, shared by project workers and library workers."""
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    title: Mapped[str]
    description: Mapped[str] = mapped_column(Text, default="")
    role: Mapped[str] = mapped_column(Text, default="")
    backend: Mapped[str] = mapped_column(default="")
    model: Mapped[str] = mapped_column(default="")
    tools: Mapped[str] = mapped_column(default="")
    allow: Mapped[list] = mapped_column(JSON, default=list)
    approval: Mapped[bool] = mapped_column(default=False)
    mcp: Mapped[list] = mapped_column(JSON, default=list)  # names of MCP servers
    skills: Mapped[list] = mapped_column(JSON, default=list)  # names of skills
    folder: Mapped[str] = mapped_column(default="")  # where it and everyone below may write


class WorkerRow(WorkerFields, Base):
    __tablename__ = "workers"
    __table_args__ = (UniqueConstraint("project_id", "name"),)
    project_id: Mapped[int] = _child_of("projects")
    manager_id: Mapped[int | None] = mapped_column(ForeignKey("workers.id"))
    manager: Mapped["WorkerRow | None"] = relationship(remote_side="WorkerRow.id")


class LibraryWorkerRow(WorkerFields, Base):
    __tablename__ = "library_workers"
    __table_args__ = (UniqueConstraint("owner_id", "name"),)
    owner_id: Mapped[int] = _child_of("users")


class LibraryTeamRow(Base):
    """A team you saved for reuse: its workers in the format of a worker form."""
    __tablename__ = "library_teams"
    __table_args__ = (UniqueConstraint("owner_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = _child_of("users")
    name: Mapped[str]
    about: Mapped[str] = mapped_column(Text, default="")
    workers: Mapped[list] = mapped_column(JSON, default=list)


class LinkRow(Base):
    """project may ask target. For both directions there are two rows."""
    __tablename__ = "links"
    __table_args__ = (UniqueConstraint("project_id", "target_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = _child_of("projects")
    target_id: Mapped[int] = _child_of("projects")
    description: Mapped[str] = mapped_column(Text, default="")  # told to those who may ask
    approval: Mapped[bool] = mapped_column(default=True)  # work requests wait for the owner


class VaultRow(Base):
    """One row: which master key the keys in this database were encrypted with. Not the key itself."""
    __tablename__ = "vault"
    id: Mapped[int] = mapped_column(primary_key=True)
    key_id: Mapped[str]


class McpServerRow(Base):
    """An outside tool workers can be given (see mcp.py). Values in env and
    headers are encrypted (vault.py), and never sent to the page."""
    __tablename__ = "mcp_servers"
    __table_args__ = (UniqueConstraint("owner_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = _child_of("users")
    name: Mapped[str]
    description: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(default="local")
    command: Mapped[str] = mapped_column(default="")
    args: Mapped[list] = mapped_column(JSON, default=list)
    env: Mapped[dict] = mapped_column(JSON, default=dict)
    url: Mapped[str] = mapped_column(default="")
    headers: Mapped[dict] = mapped_column(JSON, default=dict)


class SkillRow(Base):
    """Instructions workers can be given (see skills.py)."""
    __tablename__ = "skills"
    __table_args__ = (UniqueConstraint("owner_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = _child_of("users")
    name: Mapped[str]
    description: Mapped[str] = mapped_column(Text, default="")
    body: Mapped[str] = mapped_column(Text, default="")


class RunnerStatusRow(Base):
    """One row, written by the active runner: that it is there, and which agent
    programs it has. The web backend may be in another container."""
    __tablename__ = "runner_status"
    id: Mapped[int] = mapped_column(primary_key=True)
    seen_at: Mapped[float]
    programs: Mapped[list] = mapped_column(JSON, default=list)


class McpCheckRow(Base):
    """"Test connection", asked of the runner. status: waiting -> working -> done."""
    __tablename__ = "mcp_checks"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = _child_of("users")
    server: Mapped[str]
    status: Mapped[str] = mapped_column(default="waiting")
    tools: Mapped[list] = mapped_column(JSON, default=list)
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[float] = mapped_column(default=time.time)


class RunRow(Base):
    """status: queued -> running -> done | failed | stopped | interrupted.

    "interrupted" means the server went away while the run was working.
    failed, stopped and interrupted runs can be resumed (back to queued).
    """
    __tablename__ = "runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = _child_of("projects")
    goal: Mapped[str] = mapped_column(Text)
    # "goal": given by the owner. From another project: "work", or "question",
    # which is only answered, by the head, and changes nothing.
    kind: Mapped[str] = mapped_column(default="goal")
    sender: Mapped[str] = mapped_column(default="")  # "project / worker" that asked
    status: Mapped[str] = mapped_column(default="queued", index=True)
    stop_requested: Mapped[bool] = mapped_column(default=False)
    workspace: Mapped[str]
    result: Mapped[str | None] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text)
    files: Mapped[list] = mapped_column(JSON, default=list)
    key_findings: Mapped[list] = mapped_column(JSON, default=list)  # see credentials.scan
    version: Mapped[int] = mapped_column(default=0)  # +1 on every change; live updates watch it
    created_at: Mapped[float] = mapped_column(default=time.time)
    first_started_at: Mapped[float | None]
    started_at: Mapped[float | None]  # of the current stretch of work; None when not running
    active_seconds: Mapped[float] = mapped_column(default=0.0)  # finished stretches added up


class TaskRow(Base):
    """key says where in the run a task was given: "1" is the goal, "1.2.3" is
    the 3rd assignment of the 2nd round of the worker doing "1". It is the same
    every time the run is replayed, which is what makes resuming possible."""
    __tablename__ = "tasks"
    __table_args__ = (UniqueConstraint("run_id", "key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = _child_of("runs")
    key: Mapped[str]
    number: Mapped[int]  # shown as #1, #2, ...
    sender: Mapped[str]
    worker: Mapped[str]
    text: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(default="todo")  # todo, doing, done
    result: Mapped[str | None] = mapped_column(Text)


class StepRow(Base):
    """One finished call to an agent program, with the decision it returned."""
    __tablename__ = "steps"
    __table_args__ = (UniqueConstraint("run_id", "task_key", "seq"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = _child_of("runs")
    task_key: Mapped[str]
    seq: Mapped[int]
    worker: Mapped[str]
    backend: Mapped[str]
    session_id: Mapped[str] = mapped_column(default="")
    decision: Mapped[dict] = mapped_column(JSON, default=dict)
    cost_usd: Mapped[float] = mapped_column(default=0.0)
    seconds: Mapped[float] = mapped_column(default=0.0)
    turns: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[float] = mapped_column(default=time.time)


class RequestRow(Base):
    """What a task of one run asked of another project, and the run that was made there."""
    __tablename__ = "requests"
    __table_args__ = (UniqueConstraint("run_id", "task_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = _child_of("runs")
    task_key: Mapped[str]
    made_run_id: Mapped[int] = _child_of("runs")


class ApprovalRow(Base):
    """A result held for the owner. status: pending -> approved | changes."""
    __tablename__ = "approvals"
    __table_args__ = (UniqueConstraint("run_id", "task_key", "attempt"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = _child_of("runs")
    task_key: Mapped[str]
    task_number: Mapped[int]
    attempt: Mapped[int]
    worker: Mapped[str]
    text: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(default="pending")
    comments: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[float] = mapped_column(default=time.time)
    answered_at: Mapped[float | None]


class EventRow(Base):
    """The activity feed: task, start, review, approved, changes, result, and
    from the gateway: tool (used an MCP tool), blocked (a key was in the call)."""
    __tablename__ = "events"
    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = _child_of("runs")
    ts: Mapped[float] = mapped_column(default=time.time)
    kind: Mapped[str]
    task: Mapped[int | None]
    sender: Mapped[str] = mapped_column(default="")
    recipient: Mapped[str] = mapped_column(default="")
    text: Mapped[str] = mapped_column(Text, default="")


# ---------- connecting ----------

_engine = None
_read = _write = None


def connect(url: str | None = None) -> None:
    """Open the database and bring its tables up to date."""
    global _engine, _read, _write
    url = url or config.DATABASE_URL
    if _engine is not None:
        _engine.dispose()
    sqlite = make_url(url).get_backend_name() == "sqlite"
    if sqlite and make_url(url).database:
        Path(make_url(url).database).parent.mkdir(parents=True, exist_ok=True)

    _engine = create_engine(url, connect_args={"timeout": 30} if sqlite else {})
    if sqlite:
        @event.listens_for(_engine, "connect")
        def _setup(conn, _record):
            conn.isolation_level = None  # we send BEGIN ourselves, below
            conn.execute("PRAGMA journal_mode=WAL")  # readers do not block the writer
            conn.execute("PRAGMA foreign_keys=ON")
            conn.execute("PRAGMA secure_delete=ON")  # overwrite what is deleted

        @event.listens_for(_engine, "begin")
        def _begin(conn):
            # SQLite has one writer at a time. Taking that role at the start
            # makes threads queue politely; taking it halfway can fail.
            write = conn.get_execution_options().get("write")
            conn.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")

    _read = sessionmaker(_engine, expire_on_commit=False)
    _write = sessionmaker(_engine.execution_options(write=True), expire_on_commit=False)
    migrate()


def compact() -> None:
    """Rewrite a SQLite file, so that nothing of replaced values is left in it."""
    if _engine.dialect.name == "sqlite":
        raw = _engine.raw_connection()
        try:
            raw.driver_connection.execute("VACUUM")
            raw.driver_connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            raw.close()


def _alembic():
    from alembic.config import Config

    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).with_name("migrations")))
    cfg.attributes["engine"] = _engine
    return cfg


def migrate() -> None:
    from alembic import command

    command.upgrade(_alembic(), "head")


def new_migration(message: str) -> None:
    from alembic import command

    command.revision(_alembic(), message, autogenerate=True)


@contextmanager
def read():
    """A session for looking things up."""
    with _read() as s:
        yield s


@contextmanager
def write():
    """A session for changes: saved together at the end, or not at all on an error."""
    with _write.begin() as s:
        yield s
