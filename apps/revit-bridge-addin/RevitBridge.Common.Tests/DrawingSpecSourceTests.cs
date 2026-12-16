using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Xml;
using System.Xml.Linq;
using RevitBridge.Common;
using Xunit;

namespace RevitBridge.Common.Tests
{
    public sealed class DrawingSpecSourceTests
    {
        private const string Ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        private static readonly XNamespace W = Ns;
        private const string Styles = "<w:style w:type='paragraph' w:styleId='Top'><w:pPr><w:numPr><w:numId w:val='1'/><w:ilvl w:val='0'/></w:numPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val='22'/></w:rPr></w:style>" +
            "<w:style w:type='paragraph' w:styleId='Child'><w:basedOn w:val='Top'/><w:pPr><w:numPr><w:ilvl w:val='1'/></w:numPr><w:ind w:left='720'/></w:pPr></w:style>" +
            "<w:style w:type='paragraph' w:styleId='Body'><w:basedOn w:val='Child'/><w:pPr><w:numPr><w:ilvl w:val='2'/></w:numPr></w:pPr></w:style>";
        private const string Numbering = "<w:abstractNum w:abstractNumId='1'>" +
            "<w:lvl w:ilvl='0'><w:start w:val='1'/><w:numFmt w:val='decimal'/><w:lvlText w:val='%1.'/></w:lvl>" +
            "<w:lvl w:ilvl='1'><w:start w:val='1'/><w:numFmt w:val='decimalZero'/><w:lvlText w:val='%1.%2'/></w:lvl>" +
            "<w:lvl w:ilvl='2'><w:start w:val='1'/><w:numFmt w:val='upperLetter'/><w:lvlText w:val='%3.'/><w:suff w:val='space'/></w:lvl>" +
            "</w:abstractNum><w:num w:numId='1'><w:abstractNumId w:val='1'/></w:num>";

