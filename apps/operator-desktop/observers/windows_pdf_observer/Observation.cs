using System.Security.Cryptography;
using System.Text;

namespace PdfObserver;

public sealed record Selection(string RootHandle, int? ProcessId, string ExecutablePath,
    string ExecutableSha256, string ExpectedPdfPath, string ExpectedPdfSha256);
public sealed record Identity(int ProcessId, string StartedUtcTicks, string RootHandle, string ExecutableSha256,string OwnerResolution="expected_pid_verified");
public sealed record RawNode(int ProcessId, int ControlType, string Name, string HelpText,
    string ItemStatus, bool Enabled, bool Offscreen, int[] PatternIds, int[] PropertyIds,
    KeyValuePair<int,string>[]? TextProperties=null);
public interface INode { RawNode Read(); INode? FirstChild(); INode? NextSibling(); }
public interface ISurface : IDisposable {
    Identity CheckIdentity(); INode Root { get; } bool Changed { get; }
}
public sealed record SafeText(string Kind, int Length, string Sha256, string? Value);
public sealed record NodeRecord(int Index, int Parent, int Depth, int ControlType,
    SafeText Name, SafeText HelpText, SafeText ItemStatus, bool Enabled, bool Offscreen,
    int[] PatternIds, int[] PropertyIds, TextProperty[] TextProperties);
public sealed record TextProperty(int Id,SafeText Text);
public sealed record Report(string Schema, string Status, string? Reason, Identity? Identity,
    NodeRecord[] Nodes, bool ExpectedPathObserved, string EventContinuity,
    bool InputAuthority, string DirtyState, string SaveCompletion, ReadCounters Counters);
public sealed record ReadCounters(int VisitedNodes,int QueuedNodes,int DeepestObserved,int TextCharacters);

public static class Observe {
    public const int MaxNodes=256, MaxDepth=12, MaxText=16384, MaxField=4096, MaxIds=128;
    // Fixed synthetic-app control names only. Unknown document/UI content is hashed,
    // never included verbatim. No caller-provided disclosure allowlist.
    static readonly HashSet<string> Names=new(StringComparer.Ordinal) {
        "Open", "Save", "Save As", "Save as", "Close", "Cancel", "OK", "No documents open",
        "Document Properties", "Properties", "Highlight", "Annotations", "File", "Home",
        "View", "Comment", "Comments", "Page", "Pages", "Total annotations"
    };
    public static string Hash(string s)=>Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(s)));
    static SafeText Sanitize(string text,string expected) {
        if(text.Length>MaxField)throw new InvalidOperationException("text_limit");
        var kind=text.Replace('\\','/').Contains(expected.Replace('\\','/'),StringComparison.OrdinalIgnoreCase)?"expected_path_present":
            Names.Contains(text)?"known_control":text.Length==0?"empty":"redacted";
        return new(kind,text.Length,Hash(text),kind=="known_control"?text:null);
    }
    public static Report Unavailable(string reason,ReadCounters? counters=null)=>new("operator.pdf-readonly-observation.v1","unavailable",reason,
        null,[],false,"not_established",false,"not_qualified","not_qualified",counters??new(0,0,0,0));
    public static Report Run(ISurface surface,Selection selection,Func<bool> expired) {
        var nodes=new List<NodeRecord>();int chars=0,deepest=0;
        var queue=new Queue<(INode node,int parent,int depth)>();
        ReadCounters Counters()=>new(nodes.Count,queue.Count,deepest,chars);
        try {
            var before=surface.CheckIdentity();queue.Enqueue((surface.Root,-1,0));
            void Check(){if(expired())throw new InvalidOperationException("observation_timeout");
                if(surface.Changed)throw new InvalidOperationException("tree_changed");}
            while(queue.TryDequeue(out var item)) {
                deepest=Math.Max(deepest,item.depth);
                Check();if(nodes.Count>=MaxNodes)throw new InvalidOperationException("node_limit");
                if(item.depth>MaxDepth)throw new InvalidOperationException("depth_limit");
                var raw=item.node.Read();Check();
                if(raw.ProcessId!=before.ProcessId)throw new InvalidOperationException("foreign_provider_process");
                var textProperties=raw.TextProperties??[];
                chars+=raw.Name.Length+raw.HelpText.Length+raw.ItemStatus.Length+textProperties.Sum(x=>x.Value.Length);
                if(chars>MaxText||raw.PatternIds.Length>MaxIds||raw.PropertyIds.Length>MaxIds||textProperties.Length>MaxIds)throw new InvalidOperationException("observation_limit");
                var index=nodes.Count;
                nodes.Add(new(index,item.parent,item.depth,raw.ControlType,
                    Sanitize(raw.Name,selection.ExpectedPdfPath),Sanitize(raw.HelpText,selection.ExpectedPdfPath),
                    Sanitize(raw.ItemStatus,selection.ExpectedPdfPath),raw.Enabled,raw.Offscreen,raw.PatternIds,raw.PropertyIds,
                    textProperties.Select(x=>new TextProperty(x.Key,Sanitize(x.Value,selection.ExpectedPdfPath))).ToArray()));
                var child=item.node.FirstChild();Check();
                while(child!=null) {
                    if(nodes.Count+queue.Count>=MaxNodes)throw new InvalidOperationException("node_limit");
                    if(item.depth>=MaxDepth)throw new InvalidOperationException("depth_limit");
                    queue.Enqueue((child,index,item.depth+1));child=child.NextSibling();Check();
                }
            }
            Check();var after=surface.CheckIdentity();Check();
            if(before!=after)throw new InvalidOperationException("identity_changed");
            var path=nodes.Any(n=>n.Name.Kind=="expected_path_present"||n.HelpText.Kind=="expected_path_present"||n.ItemStatus.Kind=="expected_path_present"||n.TextProperties.Any(x=>x.Text.Kind=="expected_path_present"));
            // Path presence is discovery only: recents can contain the same path.
            return new("operator.pdf-readonly-observation.v1","observed",null,after,nodes.ToArray(),path,
                "bounded_notifications_only_not_lifetime_proof",false,"not_qualified","not_qualified",Counters());
        } catch(IdentityRefusal e){return Unavailable(e.Message,Counters());}
        catch(InvalidOperationException e) when(KnownReasons.Contains(e.Message)) {return Unavailable(e.Message,Counters());}
        catch {return Unavailable("observation_failed",Counters());} // No exception text/UI content leakage.
    }
    static readonly HashSet<string> KnownReasons=["text_limit","node_limit","depth_limit","observation_limit","foreign_provider_process",
        "observation_timeout","tree_changed","identity_changed"];
}
