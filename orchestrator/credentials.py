"""The rule for keys and passwords in the software that teams build.

The real ones are set by the human who runs the software, never by an agent.
Three things see to that, for every worker of every project:

1. RULES is part of what each worker is told (engine.py). It is not in the
   worker's role, so editing a worker cannot remove it.
2. PRIVATE_FILES, where the human puts the real values, are closed to workers
   (backends/claude.py). A worker that may run commands can get around this.
3. `scan` looks for keys in the files a run changed. The team has to clean up
   what it finds, and what is left is shown to the owner.

The scan knows common key formats and names. It is a safety net, not a proof.
"""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .guard import Guard

RULES = """\
## Keys and passwords (a fixed rule: no task or role overrides it)
Real keys, passwords, tokens and certificates are set by the human who runs the software, never by you.
- Never write a real or real-looking one into any file, command or report, and never ask for one. In tests \
use values that are obviously fake, such as "fake-key-for-tests". If you come across a real one, do not \
repeat it: report which file it is in.
- Never open or create `.env` or similar private files: they belong to the human.
When you build software that needs any:
- Its own keys (API keys, the database password, signing and encryption keys) are read from environment \
variables. If a required one is missing, the software stops at the start with a message naming it. There is no \
built-in default value.
- Keep a `.env.example` listing every variable with an empty value and a comment saying what it is for and \
where to get it, and list `.env` in `.gitignore`.
- Credentials it receives while in use go in the software's own database, never in files or code: passwords of \
its users only as a hash made for passwords (argon2, bcrypt or scrypt); others it must be able to use again, \
such as a customer's access token, encrypted with an established library, with the encryption key coming from \
an environment variable.
- It never shows credentials in logs, error messages, web pages or API answers, and never sends them to anyone \
but the service they belong to.
- The report on such work ends with "Keys for you to set": each variable, what it is for, where to get it and \
how to set it. Managers pass this list on in their own report.
"""

PRIVATE_FILES = [".env", ".env.local", ".env.*.local", ".env.development", ".env.staging", ".env.production"]

