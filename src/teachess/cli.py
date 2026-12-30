"""Command-line entry point."""

import os
import sqlite3
import threading
import webbrowser
from collections.abc import Callable
from contextlib import AbstractContextManager, closing
from dataclasses import replace
from enum import StrEnum
from pathlib import Path
from typing import Annotated, NoReturn

import anthropic
import httpx
import typer
from dotenv import find_dotenv, set_key, unset_key
from fastapi import FastAPI
from rich.console import Console
from rich.progress import Progress as RichProgress

from teachess import __version__
from teachess.accounts import tailscale
from teachess.accounts.backup import BackupService
from teachess.accounts.store import AccountError, AccountStore
from teachess.api.app import ApiConfig, create_app
from teachess.api.hosted import create_hosted_app, invitation_url, public_origin
from teachess.api.jobs import JobError
from teachess.api.refine import Processor
from teachess.api.services import analyse_games
from teachess.api.terminal import SESSION_ENV as TERMINAL_SESSION_ENV
from teachess.coach.agent import Coach, CoachConfig, CoachReply
from teachess.coach.backend import CoachBackend
from teachess.coach.mcp_server import build_server
from teachess.coach.prompts import game_context
from teachess.coach.tools import CoachToolbox
from teachess.config import Settings, SettingsError, load_settings
from teachess.db import repository as repo
from teachess.db.repository import StoredGame
from teachess.engine.analysis import PersistentCacheEngine
from teachess.engine.models import Engine
from teachess.engine.stockfish import StockfishEngine, StockfishNotConfiguredError
from teachess.ingest import chesscom, http, lichess
from teachess.ingest.pgn_file import FetchResult, load_pgn_file
from teachess.report.builder import load_game_report, load_user_report
from teachess.report.render import render_game_report, render_user_report

app = typer.Typer(
    help="Teachess: entrenador de ajedrez que aprende del jugador.",
    no_args_is_help=True,
)


accounts_app = typer.Typer(
    help="Cuentas de un Teachess publicado en internet.", no_args_is_help=True
)
app.add_typer(accounts_app, name="accounts")


class PlatformOption(StrEnum):
    chesscom = "chesscom"
    lichess = "lichess"
    pgn = "pgn"


class ColorOption(StrEnum):
    white = "white"
    black = "black"


# Factories for external resources; tests replace them.
def _http_client() -> httpx.Client:
    return http.make_client()


def _open_engine(settings: Settings) -> AbstractContextManager[Engine]:
    return StockfishEngine(settings.stockfish_path)


def _anthropic_client() -> anthropic.Anthropic:
    return anthropic.Anthropic()


def _run_web(app: FastAPI, host: str, port: int, shared: FastAPI | None = None) -> None:
    """Serve the app. `shared`: the version with accounts, on the next port of this computer."""
    import uvicorn

    if shared is None:
        uvicorn.run(app, host=host, port=port, log_level="warning")
        return
    # Separate ports, never one app that trusts the Host header: the link reaches only this one.
    server = uvicorn.Server(
        uvicorn.Config(shared, host="127.0.0.1", port=port + 1, log_level="warning")
    )
    thread = threading.Thread(target=server.run, name="shared-web")
    thread.start()
    try:
        uvicorn.run(app, host=host, port=port, log_level="warning")
    finally:
        server.should_exit = True
        thread.join()


WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"


def _version_callback(value: bool) -> None:
    if value:
        typer.echo(__version__)
        raise typer.Exit()


@app.callback()
def main(
    version: Annotated[
        bool,
        typer.Option(
            "--version", callback=_version_callback, is_eager=True, help="Muestra la versión."
        ),
    ] = False,
) -> None:
    """Teachess: entrenador de ajedrez que aprende del jugador."""


