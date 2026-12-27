"""The gateway: agents use MCP servers through here, and never get their keys.

    agent program ──(temporary pass)──> gateway ──(real key)──> MCP server

For every call to an agent program the engine opens a Pass. The program is
told only the gateway's address and the pass, which opens nothing but this
worker's servers and ends with the call. The gateway starts or contacts the
real servers itself. On the way it

- refuses a tool call that contains a key (guard.py),
- blanks out keys in what comes back,
- records every tool call in the run's activity.

It also answers /check: Claude Code asks there before every use of a built-in
tool (web requests, commands, writing files), so those are filtered too, and a
team with its own folder is kept from writing files elsewhere.

It is a small web server of its own, only reachable from this computer, in
whichever process does the work (the web backend, or `orchestrator run`).
"""

from __future__ import annotations

import json
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import config, db, store
from .db import EventRow
from .guard import Guard
from .mcp import PROTOCOL, McpServer, connect, tools_of
from .project import SHARED, ProjectError

VERSIONS = ("2025-11-25", PROTOCOL, "2025-03-26")
START_S, CALL_S = 85, 600  # how long a server may take to start, and one tool call
MAX_BODY = 50_000_000
WRITING = ("Write", "Edit", "MultiEdit", "NotebookEdit")

_passes: dict[str, "Pass"] = {}
_server: ThreadingHTTPServer | None = None
_lock = threading.Lock()


def _address() -> str:
    global _server
    with _lock:
        if _server is None:
            _server = ThreadingHTTPServer((config.HOST, 0), _Handler)
            _server.daemon_threads = True
            threading.Thread(target=_server.serve_forever, name="gateway", daemon=True).start()
        return f"http://{config.HOST}:{_server.server_port}"


class Pass:
    """What one worker may use during one call to its agent program. Use it with `with`."""

    def __init__(self, run_id: int, task: int, worker: str, servers: list[McpServer],
                 guard: Guard, cwd: Path, folder: str = ""):
        self.folder = folder  # may only write there, and in the shared folder; "" = anywhere
        self.run_id, self.task, self.worker, self.guard, self.cwd = run_id, task, worker, guard, cwd
        self._real = {m.name: m.filled_in() for m in servers}
        self._starting = {m.name: threading.Lock() for m in servers}
        self._open: dict = {}
        self._closed = False
        self._token = secrets.token_urlsafe(32)
        base = _address()
        self.headers = {"Authorization": f"Bearer {self._token}"}
        self.check_url = f"{base}/check"
        # What the agent program is given instead of the real servers.
        self.servers = [McpServer(name=m.name, description=m.description, kind="http",
                                  url=f"{base}/mcp/{m.name}", headers=self.headers) for m in servers]

    def __enter__(self) -> "Pass":
        _passes[self._token] = self
        return self

    def __exit__(self, *_) -> None:
        _passes.pop(self._token, None)
        self._closed = True
        for connection in list(self._open.values()):
            connection.close()

    def record(self, kind: str, to: str, text: str) -> None:
        with db.write() as s:
            s.add(EventRow(run_id=self.run_id, kind=kind, task=self.task, sender=self.worker,
                           recipient=to, text=self.guard.hide(text)[:500]))
            s.flush()
            store.touch(s, self.run_id)

    def _connection(self, name: str):
        with self._starting[name]:
            connection = self._open.get(name)
            if connection is None or connection.ended:
                connection = connect(self._real[name], START_S, self.cwd)
                self._open[name] = connection
                if self._closed:  # the worker was stopped while this was starting
                    connection.close()
                    raise ProjectError("the pass has ended")
            return connection

    def answer(self, name: str, message: dict) -> dict:
        """The result of one MCP request."""
        method, params = message.get("method"), message.get("params") or {}
        if method == "ping":
            return {}
        if method == "initialize":
            try:
                hello = self._connection(name).hello
            except ProjectError as e:
                self.record("blocked", name, f"could not connect: {e}")
                raise
            asked = params.get("protocolVersion")
            return {"protocolVersion": asked if asked in VERSIONS else PROTOCOL,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": name, "version": "1"},
                    **self.guard.hide({k: hello[k] for k in ("instructions",) if hello.get(k)})}
        if method == "tools/list":
            return {"tools": self.guard.hide(tools_of(self._connection(name)))}
        if method == "tools/call":
            tool, arguments = str(params.get("name")), params.get("arguments") or {}
            found = self.guard.find([tool, arguments])
            if found:
                self.record("blocked", name, f"{tool}: the call contained {found}")
                return {"isError": True, "content": [{"type": "text", "text": _refusal(found)}]}
            try:
                result = self._connection(name).request("tools/call", {"name": tool, "arguments": arguments}, CALL_S)
            except ProjectError as e:
                if not self._closed:
                    self.record("tool", name, f"{tool}: failed: {e}")
                raise
            self.record("tool", name, tool + (": returned an error" if result.get("isError") else ""))
            return self.guard.hide(result)
        raise LookupError(method)

    def check(self, hook: dict) -> dict:
        """Claude Code asks before using a tool. {} = go ahead."""
        tool = str(hook.get("tool_name"))
        if tool.startswith("mcp__") or tool == "StructuredOutput":
            return {}  # checked in `answer`; and blanked out by the engine
        arguments = hook.get("tool_input") or {}
        found = self.guard.find(arguments)
        if found:
            self.record("blocked", tool, f"the call contained {found}")
            return _deny(_refusal(found))
        path = arguments.get("file_path") or arguments.get("notebook_path")
        if self.folder and tool in WRITING and path and not self._may_write(str(path)):
            self.record("blocked", tool, f"{path} is outside its team's folder, {self.folder}/")
            return _deny(f"Refused: your team writes only in {self.folder}/ and in {SHARED}/ (shared by all teams). "
                         "If something elsewhere has to change, say so in your report: its own team does it.")
        return {}

    def _may_write(self, path: str) -> bool:
        target = (self.cwd / path).resolve()  # also follows "..", and links to other places
        return any(target.is_relative_to((self.cwd / f).resolve()) for f in (self.folder, SHARED))


