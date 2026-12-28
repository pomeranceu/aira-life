# AIRA Next copy of AIRA 0.8.3's tools\Start-AIRA-Backends.ps1, using the bridges in this folder (services\stt,
# services\tts: quiet expected disconnects). Differences: -SttDevice (cuda default = large-v3 on the GPU since 2026-12-26, before that large-v3-turbo, 0.28 s per utterance instead of 1.9 s with small on the CPU and fewer errors, measured 2026-11-18 with bench_stt.py; cpu = AIRA's original choice)
# and -SttModel. Starts AIRA's local backends if they are not already running:
#   Ollama (chat, GPU), STT bridge (Whisper, CPU), neural TTS bridge (Pocket TTS on CPU, port 8766,
#   or XTTS-v2 on GPU, port 8767 - chosen in AIRA Settings),
#   Qwen TTS server (English voice, GPU, optional).
# Every service listens on 127.0.0.1 only. Nothing is installed or downloaded by this script.
# Paths can be overridden with environment variables (see the param defaults below).
param(
    [string]$SttPython   = $(if ($env:AIRA_STT_PYTHON) { $env:AIRA_STT_PYTHON } else { "$env:USERPROFILE\qwen-tts-env\Scripts\python.exe" }),
    # pocket (CPU, default) or xtts (GPU ~2.2 GB; its weights are under the non-commercial CPML license).
    # Empty = the engine chosen in AIRA's Settings (tts.neural.engine in ~/.aira/aira.properties).
    [string]$TtsEngine   = $(if ($env:AIRA_TTS_ENGINE) { $env:AIRA_TTS_ENGINE } else { '' }),
    [string]$TtsPython   = $(if ($env:AIRA_TTS_PYTHON) { $env:AIRA_TTS_PYTHON } else { '' }),
    [string]$VoiceDir    = $(if ($env:AIRA_VOICE_DIR) { $env:AIRA_VOICE_DIR } else { 'D:\AI\voice-envs\voices' }),
    [string]$QwenServer  = $(if ($env:AIRA_QWEN_SERVER) { $env:AIRA_QWEN_SERVER } else { "$env:USERPROFILE\qwen-tts-env\Scripts\realtimetts-qwen-server.exe" }),
    [string]$OllamaApp   = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe",
    [ValidateSet('cpu', 'cuda', 'auto')][string]$SttDevice = $(if ($env:AIRA_STT_DEVICE) { $env:AIRA_STT_DEVICE } else { 'cuda' }),
    [string]$SttModel = '',
    [switch]$NoQwen,
    [switch]$Wait
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new() } catch { }
$ToolsDir = $PSScriptRoot
if (-not $TtsEngine) {
    $TtsEngine = 'pocket'
    $configFile = Join-Path $env:USERPROFILE '.aira\aira.properties'
    if (Test-Path -LiteralPath $configFile) {
        $line = Select-String -LiteralPath $configFile -Pattern '^\s*tts\.neural\.engine\s*=\s*(\S+)' | Select-Object -First 1
        if ($line) { $TtsEngine = $line.Matches[0].Groups[1].Value.Trim().ToLowerInvariant() }
    }
}
if ($TtsEngine -notin @('pocket', 'xtts')) { throw "Neznámý engine hlasu '$TtsEngine' (pocket nebo xtts)." }
# XTTS-v2 and Qwen TTS do not both fit next to the chat model in 12 GB; XTTS also speaks English.
if ($TtsEngine -eq 'xtts') { $NoQwen = $true }
$TtsPort = if ($TtsEngine -eq 'xtts') { 8767 } else { 8766 }
if (-not $TtsPython) { $TtsPython = "D:\AI\voice-envs\$TtsEngine\Scripts\python.exe" }
# The user accepted the Coqui Public Model License for XTTS-v2 on 2026-11-17; without this the
# library would stop and ask on the console of a hidden process.
if ($TtsEngine -eq 'xtts') { $env:COQUI_TOS_AGREED = '1' }
$LogDir = Join-Path $env:USERPROFILE '.aira\logs'
New-Item -ItemType Directory -Force $LogDir | Out-Null

