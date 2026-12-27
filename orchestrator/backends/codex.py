"""OpenAI Codex backend.

STATUS: written from the Codex documentation and NOT yet run, because Codex
was not installed on the machine this was written on. If a flag has changed,
compare with `codex exec --help` and fix `run` below.

One worker turn is one headless call:

    codex exec --json --sandbox <mode> --output-schema <file> -     (prompt on stdin)
    codex exec ...flags... resume <session id> -                    (to continue)

`--json` makes stdout a stream of JSON lines (events). We read three things
from it: the session id (`thread.started`), the final message (the last
`item.completed` whose item is an `agent_message`), and errors.

Codex has no per-tool switches, so a worker's tool list is reduced to a
sandbox mode: read-only, or workspace-write if it has Write, Edit or Bash.
The worker's `allow` rules are not enforced. Codex reports tokens, not
dollars, so cost is recorded as 0.
"""

from __future__ import annotations

import json
import os
import shutil
import threading
import tempfile
import time
from pathlib import Path

from .base import AgentResult, BackendError, needs_write, parse_json_answer, run_process

LABEL = "OpenAI Codex"
MODELS: list[str] = []  # leave the model empty to use the one set in Codex's own config
NOTE = ("Untested adapter. Tools become a sandbox mode (read-only or workspace-write); "
        "allowed-command rules are not enforced. Does not report cost.")


def find() -> str | None:
    return shutil.which("codex")


OWN_ENV = ("OPENAI_*", "CODEX_*")
PASS = "ORCHESTRATOR_PASS"  # the variable Codex reads the worker's pass from


def _mcp_flags(servers: list) -> list[str]:
    """Settings in Codex's config format (TOML), given on the command line."""
    flags = []
    for m in servers:
        for key, value in {"url": json.dumps(m.url), "bearer_token_env_var": json.dumps(PASS),
                           "default_tools_approval_mode": '"approve"', "startup_timeout_sec": "90",
                           "tool_timeout_sec": "620"}.items():
            flags += ["-c", f"mcp_servers.{m.name}.{key}={value}"]
    return flags


def run(prompt: str, *, cwd: Path, tools: str, allow: list[str], access, model: str | None,
        schema: dict | None, resume: str | None, cancel: threading.Event,
        timeout_s: int = 900) -> AgentResult:
    exe = find()
    if exe is None:
        raise BackendError("the 'codex' program is not installed (not on PATH)")

    cmd = [
        exe, "exec",
        "--json",
        "--sandbox", "workspace-write" if needs_write(tools) else "read-only",
        "--skip-git-repo-check",  # workspaces are not always git repositories
        "--cd", str(cwd),
        *_mcp_flags(access.servers),
    ]
    if model:
        cmd += ["--model", model]

    schema_file = None
    if schema:
        fd, schema_file = tempfile.mkstemp(suffix=".json")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(schema, f)
        cmd += ["--output-schema", schema_file]
    # Flags go before `resume`; "-" means: read the prompt from stdin.
    cmd += ["resume", resume, "-"] if resume else ["-"]

    started = time.time()
    try:
        code, out, err = run_process(cmd, stdin_text=prompt, cwd=cwd, timeout_s=timeout_s,
                                     cancel=cancel, own_env=OWN_ENV,
                                     env={PASS: access.headers["Authorization"].removeprefix("Bearer ")})
    finally:
        if schema_file:
            os.unlink(schema_file)

    session, text, turns, problem = resume or "", "", 0, ""
    for line in out.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        kind = event.get("type", "")
        if kind == "thread.started":
            session = event.get("thread_id", session)
        elif kind == "item.completed" and event.get("item", {}).get("type") == "agent_message":
            text = event["item"].get("text", "")
        elif kind == "turn.completed":
            turns += 1
        elif kind in ("turn.failed", "error"):
            problem = json.dumps(event.get("error") or event.get("message") or event)[:1000]

    if code != 0 or (problem and not text):
        raise BackendError(f"codex failed (exit code {code}): {problem or (err or out).strip()[-1500:]}")

    structured = parse_json_answer(text) if schema else None
    if schema and structured is None:
        raise BackendError(f"codex gave no structured answer: {text[:500]!r}")
    return AgentResult(text=text, structured=structured, session_id=session,
                       cost_usd=0.0, turns=turns, duration_s=time.time() - started)
