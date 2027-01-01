# Instala el comando "icegloo" en Windows. Vuelve a ejecutarlo para actualizar.
$ErrorActionPreference = "Stop"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host "Falta Node.js. Instalalo con: winget install OpenJS.NodeJS.LTS  (y abre otra terminal)"; return }
$carpeta = Join-Path $env:LOCALAPPDATA "IceGlooTerminal"
New-Item -ItemType Directory -Force $carpeta | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/luisjadiel446-pk/icegGoo/main/cli/icegloo.mjs" -OutFile "$carpeta\icegloo.tmp"
Move-Item -Force "$carpeta\icegloo.tmp" "$carpeta\icegloo.mjs"
Set-Content -Encoding Ascii "$carpeta\icegloo.cmd" "@node `"%~dp0icegloo.mjs`" %*"
$ruta = [Environment]::GetEnvironmentVariable("Path", "User")
if (($ruta -split ";") -notcontains $carpeta) { [Environment]::SetEnvironmentVariable("Path", ($ruta.TrimEnd(";") + ";" + $carpeta).TrimStart(";"), "User") }
if (($env:Path -split ";") -notcontains $carpeta) { $env:Path += ";" + $carpeta }
Write-Host "Listo. Escribe: icegloo servir"
