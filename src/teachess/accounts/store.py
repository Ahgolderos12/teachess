"""Accounts, sessions and invitations, in their own SQLite file.

Every account has a database of its own (games, exercises, memory), the same kind of file the
local app uses. Keeping people in separate files means no query can mix them up.

Passwords are stored as scrypt hashes; session and invitation tokens as SHA-256 hashes, so a
leaked file does not let anyone in.
"""

import hashlib
import hmac
import re
import secrets
import shutil
import sqlite3
import time
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from teachess.accounts.backup import forget_folder
from teachess.db import repository as repo

SESSION_SECONDS = 60 * 24 * 3600
INVITATION_SECONDS = 7 * 24 * 3600
MIN_PASSWORD = 10
MAX_PASSWORD = 200
_USERNAME = re.compile(r"[a-z0-9_-]{3,30}")
_PLAYER = re.compile(r"[A-Za-z0-9_-]{2,30}")  # Chess.com and Lichess user names
_SCRYPT = {"n": 2**15, "r": 8, "p": 1, "maxmem": 64 * 1024 * 1024}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,  -- random; also names the folder with the person's data
    username TEXT NOT NULL UNIQUE,
    password_hash BLOB NOT NULL,
    password_salt BLOB NOT NULL,
    owner INTEGER NOT NULL,
    chesscom TEXT,
    lichess TEXT,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS invitations (
    token_hash TEXT PRIMARY KEY,
    expires_at REAL NOT NULL
);
"""


class AccountError(ValueError):
    """The message is shown to the person as is."""


@dataclass(frozen=True)
class Account:
    id: str
    username: str
    owner: bool  # may invite people and remove accounts
    chesscom: str | None
    lichess: str | None
    created_at: float


class AccountStore:
    """Opens one connection per operation, so it can be used from any thread."""

    def __init__(
        self,
        root: Path,
        clock: Callable[[], float] = time.time,
        *,
        owner_db: Path | None = None,  # the owner keeps using this file (shared from their PC)
        backups: Path | None = None,
    ):
        self._root = root
        self._owner_db = owner_db
        self._backups = backups
        self._path = root / "accounts.sqlite"
        self._clock = clock
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        with closing(self._connect()) as conn:
            conn.executescript(_SCHEMA)
        self._path.chmod(0o600)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._path, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    # --- accounts ------------------------------------------------------------------

    def create(
        self,
        username: str,
        password: str,
        *,
        owner: bool = False,
        chesscom: str | None = None,
        lichess: str | None = None,
        invitation: str | None = None,
    ) -> Account:
        """Add an account. With an `invitation`, uses it up in the same transaction."""
        name = username.strip().lower()
        if not _USERNAME.fullmatch(name):
            raise AccountError(
                "El usuario debe tener de 3 a 30 letras sin tilde, números o guiones."
            )
        _check_password(password)
        players = (player_name(chesscom, "Chess.com"), player_name(lichess, "Lichess"))
        salt = secrets.token_bytes(16)
        account = Account(secrets.token_hex(8), name, owner, *players, self._clock())
        password_hash = _hash_password(password, salt)
        with closing(self._connect()) as conn, conn:
            if invitation is not None:
                used = conn.execute(
                    "DELETE FROM invitations WHERE token_hash = ? AND expires_at > ?",
                    (_hash_token(invitation), self._clock()),
                )
                if used.rowcount != 1:
                    raise AccountError("La invitación ya se ha usado o ha caducado. Pide otra.")
            try:
                conn.execute(
                    "INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        account.id,
                        name,
                        password_hash,
                        salt,
                        owner,
                        account.chesscom,
                        account.lichess,
                        account.created_at,
                    ),
                )
            except sqlite3.IntegrityError:  # rolls back: the invitation is still good
                raise AccountError(f"El usuario «{name}» ya existe. Elige otro.") from None
        return account

    def list(self) -> list[Account]:
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT * FROM accounts ORDER BY created_at, username").fetchall()
        return [_account(row) for row in rows]

    def find(self, username: str) -> Account | None:
        name = username.strip().lower()
        return next((a for a in self.list() if a.username == name), None)

    def check_password(self, username: str, password: str) -> Account | None:
        """The account if the password is right. Takes as long when the user does not exist."""
        with closing(self._connect()) as conn:
            row = conn.execute(
                "SELECT * FROM accounts WHERE username = ?", (username.strip().lower(),)
            ).fetchone()
        salt = row["password_salt"] if row else bytes(16)
        given = _hash_password(password[:MAX_PASSWORD], salt)
        if row is None or not hmac.compare_digest(given, row["password_hash"]):
            return None
        return _account(row)

    def set_password(self, account_id: str, password: str) -> None:
        """Change the password and sign out every device."""
        _check_password(password)
        salt = secrets.token_bytes(16)
        password_hash = _hash_password(password, salt)
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "UPDATE accounts SET password_hash = ?, password_salt = ? WHERE id = ?",
                (password_hash, salt, account_id),
            )
            conn.execute("DELETE FROM sessions WHERE account_id = ?", (account_id,))

    def set_players(self, account_id: str, chesscom: str | None, lichess: str | None) -> None:
        players = (player_name(chesscom, "Chess.com"), player_name(lichess, "Lichess"))
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "UPDATE accounts SET chesscom = ?, lichess = ? WHERE id = ?",
                (*players, account_id),
            )

    def delete(self, account_id: str) -> None:
        """Remove the account and its sessions; `purge_data` then removes its files."""
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))

    # --- each person's data ----------------------------------------------------------

    def db_path(self, account: Account) -> Path:
        if account.owner and self._owner_db is not None:
            return self._owner_db
        return self._root / "users" / account.id / "teachess.sqlite"

    def databases(self) -> dict[str, Path]:
        """Everything worth a backup: name inside the copy -> file."""
        files = {"accounts.sqlite": self._path}
        for account in self.list():
            path = self.db_path(account)
            inside = path.is_relative_to(self._root)
            files[path.relative_to(self._root).as_posix() if inside else path.name] = path
        return files

    def import_data(self, account: Account, source: Path) -> None:
        """Copy an existing Teachess database into the account. The original is only read."""
        if not source.is_file():
            raise AccountError(f"No existe la base de datos {source}.")
        target = self.db_path(account)
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            with (
                closing(sqlite3.connect(f"{source.resolve().as_uri()}?mode=ro", uri=True)) as old,
                closing(sqlite3.connect(target)) as new,
            ):
                old.execute("SELECT 1 FROM games LIMIT 1")
                old.backup(new)
        except sqlite3.DatabaseError as exc:
            target.unlink(missing_ok=True)
            raise AccountError(f"{source} no es una base de datos de Teachess ({exc}).") from None
        repo.connect(target).close()  # brings the copy up to date

    def purge_data(self) -> None:
        """Delete the files of accounts that no longer exist."""
        users = self._root / "users"
        known = {account.id for account in self.list()}
        for folder in users.iterdir() if users.is_dir() else ():
            if folder.name not in known:
                shutil.rmtree(folder, ignore_errors=True)
                if self._backups is not None:
                    forget_folder(self._backups, f"users/{folder.name}")

    # --- sessions and invitations -----------------------------------------------------

    def open_session(self, account_id: str) -> str:
        token = secrets.token_urlsafe(32)
        now = self._clock()
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            conn.execute(
                "INSERT INTO sessions VALUES (?, ?, ?)",
                (_hash_token(token), account_id, now + SESSION_SECONDS),
            )
        return token

    def session_account(self, token: str) -> Account | None:
        with closing(self._connect()) as conn:
            row = conn.execute(
                "SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id "
                "WHERE s.token_hash = ? AND s.expires_at > ?",
                (_hash_token(token), self._clock()),
            ).fetchone()
        return _account(row) if row else None

    def close_session(self, token: str) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash_token(token),))

    def invite(self) -> str:
        """A token that lets one person create an account during the next days."""
        token = secrets.token_urlsafe(24)
        now = self._clock()
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM invitations WHERE expires_at <= ?", (now,))
            conn.execute(
                "INSERT INTO invitations VALUES (?, ?)",
                (_hash_token(token), now + INVITATION_SECONDS),
            )
        return token


def _account(row: sqlite3.Row) -> Account:
    return Account(
        id=row["id"],
        username=row["username"],
        owner=bool(row["owner"]),
        chesscom=row["chesscom"],
        lichess=row["lichess"],
        created_at=row["created_at"],
    )


def player_name(name: str | None, platform: str) -> str | None:
    """The username on a chess platform, tidied up; None if empty. Raises AccountError."""
    name = (name or "").strip()
    if name and not _PLAYER.fullmatch(name):
        raise AccountError(f"El usuario de {platform} no es válido.")
    return name or None


def _check_password(password: str) -> None:
    if not MIN_PASSWORD <= len(password) <= MAX_PASSWORD:
        raise AccountError(f"La contraseña debe tener al menos {MIN_PASSWORD} caracteres.")


def _hash_password(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
