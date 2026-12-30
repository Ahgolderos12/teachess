"""The public link of a Teachess that runs on the owner's computer: Tailscale Funnel.

Tailscale gives the computer an https address and forwards it to a local port, without
touching the router. The free Personal plan includes it. Visitors do not install anything.
"""

import json
import re
import shutil
import subprocess
import webbrowser
from collections.abc import Callable
from pathlib import Path
from typing import Any

from teachess.accounts.store import AccountError

DEVICE_NAME = "teachess"  # the address is public: better this than the computer's own name
_WINDOWS_CLI = Path(r"C:\Program Files\Tailscale\tailscale.exe")
_CONSENT_LINK = re.compile(r"https://login\.tailscale\.com/\S+")


def find_cli() -> str:
    found = shutil.which("tailscale") or (str(_WINDOWS_CLI) if _WINDOWS_CLI.is_file() else None)
    if found is None:
        raise AccountError("Falta Tailscale. Instálalo desde https://tailscale.com/download")
    return found


def open_funnel(port: int, say: Callable[[str], None]) -> str:
    """Publish the local port and return its https address. It stays on after a restart."""
    cli = find_cli()
    _status(cli)
    _run([cli, "set", f"--hostname={DEVICE_NAME}"])
    process = subprocess.Popen(
        [cli, "funnel", "--bg", str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert process.stdout is not None
    output: list[str] = []
    for line in process.stdout:  # the first time it waits until the owner allows it
        output.append(line.strip())
        if link := _CONSENT_LINK.search(line):
            say(f"Tailscale te pide permiso para crear el enlace. Acéptalo aquí: {link.group()}")
            webbrowser.open(link.group())
    if process.wait() != 0:
        raise AccountError("Tailscale no ha podido crear el enlace: " + " ".join(output)[-300:])
    name = str(_status(cli)["Self"].get("DNSName", "")).rstrip(".")
    if not name:
        raise AccountError("Tailscale no ha dado una dirección. Activa MagicDNS en su web.")
    return f"https://{name}"


def close_funnel() -> None:
    _run([find_cli(), "funnel", "reset"])


def _status(cli: str) -> dict[str, Any]:
    result = _capture([cli, "status", "--json"])
    try:
        status: dict[str, Any] = json.loads(result.stdout)
    except ValueError:
        status = {}
    if status.get("BackendState") != "Running":
        raise AccountError("Abre Tailscale, inicia sesión y vuelve a probar.")
    return status


def _run(command: list[str]) -> None:
    result = _capture(command)
    if result.returncode != 0:
        raise AccountError(f"Tailscale ha respondido: {(result.stderr or result.stdout).strip()}")


def _capture(command: list[str]) -> subprocess.CompletedProcess[str]:
    # Tailscale writes UTF-8 whatever the console of Windows uses.
    return subprocess.run(command, capture_output=True, encoding="utf-8", errors="replace")
