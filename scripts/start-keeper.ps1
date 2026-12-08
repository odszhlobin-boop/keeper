<#
  Запуск KEEPER на сервере.

  Использование:
    start-keeper.cmd                        # приложение в C:\KEEPER, порт 8444
    start-keeper.cmd D:\KEEPER              # другая папка
    start-keeper.cmd D:\KEEPER 8445         # другая папка и порт

  Скрипт можно держать на сетевом диске (Z:), но приложение запускается
  из локальной папки сервера: node_modules и .env должны быть там.
#>
param(
  [string]$AppDir = 'C:\KEEPER',
  [int]$Port = 8444
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path (Join-Path $AppDir 'server\index.js'))) {
  Write-Host "Не найден $AppDir\server\index.js — проверьте путь к приложению." -ForegroundColor Red
  exit 1
}

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  Write-Host "KEEPER уже слушает порт $Port (pid $($listener.OwningProcess))."
  exit 0
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
  Write-Host 'Node.js не найден в PATH. Установите Node 18+ или добавьте его в PATH.' -ForegroundColor Red
  exit 1
}

$logDir = Join-Path $AppDir 'logs'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'keeper.log'
$errLog = Join-Path $logDir 'keeper.err.log'

$process = Start-Process -FilePath $node -ArgumentList 'server\index.js' `
  -WorkingDirectory $AppDir -WindowStyle Hidden `
  -RedirectStandardOutput $log -RedirectStandardError $errLog -PassThru

Start-Sleep -Seconds 3
try {
  $health = Invoke-RestMethod "http://127.0.0.1:$Port/healthz" -TimeoutSec 5
  Write-Host "KEEPER запущен: pid $($process.Id), порт $Port, статус $($health.status)."
  Write-Host "Журнал: $log"
} catch {
  Write-Host "Процесс запущен (pid $($process.Id)), но /healthz не ответил." -ForegroundColor Yellow
  Write-Host "Смотрите журнал: $log и $errLog"
}
