<#
  Остановка KEEPER на сервере.

  Использование:
    stop-keeper.cmd                 # порт 8444
    stop-keeper.cmd D:\KEEPER 8445  # другая папка и порт

  Останавливает процесс, который слушает указанный порт (это и есть KEEPER).
  База и файлы не затрагиваются: Firebird и хранилище остаются как есть.
#>
param(
  [string]$AppDir = 'C:\KEEPER',
  [int]$Port = 8444
)

$ErrorActionPreference = 'Stop'

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $listener) {
  Write-Host "KEEPER на порту $Port не запущен."
  exit 0
}

$pidToStop = $listener.OwningProcess
$process = Get-Process -Id $pidToStop -ErrorAction SilentlyContinue
if (-not $process) {
  Write-Host "Процесс $pidToStop уже завершился."
  exit 0
}

Stop-Process -Id $pidToStop -Force
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 250
  if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { break }
}

if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
  Write-Host "Порт $Port всё ещё занят — проверьте процессы вручную." -ForegroundColor Red
  exit 1
}

Write-Host "KEEPER остановлен (pid $pidToStop, порт $Port)."
