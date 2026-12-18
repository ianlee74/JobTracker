@echo off
rem Runs JobTracker from this checkout (development). Installed copies come from the
rem GitHub release installer and update themselves.
cd /d "%~dp0"
call git pull
call npm ci
call npm run app
