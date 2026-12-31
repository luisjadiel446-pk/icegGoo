\uFEFF# Instala IceGloo, lo abre con --prueba y comprueba el resultado.
param([string]$Setup, [string]$Out)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
function Check($ok, $text) { if ($ok) { "OK  $text" } else { throw "FALLA  $text" } }

$p = Start-Process $Setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/LOG=$Out\instalacion.txt" -Wait -PassThru
Check ($p.ExitCode -eq 0) "se instala"
$dir = "$env:LOCALAPPDATA\Programs\IceGloo"
$exe = "$dir\IceGloo.exe"
Check (Test-Path $exe) "existe el programa"
$command = (Get-ItemProperty "HKCU:\Software\Classes\icegloo\shell\open\command")."(default)"
Check ($command -eq "`"$exe`" `"%1`"") "enlace icegloo:// registrado"

$p = Start-Process $exe -ArgumentList "--prueba", $Out -PassThru
if (!$p.WaitForExit(120000)) { $p.Kill(); throw "La app no respondió" }
if (Test-Path "$Out\error.txt") { Get-Content "$Out\error.txt" }
Check ($p.ExitCode -eq 0) "se abre"
$r = Get-Content "$Out\resultado.json" -Raw | ConvertFrom-Json | ConvertFrom-Json
$r | Format-List
Check ($r.origin -eq "https://localhost") "origen aceptado por el servidor"
Check ($r.platform -eq "windows") "se reconoce como Windows"
Check ($r.version -eq $env:VERSION) "versión correcta"
Check ($r.ready -and $r.google) "acceso preparado"
Check ($r.server -eq 401) "el servidor responde a la app"
Check ($r.runner -eq "funciona") "abre páginas publicadas"
$r = Get-Content "$Out\enlace.json" -Raw | ConvertFrom-Json | ConvertFrom-Json
Check ($r.status -match "ya no es válido") "procesa el enlace de entrada ($($r.status))"

# Uso normal: una sola ventana aunque se abra dos veces.
$first = Start-Process $exe -PassThru
Start-Sleep 6
$second = Start-Process $exe -PassThru
Check ($second.WaitForExit(10000)) "la segunda copia se cierra sola"
Check (!$first.HasExited) "la primera sigue abierta"
$first.CloseMainWindow() | Out-Null
Check ($first.WaitForExit(10000)) "se cierra bien"
Check (Test-Path "$env:LOCALAPPDATA\IceGloo\ventana.txt") "recuerda la ventana"

$p = Start-Process "$dir\unins000.exe" -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -Wait -PassThru
Start-Sleep 3
Check (!(Test-Path $exe)) "se desinstala"
Check (!(Test-Path "HKCU:\Software\Classes\icegloo")) "quita el enlace"
