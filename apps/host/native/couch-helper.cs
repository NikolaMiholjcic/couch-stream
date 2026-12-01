// Couch Stream host helper: small Windows jobs Electron cannot do by itself. One command per run;
// results go to stdout, one line each. Built by scripts/build-kbm.mjs with the .NET Framework 4 compiler.
//
//   displays                      every display adapter output: JSON per line
//   modes <device>                the sizes a display offers: "w h hz" per line
//   mode <device> <w> <h> <hz>    switch a display to that size; prints the Windows result code (0 = ok)
//   primary <device>              make that display the main one; prints the result code
//   vdd <command...>              send a command to the Virtual Display Driver; prints its replies
//   procs <dir> [<dir>...]        running programs inside those folders: "<dirIndex> <pid> <path>"
//   close <dir> <0|1>             close programs inside a folder (1 = force); prints how many
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class CouchHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
    public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels;
    public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
    public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string dev, int i, ref DISPLAY_DEVICE dd, int flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsEx(string dev, ref DEVMODE dm, IntPtr hwnd, int flags, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "ChangeDisplaySettingsEx")] static extern int ApplyDisplaySettings(string dev, IntPtr dm, IntPtr hwnd, int flags, IntPtr lParam);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetLongPathName(string shortPath, StringBuilder longPath, int size);

  const int ATTACHED = 0x1, PRIMARY = 0x4, MIRRORING = 0x8;
  const int ENUM_CURRENT = -1, ENUM_REGISTRY = -2;
  const int DM_POSITION = 0x20, DM_WIDTH = 0x80000, DM_HEIGHT = 0x100000, DM_FREQ = 0x400000;
  const int CDS_UPDATEREGISTRY = 0x1, CDS_SET_PRIMARY = 0x10, CDS_NORESET = 0x10000000;
  const int QUERY_LIMITED = 0x1000;

  static int Main(string[] args) {
    try {
      if (args.Length == 0) return Usage();
      switch (args[0]) {
        case "displays": return Displays();
        case "modes": return args.Length == 2 ? Modes(args[1]) : Usage();
        case "mode": return args.Length == 5 ? SetMode(args[1], int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4])) : Usage();
        case "primary": return args.Length == 2 ? MakePrimary(args[1]) : Usage();
        case "attach": return args.Length == 5 ? Attach(args[1], int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4])) : Usage();
        case "detach": return args.Length == 2 ? Detach(args[1]) : Usage();
        case "vdd": return args.Length >= 2 ? Vdd(string.Join(" ", args, 1, args.Length - 1)) : Usage();
        case "procs": return args.Length >= 2 ? Procs(args) : Usage();
        case "close": return args.Length == 3 ? Close(args[1], args[2] == "1") : Usage();
        case "raise": return args.Length == 2 ? Raise(args[1]) : Usage();
        default: return Usage();
      }
    } catch (Exception e) {
      Console.WriteLine("err " + e.Message.Replace('\n', ' '));
      return 1;
    }
  }

  static int Usage() {
    Console.WriteLine("err usage: displays | modes <dev> | mode <dev> <w> <h> <hz> | primary <dev> | attach <dev> <w> <h> <hz> | detach <dev> | vdd <cmd> | procs <dir>... | close <dir> <0|1>");
    return 2;
  }

  static string Json(string s) {
    var b = new StringBuilder("\"");
    foreach (char c in s ?? "") {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < 0x20) b.AppendFormat("\\u{0:x4}", (int)c);
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }

  static DEVMODE NewMode() {
    var dm = new DEVMODE();
    dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    return dm;
  }

  static IEnumerable<DISPLAY_DEVICE> Adapters() {
    for (int i = 0; i < 32; i++) {
      var dd = new DISPLAY_DEVICE();
      dd.cb = Marshal.SizeOf(dd);
      if (!EnumDisplayDevices(null, i, ref dd, 0)) yield break;
      if ((dd.StateFlags & MIRRORING) != 0) continue;
      yield return dd;
    }
  }

  static string MonitorName(string device) {
    var mon = new DISPLAY_DEVICE();
    mon.cb = Marshal.SizeOf(mon);
    return EnumDisplayDevices(device, 0, ref mon, 0) ? mon.DeviceString : "";
  }

  static int Displays() {
    foreach (var dd in Adapters()) {
      bool active = (dd.StateFlags & ATTACHED) != 0;
      var dm = NewMode();
      bool has = active && EnumDisplaySettings(dd.DeviceName, ENUM_CURRENT, ref dm);
      Console.WriteLine("{" +
        "\"device\":" + Json(dd.DeviceName) +
        ",\"adapter\":" + Json(dd.DeviceString) +
        ",\"monitor\":" + Json(MonitorName(dd.DeviceName)) +
        ",\"active\":" + (active ? "true" : "false") +
        ",\"primary\":" + ((dd.StateFlags & PRIMARY) != 0 ? "true" : "false") +
        ",\"x\":" + (has ? dm.dmPositionX : 0) + ",\"y\":" + (has ? dm.dmPositionY : 0) +
        ",\"width\":" + (has ? dm.dmPelsWidth : 0) + ",\"height\":" + (has ? dm.dmPelsHeight : 0) +
        ",\"hz\":" + (has ? dm.dmDisplayFrequency : 0) + "}");
    }
    return 0;
  }

  static int Modes(string device) {
    var seen = new HashSet<string>();
    for (int i = 0; i < 4000; i++) {
      var dm = NewMode();
      if (!EnumDisplaySettings(device, i, ref dm)) break;
      string key = dm.dmPelsWidth + " " + dm.dmPelsHeight + " " + dm.dmDisplayFrequency;
      if (seen.Add(key)) Console.WriteLine(key);
    }
    return 0;
  }

  static int SetMode(string device, int w, int h, int hz) {
    var dm = NewMode();
    if (!EnumDisplaySettings(device, ENUM_CURRENT, ref dm)) {
      Console.WriteLine("-100");
      return 1;
    }
    dm.dmPelsWidth = w;
    dm.dmPelsHeight = h;
    dm.dmDisplayFrequency = hz;
    dm.dmFields = DM_WIDTH | DM_HEIGHT | DM_FREQ;
    int r = ChangeDisplaySettingsEx(device, ref dm, IntPtr.Zero, CDS_UPDATEREGISTRY, IntPtr.Zero);
    Console.WriteLine(r);
    return r == 0 ? 0 : 1;
  }

  // Turns a connected but unused display on, to the right of the others (like "Extend these displays").
  static int Attach(string device, int w, int h, int hz) {
    int right = 0;
    foreach (var dd in Adapters()) {
      if ((dd.StateFlags & ATTACHED) == 0 || string.Equals(dd.DeviceName, device, StringComparison.OrdinalIgnoreCase)) continue;
      var cur = NewMode();
      if (EnumDisplaySettings(dd.DeviceName, ENUM_CURRENT, ref cur)) right = Math.Max(right, cur.dmPositionX + cur.dmPelsWidth);
    }
    var dm = NewMode();
    dm.dmPositionX = right;
    dm.dmPositionY = 0;
    dm.dmPelsWidth = w;
    dm.dmPelsHeight = h;
    dm.dmDisplayFrequency = hz;
    dm.dmFields = DM_POSITION | DM_WIDTH | DM_HEIGHT | DM_FREQ;
    int r = ChangeDisplaySettingsEx(device, ref dm, IntPtr.Zero, CDS_UPDATEREGISTRY | CDS_NORESET, IntPtr.Zero);
    int applied = ApplyDisplaySettings(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
    if (r == 0) r = applied;
    Console.WriteLine(r);
    return r == 0 ? 0 : 1;
  }

  // Takes a display off the desktop ("Disconnect this display"); a zero size means detached.
  static int Detach(string device) {
    var dm = NewMode();
    dm.dmFields = DM_POSITION | DM_WIDTH | DM_HEIGHT;
    int r = ChangeDisplaySettingsEx(device, ref dm, IntPtr.Zero, CDS_UPDATEREGISTRY | CDS_NORESET, IntPtr.Zero);
    int applied = ApplyDisplaySettings(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
    if (r == 0) r = applied;
    Console.WriteLine(r);
    return r == 0 ? 0 : 1;
  }

  // Windows puts the main display at (0,0): move every active display by the new main one's offset.
  static int MakePrimary(string device) {
    var target = NewMode();
    if (!EnumDisplaySettings(device, ENUM_CURRENT, ref target)) {
      Console.WriteLine("-100");
      return 1;
    }
    int ox = target.dmPositionX, oy = target.dmPositionY;
    int result = 0;
    foreach (var dd in Adapters()) {
      if ((dd.StateFlags & ATTACHED) == 0) continue;
      var dm = NewMode();
      if (!EnumDisplaySettings(dd.DeviceName, ENUM_CURRENT, ref dm)) continue;
      bool isTarget = string.Equals(dd.DeviceName, device, StringComparison.OrdinalIgnoreCase);
      dm.dmPositionX -= ox;
      dm.dmPositionY -= oy;
      dm.dmFields = DM_POSITION;
      int flags = CDS_UPDATEREGISTRY | CDS_NORESET | (isTarget ? CDS_SET_PRIMARY : 0);
      int r = ChangeDisplaySettingsEx(dd.DeviceName, ref dm, IntPtr.Zero, flags, IntPtr.Zero);
      if (r != 0) result = r;
    }
    int applied = ApplyDisplaySettings(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
    if (result == 0) result = applied;
    Console.WriteLine(result);
    return result == 0 ? 0 : 1;
  }

  static int Vdd(string command) {
    using (var pipe = new NamedPipeClientStream(".", "MTTVirtualDisplayPipe", PipeDirection.InOut)) {
      try {
        pipe.Connect(3000);
      } catch (TimeoutException) {
        Console.WriteLine("err no-pipe");
        return 3;
      }
      byte[] msg = Encoding.Unicode.GetBytes(command + "\0");
      pipe.Write(msg, 0, msg.Length);
      pipe.Flush();
      // The driver answers with log lines and closes the pipe when done; stop waiting after a few seconds.
      var buf = new byte[4096];
      var text = new StringBuilder();
      var done = new ManualResetEvent(false);
      var reader = new Thread(() => {
        try {
          int n;
          while ((n = pipe.Read(buf, 0, buf.Length)) > 0) lock (text) text.Append(Encoding.ASCII.GetString(buf, 0, n));
        } catch { }
        done.Set();
      });
      reader.IsBackground = true;
      reader.Start();
      done.WaitOne(4000);
      lock (text) {
        foreach (var line in text.ToString().Split('\n')) {
          string t = line.Trim('\r', '\0', ' ');
          if (t.Length > 0) Console.WriteLine(t);
        }
      }
      Console.WriteLine("ok");
    }
    return 0;
  }

  static string ImagePath(int pid) {
    IntPtr h = OpenProcess(QUERY_LIMITED, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      var sb = new StringBuilder(1024);
      int size = sb.Capacity;
      if (!QueryFullProcessImageName(h, 0, sb, ref size)) return null;
      string path = sb.ToString(0, size);
      if (path.IndexOf('~') < 0) return path;
      var lng = new StringBuilder(1024);
      int n = GetLongPathName(path, lng, lng.Capacity);
      return n > 0 && n < lng.Capacity ? lng.ToString() : path;
    } finally {
      CloseHandle(h);
    }
  }

  // Windows reports running programs by their long path: expand 8.3 names (C:\Users\DTUSER~1) to match.
  static string Folder(string dir) {
    string full = Path.GetFullPath(dir).TrimEnd('\\');
    var sb = new StringBuilder(1024);
    int n = GetLongPathName(full, sb, sb.Capacity);
    if (n > 0 && n < sb.Capacity) full = sb.ToString().TrimEnd('\\');
    return full + "\\";
  }

  static int Procs(string[] args) {
    var dirs = new List<string>();
    for (int i = 1; i < args.Length; i++) dirs.Add(Folder(args[i]));
    int self = Process.GetCurrentProcess().Id;
    foreach (var p in Process.GetProcesses()) {
      if (p.Id == self || p.Id <= 4) continue;
      string path = ImagePath(p.Id);
      if (path == null) continue;
      for (int i = 0; i < dirs.Count; i++) {
        if (path.StartsWith(dirs[i], StringComparison.OrdinalIgnoreCase)) {
          Console.WriteLine(i + " " + p.Id + " " + path);
          break;
        }
      }
    }
    return 0;
  }

  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

  // Brings visible windows with exactly this title to the front (only moves them; never clicks anything).
  // Used while the driver installs: Windows' "install this device software?" box likes to hide behind other windows.
  static int Raise(string title) {
    int count = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.ToString() != title) return true;
      ShowWindow(h, 9); // SW_RESTORE
      SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x43); // topmost, no move/size, show
      SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x43); // back to normal, stays in front
      SetForegroundWindow(h);
      count++;
      return true;
    }, IntPtr.Zero);
    Console.WriteLine(count);
    return 0;
  }

  static int Close(string dir, bool force) {
    string folder = Folder(dir);
    int self = Process.GetCurrentProcess().Id;
    int count = 0;
    foreach (var p in Process.GetProcesses()) {
      if (p.Id == self || p.Id <= 4) continue;
      string path = ImagePath(p.Id);
      if (path == null || !path.StartsWith(folder, StringComparison.OrdinalIgnoreCase)) continue;
      try {
        // Without force, ask nicely (like clicking the window's X) so the game can save.
        if (force) p.Kill();
        else if (!p.CloseMainWindow()) continue;
        count++;
      } catch { }
    }
    Console.WriteLine(count);
    return 0;
  }
}
