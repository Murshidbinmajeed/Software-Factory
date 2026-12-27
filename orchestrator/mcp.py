"""MCP servers: outside tools (a browser, GitHub, a database, ...) for workers.

MCP is the common way for an agent program to use tools it was not built with.
A server is either a program started on this computer ("local", it talks over
stdin/stdout) or an address on the web ("http").

A server is described once, for all your projects, and then given to single
workers by name. Workers reach it through the gateway (gateway.py).

Values in `env` and `headers` are encrypted (vault.py) from the moment they
are entered; `filled_in` opens them just before they are used. They may
contain ${NAME} or ${NAME:-default}, filled in from the platform's environment.
"""

from __future__ import annotations

import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass, field, replace
from pathlib import Path

import httpx

from . import vault
from .backends.base import _kill_tree
from .environment import clean_env
from .guard import Guard, environment_secrets, is_secret
from .project import ProjectError, check_name

RESERVED = {"workspace", "claude-in-chrome", "computer-use", "anthropic-skills"}  # by Claude Code
PROTOCOL = "2025-06-18"
REFERENCE = re.compile(r"(Bearer )?\$\{\w+\}")  # only points at a variable: no secret itself
VARIABLE = re.compile(r"\$\{(\w+)(?::-([^}]*))?\}")


@dataclass
class McpServer:
    name: str
    description: str = ""  # told to the workers that have it
    kind: str = "local"  # "local" or "http"
    command: str = ""  # local: the program,
    args: list[str] = field(default_factory=list)  # its arguments,
    env: dict[str, str] = field(default_factory=dict)  # and extra environment variables
    url: str = ""  # http: the address
    headers: dict[str, str] = field(default_factory=dict)  # and what to send along, e.g. a token

    def filled_in(self) -> "McpServer":
        """This server with its real values. Never save, log or send this one."""
        def open_(name: str, text: str) -> str:
            try:
                return fill(vault.unseal(text))
            except ProjectError as e:
                raise ProjectError(f"MCP server {self.name}, {name}: {e}") from None

        def fill(text: str) -> str:
            def value(m: re.Match) -> str:
                found = os.environ.get(m[1], m[2])
                if found is None:
                    raise ProjectError(f"the environment variable {m[1]} is not set")
                return found
            return VARIABLE.sub(value, text)

        return replace(self, command=open_("command", self.command),
                       args=[open_("arguments", a) for a in self.args],
                       env={k: open_(k, v) for k, v in self.env.items()}, url=open_("address", self.url),
                       headers={k: open_(k, v) for k, v in self.headers.items()})

    def secrets(self) -> list[str]:
        """The values that must not get out. Skips what cannot be read: that cannot leak either."""
        out = []
        for name, text in [*self.env.items(), *self.headers.items()]:
            try:
                value = replace(self, env={name: text}, headers={}, command="", args=[], url="").filled_in().env[name]
            except ProjectError:
                continue
            value = re.sub(r"^(Bearer|Basic|Token)\s+", "", value, flags=re.I)
            if is_secret(name, value):
                out.append(value)
        for text in [self.command, self.url, *self.args]:
            out += [os.environ[m[1]] for m in VARIABLE.finditer(text)
                    if is_secret(m[1], os.environ.get(m[1], ""))]
        return out


def server_from_fields(name: str, fields: dict, saved: McpServer | None = None) -> McpServer:
    """Build a server from form fields, refusing anything invalid.

    A null value in `env` or `headers` means "keep the saved one": the page
    never gets to see saved values (see `shown`), so it cannot send them back.
    """
    check_name(name)
    if name in RESERVED or "__" in name:
        raise ProjectError(f"the name {name!r} cannot be used for an MCP server")
    kind = fields.get("kind") or "local"
    if kind not in ("local", "http"):
        raise ProjectError("an MCP server is either 'local' or 'http'")

    def pairs(key: str, name_rule: str) -> dict[str, str]:
        old, out = getattr(saved, key) if saved else {}, {}
        for k, v in (fields.get(key) or {}).items():
            k = k.strip()
            if not re.fullmatch(name_rule, k):
                raise ProjectError(f"bad name {k!r} in {key}")
            if v is None:
                if k not in old:
                    raise ProjectError(f"give a value for {k}")
                v = old[k]
            else:
                if any(c in v for c in "\r\n\0"):
                    raise ProjectError(f"the value of {k} must be a single line")
                if not REFERENCE.fullmatch(v):
                    v = vault.seal(v)
            out[k] = v
        return out

    server = McpServer(name=name, description=" ".join((fields.get("description") or "").split()), kind=kind)
    if kind == "local":
        server.command = (fields.get("command") or "").strip()
        server.args = [str(a) for a in fields.get("args") or []]
        server.env = pairs("env", r"[A-Za-z_][A-Za-z0-9_]*")
        if not server.command:
            raise ProjectError("a local MCP server needs a command")
    else:
        server.url = (fields.get("url") or "").strip()
        server.headers = pairs("headers", r"[A-Za-z0-9-]+")
        if not re.match(r"https?://\S+$|\$\{", server.url):
            raise ProjectError("the address must start with http:// or https://")
    return server


