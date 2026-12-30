; Windows installer (Inno Setup 6). Built by .github/workflows/installer.yml from build\program.
; Installs for the current user, without administrator rights. The games live in
; %LOCALAPPDATA%\Teachess, which neither updating nor uninstalling touches.
[Setup]
AppId={{6B0B4E5E-3C0A-4B7E-9C55-7B1B7C9E2D41}
AppName=Teachess
AppVersion={#Version}
AppPublisher=Teachess
AppPublisherURL=https://github.com/Ahgolderos12/teachess
DefaultDirName={localappdata}\Programs\Teachess
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\scripts\teachess.ico
UninstallDisplayIcon={app}\teachess.ico
CloseApplications=force
OutputDir=..\build
OutputBaseFilename=Teachess-instalador

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[InstallDelete]
; Files that a newer version no longer has.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\engine"
Type: filesandordirs; Name: "{app}\python"

[Files]
Source: "..\build\program\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "..\scripts\teachess.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autodesktop}\Teachess"; Filename: "{app}\python\python.exe"; Parameters: "-E -s -X utf8 -m teachess.desktop"; WorkingDir: "{app}"; IconFilename: "{app}\teachess.ico"
Name: "{autoprograms}\Teachess"; Filename: "{app}\python\python.exe"; Parameters: "-E -s -X utf8 -m teachess.desktop"; WorkingDir: "{app}"; IconFilename: "{app}\teachess.ico"

[Run]
Filename: "{app}\python\python.exe"; Parameters: "-E -s -X utf8 -m teachess.desktop"; WorkingDir: "{app}"; Description: "Abrir Teachess"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
; Python's compiled files, created while running.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\python"
