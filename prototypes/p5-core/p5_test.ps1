# P5 live test: builds and starts the core (fresh random token), runs the character window's p5 scenario
# in a visible Edge window, then stops the core. Needs Ollama, the STT bridge and Pocket TTS running
# (AIRA's tools\Start-AIRA-Backends.ps1 -NoQwen) and serve.py of p1-vrm on :5173 (started if missing).
#   powershell -ExecutionPolicy Bypass -File p5_test.ps1 [-Record] [-Extra 'echo=0.4']
param([switch]$Record, [string]$Extra = '', [int]$TimeoutSec = 600, [double]$SpeakingGate = 1.5)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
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
    $q = "mute=1&test=p5&core=5280&token=$token$(if ($Record) { '&record=1' })$(if ($Extra) { '&' + $Extra })"
    & (Join-Path $here '..\p1-vrm\tools\run_live_test.ps1') -Query $q -TimeoutSec $TimeoutSec
} finally {
    Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" | Where-Object { $_.CommandLine -like '*cz.aira.next.p5.CoreGateway*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $core.Id -Force -ErrorAction SilentlyContinue
    "core log: $coreLog"
}
