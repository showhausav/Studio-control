"""Run with python tests/dell.py; only uses simulated HA on localhost."""
import sys, pathlib; sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'studio_control'))
import asyncio, importlib.util, pathlib, tempfile, json
from aiohttp import web, ClientSession
root=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('bridge',root/'studio_control/bridge.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
async def main():
    mod.os.environ['SUPERVISOR_TOKEN']='fake'
    mod.SUPERVISOR='127.0.0.1'
    calls=[]
    attributes={'friendly_name':'Tapo H110 Aircon','hvac_modes':['off','cool'],'fan_modes':['low','high','auto'],'fan_mode':'auto','temperature':23,'min_temp':16,'max_temp':30,'target_temp_step':1,'temperature_unit':'°C','private_attribute':'not forwarded'}
    state={'entity_id':'climate.h110','state':'cool','attributes':attributes}
    sensor={'entity_id':'sensor.room','state':'25','attributes':{'friendly_name':'Room temperature','device_class':'temperature','unit_of_measurement':'°C'}}
    stamp='2026-12-27T15:05:00+00:00'
    def device(eid,value,**attrs):
        return dict(entity_id=eid,state=value,last_changed=stamp,attributes=attrs)
    lights=device('switch.lamp','off')
    weather=device('weather.example','sunny',temperature=27.4,temperature_unit='°C',sensitive='ignore')
    panel=device('alarm_control_panel.studio','disarmed',supported_features=3)
    door=device('binary_sensor.door','off',device_class='door')
    meters=[device('sensor.'+k.lower(),'2.0',device_class=v,unit_of_measurement={'power':'W','energy':'kWh','current':'A','power_factor':'%','voltage':'V'}[v]) for k,v in mod.METERS.items()]
    async def fakews(req):
        s=web.WebSocketResponse();await s.prepare(req);await s.send_json({'type':'auth_required'});assert (await s.receive_json())['access_token']=='fake';await s.send_json({'type':'auth_ok'});await s.receive_json();await s.receive_json();await s.send_json({'id':1,'type':'result','success':True,'result':None});await s.send_json({'id':2,'type':'result','success':True,'result':[state,sensor,lights,weather,panel,door,device("button.wol","unknown"),*meters]})
        async for _ in s:pass
        return s
    async def service(req):
        calls.append((req.path,await req.json()));assert req.headers['Authorization']=='Bearer fake';return web.json_response([])
    async def start(app):
        runner=web.AppRunner(app);await runner.setup();site=web.TCPSite(runner,'127.0.0.1',0);await site.start();return runner,site._server.sockets[0].getsockname()[1]
    ha=web.Application();ha.router.add_get('/api/websocket',fakews);ha.router.add_post('/api/services/{domain}/{service}',service);hr,hp=await start(ha);mod.HA=f'http://127.0.0.1:{hp}'
    mod.CORE_WS=mod.HA.replace('http','ws')+'/api/websocket'
    with tempfile.TemporaryDirectory() as tmp:
        mod.CONFIG=pathlib.Path(tmp)/'private.json'
        initial={'mapping':{'ac':'climate.h110','entry':'binary_sensor.currently_unavailable','watts':'sensor.acpower','energy':'sensor.acenergy'}}
        mod.save_private(initial)
        bridge=mod.Bridge(json.loads(mod.CONFIG.read_text()));app=mod.application(bridge);r,p=await start(app)
        try:
            async with ClientSession() as session:
                url=f'http://127.0.0.1:{p}'
                assert (await session.get(url+'/')).status==403
                hdr={'X-Remote-User-Id':'testadmin'}
                mod.SUPERVISOR='172.30.32.2'
                assert (await session.get(url+'/',headers=hdr)).status==403
                mod.SUPERVISOR='127.0.0.1'
                for path in ('/','/app.js','/icon.png'):
                    assert (await session.get(url+path,headers=hdr)).status==200
                assert (await session.get(url+'/mappings.json',headers=hdr)).status==404
                print('PASS: ingress isolation, static resources, private config')
                async with session.ws_connect(f'http://127.0.0.1:{p}/ws',headers=hdr) as ws:
                    async def until(pred):
                        while True:
                            m=await ws.receive_json(timeout=6)
                            if pred(m):return m
                    snap=await until(lambda m:m.get('type')=='snapshot' and m['online'])
                    assert snap['bridge_version']==8 and snap['entities']['climate.h110']['attributes']['fan_modes']==['low','high','auto']
                    assert 'private_attribute' not in snap['entities']['climate.h110']['attributes']
                    assert snap['mapping']==initial['mapping']
                    n=0
                    async def request(ok=True,**payload):
                        nonlocal n
                        n+=1;await ws.send_json({'id':n,**payload});m=await until(lambda x:x.get('id')==n);assert m['ok']==ok,m
                    for m in ('off','cool'):await request(type='action',slot='ac',action='set_hvac_mode',mode=m)
                    await request(type='action',slot='ac',action='set_temperature',temperature=24)
                    for m in ('low','high','auto'):await request(type='action',slot='ac',action='set_fan_mode',mode=m)
                    assert calls==[('/api/services/climate/set_hvac_mode',{'entity_id':'climate.h110','hvac_mode':'off'}),('/api/services/climate/set_hvac_mode',{'entity_id':'climate.h110','hvac_mode':'cool'}),('/api/services/climate/set_temperature',{'entity_id':'climate.h110','temperature':24})]+[('/api/services/climate/set_fan_mode',{'entity_id':'climate.h110','fan_mode':m}) for m in ('low','high','auto')]
                    for mode in ('heat','dry','auto'):await request(False,type='action',slot='ac',action='set_hvac_mode',mode=mode)
                    for t in (15,31,23.5,True,'24'):await request(False,type='action',slot='ac',action='set_temperature',temperature=t)
                    await request(False,type='action',slot='ac',action='set_fan_mode',mode='medium')
                    await request(False,type='action',slot='ac',action='set_swing_mode',mode='on')
                    bridge.states['climate.h110']['state']='off'
                    await request(False,type='action',slot='ac',action='set_temperature',temperature=24)
                    await request(False,type='action',slot='ac',action='set_fan_mode',mode='low')
                    await request(type='mapping',mapping={**initial['mapping'],'temp':'sensor.room'})
                    saved=json.loads(mod.CONFIG.read_text());assert 'ha_token' not in saved and 'key' not in saved and saved['mapping']['entry']==initial['mapping']['entry']
                    assert len(calls)==6
                    bridge.apply({'event':{'data':{'entity_id':'climate.h110','new_state':{**state,'attributes':{**attributes,'temperature':24,'fan_mode':'low'}}}}})
                    snap=await until(lambda m:m.get('entities',{}).get('climate.h110',{}).get('attributes',{}).get('temperature')==24)
                    assert snap['entities']['climate.h110']['attributes']['fan_mode']=='low'
                    assert snap['entities']['weather.example']['attributes']=={'temperature':27.4,'temperature_unit':'°C'}
                    assert 'ha_token' not in snap and 'key' not in snap
                    before=mod.CONFIG.read_bytes()
                    mapping={k:'sensor.'+k.lower() for k in mod.METERS}
                    mapping.update(lights='switch.lamp',outside='weather.example',alarm='alarm_control_panel.studio',door='binary_sensor.door')
                    for bad in ({'pcPower':mapping['deskPower']},{'audioEnergy':mapping['deskEnergy']},{'acPower':'sensor.room'},{'ac':'switch.lamp'},{'outside':'sensor.acenergy'},{'lights':'weather.example'}):
                        await request(False,type='mapping',mapping={**mapping,**bad})
                    await request(False,type='mapping',mapping={'pcEnergy':'sensor.pcenergy'},energy_period='today')
                    assert mod.CONFIG.read_bytes()==before
                    await request(type='mapping',mapping=mapping,energy_period='today')
                    await request(type='mapping',mapping={'outside':'sensor.room'})
                    await request(type='mapping',mapping={'outside':'weather.example'})
                    # Old mapping screens omit all the new slots.
                    await request(type='mapping',mapping={'ac':'climate.h110'})
                    stored=json.loads(mod.CONFIG.read_text())
                    assert stored['mapping']=={**initial['mapping'],**mapping,'temp':'sensor.room'}
                    assert stored['energy_period']=='today' and mod.CONFIG.stat().st_mode & 0o777==0o600
                    def apply(e,changed):
                        bridge.apply({'event':{'data':{'entity_id':e['entity_id'],'new_state':{**e,'state':changed}}}})
                    for bad in ('toggle','set_hvac_mode','turn_on'):
                        await request(False,type='action',slot='lights',action=bad,expected_entity='switch.lamp')
                    await request(False,type='action',slot='lights',action='on',expected_entity='switch.other')
                    for a in ('on','off'):
                        await request(type='action',slot='lights',action=a,expected_entity='switch.lamp')
                        assert calls[-1]==('/api/services/switch/turn_'+a,{'entity_id':'switch.lamp'})
                        apply(lights,a)
                    assert not bridge.activity
                    await request(False,type='action',slot='alarm',action='disarm',code='0000')
                    await request(False,type='action',slot='alarm',action='arm_away',code='0000',expected_entity='alarm_control_panel.changed')
                    await request(False,type='action',slot='alarm',action='arm_away',code='')
                    for action,new in [('arm_away','armed_away'),('disarm','disarmed'),('arm_home','armed_home')]:
                        bridge.last_alarm=0
                        await request(type='action',slot='alarm',action=action,code='0000')
                        assert calls[-1]==('/api/services/alarm_control_panel/alarm_'+action,{'entity_id':'alarm_control_panel.studio','code':'0000'})
                        apply(panel,new)
                    apply(door,'on')
                    apply(door,'on')
                    assert len(bridge.activity)==4 and bridge.activity[0]=={'slot':'door','state':'on','at':stamp}
                    assert 'code' not in json.dumps(bridge.activity)
                    assert '0000' not in mod.CONFIG.read_text()
                    assert bridge.snapshot()['entities']['binary_sensor.door']['last_changed']==stamp
                    await request(False,type='action',slot='alarm',action='arm_home',code='0000')
                    await request(False,type='action',slot='acPower',action='on')
                    await request(False,type='action',slot='outside',action='on')
                    apply(lights,'unavailable')
                    await request(False,type='action',slot='lights',action='on',expected_entity='switch.lamp')
                    assert len(calls)==11
                    await request(type='mapping',mapping={'wake':'button.wol'})
                    await request(False,type='wake',expected='button.other',confirmed=True)
                    await request(False,type='wake',expected='button.wol',confirmed=False)
                    await request(type='wake',expected='button.wol',confirmed=True)
                    await request(False,type='wake',expected='button.wol',confirmed=True)
                    assert len(calls)==12 and calls[-1]==('/api/services/button/press',{'entity_id':'button.wol'})
                    print('PASS: Wake on LAN target, confirmation and cooldown')
                    print('PASS: switch commands, weather filtering, Alarmo payloads and activity, duplicate rejection, persistence and legacy clients')
                    bridge.online=False
                    assert bridge.snapshot()['activity']==[] and bridge.snapshot()['entities']=={}
                    await request(False,type='action',slot='lights',action='on',expected_entity='switch.lamp')
                    await request(False,type='action',slot='alarm',action='disarm',code='0000')
                    await request(False,type='action',slot='ac',action='set_hvac_mode',mode='cool')
                    print('PASS: actual HA service payloads, supported limits/modes, invalid commands, off/offline gating, live state, credential and mapping preservation')
        finally:await r.cleanup();await hr.cleanup()
asyncio.run(main())
