namespace RevitBridge.Common
{
    /// <summary>Fixed reasoning levels offered by the embedded pane.</summary>
    public static class OperatorReasoningEffort
    {
        public static string Normalize(string? value)
        {
            switch ((value ?? "").Trim().ToLowerInvariant())
            {
                case "low": return "low";
                case "medium": return "medium";
                case "high": return "high";
                case "xhigh": return "xhigh";
                case "max": return "max";
                default: return "medium";
            }
        }
    }
}
