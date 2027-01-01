# Builds props/props.glb, the things in her hands: draws atlas.html with Edge, then runs make_props.py in a Blender of its own.
# Her own umbrella and stickers (props/<character>.png) come from the same page. -Blend <file.blend> also saves the models for a look in Blender.
param([string]$Blender = 'D:\SteamLibrary\steamapps\common\Blender\blender.exe', [string]$Blend, [switch]$PicturesOnly)
$ErrorActionPreference = 'Stop'
$out = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'props\props.glb'
$tmp = Join-Path $env:TEMP "aira-props-$PID"
New-Item -ItemType Directory -Force $tmp, (Split-Path $out) | Out-Null
try {
    $atlas = Join-Path $tmp 'atlas.png'
    $page = ([Uri](Join-Path $PSScriptRoot 'atlas.html')).AbsoluteUri
    $pictures = [ordered]@{ $atlas = $page }
    foreach ($id in 'arielle', 'lilith', 'hackerka', 'kocka', 'rika-yandere') { $pictures[(Join-Path (Split-Path $out) "$id.png")] = "${page}?set=$id" }
    foreach ($to in $pictures.Keys) {
        $new = Join-Path $tmp 'new.png'
        Start-Process "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe" -Wait -WindowStyle Hidden -ArgumentList '--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=`"$tmp\edge`"", '--window-size=2048,2048', '--force-device-scale-factor=1', "--screenshot=`"$new`"", $pictures[$to]
        if (-not (Test-Path $new)) { throw "Edge drew no $to" }
        Move-Item -Force $new $to
    }
    if ($PicturesOnly) { return }
    $files = @($atlas, $out) + @($Blend | Where-Object { $_ })
    & $Blender --background --factory-startup --python-exit-code 3 --python (Join-Path $PSScriptRoot 'make_props.py') -- @files | Select-String 'PROP|Error'
    if ($LASTEXITCODE) { throw "Blender ended with $LASTEXITCODE" }
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