@app.command("import")
def import_games(
    platform: Annotated[PlatformOption, typer.Option(help="Origen de las partidas.")],
    user: Annotated[
        str | None,
        typer.Option(help="Tu usuario (por defecto, CHESSCOM_USER o LICHESS_USER)."),
    ] = None,
    file: Annotated[
        Path | None, typer.Option(exists=True, dir_okay=False, help="Archivo PGN (con pgn).")
    ] = None,
    color: Annotated[
        ColorOption | None,
        typer.Option(help="Tu color en el PGN si tu nombre no aparece en él."),
    ] = None,
    max_games: Annotated[int, typer.Option(min=1, help="Máximo de partidas a descargar.")] = 50,
) -> None:
    """Importa partidas de Chess.com, Lichess o un archivo PGN."""
    settings = load_settings()
    username = user or _default_user(platform, settings)
    if username is None:
        _fail("Indica el usuario con --user.")

    try:
        if platform is PlatformOption.pgn:
            if file is None:
                _fail("Indica el archivo con --file.")
            own_names = [u for u in (settings.chesscom_user, settings.lichess_user) if u]
            fetched = load_pgn_file(file, username, color.value if color else None, own_names)
        else:
            fetcher = chesscom if platform is PlatformOption.chesscom else lichess
            with _http_client() as client:
                fetched = fetcher.fetch_games(client, username, max_games)
    except http.IngestError as exc:
        _fail(str(exc))
    except (OSError, UnicodeDecodeError) as exc:
        _fail(f"No se pudo leer el archivo PGN: {exc}")

    with closing(repo.connect(settings.db_path)) as conn:
        _store(conn, fetched)


def _default_user(platform: PlatformOption, settings: Settings) -> str | None:
    if platform is PlatformOption.chesscom:
        return settings.chesscom_user
    if platform is PlatformOption.lichess:
        return settings.lichess_user
    return None


def _store(conn: sqlite3.Connection, fetched: FetchResult) -> None:
    new = sum(repo.insert_game(conn, game) for game in fetched.games)
    typer.echo(
        f"Partidas nuevas: {new} · ya importadas: {len(fetched.games) - new} · "
        f"descartadas: {fetched.skipped} (no estándar, inválidas o sin tu participación)."
    )


@app.command()
def analyze(
    game: Annotated[int | None, typer.Option(help="ID de una partida.")] = None,
    user: Annotated[str | None, typer.Option(help="Analiza las partidas de este usuario.")] = None,
    depth: Annotated[
        int | None, typer.Option(min=1, help="Profundidad de Stockfish (TEACHESS_DEPTH).")
    ] = None,
    reanalyze: Annotated[
        bool, typer.Option(help="Vuelve a analizar partidas ya analizadas.")
    ] = False,
) -> None:
    """Analiza partidas importadas con Stockfish."""
    _require_one(game, user)
    try:
        settings = load_settings()
    except SettingsError as exc:
        _fail(str(exc))
    search_depth = depth or settings.engine_depth

    with closing(repo.connect(settings.db_path)) as conn:
        games = _games_to_analyse(conn, game, user, reanalyze)
        if not games:
            typer.echo("No hay partidas pendientes de analizar.")
            return
    try:
        with RichProgress() as bar:
            task = bar.add_task("Analizando…", total=len(games))
            analyse_games(
                settings.db_path,
                lambda: _open_engine(settings),
                [stored.id for stored in games],
                search_depth,
                lambda current, total, message: bar.update(task, completed=current),
                settings.analysis_workers,
            )
    except JobError as exc:
        _fail(str(exc))
    typer.echo(f"Partidas analizadas: {len(games)} (profundidad {search_depth}).")


def _games_to_analyse(
    conn: sqlite3.Connection, game_id: int | None, user: str | None, reanalyze: bool
) -> list[StoredGame]:
    if game_id is None:
        return repo.list_games(conn, username=user, pending_only=not reanalyze)
    stored = repo.get_game(conn, game_id)
    if stored is None:
        _fail(f"No existe la partida {game_id}.")
    if stored.analyzed_depth is not None and not reanalyze:
        typer.echo(
            f"La partida {game_id} ya está analizada (profundidad {stored.analyzed_depth}); "
            "usa --reanalyze para repetir."
        )
        return []
    return [stored]


@app.command()
def report(
    game: Annotated[int | None, typer.Option(help="ID de una partida.")] = None,
    user: Annotated[str | None, typer.Option(help="Informe global de este usuario.")] = None,
) -> None:
    """Muestra el informe de errores de una partida o de un usuario."""
    _require_one(game, user)
    console = Console()
    with closing(repo.connect(load_settings().db_path)) as conn:
        if game is not None:
            game_report = load_game_report(conn, game)
            if game_report is None:
                _fail(f"La partida {game} no existe o no está analizada.")
            render_game_report(game_report, console)
        else:
            assert user is not None
            render_user_report(load_user_report(conn, user), console)


