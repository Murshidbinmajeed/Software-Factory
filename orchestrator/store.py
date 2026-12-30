"""Everything the platform does with the database, as plain functions.

The web API, the command line, the engine and the runner all go through here.
Functions that act for a person take that user's id and only ever see that
user's projects. A session `s` comes from db.read() or db.write().
"""

from __future__ import annotations

import os
import time
from dataclasses import replace
from pathlib import Path

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session, aliased

from . import config, vault
from .db import (ApprovalRow, EventRow, LibraryTeamRow, LibraryWorkerRow, LinkRow, McpCheckRow,
                 McpServerRow, ProjectRow, RequestRow, RunnerStatusRow, RunRow, SkillRow, StepRow, TaskRow,
                 UserRow, WorkerRow)
from .skills import Skill, from_fields as skill_from_fields
from .mcp import REFERENCE, McpServer, guard_for, server_from_fields, shown
from .project import (Agent, Project, ProjectError, agent_dict, agent_from_fields, check_name,
                      clean_settings, find_head, list_teams, list_templates, place_team, team_agents,
                      team_head, template_agents)

LOCAL_USER = "local"
RESUMABLE = ("interrupted", "stopped", "failed")
UNFINISHED = ("queued", "running", "interrupted")
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv"}


def local_user_id(s: Session) -> int:
    """The single user of an installation without login."""
    user_id = s.scalar(select(UserRow.id).where(UserRow.name == LOCAL_USER))
    if user_id is None:
        raise ProjectError("the database has not been set up")
    return user_id


# ---------- projects ----------

def project_row(s: Session, user: int, name: str) -> ProjectRow:
    row = s.scalar(select(ProjectRow).where(ProjectRow.owner_id == user, ProjectRow.name == name))
    if row is None:
        raise ProjectError(f"unknown project {name!r}")
    return row


def list_projects(s: Session, user: int) -> list[str]:
    return list(s.scalars(select(ProjectRow.name).where(ProjectRow.owner_id == user)
                          .order_by(ProjectRow.name)))


def workspace_of(p: ProjectRow) -> Path:
    """The outside folder the project points at, or its own."""
    return Path(p.workspace) if p.workspace else config.PROJECTS / p.folder / "workspace"


def _free_folder(s: Session, name: str) -> str:
    """A folder no project has used, so a new project never opens on old files."""
    folder, n = name, 1
    while ((config.PROJECTS / folder).exists()
           or s.scalar(select(ProjectRow.id).where(ProjectRow.folder == folder))):
        n += 1
        folder = f"{name}-{n}"
    return folder


def create_project(s: Session, user: int, name: str, template: str | None = None,
                   workspace: str = "") -> ProjectRow:
    """A new project: no workers, or its own copy of a template's team."""
    if check_name(name) in list_projects(s, user):
        raise ProjectError(f"project {name!r} already exists")
    agents = template_agents(template) if template else {}
    p = ProjectRow(owner_id=user, name=name, folder=_free_folder(s, name),
                   **clean_settings({"workspace": workspace}))
    s.add(p)
    s.flush()
    add_team(s, p, agents)
    return p


def add_team(s: Session, p: ProjectRow, agents: dict[str, Agent]) -> None:
    rows = {a.name: WorkerRow(project_id=p.id, name=a.name, **_columns(a)) for a in agents.values()}
    s.add_all(rows.values())
    s.flush()
    for a in agents.values():  # managers second, when every worker has an id
        if a.reports_to:
            if a.reports_to not in rows:
                raise ProjectError(f"{a.name} reports to unknown worker {a.reports_to!r}")
            rows[a.name].manager_id = rows[a.reports_to].id


def save_settings(s: Session, user: int, name: str, fields: dict) -> None:
    p = project_row(s, user, name)
    for key, value in clean_settings(fields).items():
        setattr(p, key, value)


def delete_project(s: Session, user: int, name: str) -> None:
    """Forget a project and its run history. The files in its workspace are kept."""
    p = project_row(s, user, name)
    if s.scalar(select(RunRow.id).where(RunRow.project_id == p.id, RunRow.status == "running")):
        raise ProjectError("stop the run in progress first")
    for run in s.scalars(select(RunRow).where(RunRow.project_id == p.id)):
        _stop_requests_of(s, run)
    s.execute(delete(ProjectRow).where(ProjectRow.id == p.id))


# ---------- workers ----------

def _columns(a: Agent) -> dict:
    return {"title": a.title, "description": a.description, "role": a.role, "tools": a.tools,
            "backend": a.backend or "", "model": a.model or "", "allow": a.allow,
            "approval": a.approval, "mcp": a.mcp, "skills": a.skills, "folder": a.folder}


def _agent(row: WorkerRow | LibraryWorkerRow, manager: str | None = None) -> Agent:
    return Agent(name=row.name, title=row.title, description=row.description, role=row.role,
                 reports_to=manager, model=row.model or None, tools=row.tools,
                 allow=list(row.allow), approval=row.approval, backend=row.backend or None,
                 mcp=list(row.mcp), skills=list(row.skills), folder=row.folder)


