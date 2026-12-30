"""Updating the installed program from the web."""

import hashlib
import time
import tomllib
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from teachess import __version__
from teachess.api.app import ApiConfig, create_app
from teachess.ingest.http import make_client
from teachess.update import INSTALLER, Updater, version_key
from tests.test_api import config  # noqa: F401 - fixture

NEW = b"new installer"


def release(version: str = "v99.0.0", content: bytes = NEW, **asset: Any) -> dict[str, Any]:
    return {
        "tag_name": version,
        "assets": [
            {
                "name": INSTALLER,
                "browser_download_url": "https://example.org/installer",
                "size": len(content),
                "digest": f"sha256:{hashlib.sha256(content).hexdigest()}",
                **asset,
            }
        ],
    }


class GitHub:
    def __init__(self, latest: dict[str, Any] | None) -> None:
        self.latest = latest
        self.ran: list[bytes] = []

    def answer(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/installer":
            return httpx.Response(200, content=NEW)
        return httpx.Response(200, json=self.latest) if self.latest else httpx.Response(404)

    def updater(self) -> Updater:
        return Updater(
            lambda: make_client(httpx.MockTransport(self.answer)),
            run=lambda path: self.ran.append(path.read_bytes()),
        )


def finished(updater: Updater) -> dict[str, Any]:
    deadline = time.monotonic() + 5
    while (status := updater.status())["state"] == "downloading" and time.monotonic() < deadline:
        time.sleep(0.01)
    return status


def test_versions_are_compared_as_numbers() -> None:
    assert version_key("v0.10.0") > version_key("0.9.1") > version_key("nightly")
    with open("pyproject.toml", "rb") as file:  # the installer takes its version from there
        assert tomllib.load(file)["project"]["version"] == __version__


@pytest.mark.parametrize(
    "latest", [None, release(f"v{__version__}"), release("v0.0.1"), release(digest=None)]
)
def test_nothing_to_install(latest: dict[str, Any] | None) -> None:
    assert GitHub(latest).updater().status()["latest"] is None


def test_new_version_is_downloaded_and_run() -> None:
    github = GitHub(release())
    updater = github.updater()
    assert updater.status()["latest"] == "99.0.0"
    updater.start()
    assert finished(updater)["state"] == "installing"
    assert github.ran == [NEW]


def test_damaged_download_is_never_run() -> None:
    github = GitHub(release(content=b"what GitHub announced"))
    updater = github.updater()
    updater.start()
    status = finished(updater)
    assert status["state"] == "idle" and "no ha llegado bien" in status["error"]
    assert github.ran == []


def test_only_the_installed_program_updates_itself(config: ApiConfig) -> None:  # noqa: F811
    with TestClient(create_app(config)) as client:
        assert client.get("/api/status").json()["updates"] is False
        assert client.post("/api/update").status_code in (404, 405)
    installed = replace(config, updater=GitHub(None).updater())
    with TestClient(create_app(installed)) as client:
        assert client.get("/api/status").json()["updates"] is True
        assert client.post("/api/update").status_code == 409  # up to date
        other = {"Origin": "https://example.org"}
        assert client.post("/api/update", headers=other).status_code == 403
