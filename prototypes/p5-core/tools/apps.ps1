# Controls running apps for AIRA (AppControl.java): Spotify, the media keys, and named controls of other windows.
# One JSON request on stdin, one JSON answer {ok, text} on stdout (`press` goes on line by line: find, press, …, end). Uses only what Windows itself offers
# (UI Automation, media sessions), so the mouse and the keyboard focus stay with the user.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Console]::InputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Runtime.WindowsRuntime
$A = [Windows.Automation.AutomationElement]
$clock = [Diagnostics.Stopwatch]::StartNew()
$in = [Console]::In.ReadLine() | ConvertFrom-Json

function Reply($ok, $text, $el, $tile) {
    $r = @{ ok = $ok; text = "$text" }
    if ($tile) { $r.tile = $true }
    if ($el) { try { $b = $el.Current.BoundingRectangle; if (-not $b.IsEmpty -and -not $el.Current.IsOffscreen) { $r.at = @{ x = [int]$b.X; y = [int]$b.Y; w = [int]$b.Width; h = [int]$b.Height } } } catch { } } # her hand goes there
    [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress)); [Console]::Out.Flush()
}
function Answer($ok, $text, $el) { Reply $ok $text $el; exit 0 }
function Plain($s) { (("$s".Normalize('FormKD') -replace '\p{M}', '').ToLowerInvariant() -replace '[^\p{L}\p{N}]+', ' ').Trim() }
function Has($text, $words) { $t = " $(Plain $text)"; foreach ($w in (Plain $words) -split ' ') { if (-not $t.Contains(" $w")) { return $false } }; $true }

# ---- windows and their controls
# Never touched: command lines, system tools, password managers, and windows where a click approves an AI's own actions.
$never = '^(powershell|pwsh|cmd|WindowsTerminal|conhost|OpenConsole|regedit|mmc|Taskmgr|SystemSettings|claude|KeePass\w*|1Password|Bitwarden)$'

function Allowed($p) { $p.ProcessName -notmatch $never -and $p.MainWindowTitle -notmatch '^AIRA' }

