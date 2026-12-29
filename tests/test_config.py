from pathlib import Path

import pytest

from teachess.config import (
    DEFAULT_DB_PATH,
    DEFAULT_EFFORT,
    DEFAULT_ENGINE_DEPTH,
    DEFAULT_MODEL,
    SettingsError,
    default_workers,
    load_settings,
)


def test_load_settings_reads_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STOCKFISH_PATH", "C:/sf/stockfish.exe")
    monkeypatch.setenv("CHESSCOM_USER", "someone")
    monkeypatch.setenv("LICHESS_USER", "  ")
    settings = load_settings()
    assert settings.stockfish_path == Path("C:/sf/stockfish.exe")
    assert settings.chesscom_user == "someone"
    assert settings.lichess_user is None


def test_db_and_depth_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEACHESS_DB", "")
    monkeypatch.setenv("TEACHESS_DEPTH", "")
    settings = load_settings()
    assert settings.db_path == DEFAULT_DB_PATH
    assert settings.engine_depth == DEFAULT_ENGINE_DEPTH


def test_db_and_depth_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEACHESS_DB", "other.sqlite")
    monkeypatch.setenv("TEACHESS_DEPTH", "12")
    settings = load_settings()
    assert settings.db_path == Path("other.sqlite")
    assert settings.engine_depth == 12


def test_coach_model_and_effort(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEACHESS_MODEL", "")
    monkeypatch.setenv("TEACHESS_EFFORT", "")
    settings = load_settings()
    assert (settings.model, settings.effort) == (DEFAULT_MODEL, DEFAULT_EFFORT)

    monkeypatch.setenv("TEACHESS_MODEL", "claude-sonnet-5-5")
    monkeypatch.setenv("TEACHESS_EFFORT", "high")
    settings = load_settings()
    assert (settings.model, settings.effort) == ("claude-sonnet-5-5", "high")


def test_invalid_effort_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEACHESS_EFFORT", "turbo")
    with pytest.raises(SettingsError, match="TEACHESS_EFFORT"):
        load_settings()


@pytest.mark.parametrize(("value", "hours"), [("", 6.0), ("0", 0.0), ("1,5", 1.5), ("12", 12.0)])
def test_sync_hours(monkeypatch: pytest.MonkeyPatch, value: str, hours: float) -> None:
    monkeypatch.setenv("TEACHESS_SYNC_HOURS", value)
    assert load_settings().sync_hours == hours


@pytest.mark.parametrize("value", ["-1", "nunca"])
def test_invalid_sync_hours(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    monkeypatch.setenv("TEACHESS_SYNC_HOURS", value)
    with pytest.raises(SettingsError, match="TEACHESS_SYNC_HOURS"):
        load_settings()


def test_analysis_workers(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEACHESS_WORKERS", "")
    assert load_settings().analysis_workers == default_workers()
    monkeypatch.setenv("TEACHESS_WORKERS", "3")
    assert load_settings().analysis_workers == 3


@pytest.mark.parametrize(("cpus", "workers"), [(None, 1), (1, 1), (4, 2), (16, 8), (64, 8)])
def test_default_workers(monkeypatch: pytest.MonkeyPatch, cpus: int | None, workers: int) -> None:
    monkeypatch.setattr("teachess.config.os.cpu_count", lambda: cpus)
    assert default_workers() == workers


@pytest.mark.parametrize("value", ["0", "-2", "1.5", "muchos"])
def test_invalid_workers(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    monkeypatch.setenv("TEACHESS_WORKERS", value)
    with pytest.raises(SettingsError, match="TEACHESS_WORKERS"):
        load_settings()
