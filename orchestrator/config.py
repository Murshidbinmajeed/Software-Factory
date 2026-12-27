"""Where things live. Each value can be changed with an environment variable."""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES = ROOT / "templates"  # ready-made projects, shipped with the platform
TEAMS = ROOT / "teams"  # ready-made specialised teams, to add to a project

# Everything the platform writes goes under HOME.
HOME = Path(os.environ.get("ORCHESTRATOR_HOME") or ROOT)
DATA = HOME / "data"
PROJECTS = HOME / "projects"  # default workspaces: projects/<folder>/workspace

DATABASE_URL = (os.environ.get("ORCHESTRATOR_DATABASE_URL")
                or f"sqlite:///{(DATA / 'orchestrator.db').as_posix()}")

# How many runs may work at the same time, over all projects.
MAX_PARALLEL_RUNS = int(os.environ.get("ORCHESTRATOR_MAX_PARALLEL_RUNS") or 2)

# The address is deliberately not a normal setting: there is no login yet, and
# workers can run code on this machine, so only this machine may connect.
HOST = "127.0.0.1"
# Only for the container image: there it must listen on all addresses of the
# container, or nothing could reach it. Then it is the published port that has
# to be limited to this computer: -p 127.0.0.1:8765:8765
LISTEN = os.environ.get("ORCHESTRATOR_LISTEN") or HOST
PORT = int(os.environ.get("ORCHESTRATOR_PORT") or 8765)  # as it is in the browser's address
# Where the backend itself listens, if a web server stands in front of it.
LISTEN_PORT = int(os.environ.get("ORCHESTRATOR_LISTEN_PORT") or PORT)

# "no": the runs are worked on by a separate program (`python -m orchestrator worker`).
WITH_RUNNER = os.environ.get("ORCHESTRATOR_WITH_RUNNER") != "no"
