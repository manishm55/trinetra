@echo off
echo ========================================
echo  Stopping Trinetra RDF Servers
echo ========================================
echo.

echo Stopping Node.js processes...

REM Kill all node processes (be careful with this in production!)
taskkill /f /im node.exe >nul 2>&1

echo.
echo All Node.js processes have been stopped.
echo.
echo If you have other Node.js applications running,
echo they have also been stopped. Restart them as needed.
echo.
pause