def team(s: Session, p: ProjectRow) -> dict[str, Agent]:
    rows = list(s.scalars(select(WorkerRow).where(WorkerRow.project_id == p.id)
                          .order_by(WorkerRow.name)))
    names = {r.id: r.name for r in rows}
    return {r.name: _agent(r, names.get(r.manager_id)) for r in rows}


def _worker(s: Session, p: ProjectRow, name: str) -> WorkerRow | None:
    return s.scalar(select(WorkerRow).where(WorkerRow.project_id == p.id, WorkerRow.name == name))


def save_worker(s: Session, user: int, project: str, name: str, fields: dict) -> None:
    p = project_row(s, user, project)
    a = agent_from_fields(name, fields)
    manager = _worker(s, p, a.reports_to) if a.reports_to else None
    if a.reports_to and manager is None:
        raise ProjectError(f"unknown worker {a.reports_to!r}")
    row = _worker(s, p, name)
    if row is None:
        row = WorkerRow(project_id=p.id, name=name)
        s.add(row)
    for key, value in _columns(a).items():
        setattr(row, key, value)
    row.manager_id = manager.id if manager else None


def rename_worker(s: Session, user: int, project: str, old: str, new: str) -> None:
    p = project_row(s, user, project)
    row = _worker(s, p, old)
    if row is None:
        raise ProjectError(f"unknown worker {old!r}")
    if _worker(s, p, check_name(new)):
        raise ProjectError(f"a worker named {new!r} already exists")
    row.name = new  # its reports point at its id, so they follow by themselves


def delete_worker(s: Session, user: int, project: str, name: str) -> None:
    p = project_row(s, user, project)
    row = _worker(s, p, name)
    if row is None:
        raise ProjectError(f"unknown worker {name!r}")
    reports = list(s.scalars(select(WorkerRow.name).where(WorkerRow.manager_id == row.id)))
    if reports:
        raise ProjectError(f"{name} still has reports ({', '.join(reports)}): move or delete them first")
    s.delete(row)


def runnable_project(s: Session, p: ProjectRow) -> Project:
    """The project ready for the engine, or a ProjectError saying why it cannot run."""
    agents = team(s, p)
    servers = mcp_servers(s, p.owner_id)
    for a in agents.values():
        for name in a.mcp:
            if name not in servers:
                raise ProjectError(f"{a.name} uses the MCP server {name!r}, which does not exist")
    known = skills(s, p.owner_id)
    for a in agents.values():
        for name in a.skills:
            if name not in known:
                raise ProjectError(f"{a.name} has the skill {name!r}, which does not exist")
    used = {name: known[name] for a in agents.values() for name in a.skills}
    return Project(name=p.name, agents=agents, head=find_head(agents), workspace=workspace_of(p),
                   budget_usd=p.budget_usd, max_calls=p.max_calls, backend=p.backend, model=p.model,
                   mcp=servers, skills=used,
                   links={name: link.description for name, link in links_of(s, p)})


# ---------- teams ----------

def list_all_teams(s: Session, user: int) -> list[dict]:
    """Every team that can be added to a project: the ones you saved, then the shipped ones."""
    saved = [{"source": "library", "name": t.name, "about": t.about, "agents": t.workers}
             for t in s.scalars(select(LibraryTeamRow).where(LibraryTeamRow.owner_id == user)
                                .order_by(LibraryTeamRow.name))]
    return saved + [{"source": "shipped", **t, "agents": [agent_dict(a) for a in team_agents(t["name"]).values()]}
                    for t in list_teams()]


def _library_team(s: Session, user: int, name: str) -> LibraryTeamRow | None:
    return s.scalar(select(LibraryTeamRow).where(LibraryTeamRow.owner_id == user, LibraryTeamRow.name == name))


def add_ready_team(s: Session, user: int, project: str, name: str, source: str, under: str) -> str:
    """Add a copy of a ready-made team to a project. Returns the name its lead got."""
    p = project_row(s, user, project)
    if source == "library":
        row = _library_team(s, user, name)
        if row is None:
            raise ProjectError(f"unknown team {name!r}")
        agents = {w["name"]: agent_from_fields(w["name"], w) for w in row.workers}
    else:
        agents = team_agents(name)
    there = team(s, p)
    if under and under not in there:
        raise ProjectError(f"unknown worker {under!r}")
    if there and not under:
        under = team_head(there).name
    placed = place_team(agents, there, under or None)
    lead = next(a for a in placed.values() if a.reports_to == (under or None))
    manager = _worker(s, p, under).id if under else None
    add_team(s, p, {k: replace(a, reports_to=None) if a is lead else a for k, a in placed.items()})
    _worker(s, p, lead.name).manager_id = manager
    return lead.name