# $words: $name is what the user said; the window it names, else (with $front) the one in front that is not an overlay.
function Find-Window($name, $words, $front, $before) {
    $all = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle })
    if ($words) {
        foreach ($text in @($name, $before)) { # what was said now, else the sentences before it ("click on the second one")
        $said = @((Plain $text) -split ' ' | Where-Object { $_.Length -gt 3 -and $_ -notin 'google', 'chrome', 'click', 'open', 'video', 'videos', 'play', 'window', 'just', 'that', 'this', 'with', 'there', 'screen' })
        $order = @{}; $i = 0
        foreach ($w in $A::RootElement.FindAll('Children', [Windows.Automation.Condition]::TrueCondition)) { # from the front to the back
            $x = $null; $i++
            try {
                if ($w.TryGetCurrentPattern([Windows.Automation.WindowPattern]::Pattern, [ref]$x) -and -not $x.Current.IsTopmost -and $x.Current.WindowVisualState -ne 'Minimized' -and $w.Current.BoundingRectangle.Width -gt 250) { $order[$w.Current.NativeWindowHandle] = $i }
            } catch { }
        }
        $open = @($all | Where-Object { (Allowed $_) -and $order.ContainsKey([int]$_.MainWindowHandle) } | Sort-Object { $order[[int]$_.MainWindowHandle] })
        $hit = $open | Where-Object { $have = (Plain "$($_.ProcessName) $($_.Description) $($_.MainWindowTitle)") -split ' '; @($said | Where-Object { $_ -in $have }).Count } | Select-Object -First 1
        if ($hit) { return $hit }
        }
        if (-not $hit -and $front) { $hit = $open | Select-Object -First 1 }
        if ($hit) { return $hit }
        Answer $false 'Takové okno není otevřené.'
    }
    $found = @($all | Where-Object { Has "$($_.ProcessName) $($_.Description)" $name })
    if (-not $found) { $found = @($all | Where-Object { Has $_.MainWindowTitle $name }) }
    $p = $found | Select-Object -First 1
    if (-not $p) { Answer $false "Aplikace '$name' nemá otevřené okno. Nejdřív ji otevři." }
    if ($p.ProcessName -match $never -or -not (Allowed $p)) { Answer $false "Okno '$($p.MainWindowTitle)' ovládat nesmíš." }
    $p
}
function Controls($p) {
    $q = New-Object Windows.Automation.CacheRequest
    foreach ($x in $A::NameProperty, $A::AutomationIdProperty, $A::ControlTypeProperty, $A::IsPasswordProperty, $A::IsEnabledProperty, $A::BoundingRectangleProperty, $A::IsOffscreenProperty) { $q.Add($x) }
    $on = $q.Activate()
    try { $list = $A::FromHandle($p.MainWindowHandle).FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) } finally { $on.Dispose() }
    $page = $null # the web page in the window; what lies in it is what the user sees and talks about
    foreach ($e in $list) {
        $type = try { $e.Cached.ControlType.ProgrammaticName -replace '^ControlType\.', '' } catch { '' }
        $r = $e.Cached.BoundingRectangle
        $seen = -not $e.Cached.IsOffscreen -and -not $r.IsEmpty
        if ($type -eq 'Document' -and -not $page -and $seen -and $r.Height -gt 200) { $page = $r }
        $web = $page -and $seen -and [Math]::Min($r.Bottom, $page.Bottom) - [Math]::Max($r.Top, $page.Top) -gt [Math]::Min(40, $r.Height / 2) -and $r.Left -lt $page.Right -and $r.Right -gt $page.Left
        $tile = $web -and $type -eq 'Hyperlink' -and $r.Width -ge 90 -and $r.Height -ge 90 -and $r.Height -lt $page.Height * 1.5
        if ($type) { [pscustomobject]@{ web = $web; seen = $seen; tile = $tile; el = $e; type = $type; name = "$($e.Cached.Name)".Trim(); id = $e.Cached.AutomationId; secret = $e.Cached.IsPassword; on = $e.Cached.IsEnabled } }
    }
}
# Browser-like apps build the list only after the first question, so it is asked again until it stops growing.
function Settled($p) {
    $x = $null
    if ($A::FromHandle($p.MainWindowHandle).TryGetCurrentPattern([Windows.Automation.WindowPattern]::Pattern, [ref]$x) -and $x.Current.WindowVisualState -eq 'Minimized') { $x.SetWindowVisualState('Normal') }
    $last = -1
    do { $c = @(Controls $p); $same = $c.Count -eq $last; $last = $c.Count; if (-not $same) { Start-Sleep -Milliseconds 350 } } until (($same -and $last -gt 12) -or $clock.Elapsed.TotalSeconds -gt 6)
    $c
}
function Label($c) { $n = "$($c.name)".Normalize('FormKC') -replace '\s+', ' '; if (-not $n) { 'obrázek bez názvu' } elseif ($n.Length -gt 80) { $n.Substring(0, 80) -replace '[\uD800-\uDBFF]$', '' } else { $n } }
function Tiles($list) { @($list | Where-Object { $_.tile -and $_.on }) }
# Where the page is: a picture that leads nowhere is not reported as opened.
function Place($list, $p) { $p.Refresh(); $u = ''; foreach ($c in $list) { if ($c.type -eq 'Document' -or $c.type -eq 'Edit' -and -not $c.web) { try { $u += '|' + $c.el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { } } }; "$u|$($p.MainWindowTitle)" }
function Press($e) {
    $x = $null
    if ($e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$x)) { $x.Invoke() }
    elseif ($e.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$x)) { $x.Toggle() }
    elseif ($e.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$x)) { $x.Select() }
    elseif ($e.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$x)) { $x.Expand() }
    else { return $false }
    $true
}
$clickable = 'Button', 'Hyperlink', 'MenuItem', 'TabItem', 'ListItem', 'TreeItem', 'DataItem', 'CheckBox', 'RadioButton', 'SplitButton'
$writable = 'Edit', 'ComboBox', 'Document'
# A calculator's keys by the character on them, in any language of Windows.
$keys = @{ '+' = 'plusButton'; '-' = 'minusButton'; '*' = 'multiplyButton'; 'x' = 'multiplyButton'; '×' = 'multiplyButton'; '/' = 'divideButton'; ':' = 'divideButton'; '÷' = 'divideButton'
    '=' = 'equalButton'; ',' = 'decimalSeparatorButton'; '.' = 'decimalSeparatorButton'; 'C' = 'clearButton'; '%' = 'percentButton'; '(' = 'openParenthesisButton'; ')' = 'closeParenthesisButton' }
