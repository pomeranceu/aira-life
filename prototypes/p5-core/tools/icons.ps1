# Where things are on the desktop, for her hand (Hand.java): every icon as {name, x, y, w, h, seen}, in physical pixels.
# Asks the shell itself; `seen` = no window covers the middle of the icon.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -ReferencedAssemblies Microsoft.CSharp, System.Core -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public class Icon { public string name; public int x, y, w, h; public bool seen; }
public static class Desktop {
  [ComImport, Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")] class ShellWindows { }
  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IServiceProvider { [PreserveSig] int QueryService(ref Guid s, ref Guid i, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellBrowser { void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i(); void j(); void k(); void l(); void QueryActiveShellView([MarshalAs(UnmanagedType.IUnknown)] out object v); }
  [ComImport, Guid("cde725b0-ccc9-4519-917e-325d72fab4ce"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFolderView { void a(); void b(); void GetFolder(ref Guid i, [MarshalAs(UnmanagedType.IUnknown)] out object o); void Item(int n, out IntPtr pidl); void ItemCount(uint f, out int n); void c(); void d(); void e(); void GetItemPosition(IntPtr pidl, out P p); void GetSpacing(out P p); }
  [ComImport, Guid("000214E6-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellFolder { void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void GetDisplayNameOf(IntPtr pidl, uint f, IntPtr r); }
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int StrRetToBuf(IntPtr r, IntPtr pidl, StringBuilder b, int n);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  public static List<Icon> Icons() {
    SetProcessDPIAware();
    var all = new List<Icon>();
    dynamic windows = new ShellWindows();
    int hwnd = 0; object loc = 0, root = null;
    object desktop = windows.FindWindowSW(ref loc, ref root, 8, ref hwnd, 1);
    Guid service = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), browser = typeof(IShellBrowser).GUID, folder = typeof(IShellFolder).GUID;
    object o, v, f;
    Marshal.ThrowExceptionForHR(((IServiceProvider)desktop).QueryService(ref service, ref browser, out o));
    ((IShellBrowser)o).QueryActiveShellView(out v);
    var view = (IFolderView)v;
    view.GetFolder(ref folder, out f);
    int n; view.ItemCount(2, out n);
    P gap; view.GetSpacing(out gap);
    for (int i = 0; i < n; i++) {
      IntPtr id; view.Item(i, out id);
      IntPtr text = Marshal.AllocCoTaskMem(600);
      try {
        P at; view.GetItemPosition(id, out at);
        ((IShellFolder)f).GetDisplayNameOf(id, 0, text);
        var name = new StringBuilder(300);
        StrRetToBuf(text, id, name, 300);
        // The view starts at the left and top edge of all the screens together.
        var icon = new Icon { name = name.ToString(), x = at.X + GetSystemMetrics(76), y = at.Y + GetSystemMetrics(77), w = 48, h = 48 };
        var below = new StringBuilder(80);
        GetClassName(GetAncestor(WindowFromPoint(new P { X = icon.x + 24, Y = icon.y + 24 }), 2), below, 80);
        icon.seen = below.ToString() == "Progman" || below.ToString() == "WorkerW";
        all.Add(icon);
      } finally { Marshal.FreeCoTaskMem(text); Marshal.FreeCoTaskMem(id); }
    }
    return all;
  }
}
'@
ConvertTo-Json -Compress @([Desktop]::Icons())