def save_team(s: Session, user: int, project: str, lead: str, name: str, about: str) -> None:
    """Save a worker and everyone below it as a team for other projects."""
    check_name(name)
    agents = team(s, project_row(s, user, project))
    if lead not in agents:
        raise ProjectError(f"unknown worker {lead!r}")
    members, level = [], [lead]
    while level:  # goes down the org chart; `not in members` ends a reporting loop
        members += level
        level = [a.name for a in agents.values() if a.reports_to in level and a.name not in members]
    workers = [{**agent_dict(agents[m]), "reports_to": agents[m].reports_to if m != lead else None} for m in members]
    row = _library_team(s, user, name)
    if row is None:
        row = LibraryTeamRow(owner_id=user, name=name)
        s.add(row)
    row.about, row.workers = " ".join(about.split()), workers


def compose_team(s: Session, user: int, name: str, about: str, workers: list[dict]) -> None:
    """Save a team put together outside any project. Each worker is the fields of a
    worker form plus its name; exactly one of them, the lead, reports to nobody."""
    check_name(name)
    if not workers:
        raise ProjectError("a team needs at least one worker")
    agents: dict[str, Agent] = {}
    for fields in workers:
        worker = str(fields.get("name") or "")
        if worker in agents:
            raise ProjectError(f"{worker} is in the team twice")
        agents[worker] = agent_from_fields(worker, fields)
    lead = find_head(agents)  # one lead, every manager in the team, no reporting loops
    members = [lead] + [a for a in agents.values() if a is not lead]
    row = _library_team(s, user, name)
    if row is None:
        row = LibraryTeamRow(owner_id=user, name=name)
        s.add(row)
    row.about, row.workers = " ".join(about.split()), [agent_dict(a) for a in members]


def delete_team(s: Session, user: int, name: str) -> None:
    row = _library_team(s, user, name)
    if row is None:
        raise ProjectError(f"no saved team named {name!r}")
    s.delete(row)


# ---------- links between projects ----------

def links_of(s: Session, p: ProjectRow) -> list[tuple[str, LinkRow]]:
    """The projects this one may ask, by name."""
    return list(s.execute(select(ProjectRow.name, LinkRow).join(ProjectRow, ProjectRow.id == LinkRow.target_id)
                          .where(LinkRow.project_id == p.id).order_by(ProjectRow.name)).tuples())


def _link(s: Session, project_id: int, target_id: int) -> LinkRow | None:
    return s.scalar(select(LinkRow).where(LinkRow.project_id == project_id, LinkRow.target_id == target_id))


def save_link(s: Session, user: int, project: str, target: str, description: str, approval: bool) -> None:
    """Let the project ask the target."""
    p, t = project_row(s, user, project), project_row(s, user, target)
    if p.id == t.id:
        raise ProjectError("a project cannot be linked to itself")
    _refuse_keys(s, user, "the description", description)
    row = _link(s, p.id, t.id)
    if row is None:
        row = LinkRow(project_id=p.id, target_id=t.id)
        s.add(row)
    row.description, row.approval = " ".join(description.split()), approval


def delete_link(s: Session, user: int, project: str, target: str) -> None:
    row = _link(s, project_row(s, user, project).id, project_row(s, user, target).id)
    if row is None:
        raise ProjectError(f"{project} is not linked to {target}")
    s.delete(row)


# ---------- MCP servers ----------

def _mcp_row(s: Session, user: int, name: str) -> McpServerRow | None:
    return s.scalar(select(McpServerRow).where(McpServerRow.owner_id == user, McpServerRow.name == name))


def _mcp_server(row: McpServerRow) -> McpServer:
    return McpServer(name=row.name, description=row.description, kind=row.kind, command=row.command,
                     args=list(row.args), env=dict(row.env), url=row.url, headers=dict(row.headers))


def mcp_servers(s: Session, user: int) -> dict[str, McpServer]:
    rows = s.scalars(select(McpServerRow).where(McpServerRow.owner_id == user).order_by(McpServerRow.name))
    return {r.name: _mcp_server(r) for r in rows}


def mcp_server(s: Session, user: int, name: str) -> McpServer:
    row = _mcp_row(s, user, name)
    if row is None:
        raise ProjectError(f"unknown MCP server {name!r}")
    return _mcp_server(row)


def _mcp_users(s: Session, user: int) -> dict[str, list[str]]:
    """Which workers have each server, as "project / worker"."""
    out: dict[str, list[str]] = {}
    for project, worker, names in s.execute(
            select(ProjectRow.name, WorkerRow.name, WorkerRow.mcp)
            .join(WorkerRow, WorkerRow.project_id == ProjectRow.id)
            .where(ProjectRow.owner_id == user).order_by(ProjectRow.name, WorkerRow.name)):
        for name in names:
            out.setdefault(name, []).append(f"{project} / {worker}")
    return out


def list_mcp(s: Session, user: int) -> list[dict]:
    """For the page: without the secret values."""
    used = _mcp_users(s, user)
    return [{**shown(m), "used_by": used.get(m.name, [])} for m in mcp_servers(s, user).values()]


