"""Teachess published on the internet: sign-in in front of one private app per person.

Every account gets its own instance of the local application (`create_app`) over its own
database. This module only decides who is asking and hands the request to their instance, so
an API route cannot reach somebody else's data by mistake. Without a session only the static
web and the sign-in routes answer.

The Teacher's terminal and the paid coach stay off: they would run on the owner's Claude
subscription or API key on behalf of other people.
"""

import asyncio
import threading
import time
from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from dataclasses import dataclass, replace
from typing import Any
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import HTTPConnection
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from teachess.accounts.backup import BackupService
from teachess.accounts.store import SESSION_SECONDS, Account, AccountError, AccountStore
from teachess.api.app import ApiConfig, create_app, mount_web
from teachess.api.jobs import JobManager
from teachess.api.refine import Processor

COOKIE = "teachess_session"
MAX_FAILURES = 5  # per person and address, within the window
MAX_FAILURES_PER_ADDRESS = 30
FAILURE_WINDOW_SECONDS = 15 * 60
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


# --- request bodies -----------------------------------------------------------------


class LoginRequest(BaseModel):
    username: str = Field(max_length=100)
    password: str = Field(max_length=200)


class PlayersRequest(BaseModel):
    chesscom: str | None = Field(default=None, max_length=100)
    lichess: str | None = Field(default=None, max_length=100)


class SignUpRequest(PlayersRequest, LoginRequest):
    invitation: str = Field(max_length=100)


class PasswordRequest(BaseModel):
    current: str = Field(max_length=200)
    new: str = Field(max_length=200)


# --- one running app per account --------------------------------------------------------


@dataclass
class _Running:
    app: FastAPI
    lifespan: AbstractAsyncContextManager[Any]
    jobs: JobManager


class PersonalApps:
    def __init__(
        self, store: AccountStore, base: ApiConfig, new_jobs: Callable[[], JobManager] = JobManager
    ):
        self._store = store
        self._base = replace(
            base,
            anthropic_client=None,
            teacher_enabled=False,
            editable_players=False,
            static_dir=None,
            # One background refinement at a time for everybody.
            processor=base.processor or Processor(),
        )
        self._new_jobs = new_jobs
        self._running: dict[str, _Running] = {}
        self._lock = asyncio.Lock()

    async def get(self, account: Account) -> FastAPI:
        async with self._lock:
            running = self._running.get(account.id)
            if running is None:
                running = await self._start(account)
            return running.app

    async def _start(self, account: Account) -> _Running:
        jobs = self._new_jobs()
        app = create_app(
            replace(
                self._base,
                db_path=self._store.db_path(account),
                default_users={"chesscom": account.chesscom, "lichess": account.lichess},
                job_manager=jobs,
            )
        )
        running = _Running(app, app.router.lifespan_context(app), jobs)
        await running.lifespan.__aenter__()
        self._running[account.id] = running
        return running

    async def stop(self, account_id: str) -> JobManager | None:
        """Close an account's app. It starts again, with fresh settings, when next used."""
        async with self._lock:
            running = self._running.pop(account_id, None)
        if running is None:
            return None
        await running.lifespan.__aexit__(None, None, None)
        return running.jobs

    async def start_all(self) -> None:
        for account in await run_in_threadpool(self._store.list):
            await self.get(account)

    async def stop_all(self) -> None:
        for account_id in list(self._running):
            await self.stop(account_id)


