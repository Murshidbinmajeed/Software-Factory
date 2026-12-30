"""The backend: a web API over the database, plus the page that uses it.

    python -m orchestrator ui      page:     http://127.0.0.1:8765
                                   API docs: http://127.0.0.1:8765/docs

A request does one small thing in the database (see store.py) and returns. The
long work, running teams of agents, is done by the runner in the background.

The page is a React + Material UI app whose source is in ui/. Its built files
in orchestrator/static are served as they are, so Node is only needed to
change the UI (`npm run build` in ui/), not to run it.
"""

from __future__ import annotations

import asyncio
import io
import json
import time
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy.orm import Session

from . import backends, config, db, mcp, skills, store
from .project import ProjectError, list_templates
from .runner import Runner

STATIC = Path(__file__).with_name("static")
STREAM_POLL_S = 0.5
CHECK_S = 90


@asynccontextmanager
async def _lifespan(app: FastAPI):
    # Without it, another program does the work and finds the requests in the database.
    app.state.runner = Runner() if config.WITH_RUNNER else None
    if app.state.runner:
        app.state.runner.start()
    yield
    if app.state.runner:
        await run_in_threadpool(app.state.runner.shutdown)


def _wake(request: Request) -> None:
    if request.app.state.runner:
        request.app.state.runner.wake()


app = FastAPI(title="Orchestrator", lifespan=_lifespan)


# ---------- who may talk to us ----------

class LocalOnly:
    """Refuse requests another website makes the browser send here.

    Runs can execute code, so only this page itself may start them.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope["headers"]}
            allowed = {f"{config.HOST}:{config.PORT}", f"localhost:{config.PORT}"}
            origin = headers.get("origin")
            if headers.get("host") not in allowed or (
                    origin is not None and origin.split("://", 1)[-1] not in allowed):
                return await JSONResponse({"error": "request refused"}, 403)(scope, receive, send)
        await self.app(scope, receive, send)


app.add_middleware(LocalOnly)


def _reader():
    with db.read() as s:
        yield s


def current_user() -> int:
    """Whose projects this request is about.

    THE place to add a login: return the id of the signed-in user here. Every
    route already limits itself to what this user owns.
    """
    with db.read() as s:
        return store.local_user_id(s)


Read = Annotated[Session, Depends(_reader)]
User = Annotated[int, Depends(current_user)]
OK = {"ok": True}


@app.exception_handler(ProjectError)
def _refused(_: Request, e: ProjectError):
    return JSONResponse({"error": str(e)}, 400)


@app.exception_handler(RequestValidationError)
def _malformed(_: Request, e: RequestValidationError):
    first = e.errors()[0]
    where = ".".join(str(x) for x in first["loc"][1:])
    return JSONResponse({"error": f"{where}: {first['msg']}"}, 422)


# ---------- what requests may contain ----------
# Only the shape is checked here. The rules (names, limits, known backends)
# are in project.py, so that the command line obeys them too.

class NewProject(BaseModel):
    name: str
    template: str | None = None
    workspace: str = ""


class Settings(BaseModel):
    workspace: str = ""
    budget_usd: float | str = 0
    max_calls: int | str = 60
    backend: str = ""
    model: str = ""


class Worker(BaseModel):
    title: str = ""
    description: str = ""
    role: str = ""
    reports_to: str | None = ""
    backend: str | None = ""
    model: str | None = ""
    tools: str = ""
    allow: str | list[str] = ""
    approval: bool = False
    mcp: list[str] = []
    skills: list[str] = []
    folder: str = ""


class Skill(BaseModel):
    description: str = ""
    body: str = ""


class SkillFile(BaseModel):
    text: str
    name: str = ""  # used when the file does not give one


class AddTeam(BaseModel):
    team: str
    source: str = "shipped"  # or "library": one you saved
    under: str = ""  # who its lead reports to; empty = the head


class SaveTeam(BaseModel):
    project: str = ""  # with `lead`: save that worker of the project and everyone below it
    lead: str = ""
    about: str = ""
    workers: list[dict] | None = None  # or: the team's workers themselves, each with its name


class Link(BaseModel):
    description: str = ""
    approval: bool = True


class Mcp(BaseModel):
    description: str = ""
    kind: str = "local"  # or "http"
    command: str = ""
    args: list[str] = []
    env: dict[str, str | None] = {}  # null = keep the saved value
    url: str = ""
    headers: dict[str, str | None] = {}  # null = keep the saved value


class NewName(BaseModel):
    name: str


class NewRun(BaseModel):
    goal: str


class Answer(BaseModel):
    approved: bool
    comments: str = ""


# ---------- things to choose from ----------

@app.get("/api/backends", tags=["catalogue"])
def get_backends(s: Read):
    """The agent programs. installed: null = not known, because no runner is there."""
    if config.WITH_RUNNER:
        return backends.describe()
    there = store.installed_programs(s)
    return [{**b, "installed": None if there is None else b["name"] in there} for b in backends.describe()]


@app.get("/api/templates", tags=["catalogue"])
def get_templates():
    return list_templates()


@app.get("/api/library", tags=["catalogue"])
def get_library(s: Read, user: User):
    return store.list_library(s, user)


@app.put("/api/library/{name}", tags=["catalogue"])
def put_library(name: str, body: Worker, user: User):
    with db.write() as s:
        store.save_to_library(s, user, name, body.model_dump())
    return OK


@app.delete("/api/library/{name}", tags=["catalogue"])
def delete_library(name: str, user: User):
    with db.write() as s:
        store.delete_from_library(s, user, name)
    return OK


@app.get("/api/teams", tags=["catalogue"])
def get_teams(s: Read, user: User):
    return store.list_all_teams(s, user)


@app.put("/api/teams/{name}", tags=["catalogue"])
def put_team(name: str, body: SaveTeam, user: User):
    """Save a team: a worker of a project with everyone below it, or the workers given."""
    with db.write() as s:
        if body.workers is not None:
            store.compose_team(s, user, name, body.about, body.workers)
        else:
            store.save_team(s, user, body.project, body.lead, name, body.about)
    return OK


@app.delete("/api/teams/{name}", tags=["catalogue"])
def delete_team(name: str, user: User):
    with db.write() as s:
        store.delete_team(s, user, name)
    return OK


# ---------- MCP servers ----------

@app.get("/api/mcp", tags=["mcp"])
def get_mcp(s: Read, user: User):
    """Your MCP servers. Saved environment and header values are given as null."""
    return store.list_mcp(s, user)


@app.put("/api/mcp/{name}", tags=["mcp"])
def put_mcp(name: str, body: Mcp, user: User):
    with db.write() as s:
        store.save_mcp(s, user, name, body.model_dump())
    return OK


@app.delete("/api/mcp/{name}", tags=["mcp"])
def delete_mcp(name: str, user: User):
    with db.write() as s:
        store.delete_mcp(s, user, name)
    return OK


@app.post("/api/mcp/{name}/test", tags=["mcp"])
def test_mcp(name: str, user: User):
    """Connect to the server and list its tools. Starts the program if it is a local one."""
    if config.WITH_RUNNER:
        with db.read() as s:
            server = store.mcp_server(s, user, name)
        return {"tools": mcp.list_tools(server)}
    with db.write() as s:
        check = store.ask_check(s, user, name)
    for _ in range(int(CHECK_S / STREAM_POLL_S)):
        time.sleep(STREAM_POLL_S)
        with db.write() as s:
            answer = store.take_check(s, check)
        if answer:
            tools, error = answer
            if error:
                raise ProjectError(error)
            return {"tools": tools}
    raise ProjectError("the runner did not answer in time")


# ---------- skills ----------

@app.get("/api/skills", tags=["skills"])
def get_skills(s: Read, user: User):
    """Your skills: instructions that workers can be given."""
    return store.list_skills(s, user)


@app.get("/api/skills/found", tags=["skills"])
def find_skills(folder: str = ""):
    """Skills on this computer that can be imported: Claude Code's own, and those in `folder`."""
    return skills.find(folder)


