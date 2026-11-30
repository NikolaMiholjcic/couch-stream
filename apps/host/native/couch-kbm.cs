// Couch Stream: lets the PC's own keyboard and mouse act as a controller player.
//
// While "captured", every key and mouse event is swallowed (the game never sees it) and reported on stdout
// for the host to turn into a virtual Xbox controller. The mouse pointer stays put.
// Safety: capture only starts when the user presses F8 in the game, ends on F8 again, ends by itself when
// another window comes to the front, and the process exits (removing its hooks) when the host goes away.
//
// stdin  commands: arm | disarm | pause | resume | release | quit
// stdout events:   ready | cap 1|0 | k <scan> <ext 0|1> <down 0|1> | m <dx> <dy> | b <name> <down 0|1>
//                  | kill | err <text>
//
// Built with the C# 5 compiler that ships with Windows (.NET Framework 4): see scripts/build-kbm.mjs.
using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class CouchKbm
{
    const int WH_KEYBOARD_LL = 13;
    const int WH_MOUSE_LL = 14;
    const int WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_SYSKEYDOWN = 0x0104, WM_SYSKEYUP = 0x0105;
    const int WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204,
        WM_RBUTTONUP = 0x0205, WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208, WM_MOUSEWHEEL = 0x020A,
        WM_XBUTTONDOWN = 0x020B, WM_XBUTTONUP = 0x020C, WM_MOUSEHWHEEL = 0x020E;
    const uint LLKHF_EXTENDED = 0x01, LLKHF_INJECTED = 0x10;
    const uint LLMHF_INJECTED = 0x01;
    const uint WM_APP_QUIT = 0x8001;

    const uint SC_F8 = 0x42, SC_K = 0x25, SC_CTRL = 0x1D, SC_ALT = 0x38, SC_LSHIFT = 0x2A, SC_RSHIFT = 0x36;

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr extra; }

    [StructLayout(LayoutKind.Sequential)]
    struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr extra; }

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

    [StructLayout(LayoutKind.Sequential)]
    struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }

    delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int idHook, HookProc fn, IntPtr hMod, uint threadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint threadId, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr mon, ref MONITORINFO mi);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    static readonly BlockingCollection<string> Out = new BlockingCollection<string>(4096);
    static HookProc kbProc, msProc; // kept alive: the GC must never collect a delegate Windows still calls
    static IntPtr kbHook, msHook;
    static uint mainThread;

    static volatile bool armed, paused, captured;
    static bool allowInjected; // --allow-injected: automated tests only (synthetic input normally passes through)
    static uint targetPid;
    static POINT anchor;
    static bool ctrl, alt, lshift, rshift;

    static void Emit(string s)
    {
        // Never block inside a hook: if the host stops reading, drop events rather than stall the PC's input.
        Out.TryAdd(s);
    }

    static uint ForegroundPid()
    {
        uint pid;
        GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        return pid;
    }

    static void StartCapture()
    {
        IntPtr fg = GetForegroundWindow();
        GetWindowThreadProcessId(fg, out targetPid);
        if (targetPid == (uint)Process.GetCurrentProcess().Id) return;
        // Park the pointer in the middle of the game's monitor so movement never hits a screen edge.
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (GetMonitorInfo(MonitorFromWindow(fg, 2), ref mi))
        {
            anchor.X = (mi.rcMonitor.Left + mi.rcMonitor.Right) / 2;
            anchor.Y = (mi.rcMonitor.Top + mi.rcMonitor.Bottom) / 2;
            SetCursorPos(anchor.X, anchor.Y);
        }
        else
        {
            GetCursorPos(out anchor);
        }
        captured = true;
        Emit("cap 1");
    }

    static void StopCapture(string why)
    {
        if (!captured) return;
        captured = false;
        Emit("cap 0 " + why);
    }

    /** True while input should be swallowed: captured, not paused, and the game is still in front. */
    static bool Swallowing()
    {
        if (!captured || paused) return false;
        if (ForegroundPid() != targetPid)
        {
            StopCapture("focus");
            return false;
        }
        return true;
    }

    static IntPtr KeyboardHook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode < 0) return CallNextHookEx(kbHook, nCode, wParam, lParam);
        KBDLLHOOKSTRUCT k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
        if ((k.flags & LLKHF_INJECTED) != 0 && !allowInjected) return CallNextHookEx(kbHook, nCode, wParam, lParam);
        int msg = wParam.ToInt32();
        bool down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        bool ext = (k.flags & LLKHF_EXTENDED) != 0;
        uint sc = k.scanCode;

        if (sc == SC_CTRL) ctrl = down;
        else if (sc == SC_ALT) alt = down;
        else if (sc == SC_LSHIFT && !ext) lshift = down;
        else if (sc == SC_RSHIFT) rshift = down;

        if (armed && sc == SC_F8 && !ext)
        {
            if (down)
            {
                if (captured) StopCapture("key");
                else if (!paused) StartCapture();
            }
            return (IntPtr)1; // F8 belongs to Couch Stream while armed
        }

        if (!Swallowing()) return CallNextHookEx(kbHook, nCode, wParam, lParam);

        // F1/F2 go through untouched so the host's Play here shortcuts keep working.
        if (!ext && (sc == 0x3B || sc == 0x3C)) return CallNextHookEx(kbHook, nCode, wParam, lParam);

        if (down && sc == SC_K && ctrl && alt && (lshift || rshift))
        {
            StopCapture("kill");
            Emit("kill");
            return (IntPtr)1;
        }
        Emit("k " + sc + " " + (ext ? 1 : 0) + " " + (down ? 1 : 0));
        return (IntPtr)1;
    }

    static IntPtr MouseHook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode < 0) return CallNextHookEx(msHook, nCode, wParam, lParam);
        MSLLHOOKSTRUCT m = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
        if (((m.flags & LLMHF_INJECTED) != 0 && !allowInjected) || !Swallowing()) return CallNextHookEx(msHook, nCode, wParam, lParam);
        int msg = wParam.ToInt32();
        switch (msg)
        {
            case WM_MOUSEMOVE:
                int dx = m.pt.X - anchor.X, dy = m.pt.Y - anchor.Y;
                if (dx != 0 || dy != 0) Emit("m " + dx + " " + dy);
                break;
            case WM_LBUTTONDOWN: Emit("b Mouse0 1"); break;
            case WM_LBUTTONUP: Emit("b Mouse0 0"); break;
            case WM_MBUTTONDOWN: Emit("b Mouse1 1"); break;
            case WM_MBUTTONUP: Emit("b Mouse1 0"); break;
            case WM_RBUTTONDOWN: Emit("b Mouse2 1"); break;
            case WM_RBUTTONUP: Emit("b Mouse2 0"); break;
            case WM_XBUTTONDOWN:
            case WM_XBUTTONUP:
                Emit("b " + (((m.mouseData >> 16) & 0xFFFF) == 1 ? "Mouse3" : "Mouse4") + " " + (msg == WM_XBUTTONDOWN ? 1 : 0));
                break;
            case WM_MOUSEWHEEL:
                short delta = (short)((m.mouseData >> 16) & 0xFFFF);
                if (delta != 0) Emit("b " + (delta > 0 ? "WheelUp" : "WheelDown") + " 1");
                break;
            case WM_MOUSEHWHEEL:
                break;
        }
        return (IntPtr)1;
    }

    static void Writer()
    {
        var stdout = Console.OpenStandardOutput();
        var sb = new StringBuilder();
        while (true)
        {
            string first = Out.Take();
            // Merge queued mouse moves into one line so a busy host never falls behind.
            int mx = 0, my = 0;
            bool moved = false;
            sb.Clear();
            string s = first;
            while (s != null)
            {
                if (s.StartsWith("m "))
                {
                    string[] p = s.Split(' ');
                    mx += int.Parse(p[1]);
                    my += int.Parse(p[2]);
                    moved = true;
                }
                else
                {
                    if (moved) { sb.Append("m ").Append(mx).Append(' ').Append(my).Append('\n'); mx = my = 0; moved = false; }
                    sb.Append(s).Append('\n');
                }
                if (!Out.TryTake(out s)) s = null;
            }
            if (moved) sb.Append("m ").Append(mx).Append(' ').Append(my).Append('\n');
            byte[] bytes = Encoding.ASCII.GetBytes(sb.ToString());
            try { stdout.Write(bytes, 0, bytes.Length); stdout.Flush(); }
            catch { Environment.Exit(0); }
        }
    }

    static void Reader()
    {
        string line;
        try
        {
            while ((line = Console.In.ReadLine()) != null)
            {
                switch (line.Trim())
                {
                    case "arm": armed = true; break;
                    case "disarm": armed = false; StopCapture("disarm"); break;
                    case "pause": paused = true; break;
                    case "resume": paused = false; break;
                    case "release": StopCapture("host"); break;
                    case "quit": PostThreadMessage(mainThread, WM_APP_QUIT, IntPtr.Zero, IntPtr.Zero); return;
                }
            }
        }
        catch { }
        // The host went away: never leave the PC's keyboard and mouse captured.
        PostThreadMessage(mainThread, WM_APP_QUIT, IntPtr.Zero, IntPtr.Zero);
    }

    static int Main(string[] args)
    {
        allowInjected = Array.IndexOf(args, "--allow-injected") >= 0;
        SetProcessDPIAware();
        mainThread = GetCurrentThreadId();
        Thread w = new Thread(Writer); w.IsBackground = true; w.Start();

        kbProc = KeyboardHook;
        msProc = MouseHook;
        IntPtr mod = GetModuleHandle(null);
        kbHook = SetWindowsHookEx(WH_KEYBOARD_LL, kbProc, mod, 0);
        msHook = SetWindowsHookEx(WH_MOUSE_LL, msProc, mod, 0);
        if (kbHook == IntPtr.Zero || msHook == IntPtr.Zero)
        {
            Emit("err could not install input hooks (" + Marshal.GetLastWin32Error() + ")");
            Thread.Sleep(200);
            return 1;
        }
        Emit("ready");
        Thread r = new Thread(Reader); r.IsBackground = true; r.Start();

        MSG msg;
        while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
        {
            if (msg.message == WM_APP_QUIT) break;
        }
        captured = false;
        UnhookWindowsHookEx(kbHook);
        UnhookWindowsHookEx(msHook);
        return 0;
    }
}