def shown(server: McpServer) -> dict:
    """The server for the page. Saved values are secrets, so they are left out
    (null), except ones that only point at an environment variable."""
    def hide(values: dict[str, str]) -> dict[str, str | None]:
        return {k: v if REFERENCE.fullmatch(v) else None for k, v in values.items()}

    return {"name": server.name, "description": server.description, "kind": server.kind,
            "command": server.command, "args": server.args, "url": server.url,
            "env": hide(server.env), "headers": hide(server.headers)}


def guard_for(servers) -> Guard:
    """A leak filter that knows the keys of these servers and of the platform's environment."""
    return Guard([x for m in servers for x in m.secrets()] + environment_secrets())


# ---------- talking to a server ----------

def connect(server: McpServer, timeout_s: float, cwd: Path | None = None) -> "_Local | _Http":
    """Start or contact a server (one with its real values, see `filled_in`) and say hello."""
    connection = _Local(server, cwd) if server.kind == "local" else _Http(server)
    try:
        connection.hello = connection.request("initialize", {
            "protocolVersion": PROTOCOL, "capabilities": {},
            "clientInfo": {"name": "orchestrator", "version": "1"}}, timeout_s)
        connection.version = connection.hello.get("protocolVersion", PROTOCOL)
        connection.notify("notifications/initialized")
        return connection
    except BaseException:
        connection.close()
        raise


def tools_of(connection: "_Local | _Http", timeout_s: float = 60) -> list[dict]:
    tools, cursor = [], None
    for _ in range(100):  # pages
        page = connection.request("tools/list", {"cursor": cursor} if cursor else {}, timeout_s)
        tools += page.get("tools", [])
        cursor = page.get("nextCursor")
        if not cursor:
            break
    return tools


def list_tools(server: McpServer, timeout_s: float = 60) -> list[dict]:
    """Try a server: connect the way the gateway would, and ask for its tools."""
    guard = guard_for([server])
    try:
        connection = connect(server.filled_in(), timeout_s)
        try:
            return guard.hide([{"name": t["name"], "description": t.get("description") or ""}
                               for t in tools_of(connection)])
        finally:
            connection.close()
    except ProjectError as e:  # servers like to repeat their settings when they complain
        raise ProjectError(guard.hide(str(e))) from None


def _result(message: dict) -> dict:
    if "error" in message:
        raise ProjectError(f"the server answered with an error: {message['error'].get('message')}")
    return message.get("result") or {}


