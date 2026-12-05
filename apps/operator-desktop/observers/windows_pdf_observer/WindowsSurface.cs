using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Windows.Automation;

namespace PdfObserver;

// Read-only OS boundary. No input, UIA pattern invocation, file write, capture,
// desktop-root lookup, app launch or foreign-process enumeration.
sealed class WindowsIdentityOs:IRootIdentityOs {
    [DllImport("user32.dll")] static extern bool IsWindow(nint hwnd);
    [DllImport("user32.dll")] static extern nint GetAncestor(nint hwnd,uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hwnd,out uint pid);
    public RootOwner ReadOwner(nint root){
        if(!IsWindow(root))return new(false,false,0,0);
        var isRoot=GetAncestor(root,2)==root;var thread=GetWindowThreadProcessId(root,out uint pid);
        return new(true,isRoot,checked((int)pid),thread);
    }
    public IRetainedProcess Retain(int pid)=>new RetainedProcess(pid);
    sealed class RetainedProcess:IRetainedProcess {
        readonly Process process;
        public RetainedProcess(int pid){process=Process.GetProcessById(pid);try{_=process.Handle;}catch{process.Dispose();throw;}}
        public ProcessIdentity Read(){
            if(process.HasExited)return new(true,"","");
            return new(false,process.MainModule?.FileName??"",process.StartTime.ToUniversalTime().Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }
        public string HashExecutable(string path){using var stream=File.OpenRead(path);return Convert.ToHexStringLower(SHA256.HashData(stream));}
        public void Dispose()=>process.Dispose();
    }
}
public sealed class WindowsSurface : ISurface {
    readonly RootIdentity identity;
    readonly AutomationElement element;
    readonly StructureChangedEventHandler structure; readonly AutomationPropertyChangedEventHandler property;
    bool structureAdded,propertyAdded; volatile bool changed;
    public bool Changed=>changed;
    public INode Root=>new WindowsNode(element,identity.Initial.ProcessId);
    public static WindowsSurface Open(Selection selected)=>RootIdentity.Start(selected,new WindowsIdentityOs(),identity=>new WindowsSurface(identity));
    WindowsSurface(RootIdentity verified) {
        identity=verified;
        structure=(_,_)=>changed=true;property=(_,_)=>changed=true;
        try {
            element=AutomationElement.FromHandle(identity.Handle)??throw new InvalidOperationException();
            if(element.Current.ProcessId!=identity.Initial.ProcessId)throw new IdentityRefusal("root_owner_changed");
            Automation.AddStructureChangedEventHandler(element,TreeScope.Subtree,structure);structureAdded=true;
            Automation.AddAutomationPropertyChangedEventHandler(element,TreeScope.Subtree,property,
                AutomationElement.NameProperty,AutomationElement.HelpTextProperty,AutomationElement.ItemStatusProperty,
                AutomationElement.IsEnabledProperty,AutomationElement.IsOffscreenProperty);propertyAdded=true;
        } catch {Dispose();throw;}
    }
    public Identity CheckIdentity()=>identity.Check();
    public void Dispose() {
        try {if(propertyAdded)Automation.RemoveAutomationPropertyChangedEventHandler(element,property);}
        finally {try {if(structureAdded)Automation.RemoveStructureChangedEventHandler(element,structure);}finally {identity.Dispose();}}
    }
    sealed class WindowsNode(AutomationElement element,int expectedPid):INode {
        public RawNode Read() {
            var p=element.Current;
            if(p.ProcessId!=expectedPid)throw new InvalidOperationException("foreign_provider_process");
            var supported=element.GetSupportedProperties();
            if(supported.Length>Observe.MaxIds)throw new InvalidOperationException("observation_limit");
            var texts=new List<KeyValuePair<int,string>>();int chars=0;
            foreach(var property in supported) {
                // Only query properties actually advertised by this node. Unknown
                // string properties (including a real Description if exposed) are
                // sanitized by the core, not guessed from CUA labels.
                if(element.GetCurrentPropertyValue(property,true) is string value) {
                    chars+=value.Length;
                    if(value.Length>Observe.MaxField||chars>Observe.MaxText)throw new InvalidOperationException("observation_limit");
                    texts.Add(new(property.Id,value));
                }
            }
            return new(p.ProcessId,p.ControlType.Id,p.Name??"",p.HelpText??"",p.ItemStatus??"",p.IsEnabled,p.IsOffscreen,
                element.GetSupportedPatterns().Select(x=>x.Id).ToArray(),supported.Select(x=>x.Id).ToArray(),texts.ToArray());
        }
        public INode? FirstChild(){var e=TreeWalker.RawViewWalker.GetFirstChild(element);return e==null?null:new WindowsNode(e,expectedPid);}
        public INode? NextSibling(){var e=TreeWalker.RawViewWalker.GetNextSibling(element);return e==null?null:new WindowsNode(e,expectedPid);}
    }
}
