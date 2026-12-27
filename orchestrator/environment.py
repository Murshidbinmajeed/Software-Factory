"""What agent programs and MCP servers get to see of the platform's environment.

Environment variables often hold keys, and a program passes them on to
everything it starts. So nothing is passed on except what is listed here, what
the agent program itself needs (OWN_ENV in its backend), and the names in
ORCHESTRATOR_PASS_ENV (comma-separated), for anything special on this computer.
"""

from __future__ import annotations

import os
from fnmatch import fnmatchcase
from typing import Iterable

HARMLESS = """
    PATH PATHEXT SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC OS TEMP TMP TMPDIR
    HOME HOMEDRIVE HOMEPATH USERPROFILE USERNAME USERDOMAIN USER LOGNAME SHELL
    APPDATA LOCALAPPDATA PROGRAMDATA ALLUSERSPROFILE PUBLIC PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432
    COMMONPROGRAMFILES COMMONPROGRAMFILES(X86) COMMONPROGRAMW6432 XDG_*_HOME XDG_RUNTIME_DIR
    NUMBER_OF_PROCESSORS PROCESSOR_* LANG LANGUAGE LC_* TZ TERM COLORTERM MSYSTEM
    HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY SSL_CERT_FILE SSL_CERT_DIR NODE_EXTRA_CA_CERTS
    REQUESTS_CA_BUNDLE CURL_CA_BUNDLE PYTHONUTF8 PYTHONIOENCODING VIRTUAL_ENV
    JAVA_HOME GOPATH GOROOT CARGO_HOME RUSTUP_HOME DOTNET_ROOT ANDROID_HOME NVM_HOME NVM_DIR NVM_SYMLINK
""".split()


def clean_env(own: Iterable[str] = ()) -> dict[str, str]:
    more = [n.strip().upper() for n in os.environ.get("ORCHESTRATOR_PASS_ENV", "").split(",") if n.strip()]
    wanted = [*HARMLESS, *own, *more]
    env = {k: v for k, v in os.environ.items() if any(fnmatchcase(k.upper(), w) for w in wanted)}
    if any(k.upper() in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY") for k in env):
        # The gateway is on this computer: do not send its passes through a proxy.
        old = next((env.pop(k) for k in list(env) if k.upper() == "NO_PROXY"), "")
        env["NO_PROXY"] = ",".join(filter(None, [old, "127.0.0.1", "localhost"]))
    return env
