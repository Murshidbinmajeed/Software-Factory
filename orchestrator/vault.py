"""The vault: keys in the database are encrypted, and the database cannot open them.

The master key is kept by the system's own password store (on Windows the
Credential Manager, through the `keyring` library), so a copy of the database
or a backup is useless without this user's account on this computer. Where
there is no such store, set ORCHESTRATOR_MASTER_KEY to a long random text.

What this does not do: protect against a program that runs as you. That is why
agents never get to see the keys (gateway.py), and need a container to be kept
from looking for them.
"""

from __future__ import annotations

import hashlib
import os
import secrets
from base64 import urlsafe_b64encode

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import VaultRow
from .project import ProjectError

SERVICE = "orchestrator-vault"
MASTER_KEY = "ORCHESTRATOR_MASTER_KEY"
PREFIX = "vault:"

_key_id: str | None = None
_fernet: Fernet | None = None
_problem = "the vault has not been opened"


def open_vault(s: Session) -> None:
    """Get the master key, making one the first time. Called when the platform starts."""
    global _key_id, _fernet, _problem
    _key_id = _fernet = None
    given = os.environ.get(MASTER_KEY)
    if given:
        if len(given) < 20:
            _problem = f"{MASTER_KEY} is too short: use at least 20 random characters"
            return
        raw = hashlib.scrypt(given.encode(), salt=b"orchestrator vault", n=2**14, r=8, p=1, dklen=32)
        # The id tells a wrong master key from a damaged value.
        _key_id, _fernet = "env-" + hashlib.sha256(raw).hexdigest()[:12], Fernet(urlsafe_b64encode(raw))
        return
    import keyring
    from keyring.errors import KeyringError

    row = s.scalar(select(VaultRow))
    try:
        key = keyring.get_password(SERVICE, row.key_id) if row else None
        if key is None:  # the first start, or a database that came from another computer
            key_id, key = secrets.token_hex(8), Fernet.generate_key().decode()
            keyring.set_password(SERVICE, key_id, key)
            if row is None:
                row = VaultRow(key_id=key_id)
                s.add(row)
            row.key_id = key_id
    except KeyringError as e:
        _problem = f"this system's password store cannot be used ({e}): set {MASTER_KEY} instead"
        return
    _key_id, _fernet = row.key_id, Fernet(key)


def is_sealed(text: str) -> bool:
    return text.startswith(PREFIX)


def seal(text: str) -> str:
    if _fernet is None:
        raise ProjectError(f"keys cannot be saved: {_problem}")
    return f"{PREFIX}{_key_id}:{_fernet.encrypt(text.encode()).decode()}"


def unseal(text: str) -> str:
    """The real value. Call this as late as possible, and never save or log the result."""
    if not is_sealed(text):
        return text
    if _fernet is None:
        raise ProjectError(f"saved keys cannot be read: {_problem}")
    key_id, token = text[len(PREFIX):].split(":", 1)
    if key_id != _key_id:
        raise ProjectError("it was saved with another master key (on another computer?): enter it again")
    try:
        return _fernet.decrypt(token.encode()).decode()
    except InvalidToken:
        raise ProjectError("the saved value is damaged: enter it again") from None