0..9 | ForEach-Object { $keys["$_"] = "num${_}Button" }

# The one control the words mean: the exact name first, else the only name that contains all the words.
function Choose($list, $words) {
    if ($keys.ContainsKey("$words")) { foreach ($c in $list) { if ($c.type -eq 'Button' -and ($c.id -eq $keys["$words"] -or ("$words" -eq 'C' -and $c.id -eq 'clearEntryButton'))) { return @($c) } } }
    if ("$words" -match '^\s*#\s*(\d+)\s*$') { $n = [int]$Matches[1]; $t = Tiles $list; if ($n -ge 1 -and $n -le $t.Count) { return @($t[$n - 1]) } else { return @() } }
    if (-not (Plain $words)) { return @() }
    $hit = @($list | Where-Object { (Plain $_.name) -eq (Plain $words) })
    if (-not $hit) { $hit = @($list | Where-Object { Has $_.name $words }) }
    $see = @($hit | Where-Object { $_.seen }) # of more of the same name the one that is on the screen
    if ($see) { $hit = $see }
    if ($hit.Count -gt 1 -and $hit[0].tile) { return @($hit[0]) }
    $hit
}
function Pick($list, $words) {
    $hit = @(Choose $list $words)
    $names = @($hit.name | Select-Object -Unique)
    if ($names.Count -eq 1) { return $hit[0] }
    $offer = if ($names.Count) { $names } else { @($list.name | Select-Object -Unique) }
    $text = ($offer | Where-Object { $_ } | Select-Object -First 40 | ForEach-Object { Label @{ name = $_ } }) -join '; '
    Answer $false "$(if ($names.Count) { 'Odpovídá víc prvků' } else { 'Takový prvek v okně není. Jsou tam' }): $text"
}

# ---- media sessions (what plays in Windows, with the real state)
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$asTask = @([WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if ($t.Wait(4000)) { $t.Result } }
function Sessions { @((Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])).GetSessions()) }
function Spotify-Session { Sessions | Where-Object { $_.SourceAppUserModelId -match 'spotify' } | Select-Object -First 1 }
function Playing($s) { $s -and "$($s.GetPlaybackInfo().PlaybackStatus)" -eq 'Playing' }
function Track($s) {
    $m = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    if ($m -and $m.Title) { if ($m.Artist) { "$($m.Title) – $($m.Artist)" } else { $m.Title } }
}
# Reports only what Windows confirms: playing, and (when a new track is expected) no longer the old one.
function Confirm-Playing($old) {
    $until = $clock.Elapsed.TotalSeconds + 5
    do {
        Start-Sleep -Milliseconds 250
        $s = Spotify-Session
        if (Playing $s) { $t = Track $s; if ($t -and $t -ne $old) { Answer $true "Ve Spotify hraje: $t" } }
    } while ($clock.Elapsed.TotalSeconds -lt $until)
    if ($t -and (Playing $s)) { Answer $true "Ve Spotify hraje: $t" }
    Answer $false 'Spotify přehrávání nepotvrdilo, nic nehraje.'
}

