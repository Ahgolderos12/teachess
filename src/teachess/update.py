"""New versions of the installed program (Windows installer).

Asks GitHub which is the latest published release. When the player accepts, it downloads that
installer, checks it against the digest GitHub gives, and runs it: the installer closes Teachess,
replaces it and opens it again. The games live outside the program and are not touched.
"""

import hashlib
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from teachess import __version__

LATEST_URL = "https://api.github.com/repos/Ahgolderos12/teachess/releases/latest"
INSTALLER = "Teachess-instalador.exe"
CHECK_SECONDS = 6 * 3600.0


class UpdateError(Exception):
    """The message is for the player."""


@dataclass(frozen=True)
class Release:
    version: str
    url: str
    size: int
    sha256: str


def version_key(version: str) -> tuple[int, ...]:
    """'v0.10.1' -> (0, 10, 1); anything else -> (), older than every version."""
    parts = version.removeprefix("v").split(".")
    return tuple(int(p) for p in parts) if all(p.isdecimal() for p in parts) else ()


def read_release(data: dict[str, Any]) -> Release | None:
    """The release, or None if it lacks an installer that can be checked."""
    for asset in data.get("assets", []):
        kind, _, digest = str(asset.get("digest") or "").partition(":")
        if asset.get("name") == INSTALLER and kind == "sha256" and digest:
            return Release(
                version=str(data["tag_name"]).removeprefix("v"),
                url=asset["browser_download_url"],
                size=int(asset["size"]),
                sha256=digest,
            )
    return None


def run_installer(path: Path) -> None:
    """Without questions; /OPEN starts Teachess again. It outlives this process, which it closes."""
    flags = getattr(subprocess, "DETACHED_PROCESS", 0)
    flags |= getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen([str(path), "/S", "/OPEN"], creationflags=flags, close_fds=True)


class Updater:
    def __init__(
        self,
        http_client: Callable[[], httpx.Client],
        latest_url: str = LATEST_URL,
        run: Callable[[Path], None] = run_installer,
        clock: Callable[[], float] = time.monotonic,
    ):
        self._http_client = http_client
        self._latest_url = latest_url
        self._run = run
        self._clock = clock
        self._lock = threading.Lock()
        self._checked_at: float | None = None
        self._release: Release | None = None
        self._state = "idle"  # idle, downloading, installing
        self._percent = 0
        self._error: str | None = None

    def status(self) -> dict[str, Any]:
        self._check()
        with self._lock:
            return {
                "current": __version__,
                "latest": self._release.version if self._release else None,
                "state": self._state,
                "percent": self._percent,
                "error": self._error,
            }

    def start(self) -> None:
        """Download and install the new version in the background."""
        self._check()
        with self._lock:
            if self._release is None:
                raise UpdateError("No hay ninguna versión nueva.")
            if self._state != "idle":
                return
            self._state, self._percent, self._error = "downloading", 0, None
            release = self._release
        threading.Thread(target=self._install, args=(release,), name="update", daemon=True).start()

    def _check(self) -> None:
        with self._lock:
            now = self._clock()
            if self._checked_at is not None and now - self._checked_at < CHECK_SECONDS:
                return
            self._checked_at = now  # a failure also waits: there is no hurry
        try:
            with self._http_client() as client:
                response = client.get(self._latest_url, follow_redirects=True)
                release = read_release(response.json()) if response.is_success else None
        except (httpx.HTTPError, ValueError, KeyError):
            return
        newer = release and version_key(release.version) > version_key(__version__)
        with self._lock:
            self._release = release if newer else None

    def _install(self, release: Release) -> None:
        try:
            path = self._download(release)
            with self._lock:
                self._state = "installing"
            self._run(path)
        except (httpx.HTTPError, OSError, UpdateError) as exc:
            reason = str(exc) if isinstance(exc, UpdateError) else "No se ha podido descargar."
            with self._lock:
                self._state, self._error = "idle", f"{reason} Teachess sigue como estaba."

    def _download(self, release: Release) -> Path:
        path = Path(tempfile.mkdtemp(prefix="teachess-update-")) / INSTALLER
        digest = hashlib.sha256()
        done = 0
        with (
            self._http_client() as client,
            client.stream("GET", release.url, follow_redirects=True) as response,
            path.open("wb") as file,
        ):
            response.raise_for_status()
            for chunk in response.iter_bytes(1 << 16):
                file.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                with self._lock:
                    self._percent = min(100, done * 100 // max(release.size, 1))
        if digest.hexdigest() != release.sha256:
            path.unlink()
            raise UpdateError("La descarga no ha llegado bien.")
        return path
