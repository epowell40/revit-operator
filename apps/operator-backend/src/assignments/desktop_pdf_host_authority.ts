import type {AssignmentBindingV2} from '../domain/assignment-kernel/identity.js';
import {canonicalJsonV2} from '../domain/assignment-kernel/canonical.js';

/** Process-local authority, issued ONLY by trusted application-observer startup.
 * No HTTP/tool registration endpoint exists. No production observer is installed.
 * Possessing the JSON shape or an actor-supplied HWND never creates authority. */
const registrations=new WeakMap<object,{binding:AssignmentBindingV2;host_id:string;scope_id:string;scope_revision?:number;assertCurrent:()=>void;revoked?:boolean}>();
export function registerDesktopPdfHost(binding:AssignmentBindingV2,host_id:string,scope_id:string,assertCurrent:()=>void,scope_revision?:number):object {
  if(!host_id||!scope_id||typeof assertCurrent!=='function')throw Error('desktop_pdf_observer_required');
  assertCurrent();const token=Object.freeze({});
  if(scope_revision!==undefined&&(!Number.isSafeInteger(scope_revision)||scope_revision<1))throw Error('desktop_pdf_scope_revision_invalid');
  registrations.set(token,{binding:structuredClone(binding),host_id,scope_id,scope_revision,assertCurrent});return token;
}
export function revokeDesktopPdfHost(token:object):void {const r=registrations.get(token);if(r)r.revoked=true;}
export function assertDesktopPdfHost(token:unknown,binding:AssignmentBindingV2,requireCurrent=true):Readonly<{host_id:string;scope_id:string;scope_revision?:number}> {
  const registered=token&&typeof token==='object'?registrations.get(token):undefined;
  if(!registered||canonicalJsonV2(registered.binding)!==canonicalJsonV2(binding))throw Error('desktop_pdf_host_authority_required');
  if(requireCurrent){if(registered.revoked)throw Error('desktop_pdf_host_revoked');registered.assertCurrent();}
  return {host_id:registered.host_id,scope_id:registered.scope_id,scope_revision:registered.scope_revision};
}