function Spotify-Window($uri) {
    Start-Process $uri
    while ($clock.Elapsed.TotalSeconds -lt 12) {
        $p = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
        if ($p) { return $p }
        Start-Sleep -Milliseconds 250
    }
    Answer $false 'Spotify se neotevřelo.'
}
$play = '^(Přehrát|Play|Pozastavit|Pause)\b\s*'

# The play buttons: the search result whose title covers most words of the query (else the first one), and a playlist of the user's own with exactly this name.
function Results($p, $query) {
    $o = @{ mine = $null; top = $null; list = '' }
    $grid = ''; $title = ''; $best = -1; $asked = (Plain $query) -split ' '
    foreach ($c in Controls $p) {
        if ($c.type -eq 'DataGrid') { $grid = $c.name }
        elseif ($grid -eq 'Search results' -and $c.type -eq 'Group') { if ($c.name) { $title = $c.name; $o.list += "$title|" } }
        elseif ($c.type -eq 'Button' -and $c.on -and $c.name -match $play) {
            if ($grid -eq 'Search results') {
                $words = @((Plain ($title -replace '\s+[-(\[].*$', '')) -split ' ')
                $score = if (@($words | Where-Object { $_ -notin $asked })) { 0 } else { $words.Count }
                if ($score -gt $best) { $best = $score; $o.top = $c }
            }
            elseif (-not $o.mine -and (Plain ($c.name -replace $play, '')) -eq (Plain $query)) { $o.mine = $c }
        }
    }
    $o
}

function Spotify-Play($query) {
    if (-not (Test-Path 'Registry::HKEY_CLASSES_ROOT\spotify')) { Answer $false 'Spotify v počítači není.' }
    $s = Spotify-Session
    if (-not $query) {
        if (Playing $s) { Answer $true "Ve Spotify už hraje: $(Track $s)" }
        if ($s) { [void](Await ($s.TryPlayAsync()) ([bool])); Confirm-Playing }
        $p = Spotify-Window 'spotify:'
        while ($clock.Elapsed.TotalSeconds -lt 12) { # the player's own button is the first one without a title
            $b = Controls $p | Where-Object { $_.type -eq 'Button' -and $_.on -and $_.name -match '^(Přehrát|Play)$' } | Select-Object -First 1
            if ($b -and (Press $b.el)) { Confirm-Playing }
            Start-Sleep -Milliseconds 400
        }
        Answer $false 'Spotify je otevřené, ale tlačítko Přehrát se nenašlo.'
    }
    $old = if ($s) { Track $s }
    # What the window shows now: after the search the old results stay for a moment in the window.
    $shown = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    $was = if ($shown) { Results $shown $query }
    $p = Spotify-Window "spotify:search:$([Uri]::EscapeDataString($query))"
    $before = ''
    $asked = $clock.Elapsed.TotalSeconds
    while ($clock.Elapsed.TotalSeconds -lt 13) {
        $now = Results $p $query
        # The same search again changes nothing, so after a while the list counts as the answer.
        $fresh = -not $was -or $now.list -ne $was.list -or $clock.Elapsed.TotalSeconds -gt $asked + 5
        $hit = if ($now.mine) { $now.mine } elseif ($fresh -and $now.list -eq $before) { $now.top }
        if ($hit) {
            if ($hit.name -match '^(Pozastavit|Pause)') { Answer $true "Ve Spotify už hraje: $(Track (Spotify-Session))" }
            if (Press $hit.el) { Confirm-Playing $old }
        }
        $before = $now.list
        Start-Sleep -Milliseconds 300
    }
    Answer $false "Spotify pro '$query' nic k přehrání neukázalo."
}

