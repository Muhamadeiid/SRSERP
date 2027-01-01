@echo off
title SRS-ERP desktop notifications setup
rem Run once per PC by double-click, signed in to Windows as the person who uses it.
rem "srs-desktop-notifications.bat undo" removes the browser settings again.
set "SRS_FILE=%~f0"
set "SRS_ARG=%~1"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:SRS_FILE); & ([scriptblock]::Create($s.Substring($s.LastIndexOf('::PS::')+6)))"
if not defined SRS_TEST_ROOT pause
exit /b
::PS::
$site = 'http://192.168.0.30:8000'
$root = if ($env:SRS_TEST_ROOT) { $env:SRS_TEST_ROOT } else { 'HKLM\SOFTWARE\Policies' }
$undo = $env:SRS_ARG -eq 'undo'
$browsers = [ordered]@{ 'Google Chrome' = 'Google\Chrome'; 'Microsoft Edge' = 'Microsoft\Edge' }
# The first treats the site as secure (push needs that on plain http); the
# second answers "Allow" to the notification question for this site only.
$policies = 'OverrideSecurityRestrictionsOnInsecureOrigin', 'NotificationsAllowedForUrls'

function Get-Entries($key) {
    $item = Get-Item -LiteralPath "Registry::$key" -ErrorAction SilentlyContinue
    if ($item) { foreach ($n in $item.GetValueNames()) { [pscustomobject]@{ Name = $n; Value = $item.GetValue($n) } } }
}

Write-Host ''
Write-Host ' SRS-ERP desktop notifications' -ForegroundColor Cyan
Write-Host " $site"
Write-Host ''

# 1. Browser settings for the whole PC (needs an administrator). Existing entries are kept.
$commands = @()
foreach ($path in $browsers.Values) {
    foreach ($policy in $policies) {
        $key = "$root\$path\$policy"
        $entries = @(Get-Entries $key)
        $mine = @($entries | Where-Object { $_.Value -eq $site })
        if ($undo) {
            foreach ($e in $mine) { $commands += "reg delete `"$key`" /v $($e.Name) /f" }
        } elseif (-not $mine) {
            $n = 1
            while ($entries.Name -contains "$n") { $n++ }
            $commands += "reg add `"$key`" /v $n /t REG_SZ /d `"$site`" /f"
        }
    }
}
if ($commands) {
    $line = '/c ' + ($commands -join ' & ')
    try {
        if ($env:SRS_TEST_ROOT) { Start-Process cmd.exe -ArgumentList $line -Wait -WindowStyle Hidden }
        else {
            Write-Host ' Windows will ask for administrator permission: choose Yes.'
            Start-Process cmd.exe -ArgumentList $line -Verb RunAs -Wait -WindowStyle Hidden
        }
    } catch { Write-Host ' Administrator permission was refused.' -ForegroundColor Red }
}
$failed = $false
foreach ($b in $browsers.GetEnumerator()) {
    $set = @($policies | Where-Object { @(Get-Entries "$root\$($b.Value)\$_").Value -contains $site }).Count
    $ok = if ($undo) { $set -eq 0 } else { $set -eq $policies.Count }
    if ($ok) { Write-Host " [OK] $($b.Key) settings" -ForegroundColor Green }
    else { Write-Host " [FAILED] $($b.Key) settings" -ForegroundColor Red; $failed = $true }
}
if ($undo) { Write-Host ''; Write-Host ' Removed. Close the browser completely and open it again.'; return }

# 2. Windows itself may have notifications turned off for the browser (this user only).
$base = 'HKCU:\Software\Microsoft\Windows\CurrentVersion'
foreach ($app in Get-ChildItem "$base\Notifications\Settings" -ErrorAction SilentlyContinue) {
    if ($app.PSChildName -match '^(Chrome|MSEdge)(\.\w+)?$' -and $app.GetValue('Enabled') -eq 0) {
        Remove-ItemProperty -LiteralPath $app.PSPath -Name Enabled
        Write-Host " [OK] Windows notifications were off for $($app.PSChildName): turned on" -ForegroundColor Green
    }
}
if ((Get-ItemProperty "$base\PushNotifications" -ErrorAction SilentlyContinue).ToastEnabled -eq 0) {
    Write-Host ' [CHECK] All Windows notifications are off: Settings > System > Notifications > On' -ForegroundColor Yellow
}

Write-Host ''
if ($failed) { Write-Host ' Not finished: run this file again with an administrator.' -ForegroundColor Red; return }
Write-Host ' Now:' -ForegroundColor Cyan
Write-Host '  1. Close ALL Chrome and Edge windows, then open the browser again.'
Write-Host "  2. Open $site and sign in with your own account."
Write-Host '  3. Click the bell, then "Turn on".'
Write-Host ''
