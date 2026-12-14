using System;
using System.Collections.Generic;

namespace RevitBridge.Common
{
    public static class FamilyPlacementContract
    {
        public static string ResolveCoordinateMode(string? requestedMode, bool generatedWorkPlane)
        {
            var mode = (requestedMode ?? "").Trim().ToLowerInvariant();
            if (mode.Length == 0) return generatedWorkPlane ? "absolute_model" : "legacy_level_offset";
            if (mode != "absolute_model" && mode != "legacy_level_offset")
                throw new ArgumentException("coordinateMode must be absolute_model or legacy_level_offset.");
            if (generatedWorkPlane && mode != "absolute_model")
                throw new ArgumentException("Provisional work-plane placement uses absolute model feet; legacy_level_offset is not supported.");
            return mode;
        }

        // A projected point is a geometric solution on the host. Its displacement
        // from the user's request is an independent placement constraint.
        public static void CheckProjectionLimit(double? maximumFt, bool explicitFace, bool useAbsolute)
        {
            if (!maximumFt.HasValue) return;
            if (!explicitFace || !useAbsolute)
                throw new ArgumentException("maxHostProjectionFt requires an explicit face host and coordinateMode absolute_model.");
            if (double.IsNaN(maximumFt.Value) || double.IsInfinity(maximumFt.Value) || maximumFt.Value < 0)
                throw new ArgumentException("maxHostProjectionFt must be a finite, nonnegative distance in feet.");
        }

        public static double PointDistance(double[] requested, double[] observed)
        {
            var d = AbsolutePlacementCorrection.Delta(requested, observed);
            var length = Math.Sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
            if (double.IsNaN(length) || double.IsInfinity(length))
                throw new ArgumentException("Non-finite model point distance.");
            return length;
        }

        public static void RequireProjectionWithinLimit(double distanceFt, double? maximumFt)
        {
            CheckProjectionLimit(maximumFt, true, true);
            if (double.IsNaN(distanceFt) || double.IsInfinity(distanceFt) || distanceFt < 0)
                throw new ArgumentException("Invalid measured host projection distance.");
            if (maximumFt.HasValue && distanceFt > maximumFt.Value + AbsolutePlacementCorrection.ToleranceFeet)
                throw new InvalidOperationException(
                    $"Host placement differs from requested XYZ by {distanceFt:0.######} ft, exceeding maxHostProjectionFt {maximumFt.Value:0.######}. Check host and openings.");
        }

        // Revit's face overload takes the family X direction. For a vertical
        // host, +Z as the reference would put a Y-up family on its side.
        public static void CheckFaceRequest(string? orientation, double[]? expectedNormal,
            bool explicitFace, bool absolute, double? rotation)
        {
            if (orientation == null && expectedNormal == null) return;
            if (!explicitFace || !absolute)
                throw new ArgumentException("Face orientation and normal checks require an explicit face host and absolute_model.");
            if (orientation != null && orientation != "local_y_up")
                throw new ArgumentException("Unknown faceOrientation. Use local_y_up or omit it.");
            if (rotation.HasValue && rotation.Value != 0)
                throw new ArgumentException("Do not combine a face orientation or normal request with rotationDegrees.");
            if (expectedNormal != null) RequireUnit(expectedNormal);
        }

        private static void RequireUnit(double[] vector)
        {
            if (vector == null || vector.Length != 3)
                throw new ArgumentException("Supply a three-component unit vector in model coordinates.");
            var magnitudeSquared = Dot(vector, vector);
            if (double.IsNaN(magnitudeSquared) || Math.Abs(magnitudeSquared - 1) > 1e-6)
                throw new ArgumentException("Face vectors must be finite unit vectors.");
        }

        private static double Dot(double[] a, double[] b)
            => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

        public static void CheckNormal(double[] normal, double[] expected)
        {
            RequireUnit(normal);
            RequireUnit(expected);
            if (Dot(normal, expected) < 0.9999)
                throw new InvalidOperationException("The face normal does not point in the requested direction.");
        }

        public static double[] UprightReferenceX(double[] normal)
        {
            RequireUnit(normal);
            if (Math.Abs(normal[2]) > 1e-6)
                throw new ArgumentException("local_y_up requires a vertical host face.");
            return new[] { -normal[1], normal[0], 0.0 };
        }