TOOL_LABELS = {
    "get_game_summary": "resumen de la partida",
    "get_critical_moments": "momentos críticos",
    "get_move": "jugada de la partida",
    "evaluate_position": "Stockfish: posición",
    "evaluate_move": "Stockfish: jugada",
}
EXIT_WORDS = {"salir", "exit", "quit"}


@app.command()
def coach(
    game: Annotated[int, typer.Option(help="ID de una partida ya analizada.")],
) -> None:
    """Conversa con el coach (Claude) sobre una partida analizada."""
    try:
        settings = load_settings()
    except SettingsError as exc:
        _fail(str(exc))
    console = Console()
    with closing(repo.connect(settings.db_path)) as conn:
        game_report = load_game_report(conn, game)
        if game_report is None:
            _fail(f"La partida {game} no existe o no está analizada.")
        # Same depth as the stored analysis, so the game's positions come from the cache.
        depth = game_report.stored.analyzed_depth or settings.engine_depth
        try:
            with _open_engine(settings) as stockfish:
                toolbox = CoachToolbox(
                    game_report,
                    repo.get_move_analysis(conn, game),
                    PersistentCacheEngine(stockfish, conn),
                    depth,
                )
                context = game_context(
                    toolbox.game_summary(), toolbox.critical_moments("inaccuracy")
                )
                session = Coach(
                    _anthropic_client(),
                    toolbox,
                    CoachConfig(model=settings.model, effort=settings.effort),
                    context,
                )
                game_info = game_report.stored.game
                console.print(
                    f"[bold]Coach de Teachess[/bold] · partida #{game}: "
                    f"{game_info.white} vs {game_info.black} · modelo {settings.model}"
                )
                console.print("Escribe tu pregunta (`salir` para terminar).", style="dim")
                _chat(session, console)
        except StockfishNotConfiguredError as exc:
            _fail(str(exc))
    usage = session.usage
    console.print(
        f"Tokens: entrada {usage.input_tokens} (caché {usage.cache_read_tokens}), "
        f"salida {usage.output_tokens}.",
        style="dim",
    )


@app.command("mcp")
def mcp_server() -> None:
    """Servidor MCP (stdio) con las herramientas del coach, para usarlo desde Claude Code."""
    try:
        settings = load_settings()
    except SettingsError as exc:
        _fail(str(exc))
    # stdout belongs to the MCP protocol: nothing else may be printed there.
    backend = CoachBackend(settings.db_path, settings.engine_depth, lambda: _open_engine(settings))
    server = build_server(backend)
    if session := os.environ.get(TERMINAL_SESSION_ENV):  # started from the web's Teacher tab
        backend.announce_mcp_ready(session)
    try:
        server.run("stdio")
    finally:
        backend.close()


def web_config(settings: Settings, allowed_hosts: list[str]) -> ApiConfig:
    api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    return ApiConfig(
        db_path=settings.db_path,
        engine_depth=settings.engine_depth,
        open_engine=lambda: _open_engine(settings),
        http_client=_http_client,
        stockfish_configured=_stockfish_configured(settings),
        model=settings.model,
        effort=settings.effort,
        default_users={"chesscom": settings.chesscom_user, "lichess": settings.lichess_user},
        anthropic_client=_anthropic_client if api_key else None,
        static_dir=WEB_DIST,
        allowed_hosts=allowed_hosts,
        sync_hours=settings.sync_hours,
        teacher_model=settings.teacher_model,
        analysis_workers=settings.analysis_workers,
    )


