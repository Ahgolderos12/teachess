@echo off
rem Double click: creates the link to share Teachess (Tailscale must be installed), then opens it.
cd /d "%~dp0.."
where uv >nul 2>nul && (set "UV=uv") || (set "UV=%LOCALAPPDATA%\Microsoft\WinGet\Packages\astral-sh.uv_Microsoft.Winget.Source_8wekyb3d8bbwe\uv.exe")
"%UV%" run teachess share
if errorlevel 1 (
  pause
  exit /b 1
)
echo.
echo Copia la invitacion y pulsa una tecla para abrir Teachess, ya compartido.
pause >nul
start "Teachess" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0teachess.ps1"
