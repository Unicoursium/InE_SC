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
 const collar = pagesHardware ? getBrowserCollar() : null;
 let state = {status:'idle', supported:collar?.supported ?? true, secureContext:true, name:'Pawprint_01', error:''};
 let generation = 0;
 let pending = false;
 let alive = true;

 function update(status, error = '') {
  if (!alive || (state.status === status && state.error === error)) return;
  state = {...state, status, error};
  onChange({...state});
 }

 function observe({link}) {
  if (pending) return;
  const status = link.scanning ? 'requesting' : link.status;
  if (status === 'disconnected' && state.error) return; // Keep a failed attempt actionable until retry.
  update(status === 'error' ? 'error' : status, status === 'error' ? 'connection' : '');
 }
 listeners.add(observe);

 async function connect() {
  if (pending || !state.supported || ['connected','connecting','reconnecting'].includes(state.status)) return;
  const request = ++generation;
  pending = true;
  update('requesting');
  try {
   if (collar) {
    await collar.connect(); // requestDevice is called within the button's click gesture.
    if (request === generation) update(collar.status);
   } else {
    await hardwareRequest('scan', {});
    let link;
    for (let attempt = 0; attempt < 40; attempt++) {
     await new Promise(resolve => setTimeout(resolve, 250));
     if (request !== generation) return;
     ({link} = await hardwareRequest('state'));
     if (!link.scanning && attempt > 1) break;
    }
    if (request !== generation) return;
    if (link.scanning || !link.devices.length) throw Error('Pawprint_01 not found');
    await hardwareRequest('connect', {id:link.devices[0].id});
    if (request === generation) update('connecting');
   }
  } catch (error) {
   if (request === generation) {
    if (error.name === 'NotFoundError') update('disconnected');
    else update('error', 'connection');
   }
  } finally {
   if (request === generation) pending = false;
  }
  return {...state};
 }

 async function disconnect() {
  const request = ++generation;
  pending = true;
  update('disconnecting');
  try {
   await hardwareRequest('disconnect', {});
   if (request === generation) update('disconnected');
  } catch {
   if (request === generation) update('error', 'connection');
  } finally {
   if (request === generation) pending = false;
  }
 }

 return {
  getState:() => ({...state}), connect, disconnect,
  cancelPending() {
   if (['requesting','connecting'].includes(state.status)) void disconnect();
  },
  demo() {},
  destroy() {
   alive = false;
   generation++;
   listeners.delete(observe);
  }
 };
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
