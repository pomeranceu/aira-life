# P5 live test for the user: real microphone, real speakers. Starts the core (new random token, its console
# window shows the log) and opens the character window in Microsoft Edge. In the window: "Mikrofon" (allow the
# microphone), then talk; interrupt AIRA by speaking while she talks. Close the core window to end.
# Needs Ollama, the STT bridge and Pocket TTS; missing ones are started (services\Start-AIRA-Next-Backends.ps1).
#   powershell -ExecutionPolicy Bypass -File p5_live.ps1 [-SpeakingGate 1.5]
param([double]$SpeakingGate = 1.5)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
if (-not (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process 'D:\AI\voice-envs\xtts\Scripts\python.exe' -ArgumentList 'D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py', '5173' -WindowStyle Minimized
}
# Voice services: without Pocket TTS (8766) Czech replies have no voice. (Live test 2026-11-19: Pocket had
# stopped and AIRA spoke with the Windows voice.) Missing services are started; the ones running are kept.
$need = @{ 'Ollama' = 11434; 'STT' = 8765; 'Pocket TTS' = 8766 }
$missing = $need.GetEnumerator() | Where-Object { -not (Get-NetTCPConnection -LocalPort $_.Value -State Listen -ErrorAction SilentlyContinue) }
if ($missing) {
    Write-Host ('Spouštím chybějící služby: ' + (($missing | ForEach-Object Name) -join ', ')) -ForegroundColor Cyan
    & powershell -ExecutionPolicy Bypass -File (Join-Path $here '..\..\services\Start-AIRA-Next-Backends.ps1') -Wait
}
if (-not (Get-NetTCPConnection -LocalPort 8766 -State Listen -ErrorAction SilentlyContinue)) {
    Write-Host 'CHYBA: Pocket TTS (port 8766) neběží – AIRA nebude mít český hlas. Log: %USERPROFILE%\.aira\logs\tts-pocket.err.log' -ForegroundColor Red
}
$token = -join ((1..32) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
Start-Process powershell -ArgumentList @('-NoExit', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $here 'run.ps1'),
    '-Token', $token, '-Port', '5280', '-SpeakingGate', "$SpeakingGate")
for ($i = 0; $i -lt 60 -and -not (Get-NetTCPConnection -LocalPort 5280 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
Start-Process 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' -ArgumentList "http://127.0.0.1:5173/?core=5280&token=$token"
