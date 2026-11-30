import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';

export const DESKTOP_PDF_HOST_PATH='/internal/desktop-pdf-host/v1';
const key=token=>{
  if(typeof token!=='string'||token.length<16)throw Error('desktop_host_signing_key_unavailable');
  return createHmac('sha256',token).update('operator.desktop-pdf-host.v1').digest();
};
const mac=(token,value)=>createHmac('sha256',key(token)).update(JSON.stringify(value)).digest('hex');
/** Internal host authentication, in addition to normal local backend auth.
 * No signing service is exposed to model tools or browser callers. */
export function signDesktopHostRequest(token,payload,now=Date.now()){
  const request={schema:'operator.desktop-host-request.v1',nonce:randomUUID(),issued_at:now,payload};
  return {...request,signature:mac(token,request)};
}
export function createDesktopHostVerifier(token,now=Date.now){
  const seen=new Map();
  return envelope=>{
    const {schema,nonce,issued_at,payload,signature}=envelope??{};
    if(schema!=='operator.desktop-host-request.v1'||typeof nonce!=='string'||!/^[a-f0-9-]{36}$/.test(nonce)
      ||!Number.isSafeInteger(issued_at)||Math.abs(now()-issued_at)>30000||typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature))
      throw Error('desktop_host_authentication_required');
    const expected=mac(token,{schema,nonce,issued_at,payload});
    if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))throw Error('desktop_host_authentication_required');
    for(const [id,time] of seen)if(now()-time>60000)seen.delete(id);
    if(seen.has(nonce)||seen.size>=4096)throw Error('desktop_host_request_replay_or_capacity');
    seen.set(nonce,now());
    return payload;
  };
}