class _Local:
    """Talks to a program over stdin/stdout, one JSON message per line.

    Several threads may ask at once: a listener hands every answer to whoever asked."""

    def __init__(self, server: McpServer, cwd: Path | None):
        exe = shutil.which(server.command)
        if exe is None:
            raise ProjectError(f"the program {server.command!r} was not found on this computer")
        self.hello: dict = {}
        self.ended, self.count, self.lock = False, 0, threading.Lock()
        self.waiting: dict[int, queue.Queue] = {}
        self.log = tempfile.TemporaryFile()
        try:
            self.proc = subprocess.Popen(
                [exe, *server.args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log,
                env={**clean_env(), **server.env}, encoding="utf-8", errors="replace",
                cwd=cwd or tempfile.gettempdir(), start_new_session=sys.platform != "win32")
        except OSError as e:
            self.log.close()
            raise ProjectError(f"could not start {server.command}: {e}") from None
        threading.Thread(target=self._listen, daemon=True).start()

    def _listen(self) -> None:
        try:
            for line in self.proc.stdout:
                try:
                    message = json.loads(line)
                except json.JSONDecodeError:
                    continue  # some servers print other things too
                if not isinstance(message, dict):
                    continue
                if "method" not in message:
                    box = self.waiting.pop(message.get("id"), None)
                    if box:
                        box.put(message)
                elif "id" in message:  # the server asks us something; we only know "are you there?"
                    reply = {"result": {}} if message["method"] == "ping" else {
                        "error": {"code": -32601, "message": "not supported"}}
                    self._send({"id": message["id"], **reply})
        except (ValueError, OSError):  # closed while reading
            pass
        with self.lock:
            self.ended = True
            boxes = list(self.waiting.values())
            self.waiting.clear()
        for box in boxes:
            box.put(None)

    def _send(self, message: dict) -> None:
        try:
            with self.lock:
                self.proc.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
                self.proc.stdin.flush()
        except (OSError, ValueError):
            pass  # it has ended, which the listener notices

    def _said(self) -> str:
        try:
            self.log.seek(0)
            text = self.log.read().decode("utf-8", "replace").strip()[-800:]
        except ValueError:
            return ""
        return f": {text}" if text else ""

    def notify(self, method: str) -> None:
        self._send({"method": method})

    def request(self, method: str, params: dict, timeout_s: float) -> dict:
        box: queue.Queue = queue.Queue()
        with self.lock:
            if self.ended:
                raise ProjectError(f"the server stopped{self._said()}")
            self.count += 1
            number = self.count
            self.waiting[number] = box
        self._send({"id": number, "method": method, "params": params})
        try:
            message = box.get(timeout=timeout_s)
        except queue.Empty:
            self.waiting.pop(number, None)
            raise ProjectError(f"the server did not answer in time{self._said()}") from None
        if message is None:
            raise ProjectError(f"the server stopped{self._said()}")
        return _result(message)

    def close(self) -> None:
        self.ended = True
        _kill_tree(self.proc)
        self.log.close()


class _Http:
    """Talks to an address: every message is a POST, answered in JSON or as an event stream.

    Does not follow redirects, which could send the key to another place."""

    ended = False  # there is nothing that could end: every message stands alone

    def __init__(self, server: McpServer):
        self.server, self.count, self.lock = server, 0, threading.Lock()
        self.hello: dict = {}
        self.version, self.session = None, None
        self.client = httpx.Client(timeout=20, trust_env=True)

    def _headers(self) -> dict:
        extra = {"Mcp-Session-Id": self.session} if self.session else {}
        if self.version:
            extra["MCP-Protocol-Version"] = self.version
        return {**self.server.headers, "Accept": "application/json, text/event-stream", **extra}

    def _post(self, message: dict, wanted: int | None, timeout_s: float) -> dict:
        deadline = time.monotonic() + timeout_s
        try:
            with self.client.stream("POST", self.server.url, headers=self._headers(),
                                    timeout=httpx.Timeout(timeout_s, connect=min(20, timeout_s)),
                                    json={"jsonrpc": "2.0", **message}) as r:
                if r.status_code in (401, 403):
                    raise ProjectError(f"the server refused access ({r.status_code}): it needs a valid "
                                       "token in a header. Servers that only offer a login in the "
                                       "browser are not supported.")
                if not r.is_success:
                    raise ProjectError(f"the server answered with HTTP status {r.status_code}")
                self.session = r.headers.get("mcp-session-id", self.session)
                if wanted is None:
                    return {}
                if "text/event-stream" not in r.headers.get("content-type", ""):
                    return _result(json.loads(r.read()))
                for line in r.iter_lines():
                    if line.startswith("data:"):
                        try:
                            data = json.loads(line[5:])
                        except json.JSONDecodeError:
                            continue
                        if data.get("id") == wanted and "method" not in data:
                            return _result(data)
                    if time.monotonic() > deadline:
                        raise ProjectError("the server did not answer in time")
        except (httpx.HTTPError, httpx.InvalidURL, UnicodeError, RuntimeError) as e:
            raise ProjectError(f"could not reach the server: {e or type(e).__name__}") from None
        except json.JSONDecodeError:
            pass
        raise ProjectError("that address did not answer like an MCP server")

    def notify(self, method: str) -> None:
        self._post({"method": method}, None, 20)

    def request(self, method: str, params: dict, timeout_s: float) -> dict:
        with self.lock:
            self.count += 1
            number = self.count
        return self._post({"id": number, "method": method, "params": params}, number, timeout_s)

    def close(self) -> None:
        self.client.close()
