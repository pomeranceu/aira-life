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

function Get-P4([string]$action = 'state', [string]$query = '') {
    Invoke-RestMethod "http://127.0.0.1:5199/$action$(if ($query) { '?' + $query })"
}
