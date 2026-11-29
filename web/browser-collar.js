import {PCDE_NAME,PCDE_NAMES,PCDE_SERVICE,PCDE_DATA,PCDEAssembler} from './pcde-protocol.js';
const clone=value=>structuredClone(value),day=t=>new Date(t*1000).toISOString().slice(0,10),iso=t=>new Date(t*1000).toISOString();
const emptyStats=()=>({active_ms:0,inactive_ms:0,walking_ms:0,steps:0,scratches:0,shakes:0,sleep_ms:0,heart_sum:0,temp_sum:0,heart_samples:0,temp_samples:0,last_heart:null,last_temp:null});
export class MemoryCollarStore{
 constructor(){this.records=new Map();this.days=new Map();this.persistent=false;}
 async load(){return [...this.days.values()].map(clone);}
 async save(record,ledger){if(this.records.has(record.id))return false;this.records.set(record.id,clone(record));this.days.set(ledger.date,clone(ledger));if(this.records.size>10000)this.records.delete(this.records.keys().next().value);return true;}
 async exportRecords(){return [...this.records.values()].slice(-10000).map(clone);}
}
export class IndexedCollarStore{
 constructor(indexedDB=globalThis.indexedDB){this.indexedDB=indexedDB;this.db=null;this.persistent=true;this.writes=0;}
 async load(){
  if(!this.indexedDB)throw Error('IndexedDB unavailable');
  this.db=await new Promise((resolve,reject)=>{const request=this.indexedDB.open('pcde-browser-collar-v1',1);request.onupgradeneeded=()=>{const db=request.result;db.createObjectStore('days',{keyPath:'date'});const records=db.createObjectStore('records',{keyPath:'id'});records.createIndex('received','received');};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('Close older PCDE tabs to open storage.'));});
  return new Promise((resolve,reject)=>{const r=this.db.transaction('days').objectStore('days').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 }
 async save(record,ledger){
  const inserted=await new Promise((resolve,reject)=>{const tx=this.db.transaction(['records','days'],'readwrite');tx.objectStore('records').add(record);tx.objectStore('days').put(ledger);tx.oncomplete=()=>resolve(true);tx.onabort=()=>tx.error?.name==='ConstraintError'?resolve(false):reject(tx.error);});
  if(inserted&&++this.writes%100===0)await this.trim();return inserted;
 }
 async trim(){await new Promise((resolve,reject)=>{const tx=this.db.transaction('records','readwrite'),store=tx.objectStore('records'),count=store.count();count.onsuccess=()=>{let remaining=count.result-10000;if(remaining>0){const cursor=store.index('received').openCursor();cursor.onsuccess=()=>{const c=cursor.result;if(c&&remaining-->0){c.delete();c.continue();}};}};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}
 async exportRecords(){return new Promise((resolve,reject)=>{const r=this.db.transaction('records').objectStore('records').index('received').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
}
export function motionDelta(old,p,elapsed){
 if(!old||old.boot!==p.boot||elapsed<=0||elapsed>3||!old.motion_fresh||!p.motion_fresh||!p.calibrated||p.imu_errors!==old.imu_errors||p.uptime_ms<=old.uptime_ms)return null;
 const d=['active_ms','inactive_ms','walking_ms','steps','scratches','shakes'].map(k=>p[k]-old[k]);return Math.min(...d)<0||d[0]+d[1]>elapsed*1000+1200?null:d;
}
export class PulseStability{
 constructor(){this.reads=[];this.identity=null;}
 update(p,t){
  if(!['OK','PARTIAL'].includes(p.ppg_status)||p.heart_rate===null||p.ppg_age_ms>8000||!p.motion_fresh||p.active){this.reads=[];this.identity=null;return false;}
  const identity=p.boot+':'+(p.uptime_ms-p.ppg_age_ms);
  if(identity!==this.identity){const measured=t-p.ppg_age_ms/1000;if(this.reads.length&&measured-this.reads.at(-1).t>10)this.reads=[];this.reads.push({t:measured,v:p.heart_rate});this.reads=this.reads.slice(-5);this.identity=identity;}
  return this.reads.length>=5&&this.reads.at(-1).t-this.reads[0].t>=12&&Math.max(...this.reads.map(r=>r.v))-Math.min(...this.reads.map(r=>r.v))<=10;
 }
}
function addStats(stats,p,d,sleep,stable){
 if(d)for(const [i,k] of ['active_ms','inactive_ms','walking_ms','steps','scratches','shakes'].entries())stats[k]+=d[i];stats.sleep_ms+=sleep;
 const tempID=p.boot+':'+(p.uptime_ms-p.temp_age_ms),heartID=p.boot+':'+(p.uptime_ms-p.ppg_age_ms);
 if(p.temp_status==='OK'&&p.temperature!==null&&p.temp_age_ms<=3000&&stats.last_temp!==tempID){stats.temp_sum+=p.temperature;stats.temp_samples++;stats.last_temp=tempID;}
 if(stable&&stats.last_heart!==heartID){stats.heart_sum+=p.heart_rate;stats.heart_samples++;stats.last_heart=heartID;}
}
function daily(ledger,wearing=false){return [...ledger.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(row=>{const s=wearing?row.wear:row.all,coverage=s.active_ms+s.inactive_ms;return {...s,date:row.date,heart:s.heart_samples?s.heart_sum/s.heart_samples:null,temp:s.temp_samples?s.temp_sum/s.temp_samples:null,sleep:row.wear.active_ms+row.wear.inactive_ms?s.sleep_ms/3600000:null,coverage_ms:coverage,active_fraction:coverage?s.active_ms/coverage:0,sleep_fraction:row.wear.active_ms+row.wear.inactive_ms?s.sleep_ms/(row.wear.active_ms+row.wear.inactive_ms):null};});}
const median=values=>{const s=values.slice().sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;};
export function assessPattern(history,today){
 const prior=history.filter(d=>d.date<today&&d.coverage_ms>=21600000&&d.heart_samples>=5&&d.temp_samples>=30),current=history.find(d=>d.date===today);
 const result={score:null,status:'unknown',baseline:{},deviations:[],baselineDays:prior.length,requiredDays:3,label:'Baseline accumulating',validated:false};
 if(prior.length<3||!current||current.coverage_ms<1800000||current.heart_samples<5)return result;
 for(const [key,label,scale] of [['heart','Resting pulse',.2],['temp','Contact temperature',1.5],['active_fraction','Activity fraction',.2],['sleep_fraction','Possible-sleep fraction',.2]]){
  const values=prior.slice(-7).map(d=>d[key]).filter(Number.isFinite),value=current[key];if(values.length<3||!Number.isFinite(value))return {...result,baseline:{},deviations:[]};
  const usual=median(values),difference=value-usual,impact=Math.min(1,Math.abs(difference)/(key==='heart'?Math.max(1,usual*scale):scale));result.baseline[key]=usual;result.deviations.push({key,label,current:value,baseline:usual,difference,impact});
 }
 result.score=Math.round(100*(1-result.deviations.reduce((n,d)=>n+d.impact,0)/4));result.status=result.score<70?'watch':'good';result.label='Personal-pattern similarity';return result;
}
export class BrowserCollar{
 constructor({bluetooth=globalThis.navigator?.bluetooth,store=new IndexedCollarStore(),now=()=>Date.now()/1000,timers=globalThis,secureContext=globalThis.isSecureContext!==false}={}){
  Object.assign(this,{bluetooth,store,now,timers,secureContext});this.ledger=new Map();this.last=null;this.lastRx=0;this.received=0;this.gaps=0;this.bad=0;this.reconnects=0;this.status='disconnected';this.message='点击连接，在浏览器蓝牙选择器中选择 Pawprint_01。';this.wearing=false;this.quietMs=0;this.pulse=new PulseStability();this.stable=false;this.assembler=new PCDEAssembler();this.chain=Promise.resolve();this.generation=0;this.desired=false;this.device=null;this.characteristic=null;this.retryTimer=null;this.storageWarning='';
  this.ready=this.store.load().then(rows=>{for(const row of rows)this.ledger.set(row.date,row);}).catch(()=>{this.store=new MemoryCollarStore();this.storageWarning='浏览器存储不可用，本次数据仅临时保留；请及时导出。';});
 }
 get supported(){return Boolean(this.secureContext&&this.bluetooth?.requestDevice);}
 async connect(){
  if(!this.supported){this.status='unsupported';this.message='此浏览器不支持蓝牙直连。请使用支持 Web Bluetooth 的 Chrome / Edge；Safari 和当前部分内嵌浏览器不可用。';throw Error(this.message);}
  if(['requesting','connecting','connected','reconnecting'].includes(this.status))return;
  const generation=++this.generation;this.desired=true;this.status='requesting';this.message='请选择 Pawprint_01。';
  try{
   // No await before requestDevice: preserve the originating click gesture.
   const choice=this.bluetooth.requestDevice({filters:PCDE_NAMES.map(name=>({name})),optionalServices:[PCDE_SERVICE]});
   const device=await choice;if(!this.desired||generation!==this.generation)return;
   this.device=device;this.onLost=()=>this.lost(generation);device.addEventListener('gattserverdisconnected',this.onLost);
   await this.ready;await this.open(generation);
  }catch(e){if(generation!==this.generation)return;this.desired=false;this.cleanup();this.status=e.name==='NotFoundError'?'disconnected':'error';this.message=e.name==='NotFoundError'?'已取消选择设备。':e.message;throw e;}
 }
 async open(generation){
  this.status=this.reconnects?'reconnecting':'connecting';this.message='正在连接 Pawprint_01…';
  let timeout;
  try{
   const device=this.device,pending=device.gatt.connect();pending.then(()=>{if(generation!==this.generation||!this.desired)device.gatt?.disconnect();},()=>{});
   const server=await Promise.race([pending,new Promise((_,reject)=>{timeout=this.timers.setTimeout(()=>reject(Error('蓝牙连接超时，请重试。')),20000);})]);
   if(generation!==this.generation||!this.desired)return;
   const service=await server.getPrimaryService(PCDE_SERVICE),characteristic=await service.getCharacteristic(PCDE_DATA);
   if(generation!==this.generation||!this.desired)return;
   this.characteristic=characteristic;this.assembler=new PCDEAssembler();this.last=null;this.lastRx=0;this.pulse=new PulseStability();this.stable=false;this.quietMs=0;
   this.onValue=event=>{if(generation!==this.generation||!this.desired)return;const before=this.assembler.errors,p=this.assembler.feed(event.target.value);this.bad+=this.assembler.errors-before;if(p){const t=this.now();this.chain=this.chain.then(()=>this.ingest(p,t)).catch(()=>{this.storageWarning='无法保存本次数据，请导出已有记录并检查浏览器存储。';});}};
   characteristic.addEventListener('characteristicvaluechanged',this.onValue);await characteristic.startNotifications();
   if(generation!==this.generation||!this.desired){this.cleanup();return;}
   this.status='connected';this.message='浏览器蓝牙已连接 · 每秒汇总 · 数据仅保存在当前浏览器。';
  }catch(e){this.cleanupCharacteristic();throw e;}finally{this.timers.clearTimeout(timeout);}
 }
 cleanupCharacteristic(){if(this.characteristic&&this.onValue)this.characteristic.removeEventListener('characteristicvaluechanged',this.onValue);this.characteristic=null;}
 cleanup(){this.cleanupCharacteristic();if(this.device&&this.onLost)this.device.removeEventListener('gattserverdisconnected',this.onLost);if(this.device?.gatt?.connected)this.device.gatt.disconnect();this.timers.clearTimeout(this.retryTimer);}
 lost(generation){
  this.timers.clearTimeout(this.retryTimer);this.cleanupCharacteristic();this.stable=false;this.quietMs=0;
  if(!this.desired||generation!==this.generation)return;
  this.status='reconnecting';this.message='蓝牙中断，正在重连；缺失时段不算静止。';this.reconnects++;
  this.retryTimer=this.timers.setTimeout(async()=>{if(!this.desired||generation!==this.generation)return;try{await this.open(generation);}catch{if(this.desired&&generation===this.generation)this.lost(generation);}},Math.min(30000,3000*this.reconnects));
 }
 disconnect(){this.desired=false;this.generation++;this.cleanup();this.status='disconnected';this.message='已停止接收，浏览器内的历史记录保留。';this.stable=false;this.quietMs=0;}
 setWearing(wearing){if(typeof wearing!=='boolean')throw Error('Invalid wearing confirmation');this.wearing=wearing;this.quietMs=0;this.pulse=new PulseStability();this.stable=false;this.last=null;}
 async ingest(p,t=this.now()){
  await this.ready;const old=this.last;if(old&&old.boot===p.boot&&p.seq<=old.seq)return false;
  const d=motionDelta(old,p,t-this.lastRx),stable=this.pulse.update(p,t),quietBefore=this.quietMs;
  if(!this.wearing||!d||d[0]>0)this.quietMs=0;else this.quietMs+=d[1];
  const sleep=this.quietMs?Math.max(0,this.quietMs-600000)-Math.max(0,quietBefore-600000):0,date=day(t),row=clone(this.ledger.get(date)||{date,all:emptyStats(),wear:emptyStats()});
  addStats(row.all,p,d,sleep,stable);if(this.wearing)addStats(row.wear,p,d,sleep,stable);
  if(sleep>0){row.segments??=[];const start=t-sleep/1000,last=row.segments.at(-1);if(last&&start-last.end<3)last.end=t;else row.segments.push({start,end:t});}
  const record={id:p.boot+':'+p.seq,received:t,wearing:this.wearing,stable,payload:p,sleep_ms:sleep};
  if(!await this.store.save(record,row))return false;
  this.ledger.set(date,row);if(old&&old.boot===p.boot)this.gaps+=Math.max(0,p.seq-old.seq-1);this.received++;this.last=p;this.lastRx=t;this.stable=stable;return true;
 }
 state(){
  const now=this.now(),p=this.last,fresh=this.status==='connected'&&p&&now-this.lastRx>=0&&now-this.lastRx<3,history=daily(this.ledger),today=history.find(d=>d.date===day(now)),assessment=assessPattern(daily(this.ledger,true),day(now));
  if(!fresh||!this.wearing){assessment.score=null;assessment.status='unknown';}
  const heart=fresh&&p.heart_rate!==null&&p.ppg_age_ms<=8000?p.heart_rate:null,temp=fresh&&p.temp_status==='OK'&&p.temp_age_ms<=3000?p.temperature:null,steps=today?.steps??null,sleep=this.wearing?(today?.sleep??null):null;
  const snapshot={heart,temp,steps,sleep,source:'device',hardware:true,simulated:false,scenario:null,connected:Boolean(fresh),stale:!fresh,heartStable:Boolean(fresh&&this.stable),wearing:this.wearing,measurementQuality:{heart:heart===null?'unavailable':this.stable?'numerically_stable':'provisional'},availability:[heart,temp,steps,sleep].every(v=>v!==null)?'available':[heart,temp,steps,sleep].some(v=>v!==null)?'partial':'unavailable',updatedAt:p?iso(this.lastRx):null,metricUpdatedAt:{heart:heart===null?null:iso(this.lastRx-p.ppg_age_ms/1000),temp:temp===null?null:iso(this.lastRx-p.temp_age_ms/1000),steps:today&&p?iso(this.lastRx):null,sleep:sleep!==null&&p?iso(this.lastRx):null},activityActive:Boolean(p?.motion_fresh&&p?.active),dayTimezone:'UTC',history,segments:(this.ledger.get(day(now))?.segments||[]).filter(s=>Math.floor(s.end/60)>Math.floor(s.start/60)).map(s=>({start:iso(s.start).slice(11,16),end:iso(s.end).slice(11,16)})),baseline:assessment.baseline,deviations:assessment.deviations,score:assessment.score,status:assessment.status,assessment,observedSigns:[],observationSource:'device',triage:{level:assessment.status,emergencySigns:[],reasons:['experimental_browser_baseline']}};
  return {snapshot,raw:p,wearing:this.wearing,pulseStable:Boolean(fresh&&this.stable),quietMs:this.quietMs,link:{status:this.status,message:this.storageWarning||(!this.supported?'当前浏览器不支持 Web Bluetooth；可查看本机记录，连接请使用 Chrome / Edge。':this.message),scanning:this.status==='requesting',supported:this.supported,devices:this.device?[{id:this.device.id,name:this.device?.name||PCDE_NAME,rssi:null}]:[],received:this.received,gaps:this.gaps,bad:this.bad,reconnects:this.reconnects,last_rx:this.lastRx},cloud:{enabled:false,configured:false,counts:{},error:'GitHub Pages 静态版不运行云端服务，也不保存上传密钥。'}};
 }
 async csv(){await this.ready;const rows=await this.store.exportRecords(),keys=['received_utc','boot','seq','heart_rate','spo2','temperature','temp_status','ppg_status','ppg_age_ms','temp_age_ms','active_ms','inactive_ms','walking_ms','steps','scratches','shakes','wearing','pulse_stable'];const escape=v=>v==null?'':JSON.stringify(String(v));return '\ufeff'+keys.join(',')+'\n'+rows.map(r=>{const p={...r.payload,received_utc:iso(r.received),wearing:r.wearing,pulse_stable:r.stable};return keys.map(k=>escape(p[k])).join(',');}).join('\n');}
}
let singleton;
export function getBrowserCollar(){return singleton??=new BrowserCollar();}
