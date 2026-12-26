# Shows a list of AIRA (DesktopTools.Lists) in Notepad and keeps the open window up to date.
# One JSON request on stdin: {file, before: [items], after: [items], open: show a new window, close: close it}. The change is merged into what is in the
# window, so lines the user typed there and did not save stay, and are saved with it.
# A text (DesktopTools.ShowDraft) comes as {was, text} instead of the items; when the user has rewritten it, theirs is saved and the exit code is 3.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object Text.UTF8Encoding $false
$in = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -Namespace Aira -Name Pad -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr Get(IntPtr h, uint m, IntPtr w, System.Text.StringBuilder s);
[DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr Set(IntPtr h, uint m, IntPtr w, string s);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll", EntryPoint="SendMessageW")] public static extern IntPtr Send(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int how);
'@
$zero = [IntPtr]::Zero
$name = [IO.Path]::GetFileName($in.file)
# Above the other windows, without taking the keyboard: it used to open behind AIRA's own window.
function Raise($h) {
    if ([Aira.Pad]::IsIconic($h)) { [void][Aira.Pad]::ShowWindow($h, 4) }
    foreach ($place in -1, -2) { [void][Aira.Pad]::SetWindowPos($h, [IntPtr]$place, 0, 0, 0, 0, 0x13) }
}
$window = $zero
do {
    $window = [Aira.Pad]::FindWindowEx($zero, $window, 'Notepad', [NullString]::Value)
    $title = New-Object Text.StringBuilder 400
    if ($window -ne $zero) { [void][Aira.Pad]::GetWindowText($window, $title, 400) }
    $ours = $window -ne $zero -and $title.ToString().TrimStart('*').StartsWith("$name ")
    if ($ours) {  # the title has no folder: the copy on the desktop has the same name
        $owner = [uint32]0
        [void][Aira.Pad]::GetWindowThreadProcessId($window, [ref]$owner)
        $ours = "$((Get-CimInstance Win32_Process -Filter "ProcessId=$owner").CommandLine)".IndexOf([string]$in.file, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
} until ($window -eq $zero -or $ours)
$edit = if ($window -ne $zero) { [Aira.Pad]::FindWindowEx($window, $zero, 'Edit', [NullString]::Value) } else { $zero }
if ($edit -eq $zero -and $null -ne $in.text) { [IO.File]::WriteAllText($in.file, $in.text, (New-Object Text.UTF8Encoding $false)) }
if ($edit -eq $zero -and -not $in.open) { exit }
if ($edit -eq $zero) {
    $p = Start-Process notepad.exe -ArgumentList "`"$($in.file)`"" -PassThru
    foreach ($i in 1..20) { Start-Sleep -Milliseconds 100; $p.Refresh(); if ($p.MainWindowHandle -ne $zero) { Raise $p.MainWindowHandle; break } }
    exit
}

$length = [int][Aira.Pad]::Send($edit, 0x0E, $zero, $zero)  # WM_GETTEXTLENGTH
$text = New-Object Text.StringBuilder ($length + 1)
[void][Aira.Pad]::Get($edit, 0x0D, [IntPtr]($length + 1), $text)  # WM_GETTEXT
if ($null -ne $in.text) {
    function Same($a, $b) { (($a -split '\r?\n' | ForEach-Object { $_.TrimEnd() }) -join "`n").Trim() -ceq (($b -split '\r?\n' | ForEach-Object { $_.TrimEnd() }) -join "`n").Trim() }
    $theirs = -not (Same $text.ToString() $in.was)
    $result = if ($theirs) { $text.ToString() } else { $in.text }
} else {
$gone = @($in.before | Where-Object { $_ -cnotin $in.after })
$new = @($in.after | Where-Object { $_ -cnotin $in.before })
$lines = @($text.ToString() -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -cnotin $gone })
$lines += @($new | Where-Object { $_ -cnotin $lines })
$result = ($lines | ForEach-Object { "$_`r`n" }) -join ''
}
[void][Aira.Pad]::Set($edit, 0x0C, $zero, $result)  # WM_SETTEXT
[IO.File]::WriteAllText($in.file, $result, (New-Object Text.UTF8Encoding $false))
[void][Aira.Pad]::Send($edit, 0xB9, $zero, $zero)  # EM_SETMODIFY: it is saved, Notepad must not ask
if ($in.close) { [void][Aira.Pad]::Send($window, 0x10, $zero, $zero) } elseif ($in.open) { Raise $window }  # WM_CLOSE
if ($theirs) { exit 3 }
