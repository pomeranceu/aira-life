# P5 live test: builds and starts the core (fresh random token), runs the character window's p5 scenario
# in a visible Edge window, then stops the core. Needs Ollama, the STT bridge and Pocket TTS running
# (AIRA's tools\Start-AIRA-Backends.ps1 -NoQwen) and serve.py of p1-vrm on :5173 (started if missing).
#   powershell -ExecutionPolicy Bypass -File p5_test.ps1 [-Record] [-Extra 'echo=0.4']
#   -NormalAutoplay: Edge as the user runs it (audio only after a gesture); the script clicks once into the
#   page after -ClickAfter seconds (real mouse input, the cursor is put back) to unlock the voice.
param([switch]$Record, [string]$Extra = '', [int]$TimeoutSec = 600, [double]$SpeakingGate = 1.5,
      [switch]$NormalAutoplay, [int]$ClickAfter = 14, [string]$Kind = 'p5',
      # -VerifySpeech: the core transcribes the audio of every sentence and records words the voice skipped.
      [switch]$VerifySpeech)
if ($VerifySpeech) { $env:AIRA_P5_JAVA_OPTS = '-Daira.p5.verifySpeech=true' } else { $env:AIRA_P5_JAVA_OPTS = '' }
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
# Leftovers of an aborted earlier run (its test window would keep reconnecting to the new core and its
# click target has the same title): only the test browser profile and P5 cores, never anything else.
Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -eq 'msedge.exe' -and $_.CommandLine -like '*aira-next-p1-edge*') -or
    ($_.Name -eq 'java.exe' -and $_.CommandLine -like '*cz.aira.next.p5.CoreGateway*') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
$py = 'D:\AI\voice-envs\xtts\Scripts\python.exe'
if (-not (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process $py -ArgumentList 'D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py', '5173' -WindowStyle Hidden
    Start-Sleep 2
}
$token = -join ((1..32) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
$logDir = 'D:\AI\AIRA-Next-data\test-runs'
$coreLog = Join-Path $logDir "p5-core-$(Get-Date -Format 'yyyy-MM-ddTHH-mm-ss').log"
& powershell -ExecutionPolicy Bypass -File (Join-Path $here 'run.ps1') -BuildOnly
$core = Start-Process powershell -PassThru -WindowStyle Hidden -RedirectStandardError $coreLog -ArgumentList @(
    '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $here 'run.ps1'), '-Token', $token, '-Port', '5280', '-SpeakingGate', "$SpeakingGate")
try {
    for ($i = 0; $i -lt 60 -and -not (Get-NetTCPConnection -LocalPort 5280 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
    $q = "mute=1&test=$Kind&core=5280&token=$token$(if ($Record) { '&record=1' })$(if ($Extra) { '&' + $Extra })"
    $runner = Join-Path $here '..\p1-vrm\tools\run_live_test.ps1'
    if (-not $NormalAutoplay) {
        & $runner -Query $q -TimeoutSec $TimeoutSec
    } else {
        $job = Start-Job -ScriptBlock { param($r, $q, $t) & $r -NormalAutoplay -DebugPort 9333 -Query $q -TimeoutSec $t } -ArgumentList $runner, $q, $TimeoutSec
        Start-Sleep -Seconds $ClickAfter
        # One click into the 3D view of the TEST page, as a user gesture through the test browser's DevTools
        # protocol: no OS input, the user's mouse and windows are untouched. (OS-level clicks were unreliable
        # for a window in the background, and one earlier went into another window.)
        $clicked = & (Join-Path $here '..\p1-vrm\tools\cdp_click.ps1') -Port 9333 -X 350 -Y 450
        "click into the test page (DevTools): $clicked"
        Receive-Job $job -Wait -AutoRemoveJob
    }
} finally {
    Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" | Where-Object { $_.CommandLine -like '*cz.aira.next.p5.CoreGateway*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $core.Id -Force -ErrorAction SilentlyContinue
    "core log: $coreLog"
}
