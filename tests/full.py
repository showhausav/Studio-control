from pathlib import Path
import sys, asyncio, tempfile, time
from datetime import datetime,timezone
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'studio_control'))
import bridge,monitor,history81

async def test():
 with tempfile.TemporaryDirectory() as tmp:
    bridge.CONFIG=Path(tmp)/'mappings.json'
    b=bridge.Bridge({'mapping':{},'prefs':{'rate':.31,'notify':'mobile_app_test','aliases':{}}})
    now=time.time()
    b.online=True;b.last_reply=now
    h=b.monitor
    assert h.prefs()['budget']==0 and h.prefs()['stale']==False
    calls=[]
    async def mock(*args):calls.append(args)
    b.service=mock
    def put(key,v,unit='',domain='sensor',age=0):
        eid=domain+'.'+key.lower()
        b.c['mapping'][key]=eid
        b.states[eid]={'state':str(v),'entity_id':eid,'last_reported':datetime.fromtimestamp(now-age,timezone.utc).isoformat(),'attributes':{'unit_of_measurement':unit}}
    put('pcOnline','on',domain='binary_sensor')
    put('shutdown','unknown',domain='button')
    put('restart','unknown',domain='button')
    put('wan','on',domain='binary_sensor')
    cmd=dict(type='pcPrepare',expected='button.shutdown',operation='shutdown')
    async def rejected(ws,cmd):
        try:await b.extra(ws,cmd)
        except ValueError:return
        raise AssertionError('Accepted invalid command')
    await rejected(1,dict(cmd,expected='button.wol'))
    token=await b.extra(1,cmd)
    submit=dict(cmd,type='pcConfirm',confirm='SHUTDOWN',**token)
    await rejected(2,submit)
    await rejected(1,dict(submit,confirm='RESTART'))
    await rejected(1,submit)
    assert not calls
    submit.update(await b.extra(1,cmd))
    await b.extra(1,submit)
    await rejected(1,submit)
    assert calls==[('button','press',{'entity_id':'button.shutdown'})]
    await b.extra(1,{'type':'notifyTest'})
    assert calls[-1][0]=='notify' and 'data' not in calls[-1][-1]
    await rejected(1,{'type':'notifyTest'})
    for k,v in zip(history81.FEEDS,[500,200,170,5]):
        put(k+'Power',v,'W')
        put(k+'Current',450,'mA')
        put(k+'Daily',2100,'Wh')
    put('download',1000000,'B/s');put('upload',1000,'kbit/s')
    h.history.capture(now)
    h.history.capture(now+15)
    h.history.links(now)
    put('wan','off',domain='binary_sensor');h.history.links(now+20)
    h.history.save()
    graph=history81.History(h).view(now+15)
    assert graph['changes'][0][2]=='Offline'
    r=graph['year'][datetime.fromtimestamp(now+15,history81.TZ).month-1]
    assert r[1][:3]==[500,500,.45] and r[4][4]>0 and r[5][0]==8 and r[6][0]==1
    assert graph['week'][-1][1][0]==500
    assert h.history.view(now+86400)['yesterday']==[2.1]*4
    h.history.capture(now+200)
    assert h.history.view(now+200)['month'][-1][1][5]<=15
    put('tapo',100,'W',age=5000);put('alarm','disarmed',domain='alarm_control_panel')
    b.c['prefs'].update(recover=True,stale=False)
    await h.tick();assert h.bad is None
    b.c['prefs']['stale']=True
    await h.tick();assert h.bad
    h.bad-=301
    put('alarm','armed_home',domain='alarm_control_panel')
    await h.tick();assert h.bad is None and len(calls)==2
    put('alarm','disarmed',domain='alarm_control_panel')
    await h.tick();h.bad-=301;await h.tick()
    assert calls[-1][1]=='reload_config_entry'
    print('PASS: history, energy units, standby, rates, outage transitions, stale recovery gates, PC confirmation, notification test')
asyncio.run(test())
