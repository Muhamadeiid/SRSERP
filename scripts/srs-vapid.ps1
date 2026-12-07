# Creates the VAPID key pair used for desktop (web push) notifications and
# writes it to SRS-Backend\.env. Safe to run more than once: if keys are
# already there it changes nothing (new keys would break every computer that
# already turned notifications on). The private key is never printed.
$ErrorActionPreference = 'Stop'

$root    = Split-Path $PSScriptRoot -Parent
$backend = Join-Path $root 'SRS-Backend'
$php     = 'C:\Users\RotemSRS_ERP\srs_stack\php\php.exe'
$envFile = Join-Path $backend '.env'

if (-not (Test-Path $envFile)) { throw "Not found: $envFile" }
if (-not (Test-Path $php))     { throw "Not found: $php" }
# Windows PHP needs OpenSSL's config file to create keys (desktop notifications)
$sslConf = Join-Path (Split-Path $php) 'extras\ssl\openssl.cnf'
if (Test-Path $sslConf) { $env:OPENSSL_CONF = $sslConf }

$lines = [IO.File]::ReadAllLines($envFile)
$hasPublic  = $lines | Where-Object { $_ -match '^VAPID_PUBLIC_KEY=\S+' }
$hasPrivate = $lines | Where-Object { $_ -match '^VAPID_PRIVATE_KEY=\S+' }
if ($hasPublic -and $hasPrivate) {
    Write-Host 'VAPID keys are already set in .env - nothing changed.' -ForegroundColor Green
    exit 0
}

# Generate the pair with the web-push library the backend already uses
$gen = Join-Path $env:TEMP 'srs-vapid-gen.php'
@'
<?php
require $argv[1] . '/vendor/autoload.php';
echo json_encode(Minishlink\WebPush\VAPID::createVapidKeys());
'@ | Set-Content -Path $gen -Encoding ASCII
try {
    $json = & $php $gen $backend
} finally {
    Remove-Item $gen -Force -ErrorAction SilentlyContinue
}
$keys = $json | ConvertFrom-Json
if (-not $keys.publicKey -or -not $keys.privateKey) {
    throw "Key generation failed. PHP said: $json"
}

# Back up .env, then replace any empty VAPID lines with the new pair
$backup = "$envFile.bak-vapid-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item $envFile $backup -Force
$kept = @($lines | Where-Object { $_ -notmatch '^VAPID_(PUBLIC|PRIVATE)_KEY=' })
$kept += "VAPID_PUBLIC_KEY=$($keys.publicKey)"
$kept += "VAPID_PRIVATE_KEY=$($keys.privateKey)"
[IO.File]::WriteAllLines($envFile, [string[]]$kept, (New-Object System.Text.UTF8Encoding($false)))

# Reload the cached configuration so the running server uses the keys
Push-Location $backend
try {
    & $php artisan optimize:clear | Out-Null
    & $php artisan optimize | Out-Null
} finally {
    Pop-Location
}

Write-Host 'VAPID keys created and saved to .env.' -ForegroundColor Green
Write-Host "Backup of the previous .env: $backup"
Write-Host 'Now open the system, click the bell and press "Turn on".'
