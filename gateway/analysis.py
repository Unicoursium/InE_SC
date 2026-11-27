"""Coverage-aware, experimental behaviour summaries. No disease classifier."""
import datetime as dt
import math
import statistics

def iso(t):return dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
def day(t):return iso(t)[:10]

def window_delta(old,p,elapsed):
    if not old or old['boot']!=p['boot'] or not 0<elapsed<=3 or not p['motion_fresh'] or not old['motion_fresh']:return None
    if not p['calibrated'] or p['imu_errors']!=old['imu_errors'] or p['uptime_ms']<=old['uptime_ms']:return None
    keys=['active_ms','inactive_ms','walking_ms','steps','scratches','shakes']
    values=[p[k]-old[k] for k in keys]
    if min(values)<0 or values[0]+values[1]>elapsed*1000+1200:return None
    return values

class SleepCandidate:
    """Count only time AFTER 10min uninterrupted observed inactivity.
    Requires explicit wearing confirmation. Gaps, motion or quality issues reset.
    This is a conservative motion-derived proxy, never confirmed sleep.
    """
    def __init__(self):self.quiet_ms=0
    def update(self,delta,wearing):
        if not wearing or delta is None or delta[0]>0:
            self.quiet_ms=0;return 0
        before=self.quiet_ms;self.quiet_ms+=delta[1]
        return max(0,self.quiet_ms-600000)-max(0,before-600000)

class PulseStability:
    """Numerical stability is NOT contact detection or optical signal quality."""
    def __init__(self):self.reads=[];self.identity=None
    def update(self,p,t):
        if p['ppg_status'] not in ('OK','PARTIAL') or p['heart_rate'] is None or p['ppg_age_ms']>8000 or not p['motion_fresh'] or p['active']:
            self.reads=[];self.identity=None;return False
        identity=(p['boot'],p['uptime_ms']-p['ppg_age_ms'])
        if identity!=self.identity:
            measured=t-p['ppg_age_ms']/1000
            if self.reads and measured-self.reads[-1][0]>10:self.reads=[]
            self.reads.append((measured,p['heart_rate']));self.reads=self.reads[-5:];self.identity=identity
        return len(self.reads)>=5 and self.reads[-1][0]-self.reads[0][0]>=12 and max(v for _,v in self.reads)-min(v for _,v in self.reads)<=10

def baseline_assessment(history,today):
    prior=[d for d in history if d['date']<today and d.get('coverage_ms',0)>=21600000 and d.get('heart_samples',0)>=5 and d.get('temp_samples',0)>=30]
    current=next((d for d in history if d['date']==today),None)
    result={'score':None,'status':'unknown','baseline':{},'deviations':[],'baselineDays':len(prior),'requiredDays':3,'label':'Baseline accumulating','validated':False}
    if len(prior)<3 or not current or current['coverage_ms']<1800000 or current.get('heart_samples',0)<5:return result
    prior=prior[-7:];deviations=[]
    for key,label,scale in [('heart','Resting pulse',.2),('temp','Contact temperature',1.5),('active_fraction','Activity fraction',.2),('sleep_fraction','Possible-sleep fraction',.2)]:
        values=[d.get(key) for d in prior if d.get(key) is not None];value=current.get(key)
        if len(values)<3 or value is None:return result
        usual=statistics.median(values);difference=value-usual
        impact=min(1,abs(difference)/(scale if key!='heart' else max(1,usual*scale)))
        deviations.append(dict(key=key,label=label,current=value,baseline=usual,difference=difference,impact=impact))
    score=round(100*(1-sum(d['impact'] for d in deviations)/len(deviations)))
    result.update(score=score,status='watch' if score<70 else 'good',deviations=deviations,label='Personal-pattern similarity',baseline={d['key']:d['baseline'] for d in deviations})
    return result
