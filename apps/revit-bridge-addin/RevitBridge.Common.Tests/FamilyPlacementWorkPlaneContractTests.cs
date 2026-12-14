using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using RevitBridge.Common;
using Xunit;

namespace RevitBridge.Common.Tests
{
    public class FamilyPlacementWorkPlaneContractTests
    {
        private static string Root()
        {
            for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
                foreach (var suffix in new[] { "apps/revit-bridge-addin", "revit-bridge-addin" })
                {
                    var root = Path.Combine(directory.FullName, suffix);
                    if (File.Exists(Path.Combine(root, "RevitBridge.Logic/Handlers/PlaceFamiliesHandler.cs"))) return root;
                }
            throw new DirectoryNotFoundException();
        }

        [Fact]
        public void RetainedGroundLevelPlacementCannotDisableAbsoluteCoordinatesByOmittingMode()
        {
            using var fixture = JsonDocument.Parse(File.ReadAllText(Path.Combine(Root(),
                "RevitBridge.Common.Tests/Fixtures/gui-terminal-unhosted-ground-level.json")));
            var apply = fixture.RootElement.GetProperty("apply");
            var request = apply.GetProperty("request").GetProperty("body");
            var instance = request.GetProperty("instances")[0];
            Assert.True(request.GetProperty("allowUnhostedWorkPlanePlacement").GetBoolean());
            Assert.False(instance.TryGetProperty("coordinateMode", out _));
            var actual = apply.GetProperty("result").GetProperty("results")[0];
            Assert.Equal(40.1667, instance.GetProperty("z").GetDouble());
            Assert.True(Math.Abs(actual.GetProperty("locationZ").GetDouble()) < 1e-7);
            Assert.Equal("absolute_model", FamilyPlacementContract.ResolveCoordinateMode(null, true));
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.VerifySupportedPlacement(
                new[] { instance.GetProperty("x").GetDouble(), instance.GetProperty("y").GetDouble(), instance.GetProperty("z").GetDouble() },
                new[] { actual.GetProperty("locationX").GetDouble(), actual.GetProperty("locationY").GetDouble(), actual.GetProperty("locationZ").GetDouble() },
                1362791, 1362791, 20, 20));
        }

        [Theory]
        [InlineData("legacy_level_offset")]
        [InlineData("absolute_modle")]
        public void GeneratedSupportCannotOptOutOfPositionVerification(string mode)
            => Assert.Throws<ArgumentException>(() => FamilyPlacementContract.ResolveCoordinateMode(mode, true));

        [Theory]
        [InlineData(null, "legacy_level_offset")]
        [InlineData("legacy_level_offset", "legacy_level_offset")]
        [InlineData("absolute_model", "absolute_model")]
        public void OrdinaryDocumentedCallersKeepTheirCoordinateMode(string? mode, string expected)
            => Assert.Equal(expected, FamilyPlacementContract.ResolveCoordinateMode(mode, false));

