"""Skills: ready-made know-how for workers, such as "how we write tests here".

A skill is a text of instructions with a name and a one-line description. It
is kept once, for all your projects, and given to single workers by name. A
worker is told its skills at the start of its conversation (engine.py), so
they work with every agent program.

Skills are imported from the SKILL.md format of Claude Code:

    ---
    name: code-review
    description: How to review a change. Use before reporting work as done.
    ---
    The body: the instructions themselves, in Markdown.

Only that file is taken. Scripts and other files that lie next to it are not:
workers get the text, not a folder.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from .project import NAME_RE, ProjectError, check_name

FILE = "SKILL.md"
MAX_BODY = 60_000  # characters; it is sent to the agent program with the worker's first task
MAX_FOUND = 200
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv"}


@dataclass
class Skill:
    name: str
    description: str
    body: str


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] == '"':
        return re.sub(r'\\(["\\])', r"\1", value[1:-1])  # \" and \\ inside double quotes
    if len(value) >= 2 and value[0] == value[-1] == "'":
        return value[1:-1].replace("''", "'")
    return value


def _header(block: str) -> dict[str, str]:
    """The `key: value` lines of a header. A value may go on over indented lines."""
    out: dict[str, str] = {}
    key = None
    for line in block.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        found = re.match(r"([A-Za-z][\w-]*):(?:\s+(.*))?$", line)
        if found and not line[0].isspace():
            key, value = found.group(1), (found.group(2) or "").strip()
            out[key] = "" if re.fullmatch(r"[>|][+-]?", value) else _unquote(value)
        elif key and line[0].isspace():
            out[key] = f"{out[key]} {line.strip()}".strip()
    return out


def as_name(text: str) -> str:
    """The nearest name the platform accepts: "Code Review" -> "code-review"."""
    name = re.sub(r"[^a-z0-9_-]+", "-", text.strip().lower()).strip("-_")
    return re.sub(r"^[^a-z]+", "", name)[:40].rstrip("-_")


def parse(text: str, fallback_name: str = "") -> dict:
    """What a SKILL.md says: {name, description, body}. Without a header, all of it is the body."""
    text = text.lstrip("\ufeff")
    header: dict[str, str] = {}
    body = text
    if text.lstrip().startswith("---"):
        parts = text.lstrip().split("---", 2)
        if len(parts) == 3:
            header, body = _header(parts[1]), parts[2]
    return {"name": as_name(header.get("name") or fallback_name),
            "description": " ".join(header.get("description", "").split()),
            "body": body.strip()}


def from_fields(name: str, fields: dict) -> Skill:
    """Build a skill from form fields, refusing anything invalid."""
    check_name(name)
    body = str(fields.get("body") or "").strip()
    if not body:
        raise ProjectError("the skill needs instructions")
    if len(body) > MAX_BODY:
        raise ProjectError(f"the instructions are too long ({len(body):,} characters; at most {MAX_BODY:,}): "
                           "every worker with this skill is sent all of it")
    return Skill(name=name, description=" ".join(str(fields.get("description") or "").split()), body=body)


def _others(folder: Path) -> int:
    """How many files a skill's folder has besides SKILL.md. They are not imported."""
    count = 0
    for path in folder.rglob("*"):
        if path.is_file() and path.name != FILE and not SKIP_DIRS & set(path.relative_to(folder).parts):
            count += 1
            if count >= 99:
                break
    return count


def _skill_folders(root: Path, depth: int = 3) -> list[Path]:
    """The folder itself if it is a skill, else the skills up to `depth` folders below it.
    (Claude Code keeps synced skills three deep.) Hidden folders, such as its bin, are left out."""
    if (root / FILE).is_file():
        return [root]
    if depth == 0:
        return []
    out: list[Path] = []
    try:
        children = sorted(p for p in root.iterdir()
                          if p.is_dir() and p.name not in SKIP_DIRS and not p.name.startswith("."))
    except OSError:
        return out
    for child in children:
        out += _skill_folders(child, depth - 1)
        if len(out) >= MAX_FOUND:
            break
    return out[:MAX_FOUND]


def find(folder: str = "") -> list[dict]:
    """Skills on this computer that can be imported: those of Claude Code
    (~/.claude/skills), and those in `folder` if one is given."""
    roots = [Path.home() / ".claude" / "skills"]
    if folder.strip():
        given = Path(folder.strip()).expanduser()
        if not (given.is_absolute() and given.is_dir()):
            raise ProjectError("give the full path of a folder that exists")
        roots.insert(0, given)
    out, seen = [], set()
    for root in roots:
        try:
            folders = _skill_folders(root) if root.is_dir() else []
        except OSError:
            folders = []
        for path in folders:
            where = path.resolve()
            if where in seen:
                continue
            seen.add(where)
            try:
                skill = parse((path / FILE).read_text(encoding="utf-8", errors="replace"), path.name)
            except OSError:
                continue
            problem = ""
            if not NAME_RE.fullmatch(skill["name"]):
                problem = "its name cannot be used: give it one when you import it"
            elif not skill["body"]:
                problem = "it has no instructions"
            elif len(skill["body"]) > MAX_BODY:
                problem = f"its instructions are too long (at most {MAX_BODY:,} characters)"
            out.append({**skill, "folder": str(path), "other_files": _others(path), "problem": problem})
    return out