def save_mcp(s: Session, user: int, name: str, fields: dict) -> None:
    row = _mcp_row(s, user, name)
    server = server_from_fields(name, fields, _mcp_server(row) if row else None)
    if row is None:
        row = McpServerRow(owner_id=user, name=name)
        s.add(row)
    for key in ("description", "kind", "command", "args", "env", "url", "headers"):
        setattr(row, key, getattr(server, key))


def seal_saved(s: Session) -> int:
    """Encrypt keys that were saved before there was a vault. Returns how many."""
    count = 0
    for row in s.scalars(select(McpServerRow)):
        for field in ("env", "headers"):
            old = getattr(row, field)
            new = {k: v if vault.is_sealed(v) or REFERENCE.fullmatch(v) else vault.seal(v) for k, v in old.items()}
            if new != old:
                count += sum(new[k] != old[k] for k in old)
                setattr(row, field, new)
    return count


def _refuse_keys(s: Session, user: int, what: str, text: str) -> None:
    """What you write to a team is saved, and sent to the agents."""
    found = guard_for(mcp_servers(s, user).values()).find(text)
    if found:
        raise ProjectError(f"{what} contains {found}. It would be saved and sent to the agents: take it "
                           "out, and set keys yourself (as an MCP server's value, or in the software's .env)")


def delete_mcp(s: Session, user: int, name: str) -> None:
    row = _mcp_row(s, user, name)
    if row is None:
        raise ProjectError(f"unknown MCP server {name!r}")
    used = _mcp_users(s, user).get(name)
    if used:
        raise ProjectError(f"{name} is still used by {', '.join(used)}: take it away from them first")
    s.delete(row)


# ---------- skills ----------

def _skill_row(s: Session, user: int, name: str) -> SkillRow | None:
    return s.scalar(select(SkillRow).where(SkillRow.owner_id == user, SkillRow.name == name))


def skills(s: Session, user: int) -> dict[str, Skill]:
    rows = s.scalars(select(SkillRow).where(SkillRow.owner_id == user).order_by(SkillRow.name))
    return {r.name: Skill(name=r.name, description=r.description, body=r.body) for r in rows}


def _skill_users(s: Session, user: int) -> dict[str, list[str]]:
    """Which workers have each skill, as "project / worker"."""
    out: dict[str, list[str]] = {}
    for project, worker, names in s.execute(
            select(ProjectRow.name, WorkerRow.name, WorkerRow.skills)
            .join(WorkerRow, WorkerRow.project_id == ProjectRow.id)
            .where(ProjectRow.owner_id == user).order_by(ProjectRow.name, WorkerRow.name)):
        for name in names:
            out.setdefault(name, []).append(f"{project} / {worker}")
    return out


def list_skills(s: Session, user: int) -> list[dict]:
    used = _skill_users(s, user)
    return [{"name": k.name, "description": k.description, "body": k.body, "used_by": used.get(k.name, [])}
            for k in skills(s, user).values()]


def save_skill(s: Session, user: int, name: str, fields: dict) -> None:
    skill = skill_from_fields(name, fields)
    _refuse_keys(s, user, "the skill", f"{skill.description}\n{skill.body}")
    row = _skill_row(s, user, name)
    if row is None:
        row = SkillRow(owner_id=user, name=name)
        s.add(row)
    row.description, row.body = skill.description, skill.body


def delete_skill(s: Session, user: int, name: str) -> None:
    row = _skill_row(s, user, name)
    if row is None:
        raise ProjectError(f"unknown skill {name!r}")
    used = _skill_users(s, user).get(name)
    if used:
        raise ProjectError(f"{name} is still used by {', '.join(used)}: take it away from them first")
    s.delete(row)


# ---------- the worker library ----------

def list_library(s: Session, user: int) -> list[dict]:
    """Every reusable worker: the ones you saved, then the ones in templates."""
    rows = s.scalars(select(LibraryWorkerRow).where(LibraryWorkerRow.owner_id == user)
                     .order_by(LibraryWorkerRow.name))
    out = [{"source": "library", **agent_dict(_agent(r))} for r in rows]
    for t in list_templates():
        out += [{"source": t["name"], **agent_dict(a)} for a in template_agents(t["name"]).values()]
    return out


def save_to_library(s: Session, user: int, name: str, fields: dict) -> None:
    """Save a worker for reuse. Its place in an org chart is not kept."""
    a = agent_from_fields(name, {**fields, "reports_to": ""})
    row = s.scalar(select(LibraryWorkerRow).where(LibraryWorkerRow.owner_id == user,
                                                  LibraryWorkerRow.name == name))
    if row is None:
        row = LibraryWorkerRow(owner_id=user, name=name)
        s.add(row)
    for key, value in _columns(a).items():
        setattr(row, key, value)


def delete_from_library(s: Session, user: int, name: str) -> None:
    done = s.execute(delete(LibraryWorkerRow).where(LibraryWorkerRow.owner_id == user,
                                                    LibraryWorkerRow.name == name))
    if not done.rowcount:
        raise ProjectError(f"no library worker named {name!r}")


