$ErrorActionPreference = 'SilentlyContinue'
$stack = 'C:\Users\RotemSRS_ERP\srs_stack'
$mysqlDir = Join-Path $stack 'mysql-8.4.6-winx64'
$mysqld = Join-Path $mysqlDir 'bin\mysqld.exe'
$mysqladmin = Join-Path $mysqlDir 'bin\mysqladmin.exe'
$myIni = Join-Path $mysqlDir 'my.ini'
$php = Join-Path $stack 'php\php.exe'
# Windows PHP needs OpenSSL's config file to create keys (desktop notifications)
$sslConf = Join-Path (Split-Path $php) 'extras\ssl\openssl.cnf'
if (Test-Path $sslConf) { $env:OPENSSL_CONF = $sslConf }
$bd = Join-Path $stack 'srserp\SRS-Backend'
$logDir = 'C:\Users\RotemSRS_ERP\srs_stack\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$launcherLog = Join-Path $logDir 'srs-launcher.log'

function Log($m) {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m"
    Add-Content -Path $launcherLog -Value $line
}

Add-Content -Path $launcherLog -Value ""
Log "=== SRS launcher starting ==="

# Skip if already running
$mysqlRunning = @(Get-Process mysqld -EA SilentlyContinue).Count -gt 0
$phpProcesses = @(Get-CimInstance Win32_Process -Filter "Name='php.exe'" -EA SilentlyContinue)
$webRunning = @(Get-NetTCPConnection -LocalPort 8000 -State Listen -EA SilentlyContinue).Count -gt 0
$schedulerRunning = @($phpProcesses |
    Where-Object { $_.CommandLine -match 'artisan\s+schedule:work' }).Count -gt 0

if ($mysqlRunning) {
    Log "MySQL already running - skipping mysqld start"
} else {
    Log "Starting mysqld..."
    Start-Process -FilePath $mysqld -ArgumentList "--defaults-file=$myIni" `
        -RedirectStandardOutput (Join-Path $logDir 'mysqld-out.log') `
        -RedirectStandardError (Join-Path $logDir 'mysqld-err.log') `
        -WindowStyle Hidden

    # Wait up to 60s for MySQL
    for ($i = 1; $i -le 30; $i++) {
        Start-Sleep 2
        $ping = & $mysqladmin -h 127.0.0.1 -P 3306 -u root ping 2>&1
        if ($ping -match 'alive') {
            Log "MySQL ready after $($i*2)s"
            break
        }
    }
}

# Keep config, routes, events, and views cached after every Windows restart.
# This generates cache files only and never changes database records.
Log "Ensuring Laravel production caches are ready..."
Set-Location $bd
& $php artisan optimize 2>&1 | ForEach-Object { Log "  $_" }

$webScript = Join-Path $stack 'srserp\scripts\srs-web.ps1'
if ($webRunning) {
    Log "Web server already listening on 8000 - skipping"
} elseif (Test-Path $webScript) {
    # Gateway + PHP workers with OPcache (falls back to a single PHP server).
    . $webScript
    Stop-SrsWeb $php
    Start-SrsWeb -Php $php -Backend $bd -LogDir $logDir -Logger ${function:Log}
} else {
    Log "Starting PHP HTTP server on 0.0.0.0:8000..."
    Start-Process -FilePath $php -ArgumentList "-S","0.0.0.0:8000","-t","$bd\public" `
        -WorkingDirectory $bd `
        -RedirectStandardOutput (Join-Path $logDir 'php-server-out.log') `
        -RedirectStandardError (Join-Path $logDir 'php-server-err.log') `
        -WindowStyle Hidden
    Start-Sleep 2
}

if ($schedulerRunning) {
    Log "Laravel scheduler already running - skipping"
} else {
    Log "Starting Laravel scheduler..."
    Start-Process -FilePath $php -ArgumentList "artisan","schedule:work" `
        -WorkingDirectory $bd `
        -RedirectStandardOutput (Join-Path $logDir 'laravel-scheduler-out.log') `
        -RedirectStandardError (Join-Path $logDir 'laravel-scheduler-err.log') `
        -WindowStyle Hidden
}

Log "=== Launcher done ==="
Log "URL: http://localhost:8000"
Log "LAN: http://192.168.0.30:8000"
