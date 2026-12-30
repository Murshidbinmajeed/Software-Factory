"""What a team is: workers, the org chart, and the rules they must follow.

Nothing here touches the database (that is store.py). This module knows the
worker file format, which is used for the shipped templates and for exporting
a team:

    ---
    title: Software Engineer
    description: Writes and changes code.      (what managers see)
    reports_to: tech_lead                      (empty for the head)
    backend: codex                             (optional: which agent program runs it)
    model: sonnet
    tools: Read,Write,Edit,Glob,Grep           (built-in tools it gets)
    allow: Bash(python *)                      (optional permission rules)
    mcp: github, browser                       (optional: MCP servers it may use, by name)
    skills: code-review                        (optional: skills it is given, by name)
    folder: backend                            (optional: it and everyone below it write only there)
    approval: yes                              (owner must approve its results)
    ---
    The body is the worker's role: how it should think and work.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field, replace
from pathlib import Path
from typing import TYPE_CHECKING

from .backends import BACKENDS, DEFAULT as DEFAULT_BACKEND
from .config import TEAMS, TEMPLATES

if TYPE_CHECKING:
    from .mcp import McpServer
    from .skills import Skill


class ProjectError(ValueError):
    """The request cannot be done; the message says why, for the user to read."""


@dataclass
class Agent:
    name: str
    title: str
    description: str
    role: str
    reports_to: str | None
    model: str | None
    tools: str
    allow: list[str]
    approval: bool = False  # pause for the owner's sign-off on its results
    backend: str | None = None  # agent program that runs it; None = the project's default
    mcp: list[str] = field(default_factory=list)  # names of the MCP servers it may use
    skills: list[str] = field(default_factory=list)  # names of the skills it is given
    folder: str = ""  # a team's own folder in the workspace, for this worker and everyone below
    reports: list["Agent"] = field(default_factory=list)


@dataclass
class Project:
    name: str
    agents: dict[str, Agent]
    head: Agent  # the one worker that reports to nobody
    workspace: Path  # where the work lives; shared by all workers and runs
    budget_usd: float  # stop a run that has cost this much (0 = no limit)
    max_calls: int  # stop a run after this many agent calls
    backend: str  # agent program for workers that do not name one
    model: str  # model for workers that do not name one (blank = the program's default)
    mcp: dict[str, McpServer] = field(default_factory=dict)  # the servers its workers use
    skills: dict[str, Skill] = field(default_factory=dict)  # the skills its workers have
    links: dict[str, str] = field(default_factory=dict)  # projects it may ask, and what for

    def folder_of(self, agent: Agent) -> str:
        """The folder this worker keeps to: its own, or that of the nearest manager with one."""
        while not agent.folder and agent.reports_to:
            agent = self.agents[agent.reports_to]
        return agent.folder


# ---------- names ----------

NAME_RE = re.compile(r"[a-z][a-z0-9_-]{0,39}")


def check_name(name: str) -> str:
    """Project and worker names become file and folder names, so keep them plain."""
    if not NAME_RE.fullmatch(name or ""):
        raise ProjectError(
            f"bad name {name!r}: use lowercase letters, digits, '-' and '_', starting with a letter"
        )
    return name


SHARED = "docs"  # the folder every team may write in


def check_folder(value: str) -> str:
    """A team's folder: a plain path inside the workspace, such as "backend" or "services/api"."""
    folder = value.strip().replace("\\", "/").strip("/")
    if folder and not all(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", part) for part in folder.split("/")):
        raise ProjectError(f"bad team folder {value!r}: use a path inside the workspace, such as backend or services/api")
    return folder


# ---------- worker files ----------

def parse_agent(path: Path) -> Agent:
    text = path.read_text(encoding="utf-8")
    parts = text.split("---", 2)
    if len(parts) < 3 or parts[0].strip():
        raise ProjectError(f"{path.name}: must start with a '---' header block")

    header: dict[str, str] = {}
    for line in parts[1].splitlines():
        if not line.strip():
            continue
        key, sep, value = line.partition(":")
        if not sep:
            raise ProjectError(f"{path.name}: bad header line {line!r}")
        header[key.strip()] = value.strip()

    name = path.stem
    return Agent(
        name=name,
        title=header.get("title") or name,
        description=header.get("description") or "",
        role=parts[2].strip(),
        reports_to=header.get("reports_to") or None,
        model=header.get("model") or None,
        tools=header.get("tools", "").replace(" ", ""),
        allow=[r.strip() for r in header.get("allow", "").split(",") if r.strip()],
        approval=header.get("approval", "").lower() in ("yes", "true"),
        backend=header.get("backend") or None,
        mcp=_names(header.get("mcp")),
        skills=_names(header.get("skills")),
        folder=check_folder(header.get("folder", "")),
    )


def _names(value: str | list | None) -> list[str]:
    parts = value if isinstance(value, list) else (value or "").split(",")
    return list(dict.fromkeys(p.strip() for p in parts if p.strip()))


def _check_backend(name: str) -> str:
    if name and name not in BACKENDS:
        raise ProjectError(f"unknown backend {name!r} (known: {', '.join(BACKENDS)})")
    return name


def agent_from_fields(name: str, fields: dict) -> Agent:
    """Build a worker from form fields, refusing anything invalid."""
    check_name(name)

    def one_line(key: str) -> str:
        return " ".join(str(fields.get(key) or "").split())

    reports_to = one_line("reports_to")
    if reports_to:
        check_name(reports_to)
        if reports_to == name:
            raise ProjectError("a worker cannot report to itself")
    if not one_line("title"):
        raise ProjectError("the worker needs a title")

    allow = fields.get("allow") or ""
    if isinstance(allow, list):
        allow = ", ".join(allow)
    return Agent(
        name=name,
        title=one_line("title"),
        description=one_line("description"),
        role=str(fields.get("role") or "").strip(),
        reports_to=reports_to or None,
        model=one_line("model") or None,
        tools=one_line("tools").replace(" ", ""),
        allow=[r.strip() for r in " ".join(str(allow).split()).split(",") if r.strip()],
        approval=bool(fields.get("approval")),
        backend=_check_backend(one_line("backend")) or None,
        mcp=_names(fields.get("mcp")),
        skills=_names(fields.get("skills")),
        folder=check_folder(one_line("folder")),
    )


def agent_file(a: Agent) -> str:
    """The worker as file text, the opposite of parse_agent."""
    header = "\n".join(
        f"{key}: {value}".rstrip()
        for key, value in [
            ("title", a.title),
            ("description", a.description),
            ("reports_to", a.reports_to or ""),
            ("backend", a.backend or ""),
            ("model", a.model or ""),
            ("tools", a.tools),
            ("allow", ", ".join(a.allow)),
            ("mcp", ", ".join(a.mcp)),
            ("skills", ", ".join(a.skills)),
            ("folder", a.folder),
            ("approval", "yes" if a.approval else ""),
        ]
    )
    return f"---\n{header}\n---\n{a.role}\n"


def agent_dict(a: Agent) -> dict:
    return {k: v for k, v in asdict(a).items() if k != "reports"}


def agents_in(folder: Path) -> dict[str, Agent]:
    return {a.name: a for a in map(parse_agent, sorted(folder.glob("*.md")))}


def clean_settings(fields: dict) -> dict:
    """Check project settings and fill in defaults."""
    workspace = str(fields.get("workspace") or "").strip()
    if workspace and not (Path(workspace).is_absolute() and Path(workspace).is_dir()):
        raise ProjectError("the workspace must be the full path of a folder that exists")
    try:
        budget = float(fields.get("budget_usd") or 0)
        max_calls = int(fields.get("max_calls") or 60)
    except (TypeError, ValueError):
        raise ProjectError("budget and call limit must be numbers") from None
    if not 0 <= budget < float("inf") or not 1 <= max_calls <= 500:
        raise ProjectError("budget cannot be negative, and the call limit must be 1 to 500")
    return {
        "workspace": workspace, "budget_usd": budget, "max_calls": max_calls,
        "backend": _check_backend(str(fields.get("backend") or "").strip()) or DEFAULT_BACKEND,
        "model": " ".join(str(fields.get("model") or "").split()),
    }


def find_head(agents: dict[str, Agent]) -> Agent:
    """Link managers to their reports and return the head, or say why the team cannot run."""
    if not agents:
        raise ProjectError("the project has no workers yet")
    heads = []
    for agent in agents.values():
        if agent.reports_to is None:
            heads.append(agent)
        elif agent.reports_to not in agents:
            raise ProjectError(f"{agent.name} reports to unknown worker {agent.reports_to!r}")
        else:
            agents[agent.reports_to].reports.append(agent)
    if len(heads) != 1:
        names = ", ".join(a.name for a in heads) or "none"
        raise ProjectError(f"exactly one worker must report to nobody (found: {names})")

    # Everyone must be reachable from the head, otherwise there is a loop
    # such as a -> b -> a that no assignment could ever reach.
    seen: set[str] = set()
    stack = [heads[0]]
    while stack:
        agent = stack.pop()
        seen.add(agent.name)
        stack.extend(agent.reports)
    unreachable = sorted(set(agents) - seen)
    if unreachable:
        raise ProjectError(f"reporting loop among: {', '.join(unreachable)}")
    return heads[0]


def org_chart(project: Project) -> str:
    lines: list[str] = []

    def walk(agent: Agent, depth: int) -> None:
        tools = ",".join(filter(None, [agent.tools, *(f"mcp:{m}" for m in agent.mcp)])) or "no tools"
        gate = ("  (needs approval)" if agent.approval else "") + (f"  in {agent.folder}/" if agent.folder else "")
        via = agent.backend or project.backend
        lines.append(f"{'    ' * depth}{agent.name}  ({agent.title})  [{tools}]  via {via}{gate}")
        for report in agent.reports:
            walk(report, depth + 1)

    walk(project.head, 0)
    return "\n".join(lines)


# ---------- ready-made projects and teams ----------

def _shipped(root: Path) -> list[dict]:
    if not root.is_dir():
        return []
    out = []
    for d in sorted(p for p in root.iterdir() if (p / "agents").is_dir()):
        about = d / "about.txt"
        out.append({
            "name": d.name,
            "about": about.read_text(encoding="utf-8").strip() if about.exists() else "",
        })
    return out


def _shipped_agents(root: Path, name: str, what: str) -> dict[str, Agent]:
    folder = root / check_name(name) / "agents"
    if not folder.is_dir():
        raise ProjectError(f"unknown {what} {name!r}")
    return agents_in(folder)


def list_templates() -> list[dict]:
    """Ready-made projects under templates/, each a folder with worker files."""
    return _shipped(TEMPLATES)


def template_agents(name: str) -> dict[str, Agent]:
    """The workers of a template. A teams.txt in it names teams (from teams/)
    that are part of it; their leads report to the template's head."""
    agents = _shipped_agents(TEMPLATES, name, "template")
    extra = TEMPLATES / name / "teams.txt"
    if extra.exists():
        head = team_head(agents)
        for team in extra.read_text(encoding="utf-8").split():
            agents |= place_team(team_agents(team), agents, head.name)
    return agents


def list_teams() -> list[dict]:
    """Ready-made specialised teams under teams/, in the same format."""
    return _shipped(TEAMS)


def team_agents(name: str) -> dict[str, Agent]:
    return _shipped_agents(TEAMS, name, "team")


def team_head(agents: dict[str, Agent]) -> Agent:
    heads = [a for a in agents.values() if not a.reports_to]
    if len(heads) != 1:
        raise ProjectError("a team must have exactly one lead")
    return heads[0]


def place_team(agents: dict[str, Agent], taken: Iterable[str], under: str | None) -> dict[str, Agent]:
    """A copy of a team for a project that has the workers `taken`: names that
    are in use get a number, and the lead reports to `under`."""
    names: dict[str, str] = {}
    for old in agents:
        new, n = old, 1
        while new in taken or new in names.values():
            n += 1
            new = f"{old[:36]}_{n}"
        names[old] = new
    return {names[a.name]: replace(a, name=names[a.name], reports=[],
                                   reports_to=names[a.reports_to] if a.reports_to else under)
            for a in agents.values()}