# ---------- runs: what the owner can do ----------

def touch(s: Session, run_id: int) -> None:
    """Mark a run as changed, which is what live updates look for."""
    asked_by = select(RequestRow.run_id).where(RequestRow.made_run_id == run_id)  # shows its status too
    s.execute(update(RunRow).where(or_(RunRow.id == run_id, RunRow.id.in_(asked_by)))
              .values(version=RunRow.version + 1).execution_options(synchronize_session=False))


def run_row(s: Session, user: int, project: str, run_id: int) -> RunRow:
    p = project_row(s, user, project)
    row = s.scalar(select(RunRow).where(RunRow.id == run_id, RunRow.project_id == p.id))
    if row is None:
        raise ProjectError(f"unknown run {run_id}")
    return row


def submit_run(s: Session, user: int, project: str, goal: str) -> int:
    """Put a goal in the project's queue. The runner picks it up."""
    if not goal.strip():
        raise ProjectError("write a goal first")
    _refuse_keys(s, user, "the goal", goal)
    p = project_row(s, user, project)
    runnable_project(s, p)  # refuse now rather than fail later
    row = RunRow(project_id=p.id, goal=goal.strip(), workspace=str(workspace_of(p)))
    s.add(row)
    s.flush()
    return row.id


def stop_run(s: Session, user: int, project: str, run_id: int) -> None:
    row = run_row(s, user, project, run_id)
    if row.status not in UNFINISHED:
        raise ProjectError(f"the run is already {row.status}")
    _stop(s, row)


def _stop(s: Session, row: RunRow) -> None:
    if row.status == "running":
        row.stop_requested = True  # the runner sees this and ends it, and then what it asked for
    else:
        row.status = "stopped"
        _stop_requests_of(s, row)
    s.flush()
    touch(s, row.id)


def _stop_requests_of(s: Session, run: RunRow) -> None:
    """Nobody is waiting for these any more. They continue if this run is resumed."""
    for made in s.scalars(select(RunRow).join(RequestRow, RequestRow.made_run_id == RunRow.id)
                          .where(RequestRow.run_id == run.id, RunRow.status.in_(UNFINISHED))):
        _stop(s, made)


def resume_run(s: Session, user: int, project: str, run_id: int) -> None:
    """Queue an unfinished run again. It continues after its last finished step."""
    row = run_row(s, user, project, run_id)
    if row.status not in RESUMABLE:
        raise ProjectError(f"a run that is {row.status} cannot be resumed")
    runnable_project(s, project_row(s, user, project))
    _requeue(s, row)


def _requeue(s: Session, row: RunRow) -> None:
    row.status, row.error, row.stop_requested = "queued", None, False
    s.flush()
    touch(s, row.id)


def answer_approval(s: Session, user: int, project: str, run_id: int, approval_id: int,
                    approved: bool, comments: str) -> None:
    run = run_row(s, user, project, run_id)
    a = s.scalar(select(ApprovalRow).where(ApprovalRow.id == approval_id, ApprovalRow.run_id == run.id))
    if a is None or a.status != "pending" or run.status not in ("running", "interrupted"):
        raise ProjectError("nothing is waiting for approval there")
    comments = comments.strip()
    if not approved and not comments:
        raise ProjectError("say what should change")
    _refuse_keys(s, user, "your comment", comments)
    a.status, a.comments = ("approved", "") if approved else ("changes", comments)
    a.answered_at = time.time()
    s.add(EventRow(run_id=run.id, kind=a.status, task=a.task_number, text=a.comments))
    s.flush()
    touch(s, run.id)
    if run.status == "interrupted":  # nobody is working on it: pick it up again
        resume_run(s, user, project, run_id)


# ---------- requests: one project asks another ----------

def _would_wait_forever(s: Session, asking: int, target: int) -> bool:
    """Would the target, directly or through others, be waiting for the asking
    project? A project works on one run at a time, so then neither could go on."""
    made, by = aliased(RunRow), aliased(RunRow)
    waits: dict[int, set[int]] = {}
    for a, b in s.execute(select(by.project_id, made.project_id).join(RequestRow, RequestRow.run_id == by.id)
                          .join(made, made.id == RequestRow.made_run_id)
                          .where(made.kind == "work", made.status.in_(UNFINISHED), by.status.in_(UNFINISHED))):
        waits.setdefault(a, set()).add(b)
    seen, stack = set(), [target]
    while stack:
        project = stack.pop()
        if project == asking:
            return True
        if project not in seen:
            seen.add(project)
            stack += waits.get(project, ())
    return False


def request_link(s: Session, run_id: int, target: str) -> LinkRow | None:
    """The link that lets this run ask the target, as it is now: you may have changed it since the start."""
    p = s.get(ProjectRow, s.get(RunRow, run_id).project_id)
    return next((link for name, link in links_of(s, p) if name == target), None)


