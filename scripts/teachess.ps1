# Opens Teachess (used by the Windows shortcuts): starts the server, or just the browser if it
# is already running. It first updates itself: downloads the current branch (only if that needs no
# merge) and rebuilds the web when its source changed. A server started before the last code
# change is restarted.
param([int]$Port = 8000, [switch]$NoBrowser)

$project = Split-Path $PSScriptRoot -Parent
Set-Location $project

function Get-Process32([int]$Id) { Get-CimInstance Win32_Process -Filter "ProcessId=$Id" }

# --- update: without a connection or with local changes in the way, it opens what is there ---
if (Get-Command git -ErrorAction SilentlyContinue) {
    $env:GIT_TERMINAL_PROMPT = '0'
    git pull --ff-only --quiet
    if ($LASTEXITCODE) { Write-Host 'No se ha podido buscar una version nueva; abro la que hay.' }
}
$sources = @(Get-ChildItem "$project\web\src", "$project\web\public" -Recurse -File) + @(Get-Item "$project\web\index.html", "$project\web\package-lock.json")
$newest = ($sources | Measure-Object LastWriteTime -Maximum).Maximum
$built = Get-Item "$project\web\dist\index.html" -ErrorAction SilentlyContinue
if ((-not $built -or $built.LastWriteTime -lt $newest) -and (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    Write-Host 'Preparando la version nueva de la web...'
    Push-Location "$project\web"
    $modules = Get-Item 'node_modules\.package-lock.json' -Force -ErrorAction SilentlyContinue
    if (-not $modules -or $modules.LastWriteTime -lt (Get-Item 'package-lock.json').LastWriteTime) { npm.cmd ci }
    npm.cmd run build
    if ($LASTEXITCODE) { Write-Host 'La web no se ha podido preparar; abro la anterior.' }
    Pop-Location
}

# The desktop shortcut takes its icon from data\teachess.ico.
Copy-Item "$project\scripts\teachess.ico" "$project\data\teachess.ico" -ErrorAction SilentlyContinue

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    $server = Get-Process32 $listener.OwningProcess
    if ($server.CommandLine -notlike '*teachess*') {
        Read-Host "El puerto $Port lo usa otro programa ($($server.Name)). Pulsa Intro"
        exit 1
    }
    $files = @(Get-ChildItem "$project\src" -Recurse -Filter *.py) + @(Get-Item "$project\pyproject.toml", "$project\.env" -ErrorAction SilentlyContinue)
    $changed = ($files | Measure-Object LastWriteTime -Maximum).Maximum
    if ($server.CreationDate -ge $changed) {
        if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$Port" }
        exit
    }
    Write-Host 'Hay una version nueva: reiniciando Teachess...'
    $top = $server  # the whole chain (python, uv and the shortcut's window), nothing above it
    while (($parent = Get-Process32 $top.ParentProcessId) -and $parent.ProcessId -ne $PID -and
        $parent.CommandLine -like '*teachess*' -and $parent.Name -in 'python.exe', 'teachess.exe', 'uv.exe', 'powershell.exe') {
        $top = $parent
    }
    taskkill /T /F /PID $top.ProcessId | Out-Null
    Start-Sleep 1
}

$Host.UI.RawUI.WindowTitle = 'Teachess'
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv) { $uv = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\astral-sh.uv_Microsoft.Winget.Source_8wekyb3d8bbwe\uv.exe" }
$options = @('--port', $Port)
if ($NoBrowser) { $options += '--no-open-browser' }

# Update the installed packages. Claude Code keeps teachess.exe open while it uses Teachess, and
# Windows does not let uv replace an open program, but it does let us rename it out of the way.
$exe = "$project\.venv\Scripts\teachess.exe"
Remove-Item "$project\.venv\Scripts\teachess.exe.old-*" -ErrorAction SilentlyContinue
& $uv sync --check --quiet 2>$null
if ($LASTEXITCODE) {
    $aside = "$exe.old-$(Get-Date -Format yyyyMMddHHmmss)"
    if (Test-Path $exe) { Move-Item $exe $aside -ErrorAction SilentlyContinue }
    & $uv sync --quiet
    if ($LASTEXITCODE) { Write-Host 'No se han podido actualizar los componentes; abro Teachess con los que hay.' }
    if (-not (Test-Path $exe) -and (Test-Path $aside)) { Copy-Item $aside $exe }
}
& $uv run --no-sync teachess serve @options
if ($LASTEXITCODE) { Read-Host 'Teachess se ha cerrado. Pulsa Intro' }
