@echo off
setlocal
set "APP_DIR=%~dp0"
echo Starting Loop.dev server...
echo.
echo Your browser will open on this PC at:
echo   http://127.0.0.1:3000
echo.
echo Share one of these LAN addresses with a friend on the same Wi-Fi:
for /f "tokens=2 delims=:" %%A in ('ipconfig ^| findstr /C:"IPv4 Address"') do (
  set "IP=%%A"
  call :ShowIp
)
echo.
echo Keep this terminal window open while people are using the app.
echo If a friend still gets "refused to connect", Windows Firewall is probably blocking port 3000.
echo.
start "" cmd /k "cd /d %APP_DIR% && node server.js"
timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:3000"
exit /b

:ShowIp
set "IP=%IP: =%"
if not "%IP%"=="" echo   http://%IP%:3000
exit /b
