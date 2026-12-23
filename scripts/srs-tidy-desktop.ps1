# Tidies the production server's Desktop. Nothing is deleted.
#
#   * SRS log files go to srs_stack\logs (where the scripts now write them).
#   * Other loose files (old setup/debug leftovers) go to
#     srs_stack\desktop-archive\<date>, with moved-files.txt listing them.
#   * Three shortcuts are (re)created: SRS ERP, SRS Update, SRS Logs.
#
# Shortcuts (.lnk/.url), scripts (.ps1/.bat/.cmd/.vbs - a scheduled task may
# start the server from one), folders and desktop.ini stay where they are.
# Files that are in use are skipped and reported.
#
# srs-update.ps1 runs this once (marker: srs_stack\logs\.desktop-tidied);
# run it again by hand any time:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\srs-tidy-desktop.ps1

param(
    [string]$Stack = 'C:\Users\RotemSRS_ERP\srs_stack',
    [string]$DesktopPath = [Environment]::GetFolderPath('Desktop')
)

$ErrorActionPreference = 'Continue'
$stack   = $Stack
$repo    = Join-Path $stack 'srserp'
$logs    = Join-Path $stack 'logs'
$desktop = $DesktopPath
$archive = Join-Path $stack ("desktop-archive\" + (Get-Date -Format 'yyyy-MM-dd_HHmm'))
New-Item -ItemType Directory -Force -Path $logs | Out-Null

$logPatterns = @('srs-update*.log', 'srs-launcher*.log', 'php-*.log', 'srs-gateway-*.log',
                 'laravel-scheduler-*.log', 'mysqld-*.log', 'lock_apply*.log', 'deploy_log*')
$keepExtensions = @('.lnk', '.url', '.ps1', '.bat', '.cmd', '.vbs')
$moved = @(); $skipped = @()

function Move-One($file, $target) {
    try {
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        $dest = Join-Path $target $file.Name
        if (Test-Path -LiteralPath $dest) {
            $dest = Join-Path $target ("{0}_{1}{2}" -f $file.BaseName, (Get-Date -Format 'HHmmss'), $file.Extension)
        }
        Move-Item -LiteralPath $file.FullName -Destination $dest -ErrorAction Stop
        $script:moved += "$($file.Name)  ->  $dest"
    } catch {
        $script:skipped += "$($file.Name)  ($($_.Exception.Message))"
    }
}

foreach ($file in Get-ChildItem -LiteralPath $desktop -File -Force) {
    if ($file.Name -ieq 'desktop.ini' -or $keepExtensions -contains $file.Extension.ToLower()) { continue }
    $isLog = $logPatterns | Where-Object { $file.Name -like $_ }
    if ($isLog) { Move-One $file $logs } else { Move-One $file $archive }
}

# Shortcuts
$shell = New-Object -ComObject WScript.Shell
$update = $shell.CreateShortcut((Join-Path $desktop 'SRS Update.lnk'))
$update.TargetPath = "$env:WINDIR\System32\cmd.exe"
$update.Arguments = "/k cd /d `"$repo`" && git pull origin main && powershell.exe -NoProfile -ExecutionPolicy Bypass -File `".\scripts\srs-update.ps1`" -RefreshFrontend"
$update.WorkingDirectory = $repo
$update.Description = 'Pull the latest SRS-ERP from GitHub and update the server'
$update.IconLocation = "$env:WINDIR\System32\shell32.dll,238"
$update.Save()

$logsLink = $shell.CreateShortcut((Join-Path $desktop 'SRS Logs.lnk'))
$logsLink.TargetPath = $logs
$logsLink.Description = 'SRS-ERP server logs'
$logsLink.Save()

Set-Content -LiteralPath (Join-Path $desktop 'SRS ERP.url') -Encoding ASCII -Value @(
    '[InternetShortcut]', 'URL=http://192.168.0.30:8000/'
)

if ($moved.Count -and (Test-Path $archive)) {
    Set-Content -LiteralPath (Join-Path $archive 'moved-files.txt') -Value $moved
}
Set-Content -LiteralPath (Join-Path $logs '.desktop-tidied') -Value (Get-Date -Format s)

Write-Host "Desktop tidied: $($moved.Count) file(s) moved, $($skipped.Count) skipped."
$moved | ForEach-Object { Write-Host "  moved   $_" }
$skipped | ForEach-Object { Write-Host "  skipped $_" }
if (Test-Path $archive) { Write-Host "Old files are in: $archive" }
