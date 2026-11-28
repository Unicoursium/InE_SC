const meta=name=>typeof document!=='undefined'?document.querySelector?.(`meta[name="${name}"]`):null;
export const pagesHardware=meta('pcde-pages')?.content==='hardware';
// Local browser profile, not a substitute for server authentication.
export const gatewayHardware=Boolean(meta('pcde-local-token'));
export const realHardwareMode=pagesHardware||gatewayHardware;
// Set only by scripts/dev-local.mjs on this Mac. GitHub Pages never has it.
export const localBackend=Boolean(meta('pcde-local-api'));
// Real collar without a backend: no accounts, so the app opens straight away.
export const accountless=realHardwareMode&&!localBackend;
