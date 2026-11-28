@echo off
echo ========================================
echo  Trinetra RDF System - Real Data Mode
echo ========================================
echo.

REM Check if Node.js is installed
node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo ERROR: Node.js is not installed or not in PATH
    echo Please install Node.js from https://nodejs.org/
    pause
    exit /b 1
)

echo Node.js version:
node --version
echo.

REM Install dependencies if needed
echo Installing backend dependencies...
cd backend
if not exist node_modules (
    echo Running npm install for backend...
    npm install
    if %errorlevel% neq 0 (
        echo ERROR: Failed to install backend dependencies
        pause
        exit /b 1
    )
)

echo Installing frontend dependencies...
cd ..\frontend
if not exist node_modules (
    echo Running npm install for frontend...
    npm install
    if %errorlevel% neq 0 (
        echo ERROR: Failed to install frontend dependencies
        pause
        exit /b 1
    )
)

echo.
echo ========================================
echo  Starting Backend Server (Real Data Mode)
echo ========================================
echo.

REM Start backend server in new window (NO simulation)
start "Trinetra Backend - Real Data" cmd /k "cd /d %~dp0backend && npm run dev"

REM Wait a moment for backend to start
timeout /t 3 /nobreak >nul

echo.
echo ========================================
echo  Starting Frontend Server
echo ========================================
echo.

REM Start frontend server in new window
start "Trinetra Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"

echo.
echo ========================================
echo  Servers Starting (Real Data Mode)...
echo ========================================
echo.
echo Backend Server:  http://localhost:3001
echo Frontend App:    http://localhost:5173
echo.
echo Both servers are starting in separate windows.
echo The backend is running in REAL DATA MODE.
echo.
echo IMPORTANT: Configure your KrakenSDR stations in:
echo   backend/src/server.ts
echo.
echo To stop the servers, close the command windows.
echo.
echo Press any key to open the application in your browser...
pause >nul

REM Open browser to the application
start http://localhost:5173

echo.
echo Application opened in browser!
echo.
echo ========================================
echo  Real Data Mode Setup:
echo ========================================
echo.
echo 1. Configure your KrakenSDR stations in backend/src/server.ts
echo 2. Ensure your stations are sending logs to:
echo    POST http://localhost:3001/api/ingest-log
echo 3. Log format: 377-field CSV as specified
echo 4. Check WebSocket connection (green indicator)
echo.
echo For testing without real stations, use:
echo   start-all.bat (simulation mode)
echo.
pause
