"""Local calendar aggregates. No extrapolation over missing samples."""
import math, json, datetime as dt
from zoneinfo import ZoneInfo
TZ=ZoneInfo('Australia/Brisbane')
FEEDS=('ac','desk','pc','audio')
LINKS=('wan','gateway','ap','lanSwitch','pcOnline')
UNITS={'power':{'W':1,'mW':.001,'kW':1000,'MW':1e6},'current':{'A':1,'mA':.001},
       'rate':{'Mbit/s':1,'Mbps':1,'Mb/s':1,'kbit/s':.001,'Kbit/s':.001,'bit/s':1e-6,
       'Gbit/s':1000,'MB/s':8,'kB/s':.008,'KB/s':.008,'B/s':8e-6,'KiB/s':.008192,'MiB/s':8.388608},
       'energy':{'kWh':1,'Wh':.001,'MWh':1000}}
def status(e):
    value=str(e.get('state','')).lower()
    if value in ('connected','online','on','home','up','true','1'):return 'Online'
    if value in ('disconnected','offline','off','not_home','down','false','0'):return 'Offline'
    return 'Unknown'
def stamp(e):
    try:return dt.datetime.fromisoformat((e.get('last_reported') or e.get('last_updated')).replace('Z','+00:00')).timestamp()
    except (ValueError,TypeError,AttributeError):return None
def read(e,kind,now,limit):
    try:
        v=float(e['state'])*UNITS[kind][e['attributes']['unit_of_measurement']]
        t=stamp(e)
        if math.isfinite(v) and v>=0 and (kind=='energy' or t and -60<=now-t<=limit):return v
    except (KeyError,TypeError,ValueError,OverflowError):pass
    return None
class History:
    def __init__(self,monitor):
        self.m=monitor
        self.path=monitor.path.with_name('usage81.json')
        try:self.data=json.loads(self.path.read_text())
        except (OSError,ValueError):self.data={}
        self.last=None;self.saved=0;self.cached={}
    def save(self):
        self.m.save(self.path,self.data)
    def links(self,now):
        states=self.data.setdefault('links',{})
        events=self.data.setdefault('changes',[])
        for k in LINKS:
            if not self.m.b.c['mapping'].get(k):continue
            s=status(self.m.get(k))
            if states.get(k)!=s:
                states[k]=s
                events.insert(0,[int(now),k,s])
                del events[180:]
                self.saved=0
    def capture(self,now):
        d=self.data
        local=dt.datetime.fromtimestamp(now,TZ)
        day=local.date().isoformat()
        prefs=self.m.prefs()
        interval=now-self.last if self.last is not None and 0<now-self.last<=35 else 0
        self.last=now
        values={}
        for i,k in enumerate(FEEDS+('download','upload')):
            rate=i>=4
            w=read(self.m.get(k if rate else k+'Power'),'rate' if rate else 'power',now,prefs['quiet']*60)
            a=None if rate else read(self.m.get(k+'Current'),'current',now,prefs['quiet']*60)
            values[k]=w,a
        daily=[read(self.m.get(k+'Daily'),'energy',now,0) for k in FEEDS]
        for series,key,keep in [('hours',local.strftime('%Y-%m-%d-%H'),49),('days',day,40),('months',day[:7],13)]:
            table=d.setdefault(series,{})
            bucket=table.setdefault(key,{})
            while len(table)>keep:del table[min(table)]
            if series=='days':
                for k,v in zip(FEEDS,daily):
                    if v is not None:bucket[k+'Daily']=v
            for k,(w,a) in values.items():
                if w is None and a is None:continue
                # sum, count, peak W, peak A, observed kWh, standby kWh, seconds
                row=bucket.setdefault(k,[0,0,None,None,0,0,0])
                if a is not None:row[3]=max(a,row[3] or 0)
                if w is None:continue
                row[0]+=w;row[1]+=1;row[2]=max(w,row[2] or 0)
                if k in FEEDS and interval and self.cached.get(k) is not None:
                    wh=(w+self.cached[k])*interval/7200000
                    row[4]+=wh;row[6]+=interval
                    if max(w,self.cached[k])<=prefs['standby']:row[5]+=wh
        self.cached={k:v[0] for k,v in values.items()}
        if now-self.saved>=300:self.save();self.saved=now
    def view(self,now):
        today=dt.datetime.fromtimestamp(now,TZ).date()
        def points(table,keys):
            rows=[]
            for key in keys:
                b=self.data.get(table,{}).get(key,{})
                item=[key]
                for k in FEEDS+('download','upload'):
                    a=b.get(k)
                    item.append([round(a[0]/a[1],3) if a[1] else None,a[2],a[3],round(a[4],6) if a[6] else None,round(a[5],6),a[6]] if a else None)
                rows.append(item)
            return rows
        old=self.data.get('days',{}).get((today-dt.timedelta(days=1)).isoformat(),{})
        return dict(day=points('hours',[f'{today}-{h:02}' for h in range(24)]),
            month=points('days',[today.replace(day=n).isoformat() for n in range(1,today.day+1)]),
            week=points('days',[(today-dt.timedelta(days=i)).isoformat() for i in range(today.weekday(),-1,-1)]),
            year=points('months',[f'{today.year}-{m:02}' for m in range(1,13)]),
            yesterday=[old.get(k+'Daily') for k in FEEDS],changes=self.data.get('changes',[])[:80])
    def reset(self,previous,valid):
        for k in FEEDS+('download','upload'):
            fields=[k+'Power',k+'Current',k+'Daily'] if k in FEEDS else [k]
            if any(previous.get(slot)!=valid.get(slot) for slot in fields):
                for table in ('hours','days','months'):
                    for row in self.data.get(table,{}).values():
                        row.pop(k,None);row.pop(k+'Daily',None)
                self.cached.pop(k,None)
        for k in LINKS:
            if previous.get(k)!=valid.get(k):self.data.get('links',{}).pop(k,None)
        self.save()
