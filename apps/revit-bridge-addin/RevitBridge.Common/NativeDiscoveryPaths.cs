using System;
using System.IO;
using System.Text.RegularExpressions;

namespace RevitBridge.Common
{
    public static class NativeDiscoveryPaths
    {
        public static string? InstanceId(string? id, string? workspaceRoot)
        {
            if (id == null) return null;
            if (!Regex.IsMatch(id, @"\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z"))
                throw new InvalidOperationException("OPERATOR_NATIVE_INSTANCE_ID must be an exact lowercase UUID.");
            if (string.IsNullOrWhiteSpace(workspaceRoot) || workspaceRoot != workspaceRoot!.Trim()
                || !Path.IsPathRooted(workspaceRoot) || (Path.GetPathRoot(workspaceRoot)?.Length ?? 0) < 3)
                throw new InvalidOperationException("Selected native instance requires an explicit absolute OPERATOR_WORKSPACE_ROOT.");
            return id;
        }

        public static string? SelectedInstanceId() => InstanceId(
            Environment.GetEnvironmentVariable("OPERATOR_NATIVE_INSTANCE_ID"),
            Environment.GetEnvironmentVariable("OPERATOR_WORKSPACE_ROOT"));

        public static string DirectoryPath()
        {
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var id = SelectedInstanceId();
            var result = ResolveDirectory(local, id);
            if (id != null)
                foreach (var directory in new[] { Path.Combine(local, "RevitOperator"), Path.Combine(local, "RevitOperator", "instances"), result })
                    if (Directory.Exists(directory) && (File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
                        throw new InvalidOperationException("Native instance discovery must use regular directories.");
            return result;
        }

        internal static string ResolveDirectory(string localAppData, string? validatedInstanceId) =>
            validatedInstanceId == null ? Path.Combine(localAppData, "RevitOperator")
                : Path.Combine(localAppData, "RevitOperator", "instances", validatedInstanceId);

        public static string MutexName() => @"Local\RevitOperator.BridgeDiscovery.v1"
            + (SelectedInstanceId() is string id ? "." + id : "");
    }
}
