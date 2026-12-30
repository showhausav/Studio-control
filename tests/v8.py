import asyncio, json, pathlib, tempfile, time, sys
from datetime import datetime, timezone
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'studio_control'))
import bridge,monitor
async def main():
 with tempfile.TemporaryDirectory() as d:
    bridge.CONFIG=pathlib.Path(d)/'mappings.json'
    b=bridge.Bridge({'mapping':{}});b.online=True;b.last_reply=time.time()
    calls=[]
    async def service(*a):calls.append(a)
    b.service=service
    p=monitor.defaults()
    p.update(threshold=1000,notify='mobile_app_test',recover=True)
    m={}
    def put(k,domain,state,**attrs):
        eid=domain+'.'+k.lower()
        m[k]=eid
        b.states[eid]=dict(entity_id=eid,state=state,attributes=attrs,last_reported=datetime.now(timezone.utc).isoformat())
    put('alarm','alarm_control_panel','armed_away')
    put('tapo','sensor','unavailable',device_class='power')
    put('wake','button','unknown')
    for k,v in zip(bridge.FEEDS,[500,500,360,100]):put(k+'Power','sensor',str(v),device_class='power',unit_of_measurement='W')
    b.update_mapping(dict(mapping=m,prefs=p,basePrefs=monitor.defaults()))
    h=b.monitor
    await h.tick()
    assert len(calls)==1 and calls[0][:2]==('notify','mobile_app_test')
    assert h.data['peak'][0]==1100 and h.bad is None
    h.get('alarm')['state']='triggered'
    await h.tick();await h.tick()
    assert len(calls)==2 and calls[-1][2]['data']['push']['sound']['critical']==1
    h.get('alarm')['state']='disarmed'
    await h.tick();assert h.bad and len(calls)==2
    h.bad-=301;await h.tick();assert calls[-1]==('homeassistant','reload_config_entry',{'entity_id':'sensor.tapo'})
    h.bad=time.time()-301;await h.tick();assert len(calls)==3
    h.get('deskPower')['last_reported']='2000-01-01T00:00:00Z'
    assert h.power() is None
    h.event({'slot':'door','state':'on','at':'2026-01-01T00:00:00Z'})
    newer=bridge.Bridge(json.loads(bridge.CONFIG.read_text()))
    assert newer.activity[0]['slot']=='door' and newer.monitor.data['reload']==h.data['reload']
    for delta in [dict(notify='all'),dict(rate=-1),dict(quiet=0),dict(scenes=[])]:
        try:monitor.clean(delta,bridge.SLOTS)
        except ValueError:continue
        raise AssertionError(delta)
    print('PASS: demand, critical notification, offline meters, disarm gates, recovery cooldown, persistence, option validation')
asyncio.run(main())
