"""The backends a worker's turn can be handed to, and how to choose one.

To add another platform: copy codex.py or opencode.py to a new module, give
it LABEL, MODELS, NOTE, OWN_ENV, find() and run(), and add it to BACKENDS below.
Nothing else in the platform needs to change.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import TYPE_CHECKING

from . import claude, codex, opencode
from .base import AgentResult, BackendError, Cancelled

if TYPE_CHECKING:
    from ..gateway import Pass

BACKENDS = {"claude": claude, "codex": codex, "opencode": opencode}
DEFAULT = "claude"


def describe() -> list[dict]:
    """For the UI: every backend and whether its program is installed here."""
    return [
        {"name": name, "label": b.LABEL, "installed": b.find() is not None,
         "models": b.MODELS, "note": b.NOTE}
        for name, b in BACKENDS.items()
    ]


def pick_model(backend: str, worker_model: str | None, default_model: str | None) -> str | None:
    """The model to ask for: the worker's own, else the project default, else
    whatever the program itself defaults to (None).

    Model names belong to one backend. A worker written for Claude (`sonnet`)
    that is switched to another backend falls back to the default instead of
    passing a name that program does not know.
    """
    if worker_model and backend != "claude" and worker_model in claude.MODELS:
        worker_model = None
    return worker_model or default_model or None


def run_agent(backend: str, prompt: str, *, cwd: Path, tools: str, allow: list[str], access: Pass,
              model: str | None, schema: dict | None, resume: str | None,
              cancel: threading.Event) -> AgentResult:
    if backend not in BACKENDS:
        raise BackendError(f"unknown backend {backend!r} (known: {', '.join(BACKENDS)})")
    return BACKENDS[backend].run(prompt, cwd=cwd, tools=tools, allow=allow, access=access,
                                 model=model, schema=schema, resume=resume, cancel=cancel)
