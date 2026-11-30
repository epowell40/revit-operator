using System.IO;

namespace PdfObserver;

// Observer-startup identity only. Not a generic selector or input authority.
public sealed record RootOwner(bool Exists,bool IsRoot,int ProcessId,uint ThreadId);
public sealed record ProcessIdentity(bool Exited,string Path,string StartedTicks);
public interface IRetainedProcess:IDisposable { ProcessIdentity Read(); string HashExecutable(string verifiedPath); }
public interface IRootIdentityOs { RootOwner ReadOwner(nint root); IRetainedProcess Retain(int pid); }
public sealed class IdentityRefusal(string reason):Exception(reason) {
    public static readonly HashSet<string> Reasons=["invalid_root","root_owner_unavailable","expected_pid_mismatch",
        "owner_process_unavailable","owner_metadata_unavailable","executable_path_mismatch","executable_hash_unavailable",
        "executable_hash_mismatch","owner_process_exited","root_owner_changed","process_identity_changed"];
}
public sealed class RootIdentity:IDisposable {
    readonly Selection selection;readonly IRootIdentityOs os;readonly IRetainedProcess process;
    readonly RootOwner owner;readonly string started;bool disposed;
    public nint Handle {get;}
    public Identity Initial {get;}
    RootIdentity(Selection selected,IRootIdentityOs api,nint root,RootOwner initial,IRetainedProcess retained,ProcessIdentity info){
        selection=selected;os=api;Handle=root;owner=initial;process=retained;started=info.StartedTicks;
        Initial=new(owner.ProcessId,started,selected.RootHandle,selected.ExecutableSha256,
            selected.ProcessId.HasValue?"expected_pid_verified":"resolved_at_reader_start");
    }
    static RootOwner Owner(IRootIdentityOs os,nint root){
        RootOwner value;try{value=os.ReadOwner(root);}catch{throw new IdentityRefusal("root_owner_unavailable");}
        if(!value.Exists||!value.IsRoot)throw new IdentityRefusal("invalid_root");
        if(value.ProcessId<=0||value.ThreadId==0)throw new IdentityRefusal("root_owner_unavailable");
        return value;
    }
    static ProcessIdentity Inspect(IRetainedProcess process,Selection selection){
        ProcessIdentity info;try{info=process.Read();}catch{throw new IdentityRefusal("owner_metadata_unavailable");}
        if(info.Exited)throw new IdentityRefusal("owner_process_exited");
        if(string.IsNullOrWhiteSpace(info.Path)||!System.Text.RegularExpressions.Regex.IsMatch(info.StartedTicks,"^[1-9][0-9]{0,19}$"))throw new IdentityRefusal("owner_metadata_unavailable");
        bool matches;try{matches=string.Equals(Path.GetFullPath(info.Path),Path.GetFullPath(selection.ExecutablePath),StringComparison.OrdinalIgnoreCase);}catch{throw new IdentityRefusal("owner_metadata_unavailable");}
        if(!matches)throw new IdentityRefusal("executable_path_mismatch");
        string hash;try{hash=process.HashExecutable(info.Path);}catch{throw new IdentityRefusal("executable_hash_unavailable");}
        if(hash!=selection.ExecutableSha256)throw new IdentityRefusal("executable_hash_mismatch");
        return info;
    }
    static RootIdentity Open(Selection selection,IRootIdentityOs os){
        nint root;try{root=(nint)Convert.ToInt64(selection.RootHandle,16);}catch{throw new IdentityRefusal("invalid_root");}
        if(root==0)throw new IdentityRefusal("invalid_root");
        var owner=Owner(os,root);
        if(selection.ProcessId.HasValue&&selection.ProcessId.Value!=owner.ProcessId)throw new IdentityRefusal("expected_pid_mismatch");
        IRetainedProcess process;try{process=os.Retain(owner.ProcessId);}catch{throw new IdentityRefusal("owner_process_unavailable");}
        try {
            var info=Inspect(process,selection);
            var identity=new RootIdentity(selection,os,root,owner,process,info);
            identity.Check(); // Repeat root association and retained process identity before UIA.
            return identity;
        }catch{process.Dispose();throw;}
    }
    // The real WindowsSurface factory and fake-OS tests share this ordering gate.
    public static T Start<T>(Selection selection,IRootIdentityOs os,Func<RootIdentity,T> openUia){
        var identity=Open(selection,os);
        try{return openUia(identity);}catch{identity.Dispose();throw;}
    }
    public Identity Check(){
        if(disposed)throw new IdentityRefusal("owner_process_unavailable");
        if(Owner(os,Handle)!=owner)throw new IdentityRefusal("root_owner_changed");
        if(Inspect(process,selection).StartedTicks!=started)throw new IdentityRefusal("process_identity_changed");
        if(Owner(os,Handle)!=owner)throw new IdentityRefusal("root_owner_changed");
        return Initial;
    }
    public void Dispose(){if(disposed)return;disposed=true;process.Dispose();}
}
