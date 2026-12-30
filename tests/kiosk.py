"""Exercise the panel socket against a simulated Home Assistant on loopback."""
import asyncio
import os
import sys
import tempfile
import time
from pathlib import Path
from aiohttp import ClientSession, web

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'studio_control'))
import bridge


async def main():
    alarm='alarm_control_panel.studio'
    lamp='switch.lights'
    ipad='mobile_app_wall_ipad'
    os.environ['SUPERVISOR_TOKEN']='test-only'
    calls=[]
    started=asyncio.Event()
    slow=asyncio.Event()
    slow.set()

    async def alarm_events(req):
        sock=web.WebSocketResponse()
        await sock.prepare(req)
        await sock.send_json({'type':'auth_required'})
        await sock.receive_json()
        await sock.send_json({'type':'auth_ok'})
        for _ in range(2):
            op=await sock.receive_json()
            result=[{'entity_id':alarm,'state':'disarmed'}] if op['type']=='get_states' else None
            await sock.send_json({'type':'result','id':op['id'],'success':True,'result':result})
        for mode,delay,upcoming in [('arming',30,'armed_away'),('pending',15,'triggered')]:
            panel={'entity_id':alarm,'state':mode,'last_changed':'2026-12-31T00:00:00Z',
                   'attributes':{'delay':delay,'arm_mode':'armed_away','next_state':upcoming,'private':'omit'}}
            await sock.send_json({'type':'event','event':{'data':{'entity_id':alarm,'new_state':panel}}})
        async for _ in sock:pass
        return sock

    async def services(req):
        assert req.headers['Authorization']=='Bearer test-only'
        if req.method=='GET':
            return web.json_response([
                {'domain':'other','services':{'mobile_app_ignore_me':{}}},
                {'domain':'notify','services':{ipad:{},'mobile_app_another':{},'mobile_app_':{},
                    'all':{},'mobile_app_x/other':{},'mobile_app_bad\n':{}}}])
        calls.append((req.path,await req.json()))
        if req.match_info['domain']=='notify':
            started.set()
            await slow.wait()
        return web.json_response([])

    with tempfile.TemporaryDirectory() as tmp:
        async with ClientSession() as session:
            bridge.CONFIG=Path(tmp)/'mappings.json'
            b=bridge.Bridge({'mapping':{'alarm':alarm,'lights':lamp}})
            b.online=True
            b.http=session
            b.states={alarm:{'entity_id':alarm,'state':'armed_home'},
                      lamp:{'entity_id':lamp,'state':'off'}}
            app=web.Application()
            app.router.add_get('/ws',b.handle)
            app.router.add_get('/core',alarm_events)
            app.router.add_get('/api/services',services)
            app.router.add_post('/api/services/{domain}/{service}',services)
            runner=web.AppRunner(app)
            await runner.setup()
            site=web.TCPSite(runner,'127.0.0.1',0)
            await site.start()
            bridge.HA='http://127.0.0.1:'+str(site._server.sockets[0].getsockname()[1])
            try:
                async with session.ws_connect(bridge.HA+'/ws') as ws:
                    assert (await ws.receive_json())['online']
                    seq=0
                    async def request(data,ok=True):
                        nonlocal seq
                        seq+=1
                        await ws.send_json(dict(data,id=seq))
                        msg=await ws.receive_json(timeout=3)
                        assert msg['id']==seq and msg['ok'] is ok,msg
                        return msg

                    targets=await request({'type':'kioskTargets'})
                    assert targets['targets']==['mobile_app_another',ipad]
                    dim=dict(type='kioskBrightness',target=ipad,mode='armed_home',normal=74,expected_entity=alarm)
                    light=dict(type='wallLight',expected_alarm=alarm,expected_entity=lamp,action='on',expected_state='off')
                    for bad in ('notify','notify.mobile_app_wall_ipad','mobile_app_','mobile_app_abc/abc','mobile_app_wall\n',None,[]):
                        await request(dict(dim,target=bad),False)
                    for bad in (1,0,True,10.0,101,None,'50'):
                        await request(dict(dim,normal=bad),False)
                    for bad in ('armed_away','pending','triggered','disarmed','unknown'):
                        await request(dict(dim,mode=bad),False)
                    await request(dict(dim,expected_entity='alarm_control_panel.other'),False)
                    for bad in (dict(expected_alarm=None),dict(expected_entity='switch.other'),
                                dict(expected_state='on'),dict(action='off'),dict(action='toggle')):
                        await request(dict(light,**bad),False)
                    assert calls==[]
                    await request(light)
                    assert calls.pop()==('/api/services/switch/turn_on',{'entity_id':lamp})
                    b.states[lamp]['state']='on'
                    await request(light,False)
                    await request(dict(light,expected_state='on',action='off'))
                    assert calls.pop()==('/api/services/switch/turn_off',{'entity_id':lamp})
                    b.states[lamp]['state']='off'

                    def brightness(level):
                        return ('/api/services/notify/'+ipad,{'message':'kiosk_set_brightness','data':{'level':level}})
                    assert (await request(dict(dim,level=99,message='untrusted')))['level']==10
                    assert calls==[brightness(10)]
                    await request(dim)
                    b.states[alarm]['state']='armed_away'
                    await request(dict(dim,mode='armed_away'))
                    assert calls==[brightness(10)]
                    for state in ('armed_away','pending','triggered','disarming','disarmed','unavailable'):
                        b.states[alarm]['state']=state
                        await request(light,False)
                    b.states[alarm]['state']='disarmed'
                    assert (await request(dict(dim,mode='disarmed')))['level']==74
                    b.online=False
                    await request(dict(dim,mode='disarmed'),False)
                    await request(light,False)
                    b.online=True
                    assert calls==[brightness(10),brightness(74)]

                    # A slow mobile notification should never delay an Alarmo PIN.
                    b.states[alarm]['state']='armed_away'
                    slow.clear()
                    started.clear()
                    await ws.send_json(dict(dim,id=300,mode='armed_away'))
                    await asyncio.wait_for(started.wait(),2)
                    await request(dict(type='action',slot='alarm',action='disarm',code='0000',expected_entity=alarm))
                    assert calls[-2:]==[brightness(10),('/api/services/alarm_control_panel/alarm_disarm',
                        {'entity_id':alarm,'code':'0000'})]
                    slow.set()
                    result=await ws.receive_json(timeout=2)
                    assert result['id']==300 and result['ok'] and result['level']==10
                    assert not bridge.CONFIG.exists()
                    # No heartbeat running. These events must independently reach the panel.
                    bridge.CORE_WS=bridge.HA.replace('http:','ws:')+'/core'
                    before=time.time()
                    worker=asyncio.create_task(b.sync())
                    try:
                        for mode in ('disarmed','arming','pending'):
                            snap=await ws.receive_json(timeout=2)
                            assert before<=snap['server_time']<=time.time()
                            panel=snap['entities'][alarm]
                            assert panel['state']==mode
                            if mode!='disarmed':
                                assert panel['last_changed']=='2026-12-31T00:00:00Z'
                                assert panel['attributes']=={'delay':30 if mode=='arming' else 15,
                                    'arm_mode':'armed_away','next_state':'armed_away' if mode=='arming' else 'triggered'}
                    finally:
                        worker.cancel()
                        await asyncio.gather(worker,return_exceptions=True)
            finally:
                slow.set()
                await runner.cleanup()
    print('PASS: iPad brightness, restore, duplicate suppression, PIN priority, Home-only lights and live alarm clocks')


asyncio.run(main())
