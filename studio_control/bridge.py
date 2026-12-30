#!/usr/bin/env python3
import secrets, history81
import asyncio, json, os, time, math, re
from pathlib import Path
from datetime import datetime
from aiohttp import web, ClientSession, ClientTimeout, WSMsgType
HERE=Path(__file__).resolve().parent
CONFIG=Path('/data/mappings.json')
HA='http://supervisor/core'
CORE_WS='ws://supervisor/core/websocket'
SUPERVISOR='172.30.32.2'
SLOTS={'alarm':('alarm_control_panel',),'entry':('binary_sensor',),'door':('binary_sensor',),'motion':('binary_sensor',),'temp':('sensor',),'humidity':('sensor',),'fridge':('sensor',),'freezer':('sensor',),'ac':('switch','climate'),'watts':('sensor',),'energy':('sensor',)}
CLASSES={'temp':'temperature','fridge':'temperature','freezer':'temperature','humidity':'humidity','watts':'power','energy':'energy'}
ATTRS={'friendly_name','device_class','unit_of_measurement','supported_features','code_arm_required','code_format','temperature','current_temperature','min_temp','max_temp','target_temp_step','hvac_modes','fan_modes','fan_mode','temperature_unit','hvac_action'}

import monitor
VERSION=8
PING_INTERVAL=10
PING_LIMIT=8
RECONNECT=5
FEEDS=('ac','desk','pc','audio')
FIELDS={'Power':'power','Energy':'energy','Weekly':'energy','Yearly':'energy','Daily':'energy','Monthly':'energy',
        'Voltage':'voltage','Current':'current','Factor':'power_factor'}
METERS={feed+suffix:kind for feed in FEEDS for suffix,kind in FIELDS.items()}
PLUGS={feed+'Plug' for feed in FEEDS}
FACTORS={'power':{'mW':0.001,'W':1,'kW':1000,'MW':1000000},
         'energy':{'Wh':0.001,'kWh':1,'MWh':1000},
         'voltage':{'V':1,'mV':0.001,'kV':1000},'current':{'mA':0.001,'A':1},
         'power_factor':{'%':0.01,None:1,'':1,'1':1}}
SLOTS.update({slot:('sensor',) for slot in METERS})
SLOTS.update({slot:('switch',) for slot in PLUGS})
SLOTS['lights']=('switch',)
SLOTS['outside']=('weather','sensor')
SLOTS.update(monitor.SENSORS)
SECURITY=('alarm','entry','door','motion')
MOBILE_TARGET=re.compile(r'mobile_app_[a-z0-9_]{1,100}')
WALL_REQUESTS=('kioskTargets','kioskBrightness','wallLight')

def meter_matches(e,kind):
    a=e['attributes']
    if kind=='power_factor' and a.get('device_class')!='power_factor':return False
    return a.get('device_class') in (None,kind) and a.get('unit_of_measurement') in FACTORS[kind]

def write_private(path,c):
    tmp=path.with_suffix('.tmp'); fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(fd,'w') as f: json.dump(c,f)
    os.replace(tmp,path); os.chmod(path,0o600)

def save_private(c):write_private(CONFIG,c)

