# P5 core: compiles the gateway against the compiled AIRA 0.8.3 classes (used unchanged, read only) and
# starts it. Needs JDK 21; no Maven. The token must be given (the character window gets the same one).
#   powershell -ExecutionPolicy Bypass -File run.ps1 -Token <16+ chars> [-Port 5280] [-BuildOnly]
#   powershell -ExecutionPolicy Bypass -File run.ps1 -Check     (self-check of the cue tracking, no services)
#   powershell -ExecutionPolicy Bypass -File run.ps1 -Persona   (10-turn personality/Czech/speed check, live model)
#   -SpeakingGate 3   (VAD threshold factor while AIRA speaks; 1.5 default with the window's echo cancellation)
param([string]$Token = $env:AIRA_CORE_TOKEN, [int]$Port = 5280, [switch]$BuildOnly, [switch]$Check, [switch]$Persona, [double]$SpeakingGate = 1.5, [string]$DataHome)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$aira = 'D:\AI\AIRA-Desktop-v0.8.3\target\classes'
$m2 = Join-Path $env:USERPROFILE '.m2\repository'
$cp = @(
    $aira,
    "$m2\com\fasterxml\jackson\core\jackson-databind\2.22.4\jackson-databind-2.22.4.jar",
    "$m2\com\fasterxml\jackson\core\jackson-core\2.22.4\jackson-core-2.22.4.jar",
    "$m2\com\fasterxml\jackson\core\jackson-annotations\2.22\jackson-annotations-2.22.jar",
    "$m2\org\xerial\sqlite-jdbc\3.50.3.0\sqlite-jdbc-3.50.3.0.jar",
    "$here\lib\Java-WebSocket-1.6.0.jar",
    "$here\lib\slf4j-api-2.0.13.jar"
) -join ';'
$out = Join-Path $here 'out'
$src = Get-ChildItem (Join-Path $here 'src') -Recurse -Filter *.java | ForEach-Object FullName
& javac --release 21 -encoding UTF-8 -d $out -cp $cp @src
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }
if ($BuildOnly) { return }
# Extra core options for tests, e.g. $env:AIRA_P5_JAVA_OPTS = '-Daira.p5.verifySpeech=true'
$extra = @(if ($env:AIRA_P5_JAVA_OPTS) { $env:AIRA_P5_JAVA_OPTS -split '\s+' })
if ($Persona) {
    # Personality / Czech / speed check with the live model and web tools (no browser, no voice).
    Push-Location $here
    try { & java '-Dfile.encoding=UTF-8' "-Daira.p5.prompt=$here\prompts\aira-system.cs.txt" @extra -cp "$out;$cp" cz.aira.next.p5.PersonaCheck } finally { Pop-Location }
    return
}
if ($Check) {
    & java -ea '-Dfile.encoding=UTF-8' -cp "$out;$cp" cz.aira.next.p5.CueTrackerCheck
    if ($LASTEXITCODE -ne 0) { throw 'CueTrackerCheck failed' }
    Push-Location $here
    try { & java -ea '-Dfile.encoding=UTF-8' -cp "$out;$cp" cz.aira.next.p5.EngineCheck } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw 'EngineCheck failed' }
    return
}
if (-not $Token -or $Token.Length -lt 16) { throw 'Token (min. 16 znaků) chybí: -Token nebo AIRA_CORE_TOKEN' }
$env:AIRA_CORE_TOKEN = $Token
& java '-Dfile.encoding=UTF-8' "-Daira.p5.speakingGate=$SpeakingGate" "-Daira.p5.prompt=$here\prompts\aira-system.cs.txt" "-Daira.p5.apps=$here\tools\apps.ps1" @extra -cp "$out;$cp" cz.aira.next.p5.CoreGateway "--port=$Port" @(if ($DataHome) { "--home=$DataHome" })
