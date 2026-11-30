// Strict host-only scope contract; desktopKeys is also used by the production
// general-desktop dispatcher. The strict adapter's lifetime claims are separate.
// A trusted adapter must obtain real root/child/focus/document identities and
// repeat the comparison at OS dispatch (per token for text, per segment for a
// drag). Caller JSON, titles, PIDs alone and minimized state grant no authority.
const deny=reason=>{throw Error(`task_input_scope_${reason}`);};
const fields=['root_handle','process_id','process_epoch','window_epoch','document_id'];
const handleKey=h=>typeof h==='string'&&/^0x[0-9a-f]{1,16}$/i.test(h)&&BigInt(h)>0n?BigInt(h).toString(16):null;
const identity=w=>w&&handleKey(w.root_handle)!==null
 &&Number.isSafeInteger(w.process_id)&&w.process_id>0
 &&['process_epoch','window_epoch','document_id'].every(k=>typeof w[k]==='string'&&w[k].length>0);
const sameWindow=(a,b)=>identity(a)&&identity(b)&&fields.every(k=>k==='root_handle'?handleKey(a[k])===handleKey(b[k]):a[k]===b[k]);
const sameBinding=(a,b)=>a&&b&&['assignment_id','session_id','run_id','generation'].every(k=>a[k]===b[k]);
const pointerActions=new Set(['click','double_click','move','scroll','drag']);
const allowedActions=new Set([...pointerActions,'type','keypress','switch_window']);
const keyAliases={CONTROL:'CTRL',RETURN:'ENTER',ESCAPE:'ESC',DEL:'DELETE',PGUP:'PAGEUP',PGDN:'PAGEDOWN',
 WINDOWS:'WIN',META:'WIN',SUPER:'WIN',PRINT:'PRINTSCREEN',PRTSC:'PRINTSCREEN',PRTSCN:'PRINTSCREEN',SNAPSHOT:'PRINTSCREEN'};
const namedKeys=new Set(['ENTER','TAB','ESC','BACKSPACE','DELETE','INSERT','HOME','END','PAGEUP','PAGEDOWN','UP','DOWN','LEFT','RIGHT','SPACE',
 'PRINTSCREEN',...Array.from({length:12},(_,i)=>`F${i+1}`)]);
export function desktopKeys(value) {
 if(!Array.isArray(value)||!value.length||value.some(k=>typeof k!=='string'))deny('invalid_keys');
 const keys=value.map(k=>keyAliases[k.toUpperCase()]??k.toUpperCase());
 if(keys.length===1&&keys[0]==='WIN')return keys;
 const modifiers=keys.filter(k=>['CTRL','ALT','SHIFT','WIN'].includes(k));
 const bases=keys.filter(k=>!['CTRL','ALT','SHIFT','WIN'].includes(k));
 // Match the actual Windows mapper aliases/grammar.
 // Never accept opaque SendKeys strings or ambiguous multi-key sequences.
 if(new Set(modifiers).size!==modifiers.length||bases.length!==1
   ||(!namedKeys.has(bases[0])&&!/^[A-Z0-9]$/.test(bases[0])))deny('invalid_keys');
 return keys;
}
export function scopedKeys(value) {
 const keys=desktopKeys(value),modifiers=keys.filter(k=>['CTRL','ALT','SHIFT'].includes(k)),bases=keys.filter(k=>!modifiers.includes(k));
 if(keys.includes('WIN')||keys.includes('PRINTSCREEN')||modifiers.includes('ALT')||modifiers.includes('CTRL')&&(!['A','C','V','X','Y','Z'].includes(bases[0])||modifiers.includes('SHIFT'))
   ||/^F\d+$/.test(bases[0]))deny('unscoped_switch');
 return keys;
}

