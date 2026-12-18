@echo off
setlocal
set "DIR=%~dp0"
set "ADB=%DIR%runtime\platform-tools\adb.exe"
if not exist "%ADB%" set "ADB=adb"
set "LOG=%DIR%wifi-connect.log"
set "TMPF=%DIR%wifi-ip.tmp"
set "SAVED=%DIR%wifi-ip.txt"
set "IPCIDR="
set "IP="
set "ADDR="

echo %date% %time% > "%LOG%"
"%ADB%" -d shell ip -f inet addr show wlan0 > "%TMPF%" 2>> "%LOG%"
if errorlevel 1 goto saved

for /f "tokens=2" %%i in ('findstr /c:"inet " "%TMPF%"') do set "IPCIDR=%%i"
if not defined IPCIDR (
  echo Turn on Wi-Fi on the phone, then run this again.
  goto end
)
for /f "delims=/" %%j in ("%IPCIDR%") do set "IP=%%j"
set "ADDR=%IP%:5555"
>"%SAVED%" echo %IP%:5555
"%ADB%" -d tcpip 5555 >> "%LOG%" 2>&1
timeout /t 6 /nobreak >nul
goto connect

:saved
if not exist "%SAVED%" (
  echo Plug the phone in with USB, then run this again.
  goto end
)
set /p ADDR=<"%SAVED%"

:connect
"%ADB%" disconnect %ADDR% >nul 2>&1
"%ADB%" connect %ADDR% >> "%LOG%" 2>&1
timeout /t 3 /nobreak >nul
"%ADB%" -s %ADDR% get-state > "%TMPF%" 2>> "%LOG%"
findstr /b /c:"device" "%TMPF%" >nul
if errorlevel 1 (
  echo Could not connect. Plug the phone in with USB, then run this again.
) else (
  echo Connected over Wi-Fi. You can unplug the cable.
)
"%ADB%" devices >> "%LOG%" 2>&1

:end
del "%TMPF%" 2>nul
echo.
pause
