"""What every backend shares.

A backend is one coding-agent program the platform can hand a worker's turn
to: Claude Code, Codex, opencode. Each one is a module with a single function

    run(prompt, *, cwd, tools, allow, access, model, schema, resume, cancel) -> AgentResult

that runs the program once, headlessly, and returns the worker's answer. The
engine never knows which program did the thinking. `access` is
its Pass (../gateway.py): `access.servers` are the MCP servers it may use.
"""

from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from ..environment import clean_env


class BackendError(RuntimeError):
    """The agent program failed or returned something we could not use."""


@dataclass
class AgentResult:
    text: str  # the final answer as text
    structured: dict | None  # the answer as an object, when a schema was given
    session_id: str  # pass back as `resume` to continue this conversation
    cost_usd: float  # 0 when the program does not report a cost
    turns: int
    duration_s: float


class Cancelled(Exception):
    """The run was told to stop while the program was working."""


def run_process(cmd: list[str], *, stdin_text: str | None, cwd: Path, timeout_s: int,
                cancel: threading.Event, env: dict[str, str] | None = None,
                own_env: tuple[str, ...] = ()) -> tuple[int, str, str]:
    """Run a program to the end and return (exit code, stdout, stderr).

    It gets a clean environment (../environment.py) with the variables named
    in `own_env`, and `env` added. Stops it, and raises Cancelled, as soon as `cancel` is set.
    """
    proc = subprocess.Popen(
        cmd,
        cwd=cwd,
        env={**clean_env(own_env), **(env or {})},
        stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        start_new_session=sys.platform != "win32",  # its own group, so all of it can be stopped
    )
    deadline = time.monotonic() + timeout_s
    while True:
        try:
            out, err = proc.communicate(stdin_text, timeout=0.5)
            return proc.returncode, out, err
        except subprocess.TimeoutExpired:
            stdin_text = None  # already being delivered; must not be passed twice
        if cancel.is_set():
            _kill_tree(proc)
            raise Cancelled()
        if time.monotonic() > deadline:
            _kill_tree(proc)
            raise BackendError(f"{Path(cmd[0]).stem} timed out after {timeout_s}s")


def _kill_tree(proc: subprocess.Popen) -> None:
    """Agent programs start helpers of their own, so stop all of them."""
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    try:
        proc.communicate(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()


def needs_write(tools: str) -> bool:
    """Worker tools are named the Claude Code way. Other backends only get the
    coarse version: may this worker change things (write files, run commands)?"""
    return bool({"Write", "Edit", "Bash"} & set(tools.split(",")))


def schema_instructions(schema: dict) -> str:
    """For backends with no structured-output option: ask for JSON in the prompt."""
    return (
        "\n\n## Answer format\n"
        "Your final message must be one JSON object and nothing else: no prose "
        "before or after it and no code fence. It must match this JSON Schema:\n"
        + json.dumps(schema)
    )


def parse_json_answer(text: str) -> dict | None:
    """Find the JSON object in a model's final message, tolerating a code fence or stray prose."""
    candidates = [text.strip()]
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fenced:
        candidates.append(fenced.group(1))
    first, last = text.find("{"), text.rfind("}")
    if 0 <= first < last:
        candidates.append(text[first:last + 1])
    for candidate in candidates:
        try:
            data = json.loads(candidate)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict):
            return data
    return None
