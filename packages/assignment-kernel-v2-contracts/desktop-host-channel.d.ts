export const DESKTOP_PDF_HOST_PATH:string;
export function signDesktopHostRequest(token:string,payload:unknown,now?:number):unknown;
export function createDesktopHostVerifier(token:string,now?:()=>number):(envelope:unknown)=>any;