        [Fact]
        public void NativeHandlerUsesReferenceHostAndFinalProofInsideInstanceRollbackBoundary()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "RevitBridge.Logic/Handlers/PlaceFamiliesHandler.cs"));
            Assert.Contains("CreateHorizontalSupportPlane(doc", source);
            Assert.Contains("FamilyPlacementContract.VerifySupportedPlacement", source);
            Assert.True(source.IndexOf("CreateHorizontalSupportPlane(doc", StringComparison.Ordinal) > source.IndexOf("instanceScope.Start()", StringComparison.Ordinal));
            var parameters = source.IndexOf("ApplyRequestedParameters(doc, fi, instData.parameters, instResult, apply: true)", StringComparison.Ordinal);
            Assert.True(parameters >= 0);
            Assert.True(source.IndexOf("FamilyPlacementContract.VerifySupportedPlacement", StringComparison.Ordinal) > parameters);
            Assert.Contains("instanceScope.RollBack() != TransactionStatus.RolledBack", source);
            Assert.Contains("result.elementIds.Concat(result.supportPlaneElementIds)", source);
            Assert.Contains("result.supportPlaneElementIds.Clear()", source);
            Assert.Contains("app.Application.DocumentChanged -= Changed", source);
            Assert.True(source.IndexOf("NativeNonInteractiveFailureHandling.Configure(t, failureGuard)", StringComparison.Ordinal)
                > source.IndexOf("t.Start()", StringComparison.Ordinal));
            Assert.Contains("result.capturedFailures = failureGuard.Failures", source);
            Assert.Contains("result.failureRollbackRequested = failureGuard.RollbackRequested", source);
            Assert.Contains("doc.Create.NewFamilyInstance(face.Reference, face.Point, face.Direction, symbol)", source);
            Assert.Contains("if (fi == null && generatedWorkPlane)", source);
            // Both summary and placement must read schedule/reference levels when Element.LevelId is invalid.
            Assert.Contains("result.levelId = HostedPlacementUtil.ReadInstanceLevelId(instance)", source);
            var summary = File.ReadAllText(Path.Combine(Root(), "RevitBridge.Logic/Handlers/GetElementSummaryHandler.cs"));
            Assert.Contains("effectiveLevelId = HostedPlacementUtil.ReadInstanceLevelId(elem)", summary);
        }

        [Theory]
        [InlineData(0, 1362791, 20)]
        [InlineData(40.1667, 1362792, 20)]
        [InlineData(40.1667, 1362791, 21)]
        public void FinalNativeProofRejectsParameterInducedPositionLevelOrHostChange(double z, long level, long host)
            => Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.VerifySupportedPlacement(
                new[] { -33.55, 14.1, 40.1667 }, new[] { -33.55, 14.1, z }, 1362791, level, 20, host));

        [Fact]
        public void ExactSupportPlacementPassesWithoutInventingOrientationOrArchitecturalHosting()
        {
            var point = new[] { -33.55, 14.1, 40.1667 };
            FamilyPlacementContract.VerifySupportedPlacement(point, point, 1362791, 1362791, 20, 20);
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.VerifySupportedPlacement(point, point, 1362791, null, 20, 20));
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.VerifySupportedPlacement(point, point, 1362791, 1362791, 20, null));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.VerifySupportedPlacement(point, new[] { 0.0, 0.0, double.NaN }, 1362791, 1362791, 20, 20));
        }

        [Fact]
        public void ProjectionBudgetIsOptInAndOnlyAppliesToExplicitWorldFacePlacement()
        {
            FamilyPlacementContract.CheckProjectionLimit(null, false, false);
            FamilyPlacementContract.CheckProjectionLimit(0, true, true);
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckProjectionLimit(0, false, true));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckProjectionLimit(0, true, false));
            foreach (double invalid in new[] { -0.01, double.NaN, double.PositiveInfinity, double.NegativeInfinity })
            {
                Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckProjectionLimit(invalid, true, true));
                Assert.Throws<ArgumentException>(() => FamilyPlacementContract.RequireProjectionWithinLimit(invalid, null));
            }
        }

        [Fact]
        public void SameElevationAndHostAreInsufficientForAStrictProjection()
        {
            var origin = new[] { 1d, 2d, 4d };
            var sideways = FamilyPlacementContract.PointDistance(origin, new[] { 7.25, 2d, 4d });
            Assert.Equal(6.25, sideways, 8);
            FamilyPlacementContract.RequireProjectionWithinLimit(sideways, null);
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.RequireProjectionWithinLimit(sideways, 0.01));
            FamilyPlacementContract.RequireProjectionWithinLimit(1e-9, 0);
            FamilyPlacementContract.RequireProjectionWithinLimit(.01, .01);
            double diagonal = FamilyPlacementContract.PointDistance(origin, new[] { 1.008, 2d, 4.008 });
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.RequireProjectionWithinLimit(diagonal, .01));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.PointDistance(origin, new[] { 1d, 2d, double.NaN }));
        }

        [Theory]
        [InlineData(1, 0, 0, 1)]
        [InlineData(0, 1, -1, 0)]
        [InlineData(-1, 0, 0, -1)]
        [InlineData(0, -1, 1, 0)]
        [InlineData(.6, .8, -.8, .6)]
        public void OptionalYUpUsesTheCorrectSignedTangent(double nx, double ny, double tx, double ty)
        {
            double[] n = { nx, ny, 0 }, e = { tx, ty, 0 }, up = { 0, 0, 1 };
            FamilyPlacementContract.CheckFaceRequest("local_y_up", n, true, true, null);
            Assert.Equal(e, FamilyPlacementContract.UprightReferenceX(n));
            FamilyPlacementContract.CheckUpright(n, e, up);
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.CheckUpright(n, up, e));
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.CheckUpright(n, e, new[] { 0d, 0d, -1d }));
            Assert.Throws<InvalidOperationException>(() => FamilyPlacementContract.CheckNormal(n, new[] { -nx, -ny, 0d }));
        }

        [Fact]
        public void HostedOrientationRejectsAmbiguityButLeavesUnspecifiedFamiliesAlone()
        {
            FamilyPlacementContract.CheckFaceRequest(null, null, false, false, 90);
            const string mode = "local_y_up";
            double[] up = { 0, 0, 1 };
            // A normal alone can be checked on a slab. Upright wall alignment cannot.
            FamilyPlacementContract.CheckFaceRequest(null, up, true, true, 0);
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.UprightReferenceX(up));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckFaceRequest("typo", null, true, true, null));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckFaceRequest(mode, null, false, true, null));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckFaceRequest(mode, null, true, false, null));
            Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckFaceRequest(mode, null, true, true, -30));
            foreach (var invalid in new [] { Array.Empty<double>(), new[] { 1d, 0d }, new double[3], new[] { 0d, 1d, 1d },
                         new[] { double.NaN, 0d, 0d }, new[] { double.PositiveInfinity, 0d, 0d } })
                Assert.Throws<ArgumentException>(() => FamilyPlacementContract.CheckFaceRequest(null, invalid, true, true, null));
        }

        [Fact]
        public void ReflectedSchemaAdvertisesSameModesUnitsAndProvisionalSupportSemantics()
        {
            var fields = new Dictionary<string, object>();
            foreach (var axis in new[] { "x", "y", "z" }) fields[axis] = new Dictionary<string, object> { ["type"] = "number" };
            var schema = new Dictionary<string, object> { ["properties"] = new Dictionary<string, object> {
                ["instances"] = new Dictionary<string, object> { ["type"] = "array", ["items"] = new Dictionary<string, object> { ["properties"] = fields } },
                ["allowUnhostedWorkPlanePlacement"] = new Dictionary<string, object> { ["type"] = "boolean" }
            } };
            FamilyPlacementContract.ApplyRequestSchema(schema);
            using var json = JsonDocument.Parse(JsonSerializer.Serialize(schema));
            var props = json.RootElement.GetProperty("properties");
            var item = props.GetProperty("instances").GetProperty("items").GetProperty("properties");
            Assert.Equal("local_y_up", item.GetProperty("faceOrientation").GetProperty("oneOf")[1].GetProperty("enum")[0].GetString());
            var normal = item.GetProperty("expectedFaceNormal").GetProperty("oneOf")[1];
            Assert.Equal(3, normal.GetProperty("minItems").GetInt32());
            Assert.Equal(3, normal.GetProperty("maxItems").GetInt32());
            var budget = props.GetProperty("instances").GetProperty("items").GetProperty("properties").GetProperty("maxHostProjectionFt");
            Assert.Equal(0, budget.GetProperty("oneOf")[1].GetProperty("minimum").GetInt32());
            Assert.Contains("absolute_model", budget.GetProperty("description").GetString());
            var mode = props.GetProperty("instances").GetProperty("items").GetProperty("properties").GetProperty("coordinateMode");
            Assert.Equal("absolute_model", mode.GetProperty("oneOf")[1].GetProperty("enum")[0].GetString());
            Assert.Equal("legacy_level_offset", mode.GetProperty("oneOf")[1].GetProperty("enum")[1].GetString());
            Assert.Contains("not an architectural ceiling", props.GetProperty("allowUnhostedWorkPlanePlacement").GetProperty("description").GetString());
            Assert.Contains("ordinary", mode.GetProperty("description").GetString());
            var nativeSchema = File.ReadAllText(Path.Combine(Root(), "RevitBridge/Operator/OperatorToolIntrospection.cs"));
            Assert.Contains("FamilyPlacementContract.ApplyRequestSchema(schema)", nativeSchema);
        }

        [Fact]
        public void NativeCommitReportsInstanceAndSupportButPreviewCannotMintCreatedIds()
        {
            var committed = OperatorNativeTransactionReceipt.FromObservedStatus("Committed", Array.Empty<long>())
                .WithNativeCreatedElements(new[] { 20L, 21L });
            Assert.Equal(new[] { 20L, 21L }, committed.AddedElementIds);
            Assert.Equal(new[] { 20L, 21L }, committed.AffectedElementIds);
            var preview = OperatorNativeTransactionReceipt.FromObservedStatus("RolledBack", Array.Empty<long>());
            Assert.Empty(preview.AddedElementIds);
            Assert.Throws<InvalidOperationException>(() => preview.WithNativeCreatedElements(new[] { 20L, 21L }));
        }
    }
}