class Bridge:
    def __init__(self,c):
        self.c=c; self.states={}; self.clients=set(); self.online=False; self.http=None; self.epoch=0; self.last_alarm=0;self.last_ac=0;self.last_publish=0
        self.monitor=monitor.Monitor(self,CONFIG.with_name("history.json"),write_private)
        self.activity=self.monitor.data["events"][:30]
        self.last_event=None
        self.last_reply=None
        self.last_plug={}
        self.kiosk_lock=asyncio.Lock()
        self.kiosk_levels={}
    def reduce(self,e):
        eid=e.get('entity_id','');domain=eid.split('.')[0]
        if domain not in {'alarm_control_panel','binary_sensor','sensor','switch','climate','weather','device_tracker','button','update'}:return None
        result={'entity_id':eid,'state':str(e.get('state','unknown'))[:200],'attributes':{k:v for k,v in e.get('attributes',{}).items() if k in ATTRS}}
        result['last_updated']=e.get('last_updated')
        result['last_reported']=e.get('last_reported')
        if domain in ('alarm_control_panel','binary_sensor','switch'):
            result['last_changed']=e.get('last_changed')
        if domain=='alarm_control_panel':
            opened=e.get('attributes',{}).get('open_sensors')
            if isinstance(opened,(list,dict)):result['attributes']['open_sensors']=[v for v in opened if isinstance(v,str)][:32]
            for attr in ('delay','arm_mode','next_state'):
                value=e.get('attributes',{}).get(attr)
                if isinstance(value,str):result['attributes'][attr]=value[:100]
                elif type(value) in (int,float) and math.isfinite(value):result['attributes'][attr]=value
        if domain=='weather':
            result['attributes']={k:v for k,v in result['attributes'].items() if k in ('friendly_name','temperature','temperature_unit')}
        return result
    def snapshot(self):
        return {'type':'snapshot','bridge_version':VERSION,'server_time':time.time(),'studio':self.monitor.view(),'event_at':self.last_event,'reply_at':self.last_reply,'online':self.online,
                'entities':self.states if self.online else {},'mapping':self.c.get('mapping',{}),
                'energy_period':self.c.get('energy_period','individual'),
                'meter_revision':self.c.get('meter_revision',5),
                'activity':self.activity if self.online else []}
    def update_mapping(self,m):
        proposed=m.get('mapping')
        if not isinstance(proposed,dict):raise ValueError('Invalid mapping')
        previous=self.c.get('mapping',{})
        valid=previous.copy()  # Earlier dashboards omit the four new meter pairs.
        for slot,eid in proposed.items():
            if slot not in SLOTS or not isinstance(eid,str):raise ValueError('Invalid mapping slot')
            if not eid:
                valid.pop(slot,None)
                continue
            if previous.get(slot)==eid:continue  # Preserve offline devices.
            e=self.states.get(eid)
            if not e or eid.split('.')[0] not in SLOTS[slot]:raise ValueError('Entity not compatible with '+slot)
            if slot=='tapo' and e['attributes'].get('device_class')!='power':raise ValueError('Choose a Tapo power sensor')
            if slot=='outside' and eid.startswith('sensor.') and e['attributes'].get('device_class')!='temperature':
                raise ValueError('Choose a weather entity or temperature sensor.')
            if slot in METERS and not meter_matches(e,METERS[slot]):raise ValueError('Check sensor units for '+slot)
            if slot in CLASSES and e['attributes'].get('device_class')!=CLASSES[slot]:raise ValueError('Entity not compatible with '+slot)
            valid[slot]=eid
        # Keep the legacy Energy slots as an independent historical selection.
        ids=[valid[k] for k in METERS if k in valid and not k.endswith(('Energy','Voltage'))]
        if len(ids)!=len(set(ids)):raise ValueError('Assign each power or energy sensor to only one meter.')
        old_ids=[valid[f+'Energy'] for f in FEEDS if f+'Energy' in valid]
        if len(old_ids)!=len(set(old_ids)):raise ValueError('Select distinct legacy energy meters.')
        switches=[valid[k] for k in PLUGS|{'ac','lights'} if valid.get(k,'').startswith('switch.')]
        if len(switches)!=len(set(switches)):raise ValueError('Assign each switch to only one control.')
        if valid.get('lights') and valid['lights']==valid.get('ac'):
            raise ValueError('Lighting and air conditioning need different switches.')
        if valid.get('entry') and valid['entry']==valid.get('door') and any(previous.get(k)!=valid.get(k) for k in ('entry','door')):
            raise ValueError('Choose a different sensor for each door.')
        period=m.get('energy_period',self.c.get('energy_period','individual'))
        if period not in ('individual','today','month','same'):raise ValueError('Invalid energy period')
        if period!='individual' and not all(valid.get(k+'Energy') for k in ('ac','desk','audio')):
            raise ValueError('Select three main energy meters or show readings separately.')
        updated={**self.c,'mapping':valid,'energy_period':period}
        if m.get('meter_revision')==6:updated['meter_revision']=6
        if 'prefs' in m:
            if m.get('basePrefs')!=self.monitor.prefs():raise ValueError('Settings changed. Reopen the editor.')
            updated['prefs']=monitor.clean(m['prefs'],SLOTS)
        if updated.get('prefs',{}).get('recover') and not (valid.get('tapo') and valid.get('alarm')):raise ValueError('Map Tapo power and Alarmo before enabling recovery')
        if any(valid.get(k)!=previous.get(k) for k in ('alarm','tapo')):self.monitor.bad=None
        if any(valid.get(k)!=previous.get(k) for k in ('deskPower','acPower','audioPower')):
            self.monitor.series.clear();self.monitor.data.update(peak=None,high=False);self.monitor.write()
        commands=[valid[k] for k in ('restart','shutdown','wake') if valid.get(k)]
        if len(commands)!=len(set(commands)):raise ValueError('Map separate PC buttons')
        self.monitor.challenge.clear()
        self.monitor.history.reset(previous,valid)
        save_private(updated)
        self.c=updated
        if any(previous.get(k)!=valid.get(k) for k in SECURITY):
            self.activity.clear();self.monitor.latched=False;self.monitor.data['alarm']=False;self.monitor.write()
    async def broadcast(self):
        payload=self.snapshot()
        async def send(ws):
            try:await asyncio.wait_for(ws.send_json(payload),3)
            except Exception:self.clients.discard(ws);await ws.close()
        await asyncio.gather(*(send(ws) for ws in list(self.clients)))
    async def sync(self):
        while True:
            try:
                async with self.http.ws_connect(CORE_WS,headers={'Authorization':'Bearer '+os.environ['SUPERVISOR_TOKEN']},heartbeat=15,max_msg_size=16*1024*1024) as sock:
                    async def recv():return await sock.receive_json(timeout=15)
                    if (await recv()).get('type')!='auth_required':raise RuntimeError('Bad HA handshake')
                    await sock.send_json({'type':'auth','access_token':os.environ['SUPERVISOR_TOKEN']})
                    if (await recv()).get('type')!='auth_ok':raise RuntimeError('HA token rejected')
                    await sock.send_json({'id':1,'type':'subscribe_events','event_type':'state_changed'})
                    await sock.send_json({'id':2,'type':'get_states'})
                    subscribed=False; initial=False; changes=[]
                    while not (subscribed and initial):
                        msg=await recv()
                        if msg.get('type')=='result':
                            if not msg.get('success'):raise RuntimeError('HA subscription failed')
                            if msg.get('id')==1:subscribed=True
                            if msg.get('id')==2:
                                self.states={r['entity_id']:r for e in msg['result'] if (r:=self.reduce(e))};initial=True
                        elif msg.get('type')=='event':changes.append(msg)
                    for msg in changes:self.apply(msg)
                    self.last_reply=time.time(); self.online=True; self.monitor.log('Home Assistant connected'); self.epoch+=1;print('Home Assistant connected',flush=True);await self.broadcast()
                    ping_id=2
                    deadline=time.monotonic()+PING_INTERVAL
                    pending=False
                    while True:
                        if time.monotonic()>=deadline:
                            if pending:raise TimeoutError('Core ping expired')
                            ping_id+=1
                            await sock.send_json({'id':ping_id,'type':'get_states' if (ping_id-2)%6==0 else 'ping'})
                            deadline=time.monotonic()+PING_LIMIT
                            pending=True
                        try:msg=await sock.receive(timeout=max(.05,deadline-time.monotonic()))
                        except asyncio.TimeoutError:continue
                        if msg.type!=WSMsgType.TEXT:break
                        data=msg.json()
                        if data.get('type')=='event':
                            self.apply(data)
                            # Do not wait for the next dashboard heartbeat to start an entry or exit clock.
                            changed=data.get('event',{}).get('data',{}).get('entity_id')
                            if changed and changed==self.c.get('mapping',{}).get('alarm'):
                                await self.broadcast()
                        elif data.get('type') in ('result','pong') and data.get('id')==ping_id:
                            if data['type']=='result':
                                if not data.get('success'):raise RuntimeError('Refresh failed')
                                self.states={r['entity_id']:r for e in data['result'] if (r:=self.reduce(e))}
                            self.last_reply=time.time()
                            pending=False
                            deadline=time.monotonic()+PING_INTERVAL
            except asyncio.CancelledError:raise
            except Exception as e:
                if self.online or not self.epoch:self.monitor.log('Connection lost · '+type(e).__name__)
            finally:self.online=False;self.epoch+=1;self.states={};self.monitor.bad=None;await self.broadcast()
            await asyncio.sleep(RECONNECT)
    def apply(self,msg):
        d=msg.get('event',{}).get('data',{});eid=d.get('entity_id');e=d.get('new_state')
        if not eid:return
        self.last_event=time.time()
        old=self.states.get(eid)
        if e is None:self.states.pop(eid,None)
        else:
            r=self.reduce(e)
            if r:self.states[eid]=r
        # Keep only actual state transitions on mapped security devices, without alarm codes.
        if not self.online:return
        slot=next((k for k in SECURITY if self.c.get('mapping',{}).get(k)==eid),None)
        new=self.states.get(eid)
        if slot and old and (not new or new['state']!=old['state']):
            stamp=(new or {}).get('last_changed') or msg['event'].get('time_fired')
            if stamp:
                self.activity.insert(0,{'slot':slot,'state':new['state'] if new else 'unavailable','at':stamp})
                del self.activity[30:]
                self.monitor.event(self.activity[0])
    async def heartbeat(self):
        while True:
            await asyncio.sleep(self.monitor.prefs()['refresh']);await self.broadcast()
    async def action(self,m):
        slot=m.get('slot');action=m.get('action');eid=self.c.get('mapping',{}).get(slot);state=self.states.get(eid)
        if not self.online or not state or state['state'] in ('unavailable','unknown'):raise ValueError('Mapped device unavailable')
        domain=eid.split('.')[0];payload={'entity_id':eid}
        if slot=='alarm' and domain=='alarm_control_panel' and action in ('arm_away','arm_home','disarm'):
            code=m.get('code');now=time.monotonic()
            if m.get('expected_entity',eid)!=eid:raise ValueError('Alarm mapping changed. Check the panel.')
            if action=='disarm':
                if state['state'] in ('disarmed','disarming'):raise ValueError('Alarm is already disarmed or disarming.')
            else:
                if state['state']!='disarmed':raise ValueError('Check the current alarm state.')
                supported=state['attributes'].get('supported_features')
                if isinstance(supported,int) and not supported & (1 if action=='arm_home' else 2):
                    raise ValueError('Arming mode unavailable.')
            if now-self.last_alarm<3:raise ValueError('Wait before trying another alarm command')
            self.last_alarm=now
            if not isinstance(code,str) or not code.strip() or len(code)>32:raise ValueError('Alarm PIN required')
            payload['code']=code;service='alarm_'+action
        elif (slot=='lights' or slot in PLUGS) and domain=='switch' and action in ('on','off'):
            if m.get('expected_entity')!=eid:raise ValueError('Plug mapping changed. Review the switch.')
            if state['state'] not in ('on','off'):raise ValueError('Plug state unknown.')
            if state['state']==action:return
            if slot in PLUGS:
                if m.get('expected_state')!=state['state']:raise ValueError('Plug state changed. Check and try again.')
                if (action=='off' or slot=='acPlug') and m.get('confirmed') is not True:raise ValueError('Confirm this supply change first.')
                if slot=='deskPlug' and (m.get('confirmed') is not True or m.get('confirm_desk')!=action):
                    raise ValueError('Network + Desk requires two confirmations.')
                now=time.monotonic()
                if now-self.last_plug.get(eid,-1000)<3:raise ValueError('Wait for the plug to report its state.')
                if slot=='acPlug':
                    if action=='off' and self.c['mapping'].get('ac','').startswith('climate.') and self.states.get(self.c['mapping']['ac'],{}).get('state')!='off':
                        raise ValueError('Switch the thermostat off first and wait for its reported state.')
                    if action=='on':
                        try:elapsed=time.time()-datetime.fromisoformat(state['last_changed'].replace('Z','+00:00')).timestamp()
                        except (KeyError,ValueError,TypeError,AttributeError):raise ValueError('Cannot confirm when the aircon supply was turned off.')
                        if elapsed<300:raise ValueError('Wait five minutes before restoring aircon power.')
                self.last_plug[eid]=now
            service='turn_'+action
        elif slot=='ac' and domain=='climate':
            attrs=state['attributes']
            if action in ('set_hvac_mode','on','off'):
                mode=m.get('mode') if action=='set_hvac_mode' else ('cool' if action=='on' else 'off')
                if mode not in ('cool','off') or mode not in attrs.get('hvac_modes',[]):raise ValueError('HVAC mode not supported')
                service='set_hvac_mode';payload['hvac_mode']=mode
            elif action=='set_temperature':
                if state['state']!='cool':raise ValueError('Select Cool before setting temperature')
                t=m.get('temperature');lo=attrs.get('min_temp');hi=attrs.get('max_temp');step=attrs.get('target_temp_step',1)
                if any(type(v) not in (int,float) or not math.isfinite(v) for v in (t,lo,hi,step)) or step<=0 or lo>hi or not lo<=t<=hi:raise ValueError('Temperature outside supported range')
                increments=(t-lo)/step
                if not math.isclose(increments,round(increments),abs_tol=1e-6,rel_tol=0):raise ValueError('Temperature does not match supported increment')
                service='set_temperature';payload['temperature']=t
            elif action=='set_fan_mode':
                if state['state']!='cool':raise ValueError('Select Cool before setting fan speed')
                mode=m.get('mode')
                if not isinstance(mode,str) or mode.lower() not in ('high','low','auto') or mode not in attrs.get('fan_modes',[]):raise ValueError('Fan mode not supported')
                service='set_fan_mode';payload['fan_mode']=mode
            else:raise ValueError('Climate action not permitted')
        elif slot=='ac' and domain=='switch' and action in ('on','off'):
            now=time.monotonic()
            # Conservative anti-short-cycle interval; manufacturer requirements still take precedence.
            if action=='on' and now-self.last_ac<300 and self.last_ac:raise ValueError('Air conditioning protection: wait five minutes before restarting')
            service='turn_'+action;self.last_ac=now
        else:raise ValueError('Action not permitted')
        await self.service(domain,service,payload)
    async def service(self,domain,service,payload):
        async with self.http.post(f'{HA}/api/services/{domain}/{service}',json=payload,headers={'Authorization':'Bearer '+os.environ['SUPERVISOR_TOKEN']},timeout=ClientTimeout(total=8)) as r:
            if r.status>=400:raise ValueError(f'Home Assistant rejected the request ({r.status})')
            await r.read()
    def check_wall_alarm(self,expected,mode):
        alarm=self.c.get('mapping',{}).get('alarm')
        if (not self.online or not alarm or not alarm.startswith('alarm_control_panel.')
                or expected!=alarm or self.states.get(alarm,{}).get('state')!=mode):
            raise ValueError('Wall panel alarm changed or unavailable')
    async def wall_request(self,m):
        if not self.online:raise ValueError('Home Assistant offline')
        if m['type']=='kioskTargets':
            headers={'Authorization':'Bearer '+os.environ['SUPERVISOR_TOKEN']}
            async with self.http.get(f'{HA}/api/services',headers=headers,timeout=ClientTimeout(total=8)) as r:
                if r.status!=200:raise ValueError('Cannot list Home Assistant mobile devices')
                domains=await r.json()
            return {'targets':sorted({name for d in domains if d.get('domain')=='notify'
                for name in d.get('services',{}) if isinstance(name,str) and MOBILE_TARGET.fullmatch(name)})}
        if m['type']=='wallLight':
            self.check_wall_alarm(m.get('expected_alarm'),'armed_home')
            lamp=self.c.get('mapping',{}).get('lights')
            state=self.states.get(lamp,{}).get('state')
            if (not lamp or not lamp.startswith('switch.') or m.get('expected_entity')!=lamp
                    or state not in ('on','off') or m.get('expected_state')!=state
                    or m.get('action') not in ('on','off') or m['action']==state):
                raise ValueError('Check the Mood Lights mapping and switch state')
            await self.action({'slot':'lights','action':m['action'],'expected_entity':lamp})
            return {}
        target=m.get('target');mode=m.get('mode');normal=m.get('normal')
        if (m['type']!='kioskBrightness' or not isinstance(target,str) or not MOBILE_TARGET.fullmatch(target)
                or type(normal) is not int or not 2<=normal<=100
                or mode not in ('armed_home','armed_away','disarmed')):
            raise ValueError('Check the iPad notification target and brightness')
        level=normal if mode=='disarmed' else 10
        # Serialize changes, then re-check Alarmo in case the mode changed while waiting.
        async with self.kiosk_lock:
            self.check_wall_alarm(m.get('expected_entity'),mode)
            now=time.monotonic()
            self.kiosk_levels={k:v for k,v in self.kiosk_levels.items() if now-v[1]<3}
            if self.kiosk_levels.get(target,(None,))[0]!=level:
                await self.service('notify',target,{'message':'kiosk_set_brightness','data':{'level':level}})
                self.kiosk_levels[target]=(level,time.monotonic())
        return {'level':level}
    async def extra(self,ws,m):
        if m['type'] in WALL_REQUESTS:return await self.wall_request(m)
        h=self.monitor;now=time.time()
        if m['type']=='charts':return {'charts':h.history.view(now)}
        if m['type']=='notifyTest':
            target=h.prefs()['notify']
            if not target or now-h.tested<30:raise ValueError('Save the iPhone notification target and wait 30 seconds between tests.')
            h.tested=now
            await self.service('notify',target,{'title':'Studio Control','message':'Test notification · no alarm event'})
            h.log('Test notification requested')
            return {}
        key=m.get('operation')
        if key not in ('shutdown','restart'):raise ValueError('Invalid operation')
        b=h.get(key);eid=b.get('entity_id')
        if not eid or not eid.startswith('button.') or b.get('state')=='unavailable' or eid!=m.get('expected'):
            raise ValueError('Verify the PC button mapping')
        if history81.status(h.get('pcOnline'))!='Online':raise ValueError('PC must report online')
        if now-h.lastpc<60:raise ValueError('Wait one minute between PC requests')
        if m['type']=='pcPrepare':
            token=secrets.token_urlsafe(20)
            h.challenge[ws]=(key,eid,token,self.epoch,now)
            return {'challenge':token}
        challenge=h.challenge.pop(ws,None)
        if not challenge or challenge[:4]!=(key,eid,m.get('challenge'),self.epoch) or not 0<=now-challenge[4]<=30 or m.get('confirm')!=key.upper():
            raise ValueError('Confirmation expired or incorrect')
        h.lastpc=now
        await self.service('button','press',{'entity_id':eid})
        h.log('PC '+key+' requested')
        return {}
    async def handle(self,request):
        ws=web.WebSocketResponse(heartbeat=15,max_msg_size=32768);await ws.prepare(request)
        # Slow mobile notification delivery must never queue a PIN behind it.
        wall_tasks=set()
        async def wall_result(m):
            result={'type':'result','id':m.get('id'),'ok':False}
            try:result.update(await self.extra(ws,m),ok=True)
            except ValueError as e:result['error']=str(e)[:200]
            except Exception:result['error']='Wall display request failed'
            if not ws.closed:
                try:await ws.send_json(result)
                except ConnectionError:pass
        try:
            self.clients.add(ws);await ws.send_json(self.snapshot())
            async for msg in ws:
                if msg.type!=WSMsgType.TEXT:break
                m={}
                try:
                    m=json.loads(msg.data)
                    if not isinstance(m,dict):raise ValueError('Invalid message')
                    if not self.online:raise ValueError('Home Assistant offline')
                    extra={}
                    if m.get('type') in WALL_REQUESTS:
                        if len(wall_tasks)>=4:raise ValueError('Wait for the wall display to respond')
                        task=asyncio.create_task(wall_result(m))
                        wall_tasks.add(task)
                        task.add_done_callback(wall_tasks.discard)
                        continue
                    if m.get('type') in ('pcPrepare','pcConfirm','notifyTest','charts'):
                        extra=await self.extra(ws,m)
                    elif m.get('type')=='mapping':
                        if m.get('base',self.c['mapping'])!=self.c['mapping']:raise ValueError('Mapping changed elsewhere. Reopen Map devices.')
                        self.update_mapping(m)
                        await self.broadcast()
                    elif m.get('type')=='wake':
                        button=self.monitor.get('wake')
                        if not button or not button['entity_id'].startswith('button.') or button['entity_id']!=m.get('expected') or m.get('confirmed') is not True or button['state']=='unavailable':raise ValueError('Check Wake on LAN button')
                        if time.time()-self.monitor.lastwake<30:raise ValueError('Wait 30 seconds before trying again')
                        self.monitor.lastwake=time.time()
                        await self.service('button','press',{'entity_id':button['entity_id']})
                        self.monitor.log('PC wake requested')
                    elif m.get('type')=='action':await self.action(m)
                    else:raise ValueError('Unsupported request')
                    await ws.send_json({'type':'result','id':m.get('id'),'ok':True,**extra})
                except ValueError as e:await ws.send_json({'type':'result','id':m.get('id') if isinstance(m,dict) else None,'ok':False,'error':str(e)[:200]})
                except Exception:await ws.send_json({'type':'result','id':m.get('id') if isinstance(m,dict) else None,'ok':False,'error':'Request could not be completed; verify actual device state'})
        except Exception:pass
        finally:
            self.monitor.challenge.pop(ws,None);self.clients.discard(ws)
            for task in wall_tasks:task.cancel()
            await asyncio.gather(*wall_tasks,return_exceptions=True)
            await ws.close()
        return ws
    async def lifecycle(self,app):
        self.http=ClientSession(timeout=ClientTimeout(total=10));tasks=[asyncio.create_task(self.sync()),asyncio.create_task(self.heartbeat()),asyncio.create_task(self.monitor.run())]
        yield
        for t in tasks:t.cancel()
        await asyncio.gather(*tasks,return_exceptions=True);await self.http.close();self.monitor.history.save()


@web.middleware
async def ingress(req,handler):
    if req.remote!=SUPERVISOR or not req.headers.get('X-Remote-User-Id'):
        raise web.HTTPForbidden(text='Open Studio Control from Home Assistant as an administrator.')
    return await handler(req)

def application(b):
    app=web.Application(middlewares=[ingress],client_max_size=32768)
    app.cleanup_ctx.append(b.lifecycle)
    app.router.add_get('/ws',b.handle)
    async def asset(req):
        name={'/':'index.html','/app.js':'app.js','/icon.png':'icon.png'}[req.path]
        return web.FileResponse(HERE/name,headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
            'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; connect-src 'self' ws: wss:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"})
    for path in ('/','/app.js','/icon.png'):app.router.add_get(path,asset)
    return app

if __name__=='__main__':
    if not os.environ.get('SUPERVISOR_TOKEN'):raise SystemExit('Home Assistant API permission required')
    config=json.loads(CONFIG.read_text()) if CONFIG.exists() else {'mapping':{},'meter_revision':6}
    web.run_app(application(Bridge(config)),host='0.0.0.0',port=8099,access_log=None)
