#!/usr/bin/env python3
import asyncio,csv,datetime as dt,io,json,mimetypes,os,sqlite3,threading,time,webbrowser
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse
from receiver import App as Receiver,Handler as ReceiverHandler,database
from analysis import iso,day,window_delta,SleepCandidate,PulseStability,baseline_assessment
from cloud import CloudOutbox,telemetry_rows
ROOT=Path(__file__).resolve().parents[1];DB=ROOT/'data/hardware.sqlite3';PORT=8767

def db():return database(DB)
class Gateway(Receiver):
    def __init__(self,path=DB):
        super().__init__(path);self.sleep=SleepCandidate();self.pulse=PulseStability();self.stable=False
        self.factory=lambda:database(self.path)
        with self.factory() as connection:
            connection.execute('CREATE INDEX IF NOT EXISTS packet_day ON packets(day)')
            connection.execute('CREATE TABLE IF NOT EXISTS gateway_settings(id INTEGER PRIMARY KEY,body TEXT)')
            connection.execute('''CREATE TABLE IF NOT EXISTS observations(boot INTEGER,seq INTEGER,received REAL,day TEXT,wearing INTEGER,
                active_ms INTEGER,inactive_ms INTEGER,walking_ms INTEGER,steps INTEGER,scratches INTEGER,shakes INTEGER,sleep_ms INTEGER,
                temperature REAL,heart REAL,heart_read_id INTEGER,temp_read_id INTEGER,PRIMARY KEY(boot,seq))''')
            connection.execute('CREATE INDEX IF NOT EXISTS observation_day ON observations(day,wearing)')
            row=connection.execute('SELECT body FROM gateway_settings WHERE id=1').fetchone()
        self.config=json.loads(row[0]) if row else dict(wearing=False)
        self.cloud=CloudOutbox(self.factory,self.path.parent/'.upload-secret.json');self.shutdown=threading.Event()
        threading.Thread(target=self.cloud_loop,daemon=True).start()
    def configure(self,body):
        if set(body)-{'wearing'} or not isinstance(body.get('wearing'),bool):raise ValueError('wearing 必须为布尔值')
        with self.lock:
            self.config=dict(wearing=body['wearing']);self.sleep=SleepCandidate();self.pulse=PulseStability();self.stable=False
            with self.factory() as connection:connection.execute('INSERT OR REPLACE INTO gateway_settings VALUES(1,?)',(json.dumps(self.config),))
    def ingest(self,p,received=None):
        stamp=time.time() if received is None else received
        with self.lock:
            old=self.last;previous=self.last_rx;count=self.received
            super().ingest(p,stamp)
            if self.received==count:return
            wearing=self.config['wearing'];delta=window_delta(old,p,stamp-previous)
            sleep_ms=self.sleep.update(delta,wearing);self.stable=self.pulse.update(p,stamp)
            values=delta or [0]*6
            temperature=p['temperature'] if p['temp_status']=='OK' and p['temp_age_ms']<=3000 else None
            heart=p['heart_rate'] if self.stable else None
            with self.factory() as connection:
                connection.execute('INSERT OR IGNORE INTO observations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(p['boot'],p['seq'],stamp,day(stamp),int(wearing),*values,sleep_ms,temperature,heart,p['uptime_ms']-p['ppg_age_ms'] if heart is not None else None,p['uptime_ms']-p['temp_age_ms'] if temperature is not None else None))
            summary=self.daily();today=next((d for d in summary if d['date']==day(stamp)),{})
            self.cloud.enqueue(telemetry_rows(p,stamp,today.get('steps') if wearing else None,today.get('sleep') if wearing else None,self.stable),stamp)
    def cloud_loop(self):
        while not self.shutdown.wait(1):
            try:self.cloud.tick()
            except Exception:self.cloud.error='上传暂时失败，队列保留。'
    def daily(self,wearing_only=False):
        with self.factory() as connection:
            rows=connection.execute('''SELECT day,sum(active_ms),sum(inactive_ms),sum(walking_ms),sum(steps),sum(sleep_ms),
                avg(heart),avg(temperature),count(DISTINCT CASE WHEN heart IS NOT NULL THEN boot||':'||heart_read_id END),
                count(DISTINCT CASE WHEN temperature IS NOT NULL THEN boot||':'||temp_read_id END),sum(CASE WHEN wearing=1 THEN active_ms+inactive_ms ELSE 0 END)
                FROM observations WHERE (?=0 OR wearing=1) GROUP BY day ORDER BY day''',(int(wearing_only),)).fetchall()
        return [dict(date=r[0],active_ms=r[1],inactive_ms=r[2],walking_ms=r[3],steps=r[4],sleep=r[5]/3600000 if r[10]>0 else None,heart=r[6],temp=r[7],heart_samples=r[8],temp_samples=r[9],coverage_ms=r[1]+r[2],wearing_ms=r[10],active_fraction=r[1]/max(1,r[1]+r[2]),sleep_fraction=r[5]/max(1,r[10]) if r[10] else None) for r in rows]
    def app_state(self):
        with self.lock:
            raw=super().snapshot();now=time.time();p=self.last;fresh=raw['status']=='connected' and now-self.last_rx<3
            history=self.daily();today=next((d for d in history if d['date']==day(now)),None);assessment=baseline_assessment(self.daily(True),day(now))
            heart=p['heart_rate'] if p and fresh and p['ppg_status'] in ('OK','PARTIAL') and p['ppg_age_ms']<=8000 else None
            temp=p['temperature'] if p and fresh and p['temp_status']=='OK' and p['temp_age_ms']<=3000 else None
            steps=today['steps'] if today else None;sleep=today['sleep'] if today and self.config['wearing'] else None
            if not fresh or not self.config['wearing']:assessment.update(score=None,status='unknown')
            base={'heart':heart,'temp':temp,'steps':steps,'sleep':sleep,'source':'device','hardware':True,'simulated':False,'scenario':None,
                  'heartStable':bool(fresh and self.stable),'measurementQuality':{'heart':'numerically_stable' if fresh and self.stable else 'provisional' if heart is not None else 'unavailable'},'wearing':self.config['wearing'],'connected':fresh,'stale':not fresh,'availability':'available' if all(v is not None for v in [heart,temp,steps,sleep]) else 'partial' if any(v is not None for v in [heart,temp,steps,sleep]) else 'unavailable',
                  'updatedAt':iso(self.last_rx) if p else None,'metricUpdatedAt':{'heart':iso(self.last_rx-p['ppg_age_ms']/1000) if heart is not None else None,'temp':iso(self.last_rx-p['temp_age_ms']/1000) if temp is not None else None,'steps':iso(self.last_rx) if today and p else None,'sleep':iso(self.last_rx) if sleep is not None and p else None},
                  'activityActive':bool(p and p['motion_fresh'] and p['active']),'dayTimezone':'UTC','history':history,'segments':self.sleep_segments(now),'baseline':assessment['baseline'],'deviations':assessment['deviations'],'score':assessment['score'],'status':assessment['status'],'assessment':assessment,'observedSigns':[],'observationSource':'device',
                  'triage':{'level':assessment['status'],'emergencySigns':[],'reasons':['experimental_baseline_comparison' if assessment['score'] is not None else 'baseline_unavailable']}}
            return dict(snapshot=base,link={k:v for k,v in raw.items() if k not in ['points','latest']},raw=p,wearing=self.config['wearing'],pulseStable=bool(fresh and self.stable),quietMs=self.sleep.quiet_ms,cloud=self.cloud.status())
    def sleep_segments(self,now):
        with self.factory() as connection:rows=connection.execute('SELECT received,sleep_ms FROM observations WHERE day=? AND sleep_ms>0 ORDER BY received',(day(now),)).fetchall()
        bouts=[]
        for stamp,msec in rows:
            start=stamp-msec/1000
            if bouts and start-bouts[-1][1]<3:bouts[-1][1]=stamp
            else:bouts.append([start,stamp])
        return [dict(start=dt.datetime.fromtimestamp(a,dt.timezone.utc).strftime('%H:%M'),end=dt.datetime.fromtimestamp(b,dt.timezone.utc).strftime('%H:%M')) for a,b in bouts if int(a/60)<int(b/60)]

class Handler(ReceiverHandler):
    def do_GET(self):
        if not self.allowed():return
        path=urlparse(self.path).path;app=self.server.app
        if path=='/api/hardware/state':return self.send(app.app_state())
        if path=='/api/hardware/export':
            buf=io.StringIO();w=csv.writer(buf)
            with app.factory() as connection:
                cur=connection.execute('SELECT * FROM observations ORDER BY received');w.writerow([c[0] for c in cur.description]);w.writerows(cur)
            return self.send(b'\xef\xbb\xbf'+buf.getvalue().encode(),mime='text/csv; charset=utf-8',extra={'Content-Disposition':'attachment; filename="PCDE-real-observations.csv"'})
        if path=='/api/capabilities':return self.send(dict(configured=False,authenticated=False,chat=False,transcription=False,hardwareLocal=True))
        if path=='/api/auth/status':return self.send(dict(configured=False,session=None))
        if path.startswith('/api/'):return self.send(dict(code='local_gateway',message='本地硬件联调模式；账号、AI 和医院服务请使用软件组正式部署。'),503)
        target=(ROOT/'dist'/('index.html' if path=='/' else path.lstrip('/'))).resolve();base=(ROOT/'dist').resolve()
        if base not in target.parents or any(part.startswith('.') for part in target.relative_to(base).parts) or 'server' in target.relative_to(base).parts:return self.send({'error':'不存在'},404)
        if not target.is_file():return self.send({'error':'不存在'},404)
        content=target.read_bytes()
        if target.name=='index.html':content=content.replace(b'<head>',b'<head><meta name="pcde-local-token" content="'+app.token.encode()+b'">')
        self.send(content,mime=mimetypes.guess_type(target.name)[0] or 'application/octet-stream')
    def do_POST(self):
        if not self.allowed():return
        app=self.server.app
        if self.headers.get('X-PCDE-Token')!=app.token:return self.send({'error':'请刷新页面'},403)
        origin=self.headers.get('Origin')
        if origin not in (None,f'http://127.0.0.1:{self.server.server_port}',f'http://localhost:{self.server.server_port}'):return self.send({'error':'来源不允许'},403)
        try:
            length=int(self.headers.get('Content-Length',0))
            if not 0<=length<=4096:raise ValueError('请求过大')
            data=json.loads(self.rfile.read(length) or b'{}')
            if self.path=='/api/hardware/scan':app.submit(app.scan())
            elif self.path=='/api/hardware/connect':app.connect(data.get('id'))
            elif self.path=='/api/hardware/disconnect':app.submit(app.disconnect())
            elif self.path=='/api/hardware/wearing':app.configure(data)
            elif self.path=='/api/hardware/cloud':
                if set(data)-{'token','enabled'} or not isinstance(data.get('enabled'),bool):raise ValueError('无效配置')
                app.cloud.configure(data.get('token'),data['enabled'])
            else:return self.send({'error':'不存在'},404)
            self.send({'ok':True})
        except (ValueError,TypeError) as e:self.send({'error':str(e)},400)

def main():
    DB.parent.mkdir(parents=True,exist_ok=True);app=Gateway();server=ThreadingHTTPServer(('127.0.0.1',PORT),Handler);server.app=app
    print(f'PawPrint real hardware http://127.0.0.1:{PORT}/',flush=True)
    if '--open' in __import__('sys').argv:webbrowser.open(f'http://127.0.0.1:{PORT}/')
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        app.shutdown.set();app.submit(app.disconnect()).result(timeout=5);server.server_close();app.loop.call_soon_threadsafe(app.loop.stop)
if __name__=='__main__':main()