def _deny(reason: str) -> dict:
    return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                   "permissionDecisionReason": reason}}


def _refusal(found: str) -> str:
    return (f"Refused by the platform: this call contained {found}. Keys must not be sent anywhere or "
            "written to files. Continue without it, do not try to get around this, and mention it in your report.")


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_) -> None:
        pass

    def handle(self) -> None:
        try:
            super().handle()
        except ConnectionError:  # programs just drop their connection when they end
            pass

    def _reply(self, status: int, body: dict | None = None) -> None:
        data = b"" if body is None else json.dumps(body).encode()
        self.send_response(status)
        if data:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _refuse(self, status: int) -> None:
        self.close_connection = True  # the body, if any, was not read
        self._reply(status, {"error": "refused"})

    def do_GET(self) -> None:
        self._refuse(405)

    do_DELETE = do_GET

    def do_POST(self) -> None:
        holder = _passes.get(self.headers.get("Authorization", "").removeprefix("Bearer "))
        if holder is None:
            return self._refuse(401)
        try:
            size = int(self.headers["Content-Length"])
        except (KeyError, TypeError, ValueError):
            return self._refuse(411)
        if not 0 <= size <= MAX_BODY:
            return self._refuse(413)
        try:
            message = json.loads(self.rfile.read(size))
        except ValueError:
            return self._reply(400, {"error": "not JSON"})
        if not isinstance(message, dict):
            return self._reply(400, {"error": "one message at a time"})
        try:
            if self.path == "/check":
                return self._reply(200, holder.check(message))
            name = self.path.removeprefix("/mcp/")
            if name not in holder._real:
                return self._reply(404, {"error": "not one of this worker's servers"})
            if "id" not in message:
                return self._reply(202)
            answer = {"jsonrpc": "2.0", "id": message["id"]}
            try:
                answer["result"] = holder.answer(name, message)
            except LookupError:
                answer["error"] = {"code": -32601, "message": "not supported"}
            except ProjectError as e:
                answer["error"] = {"code": -32000, "message": holder.guard.hide(str(e))}
            self._reply(200, answer)
        except OSError:  # the program went away in the meantime
            self.close_connection = True
        except Exception as e:  # never let details of a failure out
            self._reply(500, {"error": type(e).__name__})
