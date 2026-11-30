using System.Drawing.Imaging;
using System.Runtime.InteropServices;

// Only called by the separately launched scratch fixture. No enumeration,
// foreign-window capture, activation, SendInput, SendKeys or file mutation.
internal static class NativeObservation
{
    [StructLayout(LayoutKind.Sequential)] internal struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] internal struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct Times { public uint Low, High; }
    [StructLayout(LayoutKind.Sequential)] private struct GuiInfo
    {
        public uint Size, Flags;
        public IntPtr Active, Focus, Capture, Menu, MoveSize, Caret;
        public Rect CaretRect;
    }
    [DllImport("kernel32.dll")] private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetProcessTimes(IntPtr process, out Times creation, out Times exit, out Times kernel, out Times user);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref GuiInfo info);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);

    internal static string Handle(IntPtr value) => "0x" + value.ToInt64().ToString("x");
    internal static string ProcessCreation()
    {
        if (!GetProcessTimes(GetCurrentProcess(), out var created, out _, out _, out _)) throw new InvalidOperationException("process_time_unavailable");
        return (((ulong)created.High << 32) | created.Low).ToString(System.Globalization.CultureInfo.InvariantCulture);
    }
    internal static Rectangle ClientBounds(IntPtr window)
    {
        if (!GetClientRect(window, out var r)) throw new InvalidOperationException("client_bounds_unavailable");
        var origin = new Point();
        if (!ClientToScreen(window, ref origin)) throw new InvalidOperationException("client_origin_unavailable");
        return new Rectangle(origin.X, origin.Y, r.Right - r.Left, r.Bottom - r.Top);
    }
    internal static object Bounds(Rectangle r) => new { x = r.X, y = r.Y, width = r.Width, height = r.Height };
    internal static (bool Foreground, bool Focus, bool? Point, uint Dpi) Observe(IntPtr root, IntPtr editor, Point? point)
    {
        var thread = GetWindowThreadProcessId(root, out var pid);
        GetWindowThreadProcessId(editor, out var editorPid);
        if (pid != Environment.ProcessId || editorPid != pid || GetAncestor(editor, 2) != root) throw new InvalidOperationException("owned_window_identity_changed");
        // Compare foreign handles only. Do not inspect their titles/processes,
        // UI trees or pixels. Query focus only on our already verified thread.
        var foreground = GetForegroundWindow() == root;
        var info = new GuiInfo { Size = (uint)Marshal.SizeOf<GuiInfo>() };
        var focus = foreground && GetGUIThreadInfo(thread, ref info) && (info.Focus == editor || IsChild(editor, info.Focus));
        bool? hit = null;
        if (point is { } p)
        {
            var target = WindowFromPoint(p);
            hit = ClientBounds(editor).Contains(p.X, p.Y) && (target == editor || IsChild(editor, target));
        }
        var dpi = GetDpiForWindow(root);
        if (dpi == 0) throw new InvalidOperationException("dpi_unavailable");
        return (foreground, focus, hit, dpi);
    }
    internal static string CaptureOwnedClient(IntPtr root)
    {
        var r = ClientBounds(root);
        if (r.Width <= 0 || r.Height <= 0 || r.Width > 1600 || r.Height > 1200) throw new InvalidOperationException("capture_size_unsupported");
        using var bitmap = new Bitmap(r.Width, r.Height);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            var dc = graphics.GetHdc();
            try { if (!PrintWindow(root, dc, 1)) throw new InvalidOperationException("owned_capture_failed"); }
            finally { graphics.ReleaseHdc(dc); }
        }
        using var bytes = new MemoryStream();
        bitmap.Save(bytes, ImageFormat.Png);
        return Convert.ToBase64String(bytes.ToArray());
    }
}
