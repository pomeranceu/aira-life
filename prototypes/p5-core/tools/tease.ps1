# Level 3 of her own life: may she tease now, and the cursor she grabs for two seconds.
# Exit 0 = done (or allowed with "look"), 1 = not now: a game or video over the whole screen, or a mouse button held.
param([ValidateSet('look', 'cursor')][string]$What = 'look')
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Aira -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool IsZoomed(System.IntPtr window);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr window, out Rect r);
public struct Rect { public int L, T, R, B; }'
$state = 0
[void][Aira.Shell]::SHQueryUserNotificationState([ref]$state)
$held = { [Windows.Forms.Control]::MouseButtons -ne 'None' }
# "2" also comes for a maximised window when the taskbar hides itself: full screen is only an unmaximised window over the whole screen.
$window = [Aira.Shell]::GetForegroundWindow()
$r = New-Object 'Aira.Shell+Rect'
[void][Aira.Shell]::GetWindowRect($window, [ref]$r)
$screen = [Windows.Forms.Screen]::FromHandle($window).Bounds
$full = -not [Aira.Shell]::IsZoomed($window) -and $r.L -le $screen.Left -and $r.T -le $screen.Top -and $r.R -ge $screen.Right -and $r.B -ge $screen.Bottom
if ($state -in 3, 4 -or $full -or (& $held)) { exit 1 }
if ($What -eq 'look') { exit 0 }
$from = [Windows.Forms.Cursor]::Position
$clock = [Diagnostics.Stopwatch]::StartNew()
while ($clock.ElapsedMilliseconds -lt 2000) {
    if (& $held) { exit 0 } # the user clicks: she lets go at once
    $t = $clock.ElapsedMilliseconds / 2000
    $r = 110 * [Math]::Sin([Math]::PI * $t)
    [Windows.Forms.Cursor]::Position = [Drawing.Point]::new($from.X + $r * [Math]::Cos(12.566 * $t), $from.Y + $r * [Math]::Sin(12.566 * $t))
    Start-Sleep -Milliseconds 12
}
[Windows.Forms.Cursor]::Position = $from
exit 0