function Test-Port([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try { return $client.ConnectAsync('127.0.0.1', $Port).Wait(400) -and $client.Connected } catch { return $false } finally { $client.Dispose() }
}

function Start-Backend([string]$Name, [int]$Port, [string]$Exe, [string[]]$Arguments) {
    if (Test-Port $Port) { Write-Host "  $Name už běží (port $Port)." -ForegroundColor Green; return }
    if (-not (Test-Path -LiteralPath $Exe)) { Write-Host "  $Name přeskočeno: nenalezeno $Exe" -ForegroundColor Yellow; return }
    $out = Join-Path $LogDir "$Name.out.log"; $err = Join-Path $LogDir "$Name.err.log"
    $options = @{ FilePath = $Exe; WindowStyle = 'Hidden'; RedirectStandardOutput = $out; RedirectStandardError = $err }
    if ($Arguments.Count -gt 0) { $options.ArgumentList = $Arguments }  # Start-Process rejects an empty list
    Start-Process @options | Out-Null
    Write-Host "  $Name spuštěno (port $Port, log $err)." -ForegroundColor Cyan
}

Write-Host 'AIRA backendy:' -ForegroundColor Cyan
if (Test-Port 11434) {
    Write-Host '  ollama už běží (port 11434).' -ForegroundColor Green
} elseif (Test-Path -LiteralPath $OllamaApp) {
    # The server itself: Ollama's tray app sometimes starts without it (2026-12-25, the port never opened).
    # The model's picture reader stays out of the graphics memory (AIRA sends no pictures): with it the model, Whisper
    # and the anime voices overflowed 12 GB and replies stopped (2026-12-26).
    $env:LLAMA_ARG_MMPROJ_OFFLOAD = '0'
    $env:OLLAMA_FLASH_ATTENTION = '1'  # needed by the next one: conversation memory in half the space
    $env:OLLAMA_KV_CACHE_TYPE = 'q8_0'
    Start-Process -FilePath $OllamaApp -ArgumentList 'serve' -WindowStyle Hidden | Out-Null
    Write-Host '  ollama spuštěna.' -ForegroundColor Cyan
} else {
    Write-Host "  ollama nenalezena ($OllamaApp)." -ForegroundColor Yellow
}
$sttArgs = @("`"$ToolsDir\stt\aira_stt_server.py`"", '--device', $SttDevice)
if ($SttModel) { $sttArgs += @('--model', $SttModel) }
Start-Backend 'stt' 8765 $SttPython $sttArgs
if ($TtsEngine -eq 'pocket') {
    # Switching back from XTTS: stop AIRA's own XTTS bridge, otherwise it and Qwen overflow 12 GB.
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
        Where-Object { $_.CommandLine -match 'aira_tts_server\.py' -and $_.CommandLine -match '--engine\s+xtts' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host '  tts-xtts ukončeno (přepnuto na Pocket).' -ForegroundColor Cyan }
}
Start-Backend "tts-$TtsEngine" $TtsPort $TtsPython @("`"$ToolsDir\tts\aira_tts_server.py`"", '--engine', $TtsEngine, '--port', $TtsPort, '--voice-dir', "`"$VoiceDir`"")
# The user's English anime voices (made with Qwen3-TTS VoiceDesign, 2026-12-26); without this service the others still work.
if ($TtsEngine -eq 'pocket') {
    Start-Backend 'tts-anime' 8768 "$env:USERPROFILE\qwen-tts-env\Scripts\python.exe" @("`"$ToolsDir\tts\aira_tts_server.py`"", '--engine', 'qwen', '--port', 8768, '--voice-dir', '"D:\AI\voice-envs\voices-anime"')
}
# Local SearXNG for web_search (installed in AIRA-Next-data\searxng, see docs/CONVERSATION_AGENT_REWORK_REPORT.md).
$SearxDir = 'D:\AI\AIRA-Next-data\searxng'
Start-Backend 'searxng' 8888 "$SearxDir\venv\Scripts\python.exe" @("`"$PSScriptRoot\searxng\run_searxng.py`"", "`"$SearxDir`"")
if (-not $NoQwen) {
    Start-Backend 'tts-qwen' 8080 $QwenServer @()
} elseif ($TtsEngine -eq 'xtts' -and (Test-Port 8080)) {
    Write-Host '  POZOR: Qwen TTS běží; vedle XTTS dojde grafická paměť. Ukonči realtimetts-qwen-server.' -ForegroundColor Yellow
}

if ($Wait) {
    # Models take a while to load; report when each port answers (at most ~2 minutes).
    $ports = [ordered]@{ stt = 8765; "tts-$TtsEngine" = $TtsPort }
    # Not the anime voices (8768): they load the longest and the core picks them up when they are ready.
    if (-not $NoQwen) { $ports['tts-qwen'] = 8080 }
    $ports['ollama'] = 11434
    $deadline = (Get-Date).AddSeconds(120)
    foreach ($entry in $ports.GetEnumerator()) {
        while (-not (Test-Port $entry.Value) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
        $state = if (Test-Port $entry.Value) { 'připraveno' } else { 'zatím neodpovídá (AIRA ho použije, až naběhne)' }
        Write-Host "  $($entry.Key): $state"
    }
}
