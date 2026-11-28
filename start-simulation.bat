@echo off
echo ========================================
echo  Trinetra RDF System - Simulation Mode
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
echo  Starting Backend Server (Simulation Mode)
echo ========================================
echo.

REM Set environment variable and start backend
set USE_SIMULATION=true
cd ..\backend
start "Trinetra Backend - Simulation" cmd /k "echo Starting backend with simulation... && npm run dev"

REM Wait a moment for backend to start
timeout /t 3 /nobreak >nul

echo.
echo ========================================
echo  Starting Frontend Server
echo ========================================
echo.

REM Start frontend server in new window
cd ..\frontend
start "Trinetra Frontend" cmd /k "echo Starting frontend... && npm run dev"

echo.
echo ========================================
echo  Servers Starting (Simulation Mode)...
echo ========================================
echo.
echo Backend Server:  http://localhost:3001
echo Frontend App:    http://localhost:5173
echo.
echo Environment variable USE_SIMULATION=true is set
echo Both servers are starting in separate windows.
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
echo  Simulation Mode Active
echo ========================================
echo.
echo - Backend runs on port 3001 with simulation data
echo - Frontend runs on port 5173 with hot reload
echo - WebSocket connection shows green when connected
echo - Check browser console for any errors
echo - Simulation generates fake data every 2 seconds
echo.
echo Debug Tools:
echo - Test page: http://localhost:3001/test-simulation.html
echo - Debug API: http://localhost:3001/api/debug
echo - Manual trigger: POST http://localhost:3001/api/trigger-simulation
echo.
echo If simulation is still disabled, check the backend console
echo for environment variable status.
echo.
pause
