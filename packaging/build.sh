#!/usr/bin/env bash
# Build the Windows installer, on Linux. Needs uv, node, unzip, curl and nsis.
# The result still has to be tried on a Windows (.github/workflows/installer.yml does).
# Usage: packaging/build.sh  ->  build/Teachess-instalador.exe
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON=3.13.17
STOCKFISH=sf_19
STOCKFISH_SHA=3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7  # official release
NUGET=https://api.nuget.org/v3-flatcontainer
work=build/downloads
program=build/program
rm -rf "$program" && mkdir -p "$work" "$program/app/web" "$program/engine"

get() { [ -f "$2" ] || { curl -fsSL -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
get "$NUGET/python/$PYTHON/python.$PYTHON.nupkg" "$work/python-$PYTHON.zip"  # python.org's own build
zip=stockfish-windows-x86-64-universal.zip
# The second address is a mirror of the same release; the checksum holds for both.
get "https://github.com/official-stockfish/Stockfish/releases/download/$STOCKFISH/$zip" "$work/$STOCKFISH.zip" ||
  get "https://sourceforge.net/projects/stockfish.mirror/files/$STOCKFISH/$zip/download" "$work/$STOCKFISH.zip"
echo "$STOCKFISH_SHA  $work/$STOCKFISH.zip" | sha256sum -c

rm -rf "$work/python" "$work/sf"
unzip -q "$work/python-$PYTHON.zip" 'tools/*' -d "$work/python"
unzip -q "$work/$STOCKFISH.zip" -x '*/src/*' -d "$work/sf"

mv "$work/python/tools" "$program/python"
(cd "$program/python" && rm -rf Lib/test Lib/idlelib Lib/tkinter Lib/ensurepip Lib/site-packages/pip* include libs)
uv export --no-dev --no-emit-project --frozen -o build/requirements.txt -q
uv pip install -q --python-platform x86_64-pc-windows-msvc --python-version 3.13 --only-binary :all: --no-binary chess \
  --target "$program/python/Lib/site-packages" -r build/requirements.txt
printf '../../../app/src\n' > "$program/python/Lib/site-packages/teachess.pth"

(cd web && npm ci --silent && npm run build --silent)
cp -r src "$program/app/src"
cp -r web/dist "$program/app/web/dist"
cp LICENSE "$program/LICENSE.txt"
find "$program" -name __pycache__ -type d -prune -exec rm -rf {} +

cp "$(find "$work/sf" -name '*.exe' | head -1)" "$program/engine/stockfish.exe"
cp "$(find "$work/sf" -name Copying.txt)" "$program/engine/"
printf 'Stockfish (%s), GPL v3. Codigo fuente: https://github.com/official-stockfish/Stockfish/tree/%s\n' \
  "$STOCKFISH" "$STOCKFISH" > "$program/engine/LEEME.txt"

version=$(sed -n 's/^version = "\(.*\)"/\1/p' pyproject.toml | head -1)
makensis -V2 "-DVERSION=$version" packaging/teachess.nsi
ls -la build/Teachess-instalador.exe
