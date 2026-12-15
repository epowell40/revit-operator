using System.Text.Json;
using RevitOperator.DynamicRevitSdk;
using RevitOperator.DynamicRevitWorker;

// Only the compiler is called. Never load a generated assembly or open Revit.
internal static class SurveyCheck
{
    private sealed record Input(
        string Name, string Source, string Entry, int Year, string Mode);

    public static int Main(string[] args)
    {
        var tests = JsonSerializer.Deserialize<Input[]>(Console.In.ReadToEnd());
        if (tests == null || tests.Length == 0 || args.Length != 0)
            throw new InvalidDataException("Pipe generated read requests from emit.mjs.");
        var framework = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            "Reference Assemblies", "Microsoft", "Framework", ".NETFramework", "v4.8");
        var failures = 0;
        foreach (var group in tests.GroupBy(t => t.Year))
        {
            if (group.Key is not (2023 or 2024)) throw new ArgumentException("Expected a .NET Framework target.");
            var revit = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "Autodesk", $"Revit {group.Key}", "RevitAPI.dll");
            var references = new[] { "mscorlib", "System", "System.Core", "RevitAPI" }.Select(name =>
            {
                var image = File.ReadAllBytes(name == "RevitAPI" ? revit : Path.Combine(framework, name + ".dll"));
                return new NativeCompilerReference(name, image, DynamicWire.Sha256(image));
            }).ToArray();
            foreach (var test in group)
            {
                if (test.Mode != "read") throw new InvalidDataException("Expected a read.");
                var result = NativeProgramCompiler.Compile(test.Source, test.Entry, "read", group.Key, references);
                var artifact = result.Artifact;
                var ok = artifact is { ExecutionAuthorized: false, Mode: "read" } &&
                    !artifact.DirectNativeMembers.Any(m => m.MutationHint) && result.Diagnostics.Count == 0;
                Console.WriteLine($"{test.Year} {test.Name} {(ok ? "PASS" : "FAIL")} {DynamicWire.Sha256(test.Source)}");
                if (ok) continue;
                foreach (var issue in result.Diagnostics) Console.WriteLine($"  {issue.Code} {issue.Message}");
                failures++;
            }
        }
        return failures > 0 ? 1 : 0;
    }
}
