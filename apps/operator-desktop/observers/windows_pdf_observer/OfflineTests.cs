namespace PdfObserver;

public static class OfflineTests {
    sealed class Node:INode {
        public string Name="Save";public int Pid=7;public bool Fail;public Node? Child,Next;
        public int[] Patterns=[10000];public int[] Properties=[30005];public Action? OnRead;
        public KeyValuePair<int,string>[] TextProperties=[];
        public RawNode Read(){OnRead?.Invoke();if(Fail)throw new Exception("private UI text must not escape");return new(Pid,50000,Name,"","",true,false,Patterns,Properties,TextProperties);}
        public INode? FirstChild()=>Child;public INode? NextSibling()=>Next;
    }
    sealed class Surface:ISurface {
        public Node Node=new(); public bool Changed {get;set;} public bool IdentityChanges;int calls;
        public INode Root=>Node;
        public Identity CheckIdentity()=>new(7,(IdentityChanges?++calls:1).ToString(),"A",new string('a',64));
        public void Dispose(){}
    }
    static readonly Selection Selection=new("A",7,"C:/synthetic/editor.exe",new string('a',64),"C:/synthetic/source.pdf",new string('b',64));
    public static int Run() {
        int count=0;
        void Test(string name,Action action){action();Console.WriteLine("ok "+(++count)+" - "+name);}
        void Require(bool value){if(!value)throw new Exception("offline assertion failed");}
        void Denied(Surface s,string why){var r=Observe.Run(s,Selection,()=>false);Require(r.Status=="unavailable"&&r.Reason==why&&r.Nodes.Length==0&&r.Identity==null);}
        Test("observed capabilities never grant input or persistence",()=>{var r=Observe.Run(new Surface(),Selection,()=>false);Require(r.Status=="observed"&&!r.InputAuthority&&r.DirtyState=="not_qualified"&&r.SaveCompletion=="not_qualified"&&r.Nodes[0].PatternIds[0]==10000);});
        Test("unknown document text is hashed not retained",()=>{var s=new Surface();s.Node.Name="Unrelated private document";var r=Observe.Run(s,Selection,()=>false);Require(r.Nodes[0].Name.Value==null&&r.Nodes[0].Name.Kind=="redacted");});
        Test("path appearance is discovery not open-document proof",()=>{var s=new Surface();s.Node.Name="recent: "+Selection.ExpectedPdfPath;var r=Observe.Run(s,Selection,()=>false);Require(r.ExpectedPathObserved&&r.Nodes[0].Name.Value==null&&r.DirtyState=="not_qualified");});
        Test("foreign provider returns no partial snapshot",()=>{var s=new Surface();s.Node.Child=new(){Pid=8};Denied(s,"foreign_provider_process");});
        Test("provider exceptions do not leak exception text",()=>{var s=new Surface();s.Node.Fail=true;Denied(s,"observation_failed");});
        Test("deadline returns no stale nodes",()=>{var s=new Surface();var r=Observe.Run(s,Selection,()=>true);Require(r.Status=="unavailable"&&r.Nodes.Length==0);});
        Test("notifications invalidate snapshot",()=>{var s=new Surface();s.Node.OnRead=()=>s.Changed=true;Denied(s,"tree_changed");});
        Test("identity change invalidates snapshot",()=>Denied(new(){IdentityChanges=true},"identity_changed"));
        Test("depth bound",()=>{var s=new Surface();var n=s.Node;for(int i=0;i<13;i++){n.Child=new();n=n.Child;}Denied(s,"depth_limit");});
        Test("node bound",()=>{var s=new Surface();s.Node.Child=new();var n=s.Node.Child;for(int i=0;i<256;i++){n.Next=new();n=n.Next;}Denied(s,"node_limit");});
        Test("text field bound",()=>{var s=new Surface();s.Node.Name=new string('x',4097);Denied(s,"text_limit");});
        Test("aggregate text bound",()=>{var s=new Surface();s.Node.Name=new string('x',4096);var n=s.Node;for(int i=0;i<4;i++){n.Child=new(){Name=new string('y',4096)};n=n.Child;}Denied(s,"observation_limit");});
        Test("capability count bound",()=>{var s=new Surface();s.Node.Patterns=new int[129];Denied(s,"observation_limit");});
        Test("advertised text properties sanitized including actual path match",()=>{var s=new Surface();s.Node.TextProperties=[new(30159,"C:\\synthetic\\source.pdf"),new(30045,"private arbitrary value")];var r=Observe.Run(s,Selection,()=>false);Require(r.ExpectedPathObserved&&r.Nodes[0].TextProperties.All(x=>x.Text.Value==null));});
        Test("property text participates in total limit",()=>{var s=new Surface();s.Node.TextProperties=Enumerable.Range(0,5).Select(i=>new KeyValuePair<int,string>(30000+i,new string('x',4096))).ToArray();Denied(s,"observation_limit");});
        Test("bounded failure retains only useful counters, not partial content",()=>{var s=new Surface();var n=s.Node;for(int i=0;i<13;i++){n.Child=new();n=n.Child;}var r=Observe.Run(s,Selection,()=>false);Require(r.Status=="unavailable"&&r.Reason=="depth_limit"&&r.Nodes.Length==0&&r.Counters.VisitedNodes==13&&r.Counters.DeepestObserved==12);});
        count+=RootIdentityOfflineTests.Run();
        Console.WriteLine($"passed={count}; OS calls=0; input=0");return 0;
    }
}
