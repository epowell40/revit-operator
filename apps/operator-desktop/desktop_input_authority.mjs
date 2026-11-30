import net from 'node:net';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {scopedKeys} from './task_input_scope.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';

const inputActions=new Set(['move','click','double_click','scroll','type','keypress','drag','wait']);
// Fixed application transitions owned by the canonical PDF host operation.
// They are not additional ordinary actor shortcuts or serialized permits.
const pdfTransitions=Object.freeze({
 save_as:{phase:'pdf_save',keys:['CTRL','SHIFT','S']},
 close_document:{phase:'pdf_readback',keys:['CTRL','W']},
 open_document:{phase:'pdf_readback',keys:['CTRL','O']}
});
const bindingKey=b=>{
 if(!b||!['assignment_id','session_id','run_id'].every(k=>typeof b[k]==='string'&&b[k])||!Number.isSafeInteger(b.generation)||b.generation<1)
  throw Error('desktop_input_scope_binding_required');
 return JSON.stringify([b.assignment_id,b.session_id,b.run_id,b.generation]);
};
const secretMatches=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));

/** Process-local trusted-host enrollment; deliberately no HTTP/model enrollment
 * route. A host policy receives the real emitter's observations. Application
 * adapters are optional stronger capabilities, not the general desktop path.
 * This gate is NOT a substitute for canonical admission or an OS observer. */
