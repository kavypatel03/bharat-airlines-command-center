$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "Starting Bharat Airlines Command Center (ML :8000, Backend :4000, MD Dashboard :5173)..." -ForegroundColor Magenta

Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root\ml-service'; .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root\backend'; npm run dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root\dashboard'; npm run dev"

Write-Host "Command Center launched. MD Dashboard -> http://localhost:5173" -ForegroundColor Yellow
