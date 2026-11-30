using System.Diagnostics;
using System.IO;
using System.Text.Json;

namespace PdfObserver;
public static class Program {
    // Offline tests never construct WindowsSurface or call UI Automation/Win32.
    [MTAThread] public static int Main(string[] args) {
        if(args.SequenceEqual(new[]{"--offline-tests"}))return OfflineTests.Run();
        if(!args.SequenceEqual(new[]{"--read-once"}))return 2;
        Report report;
        try {
            var buffer=new char[8193];var length=Console.In.ReadBlock(buffer,0,buffer.Length);
            if(length>8192)throw new InvalidOperationException();var input=new string(buffer,0,length);
            var selected=JsonSerializer.Deserialize<Selection>(input)??throw new InvalidOperationException();
            if((selected.ProcessId.HasValue&&selected.ProcessId.Value<=0)||!System.Text.RegularExpressions.Regex.IsMatch(selected.RootHandle,"^[0-9A-Fa-f]{1,16}$")
                ||!Path.IsPathFullyQualified(selected.ExecutablePath)||!Path.IsPathFullyQualified(selected.ExpectedPdfPath)
                ||!System.Text.RegularExpressions.Regex.IsMatch(selected.ExecutableSha256,"^[a-f0-9]{64}$")
                ||!System.Text.RegularExpressions.Regex.IsMatch(selected.ExpectedPdfSha256,"^[a-f0-9]{64}$"))throw new InvalidOperationException();
            var watch=Stopwatch.StartNew();
            using(var surface=WindowsSurface.Open(selected))report=Observe.Run(surface,selected,()=>watch.ElapsedMilliseconds>3000);
        } catch(IdentityRefusal e){report=Observe.Unavailable(e.Message);}
        catch {report=Observe.Unavailable("reader_unavailable");}
        Console.WriteLine(JsonSerializer.Serialize(report));
        return report.Status=="observed"?0:1;
    }
}