@app.command()
def serve(
    host: Annotated[str, typer.Option(help="Dirección (por defecto, solo este equipo).")] = (
        "127.0.0.1"
    ),
    port: Annotated[int, typer.Option(min=1, max=65535, help="Puerto.")] = 8000,
    open_browser: Annotated[bool, typer.Option(help="Abre la web en el navegador.")] = True,
    public_url: Annotated[
        str | None,
        typer.Option(
            envvar="TEACHESS_PUBLIC_URL",
            help="Dirección https con la que se publica en internet: exige entrar con una cuenta.",
        ),
    ] = None,
) -> None:
    """Abre la aplicación web de Teachess."""
    try:
        settings = load_settings()
    except SettingsError as exc:
        _fail(str(exc))
    if not (WEB_DIST / "index.html").is_file():
        typer.echo(
            "Aviso: la web no está compilada; solo funcionará la API. "
            "Compílala con: cd web && npm install && npm run build",
            err=True,
        )
    allowed_hosts = ["*"] if host in ("0.0.0.0", "::") else ["127.0.0.1", "localhost", host]
    config = web_config(settings, allowed_hosts)
    if public_url:
        try:
            web_app = _hosted_app(settings, config, public_url)
        except AccountError as exc:
            _fail(str(exc))
        typer.echo(f"Teachess con cuentas para {public_url}, en el puerto {port}.")
        _run_web(web_app, host, port)
        return
    shared = None
    if settings.share_url:
        config = replace(config, processor=Processor())  # both apps take turns
        try:
            shared = _hosted_app(settings, config, settings.share_url, owner_db=settings.db_path)
        except AccountError as exc:
            _fail(str(exc))
        typer.echo(f"Compartido con cuentas en {settings.share_url}")
    web_app = create_app(config)
    url = f"http://{'127.0.0.1' if host in ('0.0.0.0', '::') else host}:{port}"
    typer.echo(f"Teachess en {url} (Ctrl+C para cerrar)")
    if open_browser:
        threading.Timer(1.0, webbrowser.open, args=(url,)).start()
    if shared is None:
        _run_web(web_app, host, port)
    else:
        _run_web(web_app, host, port, shared)


def _env_file() -> Path:
    """The .env that `load_settings` reads; if there is none, where it will look for it."""
    return Path(find_dotenv() or WEB_DIST.parent.parent / ".env")


def _hosted_app(
    settings: Settings, config: ApiConfig, public_url: str, owner_db: Path | None = None
) -> FastAPI:
    store = AccountStore(settings.accounts_dir, owner_db=owner_db, backups=settings.backup_dir)
    backups = BackupService(store.databases, settings.backup_dir)
    return create_hosted_app(store, config, public_url, backups=backups)


@app.command()
def share(
    off: Annotated[bool, typer.Option("--off", help="Deja de compartir.")] = False,
    port: Annotated[int, typer.Option(min=1, max=65534, help="Puerto de Teachess.")] = 8000,
) -> None:
    """Comparte este Teachess con un enlace de Tailscale. Quien entra necesita una cuenta."""
    env_file = _env_file()
    try:
        settings = load_settings()
        if off:
            if env_file.is_file():
                unset_key(env_file, "TEACHESS_SHARE_URL")
            tailscale.close_funnel()
            typer.echo("Teachess ya no se comparte. Las cuentas y sus partidas siguen guardadas.")
            return
        tailscale.find_cli()
        store = AccountStore(settings.accounts_dir)
        if not any(account.owner for account in store.list()):
            typer.echo("Elige tu usuario y tu contraseña para entrar desde fuera de este equipo.")
            owner = store.create(
                typer.prompt("Usuario"),
                typer.prompt(
                    "Contraseña (10 caracteres o más, no se ve al escribir)",
                    hide_input=True,
                    confirmation_prompt="Repite la contraseña",
                ),
                owner=True,
                chesscom=settings.chesscom_user,
                lichess=settings.lichess_user,
            )
            typer.echo(f"Cuenta «{owner.username}» creada: verás las mismas partidas que aquí.")
        url = tailscale.open_funnel(port + 1, typer.echo)
        set_key(env_file, "TEACHESS_SHARE_URL", url)
        invitation = invitation_url(public_origin(url), store.invite())
    except (AccountError, SettingsError) as exc:
        _fail(str(exc))
    typer.echo(f"\nTu enlace: {url} (la primera vez puede tardar unos 10 minutos en funcionar)")
    typer.echo(f"Invitación para una persona, vale 7 días:\n{invitation}")
    typer.echo("Puedes crear más invitaciones en ese enlace, en Cuenta.")


# --- accounts of a published Teachess -------------------------------------------------


@accounts_app.command("create")
def create_account(
    username: Annotated[str, typer.Argument(help="Usuario para entrar.")],
    password: Annotated[
        str,
        typer.Option(
            prompt="Contraseña", confirmation_prompt="Repite la contraseña", hide_input=True
        ),
    ],
    owner: Annotated[bool, typer.Option(help="Puede invitar y borrar cuentas.")] = False,
    database: Annotated[
        Path | None,
        typer.Option(help="Base de datos de Teachess que se copia a la cuenta (no se modifica)."),
    ] = None,
    chesscom_user: Annotated[str | None, typer.Option("--chesscom")] = None,
    lichess_user: Annotated[str | None, typer.Option("--lichess")] = None,
) -> None:
    """Crea una cuenta, opcionalmente con los datos que ya tenías en tu equipo."""
    store = _account_store()
    try:
        account = store.create(
            username, password, owner=owner, chesscom=chesscom_user, lichess=lichess_user
        )
        if database is not None:
            try:
                store.import_data(account, database)
            except AccountError:
                store.delete(account.id)  # nothing half done: the command can be repeated
                store.purge_data()
                raise
    except AccountError as exc:
        _fail(str(exc))
    typer.echo(f"Cuenta «{account.username}» creada.")
    if database is not None:
        with closing(repo.connect(store.db_path(account))) as conn:
            typer.echo(f"Partidas copiadas: {len(repo.list_games(conn))}.")


