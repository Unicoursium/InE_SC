"""Opt-in HTTPS outbox for the existing PawPrint telemetry contract."""
import hashlib,json,os,re,subprocess,time
from email.utils import parsedate_to_datetime
from pathlib import Path
from analysis import iso
ENDPOINT='https://pawprint-health.zipeiweng453524.chatgpt.site/api/v1/telemetry'

def telemetry_rows(p,t,today_steps,sleep_hours,stable):
    out=[];base=f"PCDE-01-{p['boot']:08x}"
    def add(metric,at,values):out.append(dict(sampleId=f'{base}-{metric}-{at}',recordedAt=iso(t-(p['uptime_ms']-at)/1000),**values))
    if p['temp_status']=='OK' and p['temperature'] is not None and p['temp_age_ms']<=3000:
        add('temp',p['uptime_ms']-p['temp_age_ms'],{'skinTemperatureC':p['temperature']})
    if stable and p['heart_rate'] is not None and p['heart_rate']<=400:
        add('heart',p['uptime_ms']-p['ppg_age_ms'],{'heartBpm':p['heart_rate']})
    if today_steps is not None:
        values={'stepsToday':int(today_steps)}
        if sleep_hours is not None:values['estimatedSleepHoursToday']=round(sleep_hours,6)
        add('daily',p['uptime_ms'],values)
    return out

class CloudOutbox:
    def __init__(self,db_factory,secret):
        self.db_factory=db_factory;self.secret=Path(secret);self.token='';self.enabled=False;self.error='';self.last_enqueued=0
        if self.secret.exists():
            config=json.loads(self.secret.read_text());self.token=config.get('token','');self.enabled=config.get('enabled',False)
        with db_factory() as db:db.execute('CREATE TABLE IF NOT EXISTS cloud_outbox(credential TEXT,id TEXT,payload TEXT,status TEXT,attempts INTEGER DEFAULT 0,next_try REAL DEFAULT 0,PRIMARY KEY(credential,id))')
    @property
    def credential(self):return hashlib.sha256(self.token.encode()).hexdigest() if self.token else ''
    def configure(self,token=None,enabled=False):
        if token is not None:
            if not isinstance(token,str) or len(token)>512 or len(token)<16 or any(c.isspace() for c in token):raise ValueError('请输入有效的设备上传密钥')
            self.token=token
        if enabled and not self.token:raise ValueError('先在正式 App 创建设备上传密钥')
        self.enabled=bool(enabled);self.error=''
        self.secret.parent.mkdir(parents=True,exist_ok=True)
        fd=os.open(self.secret,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
        with os.fdopen(fd,'w') as f:json.dump(dict(token=self.token,enabled=self.enabled),f)
        os.chmod(self.secret,0o600)
    def enqueue(self,items,now):
        if not self.enabled or now-self.last_enqueued<60:return
        self.last_enqueued=now
        with self.db_factory() as db:
            for item in items:db.execute('INSERT OR IGNORE INTO cloud_outbox(credential,id,payload,status) VALUES(?,?,?,?)',(self.credential,item['sampleId'],json.dumps(item,sort_keys=True),'pending'))
    def status(self):
        with self.db_factory() as db:counts=dict(db.execute('SELECT status,count(*) FROM cloud_outbox WHERE credential=? GROUP BY status',(self.credential,)).fetchall())
        return dict(enabled=self.enabled,configured=bool(self.token),endpoint=ENDPOINT,counts=counts,error=self.error)
    def tick(self,now=None):
        now=time.time() if now is None else now
        if not self.enabled:return
        token=self.token;credential=hashlib.sha256(token.encode()).hexdigest()
        with self.db_factory() as db:row=db.execute("SELECT id,payload,attempts FROM cloud_outbox WHERE credential=? AND status='pending' AND next_try<=? ORDER BY rowid LIMIT 1",(credential,now)).fetchone()
        if not row:return
        identity,payload,attempts=row
        # Secret and request body go through stdin, never process arguments or logs.
        config='\n'.join(['silent','show-error','dump-header = "-"','max-time = 12','request = "POST"','url = '+json.dumps(ENDPOINT),'header = '+json.dumps('Authorization: Bearer '+token),'header = "Content-Type: application/json"','data = '+json.dumps(payload),'write-out = "\\n%{http_code}"'])+'\n'
        try:
            r=subprocess.run(['/usr/bin/curl','--config','-'],input=config,text=True,capture_output=True,timeout=15)
            code=int(r.stdout.rsplit('\n',1)[-1]) if r.returncode==0 else 0
            raw=r.stdout.rsplit('\n',1)[0];headers='';retry_after=0
            while raw.startswith('HTTP/') and '\n\n' in raw:
                headers,raw=raw.split('\n\n',1)
            match=re.search(r'(?im)^Retry-After:\s*(.+)$',headers)
            if match:
                value=match.group(1).strip()
                try:retry_after=int(value) if value.isdigit() else max(0,parsedate_to_datetime(value).timestamp()-now)
                except (ValueError,TypeError):retry_after=0
            body=json.loads(raw) if code in (200,201) else {}
            accepted=code in (200,201) and body.get('sampleId')==identity and (body.get('accepted')==1 or body.get('duplicate') is True)
        except (ValueError,subprocess.TimeoutExpired):code=0;accepted=False;retry_after=0
        status='sent' if accepted else 'blocked' if code in (400,401,403,409,413,415) else 'pending'
        self.error='' if accepted else f'云端未确认：HTTP {code or "网络失败"}；保留原记录与 ID。'
        with self.db_factory() as db:db.execute('UPDATE cloud_outbox SET status=?,attempts=?,next_try=? WHERE credential=? AND id=?',(status,attempts+1,now+(max(60,retry_after,min(3600,2**min(attempts+1,12))) if code==429 else min(60,2**min(attempts+1,6))),credential,identity))