@app.post("/api/skills/read", tags=["skills"])
def read_skill(body: SkillFile):
    """What a SKILL.md says, to fill in the form. Nothing is saved."""
    return skills.parse(body.text, body.name)


@app.put("/api/skills/{name}", tags=["skills"])
def put_skill(name: str, body: Skill, user: User):
    with db.write() as s:
        store.save_skill(s, user, name, body.model_dump())
    return OK


@app.delete("/api/skills/{name}", tags=["skills"])
def delete_skill(name: str, user: User):
    with db.write() as s:
        store.delete_skill(s, user, name)
    return OK


# ---------- projects and workers ----------

@app.get("/api/projects", tags=["projects"])
def get_projects(s: Read, user: User):
    return store.list_projects(s, user)


@app.post("/api/projects", tags=["projects"])
def post_project(body: NewProject, user: User):
    with db.write() as s:
        store.create_project(s, user, body.name, body.template, body.workspace.strip())
    return OK


@app.get("/api/projects/{project}", tags=["projects"])
def get_project(project: str, s: Read, user: User):
    return store.project_view(s, user, project)


@app.put("/api/projects/{project}", tags=["projects"])
def put_project(project: str, body: Settings, user: User):
    with db.write() as s:
        store.save_settings(s, user, project, body.model_dump())
    return OK


@app.delete("/api/projects/{project}", tags=["projects"])
def delete_project(project: str, user: User):
    """Deletes the team and run history. The files in the workspace are kept."""
    with db.write() as s:
        store.delete_project(s, user, project)
    return OK


