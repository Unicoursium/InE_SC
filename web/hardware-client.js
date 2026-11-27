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
 async function refresh(){try{current=await hardwareRequest('state');onSnapshot(current.snapshot);onChange();for(const listener of listeners)listener(current);window.dispatchEvent(new CustomEvent('pcde-hardware',{detail:current}));return current;}catch(e){if(current){current={...current,snapshot:{...current.snapshot,connected:false,stale:true,heart:null,temp:null,score:null,status:'unknown'},link:{...current.link,status:'error',message:'本地接收程序未响应，已停止实时判断。'}};onSnapshot(current.snapshot);for(const listener of listeners)listener(current);window.dispatchEvent(new CustomEvent('pcde-hardware',{detail:current}));}if(Date.now()-lastError>10000){onError(e.message);lastError=Date.now();}return null;}}
 return {async start(a,s){account=a;localStore=s;await refresh();timer=setInterval(refresh,1000);},stop(){clearInterval(timer);},refresh,queueSave(s){localStore=s;},flush:async()=>{},getState(){return {authenticated:false,hardware:true,pet:localStore,devices:current?.link?.devices||[]};},createDevice:async()=>{throw Error('Create upload keys in the hosted app, then configure this gateway.');},revokeDevice:async()=>{},useCloudProfile:refresh};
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
export function mountHardwarePanel(){
 const host=document.createElement('section');host.className='pcde-real-panel';host.setAttribute('aria-label','真实项圈与测量状态');
 host.innerHTML=`<div class="pcde-hw-head"><b>PCDE-01 · 真实项圈</b><span id="pcde-link">等待连接</span></div><p id="pcde-message">通过 Mac 蓝牙接收真实数据，不使用 Demo 数值。</p><div class="pcde-hw-actions"><button type="button" id="pcde-connect">扫描并连接项圈</button><button type="button" id="pcde-stop">断开</button><a id="pcde-export" href="/api/hardware/export" download>导出实测 CSV</a></div><details class="pcde-measurement-details"><summary>原始读数、佩戴与测量详情</summary><dl id="pcde-readings"></dl><label class="pcde-wearing"><input id="pcde-wearing" type="checkbox">已确认由同一只狗佩戴（开启静止推断；桌面测试请勿勾选）</label><p id="pcde-baseline"></p><p class="pcde-hw-note">心率稳定指连续 5 次独立读取的数值变化较小，不是光学信号质量保证。静止超过 10 分钟后的时间才计入可能睡眠；读取失败和断线均会中断判断。</p><details><summary>连接软件组线上 App</summary><p>在正式 App 的 Settings → Device → Connect → Hardware API 创建上传密钥，然后在此保存。启用后会上传温度和稳定心率；确认佩戴后才上传步数／睡眠。台架测试请使用 TEST 账号密钥。这里不需要账号密码。</p><form id="pcde-cloud-form"><input id="pcde-upload-key" type="password" autocomplete="off" placeholder="设备 Upload key（仅存本机）" aria-label="设备上传密钥"><label><input type="checkbox" id="pcde-cloud-enabled">启用向 PawPrint App 上传真实测量</label><button type="submit">保存上传设置</button></form><p id="pcde-cloud-state">尚未配置上传。</p></details></details>`;
 document.querySelector('#data-screen .screen-scroll').prepend(host);
 const home=document.createElement('div');home.className='pcde-home-strip';home.id='pcde-home-strip';document.querySelector('#home-screen .home-content').append(home);
 const status=document.getElementById('pcde-message');
 const sleepNote=document.querySelector('#sleep-content')?.parentElement?.querySelector('p.small');if(sleepNote)sleepNote.textContent='Possible sleep inferred from observed inactivity; wearing confirmation required. Not validated against actual sleep.';
 document.getElementById('pcde-connect').onclick=async()=>{try{const connection=createHardwareConnection();await connection.connect();connection.destroy();}catch(e){status.textContent=e.message;}};
 document.getElementById('pcde-stop').onclick=()=>hardwareRequest('disconnect',{}).catch(e=>status.textContent=e.message);
 document.getElementById('pcde-wearing').onchange=e=>hardwareRequest('wearing',{wearing:e.target.checked}).catch(error=>status.textContent=error.message);
 if(pagesHardware){
  document.getElementById('pcde-cloud-form').closest('details').hidden=true;
  const notice=document.createElement('p');notice.className='pcde-hw-note';notice.textContent='GitHub Pages · 浏览器直接蓝牙连接 · 数据仅存本机。账号、AI 与云端上传需独立后端。';host.append(notice);
  const download=document.getElementById('pcde-export');download.href='#';download.onclick=async event=>{event.preventDefault();try{const csv=await getBrowserCollar().csv(),url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='PCDE-01-browser.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){status.textContent=e.message;}};
 }
 document.getElementById('pcde-cloud-form').onchange=e=>{e.currentTarget.dataset.dirty='true';};
 document.getElementById('pcde-cloud-form').onsubmit=async e=>{e.preventDefault();const input=document.getElementById('pcde-upload-key'),body={enabled:document.getElementById('pcde-cloud-enabled').checked};if(input.value)body.token=input.value;
  try{await hardwareRequest('cloud',body);input.value='';document.getElementById('pcde-cloud-form').dataset.dirty='';document.getElementById('pcde-cloud-state').textContent='已保存；密钥不会返回网页。';}catch(error){document.getElementById('pcde-cloud-state').textContent=error.message;}};
 window.addEventListener('pcde-error',e=>status.textContent=e.detail);
 window.addEventListener('pcde-hardware',e=>{
  const d=e.detail,p=d.raw,s=d.snapshot;
  document.getElementById('pcde-connect').disabled=d.link.supported===false||d.link.scanning||['connected','connecting','reconnecting'].includes(d.link.status);
  const home=document.getElementById('pcde-home-strip');home.replaceChildren();for(const [label,value] of [['温度',s.temp===null?'等待测量':s.temp.toFixed(1)+'°C'],['心率',s.heart===null?'等待测量':s.heart+' bpm'+(s.heartStable?'':' · 待稳定')],['观测步数',s.steps===null?'等待数据':s.steps]]){const cell=document.createElement('div');cell.append(Object.assign(document.createElement('small'),{textContent:label}),Object.assign(document.createElement('b'),{textContent:value}));home.append(cell);}document.getElementById('pcde-link').textContent=s.connected?'实时接收中':d.link.status==='connected'?'蓝牙已连，等待完整数据':d.link.status;
  status.textContent=d.link.message;document.getElementById('pcde-wearing').checked=d.wearing;
  const items=[['原始心率',p?.heart_rate==null?'暂无':p.heart_rate+' bpm'],['心率稳定性',d.pulseStable?'数值较稳定（未验证准确度）':'等待稳定 / 无可用结果'],['血氧（实验）',p?.spo2==null?'暂无':p.spo2+'%'],['累计有效包',d.link.received],['序号缺口 / 坏包',d.link.gaps+' / '+d.link.bad],['佩戴状态',d.wearing?'主人确认佩戴':'桌面测试 · 不计睡眠或健康基线'],['行为',!s.connected?'等待新数据':p?.motion_fresh?(p.active?'活动':'低活动 / 静止'):'等待运动窗口'],['抓挠 / 甩头候选',p?p.scratches+' / '+p.shakes:'暂无']];
  const dl=document.getElementById('pcde-readings');dl.replaceChildren();for(const [k,v] of items){const pair=document.createElement('div');pair.append(Object.assign(document.createElement('dt'),{textContent:k}),Object.assign(document.createElement('dd'),{textContent:v}));dl.append(pair);}
  document.getElementById('pcde-baseline').textContent=`个体基线：有效历史日 ${s.assessment.baselineDays} / 3（每日至少 6 小时佩戴观测）；`+(s.score===null?'目前不输出健康程度分数。':`模式一致度 ${s.score}/100，非医学健康评分。`);
  if(!document.getElementById('pcde-cloud-form').dataset.dirty)document.getElementById('pcde-cloud-enabled').checked=d.cloud.enabled;
  document.getElementById('pcde-cloud-state').textContent=d.cloud.error||(d.cloud.configured?`上传${d.cloud.enabled?'已启用':'未启用'} · 待发 ${d.cloud.counts.pending||0} · 已确认 ${d.cloud.counts.sent||0} · 需处理 ${d.cloud.counts.blocked||0}`:'尚未配置；本机数据不会自动发送到线上。');
 });
}
