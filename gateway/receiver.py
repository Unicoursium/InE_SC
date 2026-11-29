#!/usr/bin/env python3
"""Local-only BLE receiver + Health-style dashboard. No USB reader or cloud."""
import asyncio,csv,datetime as dt,io,json,os,secrets,sqlite3,sys,threading,time,uuid,webbrowser
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlparse,parse_qs
from zoneinfo import ZoneInfo
from protocol import Assembler,SERVICE,CHARACTERISTIC,NAME,NAMES
ROOT=Path(__file__).resolve().parents[1]
TZ=ZoneInfo('Europe/London')
PORT=int(os.environ.get('PCDE_PORT','8766'))
DB=ROOT/'data/hardware.sqlite3'

def database(path=DB):
    db=sqlite3.connect(path);db.execute('PRAGMA journal_mode=WAL')
    db.execute('''CREATE TABLE IF NOT EXISTS packets(
      id INTEGER PRIMARY KEY, received REAL, day TEXT, session TEXT, boot INTEGER, seq INTEGER,
      active_delta INTEGER, inactive_delta INTEGER, walking_delta INTEGER, steps_delta INTEGER,
      scratch_delta INTEGER, shake_delta INTEGER, payload TEXT, UNIQUE(session,boot,seq))''')
    db.commit();return db

def deltas(old,p,elapsed):
    keys=['active_ms','inactive_ms','walking_ms','steps','scratches','shakes']
    if not old or old['boot']!=p['boot'] or not 0<elapsed<=3 or p['uptime_ms']<=old['uptime_ms']:return [0]*6
    d=[p[k]-old[k] for k in keys]
    if min(d)<0 or sum(d[:2])>elapsed*1000+1500:return [0]*6
    return d

