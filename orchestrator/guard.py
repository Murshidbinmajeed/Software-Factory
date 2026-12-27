"""The leak filter: recognises keys in anything that passes by.

It knows the exact keys of the platform, also when they are written in base64,
hexadecimal or as part of a web address, and the usual formats of well-known
keys. It is a safety net: a key that was scrambled in another way gets through.
What really protects a key is that agents do not have it (gateway.py).
"""

from __future__ import annotations

import os
import re
from base64 import b64encode
from typing import Any, Iterable
from urllib.parse import quote, quote_plus, unquote

from .credentials import KNOWN, PLACEHOLDER, _random_looking

HIDDEN = "[key hidden]"
SECRET_NAME = re.compile(r"(?i)key|token|secret|passw|pwd|passphrase|credential|auth|cookie")
FORMATS = [(what, pattern) for what, pattern in KNOWN if what not in ("password in an address", "private key")]
FORMATS.append(("private key", re.compile(
    r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----([\s\\nr]*[A-Za-z0-9+/=][A-Za-z0-9+/=\s\\]{20,})(?:-----END[A-Z ]*-----)?")))


def is_secret(name: str, value: str) -> bool:
    """Settings such as LOG_LEVEL=information are no secrets; hiding that word everywhere would only confuse."""
    return len(value) >= 6 and (bool(SECRET_NAME.search(name)) or len(value) >= 12 and _random_looking(value))


def _forms(secret: str) -> set[str]:
    raw = secret.encode()
    forms = {secret, quote(secret), quote(secret, safe=""), quote_plus(secret), raw.hex(), raw.hex().upper()}
    # In base64 a text looks different depending on where it starts. Take the
    # part that does not depend on what is around it, for all three cases.
    for before, skip in ((0, 0), (1, 2), (2, 3)):
        text = b64encode(b"\0" * before + raw).decode().rstrip("=")
        text = text[skip:(before + len(raw)) * 8 // 6]
        forms |= {text, text.replace("+", "-").replace("/", "_")}
    return {f for f in forms if len(f) >= min(len(secret), 8)}


def _strings(value: Any, names: bool = True) -> Iterable[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for k, v in value.items():
            if names:
                yield str(k)
            yield from _strings(v, names)
    elif isinstance(value, list):
        for v in value:
            yield from _strings(v, names)


class Guard:
    def __init__(self, secrets: Iterable[str]):
        # Longest first, so that no recognisable rest stays behind.
        self._forms = sorted({f for s in secrets for f in _forms(s)}, key=len, reverse=True)

    def knows(self, text: str) -> bool:
        return any(f in text for f in self._forms)

    def find(self, value: Any) -> str | None:
        """What kind of key is in this text, or anywhere in this JSON value? None = nothing found."""
        parts = list(_strings(value))
        lines, whole = "\n".join(parts), re.sub(r"\s+", "", "".join(_strings(value, names=False)))
        if any(self.knows(text) for text in (lines, whole, unquote(lines), unquote(whole))):
            return "a key of this platform"
        for text in parts:
            for what, pattern in FORMATS:
                if any(not PLACEHOLDER.search(m[1]) for m in pattern.finditer(text)):
                    return f"what looks like a real key ({what})"
        return None

    def hide(self, value: Any) -> Any:
        """The same value with every key blanked out."""
        if isinstance(value, str):
            for form in self._forms:
                value = value.replace(form, HIDDEN)
            for _, pattern in FORMATS:
                value = pattern.sub(lambda m: m[0] if PLACEHOLDER.search(m[1]) else HIDDEN, value)
            return value
        if isinstance(value, dict):
            return {self.hide(k): self.hide(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self.hide(v) for v in value]
        return value


def environment_secrets() -> list[str]:
    """Keys in the platform's own environment, such as ANTHROPIC_API_KEY."""
    return [v for k, v in os.environ.items()
            if SECRET_NAME.search(k) and len(v) >= 12 and _random_looking(v) and not re.search(r"[\\/ ;]", v)]
