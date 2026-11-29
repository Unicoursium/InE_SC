// PCDE v1 mirrors gateway/protocol.py; no transport, storage or DOM dependencies.
// Current collar name first; PCDE-01 is the earlier board and stays connectable.
export const PCDE_NAMES=['Pawprint_01','PCDE-01'];
export const PCDE_NAME=PCDE_NAMES[0];
export const PCDE_SERVICE='1d8d7100-8a74-4ac0-a8c8-ecaf51d6f001';
export const PCDE_DATA='1d8d7101-8a74-4ac0-a8c8-ecaf51d6f001';
export function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
const temperatures=['NOT_FOUND','WAITING','OK','WRONG_ID','READ_ERROR','STALE','INVALID'];
const pulses=['NOT_FOUND','ACQUIRING','OK','PARTIAL','NO_RESULT','WRONG_DEVICE','READ_ERROR'];
export function decodePCDE(bytes){
 if(bytes.length!==100)throw Error('Packet length');const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(crc32(bytes.subarray(0,96))!==v.getUint32(96,true))throw Error('Packet CRC');
 const p={};
 for(const [key,at] of [['version',0],['flags',1],['motion_flags',22],['oxygen_raw',82],['chip',83],['temp_code',70],['ppg_code',71]])p[key]=v.getUint8(at);
 for(const [key,at] of [['boot',4],['seq',8],['uptime_ms',12],['window_seq',16],['steps',48],['scratches',52],['shakes',56],['temp_age_ms',72],['ppg_age_ms',76],['imu_errors',84]])p[key]=v.getUint32(at,true);
 for(const [key,at] of [['active_ms',24],['inactive_ms',32],['walking_ms',40]]){const n=v.getBigUint64(at,true);if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Counter overflow');p[key]=Number(n);}
 for(const [key,at] of [['window_ms',20],['heart_raw',80],['temp_errors',88],['ppg_errors',90],['ppg_version',92]])p[key]=v.getUint16(at,true);
 p.accel_rms=v.getFloat32(60,true);p.gyro_rms=v.getFloat32(64,true);p.temp_raw=v.getInt16(68,true);
 if(p.version!==1||v.getUint16(2,true)||v.getUint8(23)||v.getUint16(94,true)||(p.flags&~7)||(p.motion_flags&~3))throw Error('Protocol version/flags');
 if(!temperatures[p.temp_code]||!pulses[p.ppg_code]||![p.accel_rms,p.gyro_rms].every(n=>Number.isFinite(n)&&n>=0))throw Error('Sensor metadata');
 if((p.flags&4)&&(!(p.flags&1)||p.window_ms<1000||p.window_ms>1200))throw Error('Motion window');
 p.temp_status=temperatures[p.temp_code];p.ppg_status=pulses[p.ppg_code];p.temperature=p.temp_code===2&&p.temp_raw!==-32768?p.temp_raw/100:null;
 if(p.temp_code===2&&(p.temperature===null||p.temperature< -55||p.temperature>150))throw Error('Temperature');
 if(p.temp_code!==2&&p.temp_raw!==-32768)throw Error('Unavailable temperature');
 p.heart_rate=p.heart_raw||null;p.spo2=p.oxygen_raw||null;
 if(p.heart_rate!==null&&p.heart_rate>1000||p.spo2!==null&&p.spo2>100)throw Error('Pulse range');
 const n=Number(p.heart_rate!==null)+Number(p.spo2!==null),expected=p.ppg_code===2?2:p.ppg_code===3?1:0;
 if(n!==expected||p.walking_ms>p.active_ms+p.inactive_ms)throw Error('Status/value mismatch');
 p.calibrated=Boolean(p.flags&1);p.imu_ready=Boolean(p.flags&2);p.motion_fresh=Boolean(p.flags&4);p.active=Boolean(p.motion_flags&1);p.walking=Boolean(p.motion_flags&2);return p;
}
export class PCDEAssembler{
 constructor(){this.errors=0;this.reset();}
 reset(){this.identity=null;this.parts=new Map();this.started=0;}
 feed(input,now=performance.now()){
  const b=input instanceof DataView?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):new Uint8Array(input);
  const bad=()=>{this.errors++;return null;};
  if(b.length<7||b.length>20||b[0]!==0x50||b[1]!==1)return bad();
  const id=b[2]|b[3]<<8,index=b[4],total=b[5];
  if(total!==8||index>=8||b.length!==(index===7?8:20))return bad();
  if(this.identity!==id||now-this.started>2000){if(this.parts.size)this.errors++;this.identity=id;this.parts.clear();this.started=now;}
  this.parts.set(index,b.slice(6));if(this.parts.size!==8)return null;
  const bytes=new Uint8Array(100);for(let i=0;i<8;i++)bytes.set(this.parts.get(i),i*14);this.parts.clear();
  try{const p=decodePCDE(bytes);if((p.seq&65535)!==id)throw Error('Fragment sequence');return p;}catch{return bad();}
 }
}
