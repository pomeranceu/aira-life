# P4 live test on the real desktop: transparency, click-through, drag, resize, both monitors, DPI scale,
# and CPU / GPU memory / frame rate at 60 and 30 frames/s. Real mouse input through SendInput (moves the
# cursor for a few seconds; it is put back at the end). Needs serve.py of p1-vrm running on :5173.
# Output: D:\AI\AIRA-Next-data\test-runs\p4-<time>\ (results.json + screenshots over the test probe).
#   powershell -ExecutionPolicy Bypass -File p4_test.ps1 [-Scale 1.5] [-Only perf]
param([double]$Scale = 0, [string]$Only = '')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'desktop.ps1')
$app = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $app 'vendor\electron\electron.exe'
$out = "D:\AI\AIRA-Next-data\test-runs\p4-$(Get-Date -Format 'yyyy-MM-ddTHH-mm-ss')$(if ($Scale) { "-scale$Scale" })"
New-Item -ItemType Directory -Force $out | Out-Null
$results = [ordered]@{ scale = $Scale }
# -Scale uses Chromium's --force-device-scale-factor. Note: with it Electron 45 reports the displays scaled
# twice (2560 px wide as 1138 DIP), so it is NOT valid for the multi-monitor checks; real per-monitor
# scaling (Windows Settings -> Display) is the meaningful test. Kept for the renderer DPR check.
$orig = Get-Cursor

function Start-Overlay([int]$fps) {
    try { Get-P4 quit | Out-Null; Start-Sleep 2 } catch {}
    $argv = @($app, '--test', "--fps=$fps")
    if ($Scale) { $argv += "--force-device-scale-factor=$Scale" }
    Start-Process $electron -ArgumentList $argv | Out-Null
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 500
        try { $s = Get-P4; if ($s.renderer.fps -gt 0) { Start-Sleep 2; return Get-P4 } } catch {}
    }
    throw 'overlay did not start'
}

function Shot([string]$name) {
    $b = (Get-P4).bounds
    # Exactly the window (over the test probe): nothing of the user's own desktop ends up in test files.
    Save-Screen $b.x $b.y $b.width $b.height (Join-Path $out "$name.png")
}

function Test-Clicks([string]$label) {
    $s = Get-P4 probeFollow
    $b = $s.bounds
    $pts = @(
        @{ n = 'transparent top left'; x = 30; y = 30; want = 'probe' },
        @{ n = 'torso'; x = [int]($b.width * 0.5); y = [int]($b.height * 0.3); want = 'overlay' },
        @{ n = 'gap between the legs'; x = [int]($b.width * 0.5); y = [int]($b.height * 0.66); want = 'probe' },
        @{ n = 'face'; x = [int]($b.width * 0.5); y = [int]($b.height * 0.08); want = 'overlay' },
        @{ n = 'transparent right'; x = $b.width - 25; y = [int]($b.height * 0.5); want = 'probe' },
        @{ n = 'skirt'; x = [int]($b.width * 0.5); y = [int]($b.height * 0.4); want = 'overlay' },
        @{ n = 'transparent bottom left'; x = 25; y = $b.height - 25; want = 'probe' }
    )
    $rows = foreach ($p in $pts) {
        $tx = $b.x + $p.x; $ty = $b.y + $p.y
        Move-To $tx $ty
        Start-Sleep -Milliseconds 350
        $pre = Get-P4
        $cur = Get-Cursor
        $before = $pre.probeClicks
        $downsBefore = [int](Get-P4 js "code=$([uri]::EscapeDataString('__p1.overlay.downs ?? 0'))").value
        [P4Input]::Down(); Start-Sleep -Milliseconds 60; [P4Input]::Up()
        Start-Sleep -Milliseconds 300
        $st = Get-P4
        $downs = [int](Get-P4 js "code=$([uri]::EscapeDataString('__p1.overlay.downs ?? 0'))").value
        # Where the press actually arrived: the probe below, the character window, or neither.
        $got = if ($st.probeClicks -gt $before) { 'probe' } elseif ($downs -gt $downsBefore) { 'overlay' } else { 'none' }
        [ordered]@{ point = $p.n; x = $p.x; y = $p.y; want = $p.want; got = $got; ok = ($got -eq $p.want)
            preIgnoring = $pre.ignoring; preOver = $pre.renderer.over; cursorOnTarget = $(($pp = PhysPoint $tx $ty) | Out-Null; ([math]::Abs($cur.X - $pp.x) -le 1) -and ([math]::Abs($cur.Y - $pp.y) -le 1)) }
    }
    $results["clicks_$label"] = $rows
}

