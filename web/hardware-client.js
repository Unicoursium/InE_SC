import {pagesHardware,realHardwareMode} from './runtime-mode.js';
import {getBrowserCollar} from './browser-collar.js';
// Compatibility name: real, browser-local readings via gateway OR native BLE.
export const localHardware=realHardwareMode;
const token=localHardware?document.querySelector('meta[name="pcde-local-token"]')?.content:null;
let current=null,listeners=new Set();
export async function hardwareRequest(path,body){
 if(pagesHardware){const collar=getBrowserCollar();if(path==='state'){await collar.ready;return collar.state();}if(path==='scan')return {ok:true};if(path==='connect'){await collar.connect();return {ok:true};}if(path==='disconnect'){collar.disconnect();return {ok:true};}if(path==='wearing'){collar.setWearing(body.wearing);return {ok:true};}throw Error('此功能需要本机网关或独立后端，GitHub Pages 不保存云端密钥。');}
 const response=await fetch('/api/hardware/'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json','X-PCDE-Token':token},body:JSON.stringify(body)});
 const data=await response.json();if(!response.ok)throw new Error(data.error||data.message||'Hardware request failed');return data;
}
export function createHardwareData({onSnapshot=()=>{},onChange=()=>{},onError=()=>{}}={}){
 let timer=null,account=null,localStore=null,lastError=0;
 async function refresh(){try{current=await hardwareRequest('state');onSnapshot(current.snapshot);onChange();for(const listener of listeners)listener(current);return current;}catch(e){if(current){current={...current,snapshot:{...current.snapshot,connected:false,stale:true,heart:null,temp:null,score:null,status:'unknown'},link:{...current.link,status:'error',message:'本地接收程序未响应，已停止实时判断。'}};onSnapshot(current.snapshot);for(const listener of listeners)listener(current);}if(Date.now()-lastError>10000){onError(e.message);lastError=Date.now();}return null;}}
 return {async start(a,s){account=a;localStore=s;await refresh();timer=setInterval(refresh,1000);},stop(){clearInterval(timer);},refresh,queueSave(s){localStore=s;},flush:async()=>{},getState(){return {authenticated:false,hardware:true,wearing:current?.wearing===true,pet:localStore,devices:current?.link?.devices||[]};},createDevice:async()=>{throw Error('Create upload keys in the hosted app, then configure this gateway.');},revokeDevice:async()=>{},useCloudProfile:refresh};
}
export function createHardwareConnection({onChange=()=>{}}={}){
 let state={status:'idle',supported:!pagesHardware||getBrowserCollar().supported,secureContext:true,name:'PCDE-01',error:''},alive=true,generation=0;
 const listener=data=>{const status=data.link.scanning?'requesting':data.link.status==='connected'?'connected':data.link.status==='reconnecting'?'connecting':data.link.status==='connecting'?'connecting':'idle';if(state.status!==status){state={...state,status};if(alive)onChange({...state});}};
 listeners.add(listener);
 async function connect(){
  const request=++generation;
  state={...state,status:'requesting',error:''};onChange({...state});
  try{if(pagesHardware){await getBrowserCollar().connect();return {...state};}await hardwareRequest('scan',{});let data;
   for(let i=0;i<40;i++){await new Promise(resolve=>setTimeout(resolve,250));data=await hardwareRequest('state');if(!data.link.scanning&&i>1)break;}
   if(!alive||request!==generation)return {...state};
   if(!data.link.devices.length)throw Error(data.link.message||'PCDE-01 not found');
   await hardwareRequest('connect',{id:data.link.devices[0].id});state={...state,status:'connecting'};onChange({...state});
  }catch(e){state={...state,status:'error',error:'connection'};onChange({...state});window.dispatchEvent(new CustomEvent('pcde-error',{detail:e.message}));}
  return {...state};
 }
 return {getState:()=>({...state}),connect,async disconnect(){generation++;await hardwareRequest('disconnect',{});state={...state,status:'disconnected'};onChange({...state});},demo(){window.dispatchEvent(new CustomEvent('pcde-error',{detail:'Real collar mode does not generate demo readings.'}));},cancelPending(){if(!['requesting','connecting'].includes(state.status))return;generation++;hardwareRequest('disconnect',{}).catch(()=>{});},destroy(){alive=false;generation++;listeners.delete(listener);}};
}

export async function downloadCollarCsv() {
 const link = document.createElement('a');
 if (pagesHardware) {
  const csv = await getBrowserCollar().csv();
  link.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
 } else {
  link.href = '/api/hardware/export';
 }
 link.download = 'PCDE-01.csv';
 link.click();
}
