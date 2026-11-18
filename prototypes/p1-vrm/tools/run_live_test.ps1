# Opens the P1 viewer in a visible Microsoft Edge window (separate temporary profile, the user's own Edge
# profile is not touched) with a test scenario, waits for results.json, then closes that window.
# Example: .\run_live_test.ps1 -Query 'test=clips&only=Original_Idle' -TimeoutSec 120
param(
    [Parameter(Mandatory = $true)][string]$Query,
    [int]$TimeoutSec = 600,
    [string]$Page = '',
    # Like the user's normal Edge: no autoplay exception (audio only after a user gesture).
    [switch]$NormalAutoplay,
    # DevTools port of the test browser (127.0.0.1 only, temporary profile) so a test can send a real user
    # gesture into ITS page (cdp_click.ps1) without moving the user's mouse. 0 = off.
    [int]$DebugPort = 0,
    [string]$Data = 'D:\AI\AIRA-Next-data'
)
$ErrorActionPreference = 'Stop'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$profile = Join-Path $env:TEMP 'aira-next-p1-edge'
# Fresh temporary profile every run: after a forced close Edge otherwise restores the previous test tabs,
# which then run in parallel. (This is the script's own temp profile, never the user's Edge profile.)
if (Test-Path $profile) { Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue }
$runs = Join-Path $Data 'test-runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$before = @(Get-ChildItem $runs -Directory -ErrorAction SilentlyContinue | ForEach-Object Name)
$url = "http://127.0.0.1:5173/$($Page)?" + ($Query -replace ' ', '%20')
$edgeArgs = @(
    "--user-data-dir=$profile", '--no-first-run', '--no-default-browser-check', '--new-window',
    '--hide-crash-restore-bubble', '--disable-session-crashed-bubble', '--restore-last-session=false',
    # Keep rendering at full rate when other windows cover this one (otherwise rAF stops and the run hangs).
    '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows',
    '--window-size=1280,900', '--window-position=40,40', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', $url)
if (-not $NormalAutoplay) { $edgeArgs = @('--autoplay-policy=no-user-gesture-required') + $edgeArgs }
if ($DebugPort) { $edgeArgs = @("--remote-debugging-port=$DebugPort", '--remote-debugging-address=127.0.0.1') + $edgeArgs }
$proc = Start-Process $edge -PassThru -ArgumentList $edgeArgs
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$result = $null
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 3
    $new = Get-ChildItem $runs -Directory | Where-Object { $before -notcontains $_.Name } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($new -and (Test-Path (Join-Path $new.FullName 'results.json'))) { $result = $new.FullName; break }
    if ($new -and (Test-Path (Join-Path $new.FullName 'error.json'))) { $result = $new.FullName; break }
}
Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" | Where-Object { $_.CommandLine -like "*aira-next-p1-edge*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
if (-not $result) { throw "no result within $TimeoutSec s" }
$result