@app.get("/api/projects/{project}/export", tags=["projects"])
def export_project(project: str, s: Read, user: User):
    """The team as a zip of Markdown files, in the format of templates/."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        for path, text in store.export_team(s, user, project).items():
            z.writestr(path, text)
    return Response(buffer.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{project}-team.zip"'})


@app.put("/api/projects/{project}/agents/{name}", tags=["projects"])
def put_worker(project: str, name: str, body: Worker, user: User):
    with db.write() as s:
        store.save_worker(s, user, project, name, body.model_dump())
    return OK


@app.delete("/api/projects/{project}/agents/{name}", tags=["projects"])
def delete_worker(project: str, name: str, user: User):
    with db.write() as s:
        store.delete_worker(s, user, project, name)
    return OK


@app.post("/api/projects/{project}/agents/{name}/rename", tags=["projects"])
def rename_worker(project: str, name: str, body: NewName, user: User):
    with db.write() as s:
        store.rename_worker(s, user, project, name, body.name)
    return OK


@app.post("/api/projects/{project}/teams", tags=["projects"])
def add_team(project: str, body: AddTeam, user: User):
    """Add a copy of a ready-made team to the project."""
    with db.write() as s:
        lead = store.add_ready_team(s, user, project, body.team, body.source, body.under)
    return {"lead": lead}


@app.put("/api/projects/{project}/links/{target}", tags=["projects"])
def put_link(project: str, target: str, body: Link, user: User):
    """Let this project ask questions of, and request work from, the target project."""
    with db.write() as s:
        store.save_link(s, user, project, target, body.description, body.approval)
    return OK


@app.delete("/api/projects/{project}/links/{target}", tags=["projects"])
def delete_link(project: str, target: str, user: User):
    with db.write() as s:
        store.delete_link(s, user, project, target)
    return OK


# ---------- runs ----------

@app.get("/api/projects/{project}/runs", tags=["runs"])
def get_runs(project: str, s: Read, user: User):
    return store.list_runs(s, store.project_row(s, user, project))


@app.post("/api/projects/{project}/runs", tags=["runs"])
def post_run(project: str, body: NewRun, user: User, request: Request):
    """Queue a goal. It starts as soon as the project is free."""
    with db.write() as s:
        run_id = store.submit_run(s, user, project, body.goal)
    _wake(request)
    return {"id": run_id}


@app.get("/api/projects/{project}/runs/{run_id}", tags=["runs"])
def get_run(project: str, run_id: int, s: Read, user: User):
    return store.run_view(s, user, project, run_id)


@app.post("/api/projects/{project}/runs/{run_id}/stop", tags=["runs"])
def stop_run(project: str, run_id: int, user: User, request: Request):
    with db.write() as s:
        store.stop_run(s, user, project, run_id)
    _wake(request)
    return OK


@app.post("/api/projects/{project}/runs/{run_id}/resume", tags=["runs"])
def resume_run(project: str, run_id: int, user: User, request: Request):
    """Continue a failed, stopped or interrupted run after its last finished step."""
    with db.write() as s:
        store.resume_run(s, user, project, run_id)
    _wake(request)
    return OK


@app.post("/api/projects/{project}/runs/{run_id}/approvals/{approval_id}", tags=["runs"])
def answer(project: str, run_id: int, approval_id: int, body: Answer, user: User, request: Request):
    with db.write() as s:
        store.answer_approval(s, user, project, run_id, approval_id, body.approved, body.comments)
    _wake(request)
    return OK


@app.get("/api/projects/{project}/stream", tags=["runs"])
async def stream(project: str, user: User):
    """Live updates (server-sent events): the ids of runs that changed.

    The page then asks for those runs again. Watching the database, rather
    than the runner, means changes made by any program show up.
    """
    def versions(project_id: int) -> dict[int, int]:
        with db.read() as s:
            return store.run_versions(s, project_id)

    def find() -> int:
        with db.read() as s:
            return store.project_row(s, user, project).id

    project_id = await run_in_threadpool(find)

    async def changes():
        seen = await run_in_threadpool(versions, project_id)
        yield "event: ready\ndata: []\n\n"
        quiet = 0.0
        while True:
            await asyncio.sleep(STREAM_POLL_S)
            now = await run_in_threadpool(versions, project_id)
            changed = [i for i in now.keys() | seen.keys() if now.get(i) != seen.get(i)]
            seen, quiet = now, quiet + STREAM_POLL_S
            if changed:
                yield f"event: runs\ndata: {json.dumps(changed)}\n\n"
                quiet = 0.0
            elif quiet >= 15:  # keeps the connection open, and notices when it is gone
                yield ": still here\n\n"
                quiet = 0.0

    return StreamingResponse(changes(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store"})


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE"], include_in_schema=False)
def unknown(rest: str):
    return JSONResponse({"error": "not found"}, 404)


if STATIC.is_dir():  # in the api container it is not: there the web container has the page
    app.mount("/", StaticFiles(directory=STATIC, html=True), name="page")


def serve() -> None:
    import uvicorn

    print(f"orchestrator: http://{config.HOST}:{config.PORT}   API docs: /docs   (Ctrl+C to stop)")
    # Open live-update connections never end by themselves, hence the timeout.
    uvicorn.run(app, host=config.LISTEN, port=config.LISTEN_PORT, log_level="warning",
                timeout_graceful_shutdown=2)
