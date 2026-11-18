# Does the model call its tools with AIRA's real system prompt? Sends each request straight to Ollama with
# the prompt file, the body capabilities and the same tool list as the core; prints text and tool calls.
#   powershell -ExecutionPolicy Bypass -File probe_tools.ps1 [-Runs 3]
param([int]$Runs = 2, [string]$Model = 'qwen3.5:9b', [switch]$Think, [string]$Asks = '') # -Asks 'otázka 1|otázka 2'
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new() } catch { }
$p = (Get-Content (Join-Path $PSScriptRoot '..\prompts\aira-system.cs.txt') -Encoding UTF8 | Select-Object -Skip 1) -join "`n"
$caps = "- Delší akce (nástroj avatar_action): dance (zatančí), stretch (protáhne se), bow (ukloní se), sit_down (sedne si), stand_up (vstane).`n- Gesta do věty: [[action:nod]] [[action:shake]] [[action:tilt]] [[action:shrug]] [[action:explain]] [[action:wave]]`n- Emoce: [[emotion:happy]] [[emotion:sad]] [[emotion:surprised]] [[emotion:thinking]] [[emotion:neutral]]"
$p = $p.Replace('{AVATAR_CAPABILITIES}', $caps) + "`n`nAktuální situace`n- Rozhovor už běží a pozdravili jste se. Nezdrav znovu.`n- Uživatel píše."
function Tool($name, $desc, $props, $req) { @{ type = 'function'; function = @{ name = $name; description = $desc; parameters = @{ type = 'object'; properties = $props; required = @($req) } } } }
$tools = @(
    (Tool 'avatar_action' 'Spustí delší akci tvého virtuálního těla (postavy na obrazovce), například tanec, sednout si nebo vstát. Akce začne s tvou příští větou.' @{ action = @{ type = 'string'; enum = @('dance', 'stretch', 'bow', 'sit_down', 'stand_up') } } 'action'),
    (Tool 'web_search' 'Vyhledá na internetu aktuální informace (zprávy, počasí, ceny).' @{ query = @{ type = 'string' } } 'query'),
    (Tool 'web_read' 'Přečte veřejnou webovou stránku.' @{ url = @{ type = 'string' } } 'url'),
    (Tool 'create_text_file' 'Vytvoří textový soubor v pracovní složce (po souhlasu uživatele).' @{ name = @{ type = 'string' }; content = @{ type = 'string' } } 'name'))
$questions = 'Zatanči mi.', 'Sedni si.', 'Jaké jsou dnes hlavní zprávy v Česku?', 'Vytvoř mi soubor nakup.txt se seznamem: mléko, chleba.', 'Kolik je dvakrát sedm?', 'Jak se máš?'
if ($Asks) { $questions = $Asks -split '\|' }
foreach ($q in $questions) {
    for ($i = 1; $i -le $Runs; $i++) {
        $body = @{ model = $Model; stream = $false; think = [bool]$Think; options = @{ temperature = 0.7 }; tools = $tools
            messages = @(@{ role = 'system'; content = $p }, @{ role = 'user'; content = $q }) } | ConvertTo-Json -Depth 12
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $r = Invoke-RestMethod -Uri http://127.0.0.1:11434/api/chat -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json'
        $calls = ($r.message.tool_calls | ForEach-Object { "$($_.function.name)($($_.function.arguments | ConvertTo-Json -Compress))" }) -join ' '
        "[$q #$i] $($sw.ElapsedMilliseconds) ms tools: $(if ($calls) { $calls } else { '-' }) | text: $($r.message.content)"
    }
}
