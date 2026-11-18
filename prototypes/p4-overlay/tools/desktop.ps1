# Test helpers for P4 on the real desktop: screenshot of a screen rectangle, and mouse input through the
# Windows API (SendInput) so clicks, drags and the wheel go through the same path as a user's.
# Only used by the P4 tests; the cursor is put back where it was afterwards.
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class P4Input {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy, mouseData, dwFlags, time; public IntPtr extra; }
  // 40 bytes on x64 (type + padding + MOUSEINPUT); SendInput rejects any other size.
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public int type; public MOUSEINPUT mi; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  public static int InputSize { get { return Marshal.SizeOf(typeof(INPUT)); } }
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, int flags, IntPtr extra);
  public struct POINT { public int X, Y; }
  static void Mouse(int flags, int data) {
    var i = new INPUT[1]; i[0].type = 0; i[0].mi.dwFlags = flags; i[0].mi.mouseData = data;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  // Absolute move over the whole virtual desktop through SendInput (passes the low-level mouse hook that
  // Electron uses to forward mouse moves to a click-through window; SetCursorPos does not).
  public static void MoveTo(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    var i = new INPUT[1]; i[0].type = 0; i[0].mi.dwFlags = 0x0001 | 0x8000 | 0x4000;
    i[0].mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1)); i[0].mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1));
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Down() { Mouse(0x0002, 0); }
  public static void Up() { Mouse(0x0004, 0); }
  public static void Wheel(int delta) { Mouse(0x0800, delta); }
}
"@
[void][P4Input]::SetProcessDPIAware()

# Electron reports positions in DIP (logical pixels); input and screenshots use physical pixels. The
# conversion is always Electron's own (screen.dipToScreenPoint via the test API), since with different
# scaling per monitor every monitor has its own origin and factor.
function PhysPoint([int]$x, [int]$y) { Get-P4 toPhys "x=$x&y=$y" }
function Move-To([int]$x, [int]$y) { $p = PhysPoint $x $y; [P4Input]::MoveTo([int]$p.x, [int]$p.y) }

function Save-Screen([int]$x, [int]$y, [int]$w, [int]$h, [string]$out) {
    $a = PhysPoint $x $y; $b = PhysPoint ($x + $w) ($y + $h)
    $x = [int]$a.x; $y = [int]$a.y; $w = [int]($b.x - $a.x); $h = [int]($b.y - $a.y)
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
}

function Get-Cursor { $p = New-Object P4Input+POINT; [void][P4Input]::GetCursorPos([ref]$p); $p }

function Invoke-Click([int]$x, [int]$y) {
    Move-To $x $y; Start-Sleep -Milliseconds 150   # let the page see the move (hit test)
    [P4Input]::Down(); Start-Sleep -Milliseconds 60; [P4Input]::Up(); Start-Sleep -Milliseconds 150
}

function Invoke-Drag([int]$x, [int]$y, [int]$dx, [int]$dy, [int]$steps = 30) {
    Move-To $x $y; Start-Sleep -Milliseconds 200
    [P4Input]::Down(); Start-Sleep -Milliseconds 80
    for ($i = 1; $i -le $steps; $i++) {
        Move-To ($x + [int]($dx * $i / $steps)) ($y + [int]($dy * $i / $steps)); Start-Sleep -Milliseconds 16
    }
    Start-Sleep -Milliseconds 120; [P4Input]::Up(); Start-Sleep -Milliseconds 200
}

function Invoke-CtrlWheel([int]$x, [int]$y, [int]$notches) {
    Move-To $x $y; Start-Sleep -Milliseconds 150
    [P4Input]::keybd_event(0x11, 0, 0, [IntPtr]::Zero)        # Ctrl down
    for ($i = 0; $i -lt [math]::Abs($notches); $i++) { [P4Input]::Wheel(120 * [math]::Sign($notches)); Start-Sleep -Milliseconds 120 }
    [P4Input]::keybd_event(0x11, 0, 2, [IntPtr]::Zero)        # Ctrl up
    Start-Sleep -Milliseconds 200
}

Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class P4Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public struct PT { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  /** Visible top-level window whose title starts with titleStart AND that belongs to one of pids. */
  public static IntPtr Find(string titleStart, uint[] pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (sb.ToString().StartsWith(titleStart) && Array.IndexOf(pids, pid) >= 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@

<#
  Clicks at (fx, fy) = fractions of the window whose title starts with $TitleStart, ONLY if that window is
  really under the cursor at that point (brought to the front first). Otherwise it does not click and
  returns $false: a test must never click into the user's own windows.
#>
function Invoke-ClickInWindow([string]$TitleStart, [double]$fx = 0.3, [double]$fy = 0.5, [string]$CommandLineLike = '*aira-next-p1-edge*', [string]$Shot = '') {
    # Only processes of the test browser (its own temporary profile), never the user's browser.
    [uint32[]]$pids = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like $CommandLineLike } | ForEach-Object { [uint32]$_.ProcessId }
    if (-not $pids) { return $false }
    $h = [P4Win]::Find($TitleStart, $pids)
    if ($h -eq [IntPtr]::Zero) { return $false }
    [void][P4Win]::ShowWindow($h, 9)                                   # restore if minimised
    [P4Input]::keybd_event(0x12, 0, 0, [IntPtr]::Zero); [P4Input]::keybd_event(0x12, 0, 2, [IntPtr]::Zero)  # Alt: allows SetForegroundWindow
    [void][P4Win]::SetForegroundWindow($h)
    Start-Sleep -Milliseconds 300
    $r = New-Object P4Win+RECT; [void][P4Win]::GetWindowRect($h, [ref]$r)
    if ($Shot) {  # what the window shows right before the click (its own area only)
        $bmp = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
        $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size)
        $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
    }
    $x = [int]($r.L + ($r.R - $r.L) * $fx); $y = [int]($r.T + ($r.B - $r.T) * $fy)
    $pt = New-Object P4Win+PT; $pt.X = $x; $pt.Y = $y
    if ([P4Win]::GetAncestor([P4Win]::WindowFromPoint($pt), 2) -ne $h) { return $false }
    $orig = Get-Cursor
    [P4Input]::MoveTo($x, $y); Start-Sleep -Milliseconds 150
    $cur = Get-Cursor; $pt2 = New-Object P4Win+PT; $pt2.X = $cur.X; $pt2.Y = $cur.Y
    if ([P4Win]::GetAncestor([P4Win]::WindowFromPoint($pt2), 2) -ne $h) { [void][P4Input]::SetCursorPos($orig.X, $orig.Y); return $false }
    [P4Input]::Down(); Start-Sleep -Milliseconds 60; [P4Input]::Up()
    Start-Sleep -Milliseconds 150
    [void][P4Input]::SetCursorPos($orig.X, $orig.Y)
    return $true
}

function Get-WindowTitle([string]$TitleStart, [string]$CommandLineLike = '*aira-next-p1-edge*') {
    [uint32[]]$pids = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like $CommandLineLike } | ForEach-Object { [uint32]$_.ProcessId }
    if (-not $pids) { return '' }
    $h = [P4Win]::Find($TitleStart, $pids)
    if ($h -eq [IntPtr]::Zero) { return '' }
    $sb = New-Object System.Text.StringBuilder 256; [void][P4Win]::GetWindowText($h, $sb, 256); $sb.ToString()
}

function Get-P4([string]$action = 'state', [string]$query = '') {
    Invoke-RestMethod "http://127.0.0.1:5199/$action$(if ($query) { '?' + $query })"
}
