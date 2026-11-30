import {desktopKeys} from './task_input_scope.mjs';

const rootKey=value=>typeof value==='string'&&/^0x[0-9a-f]{1,16}$/i.test(value)&&BigInt(value)>0n?BigInt(value).toString(16):null;
const pointer=new Set(['move','click','double_click','scroll','drag']);
function isControllerTaskSwitch(action,args) {
 if(action!=='keypress'||!Array.isArray(args)||args.filter(a=>a==='-KeysJsonBase64').length!==1)return false;
 try {
  const encoded=args[args.indexOf('-KeysJsonBase64')+1];
  if(typeof encoded!=='string'||!encoded)return false;
  const keys=desktopKeys(JSON.parse(Buffer.from(encoded,'base64').toString('utf8'))).toSorted().join('|');
  return keys==='ALT|TAB'||keys==='ALT|SHIFT|TAB';
 } catch{return false;}
}
function hasMouseModifierWrapper(args) {
 if(!Array.isArray(args)||args.filter(a=>a==='-MouseModifiersBase64').length!==1)return false;
 const encoded=args[args.indexOf('-MouseModifiersBase64')+1];
 if(typeof encoded!=='string'||!encoded)return false;
 try {
  const keys=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));
  return Array.isArray(keys)&&keys.length<=3&&new Set(keys).size===keys.length
    &&keys.every(k=>['CTRL','ALT','SHIFT'].includes(k));
 } catch {return false;}
}

// Local host configuration, never model/action JSON. Empty restrictions mean
// the user's interactive desktop, not an invented per-document scope. This is
// a bounded target check, NOT atomic input or browser-tab/draft verification.
export function generalDesktopPolicy(raw='') {
 const value=raw?JSON.parse(raw):{};
 if(!value||typeof value!=='object'||Array.isArray(value)
   ||Object.keys(value).some(k=>!['mode','allowed_roots','protected_roots','whole_desktop_capture'].includes(k)))throw Error('desktop_input_policy_invalid');
 const mode=value.mode??'general_desktop';
 if(!['general_desktop','scoped'].includes(mode))throw Error('desktop_input_policy_invalid');
 const allowed=value.allowed_roots??null,blocked=value.protected_roots??[];
 if(allowed!==null&&(!Array.isArray(allowed)||!allowed.length||allowed.some(w=>!w||Object.keys(w).some(k=>!['root_handle','process_id'].includes(k))||rootKey(w.root_handle)===null||!Number.isSafeInteger(w.process_id)||w.process_id<=0))
   ||!Array.isArray(blocked)||blocked.some(h=>rootKey(h)===null)
   ||value.whole_desktop_capture!==undefined&&typeof value.whole_desktop_capture!=='boolean')throw Error('desktop_input_policy_invalid');
 return Object.freeze({mode,
   allowed_roots:allowed===null?null:Object.freeze(allowed.map(w=>Object.freeze({root:rootKey(w.root_handle),pid:w.process_id}))),
   protected_roots:Object.freeze(blocked.map(rootKey)),
   // Restrictions on input are not a pixel privacy boundary. A constrained
   // host must explicitly permit full-desktop screenshots or use an adapter.
   whole_desktop_capture:mode==='general_desktop'&&(value.whole_desktop_capture??(allowed===null&&blocked.length===0))});
}

export function createGeneralDesktopInputAdapter({policy=generalDesktopPolicy(),assertControl}) {
 if(policy.mode!=='general_desktop'||typeof assertControl!=='function')throw Error('general_desktop_policy_required');
 const constrained=policy.allowed_roots!==null||policy.protected_roots.length>0;
 return Object.freeze({
   mode:'general_desktop',captureMode:policy.whole_desktop_capture?'authenticated_desktop':'unavailable',
   assertControl,
   normalizeKeys(value) {
     const keys=desktopKeys(value);
     // An explicit allowlist still requires targeted transitions. General
     // desktop exclusions protect input, not activation: ordinary Alt menus
     // and app switching are permitted, then the next input rechecks its
     // actual foreground/point target. Activation is not document mutation.
     if(policy.allowed_roots!==null&&(keys.includes('WIN')||keys.includes('PRINTSCREEN')||keys.includes('ALT')||keys.includes('CTRL')&&keys.includes('TAB')))throw Error('desktop_targeted_transition_required');
     // Global shell chords can expose capture/desktop surfaces; strict or
     // capture-restricted policies must use their separately scoped adapter.
     if(!policy.whole_desktop_capture&&(keys.includes('PRINTSCREEN')||keys.includes('WIN')))
       throw Error('desktop_whole_capture_required');
     return keys;
   },
   async authorizeInput({action,args,observation}) {
     if(action==='screenshot')return policy.whole_desktop_capture&&observation?.target==='capture';
     const expected=pointer.has(action)?'point':['type','keypress'].includes(action)?'foreground':null;
     // The actual mouse-modifier wrapper checks the foreground before pressing
     // a key, then the pointer before emitting the mouse action. Both observed
     // windows must pass the SAME policy; accepting this additional check must
     // not replace or skip the pointer/segment checks in the emitter.
     const modifierForeground=pointer.has(action)&&observation?.target==='foreground'&&hasMouseModifierWrapper(args);
     if(!expected||observation?.target!==expected&&!modifierForeground)return false;
     const w=observation.window,root=rootKey(w?.handle);
     // Switching away from the controller is an OS navigation action, not
     // permission to type/click its controls. Only unrestricted-root desktop
     // mode may make this transition; explicit exclusions still win below.
     const controllerSwitch=policy.allowed_roots===null&&isControllerTaskSwitch(action,args);
     if(w?.available!==true||root===null||!Number.isSafeInteger(w.processId)||w.processId<=0
       ||w.isOperatorDesktopController!==false&&!(w.isOperatorDesktopController===true&&controllerSwitch))return false;
     if(policy.protected_roots.includes(root))return false;
     if(!constrained)return true;
     // Observed by the authenticated emitter, never action/model arguments.
     // Walk the bounded owner chain rather than authorizing every window of a
     // process. A dialog can be owned by another dialog; exclusions win even
     // above a directly allowed root. Missing/changing ownership is unavailable.
     const chain=w.ownerChain;
     if(chain?.available!==true||chain.reason!==null||!Array.isArray(chain.roots)||chain.roots.length>8)return false;
     const seen=new Set([root]);
     for(const owner of chain.roots) {
       const key=rootKey(owner?.handle);
       // An exclusions-only desktop is not a same-process allowlist. Windows
       // may broker a normal app dialog through another process. Inspect every
       // observed owner for exclusions, but require same-process ancestry only
       // when ancestry is being used to extend an explicit allowed root.
       if(key===null||seen.has(key)||!Number.isSafeInteger(owner.processId)||owner.processId<=0
         ||policy.allowed_roots!==null&&owner.processId!==w.processId
         ||owner.isOperatorDesktopController!==false||policy.protected_roots.includes(key))return false;
       seen.add(key);
     }
     return policy.allowed_roots===null||policy.allowed_roots.some(a=>a.pid===w.processId&&seen.has(a.root));
   },
   async captureScoped(){throw Error('desktop_capture_adapter_unavailable');}
 });
}
