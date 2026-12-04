@echo off
cd /d "%~dp0"
call git pull
where pnpm >nul 2>nul
if %errorlevel%==0 (
  call pnpm run build
) else (
  echo pnpm not found; building with npm instead.
  call npm run build
)
start "" http://localhost:7080
node server\http-server.js