        public static void CheckUpright(double[] normal, double[] x, double[] y)
        {
            CheckNormal(x, UprightReferenceX(normal));
            CheckNormal(y, new[] { 0.0, 0.0, 1.0 });
        }

        public static void VerifySupportedPlacement(double[] requested, double[] actual,
            long requestedLevelId, long? actualLevelId, long expectedHostId, long? actualHostId)
        {
            if (!AbsolutePlacementCorrection.Matches(requested, actual))
                throw new InvalidOperationException("Work-plane placement did not retain the requested model-space point.");
            if (requestedLevelId <= 0 || actualLevelId != requestedLevelId)
                throw new InvalidOperationException("Work-plane placement did not retain the requested effective level.");
            if (expectedHostId <= 0 || actualHostId != expectedHostId)
                throw new InvalidOperationException("Work-plane placement did not retain its exact native support plane.");
        }

        // Used by native reflection so callers receive the same coordinate contract.
        public static void ApplyRequestSchema(Dictionary<string, object> schema)
        {
            var properties = (Dictionary<string, object>)schema["properties"];
            var instances = (Dictionary<string, object>)properties["instances"];
            var item = (Dictionary<string, object>)instances["items"];
            var fields = (Dictionary<string, object>)item["properties"];
            fields["coordinateMode"] = new Dictionary<string, object>
            {
                ["oneOf"] = new object[] { new Dictionary<string, object> { ["type"] = "null" },
                    new Dictionary<string, object> { ["type"] = "string", ["enum"] = new[] { "absolute_model", "legacy_level_offset" } } },
                ["description"] = "Feet. absolute_model uses world XYZ. Omitted mode preserves legacy_level_offset for ordinary families; provisional unhosted WorkPlaneBased placement defaults to absolute_model and rejects legacy mode."
            };
            fields["faceOrientation"] = new Dictionary<string, object>
            {
                ["oneOf"] = new object[] { new Dictionary<string, object> { ["type"] = "null" },
                    new Dictionary<string, object> { ["type"] = "string", ["enum"] = new[] { "local_y_up" } } },
                ["description"] = "Optional. For a family with local +Y as up, align it with model +Z on an explicit vertical face. Requires absolute_model and no rotationDegrees. Omit to preserve the default face orientation."
            };
            fields["expectedFaceNormal"] = new Dictionary<string, object>
            {
                ["oneOf"] = new object[] { new Dictionary<string, object> { ["type"] = "null" },
                    new Dictionary<string, object> { ["type"] = "array", ["minItems"] = 3, ["maxItems"] = 3,
                        ["items"] = new Dictionary<string, object> { ["type"] = "number" } } },
                ["description"] = "Optional signed unit vector [X,Y,Z] pointing out of the host into the served space in model coordinates. Requires an explicit face host, absolute_model and no rotationDegrees. Verify the actual family basis and host independently."
            };
            fields["maxHostProjectionFt"] = new Dictionary<string, object>
            {
                ["oneOf"] = new object[] { new Dictionary<string, object> { ["type"] = "null" },
                    new Dictionary<string, object> { ["type"] = "number", ["minimum"] = 0 } },
                ["description"] = "Optional maximum 3D displacement in feet from requested XYZ to a resolved face and readback. Requires an explicit face host and absolute_model. Zero requires the requested point within native precision. Omit for legacy projection. Check hostProjectionDistanceFt and requestedPointDistanceFt, even when absoluteModelLocationVerified confirms the projected point."
            };
            foreach (var axis in new[] { "x", "y", "z" })
                ((Dictionary<string, object>)fields[axis])["description"] = axis == "z"
                    ? "Feet; absolute model elevation in absolute_model mode, native level offset in ordinary legacy mode."
                    : "Absolute model feet.";
            ((Dictionary<string, object>)properties["allowUnhostedWorkPlanePlacement"])["description"] =
                "Explicitly allows provisional WorkPlaneBased placement on a generated horizontal reference plane at the requested absolute XYZ. Retains and reports one support plane per created instance (maximum 200); this is not an architectural ceiling host. Preview and failed placement roll both back.";
        }
    }
}
