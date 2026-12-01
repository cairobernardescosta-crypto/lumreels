@echo off
rem Launcher LumReels: bat server an cua so (neu chua chay), doi cong 4400, mo trinh duyet. Logic o start.ps1.
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0start.ps1" %*
