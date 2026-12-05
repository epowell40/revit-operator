using System.Text.Json;
using Xunit;
using RevitOperator.DynamicRevitSandboxSupervisor;

public sealed class NativeInstanceSelectionTests
{
    [Fact]
    public void SelectedHostRequiresItsOwnAuthorityAndRetainsEpoch()
    {
        var root = Path.Combine(Path.GetTempPath(), "native-instance-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            const string id = "11111111-2222-3333-4444-555555555555", url = "http://127.0.0.1:5011";
            var workspace = Path.Combine(root, "workspace");
            var directory = Path.Combine(root, "RevitOperator", "instances", id); Directory.CreateDirectory(directory);
            var transportPath = Path.Combine(directory, "bridge_transport.v1.json");
            var epoch = Convert.ToBase64String(new byte[32]).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            var transport = JsonSerializer.Serialize(new { version = "revit-operator.native-transport.v1", algorithm = "A256CBC-HS512",
                transport_path = "/revit/operator-transport/v1", url, server_epoch = epoch });
            File.WriteAllText(transportPath, transport);
            var authority = JsonSerializer.Serialize(new { schema = "revit-operator.native-instance-authority.v1", instance_id = id,
                workspace_root = workspace.ToLowerInvariant(), url, server_epoch = epoch });
            File.WriteAllText(Path.Combine(directory, "bridge_authority.v1.json"), authority);
            var token = Path.Combine(workspace, "operator_token.txt");
            var selection = NativeInstanceSelection.Create(id, workspace, root, url, token)!;
            selection.AssertUnchanged();
            Assert.Throws<InvalidOperationException>(() => NativeInstanceSelection.Create(id, workspace, root, "http://127.0.0.1:5000", token));
            Assert.Throws<InvalidOperationException>(() => NativeInstanceSelection.Create(id, workspace, root, url, Path.Combine(root, "operator_token.txt")));
            File.WriteAllText(transportPath, transport.Replace(epoch, "different-epoch"));
            Assert.Throws<InvalidOperationException>(() => selection.AssertUnchanged());
            File.Delete(transportPath);
            Assert.Throws<FileNotFoundException>(() => NativeInstanceSelection.Create(id, workspace, root, url, token));
        }
        finally { Directory.Delete(root, true); }
    }

    [Theory]
    [InlineData("")]
    [InlineData("../default")]
    [InlineData("11111111-2222-3333-4444-555555555555\n")]
    public void InvalidSelectionDoesNotFallBack(string id) => Assert.Throws<InvalidOperationException>(() =>
        NativeInstanceSelection.Create(id, Path.GetTempPath(), Path.GetTempPath(), "http://127.0.0.1:5000", "unused"));

    [Fact]
    public void DefaultSelectionRemainsUnchanged() => Assert.Null(NativeInstanceSelection.Create(null, null, "", "", ""));
}