export function createTaskInputScope(scopeValue,host) {
 const scope=structuredClone(scopeValue),captures=new WeakMap();let busy=false,latestToken=null;
 if(!scope.binding||!['assignment_id','session_id','run_id'].every(k=>typeof scope.binding[k]==='string'&&scope.binding[k])
   ||!Number.isSafeInteger(scope.binding.generation)||scope.binding.generation<1
   ||!Number.isSafeInteger(scope.revision)||scope.revision<1||!Array.isArray(scope.windows)||!scope.windows.length
   ||!scope.windows.every(w=>identity(w)&&['raw','semantic_only'].includes(w.input_mode))||!Array.isArray(scope.protected_windows)||!scope.protected_windows.every(identity)
   ||new Set(scope.windows.map(w=>handleKey(w.root_handle))).size!==scope.windows.length)deny('invalid');
 const protectedWindow=w=>scope.protected_windows.some(p=>handleKey(p.root_handle)===handleKey(w?.root_handle));
 if(scope.windows.some(protectedWindow))deny('protected');
 const assertContext=o=>{
  if(!o||!sameBinding(o.binding,scope.binding)||o.scope_revision!==scope.revision)deny('binding_changed');
  if(typeof o.layout_id!=='string'||!o.layout_id)deny('layout_unknown');
 };
 return Object.freeze({
  async capture() {
   if(busy)deny('dispatch_pending');
   await host.assertCurrentControl(structuredClone(scope.binding));
   // captureScoped must refuse unscoped/occluded surfaces rather than leaking
   // protected pixels or claiming an occlusion-proof preview is foreground.
   const observed=await host.captureScoped(structuredClone(scope));assertContext(observed);
   if(!observed.capture_id||observed.scope_complete!==true||!Array.isArray(observed.windows)
     ||!observed.windows.length||observed.windows.some(w=>protectedWindow(w)||!scope.windows.some(a=>sameWindow(a,w))))deny('capture_unscoped');
   const token=Object.freeze({capture_id:observed.capture_id});
   captures.set(token,structuredClone(observed));
   latestToken=token;
   return {token,image:observed.image};
  },
  async dispatch(actionValue,token,targetHandle) {
   if(busy)deny('dispatch_pending');
   const capture=captures.get(token);if(!capture||token!==latestToken)deny('capture_required');
   const action=structuredClone(actionValue);
   if(!action||!allowedActions.has(action.type))deny('unsupported_action');
   // General window/tab cycling has no deterministic scoped destination.
   // Transitions use the explicit switch_window adapter instead.
   const target=scope.windows.find(w=>handleKey(w.root_handle)===handleKey(targetHandle));
   if(!target||protectedWindow(target))deny('target_not_allowed');
   // Outbound-application targets can be scoped to semantic adapters only.
   // Otherwise a raw coordinate click could bypass the delivery obligation.
   if(target.input_mode==='semantic_only'&&action.type!=='switch_window')deny('semantic_adapter_required');
   if(action.type==='keypress')action.keys=scopedKeys(action.keys);
   if(!capture.windows.some(w=>sameWindow(w,target)))deny('target_not_observed');
   busy=true;
   try {
    await host.assertCurrentControl(structuredClone(scope.binding));
    const current=await host.observeInputTarget(action,structuredClone(target));assertContext(current);
    if(current.layout_id!==capture.layout_id||current.capture_id!==capture.capture_id)deny('capture_stale');
    if(protectedWindow(current.target)||!sameWindow(current.target,target))deny('target_changed');
    if(pointerActions.has(action.type)) {
     if(!Array.isArray(current.hit_chain)||!current.hit_chain.length||current.hit_chain.some(w=>protectedWindow(w)||!sameWindow(w,target)))deny('point_outside');
     if(action.type==='drag'&&current.entire_drag_path_in_scope!==true)deny('drag_outside');
    } else if(action.type!=='switch_window'&&(!sameWindow(current.foreground,target)||!sameWindow(current.focus_root,target)))deny('focus_changed');
    await host.assertCurrentControl(structuredClone(scope.binding));
    // Single use even on dispatch failure: effects must be reconciled, not
    // replayed against old pixels. The adapter must retain unknown effects.
    captures.delete(token);
    return await host.dispatchIfUnchanged({binding:structuredClone(scope.binding),scope_revision:scope.revision,
      action,target:structuredClone(target),observation:structuredClone(current)});
   } finally {busy=false;}
  }
 });
}
