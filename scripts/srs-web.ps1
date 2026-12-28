# Starts / stops the SRS-ERP web front on port 8000. Dot-source it:
#   . "$PSScriptRoot\srs-web.ps1"
#   Stop-SrsWeb -Php $php
#   Start-SrsWeb -Php $php -Backend $backend -LogDir $logDir -Logger ${function:Log}
#
# Layout (2026-12-23): scripts\srs-gateway.js (Node) listens on 0.0.0.0:8000,
# serves the built frontend itself and spreads API requests over several
# `php -S` workers on 127.0.0.1:8101..810N, all with OPcache on. PHP's own
# server handles one request at a time, which made the ERP slow for everyone.
# If Node is missing or the gateway does not answer, it falls back to the old
# single `php -S 0.0.0.0:8000`, so the site always comes up.

$SrsWorkerPorts = 8101..8104
$SrsScriptsDir = $PSScriptRoot
$SrsNode = 'C:\Users\RotemSRS_ERP\srs_stack\node_msi\PFiles64\nodejs\node.exe'

function Get-SrsPhpArgs([string]$Php, [string]$LogDir) {
    $opcacheDir = Join-Path (Split-Path $Php) 'opcache-cache'
    New-Item -ItemType Directory -Force -Path $opcacheDir | Out-Null
    $list = @(
        '-d', 'display_errors=0', '-d', 'display_startup_errors=0', '-d', 'log_errors=1',
        '-d', "error_log=$(Join-Path $LogDir 'php-error.log')"
    )
    # Load OPcache unless php.ini already does (loading it twice only warns).
    $loaded = (& $Php -m 2>$null) -contains 'Zend OPcache'
    $dll = Join-Path (Split-Path $Php) 'ext\php_opcache.dll'
    if (-not $loaded -and (Test-Path $dll)) { $list += @('-d', 'zend_extension=opcache') }
    $list += @(
        '-d', 'opcache.enable=1', '-d', 'opcache.memory_consumption=96',
        '-d', 'opcache.interned_strings_buffer=16', '-d', 'opcache.max_accelerated_files=20000',
        '-d', 'opcache.validate_timestamps=1',
        # An update restarts the workers, so files need no check every 2 seconds.
        '-d', 'opcache.revalidate_freq=60',
        '-d', 'realpath_cache_size=4096K', '-d', 'realpath_cache_ttl=600',
        # Windows: a worker that cannot attach the shared cache uses files instead.
        '-d', "opcache.file_cache=$opcacheDir", '-d', 'opcache.file_cache_fallback=1'
    )
    return $list
}

function Test-SrsWeb([int]$Port = 8000) {
    try {
        Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 5 -EA Stop | Out-Null
        return $true
    } catch {
        # Any HTTP answer (401/404...) means Laravel is serving.
        return [bool]$_.Exception.Response
    }
}

function Stop-SrsWeb([string]$Php) {
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -EA SilentlyContinue |
        Where-Object { $_.CommandLine -match 'srs-gateway\.js' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -EA SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='php.exe'" -EA SilentlyContinue |
        Where-Object { $_.ExecutablePath -eq $Php -and $_.CommandLine -match '\s-S\s' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -EA SilentlyContinue }
    Start-Sleep 2
}

function Start-SrsWeb([string]$Php, [string]$Backend, [string]$LogDir, [scriptblock]$Logger) {
    $public = Join-Path $Backend 'public'
    $phpArgs = Get-SrsPhpArgs $Php $LogDir
    $gateway = Join-Path $SrsScriptsDir 'srs-gateway.js'

    if ((Test-Path $SrsNode) -and (Test-Path $gateway)) {
        foreach ($port in $SrsWorkerPorts) {
            Start-Process -FilePath $Php -ArgumentList ($phpArgs + @('-S', "127.0.0.1:$port", '-t', "`"$public`"")) `
                -WorkingDirectory $Backend `
                -RedirectStandardOutput (Join-Path $LogDir "php-worker-$port-out.log") `
                -RedirectStandardError (Join-Path $LogDir "php-worker-$port-err.log") `
                -WindowStyle Hidden
        }
        Start-Sleep 2
        $gwArgs = @("`"$gateway`"", "`"$public`"", '0.0.0.0:8000') + ($SrsWorkerPorts | ForEach-Object { "$_" })
        Start-Process -FilePath $SrsNode -ArgumentList $gwArgs -WorkingDirectory $Backend `
            -RedirectStandardOutput (Join-Path $LogDir 'srs-gateway-out.log') `
            -RedirectStandardError (Join-Path $LogDir 'srs-gateway-err.log') `
            -WindowStyle Hidden
        for ($i = 0; $i -lt 10; $i++) {
            Start-Sleep 1
            if (Test-SrsWeb) {
                & $Logger "Web started: gateway on 0.0.0.0:8000 with $($SrsWorkerPorts.Count) PHP workers (OPcache on)."
                return
            }
        }
        & $Logger "WARNING: the gateway did not answer; falling back to the single PHP server. See srs-gateway-err.log."
        Stop-SrsWeb $Php
    } else {
        & $Logger "Node or srs-gateway.js not found; using the single PHP server."
    }

    Start-Process -FilePath $Php -ArgumentList ($phpArgs + @('-S', '0.0.0.0:8000', '-t', "`"$public`"")) `
        -WorkingDirectory $Backend `
        -RedirectStandardOutput (Join-Path $LogDir 'php-server-out.log') `
        -RedirectStandardError (Join-Path $LogDir 'php-server-err.log') `
        -WindowStyle Hidden
    Start-Sleep 3
    & $Logger "Web started: single PHP server on 0.0.0.0:8000."
}
