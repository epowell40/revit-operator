using System;
using System.Collections.Generic;

namespace RevitBridge.Common
{
    // Source-only preflight. Passing it proves neither glyph fit nor native import.
    public sealed class DrawingSpecSpacingReview
    {
        public sealed class Example
        {
            public string SourceId { get; set; } = "";
            public string? ParagraphStyle { get; set; }
            public int Start { get; set; }
            public int Length { get; set; }
            public double TrackingPoints { get; set; }
            public string? TrackingOrigin { get; set; }
            public double? KerningFromPoints { get; set; }
            public string? KerningOrigin { get; set; }
        }

        public int TrackingSpans { get; private set; }
        public int KerningSpans { get; private set; }
        public int AffectedSpans { get; private set; }
        public bool Blocked => AffectedSpans != 0;
        private readonly List<Example> examples = new List<Example>();
        public IReadOnlyList<Example> Examples => examples;
        public string? Action => Blocked ?
            "Review w:rPr/w:spacing and w:rPr/w:kern on the affected runs or inherited styles. Keep the original and paragraph spacing. " +
            "If native character spacing is acceptable, use a separately reviewed copy, then repeat dryRun." : null;

        public static DrawingSpecSpacingReview Check(IEnumerable<DrawingSpecRichParagraph> paragraphs)
        {
            var result = new DrawingSpecSpacingReview();
            foreach (var paragraph in paragraphs)
            foreach (var span in paragraph.Spans)
            {
                var style = span.Style;
                bool tracked = style.TrackingPoints != 0;
                if (!tracked && !style.RequiresKerning) continue;
                if (tracked) result.TrackingSpans++;
                if (style.RequiresKerning) result.KerningSpans++;
                result.AffectedSpans++;
                if (result.examples.Count >= 12) continue;
                string Origin(bool? direct) => span.IsNumbering ? "numbering" :
                    !direct.HasValue ? "resolved" : direct.Value ? "direct" : "inherited";
                var name = paragraph.ParagraphStyle;
                result.examples.Add(new Example {
                    SourceId = paragraph.SourceId, Start = span.Start, Length = span.Length,
                    ParagraphStyle = name != null && name.Length <= 96 ? name : null,
                    TrackingPoints = style.TrackingPoints,
                    TrackingOrigin = tracked ? Origin(style.DirectTracking) : null,
                    KerningFromPoints = style.RequiresKerning ? style.KerningFromPoints : null,
                    KerningOrigin = style.RequiresKerning ? Origin(style.DirectKerning) : null
                });
            }
            return result;
        }

        public void RequireSupported()
        {
            if (Blocked)
                throw new InvalidOperationException("Character spacing blocks import before a native transaction. " +
                    "Tracked spans " + TrackingSpans + ", active kerning spans " + KerningSpans +
                    ". First affected paragraph " + examples[0].SourceId + ". Inspect dryRun plan.characterSpacing. " + Action);
        }
    }
}
