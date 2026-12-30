"""Bounded local audit history and conservative Home Assistant health checks."""
import math, re, json, time, asyncio
from datetime import datetime
from zoneinfo import ZoneInfo
from collections import deque

GROUPS={
 'Dell host':{'hostCpu':'CPU','hostRam':'RAM','hostDisk':'SSD','hostBoot':'Last boot / uptime'},
 'UniFi':{'gateway':'Gateway','wan':'Internet','ap':'Access point','lanSwitch':'Network switch','clients':'Connected clients','latency':'WAN latency','download':'Download','upload':'Upload'},
 'Studio PC':{'pcOnline':'Power status','pcCpu':'CPU','pcRam':'RAM','pcDisk':'Disk','pcTemp':'CPU temperature','pcBoot':'Last boot / uptime'}}
SENSORS={k:('binary_sensor','device_tracker','sensor') for group in GROUPS.values() for k in group}
SENSORS.update(wake=('button',),release=('update',),tapo=('sensor',))
PRESETS=['Studio Open','Studio Close','Working','Presentation','Away','Night']
DEFAULTS=[['on','on','cool',''],['off','off','off',''],['on','on','cool',''],['off','on','keep',''],['off','off','off','arm_away'],['off','off','keep','arm_home']]
def defaults():
    return dict(rate=0,supply=0,threshold=0,entry=0,exit=0,quiet=15,notify='',recover=False,aliases={},
        scenes=[dict(name=n,lights=a,audio=b,ac=c,arm=d,temp=16,fan='high') for n,(a,b,c,d) in zip(PRESETS,DEFAULTS)])
def clean(p,slots):
    if not isinstance(p,dict):raise ValueError('Invalid preferences')
    result=defaults()
    for k,lo,hi in [('rate',0,100),('supply',0,100),('threshold',0,100000),('entry',0,3600),('exit',0,3600),('quiet',5,1440)]:
        v=p.get(k,result[k])
        if type(v) not in (float,int) or not math.isfinite(v) or not lo<=v<=hi:raise ValueError('Check '+k)
        result[k]=v
    target=p.get('notify','')
    if not isinstance(target,str) or not re.fullmatch(r'(?:mobile_app_[a-z0-9_]{1,100})?',target):raise ValueError('Use a mobile_app_ notification action')
    result.update(notify=target,recover=p.get('recover') is True)
    for k,v in p.get('aliases',{}).items():
        if k not in slots or not isinstance(v,list) or len(v)!=2 or not all(isinstance(s,str) for s in v):raise ValueError('Invalid device label')
        result['aliases'][k]=[v[0].strip()[:36],v[1][:6]]
    scenes=p.get('scenes',result['scenes'])
    if len(scenes)!=6:raise ValueError('Expected six scenes')
    for dest,s in zip(result['scenes'],scenes):
        for k,allowed in dict(lights=['on','off','keep'],audio=['on','off','keep'],ac=['cool','off','keep'],fan=['auto','high','low','keep'],arm=['','arm_home','arm_away']).items():
            if s[k] not in allowed:raise ValueError('Invalid scene option')
            dest[k]=s[k]
        if type(s['temp']) not in (float,int) or not 10<=s['temp']<=35:raise ValueError('Check scene temperature')
        dest.update(name=str(s['name']).strip()[:30] or dest['name'],temp=s['temp'])
    return result

class Monitor:
    def __init__(self,b,path,save):
        self.b=b;self.path=path;self.save=save;self.bad=None;self.latched=False;self.lastwake=0
        self.data=json.loads(path.read_text()) if path.exists() else {}
        self.data.setdefault('log',[]);self.data.setdefault('events',[])
        self.series=deque(maxlen=120);self.sample=0
    def write(self):self.save(self.path,self.data)
    def log(self,text):
        self.data['log'].insert(0,[int(time.time()),text]);del self.data['log'][100:];self.write()
    def event(self,event):
        if event['slot']=='alarm' and event['state']=='triggered':self.latched=True
        self.data['events'].insert(0,event);del self.data['events'][250:];self.write()
    def get(self,k):return self.b.states.get(self.b.c.get('mapping',{}).get(k),{})
    def prefs(self):return self.b.c.get('prefs') or defaults()
    def view(self):
        return dict(groups=GROUPS,prefs=self.prefs(),log=self.data['log'][:30],events=self.data['events'][:50],
                    peak=self.data.get('peak'),high=self.data.get('high',False),trend=list(self.series))
    def power(self):
        total=0
        for key in ('acPower','deskPower','audioPower'):
            e=self.get(key)
            try:
                w=float(e['state'])*{'mW':.001,'W':1,'kW':1000,'MW':1e6}[e['attributes']['unit_of_measurement']]
                stamp=datetime.fromisoformat((e.get('last_reported') or e.get('last_updated')).replace('Z','+00:00')).timestamp()
                if not math.isfinite(w) or w<0 or time.time()-stamp>self.prefs()['quiet']*60:return None
                total+=w
            except (KeyError,TypeError,ValueError,AttributeError):return None
        return round(total,2)
    async def alert(self,critical=False):
        target=self.prefs()['notify']
        if not target:return
        payload={'title':'Studio Control','message':'Studio alarm triggered' if critical else 'Studio power above your threshold'}
        if critical:payload['data']={'push':{'sound':{'name':'default','critical':1,'volume':1.0}}}
        try:
            await self.b.service('notify',target,payload)
            self.log(('Alarm' if critical else 'Demand')+' notification requested')
        except Exception:self.log('Notification failed. Check the mobile app action.')
    async def tick(self):
        now=time.time();p=self.prefs();d=self.data
        if not self.b.online:
            self.bad=None;return
        triggered=self.get('alarm').get('state')
        if self.latched or (triggered=='triggered' and not d.get('alarm')):
            self.latched=False;d['alarm']=True;self.write()
            await self.alert(True)
        elif triggered and triggered not in ('unknown','unavailable','triggered') and d.get('alarm'):
            d['alarm']=False;self.write()
        if now-self.sample>=15:
            self.sample=now;w=self.power()
            day=datetime.fromtimestamp(now,ZoneInfo('Australia/Brisbane')).date().isoformat()
            if d.get('day')!=day:
                d.update(day=day,peak=None);self.write()
            self.series.append([int(now),w])
            if w is not None:
                if not d['peak'] or w>d['peak'][0]:
                    d['peak']=[w,int(now)];self.write()
                high=bool(p['threshold'] and w>=p['threshold'])
                if high!=d.get('high',False):
                    d['high']=high;self.log('High demand' if high else 'Demand cleared')
                    if high and now-d.get('lastAlert',0)>=900:
                        d['lastAlert']=now;self.write();await self.alert()
        e=self.get('tapo')
        if not (self.b.online and p==self.prefs() and self.b.last_reply and now-self.b.last_reply<25 and p['recover'] and self.b.online and self.get('alarm').get('state')=='disarmed' and e.get('state')=='unavailable'):
            self.bad=None;return
        if self.bad is None:self.bad=now
        if now-self.bad<300 or now-d.get('reload',0)<3600:return
        d['reload']=now;self.bad=None;self.log('Tapo recovery requested')
        try:
            await self.b.service('homeassistant','reload_config_entry',{'entity_id':e['entity_id']})
            self.log('Reload accepted. Verify device reports.')
        except Exception:self.log('Tapo reload failed')
    async def run(self):
        while True:
            try:await self.tick()
            except Exception as exc:print('Monitor error',type(exc).__name__,flush=True)
            await asyncio.sleep(2)
