using System.Text.Json;
using RevitBridge.Common;

namespace RevitOperator.DynamicRevitSandboxSupervisor;

internal sealed class NativeInstanceSelection
{
    private readonly string transportPath;
    private readonly string authorityPath;
    private readonly string transport;
    private readonly string authority;

    private NativeInstanceSelection(string directory, string id, string workspace, string bridgeUrl, string tokenFile)
    {
        if (!string.Equals(Path.GetFullPath(tokenFile), Path.Combine(Path.GetFullPath(workspace), "operator_token.txt"), StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Selected native instance token authority does not match its workspace.");
        transportPath = Path.Combine(directory, "bridge_transport.v1.json");
        authorityPath = Path.Combine(directory, "bridge_authority.v1.json");
        transport = ReadBounded(transportPath); authority = ReadBounded(authorityPath);
        using var t = JsonDocument.Parse(transport); using var a = JsonDocument.Parse(authority);
        var host = t.RootElement; var record = a.RootElement;
        if (host.GetProperty("version").GetString() != "revit-operator.native-transport.v1"
            || host.GetProperty("algorithm").GetString() != "A256CBC-HS512"
            || host.GetProperty("transport_path").GetString() != "/revit/operator-transport/v1"
            || host.GetProperty("url").GetString() != bridgeUrl.TrimEnd('/')
            || record.GetProperty("schema").GetString() != "revit-operator.native-instance-authority.v1"
            || record.GetProperty("instance_id").GetString() != id
            || record.GetProperty("workspace_root").GetString() != Path.GetFullPath(workspace).TrimEnd(Path.DirectorySeparatorChar).ToLowerInvariant()
            || record.GetProperty("url").GetString() != host.GetProperty("url").GetString()
            || record.GetProperty("server_epoch").GetString() != host.GetProperty("server_epoch").GetString())
            throw new InvalidOperationException("Selected native instance authority or transport does not match this task.");
        if (!Uri.TryCreate(bridgeUrl, UriKind.Absolute, out var uri) || uri.Scheme != "http"
            || !System.Net.IPAddress.TryParse(uri.Host, out var ip) || !System.Net.IPAddress.IsLoopback(ip))
            throw new InvalidOperationException("Selected native instance must use an HTTP loopback address.");
    }

    internal static NativeInstanceSelection? Create(string? id, string? workspace, string localAppData, string bridgeUrl, string tokenFile)
    {
        var selected = NativeDiscoveryPaths.InstanceId(id, workspace);
        return selected == null ? null : new NativeInstanceSelection(
            NativeDiscoveryPaths.ResolveDirectory(localAppData, selected), selected, workspace!, bridgeUrl, tokenFile);
    }

    internal void AssertUnchanged()
    {
        if (ReadBounded(transportPath) != transport || ReadBounded(authorityPath) != authority)
            throw new InvalidOperationException("Selected native instance changed; no further request was sent.");
    }

    private static string ReadBounded(string filename)
    {
        var bytes = File.ReadAllBytes(filename);
        if (bytes.Length == 0 || bytes.Length > 16384) throw new InvalidOperationException("Native instance receipt size is invalid.");
        return System.Text.Encoding.UTF8.GetString(bytes);
    }
}
