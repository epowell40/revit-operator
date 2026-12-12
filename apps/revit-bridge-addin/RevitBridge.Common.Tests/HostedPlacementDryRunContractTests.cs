using System;
using System.IO;
using Xunit;

namespace RevitBridge.Common.Tests
{
    public class HostedPlacementDryRunContractTests
    {
        [Fact]
        public void BatchHostedPlacementUsesOriginalNestedFacesAndRetainsHostChecks()
        {
            var source = File.ReadAllText(Path.Combine(FindRevitBridgeAddinRoot(), "RevitBridge.Logic", "Handlers", "PlaceFamiliesHandler.cs"));
            var resolver = Slice(source, "private static ResolvedHostFace ResolveClosestHostFace", "private static XYZ TangentDirection");
            Assert.DoesNotContain("GetInstanceGeometry(", resolver);
            Assert.Contains("instance.GetSymbolGeometry()", resolver);
            Assert.Contains("toHost.Multiply(instance.Transform)", resolver);
            Assert.Contains("toHost.Inverse.OfPoint(requestedPoint)", resolver);
            Assert.Contains("transform.Multiply(selected.toHost)", resolver);
            Assert.Contains("faceToModel.OfPoint(selected.projection.XYZPoint)", resolver);
            Assert.Contains("faceToModel.OfVector(selected.face.ComputeNormal", resolver);
            Assert.Contains("selected.face.Reference.CreateLinkReference(link)", resolver);
            Assert.Contains("!MatchesExplicitHost(fi, instData.hostElementId.Value, instData.linkedHostElementId)", source);
        }

        [Fact]
        public void HostedPlacementDryRunsCaptureAndDeleteWarningsBeforeCommit()
        {
            var root = FindRevitBridgeAddinRoot();
            var source = File.ReadAllText(Path.Combine(root, "RevitBridge.Logic", "Handlers", "HostedPlacementHandlers.cs"));

            AssertSafeDryRunTransaction(
                Slice(source, "Place Family Instance On Host (Dry Run)", "status = placementValidation?.valid == false ? \"InvalidPreview\" : \"Planned\"")
            );
            AssertSafeDryRunTransaction(
                Slice(source, "Create Similar From Instance (Dry Run)", "status = placementValidation?.valid == false ? \"InvalidPreview\" : \"Planned\"")
            );
        }

        [Fact]
        public void ExplicitEmptySheetRenumberPreviewIsAReadOnlyNoOp()
        {
            var root = FindRevitBridgeAddinRoot();
            var source = File.ReadAllText(Path.Combine(root, "RevitBridge", "Handlers", "RenumberSheetsHandler.cs"));

            Assert.Contains("if (p.changes == null) throw new InvalidOperationException", source, StringComparison.Ordinal);
            Assert.Contains("if (dryRun && p.changes.Count == 0)", source, StringComparison.Ordinal);
            Assert.Contains("status = \"NoOp\"", source, StringComparison.Ordinal);
            Assert.Contains("candidateCount = 0", source, StringComparison.Ordinal);
            Assert.Contains("modelModified = false", source, StringComparison.Ordinal);
            Assert.Contains("completionEligible = false", source, StringComparison.Ordinal);
        }

        [Fact]
        public void SheetRenameAndImmediateListingUseOneFreshAuthoritativeState()
        {
            var root = FindRevitBridgeAddinRoot();
            var renameSource = File.ReadAllText(Path.Combine(root, "RevitBridge", "Handlers", "RenumberSheetsHandler.cs"));
            var listSource = File.ReadAllText(Path.Combine(root, "RevitBridge", "Handlers", "ListSheetsHandler.cs"));

            var apply = Slice(renameSource, "using (var t = new Transaction(doc, \"Renumber Sheets\"))", "return Task.FromResult<object>(new");
            Assert.Contains("doWork();", apply, StringComparison.Ordinal);
            Assert.Contains("doc.Regenerate();", apply, StringComparison.Ordinal);
            Assert.Contains("t.Commit();", apply, StringComparison.Ordinal);
            Assert.True(apply.IndexOf("doc.Regenerate();", StringComparison.Ordinal) < apply.IndexOf("t.Commit();", StringComparison.Ordinal));
            Assert.Contains("app.ActiveUIDocument?.RefreshActiveView()", renameSource, StringComparison.Ordinal);

            Assert.Contains("ReadSheetName(ViewSheet sheet)", listSource, StringComparison.Ordinal);
            Assert.Contains("BuiltInParameter.SHEET_NAME", listSource, StringComparison.Ordinal);
            Assert.Contains("name = ReadSheetName(s)", listSource, StringComparison.Ordinal);
            Assert.Contains("sheetName = ReadSheetName(sheet)", listSource, StringComparison.Ordinal);
        }

        private static void AssertSafeDryRunTransaction(string source)
        {
            Assert.Contains("ConfigureFailureCapture(tx, failures, rollbackOnErrors: true, deleteWarnings: true)", source, StringComparison.Ordinal);
            Assert.Contains("var st = tx.Commit();", source, StringComparison.Ordinal);
            Assert.Contains("st != TransactionStatus.Committed", source, StringComparison.Ordinal);
            Assert.Contains("tx.GetStatus() == TransactionStatus.Started", source, StringComparison.Ordinal);
            Assert.Contains("tx.RollBack()", source, StringComparison.Ordinal);
            Assert.Contains("transactionStatus", source, StringComparison.Ordinal);
            Assert.Contains("failures", source, StringComparison.Ordinal);
        }

        private static string Slice(string source, string startMarker, string endMarker)
        {
            var start = source.IndexOf(startMarker, StringComparison.Ordinal);
            Assert.True(start >= 0, $"Missing source marker: {startMarker}");
            var end = source.IndexOf(endMarker, start, StringComparison.Ordinal);
            Assert.True(end > start, $"Missing source marker after {startMarker}: {endMarker}");
            return source.Substring(start, end - start);
        }

        private static string FindRevitBridgeAddinRoot()
        {
            var current = new DirectoryInfo(AppContext.BaseDirectory);
            while (current != null)
            {
                var publicRoot = Path.Combine(current.FullName, "apps", "revit-bridge-addin");
                if (File.Exists(Path.Combine(publicRoot, "RevitBridge", "Server", "RevitHttpServer.cs"))) return publicRoot;
                var privateRoot = Path.Combine(current.FullName, "revit-bridge-addin");
                if (File.Exists(Path.Combine(privateRoot, "RevitBridge", "Server", "RevitHttpServer.cs"))) return privateRoot;
                current = current.Parent;
            }
            throw new DirectoryNotFoundException("Revit bridge add-in root not found.");
        }
    }
}
