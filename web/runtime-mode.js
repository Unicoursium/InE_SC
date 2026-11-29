const meta=name=>typeof document!=='undefined'?document.querySelector?.(`meta[name="${name}"]`):null;
export const pagesHardware=meta('pcde-pages')?.content==='hardware';
// Local browser profile, not a substitute for server authentication.
export const gatewayHardware=Boolean(meta('pcde-local-token'));
export const realHardwareMode=pagesHardware||gatewayHardware;
// Set only by scripts/dev-local.mjs on this Mac. GitHub Pages never has it.
export const localPreview=Boolean(meta('pcde-local-api'));
// A backend answers /api/: the local preview, or the Worker build made with --hardware.
export const localBackend=localPreview||Boolean(meta('pcde-backend'));
// Real collar without a backend: no accounts, so the app opens straight away.
export const accountless=realHardwareMode&&!localBackend;
// Deployed backend only: an account to list under "Recent" before anyone has
// signed in on this browser. Signing in still needs its password.
export function showcaseAccount(read=meta){
 try{const item=JSON.parse(read('pcde-showcase-account')?.content||'null');return item&&/^[0-9a-f]{32}$/.test(item.id)&&typeof item.username==='string'&&typeof item.email==='string'?{id:item.id,username:item.username.slice(0,30),email:item.email.slice(0,254)}:null;}
 catch{return null;}
}
