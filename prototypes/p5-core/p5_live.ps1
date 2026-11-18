# P5 live test for the user: real microphone, real speakers. Starts the core (new random token, its console
# window shows the log) and opens the character window in Microsoft Edge. In the window: "Mikrofon" (allow the
# microphone), then talk; interrupt AIRA by speaking while she talks. Close the core window to end.
# Needs Ollama, the STT bridge and Pocket TTS (AIRA's tools\Start-AIRA-Backends.ps1 -NoQwen).
#   powershell -ExecutionPolicy Bypass -File p5_live.ps1 [-SpeakingGate 1.5]
param([double]$SpeakingGate = 1.5)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
if (-not (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process 'D:\AI\voice-envs\xtts\Scripts\python.exe' -ArgumentList 'D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py', '5173' -WindowStyle Minimized
}
$token = -join ((1..32) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
Start-Process powershell -ArgumentList @('-NoExit', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $here 'run.ps1'),
    '-Token', $token, '-Port', '5280', '-SpeakingGate', "$SpeakingGate")
for ($i = 0; $i -lt 60 -and -not (Get-NetTCPConnection -LocalPort 5280 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
Start-Process 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' -ArgumentList "http://127.0.0.1:5173/?core=5280&token=$token"