function Media($do) {
    $keys = @{ volume_up = 0xAF; volume_down = 0xAE; mute = 0xAD }
    if ($keys.ContainsKey($do)) {
        (New-Object -ComObject WScript.Shell).SendKeys([string][char]$keys[$do] * $(if ($do -eq 'mute') { 1 } else { 5 }))
        Answer $true $(switch ($do) { volume_up { 'Hlasitost počítače je o 10 % výš.' } volume_down { 'Hlasitost počítače je o 10 % níž.' } mute { 'Zvuk počítače se přepnul (ztlumeno, nebo zase zapnuto).' } })
    }
    $s = Spotify-Session
    if ($do -eq 'play') { # goes on with what Windows had as the last player
        $last = (Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])).GetCurrentSession()
        if ($last) { $s = $last }
    }
    if (-not $s -or ($do -in 'pause', 'now' -and -not (Playing $s))) {
        $other = Sessions | Where-Object { Playing $_ } | Select-Object -First 1
        if ($other) { $s = $other }
    }
    if (-not $s) { if ($do -eq 'play') { Spotify-Play '' }; Answer $false 'Žádný přehrávač teď nic nehraje.' }
    $old = Track $s
    switch ($do) {
        now { Answer $true "$(if (Playing $s) { 'Hraje' } else { 'Pozastaveno' }): $old" }
        pause {
            if (-not (Playing $s)) { Answer $true 'Žádná hudba nehrála.' }
            if (Await ($s.TryPauseAsync()) ([bool])) { Answer $true "Pozastaveno: $old" }
        }
        play { if (Await ($s.TryPlayAsync()) ([bool])) { Answer $true "Hraje: $old" } }
        default {
            $ok = if ($do -eq 'next') { Await ($s.TrySkipNextAsync()) ([bool]) } else { Await ($s.TrySkipPreviousAsync()) ([bool]) }
            if ($ok) {
                foreach ($i in 1..12) { Start-Sleep -Milliseconds 200; $t = Track $s; if ($t -and $t -ne $old) { break } }
                Answer $true "Teď hraje: $t"
            }
        }
    }
    Answer $false 'Přehrávač to odmítl.'
}

