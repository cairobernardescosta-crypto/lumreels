@echo off
rem LumReels: bootstrap do instalador Windows.
rem Execute este arquivo a partir do pacote ZIP completo ou como arquivo avulso.
rem O PowerShell e validado por SHA-256 antes de ser executado.
setlocal
chcp 65001 >nul
set "PS1=%~dp0install.ps1"
set "LUMREELS_INSTALL_URL=https://raw.githubusercontent.com/cairobernardescosta-crypto/lumreels/b8b6c435a8bc9790b23a83c701e84a61b9d9a732/install/windows/install.ps1"
set "LUMREELS_INSTALL_SHA256=18dfb4e7a3df36ce64e0591ec172b77420ce5d709263b424c1891ad4be1e9d33"
if exist "%PS1%" (set "LUMREELS_INSTALL_DOWNLOAD=0") else (set "PS1=%TEMP%\lumreels-install.ps1" & set "LUMREELS_INSTALL_DOWNLOAD=1")
set "LUMREELS_INSTALL_PS1=%PS1%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; try { if ($env:LUMREELS_INSTALL_DOWNLOAD -eq '1') { Invoke-WebRequest -UseBasicParsing -Uri $env:LUMREELS_INSTALL_URL -OutFile $env:LUMREELS_INSTALL_PS1 }; $actual=(Get-FileHash -LiteralPath $env:LUMREELS_INSTALL_PS1 -Algorithm SHA256).Hash.ToLowerInvariant(); if ($actual -ne $env:LUMREELS_INSTALL_SHA256) { throw 'SHA-256 do instalador nao confere. O arquivo foi bloqueado.' } } catch { if ($env:LUMREELS_INSTALL_DOWNLOAD -eq '1') { Remove-Item -LiteralPath $env:LUMREELS_INSTALL_PS1 -Force -ErrorAction SilentlyContinue }; Write-Error $_; exit 1 }"
if errorlevel 1 (
  echo.
  echo [X] Nao foi possivel validar o instalador. Nenhum script foi executado.
  echo Baixe novamente o ZIP completo do projeto e tente outra vez.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "CODE=%ERRORLEVEL%"
echo.
pause
exit /b %CODE%
