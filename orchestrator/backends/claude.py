"""Claude Code backend.

One worker turn is one headless call:

    claude -p --output-format json   (prompt is sent on stdin)

`-p` (print mode) runs one prompt to completion and exits, with no
interactive UI. `--output-format json` makes it print a single JSON object
that holds the answer plus metadata (cost, turns, session id).

This is the only backend that enforces a worker's exact tool list and its
`allow` rules.
"""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import threading
from pathlib import Path

from ..credentials import PRIVATE_FILES
from .base import AgentResult, BackendError, run_process

LABEL = "Claude Code"
MODELS = ["haiku", "sonnet", "opus", "fable"]
NOTE = "Enforces each worker's exact tools and allowed commands. Reports cost."


def find() -> str | None:
    return shutil.which("claude")


# Its own login, if that is in the environment, and where to find its settings.
OWN_ENV = ("ANTHROPIC_*", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_GIT_BASH_PATH",
           "CLAUDE_CODE_USE_*")


def _private_file(content: dict) -> str:
    """A temporary file only this user can read. (On the command line, the
    worker's pass would show up in the process list.)"""
    fd, path = tempfile.mkstemp(suffix=".json", prefix="orchestrator-")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(content, f)
    return path


def run(prompt: str, *, cwd: Path, tools: str, allow: list[str], access, model: str | None,
        schema: dict | None, resume: str | None, cancel: threading.Event,
        timeout_s: int = 900) -> AgentResult:
    exe = find()
    if exe is None:
        raise BackendError("the 'claude' program is not installed (not on PATH)")

    cmd = [
        exe,
        "-p",
        "--output-format", "json",
        # Which built-in tools exist for this call. "" means none.
        "--tools", tools,
        # Only the MCP servers given to this worker, not the ones configured
        # for interactive use.
        "--strict-mcp-config",
        # Nobody is there to answer a permission prompt, so deny instead of
        # hanging.
        "--permission-prompts", "none",
        # The files where the human keeps real keys are off limits. ("Edit" also
        # covers writing, and both cover simple commands such as `cat`.)
        "--disallowedTools", *(f"{what}(**/{name})" for what in ("Read", "Edit") for name in PRIVATE_FILES),
    ]
    allow = allow + [f"mcp__{m.name}__*" for m in access.servers]  # all tools of its servers
    if {"Write", "Edit", "NotebookEdit"} & set(tools.split(",")):
        # Writing in the workspace needs no question. This must be said as a rule:
        # with ..._ENV_SCRUB (below) Claude Code ignores --permission-mode acceptEdits.
        allow.append("Edit(./**)")  # covers all tools that write files
    if allow:  # permission rules for tools that would otherwise ask first
        cmd += ["--allowedTools", *allow]
    if model:
        cmd += ["--model", model]
    if schema:  # the final answer is validated against it and returned as an object
        cmd += ["--json-schema", json.dumps(schema)]
    if resume:  # continue an earlier conversation
        cmd += ["--resume", resume]

    env = {
        # Keep its own login away from the commands it runs.
        "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB": "1",
        "MCP_TIMEOUT": "90000",  # starting a server with npx can mean downloading it first
        "CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS": "0",  # wait for slow tools
    }
    files = [_private_file({"hooks": {"PreToolUse": [{"matcher": "*", "hooks": [{
        # Ask the gateway before every tool use, so that no key leaves in a web
        # request, a command or a file. If it cannot be asked: refuse.
        "type": "http", "url": access.check_url, "headers": access.headers,
        "timeout": 30, "onFailure": "block"}]}]}})]
    try:
        cmd += ["--settings", files[0]]
        if access.servers:
            files.append(_private_file({"mcpServers": {
                m.name: {"type": "http", "url": m.url, "headers": m.headers, "timeout": 620_000}
                for m in access.servers}}))
            cmd += ["--mcp-config", files[1]]
        code, out, err = run_process(cmd, stdin_text=prompt, cwd=cwd, timeout_s=timeout_s,
                                     cancel=cancel, env=env, own_env=OWN_ENV)
    finally:
        for path in files:
            os.unlink(path)
    if code != 0:
        try:  # it mostly still says in its JSON what is wrong, e.g. that there is no login
            said = json.loads(out).get("result")
        except (json.JSONDecodeError, AttributeError):
            said = None
        raise BackendError(f"claude exited with code {code}: {said or (err or out).strip()[-2000:]}")
    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        raise BackendError(f"claude did not print JSON: {out[:500]!r}") from None

    if data.get("is_error"):
        raise BackendError(f"claude reported an error: {data.get('result')}")
    if schema and not isinstance(data.get("structured_output"), dict):
        raise BackendError(f"claude gave no structured answer: {data.get('result')!r}")

    return AgentResult(
        text=data.get("result") or "",
        structured=data.get("structured_output"),
        session_id=data.get("session_id", ""),
        cost_usd=float(data.get("total_cost_usd") or 0.0),
        turns=int(data.get("num_turns") or 0),
        duration_s=(data.get("duration_ms") or 0) / 1000,
    )
