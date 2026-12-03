@echo off
title Install JobPilot
setlocal
set "SRC=%~dp0"
set "DEST=%LOCALAPPDATA%\JobPilot"

echo.
echo  =============================================
echo     JobPilot installer
echo  =============================================
echo.

rem Running straight from inside the .zip doesn't work: Windows only unpacks this one file.
if not exist "%SRC%manifest.json" goto notunzipped
echo %SRC% | find /i "\Temp\" >nul && goto notunzipped

echo  1. Copying JobPilot to %DEST% ...
robocopy "%SRC%." "%DEST%" /E /NFL /NDL /NJH /NJS /NP /XD .git .github >nul
if errorlevel 8 goto copyfailed
echo     Done.
echo.

echo  2. Adding a JobPilot shortcut to your desktop ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%DEST%\tools\make-shortcut.ps1"
echo.

echo  3. Copying the folder location so you can paste it ...
<nul set /p "=%DEST%" | clip
echo     Copied: %DEST%
echo.

echo  4. Opening Chrome's extensions page ...
call :findchrome
if defined CHROME start "" "%CHROME%" "chrome://extensions"
if not defined CHROME echo     Chrome wasn't found. Open Chrome and go to  chrome://extensions
echo.
echo  ---------------------------------------------------------------
echo   LAST STEP, in the Chrome window that just opened:
echo.
echo     a. Turn ON "Developer mode" - the switch in the top right.
echo     b. Click "Load unpacked" - top left.
echo     c. Click the address bar at the top of the folder window,
echo        press Ctrl+V to paste, press Enter, then "Select Folder".
echo.
echo   JobPilot opens by itself and asks for your resume.
echo   Later, open it any time from the JobPilot icon on your desktop.
echo  ---------------------------------------------------------------
echo.
pause
exit /b 0

:findchrome
set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
exit /b 0

:notunzipped
echo  Unzip the download first.
echo.
echo  Right-click the JobPilot .zip file, choose "Extract All...", then
echo  open the extracted folder and double-click "Install JobPilot.bat" again.
echo.
pause
exit /b 1

:copyfailed
echo  Couldn't copy the files to %DEST%.
echo  Close Chrome and try again, or load this folder directly in Chrome instead.
echo.
pause
exit /b 1