def send_request(s: Session, run_id: int, task_key: str, target: str, kind: str, worker: str, text: str) -> int:
    """Make the run in the other project (or continue the one made before the
    asking run was cut off). Returns its id."""
    link = request_link(s, run_id, target)
    if link is None:
        raise ProjectError(f"this project is not linked to {target!r}")
    p, t = s.get(ProjectRow, link.project_id), s.get(ProjectRow, link.target_id)
    made = s.scalar(select(RunRow).join(RequestRow, RequestRow.made_run_id == RunRow.id)
                    .where(RequestRow.run_id == run_id, RequestRow.task_key == task_key))
    if made is not None and made.status not in RESUMABLE:
        return made.id
    runnable_project(s, t)
    if (made.kind if made else kind) == "work" and _would_wait_forever(s, p.id, t.id):
        raise ProjectError(f"{target} is itself waiting for {p.name}, so both would wait forever. Ask it a "
                           "question instead, or finish without it and say in your report what is missing")
    if made is not None:
        _requeue(s, made)
        return made.id
    made = RunRow(project_id=t.id, goal=text.strip(), workspace=str(workspace_of(t)), kind=kind,
                  sender=f"{p.name} / {worker}")
    s.add(made)
    s.flush()
    s.add(RequestRow(run_id=run_id, task_key=task_key, made_run_id=made.id))
    s.flush()
    touch(s, made.id)
    return made.id


# ---------- runs: what the page is given ----------

def _shown_status(status: str, pending: int) -> str:
    return "waiting for you" if status == "running" and pending else status


def list_runs(s: Session, p: ProjectRow) -> list[dict]:
    costs = dict(s.execute(select(StepRow.run_id, func.sum(StepRow.cost_usd))
                           .join(RunRow, RunRow.id == StepRow.run_id)
                           .where(RunRow.project_id == p.id).group_by(StepRow.run_id)).all())
    pending = dict(s.execute(select(ApprovalRow.run_id, func.count())
                             .join(RunRow, RunRow.id == ApprovalRow.run_id)
                             .where(RunRow.project_id == p.id, ApprovalRow.status == "pending")
                             .group_by(ApprovalRow.run_id)).all())
    # Progress: how many tasks were handed out, and how many of them have reported back.
    counts = {kind: dict(s.execute(select(EventRow.run_id, func.count(func.distinct(EventRow.task)))
                                   .join(RunRow, RunRow.id == EventRow.run_id)
                                   .where(RunRow.project_id == p.id, EventRow.kind == kind,
                                          EventRow.task.is_not(None))
                                   .group_by(EventRow.run_id)).all())
              for kind in ("task", "result")}
    rows = s.scalars(select(RunRow).where(RunRow.project_id == p.id).order_by(RunRow.id.desc()))
    return [{"id": r.id, "goal": r.goal, "kind": r.kind, "sender": r.sender, "status": _shown_status(r.status, pending.get(r.id, 0)),
             "cost": costs.get(r.id) or 0.0, "created_at": r.created_at,
             "tasks": counts["task"].get(r.id, 0), "tasks_done": counts["result"].get(r.id, 0)} for r in rows]


def project_view(s: Session, user: int, name: str) -> dict:
    p = project_row(s, user, name)
    try:
        runnable_project(s, p)
        problem = None
    except ProjectError as e:
        problem = str(e)
    total = s.scalar(select(func.sum(StepRow.cost_usd)).join(RunRow, RunRow.id == StepRow.run_id)
                     .where(RunRow.project_id == p.id))
    return {
        "name": p.name,
        "problem": problem,  # why this project cannot run yet, if it cannot
        "agents": [agent_dict(a) for a in team(s, p).values()],
        "settings": {"workspace": p.workspace, "budget_usd": p.budget_usd, "max_calls": p.max_calls,
                     "backend": p.backend, "model": p.model},
        "workspace": str(workspace_of(p)),
        "links": [{"project": other, "description": link.description, "approval": link.approval}
                  for other, link in links_of(s, p)],
        "asked_by": list(s.scalars(select(ProjectRow.name).join(LinkRow, LinkRow.project_id == ProjectRow.id)
                                   .where(LinkRow.target_id == p.id).order_by(ProjectRow.name))),
        "total_cost": total or 0.0,
    }


def _its_turn(s: Session) -> str:
    if installed_programs(s) is None:
        return "Nothing can start: the part of the platform that runs the workers is not running."
    return "Waiting for its turn."


def _queue_note(s: Session, run: RunRow) -> str | None:
    """Why a queued run has not started."""
    if run.status != "queued":
        return None
    if run.kind == "question":
        return _its_turn(s)
    for status, text in (
        ("interrupted", "On hold: run #{} of this project was interrupted. Resume or stop it first."),
        ("running", "Waiting for run #{} of this project to finish."),
    ):
        other = s.scalar(select(RunRow.id).where(RunRow.project_id == run.project_id, RunRow.kind != "question",
                                                 RunRow.status == status))
        if other:
            return text.format(other)
    return _its_turn(s)


