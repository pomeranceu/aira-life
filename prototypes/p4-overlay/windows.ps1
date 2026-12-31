# Where the open windows are, front to back, one line of JSON whenever something moves: AIRA sits on their upper edges (windows.js).
# Only places and sizes, no titles. Ends with the app: its standard input closes.
param([int]$Mine)
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class AiraWindows {
  delegate bool Each(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
  const int NOT_A_WINDOW = 0x20 | 0x80 | 0x08000000; // click-through, tool window, never active: overlays of other programs
  public static void Watch(int mine) {
    SetProcessDpiAwarenessContext((IntPtr)(-4)); // physical px on every monitor
    var end = new Thread(() => { while (Console.In.Read() >= 0) { } Environment.Exit(0); });
    end.IsBackground = true;
    end.Start();
    string last = null;
    timeBeginPeriod(1); // without it 5 ms are 15.6
    int still = 0;
    while (true) {
      var s = new StringBuilder("[");
      EnumWindows((h, p) => {
        int pid, cloaked; RECT r;
        if (!IsWindowVisible(h) || IsIconic(h) || GetWindowTextLength(h) == 0 || (GetWindowLong(h, -20) & NOT_A_WINDOW) != 0) return true;
        GetWindowThreadProcessId(h, out pid);
        if (pid == mine || DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
        var name = new StringBuilder(64);
        GetClassName(h, name, 64);
        if (name.ToString() == "Progman" || name.ToString() == "WorkerW") return true;
        if (DwmGetWindowAttribute(h, 9, out r, 16) != 0 || r.R - r.L < 120 || r.B - r.T < 60) return true;
        if (s.Length > 1) s.Append(',');
        s.Append('[').Append(h.ToInt64()).Append(',').Append(r.L).Append(',').Append(r.T).Append(',').Append(r.R - r.L).Append(',').Append(r.B - r.T).Append(']');
        return true;
      }, IntPtr.Zero);
      var now = s.Append(']').ToString();
      if (now != last) { Console.Out.WriteLine(now); Console.Out.Flush(); last = now; still = 0; }
      Thread.Sleep(still++ < 200 ? 5 : 25); // a window on the move is followed closely, a still one costs next to nothing
    }
  }
}
"@
[AiraWindows]::Watch($Mine)
