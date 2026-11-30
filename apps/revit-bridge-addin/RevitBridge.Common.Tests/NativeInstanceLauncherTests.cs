using System;
using RevitBridge.Operator;
using Xunit;

namespace RevitBridge.Common.Tests
{
    [CollectionDefinition("Native instance environment", DisableParallelization = true)]
    public sealed class NativeInstanceEnvironmentCollection { }

    [Collection("Native instance environment")]
    public sealed class NativeInstanceLauncherTests
    {
        [Fact]
        public void UnavailableSelectedWorkspaceCannotFallBackToDefaultTokenPath()
        {
            var names = new[] { "OPERATOR_NATIVE_INSTANCE_ID", "OPERATOR_WORKSPACE_ROOT" };
            var old = Array.ConvertAll(names, Environment.GetEnvironmentVariable);
            var file = System.IO.Path.GetTempFileName();
            try
            {
                Environment.SetEnvironmentVariable(names[0], "11111111-2222-3333-4444-555555555555");
                Environment.SetEnvironmentVariable(names[1], file);
                var resolve = typeof(OperatorSecurity).GetMethod("GetTokenFilePath", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
                var error = Assert.Throws<System.Reflection.TargetInvocationException>(() => resolve.Invoke(null, null));
                Assert.IsAssignableFrom<System.IO.IOException>(error.InnerException);
            }
            finally
            {
                for (var i = 0; i < names.Length; i++) Environment.SetEnvironmentVariable(names[i], old[i]);
                System.IO.File.Delete(file);
            }
        }

        [Fact]
        public void RibbonUsesDedicatedLauncherPortAndRejectsGlobalFallback()
        {
            var names = new[] { "OPERATOR_NATIVE_INSTANCE_ID", "OPERATOR_WORKSPACE_ROOT", "OPERATOR_DESKTOP_PORT" };
            var old = Array.ConvertAll(names, Environment.GetEnvironmentVariable);
            try
            {
                Environment.SetEnvironmentVariable(names[0], "11111111-2222-3333-4444-555555555555");
                Environment.SetEnvironmentVariable(names[1], @"C:\Isolated\Workspace");
                Environment.SetEnvironmentVariable(names[2], "3917");
                Assert.Equal("http://127.0.0.1:3917/", OperatorDesktopLaunchPlan.SelectedUrl());
                Assert.Equal("http://127.0.0.1:3917/api/native-instance-identity", OperatorDesktopLaunchPlan.SelectedRuntimeIdentityUrl());
                var launch = OperatorDesktopLauncher.BuildLauncherStartInfo(@"C:\Candidate\launch.ps1", @"C:\Windows\powershell.exe");
                Assert.Contains(" -Port 3917", launch.Arguments);
                Assert.False(launch.UseShellExecute);
                Assert.Throws<NotSupportedException>(() => OperatorDesktopLauncher.BuildLauncherStartInfo(@"C:\Default\Operator.lnk"));
                Assert.Throws<InvalidOperationException>(() => OperatorDesktopLauncher.ResolveLauncherPath("", @"C:\Local", @"C:\Desktop", @"C:\App\Bridge.dll", _ => true));
                Assert.Null(OperatorDesktopLauncher.ResolveLauncherPath(@"C:\Missing\launch.ps1", @"C:\Local", @"C:\Desktop", @"C:\App\Bridge.dll", _ => false));
                Environment.SetEnvironmentVariable(names[2], "3907");
                Assert.Throws<InvalidOperationException>(() => OperatorDesktopLaunchPlan.SelectedPort());
            }
            finally { for (var i = 0; i < names.Length; i++) Environment.SetEnvironmentVariable(names[i], old[i]); }
        }
    }
}
