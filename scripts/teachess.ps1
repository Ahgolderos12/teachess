# Opens Teachess (used by the Windows shortcuts): starts the server, or just the browser if it
# is already running. A server started before the last code change is restarted first.
param([int]$Port = 8000, [switch]$NoBrowser)

$project = Split-Path $PSScriptRoot -Parent
Set-Location $project

function Get-Process32([int]$Id) { Get-CimInstance Win32_Process -Filter "ProcessId=$Id" }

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
& $uv run teachess serve @options
if ($LASTEXITCODE) { Read-Host 'Teachess se ha cerrado. Pulsa Intro' }