class App:
    def __init__(self,path=DB):
        self.path=path;database(path).close();self.lock=threading.RLock();self.token=secrets.token_urlsafe(24)
        self.status='disconnected';self.message='打开蓝牙，扫描并连接 Pawprint_01。';self.devices={};self.device_list=[]
        self.desired=False;self.task=None;self.client=None;self.scanning=False;self.last=None;self.last_rx=0
        self.session=str(uuid.uuid4());self.packets=[];self.received=0;self.gaps=0;self.bad=0;self.reconnects=0;self.assembler=Assembler()
        self.loop=asyncio.new_event_loop();self.thread=threading.Thread(target=self.loop.run_forever,daemon=True);self.thread.start()
    def submit(self,coro):return asyncio.run_coroutine_threadsafe(coro,self.loop)
    async def scan(self):
        if self.desired or self.scanning:return
        with self.lock:self.scanning=True;self.message='正在扫描附近设备…'
        try:
            from bleak import BleakScanner
            found=await BleakScanner.discover(timeout=6,return_adv=True,service_uuids=[SERVICE])
            devices={};items=[]
            for device,adv in found.values():
                if SERVICE not in [s.lower() for s in adv.service_uuids]:continue
                if adv.local_name not in NAMES and device.name not in NAMES:continue
                devices[device.address]=device;items.append(dict(id=device.address,name=adv.local_name or device.name,rssi=adv.rssi))
            with self.lock:self.devices=devices;self.device_list=items;self.message=f'找到 {len(items)} 台 Pawprint_01。' if items else '未发现 Pawprint_01。确认板子已上传无线固件并保持供电。'
        except Exception as e:
            with self.lock:self.message='蓝牙扫描失败：'+str(e)+'。请检查系统设置 → 隐私与安全性 → 蓝牙。'
        finally:
            with self.lock:self.scanning=False
    def connect(self,identity):
        with self.lock:
            if self.desired or self.scanning:raise ValueError('请先等待当前扫描或连接完成')
            if identity not in self.devices:raise ValueError('请先扫描并选择 Pawprint_01')
            self.desired=True;self.status='connecting';self.message='正在连接 Pawprint_01…'
            self.last=None;self.last_rx=0;self.packets=[];self.received=self.gaps=self.bad=self.reconnects=0
            self.session=str(uuid.uuid4());self.assembler=Assembler()
            self.task=self.submit(self.run(self.devices[identity]))
    async def run(self,device):
        from bleak import BleakClient
        while self.desired:
            try:
                with self.lock:self.status='connecting' if not self.reconnects else 'reconnecting'
                async with BleakClient(device,timeout=20) as client:
                    self.client=client
                    if not client.services.get_service(SERVICE) or not client.services.get_characteristic(CHARACTERISTIC):raise ValueError('设备服务标识不匹配')
                    self.assembler=Assembler()
                    await client.start_notify(CHARACTERISTIC,self.on_notification)
                    with self.lock:self.status='connected';self.message='蓝牙已连接 · 每秒接收汇总 · 数据保存在本机'
                    connected_at=time.monotonic()
                    while self.desired and client.is_connected:
                        await asyncio.sleep(.25)
                        # A connected-but-silent link must not appear healthy forever.
                        if time.monotonic()-connected_at>8 and time.time()-self.last_rx>8:raise TimeoutError('超过 8 秒没有完整数据包')
            except asyncio.CancelledError:break
            except Exception as e:
                with self.lock:self.message='连接中断，正在重试：'+str(e)
            finally:self.client=None
            if self.desired:
                with self.lock:self.status='reconnecting';self.reconnects+=1
                await asyncio.sleep(3)
        with self.lock:self.status='disconnected';self.message='已停止接收；历史记录保留在本机。'
    async def disconnect(self):
        self.desired=False
        if self.client:
            try:await self.client.disconnect()
            except Exception:pass
        if self.task:self.task.cancel()
        with self.lock:self.status='disconnected';self.message='已停止接收；历史记录保留在本机。'
    def on_notification(self,_,raw):
        before=self.assembler.errors;p=self.assembler.feed(bytes(raw))
        with self.lock:self.bad+=self.assembler.errors-before
        if p is not None:self.ingest(p)
    def ingest(self,p,received=None):
        stamp=time.time() if received is None else received
        with self.lock:
            old=self.last
            if old and old['boot']==p['boot'] and p['seq']<=old['seq']:return
            d=deltas(old,p,stamp-self.last_rx)
            day=dt.datetime.fromtimestamp(stamp,TZ).date().isoformat()
            with database(self.path) as db:
                row=db.execute('INSERT OR IGNORE INTO packets(received,day,session,boot,seq,active_delta,inactive_delta,walking_delta,steps_delta,scratch_delta,shake_delta,payload) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(stamp,day,self.session,p['boot'],p['seq'],*d,json.dumps(p)))
                if not row.rowcount:return
            if old and old['boot']==p['boot']:self.gaps+=max(0,p['seq']-old['seq']-1)
            self.received+=1;self.last=p;self.last_rx=stamp;self.packets.append(dict(p,t=stamp));self.packets=self.packets[-300:]
    def snapshot(self,date=None):
        with self.lock:
            with database(self.path) as db:
                days=[dict(zip(['date','packets','active_ms','inactive_ms','walking_ms','steps','scratches','shakes'],r)) for r in db.execute('SELECT day,count(*),sum(active_delta),sum(inactive_delta),sum(walking_delta),sum(steps_delta),sum(scratch_delta),sum(shake_delta) FROM packets GROUP BY day ORDER BY day')]
                if date:
                    rows=db.execute('SELECT received,payload FROM packets WHERE day=? ORDER BY received DESC LIMIT 300',(date,)).fetchall()[::-1]
                    points=[dict(json.loads(p),t=t) for t,p in rows]
                else:points=list(self.packets)
            return dict(mode='history' if date else 'live',date=date,status=self.status,message=self.message,scanning=self.scanning,devices=self.device_list,name=NAME,received=self.received,gaps=self.gaps,bad=self.bad,reconnects=self.reconnects,last_rx=points[-1]['t'] if points else 0,latest=points[-1] if points else None,points=points,days=days)

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,obj,status=200,mime='application/json; charset=utf-8',extra=None):
        raw=obj if isinstance(obj,bytes) else json.dumps(obj,ensure_ascii=False).encode()
        self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(raw)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers();self.wfile.write(raw)
    def allowed(self):
        if self.headers.get('Host') not in [f'127.0.0.1:{self.server.server_port}',f'localhost:{self.server.server_port}']:
            self.send({'error':'仅允许本机访问'},403);return False
        return True
    def do_GET(self):
        if not self.allowed():return
        u=urlparse(self.path);q=parse_qs(u.query);app=self.server.app
        if u.path=='/api/state':return self.send(app.snapshot(q.get('date',[None])[0]))
        if u.path=='/api/export':
            buf=io.StringIO();w=csv.writer(buf);fields=['received_utc','session','boot','seq','uptime_ms','active_ms','inactive_ms','walking_ms','steps','scratches','shakes','temperature','temp_status','temp_age_ms','heart_rate','spo2','ppg_status','ppg_age_ms','imu_errors','temp_errors','ppg_errors']
            w.writerow(fields)
            with database(app.path) as db:
                rows=db.execute('SELECT received,session,payload FROM packets WHERE (? IS NULL OR day=?) ORDER BY received',(q.get('date',[None])[0],q.get('date',[None])[0]))
                for t,session,payload in rows:
                    p=json.loads(payload);p.update(received_utc=dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(),session=session);w.writerow([p.get(k) for k in fields])
            return self.send(b'\xef\xbb\xbf'+buf.getvalue().encode(),mime='text/csv; charset=utf-8',extra={'Content-Disposition':'attachment; filename="PCDE-01-wireless.csv"'})
        files={'/':'index.html','/style.css':'style.css','/app.js':'app.js'}
        if u.path not in files:return self.send({'error':'不存在'},404)
        path=ROOT/'web'/files[u.path];content=path.read_bytes()
        if u.path=='/':content=content.replace(b'__TOKEN__',app.token.encode())
        self.send(content,mime={'/':'text/html; charset=utf-8','/style.css':'text/css; charset=utf-8','/app.js':'text/javascript; charset=utf-8'}[u.path])
    def do_POST(self):
        if not self.allowed():return
        app=self.server.app
        if self.headers.get('X-PCDE-Token')!=app.token:return self.send({'error':'请刷新页面'},403)
        if self.headers.get('Origin') not in [None,f'http://127.0.0.1:{self.server.server_port}',f'http://localhost:{self.server.server_port}']:return self.send({'error':'来源不允许'},403)
        try:
            n=int(self.headers.get('Content-Length',0))
            if not 0<=n<=2048:raise ValueError('请求过大')
            body=json.loads(self.rfile.read(n) or b'{}')
            if self.path=='/api/scan':app.submit(app.scan())
            elif self.path=='/api/connect':app.connect(body.get('id'))
            elif self.path=='/api/disconnect':app.submit(app.disconnect())
            else:return self.send({'error':'不存在'},404)
            self.send({'ok':True})
        except (ValueError,TypeError) as e:self.send({'error':str(e)},400)

def main():
    app=App();server=ThreadingHTTPServer(('127.0.0.1',PORT),Handler);server.app=app
    print(f'PCDE Wireless http://127.0.0.1:{PORT}/',flush=True)
    if '--open' in sys.argv:webbrowser.open(f'http://127.0.0.1:{PORT}/')
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        app.submit(app.disconnect()).result(timeout=5);server.server_close();app.loop.call_soon_threadsafe(app.loop.stop)
if __name__=='__main__':main()
