"""PCDE protocol v1: little-endian 96-byte payload + CRC32, 8 ATT fragments."""
import math
import struct
import time
import zlib
SERVICE='1d8d7100-8a74-4ac0-a8c8-ecaf51d6f001'
CHARACTERISTIC='1d8d7101-8a74-4ac0-a8c8-ecaf51d6f001'
NAMES=('Pawprint_01','PCDE-01')  # current collar first; the earlier board stays connectable
NAME=NAMES[0]
FORMAT=struct.Struct('<BBHIIIIHBBQQQIIIffhBBIIHBBIHHHH')
KEYS='version flags reserved boot seq uptime_ms window_seq window_ms motion_flags pad active_ms inactive_ms walking_ms steps scratches shakes accel_rms gyro_rms temp_raw temp_code ppg_code temp_age_ms ppg_age_ms heart_raw oxygen_raw chip imu_errors temp_errors ppg_errors ppg_version reserved2'.split()
TEMP=['NOT_FOUND','WAITING','OK','WRONG_ID','READ_ERROR','STALE','INVALID']
PPG=['NOT_FOUND','ACQUIRING','OK','PARTIAL','NO_RESULT','WRONG_DEVICE','READ_ERROR']
assert FORMAT.size==96

def decode(data):
    if len(data)!=100 or zlib.crc32(data[:96])!=struct.unpack('<I',data[96:])[0]:raise ValueError('packet CRC/length')
    p=dict(zip(KEYS,FORMAT.unpack(data[:96])))
    if p['version']!=1 or p['reserved'] or p['reserved2'] or p['pad'] or p['flags']&~7 or p['motion_flags']&~3:raise ValueError('protocol version/flags')
    if p['temp_code']>=len(TEMP) or p['ppg_code']>=len(PPG):raise ValueError('sensor status')
    if not all(math.isfinite(p[k]) and p[k]>=0 for k in ['accel_rms','gyro_rms']):raise ValueError('motion values')
    if p['flags']&4 and (not p['flags']&1 or not 1000<=p['window_ms']<=1200):raise ValueError('invalid motion window')
    p['temp_status']=TEMP[p['temp_code']];p['ppg_status']=PPG[p['ppg_code']]
    p['temperature']=p['temp_raw']/100 if p['temp_code']==2 and p['temp_raw']!=-32768 else None
    if p['temp_code']==2 and (p['temperature'] is None or not -55<=p['temperature']<=150):raise ValueError('temperature')
    if p['temp_code']!=2 and p['temp_raw']!=-32768:raise ValueError('unavailable temperature')
    p['heart_rate']=p['heart_raw'] or None;p['spo2']=p['oxygen_raw'] or None
    if p['heart_rate'] is not None and not 1<=p['heart_rate']<=1000:raise ValueError('heart rate')
    if p['spo2'] is not None and not 1<=p['spo2']<=100:raise ValueError('oxygen')
    n=int(p['heart_rate'] is not None)+int(p['spo2'] is not None)
    if n!=(2 if p['ppg_code']==2 else 1 if p['ppg_code']==3 else 0):raise ValueError('PPG status/value mismatch')
    if p['walking_ms']>p['active_ms']+p['inactive_ms']:raise ValueError('counters')
    p['calibrated']=bool(p['flags']&1);p['imu_ready']=bool(p['flags']&2);p['motion_fresh']=bool(p['flags']&4)
    p['active']=bool(p['motion_flags']&1);p['walking']=bool(p['motion_flags']&2)
    return p

class Assembler:
    def __init__(self):self.reset();self.errors=0
    def reset(self):self.identity=None;self.parts={};self.started=0
    def feed(self,raw,now=None):
        now=time.monotonic() if now is None else now
        if len(raw)<7 or len(raw)>20 or raw[:2]!=b'P\x01':self.errors+=1;return None
        ident,index,total=struct.unpack('<HBB',raw[2:6])
        if total!=8 or index>=8 or len(raw)!=(8 if index==7 else 20):self.errors+=1;return None
        if self.identity!=ident or now-self.started>2:
            if self.parts:self.errors+=1
            self.identity=ident;self.parts={};self.started=now
        self.parts[index]=bytes(raw[6:])
        if len(self.parts)!=8:return None
        data=b''.join(self.parts[i] for i in range(8));self.parts={}
        try:
            p=decode(data)
            if p['seq']&65535!=ident:raise ValueError('fragment sequence')
            return p
        except ValueError:self.errors+=1;return None
