# AIRA: window + core with tools. The brain is chosen in the window: NVIDIA's free models or the local one (both with
# Whisper and Pocket TTS on this computer), or Gemini Live. This console is the core: closing it ends AIRA.
# Port 8792: the keys are saved by the browser for this address.
# The desktop app (p4-overlay) runs this hidden with its own token; -Stop only ends the core.
param([switch]$Stop)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
function Get-Listener($Port) { Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 }
# A core left from an earlier start has another token: replace it (only AIRA's own process).
$old = Get-Listener 5290
if ($old) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($old.OwningProcess)"
    if ($process.CommandLine -notmatch 'cz\.aira\.next\.p5\.CoreGateway') { throw 'Port 5290 používá jiný program.' }
    Stop-Process -Id $old.OwningProcess
    Start-Sleep -Seconds 1
}
if ($Stop) { return }
if (-not (Get-Listener 8792)) {
    Start-Process python -ArgumentList "`"$(Join-Path $here '..\p1-vrm\serve.py')`"", '8792' -WindowStyle Hidden
}
# Whisper (GPU), Czech voice, web search and Ollama; the ones already running are kept.
& (Join-Path $here '..\..\services\Start-AIRA-Next-Backends.ps1') -TtsEngine pocket -NoQwen -Wait
$token = if ($env:AIRA_CORE_TOKEN) { $env:AIRA_CORE_TOKEN } else { -join ((1..32) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }) }
$url = "http://127.0.0.1:8792/?core=5290&token=$token&brain=window"
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if ($env:AIRA_NO_BROWSER) { Write-Host $url } else { Start-Process $chrome -ArgumentList "--app=$url" }
$env:AIRA_P5_JAVA_OPTS = ('-Daira.p5.brain=window ' + $env:AIRA_P5_JAVA_OPTS).Trim()
& (Join-Path $here 'run.ps1') -Token $token -Port 5290 -DataHome 'D:\AI\AIRA-Life-data\p5-home'
