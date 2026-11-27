export const pagesHardware=typeof document!=='undefined'&&document.querySelector?.('meta[name="pcde-pages"]')?.content==='hardware';
// Local browser profile, not a substitute for server authentication.
export const gatewayHardware=typeof document!=='undefined'&&Boolean(document.querySelector?.('meta[name="pcde-local-token"]'));
export const realHardwareMode=pagesHardware||gatewayHardware;
