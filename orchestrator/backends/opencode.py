"""opencode backend. Through opencode a worker can use many model providers
(OpenAI, Google, Groq, local models, ...), whichever opencode is signed in to.

STATUS: the command and the event format below were checked against opencode
1.19 on this machine, but no complete worker turn has been run through it:
the only account available here was too rate-limited to finish one.

One worker turn is one headless call:

    opencode run --format json --agent <build|plan> -m <provider/model> [-s <session>] "<prompt>"

`--format json` prints one JSON event per line. We read the session id (on
every event), the final message (the last real `text` event), the cost
(`step_finish` events) and errors.

opencode has no per-tool switches and no structured-output option, so:
- a worker's tool list is reduced to opencode's two built-in agents: `build`
  (may change files and run commands) if it has Write, Edit or Bash,
  otherwise `plan` (read-only). The worker's `allow` rules are not enforced.
- the answer format is requested in the prompt and parsed from the reply,
  with one reminder if the reply is not valid JSON.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
from pathlib import Path

from .base import (AgentResult, BackendError, needs_write, parse_json_answer,
                   run_process, schema_instructions)

LABEL = "opencode"
MODELS: list[str] = []  # written as provider/model; `opencode models` lists them
NOTE = ("Partly tested adapter. Tools become opencode's build (can change things) or plan "
        "(read-only) agent; allowed-command rules are not enforced. Model is written as "
        "provider/model. A provider key that is in an environment variable must be named in "
        "ORCHESTRATOR_PASS_ENV.")


def find() -> str | None:
    exe = shutil.which("opencode")
    if exe and exe.lower().endswith((".cmd", ".ps1", ".bat")):
        # The npm launcher is a script that cannot pass a multi-line prompt
        # through. The real program sits next to it.
        real = Path(exe).parent / "node_modules" / "opencode-ai" / "bin" / "opencode.exe"
        if real.exists():
            return str(real)
    return exe


OWN_ENV = ("OPENCODE_*",)


def _mcp_env(servers: list) -> dict[str, str]:
    """opencode reads extra settings from this variable, on top of its own files."""
    if not servers:
        return {}
    return {"OPENCODE_CONFIG_CONTENT": json.dumps({"mcp": {
        m.name: {"type": "remote", "url": m.url, "headers": m.headers, "oauth": False,
                 "enabled": True, "timeout": 620_000}
        for m in servers}})}


def _turn(exe: str, prompt: str, cwd: Path, tools: str, access, model: str | None,
          session: str | None, timeout_s: int, cancel: threading.Event) -> tuple[str, str, float, int]:
    cmd = [exe, "run", "--format", "json", "--agent", "build" if needs_write(tools) else "plan"]
    if model:
        cmd += ["-m", model]
    if session:
        cmd += ["-s", session]
    cmd.append(prompt)

    code, out, err = run_process(cmd, stdin_text=None, cwd=cwd, timeout_s=timeout_s,
                                 cancel=cancel, env=_mcp_env(access.servers), own_env=OWN_ENV)
    text, cost, steps, problem = "", 0.0, 0, ""
    for line in out.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        session = event.get("sessionID", session)
        part = event.get("part") or {}
        if event.get("type") == "text" and not part.get("synthetic"):
            text = part.get("text", "")
        elif event.get("type") == "step_finish":
            cost += float(part.get("cost") or 0)
            steps += 1
        elif event.get("type") == "error":
            data = (event.get("error") or {}).get("data") or {}
            problem = str(data.get("message") or event.get("error"))[:1000]

    if not text:
        raise BackendError(
            f"opencode gave no answer (exit code {code}): {problem or (err or out).strip()[-1500:]}"
        )
    return text, session or "", cost, steps


def run(prompt: str, *, cwd: Path, tools: str, allow: list[str], access, model: str | None,
        schema: dict | None, resume: str | None, cancel: threading.Event,
        timeout_s: int = 900) -> AgentResult:
    exe = find()
    if exe is None:
        raise BackendError("the 'opencode' program is not installed (not on PATH)")

    started = time.time()
    if schema:
        prompt += schema_instructions(schema)
    text, session, cost, steps = _turn(exe, prompt, cwd, tools, access, model, resume, timeout_s, cancel)

    structured = parse_json_answer(text) if schema else None
    if schema and structured is None:  # remind once, in the same conversation
        reminder = ("Your last message was not a single valid JSON object. Send your answer "
                    "again as only the JSON object described under 'Answer format'.")
        text, session, more, extra = _turn(exe, reminder, cwd, tools, access, model, session, timeout_s, cancel)
        cost, steps = cost + more, steps + extra
        structured = parse_json_answer(text)
        if structured is None:
            raise BackendError(f"opencode gave no structured answer: {text[:500]!r}")

    return AgentResult(text=text, structured=structured, session_id=session,
                       cost_usd=cost, turns=steps, duration_s=time.time() - started)
