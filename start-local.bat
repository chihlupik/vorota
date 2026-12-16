@echo off
setlocal
cd /d "%~dp0"
echo [1/3] Zapusk backend, PostgreSQL i MailHog...
docker compose -f backend/docker-compose.yml up -d --build
if errorlevel 1 goto error
echo [2/3] Podgotovka demo-dannyh...
docker compose -f backend/docker-compose.yml exec api python -m app.seed
if errorlevel 1 goto error
echo [3/3] Frontend: http://localhost:3000
cd frontend
py -m http.server 3000
if errorlevel 1 python -m http.server 3000
goto end
:error
echo Oshibka zapuska. Prover Docker Desktop i Python 3.
pause
:end
endlocal
