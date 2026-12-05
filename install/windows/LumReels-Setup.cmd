@echo off
rem LumReels: bootstrap do instalador Windows.
rem Execute este arquivo a partir do pacote ZIP completo ou como arquivo avulso.
rem O PowerShell e validado por SHA-256 antes de ser executado.
setlocal
chcp 65001 >nul
set "PS1=%~dp0install.ps1"
set "LUMREELS_INSTALL_URL=https://raw.githubusercontent.com/cairobernardescosta-crypto/lumreels/97a48cc1ab9a6ff320fd7e2044b4ae7953b9c655/install/windows/install.ps1"
set "LUMREELS_INSTALL_SHA256=cba71340c2e9621d6025a5bea222e15236d906d41e4199ccbd3f30707486cbc5"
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
