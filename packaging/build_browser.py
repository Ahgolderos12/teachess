"""Build the Teachess that runs whole inside a web page: static files, no server.

Needs node; Python only uses its standard library. The versions are those of uv.lock and
web/package-lock.json.
Usage: python3 packaging/build_browser.py [--base /teachess/]  ->  web/dist-browser
"""

import argparse
import hashlib
import io
import os
import re
import shutil
import subprocess
import tarfile
import tomllib
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
WORK = ROOT / "build" / "browser"
DOWNLOADS = ROOT / "build" / "downloads"
OUT = WEB / "dist-browser"
PYODIDE = WEB / "node_modules" / "pyodide"
STOCKFISH = WEB / "node_modules" / "stockfish"
NPX = shutil.which("npx") or "npx"  # on Windows it is npx.cmd
# What src/teachess/browser.py imports. Neither the server, the terminal nor Claude are there.
PACKAGES = ["chess", "fastapi", "httpx", "python-dotenv"]
WHEEL = re.compile(r"(py3-none-any|cp314-cp314-pyemscripten_2026_0_wasm32)\.whl$")
ELSEWHERE = re.compile(r"python_full_version < '3\.1[0-4]|sys_platform == 'win32'")

NOTICE = """Teachess, GPL v3 o posterior: https://github.com/ahgolderos12/teachess
Stockfish.js, GPL v3: https://github.com/nmrugg/stockfish.js
python-chess, GPL v3 o posterior: https://github.com/niklasf/python-chess
Pyodide (Python en el navegador), MPL 2.0: https://github.com/pyodide/pyodide
Los demás paquetes de Python llevan su licencia dentro de runtime/*/teachess.zip.
"""


def locked_packages() -> dict[str, dict]:
    """PACKAGES and everything they depend on inside the browser."""
    lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    known = {package["name"]: package for package in lock["package"]}
    chosen: dict[str, dict] = {}
    pending = list(PACKAGES)
    while pending:
        name = pending.pop()
        if name in chosen:
            continue
        chosen[name] = known[name]
        for needed in known[name].get("dependencies", []):
            if not ELSEWHERE.search(needed.get("marker", "")):
                pending.append(needed["name"])
    return chosen


def fetch(file: dict) -> bytes:
    cached = DOWNLOADS / file["url"].rsplit("/", 1)[-1]
    if not cached.is_file():
        DOWNLOADS.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(file["url"]) as answer:
            cached.write_bytes(answer.read())
    data = cached.read_bytes()
    if f"sha256:{hashlib.sha256(data).hexdigest()}" != file["hash"]:
        cached.unlink()
        raise SystemExit(f"{cached.name} no es el archivo de uv.lock.")
    return data


def install(package: dict, site: Path) -> None:
    wheel = next((w for w in package.get("wheels", []) if WHEEL.search(w["url"])), None)
    if wheel:
        zipfile.ZipFile(io.BytesIO(fetch(wheel))).extractall(site)
        return
    # python-chess only publishes its source, which is plain Python.
    name = package["name"]
    with tarfile.open(fileobj=io.BytesIO(fetch(package["sdist"]))) as source:
        inside = f"{name}-{package['version']}/"
        members = [m for m in source if m.name.startswith(f"{inside}{name}/")]
        if not members:
            raise SystemExit(f"{name} no tiene una versión para el navegador.")
        for member in members:
            member.name = member.name.removeprefix(inside)
        source.extractall(site, members, filter="data")


def build_runtime(runtime: Path) -> str:
    """Python, Teachess and Stockfish. Returns the name of this version of the files."""
    site = WORK / "site"
    shutil.rmtree(WORK, ignore_errors=True)
    site.mkdir(parents=True)
    runtime.mkdir(parents=True)
    for package in locked_packages().values():
        install(package, site)
    ignored = shutil.ignore_patterns("__pycache__")
    shutil.copytree(ROOT / "src" / "teachess", site / "teachess", ignore=ignored)
    compiler = ROOT / "packaging" / "compile_python.mjs"
    subprocess.run(["node", compiler, PYODIDE, site, runtime / "teachess.zip"], check=True)

    for name in ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip"):
        shutil.copy(PYODIDE / name, runtime)
    shutil.copy(PYODIDE / "pyodide-lock.json", runtime)
    # The engine looks for the .wasm beside it, with its own name.
    for suffix in ("js", "wasm"):
        shutil.copy(
            STOCKFISH / "bin" / f"stockfish-19-lite-single.{suffix}",
            runtime / f"stockfish.{suffix}",
        )
    digest = hashlib.sha256()
    for file in sorted(runtime.iterdir()):
        digest.update(file.name.encode() + file.read_bytes())
    return digest.hexdigest()[:12]


def write_shared_page() -> None:
    """The address of the shared games: the same page, but it says what it is in a chat."""
    about = (
        '<meta property="og:title" content="Partida de ajedrez analizada" />'
        '<meta property="og:description" content="Ábrela en Teachess: cada jugada, '
        'por qué falla y cuál era la mejor." />'
        '<meta property="og:site_name" content="Teachess" />'
        '<meta property="og:image" '
        'content="https://ahgolderos12.github.io/teachess/icon-512.png" />'
    )
    page = (OUT / "index.html").read_text(encoding="utf-8")
    (OUT / "partida").mkdir()
    (OUT / "partida" / "index.html").write_text(
        page.replace("</head>", f"{about}</head>"), encoding="utf-8"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="/", help="Ruta de la web, como /teachess/")
    base = parser.parse_args().base

    subprocess.run([NPX, "tsc", "--noEmit"], cwd=WEB, check=True)
    runtime = WORK.with_name("browser-runtime")
    shutil.rmtree(runtime, ignore_errors=True)
    version = build_runtime(runtime)
    subprocess.run(
        [NPX, "vite", "build", "--mode", "browser", "--base", base, "--outDir", OUT],
        cwd=WEB,
        check=True,
        env={**os.environ, "VITE_RUNTIME": version},
    )
    shutil.copytree(runtime, OUT / "runtime" / version)
    shutil.copy(OUT / "index.html", OUT / "404.html")  # so that every address opens the app
    write_shared_page()
    shutil.copy(ROOT / "LICENSE", OUT / "LICENSE.txt")
    (OUT / "LICENCIAS.txt").write_text(NOTICE, encoding="utf-8")
    total = sum(f.stat().st_size for f in OUT.rglob("*") if f.is_file())
    print(f"{OUT}: {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