@accounts_app.command("invite")
def invite_person(
    public_url: Annotated[str, typer.Option(envvar="TEACHESS_PUBLIC_URL")],
) -> None:
    """Muestra un enlace para que una persona cree su cuenta (vale 7 días y un solo uso)."""
    try:
        typer.echo(invitation_url(public_origin(public_url), _account_store().invite()))
    except AccountError as exc:
        _fail(str(exc))


@accounts_app.command("password")
def reset_password(
    username: str,
    password: Annotated[
        str,
        typer.Option(
            prompt="Contraseña nueva", confirmation_prompt="Repite la contraseña", hide_input=True
        ),
    ],
) -> None:
    """Cambia la contraseña de una cuenta y cierra sus sesiones."""
    store = _account_store()
    account = store.find(username)
    if account is None:
        _fail(f"No existe la cuenta «{username}».")
    try:
        store.set_password(account.id, password)
    except AccountError as exc:
        _fail(str(exc))
    typer.echo("Contraseña cambiada.")


def _account_store() -> AccountStore:
    try:
        return AccountStore(load_settings().accounts_dir)
    except SettingsError as exc:
        _fail(str(exc))


def _stockfish_configured(settings: Settings) -> bool:
    return settings.stockfish_path is not None and settings.stockfish_path.is_file()


def _chat(session: Coach, console: Console) -> None:
    def show_text(text: str) -> None:
        console.print(text, end="", markup=False, highlight=False, soft_wrap=True)

    def show_tool(name: str) -> None:
        console.print(f"\n· consultando {TOOL_LABELS.get(name, name)}…", style="dim", end="")

    while True:
        try:
            question = console.input("\n[bold]Tú:[/bold] ").strip()
        except (EOFError, KeyboardInterrupt):
            console.print()
            return
        if not question:
            continue
        if question.lower() in EXIT_WORDS:
            return
        console.print("\n[bold green]Coach:[/bold green] ", end="")
        reply = _ask(session, question, show_text, show_tool, console)
        console.print()
        if reply is not None:
            _show_reply_notes(reply, console)


def _ask(
    session: Coach,
    question: str,
    show_text: Callable[[str], None],
    show_tool: Callable[[str], None],
    console: Console,
) -> CoachReply | None:
    """One coach turn. Recoverable API errors are shown and the chat goes on."""
    try:
        return session.ask(question, on_text=show_text, on_tool=show_tool)
    except anthropic.AuthenticationError:
        _fail("\nLa clave de Anthropic no es válida. Revisa ANTHROPIC_API_KEY en el archivo .env.")
    except TypeError as exc:
        if "authentication" not in str(exc):
            raise
        _fail("\nFalta la clave de Anthropic: configura ANTHROPIC_API_KEY en el archivo .env.")
    except anthropic.RateLimitError:
        console.print("\nDemasiadas peticiones seguidas; espera un poco y repite.", style="yellow")
    except anthropic.APIConnectionError:
        console.print("\nNo hay conexión con la API de Anthropic.", style="yellow")
    except anthropic.APIStatusError as exc:
        console.print(f"\nError de la API de Anthropic ({exc.status_code}).", style="yellow")
    return None


def _show_reply_notes(reply: CoachReply, console: Console) -> None:
    if reply.refused:
        console.print(
            "El modelo no ha respondido a esta pregunta. Prueba a reformularla.", style="yellow"
        )
    elif reply.truncated:
        console.print("(Respuesta cortada por longitud; pide que continúe.)", style="dim")


def _require_one(game: int | None, user: str | None) -> None:
    if (game is None) == (user is None):
        _fail("Indica --game o --user (solo uno).")


def _fail(message: str) -> NoReturn:
    typer.echo(message, err=True)
    raise typer.Exit(1)
