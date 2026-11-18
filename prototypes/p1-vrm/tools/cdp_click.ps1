# Sends one mouse click into the test page through the test browser's DevTools protocol (Edge started by
# run_live_test.ps1 -DebugPort). The browser treats it as a real user gesture (it unlocks audio), but no
# OS input is generated: the user's cursor and windows are not touched.
#   cdp_click.ps1 -Port 9333 -UrlLike '*127.0.0.1:5173*' -X 300 -Y 400   -> prints true/false
param([int]$Port = 9333, [string]$UrlLike = '*127.0.0.1:5173*', [int]$X = 300, [int]$Y = 400)
$ErrorActionPreference = 'Stop'
$target = (Invoke-RestMethod "http://127.0.0.1:$Port/json") | Where-Object { $_.type -eq 'page' -and $_.url -like $UrlLike } | Select-Object -First 1
if (-not $target) { 'false'; return }
$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
$id = 0
function Send-Cdp($method, $params) {
    $script:id++
    $json = @{ id = $script:id; method = $method; params = $params } | ConvertTo-Json -Compress -Depth 5
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    $ws.SendAsync([ArraySegment[byte]]::new($bytes), 'Text', $true, [Threading.CancellationToken]::None).Wait()
    $buf = New-Object byte[] 65536
    $res = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), [Threading.CancellationToken]::None).Result
    [Text.Encoding]::UTF8.GetString($buf, 0, $res.Count)
}
[void](Send-Cdp 'Input.dispatchMouseEvent' @{ type = 'mouseMoved'; x = $X; y = $Y })
[void](Send-Cdp 'Input.dispatchMouseEvent' @{ type = 'mousePressed'; x = $X; y = $Y; button = 'left'; clickCount = 1 })
[void](Send-Cdp 'Input.dispatchMouseEvent' @{ type = 'mouseReleased'; x = $X; y = $Y; button = 'left'; clickCount = 1 })
$ws.CloseAsync('NormalClosure', 'done', [Threading.CancellationToken]::None).Wait()
'true'