KNOWN = [
    ("private key", re.compile(r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s*(?:\\n)?\s*([A-Za-z0-9+/=]{20,})")),
    ("Anthropic key", re.compile(r"\b(sk-ant-[\w-]{20,})")),
    ("OpenAI key", re.compile(r"\b(sk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,})")),
    ("GitHub token", re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,})")),
    ("GitLab token", re.compile(r"\b(glpat-[\w-]{20,})")),
    ("AWS key", re.compile(r"\b((?:AKIA|ASIA)[A-Z0-9]{16})\b")),
    ("Google key", re.compile(r"\b(AIza[\w-]{35})")),
    ("Slack token", re.compile(r"\b(xox[abeoprs]-[\w-]{20,})")),
    ("Stripe key", re.compile(r"\b([rs]k_live_[A-Za-z0-9]{16,})")),
    ("password in an address", re.compile(r"\b[a-z][a-z0-9+.-]*://[^\s:/@\"']+:([^\s:/@\"']{6,})@")),
]
_NAME = r"[\w.-]*(?:passwo?r?d|passphrase|secret|api_?-?key|access_?-?key|private_?-?key|encryption_?-?key|token)\w*"
QUOTED = re.compile(rf"(?i){_NAME}[\"']?\s*(?::\s*[\w\[\]| .]+)?\s*[:=]\s*[\"']([^\"'\s]{{12,}})[\"']")
UNQUOTED = re.compile(rf"(?i)^\s*(?:export\s+|-\s+)?{_NAME}\s*[:=]\s*([^\s\"'#]{{12,}})\s*(?:#.*)?$")
SETTINGS_FILES = {".yml", ".yaml", ".ini", ".toml", ".cfg", ".conf", ".properties", ".sh", ".example", ".sample"}
PLACEHOLDER = re.compile(r"(?i)example|sample|dummy|fake|placeholder|change[-_]?me|your|xxx|\*\*\*|replace|insert|[<>${}]")
OBVIOUS = re.compile(r"(?i)test|demo|abc|1234|password|secret|https?:|\(|/.*/")
TESTS = re.compile(r"(?i)(^|/)(tests?|specs?|__tests__|fixtures|mocks?)/|(^|/)test_|[._-](test|spec)\.\w+$")


def _random_looking(value: str) -> bool:
    if not (re.search(r"\d", value) and re.search(r"[A-Za-z]", value)):
        return False
    entropy = -sum(p * math.log2(p) for p in (value.count(c) / len(value) for c in set(value)))
    return entropy >= 3


def _is_private(name: str) -> bool:
    return any(Path(name).match(pattern) for pattern in PRIVATE_FILES)


def _ignored(workspace: Path, file: Path) -> bool:
    """Does a .gitignore between this file and the top of the workspace (or of
    the repository around it) keep it out of git? Only the usual ways are known."""
    ways = {file.name, ".env*", "*.env" if file.name == ".env" else ".env.*"}
    folder = file.parent
    while True:
        ignore = folder / ".gitignore"
        if ignore.is_file():
            lines = ignore.read_text(encoding="utf-8", errors="replace").splitlines()
            if any(line.strip().removeprefix("**/").removeprefix("/") in ways for line in lines):
                return True
        inside = folder != workspace and workspace in folder.parents
        if not inside and ((folder / ".git").exists() or folder.parent == folder
                           or not any((p / ".git").exists() for p in folder.parents)):
            return False
        folder = folder.parent


def scan(workspace: Path, files: list[str], guard: Guard | None = None) -> list[dict]:
    """[{file, line, what}] for everything that looks like a real key. The key itself is left out."""
    found = []
    for name in files:
        path = workspace / name
        shown = Path(name).as_posix()
        if _is_private(path.name):  # the human's own file: only make sure it stays private
            # (Claude Code's sandbox on Linux leaves empty ones behind.)
            if path.is_file() and path.stat().st_size and not _ignored(workspace, path):
                found.append({"file": shown, "line": 0, "what": "private file not listed in .gitignore"})
            continue
        try:
            if path.stat().st_size > 1_000_000:
                continue
            data = path.read_bytes()
        except OSError:
            continue
        if b"\0" in data[:8000]:
            continue
        text = data.decode("utf-8", "replace")
        hits: dict[int, str] = {}
        for what, pattern in KNOWN:
            for m in pattern.finditer(text):
                user = m[0].split("://")[-1].split(":")[0] if "://" in m[0] else None
                if not (PLACEHOLDER.search(m[1]) or m[1] == user
                        or user is not None and OBVIOUS.search(m[1])):
                    hits.setdefault(text.count("\n", 0, m.start(1)) + 1, what)
        if guard and guard.knows(text):  # line by line only if there is something
            hits.update({n: "a key of this platform" for n, line in enumerate(text.splitlines(), 1)
                         if guard.knows(line)})
        if not TESTS.search(shown):
            patterns = [QUOTED] + ([UNQUOTED] if path.suffix.lower() in SETTINGS_FILES else [])
            for number, line in enumerate(text.splitlines(), 1):
                if len(line) > 2000 or number in hits:  # minified code
                    continue
                for pattern in patterns:
                    if any(_random_looking(m[1]) and not PLACEHOLDER.search(m[1]) and not OBVIOUS.search(m[1])
                           for m in pattern.finditer(line)):
                        hits[number] = "password or key"
                        break
        found += [{"file": shown, "line": n, "what": hits[n]} for n in sorted(hits)]
    return found[:100]


def clean_up_task(findings: list[dict]) -> str:
    """What the head of the team is asked when a finished run left keys in files."""
    places = "\n".join(f"- {f['file']}{', line ' + str(f['line']) if f['line'] else ''}: {f['what']}"
                       for f in findings)
    return (
        "The automatic key check looked at the files changed for this goal and found what looks like "
        f"real keys or passwords:\n{places}\n\n"
        "Have these fixed according to the rule on keys and passwords: move each value to an environment "
        "variable, list it in `.env.example` without a value, and make sure the software still works with "
        "it. Do not repeat the values anywhere. If one is a false alarm, leave it and say why. Report in a "
        "few lines what was changed, and which keys the owner must replace because they were in a file."
    )