try {
    if (-not $Only -or $Only -eq 'ui') {
        $s = Start-Overlay 60
        $results.displays = $s.displays
        $results.start = @{ bounds = $s.bounds; renderer = $s.renderer }
        Get-P4 probeFollow | Out-Null
        Shot '01-start-over-probe'
        Test-Clicks 'start'

        # Drag: grab the torso and move the window left and up.
        $b = (Get-P4).bounds
        Invoke-Drag ($b.x + [int]($b.width / 2)) ($b.y + [int]($b.height * 0.3)) -300 -120
        $a = (Get-P4).bounds
        $results.drag = @{ before = $b; after = $a; moved = @(($a.x - $b.x), ($a.y - $b.y)); ok = ([math]::Abs($a.x - $b.x + 300) -le 4) }
        Get-P4 probeFollow | Out-Null
        Shot '02-after-drag'

        # Drag far past the bottom-right corner: the window must end inside the work area.
        $b = (Get-P4).bounds
        Invoke-Drag ($b.x + [int]($b.width / 2)) ($b.y + [int]($b.height * 0.3)) 3000 1500 40
        $a = (Get-P4).bounds
        $d = (Get-P4).displays | Where-Object { $a.x -ge $_.workArea.x -and $a.x -lt ($_.workArea.x + $_.workArea.width) } | Select-Object -First 1
        $inside = $d -and ($a.x + $a.width -le $d.workArea.x + $d.workArea.width) -and ($a.y + $a.height -le $d.workArea.y + $d.workArea.height)
        $results.dragOffScreen = @{ after = $a; insideWorkArea = [bool]$inside }

        # Resize with Ctrl + wheel over the character (bottom centre stays).
        $b = (Get-P4).bounds
        Invoke-CtrlWheel ($b.x + [int]($b.width / 2)) ($b.y + [int]($b.height * 0.35)) -2
        $smaller = (Get-P4).bounds
        Invoke-CtrlWheel ($smaller.x + [int]($smaller.width / 2)) ($smaller.y + [int]($smaller.height * 0.35)) 1
        $bigger = (Get-P4).bounds
        $results.resize = @{ before = $b; afterTwoDown = $smaller; afterOneUp = $bigger
            ratioDown = [math]::Round($smaller.height / $b.height, 3); bottomKept = (($b.y + $b.height) -eq ($smaller.y + $smaller.height)) }
        Get-P4 probeFollow | Out-Null
        Shot '03-after-resize'
        Test-Clicks 'resized'

        # Every monitor: move there (API), screenshot, clicks; then a real drag across the monitor border.
        $i = 0
        foreach ($disp in (Get-P4).displays) {
            Get-P4 toDisplay "i=$i" | Out-Null
            Start-Sleep 1
            Get-P4 probeFollow | Out-Null
            Start-Sleep -Milliseconds 500
            $st = Get-P4
            $results["display$i"] = @{ display = $disp; bounds = $st.bounds; renderer = $st.renderer }
            Shot "04-display$i"
            Test-Clicks "display$i"
            $i++
        }
        $b = (Get-P4).bounds
        $border = ((Get-P4).displays | Sort-Object { $_.bounds.x } | Select-Object -Last 1).bounds.x
        $dx = if ($b.x -ge $border) { ($border - 700) - $b.x } else { ($border + 300) - $b.x }
        Invoke-Drag ($b.x + [int]($b.width / 2)) ($b.y + [int]($b.height * 0.3)) $dx 0 60
        Start-Sleep 1
        $st = Get-P4
        $results.dragAcrossMonitors = @{ before = $b; after = $st.bounds; renderer = $st.renderer }
        Get-P4 probeFollow | Out-Null
        Shot '05-after-drag-across'
        Test-Clicks 'acrossMonitors'
        Get-P4 probeHide | Out-Null
    }

    if (-not $Only -or $Only -eq 'perf') {
        # Performance: 20 s idle animation at each frame limit; probe hidden (it is not part of the app).
        foreach ($fps in 60, 30) {
            $s = Start-Overlay $fps
            Get-P4 probeHide | Out-Null
            Start-Sleep 3
            $samples = @()
            for ($k = 0; $k -lt 10; $k++) {
                Start-Sleep 2
                $st = Get-P4
                $gpuPid = ($st.metrics | Where-Object type -eq 'GPU').pid
                $pids = $st.metrics | ForEach-Object pid
                $mem = (Get-Counter '\GPU Process Memory(*)\Dedicated Usage').CounterSamples |
                    Where-Object { $_.InstanceName -match "pid_(\d+)_" -and $pids -contains [int]$Matches[1] } | Measure-Object CookedValue -Sum
                $eng = (Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples |
                    Where-Object { $_.InstanceName -match "pid_$($gpuPid)_.*engtype_3D" } | Measure-Object CookedValue -Sum
                $samples += [ordered]@{ fps = $st.renderer.fps; cpuMsPerFrame = $st.renderer.cpuMs
                    cpuPercent = [math]::Round(($st.metrics | Measure-Object cpu -Sum).Sum, 1)
                    workingSetMB = ($st.metrics | Measure-Object workingSetMB -Sum).Sum
                    gpuDedicatedMB = [math]::Round($mem.Sum / 1MB); gpu3dPercent = [math]::Round($eng.Sum, 1) }
            }
            $avg = { param($k) [math]::Round(($samples | ForEach-Object { $_[$k] } | Measure-Object -Average).Average, 1) }
            $max = { param($k) ($samples | ForEach-Object { $_[$k] } | Measure-Object -Maximum).Maximum }
            $results["perf$fps"] = [ordered]@{ fpsAvg = & $avg 'fps'; cpuPercentAvg = & $avg 'cpuPercent'; cpuPercentMax = & $max 'cpuPercent'
                gpuDedicatedMBMax = & $max 'gpuDedicatedMB'; gpu3dPercentAvg = & $avg 'gpu3dPercent'
                workingSetMBMax = & $max 'workingSetMB'; cpuMsPerFrameAvg = & $avg 'cpuMsPerFrame'; samples = $samples }
        }
    }
} finally {
    [void][P4Input]::SetCursorPos($orig.X, $orig.Y)
    try { Get-P4 quit | Out-Null } catch {}
    $results | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $out 'results.json') -Encoding utf8
    $out
}
