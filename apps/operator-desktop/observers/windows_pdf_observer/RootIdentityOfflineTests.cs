namespace PdfObserver;

public static class RootIdentityOfflineTests {
    sealed class FakeProcess:IRetainedProcess {
        public int Reads,Hashes,Closed;public bool MetadataFailure,HashFailure,Exited,ChangedStart;
        public string Path="C:/Synthetic/editor.exe",Hash=new('a',64);
        public ProcessIdentity Read(){Reads++;if(MetadataFailure)throw new Exception("sensitive OS error");return new(Exited,Path,ChangedStart&&Reads>1?"124":"123");}
        public string HashExecutable(string verifiedPath){Hashes++;if(HashFailure)throw new Exception("sensitive file error");return Hash;}
        public void Dispose()=>Closed++;
    }
    sealed class FakeOs:IRootIdentityOs {
        public readonly Dictionary<int,FakeProcess> Processes=new(){[7]=new(),[8]=new()};
        public readonly List<int> Retained=[];public int RootReads;public bool Invalid,Inaccessible,ChangePid,ChangeThread;
        public RootOwner ReadOwner(nint root){RootReads++;return new(!Invalid,!Invalid,ChangePid&&RootReads>1?8:7,ChangeThread&&RootReads>1?2u:1u);}
        public IRetainedProcess Retain(int pid){Retained.Add(pid);if(Inaccessible)throw new Exception("access denied");return Processes[pid];}
    }
    static readonly Selection Selection=new("A",null,"C:/Synthetic/editor.exe",new string('a',64),"C:/Synthetic/source.pdf",new string('b',64));
    public static int Run(){
        int count=0;
        void Require(bool value){if(!value)throw new Exception("root identity assertion failed");}
        void Test(string name,Action test){test();Console.WriteLine("ok root "+(++count)+" - "+name);}
        void Denied(FakeOs os,string reason,Selection? selected=null){int uiaCalls=0;try{RootIdentity.Start(selected??Selection,os,id=>{uiaCalls++;id.Dispose();return true;});throw new Exception("unexpected success");}
            catch(IdentityRefusal e){Require(e.Message==reason&&uiaCalls==0);}}
        Test("two matching app processes select only explicit root owner",()=>{var os=new FakeOs();using var id=RootIdentity.Start(Selection,os,x=>x);Require(id.Initial.ProcessId==7&&id.Initial.OwnerResolution=="resolved_at_reader_start"&&os.Retained.SequenceEqual(new[]{7})&&os.Processes[8].Reads==0&&os.RootReads>=3);});
        Test("expected PID is preserved as extra check",()=>{using var id=RootIdentity.Start(Selection with{ProcessId=7},new FakeOs(),x=>x);Require(id.Initial.OwnerResolution=="expected_pid_verified");});
        Test("foreign expected PID refuses before process/UIA",()=>{var os=new FakeOs();Denied(os,"expected_pid_mismatch",Selection with{ProcessId=8});Require(os.Retained.Count==0);});
        Test("invalid root refuses before process/UIA",()=>{var os=new FakeOs{Invalid=true};Denied(os,"invalid_root");Require(os.Retained.Count==0);});
        Test("retention failure classified before UIA",()=>Denied(new(){Inaccessible=true},"owner_process_unavailable"));
        Test("foreign executable path refuses without hashing it",()=>{var os=new FakeOs();os.Processes[7].Path="C:/Other/app.exe";Denied(os,"executable_path_mismatch");Require(os.Processes[7].Hashes==0&&os.Processes[7].Closed==1);});
        Test("ordinary case and slash spelling is normalized",()=>{var os=new FakeOs();os.Processes[7].Path="c:\\Synthetic\\editor.exe";using var id=RootIdentity.Start(Selection,os,x=>x);Require(id.Initial.ProcessId==7);});
        Test("inaccessible metadata classified without raw error",()=>{var os=new FakeOs();os.Processes[7].MetadataFailure=true;Denied(os,"owner_metadata_unavailable");Require(os.Processes[7].Closed==1);});
        Test("unreadable hash refuses before UIA",()=>{var os=new FakeOs();os.Processes[7].HashFailure=true;Denied(os,"executable_hash_unavailable");});
        Test("hash mismatch refuses before UIA",()=>{var os=new FakeOs();os.Processes[7].Hash=new string('b',64);Denied(os,"executable_hash_mismatch");});
        Test("process exit refuses before UIA",()=>{var os=new FakeOs();os.Processes[7].Exited=true;Denied(os,"owner_process_exited");});
        Test("changed root owner refuses and releases retained process",()=>{var os=new FakeOs{ChangePid=true};Denied(os,"root_owner_changed");Require(os.Processes[7].Closed==1&&os.Processes[8].Reads==0);});
        Test("changed root thread refuses before UIA",()=>Denied(new(){ChangeThread=true},"root_owner_changed"));
        Test("changed retained start identity refuses before UIA",()=>{var os=new FakeOs();os.Processes[7].ChangedStart=true;Denied(os,"process_identity_changed");});
        Test("UIA startup failure releases retained process once",()=>{var os=new FakeOs();try{RootIdentity.Start<bool>(Selection,os,id=>throw new Exception("fake UIA failed"));}catch(Exception e) when(e.Message=="fake UIA failed"){}Require(os.Processes[7].Closed==1);});
        Test("later root reuse refuses ongoing snapshot",()=>{var os=new FakeOs();using var id=RootIdentity.Start(Selection,os,x=>x);os.ChangePid=true;try{id.Check();throw new Exception("expected refusal");}catch(IdentityRefusal e){Require(e.Message=="root_owner_changed");}});
        return count;
    }
}