class LoginLimiter:
    """Slows down password guessing. In memory: a restart forgives everybody."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._failures: dict[tuple[str, ...], list[float]] = {}
        self._lock = threading.Lock()

    def blocked(self, address: str, username: str) -> bool:
        with self._lock:
            return (
                self._count((address, username.strip().lower())) >= MAX_FAILURES
                or self._count((address,)) >= MAX_FAILURES_PER_ADDRESS
            )

    def failed(self, address: str, username: str) -> None:
        with self._lock:
            for key in list(self._failures):
                self._count(key)  # forget what is too old
            for key in ((address, username.strip().lower()), (address,)):
                self._failures.setdefault(key, []).append(self._clock())

    def _count(self, key: tuple[str, ...]) -> int:
        since = self._clock() - FAILURE_WINDOW_SECONDS
        recent = [t for t in self._failures.get(key, []) if t > since]
        if recent:
            self._failures[key] = recent
        else:
            self._failures.pop(key, None)
        return len(recent)


# --- application ---------------------------------------------------------------------


def create_hosted_app(
    store: AccountStore,
    base: ApiConfig,
    public_url: str,
    new_jobs: Callable[[], JobManager] = JobManager,
    backups: BackupService | None = None,
) -> FastAPI:
    origin = public_origin(public_url)
    secure = origin.startswith("https://")
    host = urlsplit(origin).hostname or ""
    base = replace(base, allowed_hosts=[host])
    apps = PersonalApps(store, base, new_jobs)
    limiter = LoginLimiter()
    cleanups: set[asyncio.Task[None]] = set()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        await run_in_threadpool(store.purge_data)
        await apps.start_all()
        if backups is not None:
            backups.start()
        yield
        if backups is not None:
            backups.stop()
        await apps.stop_all()

    app = FastAPI(
        title="Teachess", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan
    )
    app.add_middleware(_Guard, origin=origin)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[host])

    def current(request: HTTPConnection) -> Account | None:
        token = request.cookies.get(COOKIE)
        return store.session_account(token) if token else None

    def required(request: Request, *, owner: bool = False) -> Account:
        account = current(request)
        if account is None:
            raise HTTPException(401, "Entra en tu cuenta para continuar.")
        if owner and not account.owner:
            raise HTTPException(403, "Solo puede hacerlo quien administra Teachess.")
        return account

    def sign_in(response: Response, account: Account) -> dict[str, Any]:
        response.set_cookie(
            COOKIE,
            store.open_session(account.id),
            max_age=SESSION_SECONDS,
            httponly=True,
            secure=secure,
            samesite="lax",
        )
        return _me(account)

    @app.get("/api/auth/me")
    def me(request: Request) -> dict[str, Any]:
        return _me(current(request))

    @app.post("/api/auth/login")
    def login(body: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
        address = request.client.host if request.client else ""
        if limiter.blocked(address, body.username):
            raise HTTPException(429, "Demasiados intentos. Espera 15 minutos y vuelve a probar.")
        account = store.check_password(body.username, body.password)
        if account is None:
            limiter.failed(address, body.username)
            raise HTTPException(401, "El usuario o la contraseña no son correctos.")
        return sign_in(response, account)

    @app.post("/api/auth/logout")
    def logout(request: Request, response: Response) -> dict[str, Any]:
        if token := request.cookies.get(COOKIE):
            store.close_session(token)
        response.delete_cookie(COOKIE)
        return _me(None)

    @app.post("/api/auth/signup", status_code=201)
    def sign_up(body: SignUpRequest, request: Request, response: Response) -> dict[str, Any]:
        address = request.client.host if request.client else ""
        if limiter.blocked(address, ""):
            raise HTTPException(429, "Demasiados intentos. Espera 15 minutos y vuelve a probar.")
        try:
            account = store.create(
                body.username,
                body.password,
                chesscom=body.chesscom,
                lichess=body.lichess,
                invitation=body.invitation,
            )
        except AccountError as exc:
            limiter.failed(address, "signup")
            raise HTTPException(400, str(exc)) from None
        return sign_in(response, account)

    @app.post("/api/auth/password")
    def change_password(
        body: PasswordRequest, request: Request, response: Response
    ) -> dict[str, Any]:
        account = required(request)
        address = request.client.host if request.client else ""
        if limiter.blocked(address, account.username):
            raise HTTPException(429, "Demasiados intentos. Espera 15 minutos y vuelve a probar.")
        if store.check_password(account.username, body.current) is None:
            limiter.failed(address, account.username)
            raise HTTPException(400, "La contraseña actual no es correcta.")
        try:
            store.set_password(account.id, body.new)
        except AccountError as exc:
            raise HTTPException(400, str(exc)) from None
        return sign_in(response, account)

    @app.put("/api/auth/players")
    async def set_players(body: PlayersRequest, request: Request) -> dict[str, Any]:
        """Change whose games are imported. The next request starts the app with them."""
        account = await run_in_threadpool(required, request)
        try:
            await run_in_threadpool(store.set_players, account.id, body.chesscom, body.lichess)
        except AccountError as exc:
            raise HTTPException(400, str(exc)) from None
        await apps.stop(account.id)
        return _me(await run_in_threadpool(current, request))

    @app.post("/api/auth/invitations", status_code=201)
    def invite(request: Request) -> dict[str, Any]:
        required(request, owner=True)
        return {"url": invitation_url(origin, store.invite())}

    @app.get("/api/auth/accounts")
    def accounts(request: Request) -> dict[str, Any]:
        required(request, owner=True)
        return {
            "accounts": [
                {"username": a.username, "owner": a.owner, "created_at": a.created_at}
                for a in store.list()
            ]
        }

    @app.delete("/api/auth/accounts/{username}")
    async def delete_account(username: str, request: Request) -> dict[str, Any]:
        me = await run_in_threadpool(lambda: required(request, owner=True))
        target = await run_in_threadpool(store.find, username)
        if target is None:
            raise HTTPException(404, "Esa cuenta no existe.")
        if target.id == me.id:
            raise HTTPException(400, "No puedes borrar tu propia cuenta desde aquí.")
        await run_in_threadpool(store.delete, target.id)
        jobs = await apps.stop(target.id)
        await run_in_threadpool(store.purge_data)
        if jobs is not None:
            # A job still running could write the file again: delete it once more afterwards.
            task = asyncio.create_task(_purge_after(jobs, store))
            cleanups.add(task)
            task.add_done_callback(cleanups.discard)
        return {"deleted": True}

    static = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    mount_web(static, base.static_dir)

    async def dispatch(scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":  # the only WebSocket is the Teacher's terminal
            await send({"type": "websocket.close", "code": 1008})
            return
        if not scope["path"].startswith("/api/"):
            await static(scope, receive, send)
            return
        account = await run_in_threadpool(current, HTTPConnection(scope))
        if account is None:
            response = JSONResponse({"detail": "Entra en tu cuenta para continuar."}, 401)
            await response(scope, receive, send)
            return
        personal = await apps.get(account)
        await personal(scope, receive, send)

    app.mount("/", dispatch)
    return app


def public_origin(url: str) -> str:
    """Scheme and host of the public address. Plain http is only for trying it locally."""
    parts = urlsplit(url.strip())
    local = parts.hostname in ("127.0.0.1", "localhost")
    if not parts.hostname or parts.scheme not in (("http", "https") if local else ("https",)):
        raise AccountError("La dirección pública debe empezar por https://.")
    if parts.path.strip("/") or parts.query or parts.fragment or parts.username:
        raise AccountError("La dirección pública es solo el dominio, sin nada detrás.")
    return f"{parts.scheme}://{parts.netloc.lower()}"


def invitation_url(origin: str, token: str) -> str:
    # After the #, the token never reaches the server's logs.
    return f"{origin}/invitation#{token}"


def _me(account: Account | None) -> dict[str, Any]:
    user = account and {
        "username": account.username,
        "owner": account.owner,
        "chesscom": account.chesscom,
        "lichess": account.lichess,
    }
    return {"accounts": True, "user": user}


async def _purge_after(jobs: JobManager, store: AccountStore) -> None:
    await run_in_threadpool(jobs.shutdown, True)
    await run_in_threadpool(store.purge_data)


class _Guard:
    """Refuses writes that come from another site, and adds the security headers."""

    def __init__(self, app: ASGIApp, origin: str):
        self._app = app
        self._origin = origin

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Frame-Options"] = "DENY"
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "same-origin"
                if scope["path"].startswith("/api/"):
                    headers["Cache-Control"] = "no-store"
            await send(message)

        origin = Headers(scope=scope).get("origin")
        if scope["method"] not in _SAFE_METHODS and origin not in (None, self._origin):
            refused = JSONResponse({"detail": "Petición de otra web rechazada."}, 403)
            await refused(scope, receive, send_with_headers)
            return
        await self._app(scope, receive, send_with_headers)