try {
    switch ($in.do) {
        spotify { Spotify-Play "$($in.query)".Trim() }
        media { Media $in.action }
        look {
            $p = Find-Window $in.app $in.words $in.front $in.before
            $all = @(Settled $p)
            $i = 0
            $t = @(Tiles $all | Select-Object -First 30 | ForEach-Object { $i++; "#$i $(Label $_)" })
            $c = $all | Where-Object { $_.name -and $_.on -and -not $_.tile -and $_.type -in ($clickable + $writable) }
            if (@($c | Where-Object { $_.web }).Count + $t.Count -gt 3) { $c = $c | Where-Object { $_.web } } # a web page: the browser's own tabs and buttons filled the whole list
            $w = @($c | Where-Object { $_.type -in $writable -and -not $_.secret } | ForEach-Object name | Select-Object -Unique -First 10)
            $b = @($c | Where-Object { $_.type -in $clickable } | ForEach-Object { Label $_ } | Select-Object -Unique -First 60)
            Answer ($w.Count + $b.Count + $t.Count -gt 0) "Okno '$($p.MainWindowTitle)'. $(if ($t) { "Obrázky a videa, která jsou na stránce teď vidět: $($t -join '; '). " })Pole k psaní: $($w -join '; '). Dá se kliknout na: $($b -join '; ')"
        }
        press {
            $p = Find-Window $in.app
            $list = @(Settled $p)
            Reply $true $p.MainWindowTitle
            $c = $null
            while ($line = [Console]::In.ReadLine()) {
                $q = $line | ConvertFrom-Json
                if ($q.end) {
                    $d = $list | Where-Object { $_.id -eq 'CalculatorResults' } | Select-Object -First 1
                    Answer $true $(if ($d) { $d.el.Current.Name })
                }
                if ($null -ne $q.find) {
                    $c = $null
                    foreach ($again in 0, 1) { # a press can change the window
                        if ($again) { Start-Sleep -Milliseconds 300; $list = @(Controls $p) }
                        $hit = @(Choose @($list | Where-Object { ($_.name -or $_.tile) -and $_.on -and -not $_.secret -and $_.type -in $clickable }) $q.find)
                        $live = @($hit | Where-Object { try { $_.el.Current.IsEnabled } catch { $false } })
                        if ($live) { break }
                    }
                    if (@($live.name | Select-Object -Unique).Count -eq 1) { $c = $live[0]; Reply $true (Label $c) $c.el $c.tile } else { Pick $(if ($live) { $live } else { @($list | Where-Object { $_.name -and $_.on -and $_.type -in $clickable }) }) $q.find }
                } elseif ($c -and $q.press -ceq (Label $c) -and $c.el.Current.Name.Trim() -ceq $c.name) {
                    $was = if ($c.tile) { Place $list $p }
                    if (Press $c.el) {
                        $until = $clock.Elapsed.TotalSeconds + 5
                        while ($c.tile -and ($same = (Place $list $p) -ceq $was) -and $clock.Elapsed.TotalSeconds -lt $until) { Start-Sleep -Milliseconds 200 }
                        if ($c.tile -and $same) { Reply $false "Kliknutí na '$(Label $c)' nic nového neotevřelo, možná už je otevřené." } else { Reply $true (Label $c) }
                    } else { Reply $false "Na '$($c.name)' se takhle kliknout nedá." }
                } else { Reply $false 'Tlačítko se mezitím změnilo.' }
            }
            exit 0
        }
        # find = what a click or a text would hit (shown to the user for approval); the action itself takes the exact name
        { $_ -in 'find', 'click', 'type', 'close' } {
            $p = Find-Window $in.app
            if ($in.do -eq 'close' -or $in.close) {
                if ($in.do -eq 'find') { Answer $true $p.MainWindowTitle }
                if ($p.MainWindowTitle -cne $in.control) { Answer $false 'Okno se mezitím změnilo, nic se nezavřelo.' }
                $was = $p.MainWindowHandle
                [void]$p.CloseMainWindow()
                foreach ($i in 1..15) { Start-Sleep -Milliseconds 200; $p.Refresh(); if ($p.HasExited -or $p.MainWindowHandle -ne $was) { Answer $true "Okno '$($in.control)' je zavřené." } }
                Answer $false "Okno '$($in.control)' je pořád otevřené, možná se ptá na uložení."
            }
            $list = @(Settled $p | Where-Object { $_.on -and -not $_.secret })
            if ($in.text) {
                $fields = @($list | Where-Object { $_.type -in $writable -and $_.el.GetCurrentPropertyValue([Windows.Automation.ValuePattern]::IsReadOnlyProperty) -eq $false -and
                    $_.el.GetCurrentPropertyValue($A::IsValuePatternAvailableProperty) })
                if (-not $fields) { Answer $false 'V okně není pole, do kterého by šlo psát.' }
                $c = if ($in.control) { Pick $fields $in.control } elseif ($fields.Count -eq 1) { $fields[0] } else { Pick $fields '?' }
                $v = $c.el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
                if ($v.Current.Value.Length -gt 200 -or $v.Current.Value.Trim().Contains("`n")) { Answer $false 'V poli už je delší text, nepřepíšu ho.' }
                if ($in.do -eq 'find') { Answer $true $c.name $c.el }
                $v.SetValue($in.text)
                Answer $true "Napsáno do pole '$($c.name)'. Nic se neodeslalo."
            }
            $c = Pick @($list | Where-Object { $_.name -and $_.type -in $clickable }) $in.control
            if ($in.do -eq 'find') { Answer $true $c.name $c.el }
            if (Press $c.el) { Answer $true "Kliknuto na '$($c.name)' v okně '$($p.MainWindowTitle)'." }
            Answer $false "Na '$($c.name)' se takhle kliknout nedá."
        }
    }
    Answer $false 'Neznámá akce.'
} catch { Answer $false "Ovládání selhalo: $($_.Exception.Message)" }
