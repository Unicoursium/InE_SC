import {pagesHardware,localBackend,apiBase} from './runtime-mode.js';
// Pages does not host APIs. Return explicit capability/error responses rather
// than sending account or health data to nonexistent github.io API routes.
// The local preview (npm run dev:local) serves /api on this Mac instead, and a
// Pages build configured with a backend sends /api to that backend's origin.
export function appFetch(input,init){
 if(pagesHardware&&!localBackend&&typeof input==='string'&&input.startsWith('/api/')){
  const path=input.split('?')[0];
  if(path==='/api/capabilities')return Promise.resolve(Response.json({configured:false,authenticated:false,chat:false,transcription:false,realtimeTranscription:false,staticHosting:true}));
  return Promise.resolve(Response.json({code:'static_hosting',message:'GitHub Pages 静态版未配置此后端服务。蓝牙测量与本机记录可直接使用；账号、AI、医院检索及云端服务需另行部署后端。'},{status:503}));
 }
 // Backend on another origin: send the session cookie there explicitly.
 if(apiBase&&typeof input==='string'&&input.startsWith('/api/'))return fetch(apiBase+input,{...init,credentials:'include'});
 return fetch(input,init);
}