        private static string P(string style, string text) => "<w:p><w:pPr><w:pStyle w:val='" + style + "'/></w:pPr><w:r><w:t>" + text + "</w:t></w:r></w:p>";
        private static byte[] Package(string body, string? styles = null, string? numbering = null, params (string, string)[] extra)
        {
            using (var stream = new MemoryStream())
            {
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, true))
                {
                    Write(zip, "word/document.xml", "<w:document xmlns:w='" + Ns + "'><w:body>" + body + "</w:body></w:document>");
                    if (styles != null) Write(zip, "word/styles.xml", "<w:styles xmlns:w='" + Ns + "'>" + styles + "</w:styles>");
                    if (numbering != null) Write(zip, "word/numbering.xml", "<w:numbering xmlns:w='" + Ns + "'>" + numbering + "</w:numbering>");
                    foreach (var (path, content) in extra) Write(zip, path, content);
                }
                return stream.ToArray();
            }
        }
        private static void Write(ZipArchive zip, string path, string xml)
        {
            using (var writer = new StreamWriter(zip.CreateEntry(path).Open(), new UTF8Encoding(false))) writer.Write(xml);
        }

        private static (DrawingSpecRichParagraph[] Paragraphs, DrawingSpecSpacingReview Review) Spacing(string body, string styles)
        {
            var source = DocxDrawingSpecSourceReader.Read(Package(body, styles));
            var paragraphs = source.Blocks.Select(item => DrawingSpecRichParagraph.Build(item, "Fallback", 10)).ToArray();
            return (paragraphs, DrawingSpecSpacingReview.Check(paragraphs));
        }

        private const string Tracked = "<w:style w:type='paragraph' w:styleId='Base'><w:rPr><w:spacing w:val='5'/><w:kern w:val='28'/><w:sz w:val='40'/></w:rPr></w:style>" +
            "<w:style w:type='paragraph' w:styleId='Banner'><w:basedOn w:val='Base'/><w:pPr><w:spacing w:before='144' w:line='360'/></w:pPr></w:style>";

        [Fact]
        public void InheritedTrackingAndActiveKerningBothBlockBeforeNativeWork()
        {
            var (paragraphs, review) = Spacing(P("Banner", "Heading") + "<w:p><w:r><w:t>Body</w:t></w:r></w:p>", Tracked);
            var example = Assert.Single(review.Examples);
            Assert.True(review.Blocked);
            Assert.Equal(1, review.AffectedSpans);
            Assert.Equal(1, review.TrackingSpans);
            Assert.Equal(1, review.KerningSpans);
            Assert.Equal("Banner", example.ParagraphStyle);
            Assert.Equal("inherited", example.TrackingOrigin);
            Assert.Equal("inherited", example.KerningOrigin);
            Assert.Equal(.25, example.TrackingPoints);
            Assert.Equal(14d, example.KerningFromPoints);
            Assert.Contains("character_property_requires_native_mapping:kern", paragraphs[0].Warnings);
            Assert.Equal("Heading", paragraphs[0].NativeText);
            Assert.Equal(.1, paragraphs[0].BeforeInches, 9);
            Assert.Equal(360, paragraphs[0].LineSpacingValue);
            Assert.Empty(paragraphs[1].Warnings);
            Assert.Contains("plan.characterSpacing", Assert.Throws<InvalidOperationException>(review.RequireSupported).Message);
        }

        [Fact]
        public void ASpacingHoldReportsBothReasonsWithoutEnteringNativeExecution()
        {
            var (_, review) = Spacing(P("Banner", "Heading"), Tracked);
            bool began = false;
            var outcome = RevitBridge.Logic.Handlers.NativeMutationPreflightBoundary.Execute(enter =>
            {
                review.RequireSupported();
                enter();
                began = true;
                return new object();
            });
            Assert.False(began);
            Assert.Equal("none", OperatorAttemptSuccessfulSettlement.Classify(outcome, "apply", "POST", "/revit/import-drawing-spec").EffectState);
            var response = Assert.IsType<System.Collections.Generic.Dictionary<string, object?>>(outcome);
            var error = Assert.IsType<string>(response["error"]);
            Assert.Contains("Tracked spans 1", error);
            Assert.Contains("active kerning spans 1", error);
            Assert.Equal("not_started", Assert.IsType<OperatorNativeTransactionReceipt>(response["transaction"]).Status);
        }

        [Theory]
        [InlineData("-1")]
        [InlineData("ten")]
        public void InvalidKerningDoesNotBecomeAnInactiveThreshold(string value)
        {
            Assert.Throws<InvalidOperationException>(() => Spacing(P("Banner", "Sample"), Tracked.Replace("val='28'", "val='" + value + "'")));
        }

        [Fact]
        public void OnlyEffectiveTextRunsCountAndParagraphSpacingIsIndependent()
        {
            var p = "<w:p><w:pPr><w:pStyle w:val='Banner'/></w:pPr><w:r/>" +
                "<w:r><w:rPr><w:spacing w:val='0'/><w:sz w:val='24'/></w:rPr><w:t>Small</w:t></w:r>" +
                "<w:r><w:rPr><w:spacing w:val='0'/><w:kern w:val='44'/></w:rPr><w:t> Title</w:t></w:r></w:p>";
            var (paragraphs, review) = Spacing(p, Tracked);
            review.RequireSupported();
            Assert.False(review.Blocked);
            Assert.Empty(review.Examples);
            var first = Assert.Single(paragraphs);
            Assert.Equal("Small Title", first.NativeText);
            Assert.Empty(first.Warnings);
            Assert.Equal(.1, first.BeforeInches, 9);
            Assert.Equal(360, first.LineSpacingValue);
        }

        [Fact]
        public void DirectTrackingAndKerningAtThresholdAreNotDiscarded()
        {
            var p = "<w:p><w:r><w:rPr><w:spacing w:val='-7'/><w:sz w:val='28'/><w:kern w:val='28'/></w:rPr><w:t>ABC</w:t></w:r></w:p>";
            var (_, review) = Spacing(string.Concat(Enumerable.Repeat(p, 15)), Tracked);
            Assert.Equal(15, review.AffectedSpans);
            Assert.Equal(15, review.KerningSpans);
            Assert.Equal(12, review.Examples.Count);
            Assert.All(review.Examples, sample => {
                Assert.Equal("direct", sample.TrackingOrigin);
                Assert.Equal("direct", sample.KerningOrigin);
                Assert.Equal(-.35, sample.TrackingPoints, 9);
                Assert.Equal(3, sample.Length);
            });
        }

        [Fact]
        public void ACharacterStyleCanCarryTrackingIndependentlyOfTheParagraphStyle()
        {
            var body = "<w:p><w:r><w:rPr><w:rStyle w:val='Emphasis'/></w:rPr><w:t>Item</w:t></w:r></w:p>";
            var style = "<w:style w:type='character' w:styleId='Emphasis'><w:rPr><w:spacing w:val='8'/></w:rPr></w:style>";
            var (_, review) = Spacing(body, style);
            Assert.Equal(1, review.TrackingSpans);
            Assert.Equal(0, review.KerningSpans);
            Assert.Equal("inherited", Assert.Single(review.Examples).TrackingOrigin);
            Assert.Throws<InvalidOperationException>(review.RequireSupported);
        }

        [Fact]
        public void ResolvesStyleInheritedMultilevelLabelsAndRestartsWithoutLosingBodyText()
        {
            var body = P("Top", "Section") + P("Child", "Part") + P("Body", "First") + P("Body", "Second") + P("Child", "Next part") + P("Body", "Restarted") + P("Top", "Next section") + P("Child", "Next part");
            var result = DocxDrawingSpecSourceReader.Read(Package(body, Styles, Numbering));
            Assert.True(result.BodyTextComplete);
            Assert.False(result.NativeLayoutQualified);
            Assert.Empty(result.Warnings);
            Assert.Equal(new[] { "1.", "1.01", "A.", "B.", "1.02", "A.", "2.", "2.01" }, result.Blocks.Select(b => b.NumberingMarker));
            Assert.Equal(new[] { "Section", "Part", "First", "Second", "Next part", "Restarted", "Next section", "Next part" }, result.Blocks.Select(b => b.Text));
            Assert.Equal(" ", result.Blocks[2].NumberingSuffix);
            Assert.Equal("720", (string?)XElement.Parse(result.Blocks[1].PropertiesXml).Element(W + "ind")?.Attribute(W + "left"));
            Assert.All(result.Blocks, b => Assert.Equal(64, b.ContentSha256.Length));
        }

        [Fact]
        public void ExplicitCancellationAndRunOverridesDoNotBleedIntoOtherParagraphs()
        {
            var body = "<w:p><w:pPr><w:pStyle w:val='Top'/><w:numPr><w:numId w:val='0'/></w:numPr></w:pPr>" +
                "<w:r><w:rPr><w:b w:val='0'/><w:u w:val='single'/></w:rPr><w:t xml:space='preserve'> Unnumbered </w:t><w:tab/><w:t>body</w:t><w:br/><w:t>continued</w:t></w:r></w:p>" + P("Top", "Actual first");
            var result = DocxDrawingSpecSourceReader.Read(Package(body, Styles, Numbering));
            Assert.Null(result.Blocks[0].NumberingMarker);
            Assert.Equal(" Unnumbered \tbody\ncontinued", result.Blocks[0].Text);
            Assert.Equal("0", DocxSourceVal(result.Blocks[0].Runs[0], "b"));
            Assert.Equal("1", DocxSourceVal(result.Blocks[1].Runs[0], "b"));
            Assert.Equal("1.", result.Blocks[1].NumberingMarker);
        }

        private static string? DocxSourceVal(DrawingSpecRun run, string name) => (string?)XElement.Parse(run.PropertiesXml).Element(W + name)?.Attribute(W + "val");

        [Fact]
        public void WordStyleTogglesAndAbsoluteDirectBoldAreDistinct()
        {
            var styles = Styles + "<w:style w:type='character' w:styleId='Toggle'><w:rPr><w:b/></w:rPr></w:style>";
            var body = "<w:p><w:pPr><w:pStyle w:val='Top'/></w:pPr><w:r><w:rPr><w:rStyle w:val='Toggle'/></w:rPr><w:t>not bold</w:t></w:r>" +
                "<w:r><w:rPr><w:rStyle w:val='Toggle'/><w:b/></w:rPr><w:t>bold</w:t></w:r></w:p>";
            var result = DocxDrawingSpecSourceReader.Read(Package(body, styles, Numbering));
            Assert.Equal("0", DocxSourceVal(result.Blocks[0].Runs[0], "b"));
            Assert.Equal("1", DocxSourceVal(result.Blocks[0].Runs[1], "b"));
        }

        [Fact]
        public void StartOverridesAndNeverRestartListsAreIndependent()
        {
            var numbering = Numbering.Replace("<w:numFmt w:val='upperLetter'/>", "<w:numFmt w:val='upperLetter'/><w:lvlRestart w:val='0'/>") +
                "<w:num w:numId='2'><w:abstractNumId w:val='1'/><w:lvlOverride w:ilvl='0'><w:startOverride w:val='5'/></w:lvlOverride></w:num>";
            var body = P("Top", "Section") + P("Body", "First") + P("Child", "Part") + P("Body", "Never restart") +
                "<w:p><w:pPr><w:numPr><w:numId w:val='2'/></w:numPr></w:pPr><w:r><w:t>Independent</w:t></w:r></w:p>";
            var result = DocxDrawingSpecSourceReader.Read(Package(body, Styles, numbering));
            Assert.Equal(new[] { "1.", "A.", "1.01", "B.", "5." }, result.Blocks.Select(b => b.NumberingMarker));
        }

        [Fact]
        public void TablesAndRunningMatterAreRetainedInOrderWithoutPretendingTheyArePlaced()
        {
            var body = "<w:p><w:r><w:t>Before</w:t></w:r></w:p><w:tbl><w:tblPr/><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>After</w:t></w:r></w:p><w:sectPr><w:cols w:num='2'/></w:sectPr>";
            var result = DocxDrawingSpecSourceReader.Read(Package(body, extra: new[] { ("word/footer1.xml", "<w:ftr xmlns:w='" + Ns + "'><w:p><w:r><w:t>Running footer</w:t></w:r></w:p></w:ftr>") }));
            Assert.Equal(new[] { "paragraph", "table", "paragraph", "section_properties" }, result.Blocks.Select(b => b.Kind));
            Assert.Equal("Cell", result.Blocks[1].Children[0].Children[0].Children[0].Text);
            Assert.DoesNotContain(result.Blocks, b => b.Text.Contains("Running footer"));
            Assert.Contains(result.Parts, p => p.Path == "word/footer1.xml" && p.Xml!.Contains("Running footer"));
            Assert.Contains(result.Warnings, w => w.Code == "running_matter_retained_separately");
            Assert.Contains(result.Warnings, w => w.Code == "table_requires_layout");
        }

        [Fact]
        public void LongTextIsNeverSilentlyClippedAtTheLegacy300000CharacterCap()
        {
            var text = new string('x', 310000) + " REQUIRED FINAL CLAUSE";
            var result = DocxDrawingSpecSourceReader.Read(Package("<w:p><w:r><w:t>" + text + "</w:t></w:r></w:p>"));
            Assert.Equal(text, result.Blocks.Single().Text);
            Assert.True(result.BodyTextComplete);
        }

        [Fact]
        public void UnsupportedObjectsAndBrokenNumberingHaveExplicitIncompleteCoverage()
        {
            var body = P("Top", "Missing list") + "<w:p><w:r><w:drawing/></w:r></w:p>";
            var result = DocxDrawingSpecSourceReader.Read(Package(body, Styles));
            Assert.False(result.BodyTextComplete);
            Assert.Null(result.Blocks[0].NumberingMarker);
            Assert.Contains(result.Warnings, w => w.Code == "numbering_unresolved");
            Assert.Contains(result.Warnings, w => w.Code == "unsupported_run_content:drawing");
        }

        [Fact]
        public void UnknownParagraphContainersCannotTurnAnEmptyExtractionIntoACompleteClaim()
        {
            var result = DocxDrawingSpecSourceReader.Read(Package("<w:p><w:altChunk/></w:p>"));
            Assert.False(result.BodyTextComplete);
            Assert.Contains(result.Warnings, w => w.Code == "unsupported_paragraph_structure:altChunk");
        }

        [Fact]
        public void DefaultSeparatorPartsDoNotInventMissingFootnotes()
        {
            var separators = "<w:footnotes xmlns:w='" + Ns + "'><w:footnote w:type='separator' w:id='-1'/><w:footnote w:type='continuationSeparator' w:id='0'/></w:footnotes>";
            var result = DocxDrawingSpecSourceReader.Read(Package("<w:p/>", extra: new[] { ("word/footnotes.xml", separators) }));
            Assert.DoesNotContain(result.Warnings, w => w.Code == "notes_require_placement_policy");
            Assert.Contains(result.Parts, p => p.Path == "word/footnotes.xml");
        }

        [Fact]
        public void NumberingIndentIsInheritedBeforeExplicitParagraphStyleIndent()
        {
            var numbering = Numbering.Replace("<w:lvl w:ilvl='0'>", "<w:lvl w:ilvl='0'><w:pPr><w:ind w:left='1440' w:hanging='360'/></w:pPr>")
                .Replace("<w:lvl w:ilvl='1'>", "<w:lvl w:ilvl='1'><w:pPr><w:ind w:left='1440' w:hanging='360'/></w:pPr>");
            var result = DocxDrawingSpecSourceReader.Read(Package(P("Top", "Heading") + P("Child", "Part"), Styles, numbering));
            Assert.Equal("1440", (string?)XElement.Parse(result.Blocks[0].PropertiesXml).Element(W + "ind")?.Attribute(W + "left"));
            Assert.Equal("720", (string?)XElement.Parse(result.Blocks[1].PropertiesXml).Element(W + "ind")?.Attribute(W + "left"));
            Assert.Equal("360", (string?)XElement.Parse(result.Blocks[1].PropertiesXml).Element(W + "ind")?.Attribute(W + "hanging"));
            Assert.Contains("1440", result.Blocks[0].NumberingDefinitionXml);
        }

        [Fact]
        public void TabStopsAccumulateAcrossStylesAndDirectClearOverridesOnlyItsPosition()
        {
            var styles = "<w:style w:styleId='Base'><w:pPr><w:tabs><w:tab w:val='left' w:pos='720'/><w:tab w:val='left' w:pos='1440'/></w:tabs></w:pPr></w:style>" +
                "<w:style w:styleId='Derived'><w:basedOn w:val='Base'/><w:pPr><w:tabs><w:tab w:val='center' w:pos='2160'/></w:tabs></w:pPr></w:style>";
            var body = "<w:p><w:pPr><w:pStyle w:val='Derived'/><w:tabs><w:tab w:val='clear' w:pos='720'/><w:tab w:val='right' w:pos='2880'/></w:tabs></w:pPr><w:r><w:t>tabbed text</w:t></w:r></w:p>";
            var result = DocxDrawingSpecSourceReader.Read(Package(body, styles));
            var tabs = XElement.Parse(result.Blocks[0].PropertiesXml).Element(W + "tabs")!.Elements(W + "tab").ToDictionary(t => (string)t.Attribute(W + "pos")!, t => (string)t.Attribute(W + "val")!);
            Assert.Equal(4, tabs.Count);
            Assert.Equal("clear", tabs["720"]);
            Assert.Equal("left", tabs["1440"]);
            Assert.Equal("center", tabs["2160"]);
            Assert.Equal("right", tabs["2880"]);
        }

        [Fact]
        public void DocumentDefaultTabsAndHangingCompatibilityAreSourceBound()
        {
            var settings = "<w:settings xmlns:w='" + Ns + "'><w:defaultTabStop w:val='360'/><w:compat><w:noTabHangIndent/></w:compat></w:settings>";
            var result = DocxDrawingSpecSourceReader.Read(Package("<w:p/>", extra: new[] { ("word/settings.xml", settings) }));
            Assert.Equal(.25, result.DefaultTabStopInches);
            Assert.False(result.ImplicitHangingTab);
            Assert.Equal(.25, result.Blocks[0].DefaultTabStopInches);
            Assert.False(DrawingSpecRichParagraph.Build(result.Blocks[0], "Arial", 12).ImplicitHangingTab);
        }

        [Fact]
        public void EmptyParagraphUsesItsSourceParagraphMarkFontRatherThanTheProjectFallback()
        {
            var body = "<w:p><w:pPr><w:rPr><w:rFonts w:ascii='Times New Roman'/><w:sz w:val='2'/></w:rPr></w:pPr></w:p>";
            var source = DocxDrawingSpecSourceReader.Read(Package(body));
            var paragraph = DrawingSpecRichParagraph.Build(source.Blocks[0], "Fallback", 20);
            Assert.Equal("Times New Roman", paragraph.DefaultStyle.FontFamily);
            Assert.Equal(1d, paragraph.DefaultStyle.PointSize);
            Assert.Empty(paragraph.NativeText);
        }

        [Fact]
        public void CyclicStyleInheritanceDuplicatePartsAndExternalEntitiesAreRejected()
        {
            var styles = "<w:style w:styleId='Loop'><w:basedOn w:val='Loop'/></w:style>";
            Assert.Throws<InvalidOperationException>(() => DocxDrawingSpecSourceReader.Read(Package(P("Loop", "unsafe"), styles)));
            Assert.Throws<InvalidOperationException>(() => DocxDrawingSpecSourceReader.Read(Package("", extra: new[] { ("word/document.xml", "duplicate") })));
            Assert.Throws<XmlException>(() => DocxDrawingSpecSourceReader.Read(Package("", extra: new[] { ("word/styles.xml", "<!DOCTYPE doc [<!ENTITY external SYSTEM 'file:///not-readable'>]><doc>&external;</doc>") })));
        }
    }
}
