; Windows installer (NSIS 3), made by packaging/build.sh from build/program.
; Installs for the current user, without administrator rights. The games live in
; %LOCALAPPDATA%\Teachess, which neither updating nor uninstalling touches.
Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"

Name "Teachess"
OutFile "..\build\Teachess-instalador.exe"
InstallDir "$LOCALAPPDATA\Programs\Teachess" ; fixed: there is no page to change it
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "Teachess ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Teachess"
VIAddVersionKey "FileDescription" "Instalador de Teachess"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "GPL v3 o posterior"

!define ICON "..\scripts\teachess.ico"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Teachess"
!define PROGRAM_ARGS "-E -s -X utf8 -m teachess.desktop"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEPAGE_TEXT "Se va a instalar Teachess, tu entrenador de ajedrez.$\r$\n$\r$\nSi ya lo tenías, se actualiza y conserva tus partidas. Si está abierto, se cerrará.$\r$\n$\r$\nPulsa Instalar para continuar."
!define MUI_FINISHPAGE_RUN "$INSTDIR\python\python.exe"
!define MUI_FINISHPAGE_RUN_PARAMETERS "${PROGRAM_ARGS}"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir Teachess"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"

; Closes only the processes that run from the program's folder: Teachess and its Stockfish.
!macro CloseTeachess
  nsExec::Exec `powershell -NoProfile -NonInteractive -Command "Get-Process | Where-Object { $$_.Path -and $$_.Path.StartsWith('$INSTDIR\') -and $$_.Id -ne $$PID -and $$_.Name -in 'python','stockfish' } | Stop-Process -Force; Start-Sleep 1"`
  Pop $0
!macroend

!macro RemoveProgram ; only the folders the installer creates
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\engine"
  RMDir /r "$INSTDIR\python"
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Teachess necesita un Windows de 64 bits." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section
  !insertmacro CloseTeachess
  !insertmacro RemoveProgram ; files that a newer version no longer has
  SetOutPath "$INSTDIR" ; also the folder the shortcuts start in
  File /r "..\build\program\*"
  File "${ICON}"
  CreateShortcut "$DESKTOP\Teachess.lnk" "$INSTDIR\python\python.exe" "${PROGRAM_ARGS}" "$INSTDIR\teachess.ico"
  CreateShortcut "$SMPROGRAMS\Teachess.lnk" "$INSTDIR\python\python.exe" "${PROGRAM_ARGS}" "$INSTDIR\teachess.ico"
  WriteUninstaller "$INSTDIR\desinstalar.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Teachess"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\teachess.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Teachess"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "URLInfoAbout" "https://github.com/Ahgolderos12/teachess"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\desinstalar.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\desinstalar.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ; Updating from the web (update.py): open it again; the page that asked is still there.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/OPEN" $1
  ${IfNot} ${Errors}
    Exec '"$INSTDIR\python\python.exe" ${PROGRAM_ARGS} --no-browser'
  ${EndIf}
SectionEnd

Section "Uninstall"
  !insertmacro CloseTeachess
  !insertmacro RemoveProgram
  Delete "$DESKTOP\Teachess.lnk"
  Delete "$SMPROGRAMS\Teachess.lnk"
  Delete "$INSTDIR\teachess.ico"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\desinstalar.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
