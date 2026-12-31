; Instalador de IceGloo para Windows (Inno Setup 6). Uso: iscc /DVersion=2.0.0 windows\instalador.iss
#ifndef Version
  #error Falta la versión
#endif

[Setup]
AppId={{6B0E1F0C-3B7B-4E55-9E0B-1CE6100A2026}
AppName=IceGloo
AppVersion={#Version}
AppPublisher=IceGloo
AppPublisherURL=https://luisjadiel446-pk.github.io/icegGoo/
VersionInfoVersion={#Version}
; Se instala solo para la cuenta actual: no pide permisos de administrador.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\IceGloo
DisableProgramGroupPage=yes
DisableDirPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.18362
OutputDir=salida
OutputBaseFilename=IceGloo-Setup
SetupIconFile=icono.ico
UninstallDisplayIcon={app}\IceGloo.exe
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=yes

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "escritorio"; Description: "{cm:CreateDesktopIcon}"

[InstallDelete]
; Los archivos de la versión anterior que ya no existan no deben quedarse.
Type: filesandordirs; Name: "{app}\web"

[Files]
Source: "salida\app\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "gen\MicrosoftEdgeWebview2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: NeedsWebView2

[Icons]
Name: "{autoprograms}\IceGloo"; Filename: "{app}\IceGloo.exe"
Name: "{autodesktop}\IceGloo"; Filename: "{app}\IceGloo.exe"; Tasks: escritorio

[Registry]
Root: HKCU; Subkey: "Software\Classes\icegloo"; ValueType: string; ValueData: "URL:IceGloo"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\icegloo"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\icegloo\shell\open\command"; ValueType: string; ValueData: """{app}\IceGloo.exe"" ""%1"""

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Instalando Microsoft Edge WebView2…"; Check: NeedsWebView2
Filename: "{app}\IceGloo.exe"; Description: "{cm:LaunchProgram,IceGloo}"; Flags: nowait postinstall skipifsilent

[Code]
const Client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function Installed(Root: Integer; Key: String): Boolean;
var Found: String;
begin
  Result := RegQueryStringValue(Root, Key, 'pv', Found) and (Found <> '') and (Found <> '0.0.0.0');
end;

function NeedsWebView2: Boolean;
begin
  Result := not (Installed(HKLM, 'SOFTWARE\WOW6432Node\' + Client) or Installed(HKCU, 'Software\' + Client));
end;
