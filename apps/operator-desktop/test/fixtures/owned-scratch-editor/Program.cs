using System.Text.Json;
using System.Security.Cryptography;
using System.Text;

internal static class Program
{
    private static readonly object OutputLock = new();
    internal static void Write(object value) { lock (OutputLock) Console.WriteLine(JsonSerializer.Serialize(value)); }
    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length != 1 || args[0] != "--owned-scratch" || !Guid.TryParse(Environment.GetEnvironmentVariable("OPERATOR_SCRATCH_LAUNCH_ID"), out var launch)) return;
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.Run(new ScratchForm(launch.ToString()));
    }
}

internal sealed class ScratchForm : Form
{
    private readonly RichTextBox editor = new() { Dock = DockStyle.Fill, AcceptsTab = false, DetectUrls = false, Font = new Font("Segoe UI", 16) };
    private readonly string launchId, processCreation;
    private string documentId = Guid.NewGuid().ToString();
    private long windowEpoch, editorEpoch, documentRevision;
    private bool started;
    internal ScratchForm(string launch)
    {
        launchId = launch; processCreation = NativeObservation.ProcessCreation();
        Text = "Operator owned scratch editor " + launch[..8];
        ClientSize = new Size(900, 560); StartPosition = FormStartPosition.Manual; Location = new Point(80, 80);
        var bar = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 44 };
        var fresh = new Button { Text = "New scratch document", AutoSize = true };
        fresh.Click += (_, _) => { documentId = Guid.NewGuid().ToString(); editor.Clear(); Lifecycle("document_replaced"); };
        var recreate = new Button { Text = "Recreate scratch window", AutoSize = true };
        recreate.Click += (_, _) => RecreateHandle();
        bar.Controls.AddRange([fresh, recreate]); Controls.Add(editor); Controls.Add(bar);
        ActiveControl = editor;
        HandleCreated += (_, _) => { windowEpoch++; Lifecycle("root_created"); };
        HandleDestroyed += (_, _) => Lifecycle("root_destroyed");
        editor.HandleCreated += (_, _) => { editorEpoch++; Lifecycle("editor_created"); };
        editor.HandleDestroyed += (_, _) => Lifecycle("editor_destroyed");
        editor.TextChanged += (_, _) => documentRevision++;
        Shown += (_, _) => { started = true; Program.Write(new { kind = "ready", snapshot = Snapshot(null, false) }); _ = Task.Run(ReadHost); };
    }
    private void Lifecycle(string reason) { if (started) Program.Write(new { kind = "revoked", reason, launch_id = launchId }); }
    private object Snapshot(NativeObservation.Point? point, bool capture)
    {
        if (IsDisposed || !IsHandleCreated || !editor.IsHandleCreated || WindowState == FormWindowState.Minimized) throw new InvalidOperationException("scratch_window_unavailable");
        var root = Handle; var edit = editor.Handle; var beforeEpoch = windowEpoch; var beforeEditor = editorEpoch;
        var bounds = NativeObservation.ClientBounds(root); var editorBounds = NativeObservation.ClientBounds(edit);
        var status = NativeObservation.Observe(root, edit, point);
        var png = capture ? NativeObservation.CaptureOwnedClient(root) : null;
        var after = NativeObservation.Observe(root, edit, point);
        if (beforeEpoch != windowEpoch || beforeEditor != editorEpoch || bounds != NativeObservation.ClientBounds(root)
            || editorBounds != NativeObservation.ClientBounds(edit) || status != after) throw new InvalidOperationException("scratch_observation_changed");
        return new {
            schema = "operator.owned-scratch-observation.v1", launch_id = launchId,
            process_id = Environment.ProcessId, process_epoch = processCreation,
            root_handle = NativeObservation.Handle(root), editor_handle = NativeObservation.Handle(edit),
            window_epoch = windowEpoch.ToString(), editor_epoch = editorEpoch.ToString(),
            document_id = documentId, document_revision = documentRevision,
            text_sha256 = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(editor.Text.Replace("\r\n", "\n")))),
            text_normalization = "CRLF_to_LF",
            foreground_owned = status.Foreground, focus_editor = status.Focus, point_editor = status.Point,
            bounds = NativeObservation.Bounds(bounds), editor_bounds = NativeObservation.Bounds(editorBounds), dpi = status.Dpi,
            capture_kind = capture ? "owned_client_printwindow_preview" : null, image_base64 = png
        };
    }
    private async Task ReadHost()
    {
        // Inherited pipes belong to the launching host. No listener, HWND/PID
        // attach route, arbitrary path, mutation, save or send protocol exists.
        while (await Console.In.ReadLineAsync() is { } line)
        {
            if (line.Length > 4096) break;
            JsonDocument request;
            try { request = JsonDocument.Parse(line); } catch { break; }
            using (request)
            {
                var value = request.RootElement;
                if (value.ValueKind != JsonValueKind.Object) break;
                if (!value.TryGetProperty("id", out var id) || id.ValueKind != JsonValueKind.String) break;
                var requestId = id.GetString();
                if (requestId is null || requestId.Length > 64) break;
                if (!value.TryGetProperty("command", out var command) || command.ValueKind != JsonValueKind.String || command.GetString() is not ("observe" or "capture")) break;
                NativeObservation.Point? point = null;
                if (value.TryGetProperty("x", out var x))
                {
                    if (x.ValueKind != JsonValueKind.Number || !x.TryGetInt32(out var px) || !value.TryGetProperty("y", out var y) || y.ValueKind != JsonValueKind.Number || !y.TryGetInt32(out var py)) break;
                    point = new() { X = px, Y = py };
                }
                var capture = command.GetString() == "capture";
                var completed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                try {
                    BeginInvoke(() => {
                        try { Program.Write(new { kind = "response", id = requestId, snapshot = Snapshot(point, capture) }); }
                        catch (Exception error) { Program.Write(new { kind = "error", id = requestId, code = error.GetType().Name }); }
                        finally { completed.TrySetResult(); }
                    });
                    await completed.Task;
                } catch (InvalidOperationException) { break; }
            }
        }
        try { BeginInvoke(Close); } catch (InvalidOperationException) { }
    }
}