export function createDesktopInputAuthority({getCurrentBinding=()=>null}={}) {
 let current=null;
 const hostContext=new AsyncLocalStorage();
 const keyContext=new AsyncLocalStorage();
 const liveLeases=new Set();
 const revoke=()=>{current=null;for(const lease of liveLeases)lease.revoke();};
 return Object.freeze({
  enroll(binding,adapter,{revision,expires_at}={}) {
   const key=bindingKey(binding);
   if(bindingKey(getCurrentBinding())!==key)throw Error('desktop_input_scope_binding_changed');
   if(!adapter||!['assertControl','authorizeInput','captureScoped'].every(k=>typeof adapter[k]==='function'))
    throw Error('desktop_input_scope_observer_required');
   if(!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(expires_at)||expires_at<=Date.now())throw Error('desktop_input_scope_lifetime_required');
   revoke();const enrollment={key,binding:structuredClone(binding),adapter,enrollment:randomUUID(),revision,expires_at};current=enrollment;
   return Object.freeze({revoke(){if(current===enrollment)revoke();}});
  },
  revoke,
  hasEnrollment(){return current!==null;},
  hostCapability(binding,name,methods=[]){
   try{return this.readiness(binding).available&&typeof current.adapter[name]==='object'&&current.adapter[name]!==null
     &&methods.every(method=>typeof current.adapter[name][method]==='function');}
   catch{return false;}
  },
  async withHostAdapter(binding,name,fn){
   this.assertReady(binding);const enrollment=current;
   if(enrollment.hostOperation)throw Error('desktop_input_host_operation_busy');
   const adapter=enrollment.adapter[name];
   if(!adapter)throw Error('desktop_input_host_adapter_unavailable');
   const context={guard:async()=>{throw Error('desktop_input_host_operation_not_admitted');},phase:null,guardRevision:0,transition:null};
   const assertHost=()=>{
    if(current!==enrollment||enrollment.hostOperation!==context||hostContext.getStore()!==context
      ||enrollment.expires_at<=Date.now()||bindingKey(getCurrentBinding())!==enrollment.key)
      throw Error('desktop_input_host_operation_revoked');
   };
   enrollment.hostOperation=context;
   try{return await hostContext.run(context,()=>fn(adapter,{revision:enrollment.revision,
     setGuard(guard,{phase=null}={}){
      assertHost();if(typeof guard!=='function'||phase!==null&&!['pdf_save','pdf_readback'].includes(phase))throw Error('desktop_input_host_guard_required');
      context.guard=guard;context.phase=phase;context.guardRevision++;
     },
     async keyTransition(transition,dispatch){
      assertHost();const spec=Object.hasOwn(pdfTransitions,transition)?pdfTransitions[transition]:null;
      if(name!=='pdfPersistence'||!spec||spec.phase!==context.phase||typeof dispatch!=='function')
       throw Error('desktop_input_host_transition_not_admitted');
      if(context.transition)throw Error('desktop_input_host_transition_busy');
      const permit={context,transition,phase:context.phase,revision:context.guardRevision,active:true,used:false,
       args:['-Action','keypress','-KeysJsonBase64',Buffer.from(JSON.stringify(spec.keys)).toString('base64')]};
      context.transition=permit;
      try{
       await enrollment.adapter.assertControl(structuredClone(binding));assertHost();await context.guard();assertHost();
       return await keyContext.run(permit,()=>dispatch([...permit.args]));
      }finally{permit.active=false;if(context.transition===permit)context.transition=null;}
     }}));}
   finally{if(enrollment.hostOperation===context)delete enrollment.hostOperation;}
  },
  readiness(binding) {
   try {const available=!!current&&current.key===bindingKey(binding)&&bindingKey(getCurrentBinding())===current.key&&current.expires_at>Date.now();
    return {available,reason:available?null:'trusted_scope_observer_not_enrolled',...(available?{mode:current.adapter.mode??'scoped',capture:current.adapter.captureMode??'scoped'}:{})};}
   catch{return {available:false,reason:'trusted_scope_observer_not_enrolled'};}
  },
  assertReady(binding) {
   const key=bindingKey(binding);
   if(!current||current.key!==key||bindingKey(getCurrentBinding())!==key||current.expires_at<=Date.now())throw Error('desktop_input_scope_enrollment_required: a supported trusted window/capture observer must be enrolled before computer use; raw fallback is unavailable');
  },
  async run(args,binding,execute) {
   const key=bindingKey(binding),enrollment=current;
   if(!enrollment||enrollment.key!==key)throw Error('desktop_input_scope_enrollment_required');
   // Authenticate the in-process caller once. Pipe connection callbacks are
   // fresh async resources; they retain this admitted context, not a caller's
   // AsyncLocalStorage value. Every segment still checks revocation/control.
   const operationContext=hostContext.getStore();
   if(enrollment.hostOperation&&operationContext!==enrollment.hostOperation)throw Error('desktop_input_host_operation_busy');
   if(!Array.isArray(args)||args.filter(a=>a==='-Action').length!==1)throw Error('desktop_input_scope_action_invalid');
   const action=args[args.indexOf('-Action')+1];
   args=[...args];
   const transitionPermit=keyContext.getStore();
   const assertTransition=()=>{
    if(!transitionPermit)return;
    if(!transitionPermit.active||transitionPermit.context!==operationContext||enrollment.hostOperation!==operationContext
      ||operationContext.transition!==transitionPermit||operationContext.guardRevision!==transitionPermit.revision
      ||operationContext.phase!==transitionPermit.phase)throw Error('desktop_input_host_transition_revoked');
   };
   if(transitionPermit){
    assertTransition();
    if(transitionPermit.used||JSON.stringify(args)!==JSON.stringify(transitionPermit.args))throw Error('desktop_input_host_transition_mismatch');
    transitionPermit.used=true;
   }else if(action==='keypress') {
    const index=args.indexOf('-KeysJsonBase64');
    if(index<0||args.filter(a=>a==='-KeysJsonBase64').length!==1)throw Error('desktop_input_scope_keys_required');
    const keys=(enrollment.adapter.normalizeKeys??scopedKeys)(JSON.parse(Buffer.from(args[index+1],'base64').toString('utf8')));
    args[index+1]=Buffer.from(JSON.stringify(keys)).toString('base64');
   }
   const assertCurrent=async()=>{
    assertTransition();
    if(current!==enrollment||enrollment.expires_at<=Date.now()||bindingKey(getCurrentBinding())!==key)throw Error('desktop_input_scope_revoked');
    await enrollment.adapter.assertControl(structuredClone(binding));
    if(enrollment.hostOperation){
     if(operationContext!==enrollment.hostOperation)throw Error('desktop_input_host_operation_busy');
     await enrollment.hostOperation.guard();
    }
    if(current!==enrollment||enrollment.expires_at<=Date.now()||bindingKey(getCurrentBinding())!==key)throw Error('desktop_input_scope_revoked');
    assertTransition();
   };
   await assertCurrent();
   const desktopCapture=action==='screenshot'&&enrollment.adapter.captureMode==='authenticated_desktop';
   if(action==='screenshot'&&!desktopCapture) {
    // Strict scopes never fall back to full-desktop capture.
    const capture=await enrollment.adapter.captureScoped(structuredClone(binding));
    await assertCurrent();return capture;
   }
   if(!inputActions.has(action)&&!desktopCapture)throw Error('desktop_input_scope_action_unsupported');
   const id=randomUUID(),secret=randomBytes(32).toString('hex');
   const pipeName=`operator-input-scope-${id}`,pipePath=`\\\\.\\pipe\\${pipeName}`;
   const sockets=new Set();let revoked=false,lastSequence=0;
   const server=net.createServer(socket=>{
    sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    let buffer='',chain=Promise.resolve();
    socket.on('data',data=>{
     buffer+=data.toString('utf8');if(buffer.length>32768){socket.destroy();return;}
     let end;
     while((end=buffer.indexOf('\n'))!==-1) {
      const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
      chain=chain.then(async()=>{
       let request;try{request=JSON.parse(line);}catch{socket.destroy();return;}
       try {
        if(revoked||request.lease_id!==id||!secretMatches(request.secret,secret)||request.action!==action
          ||bindingKey(request.binding)!==key||request.scope_revision!==enrollment.revision
          ||!Number.isSafeInteger(request.sequence)||request.sequence!==lastSequence+1)throw Error('invalid_lease');
        lastSequence=request.sequence;
        await assertCurrent();
        const decision=await enrollment.adapter.authorizeInput({binding:structuredClone(binding),action,args:[...args],
          lease_id:id,enrollment_id:enrollment.enrollment,observation:request.observation,
          ...(transitionPermit?{host_transition:{capability:'pdfPersistence',phase:transitionPermit.phase,transition:transitionPermit.transition}}:{})});
        await assertCurrent();
        if(decision!==true)throw Error('target_denied');
        socket.write(JSON.stringify({lease_id:id,sequence:request.sequence,scope_revision:enrollment.revision,allowed:true})+'\n');
       }catch{socket.write(JSON.stringify({lease_id:id,sequence:request?.sequence,scope_revision:enrollment.revision,allowed:false})+'\n');}
      }).catch(()=>socket.destroy());
     }
    });
   });
   const lease={revoke(){revoked=true;for(const socket of sockets)socket.destroy();}};
   liveLeases.add(lease);
   try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(pipePath,resolve);});
    await assertCurrent();
    const result=await execute({OPERATOR_INPUT_SCOPE_PIPE:pipeName,OPERATOR_INPUT_SCOPE_LEASE:id,OPERATOR_INPUT_SCOPE_SECRET:secret,
      OPERATOR_INPUT_SCOPE_BINDING:Buffer.from(JSON.stringify(binding)).toString('base64'),OPERATOR_INPUT_SCOPE_REVISION:String(enrollment.revision)},args);
    if(desktopCapture)await assertCurrent();return result;
   }finally{
    lease.revoke();liveLeases.delete(lease);await new Promise(resolve=>server.close(()=>resolve()));
   }
  }
 });
}
