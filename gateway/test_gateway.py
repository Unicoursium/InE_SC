import copy,json,os,sqlite3,sys,tempfile,time,unittest
from pathlib import Path
from unittest.mock import patch
from analysis import SleepCandidate,PulseStability,baseline_assessment,window_delta,day
from cloud import CloudOutbox,telemetry_rows
from server import Gateway
from receiver import database

def reading(**changes):
 p=dict(boot=1,seq=1,uptime_ms=1000,calibrated=True,imu_ready=True,motion_fresh=True,active=False,walking=False,imu_errors=0,temp_errors=0,ppg_errors=0,active_ms=0,inactive_ms=1000,walking_ms=0,steps=0,scratches=0,shakes=0,temperature=25,temp_status='OK',temp_age_ms=100,ppg_status='OK',ppg_age_ms=200,heart_rate=80,spo2=98,ppg_version=256,chip=106)
 p.update(changes);return p
class AnalysisTests(unittest.TestCase):
 def test_sleep_needs_wearing_and_no_gap(self):
  s=SleepCandidate()
  for _ in range(700):self.assertEqual(s.update([0,1000,0,0,0,0],False),0)
  for _ in range(600):self.assertEqual(s.update([0,1000,0,0,0,0],True),0)
  self.assertEqual(s.update([0,1000,0,0,0,0],True),1000)
  s.update(None,True);self.assertEqual(s.quiet_ms,0)
  s.update([1000,0,0,0,0,0],True);self.assertEqual(s.quiet_ms,0)
 def test_independent_pulse_readings(self):
  s=PulseStability();p=reading(uptime_ms=10000)
  for _ in range(30):self.assertFalse(s.update(p,100))
  for i in range(4):result=s.update(reading(uptime_ms=14000+i*4000,heart_rate=81+i),104+i*4)
  self.assertTrue(result)
  self.assertFalse(s.update(reading(active=True),120))
 def test_gap_reboot_quality_reject(self):
  old=reading();new=reading(seq=2,uptime_ms=2000,inactive_ms=2000)
  self.assertEqual(window_delta(old,new,1),[0,1000,0,0,0,0])
  self.assertIsNone(window_delta(old,new,4));self.assertIsNone(window_delta(old,reading(boot=2),1));self.assertIsNone(window_delta(old,reading(imu_errors=1),1))
 def test_baseline_requires_real_historical_coverage(self):
  self.assertIsNone(baseline_assessment([], '2026-11-18')['score'])
  rows=[dict(date=f'2026-11-{d}',coverage_ms=21600000,heart_samples=10,temp_samples=100,heart=80,temp=30,active_fraction=.2,sleep_fraction=.4) for d in [15,16,17,18]]
  self.assertEqual(baseline_assessment(rows,'2026-11-18')['score'],100)
  rows[-1]['coverage_ms']=1000;self.assertIsNone(baseline_assessment(rows,'2026-11-18')['score'])
 def test_cloud_times_and_missing(self):
  p=reading(uptime_ms=10000,temp_age_ms=1000,ppg_age_ms=3000)
  rows=telemetry_rows(p,1000,None,None,False);self.assertEqual(len(rows),1);self.assertNotIn('stepsToday',rows[0]);self.assertNotIn('heartBpm',rows[0])
  rows=telemetry_rows(p,1000,5,0,True);self.assertEqual(len(rows),3);self.assertNotEqual(rows[0]['recordedAt'],rows[1]['recordedAt']);self.assertNotIn('spo2',rows[1])
class GatewayTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.app=Gateway(Path(self.tmp.name)/'hardware.db')
 def tearDown(self):
  self.app.shutdown.set();self.app.loop.call_soon_threadsafe(self.app.loop.stop);self.app.thread.join();self.app.loop.close();self.tmp.cleanup()
 def test_real_flow_no_demo_no_sleep_on_table(self):
  self.app.status='connected';stamp=time.time()
  self.app.ingest(reading(),stamp);self.app.ingest(reading(seq=2,uptime_ms=2000,inactive_ms=2000,steps=2),stamp+1)
  self.app.ingest(reading(seq=2,uptime_ms=2000,inactive_ms=2000,steps=2),stamp+1)
  s=self.app.app_state();self.assertEqual(s['snapshot']['steps'],2);self.assertEqual(s['snapshot']['temp'],25);self.assertEqual(s['snapshot']['heart'],80);self.assertFalse(s['snapshot']['heartStable']);self.assertIsNone(s['snapshot']['sleep']);self.assertIsNone(s['snapshot']['score']);self.assertFalse(s['snapshot']['simulated']);self.assertEqual(s['link']['received'],2)
 def test_cloud_is_opt_in_persistent_and_credential_scoped(self):
  c=self.app.cloud;item=dict(sampleId='test-1',recordedAt='2026-11-18T00:00:00.000Z',heartBpm=80)
  c.enqueue([item],100);self.assertEqual(c.status()['counts'],{})
  c.configure('x'*40,True);self.assertEqual(os.stat(c.secret).st_mode&0o777,0o600)
  c.enqueue([item],101);c.enqueue([item],162);self.assertEqual(c.status()['counts']['pending'],1)
  class Response:returncode=0;stdout=json.dumps(dict(sampleId='test-1',accepted=1))+'\n201'
  with patch('cloud.subprocess.run',return_value=Response()) as run:c.tick(200)
  self.assertEqual(c.status()['counts']['sent'],1)
  self.assertNotIn('x'*40,' '.join(run.call_args.args[0]))
  c.configure('y'*40,True);self.assertEqual(c.status()['counts'],{})
 def test_cloud_401_blocks_without_losing_payload(self):
  c=self.app.cloud;c.configure('z'*40,True);c.enqueue([{'sampleId':'a'}],100)
  class Response:returncode=0;stdout='{}\n401'
  with patch('cloud.subprocess.run',return_value=Response()):c.tick(100)
  self.assertEqual(c.status()['counts']['blocked'],1)
 def test_cloud_respects_retry_after(self):
  c=self.app.cloud;c.configure('q'*40,True);c.enqueue([{'sampleId':'rate'}],100)
  class Response:returncode=0;stdout='HTTP/2 429\nRetry-After: 120\n\n{}\n429'
  with patch('cloud.subprocess.run',return_value=Response()):c.tick(100)
  with self.app.factory() as connection:at=connection.execute("select next_try from cloud_outbox where id='rate'").fetchone()[0]
  self.assertEqual(at,220)
 def test_changing_key_during_request_keeps_old_queue_isolated(self):
  c=self.app.cloud;c.configure('a'*40,True);credential=c.credential;c.enqueue([{'sampleId':'old'}],100)
  class Response:returncode=0;stdout=json.dumps(dict(sampleId='old',accepted=1))+'\n201'
  def send(*args,**kwargs):c.configure('b'*40,True);return Response()
  with patch('cloud.subprocess.run',side_effect=send):c.tick(100)
  with self.app.factory() as connection:row=connection.execute('select status from cloud_outbox where credential=?',(credential,)).fetchone()
  self.assertEqual(row[0],'sent');self.assertEqual(c.status()['counts'],{})
if __name__=='__main__':unittest.main()