def _requests(s: Session, run: RunRow) -> list[dict]:
    """The runs this one asked for in other projects."""
    out = []
    for number, made, project in s.execute(
            select(TaskRow.number, RunRow, ProjectRow.name).select_from(RequestRow)
            .join(TaskRow, (TaskRow.run_id == RequestRow.run_id) & (TaskRow.key == RequestRow.task_key))
            .join(RunRow, RunRow.id == RequestRow.made_run_id)
            .join(ProjectRow, ProjectRow.id == RunRow.project_id)
            .where(RequestRow.run_id == run.id).order_by(RequestRow.id)):
        pending = s.scalar(select(func.count()).where(ApprovalRow.run_id == made.id, ApprovalRow.status == "pending"))
        cost = s.scalar(select(func.sum(StepRow.cost_usd)).where(StepRow.run_id == made.id))
        out.append({"task": number, "project": project, "run": made.id, "kind": made.kind, "cost": cost or 0.0,
                    "status": _shown_status(made.status, pending)})
    return out


def _asked_by(s: Session, run: RunRow) -> dict | None:
    """The run that asked for this one, to be able to go back to it."""
    found = s.execute(select(ProjectRow.name, RunRow.id).select_from(RequestRow)
                      .join(RunRow, RunRow.id == RequestRow.run_id)
                      .join(ProjectRow, ProjectRow.id == RunRow.project_id)
                      .where(RequestRow.made_run_id == run.id)).first()
    return {"project": found[0], "run": found[1]} if found else None


def run_view(s: Session, user: int, project: str, run_id: int) -> dict:
    run = run_row(s, user, project, run_id)
    events = s.scalars(select(EventRow).where(EventRow.run_id == run.id).order_by(EventRow.id))
    costs = s.execute(
        select(StepRow.worker, StepRow.backend, func.count(), func.sum(StepRow.cost_usd),
               func.sum(StepRow.seconds))
        .where(StepRow.run_id == run.id).group_by(StepRow.worker, StepRow.backend))
    pending = []
    if run.status in ("running", "interrupted"):
        # A held request to another project is a task whose worker is that project.
        pending = [{"id": a.id, "task": a.task_number, "agent": a.worker, "text": a.text,
                    "to_project": to.removeprefix("project:") if to.startswith("project:") else None}
                   for a, to in s.execute(select(ApprovalRow, TaskRow.worker).join(
                       TaskRow, (TaskRow.run_id == ApprovalRow.run_id) & (TaskRow.key == ApprovalRow.task_key))
                       .where(ApprovalRow.run_id == run.id, ApprovalRow.status == "pending")
                       .order_by(ApprovalRow.id))]
    working = time.time() - run.started_at if run.status == "running" and run.started_at else 0
    return {
        "id": run.id,
        "goal": run.goal,
        "kind": run.kind,
        "sender": run.sender,
        "requests": _requests(s, run),
        "asked_by": _asked_by(s, run),
        "status": _shown_status(run.status, len(pending)),
        "stopping": run.status == "running" and run.stop_requested,
        "can_resume": run.status in RESUMABLE,
        "note": _queue_note(s, run),
        "events": [{"id": e.id, "ts": e.ts, "kind": e.kind, "task": e.task, "from": e.sender,
                    "to": e.recipient, "text": e.text} for e in events],
        "pending": pending,
        "result": run.result,
        "error": run.error,
        "costs": sorted(({"agent": w, "backend": b, "calls": n, "cost": cost, "seconds": sec}
                         for w, b, n, cost, sec in costs), key=lambda r: -r["cost"]),
        "elapsed": run.active_seconds + working,
        "files": run.files,
        "key_findings": run.key_findings,
        "workspace": run.workspace,
    }


def run_versions(s: Session, project_id: int) -> dict[int, int]:
    return dict(s.execute(select(RunRow.id, RunRow.version)
                          .where(RunRow.project_id == project_id)).all())


# ---------- runs: what the runner does ----------

def runner_here(s: Session, programs: list[str]) -> None:
    row = s.get(RunnerStatusRow, 1)
    if row is None:
        s.add(RunnerStatusRow(id=1, seen_at=time.time(), programs=programs))
    else:
        row.seen_at, row.programs = time.time(), programs


def runner_gone(s: Session) -> None:
    s.execute(update(RunnerStatusRow).values(seen_at=0.0))


def installed_programs(s: Session) -> list[str] | None:
    """The agent programs the runner has. None = there is no runner at the moment."""
    row = s.get(RunnerStatusRow, 1)
    return row.programs if row and time.time() - row.seen_at < 20 else None


def ask_check(s: Session, user: int, server: str) -> int:
    """Have the runner test an MCP server: that is where its program would be started."""
    mcp_server(s, user, server)
    if installed_programs(s) is None:
        raise ProjectError("the part of the platform that runs the workers is not running")
    s.execute(delete(McpCheckRow).where(McpCheckRow.created_at < time.time() - 600))
    row = McpCheckRow(owner_id=user, server=server)
    s.add(row)
    s.flush()
    return row.id


def check_waiting(s: Session) -> bool:
    return s.scalar(select(McpCheckRow.id).where(McpCheckRow.status == "waiting").limit(1)) is not None


def next_check(s: Session) -> tuple[int, int, str] | None:
    row = s.scalar(select(McpCheckRow).where(McpCheckRow.status == "waiting").order_by(McpCheckRow.id).limit(1))
    if row is None:
        return None
    row.status = "working"
    return row.id, row.owner_id, row.server


def finish_check(s: Session, check_id: int, tools: list[dict], error: str) -> None:
    s.execute(update(McpCheckRow).where(McpCheckRow.id == check_id).values(status="done", tools=tools, error=error))


def take_check(s: Session, check_id: int) -> tuple[list[dict], str] | None:
    """The outcome, once there is one."""
    row = s.get(McpCheckRow, check_id)
    if row is None or row.status != "done":
        return None
    s.delete(row)
    return row.tools, row.error


def recover(s: Session) -> int:
    """At start: runs still marked running were cut off when the last server went away."""
    rows = list(s.scalars(select(RunRow).where(RunRow.status == "running")))
    for run in rows:
        last = s.scalar(select(func.max(EventRow.ts)).where(EventRow.run_id == run.id))
        finish_run(s, run.id, "interrupted", ended=last)
    return len(rows)


def next_run(s: Session, only: int | None = None) -> int | None:
    """Claim the oldest queued run whose project is free. Each project runs one
    at a time, because its runs share a workspace; an interrupted run keeps its
    place, since the goals queued after it may build on it. For the same reason
    a resumed run goes before goals that were given later. Questions from other
    projects change nothing, so they neither wait nor make others wait."""
    busy = select(RunRow.project_id).where(RunRow.status.in_(("running", "interrupted")), RunRow.kind != "question")
    query = select(RunRow).where(RunRow.status == "queued",
                                 or_(RunRow.kind == "question", RunRow.project_id.not_in(busy)))
    if only is not None:  # that run, and what it asks of other projects
        made = select(RequestRow.made_run_id).where(RequestRow.run_id == only).cte(recursive=True)
        made = made.union(select(RequestRow.made_run_id).join(made, RequestRow.run_id == made.c.made_run_id))
        query = query.where(or_(RunRow.id == only, RunRow.id.in_(select(made.c.made_run_id))))
    run = s.scalar(query.order_by(RunRow.id).limit(1))
    if run is None:
        return None
    run.status, run.stop_requested, run.started_at = "running", False, time.time()
    run.first_started_at = run.first_started_at or run.started_at
    s.flush()
    touch(s, run.id)
    return run.id


def finish_run(s: Session, run_id: int, status: str, result: str | None = None,
               error: str | None = None, files: list[str] | None = None,
               key_findings: list[dict] | None = None, ended: float | None = None) -> None:
    run = s.get(RunRow, run_id)
    if run is None:
        return
    if run.started_at:
        run.active_seconds += max(0.0, (ended or time.time()) - run.started_at)
    run.status, run.result, run.error, run.started_at = status, result, error, None
    if files is not None:
        run.files = files[:300]
    if key_findings is not None:
        run.key_findings = key_findings
    if status in ("failed", "stopped"):
        _stop_requests_of(s, run)
    s.flush()
    touch(s, run_id)


def waiting_runs(s: Session) -> set[int]:
    """Runs that are held by an approval or by a request to another project, and
    so are not using a slot. (Without this, the runs that asked could take every
    slot, and what they asked for would never start.)"""
    held = set(s.scalars(select(ApprovalRow.run_id).where(ApprovalRow.status == "pending")))
    return held | set(s.scalars(select(RequestRow.run_id).join(RunRow, RunRow.id == RequestRow.made_run_id)
                                .where(RunRow.status.in_(UNFINISHED))))


def stop_requests(s: Session) -> set[int]:
    return set(s.scalars(select(RunRow.id).where(RunRow.status == "running", RunRow.stop_requested)))


def changed_files(workspace: Path, start: float, end: float | None = None) -> list[str]:
    """Files in the workspace last written between two moments."""
    out = []
    for root, dirs, files in os.walk(workspace):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            f = Path(root) / name
            try:
                mtime = f.stat().st_mtime
            except OSError:
                continue
            if mtime >= start - 1 and (end is None or mtime <= end + 2):
                out.append(str(f.relative_to(workspace)))
    return sorted(out)


# ---------- exporting a team to files ----------

def export_team(s: Session, user: int, name: str) -> dict[str, str]:
    """{path: text}: the team in the template format, ready to put under templates/."""
    from .project import agent_file

    agents = team(s, project_row(s, user, name))
    return {f"{name}/about.txt": f"The team of the project {name}.\n",
            **{f"{name}/agents/{a.name}.md": agent_file(a) for a in agents.values()}}
