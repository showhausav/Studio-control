const $=s=>document.querySelector(s),dialog=$('dialog'),paths={
map:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
audio:'M3 10v4m4-9v14m5-17v20m5-16v12m4-9v6',
chart:'M2 17l6-7 5 4 8-10M3 21h18',
alert:'M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM12 7v5m0 4h.01',
backspace:'M2 12l6-8h14v16H8zM11 9l6 6m0-6-6 6',
settings:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4h4v4H7zM13 10h4v4h-4zM7 16h4v4H7z',
unlock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0',
home:'M2 11 12 3l10 8M5 10v11h5v-7h4v7h5V10',
away:'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
power:'M12 2v10M6 5a9 9 0 1 0 12 0',
bulb:'M9 18c0-5-4-4-4-9a7 7 0 1 1 14 0c0 5-4 4-4 9ZM10 21h4',
snow:'M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-1-1-4m10 14-1-4 4-1M4 14l4 1-1 4M17 5l-1 4 4 1',
shield:'M12 2 3 6v6q0 6 9 10 9-4 9-10V6z',check:'M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6',
door:'M3 21h18M6 21V3h12v18M14 12h.2',motion:'M6 5a10 10 0 0 0 0 14M18 5a10 10 0 0 1 0 14M9 8a6 6 0 0 0 0 8M15 8a6 6 0 0 1 0 8M12 12h.1',
bolt:'M14 2 4 14h7l-1 8 10-12h-7z',pc:'M2 4h20v13H2zM12 17v4m-5 0h10',wifi:'M2 8q10-9 20 0M5 12q7-6 14 0M9 16q3-3 6 0M12 20h.1',
clock:'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l4 2',close:'M5 5l14 14M5 19 19 5',lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',fridge:'M5 3h14v18H5zM5 10h14M9 6v1m0 6v2'}
const icon=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden=true><path d="'+paths[k]+'"/></svg>'
$('.brand i').innerHTML=[12,24,34,21,13].map(v=>'<b style="height:'+v+'px"></b>').join('')
$('#historyBtn').innerHTML=icon('settings')
document.querySelectorAll?.('nav a').forEach((a,i)=>a.innerHTML=icon(['shield','snow','bolt'][i])+a.innerHTML)
const fmt=o=>new Date().toLocaleString('en-AU',{timeZone:'Australia/Brisbane',...o}),clock=()=>fmt({hour:'numeric',minute:'2-digit'}),tick=()=>{$('time').textContent=clock();$('#date').textContent=fmt({weekday:'short',day:'numeric',month:'short',year:'numeric'})}
tick();setInterval(tick,15000)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slots=[['alarm','Alarmo','alarm_control_panel'],['entry','Entrance door','binary_sensor'],['door','Secondary door','binary_sensor'],['motion','Motion sensor','binary_sensor'],['temp','Studio temperature','sensor','temperature'],['humidity','Studio humidity','sensor','humidity'],['fridge','Fridge temperature','sensor','temperature'],['freezer','Freezer temperature','sensor','temperature'],['ac','Air conditioning','switch,climate']];
let bridgeVersion=0;
let ws=null,connected=false,entities={},mapping={},last=0,retry,pending=new Map(),seq=0,status='Starting…',history=[],busy=false;
let coreReply=0,eventAt=0;
const feeds=[
  {id:'ac',label:'Aircon',icon:'snow',colour:'#f5c762'},
  {id:'desk',label:'Network + Desk',icon:'wifi',colour:'#91cafa'},
  {id:'pc',label:'Production PC',icon:'pc',parent:'desk'},
  {id:'audio',label:'Audio',icon:'audio',colour:'#8ddaba'}
];
const mains=feeds.filter(f=>!f.parent);
const periods={individual:'Separate readings',today:'Today',month:'This month',same:'Same metering period'};
const unitScale={power:{mW:0.001,W:1,kW:1000,MW:1000000},energy:{Wh:0.001,kWh:1,MWh:1000}};
const meterSlots=feeds.flatMap(f=>['Power','Energy'].map(kind=>[f.id+kind,kind,'sensor',kind.toLowerCase()]));

const legacy=[['watts','Power monitoring','sensor','power'],['energy','Energy consumption','sensor','energy']];
let energyPeriod='individual',activity=[],armMode='arm_away',pinAction=null,alarmPending=null;
let sampleKey='',mappingSession=null;
const actions={arm_away:'Arm away',arm_home:'Arm home',disarm:'Disarm'};
const labels=Object.fromEntries(slots.map(([id,label])=>[id,label]));
const zones=['entry','door','motion'];
const screenOn=()=>connected&&Date.now()-last<25000;
const alarmNames={disarmed:'Disarmed',arming:'Arming',disarming:'Disarming',armed_home:'Armed home',armed_away:'Armed away',armed_night:'Armed night',armed_vacation:'Armed vacation',armed_custom_bypass:'Armed with bypass',pending:'Entry delay',triggered:'Alarm triggered'};
const localTime=timestamp=>new Date(timestamp).toLocaleString('en-AU',{timeZone:'Australia/Brisbane',hour:'numeric',minute:'2-digit'});
function when(t){
  const parsed=Date.parse(t);
  if(!Number.isFinite(parsed))return '';
  const age=Math.max(0,Date.now()-parsed);
  if(age<60000)return 'Just now';
  if(age<3600000)return Math.floor(age/60000)+' min ago';
  if(age<86400000)return Math.floor(age/3600000)+' h ago';
  return new Date(parsed).toLocaleDateString('en-AU',{timeZone:'Australia/Brisbane',day:'numeric',month:'short'});
}
function setContent(node,html){
  if(node._content===html)return;
  node._content=html;
  const active=document.activeElement;
  const previous=active&&node.contains?.(active)?active.getAttribute('onclick'):null;
  node.innerHTML=html;
  if(previous)Array.from(node.querySelectorAll('button')).find(b=>b.getAttribute('onclick')===previous)?.focus({preventScroll:true});
}

const outsideSlot=['outside','Outside air','weather,sensor'];
const lightSlot=['lights','Lighting smart plug','switch'];
let lightPending=null;
function modal(title,body,large=false,disarm=false){
 if(wallRestricted81()&&!disarm)return
 pinAction=null;plugPrompt=null;dialog.className=large?'large':'';dialog.innerHTML='<div class=data><h2 id=modalHeading>'+esc(title)+'<button class="plain push" aria-label="Close dialog" onclick="dialog.close()">'+icon('close')+'</button></h2>'+body+'</div>';if(!dialog.open)dialog.showModal()}

function failPending(){for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error('Connection lost. Check the device.'))}pending.clear()}
function updateStatus(text){status=text;render()}
function settings(){
  modal('Sensor health','<small>Home Assistant on Dell · Studio Control 8.1.2</small><div id=reports></div><div class=panelActions><button onclick="dialog.close();connect()">Reconnect</button><button class=primary onclick="mapDialog()" '+(connected?'':'disabled')+'>Map devices</button></div>',true)
  reports()
}
function age(t){
  if(!t)return 'No timestamp'
  const ms=Date.now()-t
  if(ms < -60000)return 'Check system clock'
  if(ms < 60000)return 'Just now'
  if(ms<3600000)return Math.floor(ms/60000)+' min ago'
  return Math.floor(ms/3600000)+' h ago'
}
function reports(){
  const btn=$('#healthBtn'),root=$('#reports')
  const ids=Object.keys(mapping).filter(k=>mapping[k])
  const failed=ids.filter(k=>!available(k)).length
  const powers=ids.filter(k=>k.endsWith('Power')&&available(k))
  const quiet=powers.length>=2&&powers.every(k=>Date.now()-Date.parse(entity(k).last_reported||entity(k).last_updated)>600000)
  if(btn){
    btn.className=connected&&(failed||quiet)?'warn':''
    btn.textContent=!connected?'Diagnostics':failed?failed+' unavailable':quiet?'Check power':'Sensor health'
  }
  if(!root||!dialog.open)return
  const rows=ids.map(k=>{
    const e=entity(k),v=available(k),stamp=Date.parse(e?.last_reported||e?.last_updated)
    const f=feeds.find(x=>k.startsWith(x.id)&&k!==x.id)
    const label=Object.values(studio?.groups||{}).find(g=>g[k])?.[k]||labels[k]||({'outside':'Outside air','lights':'Mood lights'})[k]||(f?f.label+' · '+k.slice(f.id.length):k)
    return '<div class=report><div><strong>'+esc(alias(k,label))+'</strong><small>'+esc(mapping[k])+'</small></div><div class="'+(v?'':'warn')+'">'+(v?value(k):'Unavailable')+'<small>'+esc(age(stamp))+'</small></div></div>'
  }).join('')
  setContent(root,connected?'<p>Core response · '+age(coreReply)+'<br>Last system event · '+age(eventAt)+'</p>'+
   (quiet?'<p class=warn>No recent reports from multiple power meters. Check Tapo in Home Assistant.</p>':'')+
   '<small>Times reflect the last report or update supplied by Home Assistant. Quiet sensors may be working normally.</small>'+(rows||'<p>Choose Map devices to set up your studio.</p>'):'<p>Home Assistant offline. Controls are disabled. Check the Studio Control app log.</p>')
}
function connect(){
  clearTimeout(retry)
  const old=ws;ws=null;old?.close()
  connected=false;failPending();updateStatus('Connecting…')
  const u=new URL('ws',document.baseURI)
  u.protocol=u.protocol==='https:'?'wss:':'ws:'
  const sock=ws=new WebSocket(u.href)
  const timer=setTimeout(()=>sock.close(),15000)
  sock.onmessage=event=>{
    if(ws!==sock)return
    const m=JSON.parse(event.data)
    if(m.type==='snapshot'){
      clearTimeout(timer)
      connected=!!m.online;last=Date.now();bridgeVersion=m.bridge_version
      clockDelta812=Number.isFinite(m.server_time)?m.server_time*1000-last:0
      coreReply=m.reply_at*1000;eventAt=m.event_at*1000
      studio=m.studio||null;entities=m.entities||{};mapping=m.mapping||{};activity=m.activity||[]
      energyPeriod=m.energy_period;meterRevision=m.meter_revision
      samplePower()
      updateStatus(connected?'Home Assistant connected':'Waiting for Home Assistant')
    }else if(m.type==='result'){
      const p=pending.get(m.id)
      if(p){clearTimeout(p.timer);pending.delete(m.id);m.ok?p.resolve(m):p.reject(Error(m.error||'Command failed'))}
    }
  }
  sock.onclose=()=>{
    clearTimeout(timer);if(ws!==sock)return
    ws=null;connected=false;failPending();updateStatus('Disconnected · retrying…');retry=setTimeout(connect,5000)
  }
}
function startIngress(){
  connect()
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      if(pinAction||plugPrompt||pcStep)dialog.close()
      if(wall)syncWall81()
    }
    else if(wall||!ws||ws.readyState>1||Date.now()-last>12000)connect()
  })
  window.addEventListener('online',connect)
  setInterval(()=>{if(ws&&last&&Date.now()-last>25000&&connected){connected=false;updateStatus('Data stale · controls disabled');ws.close()}},3000)
}
function request(type,data={}){
 if(wallRestricted81()&&!allowedWall812(type,data))return Promise.reject(Error('Wall panel locked'))
 return new Promise((resolve,reject)=>{if(!screenOn()||ws?.readyState!==1)return reject(Error('Home Assistant offline'));const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('Request timed out; check actual device state.'))},12000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,type,...data}))})}
function friendly(e){return String(e?.attributes?.friendly_name||e?.entity_id||'Unknown entity')}


const meterFields=[['Power','Power','power'],['Voltage','Voltage','voltage'],['Daily','Daily consumption','energy'],['Weekly','Weekly consumption','energy'],['Monthly','Monthly consumption','energy'],['Yearly','Yearly consumption','energy'],['Current','Measured amps · optional','current'],['Factor','Power factor sensor · optional','power_factor'],['Plug','Smart plug · optional',null]];
const advancedSlots=feeds.flatMap(f=>meterFields.map(([key,title,cls])=>[f.id+key,title,cls?'sensor':'switch',cls]));
const meterKinds=Object.fromEntries(meterFields.map(([key,,cls])=>[key,cls]));
Object.assign(unitScale,{voltage:{V:1,mV:0.001,kV:1000},current:{A:1,mA:0.001},power_factor:{'%':0.01,'':1,'1':1}});
let meterRevision=5,activeFeed='ac',meterView='live',powerUnit='W';
try{const v=localStorage.getItem('studio-display-unit');if(['W','kW','both'].includes(v))powerUnit=v}catch{}
function setPowerUnit(unit){
  if(!['W','kW','both'].includes(unit))return;
  powerUnit=unit;
  try{localStorage.setItem('studio-display-unit',unit)}catch{}
  render();
}
function priorEnergy(k){
  if(bridgeVersion<6||meterRevision>=6)return null;
  const kind=energyPeriod==='today'?'Daily':energyPeriod==='month'?'Monthly':null;
  if(!kind||!k.endsWith(kind))return null;
  const f=k.slice(0,-kind.length);
  return f==='pc'?null:mapping[f+'Energy'];
}
function meterForm(){
  return `<small>Map watts, voltage and measured amps from the same plug. Leave the power factor sensor blank to calculate it. Network + Desk includes the Production PC.</small>
  <div class="feedTabs tabs">${feeds.map(f=>`<button id="feed_${f.id}" onclick="selectFeed('${f.id}')" aria-pressed="${activeFeed===f.id}">${icon(f.icon)}${f.label}</button>`).join('')}</div>
  ${feeds.map((f,i)=>{
    const previous=mapping[f.id+'Energy'],first=priorEnergy(f.id+'Daily')||priorEnergy(f.id+'Monthly');
    const old=previous&&!first&&!mapping[f.id+'Daily']&&!mapping[f.id+'Monthly'];
    return `<div id="feedFields_${f.id}" ${activeFeed===f.id?'':'hidden'}>
      ${f.parent?'<p class=upgradeNotice>Included in Network + Desk. Excluded from totals.</p>':''}
      ${old?`<small>Previous energy sensor · ${description(f.id+'Energy')}. Choose its matching period below.</small>`:''}
      <div class="fields mapping electrical">${advancedSlots.slice(i*meterFields.length,(i+1)*meterFields.length).map(mapField).join('')}</div>
      <small>Use energy sensors that reset each day, week, month and year. Leave missing readings unmapped.</small>
      ${f.id==='desk'?'<p class=upgradeNotice>The desk plug can cut the network and Production PC. It requires two confirmations.</p>':''}
      ${f.id==='ac'?'<p class=upgradeNotice>The plug controls mains power. Use the IR thermostat for normal on/off. Map only an approved, correctly rated aircon supply switch.</p>':''}
    </div>`;
  }).join('')}`;
}
function selectFeed(id){
  activeFeed=id;
  for(const f of feeds){
    $('#feedFields_'+f.id).hidden=f.id!==id;
    $('#feed_'+f.id).setAttribute('aria-pressed',String(f.id===id));
  }
  $('.mapScroll').scrollTop=0;
}
function checkMeterInputs(m){
  const used=new Map();
  for(const key of ['ac','lights'])if(m[key])used.set(m[key],key==='lights'?'Lighting':'Air conditioning');
  for(const f of feeds)for(const [suffix,label] of meterFields){
    const eid=m[f.id+suffix];
    if(!eid||suffix==='Voltage')continue;
    if(used.has(eid))return {id:f.id,reason:`${f.label} · ${label} is already assigned to ${used.get(eid)}.`};
    used.set(eid,f.label+' · '+label);
  }
}
function meterMatch(e,kind){
  const a=e.attributes||{};
  return (kind==='power_factor'?a.device_class===kind:!a.device_class||a.device_class===kind)&&Object.hasOwn(unitScale[kind],a.unit_of_measurement??'');
}
function mapOptions(k,domains,cls){
  const current=mapping[k]||priorEnergy(k),meter=!!cls&&(meterSlots.some(([id])=>id===k)||advancedSlots.some(([id])=>id===k));
  const options=Object.values(entities).filter(e=>{
    if(e.entity_id===current)return true;
    const domain=e.entity_id.split('.')[0],c=e.attributes?.device_class;
    if(!domains.split(',').includes(domain))return false;
    if(k==='outside')return domain==='weather'||c==='temperature';
    if(meter)return meterMatch(e,cls);
    if(cls&&c!==cls)return false;
    return !zones.includes(k)||(!/cloud.connection|connectivity|battery|tamper/i.test(e.entity_id+' '+friendly(e))&&
      (!c||(k==='motion'?['motion','occupancy','presence']:['door','opening','window','garage_door']).includes(c)));
  }).sort((a,b)=>(k==='ac'?Number(b.entity_id.startsWith('climate.'))-Number(a.entity_id.startsWith('climate.')):0)||friendly(a).localeCompare(friendly(b)));
  const counts=new Map();
  for(const e of options)counts.set(friendly(e),(counts.get(friendly(e))||0)+1);
  const missing=current&&!options.some(e=>e.entity_id===current);
  return '<option value="">Not mapped</option>'+(missing?`<option value="${esc(current)}" selected>${esc(current)} · unavailable</option>`:'')+
    options.map(e=>{
      let extra=k==='ac'?(e.entity_id.startsWith('climate.')?' · Thermostat':' · Switch'):'';
      if(k==='outside')extra+=e.entity_id.startsWith('weather.')?' · Weather':' · Sensor';
      if(meter)extra+=' · '+(e.attributes?.unit_of_measurement||(cls==='power_factor'?'PF':'check unit'));
      if(counts.get(friendly(e))>1)extra+=' · '+e.entity_id;
      if(['unknown','unavailable'].includes(e.state))extra+=' · unavailable';
      return `<option value="${esc(e.entity_id)}" ${current===e.entity_id?'selected':''}>${esc(friendly(e)+extra)}</option>`;
    }).join('');
}
function mapField([k,label,domains,cls]){
  const reset=['acEnergy','deskEnergy','audioEnergy'].includes(k)?' onchange="resetPeriod()"':'';
  return `<label>${esc(label)}<select id=map_${k}${reset}>${mapOptions(k,domains,cls)}</select></label>`;
}
function resetPeriod(){
  const period=$('#energyPeriod');if(period)period.value='individual';
}
function mapDialog(tab='security'){
  if(!connected)return settings();
  mappingSession={ws,version:bridgeVersion,baseline:JSON.stringify([mapping,energyPeriod])};
  const legacyNote=legacy.filter(([key])=>mapping[key]).map(([key])=>esc(entity(key)?friendly(entity(key)):mapping[key])).join(' · ');
  modal('Map devices',`
    <div class="tabs" role="group" aria-label="Device groups">${[['security','Security'],['lights','Lighting'],['climate','Climate'],['meters','Meters']].map(([k,n])=>`<button id="tab_${k}" onclick="mapTab('${k}')">${n}</button>`).join('')}</div>
    <div class="mapScroll">
      <div id=group_security>
        <p>Choose Alarmo and the three physical sensors.</p>
        <div class="fields mapping">${slots.slice(0,4).map(mapField).join('')}</div>
      </div>
      <div id=group_lights>
        <p>Choose the smart plug that supplies the studio lights. The switch controls everything plugged into it.</p>
        <div class=fields>${mapField(lightSlot)}</div><small>Choose the main power switch for the plug. Check its load rating before switching lights.</small>
      </div>
      <div id=group_climate>
        <p>Choose the H110 thermostat for temperature and fan controls.</p>
        <div class="fields mapping">${slots.slice(4).map(mapField).join('')}</div>
        ${bridgeVersion>=5?`<div class="fields period">${mapField(outsideSlot)}
          <small>Choose a weather entity for your local area or your own outdoor sensor. Check the location in Home Assistant.</small>
          <details><summary>Add local weather in Home Assistant</summary><p>Go to Settings → Devices &amp; services → Add integration. Choose Meteorologisk institutt (Met.no). Set the location to your local area and give it a recognisable name. Reopen this mapping to select it.</p></details></div>`:'<small></small>'}
      </div>
      <div id=group_meters>
        ${meterForm()}
      </div>
    </div>
    <p id=mapError role=alert class=error></p>
    <div class=panelActions><button type=button onclick="dialog.close()">Cancel</button><button id=saveMap class=primary onclick="saveMapping()">Save mapping</button></div>`,true);
  mapTab(tab);
}
function mapTab(tab){
  for(const id of ['security','lights','climate','meters']){
    $('#group_'+id).hidden=id!==tab;
    $('#tab_'+id).setAttribute('aria-pressed',String(id===tab));
  }
  $('.mapScroll').scrollTop=0;
}
async function saveMapping(){
  const session=mappingSession,error=$('#mapError'),button=$('#saveMap');
  const problem=(tab,message)=>{mapTab(tab);error.textContent=message};
  if(!session||session.ws!==ws||session.version!==bridgeVersion||session.baseline!==JSON.stringify([mapping,energyPeriod])){
    error.textContent='Connection or mapping changed. Reopen Map devices to review.';return;
  }
  const updated=bridgeVersion>=5;
  const fields=slots.concat(updated?[lightSlot,outsideSlot,...(bridgeVersion>=6?advancedSlots:meterSlots)]:legacy);
  const m=Object.fromEntries(fields.map(([k])=>[k,$('#map_'+k).value]));
  const period=bridgeVersion>=6?energyPeriod:updated?$('#energyPeriod').value:'individual';
  if(m.lights&&m.lights===m.ac)return problem('lights','Use a different plug for lighting and air conditioning.');
  if(m.entry&&m.entry===m.door)return problem('security','Choose a different sensor for each door.');
  if(bridgeVersion>=6){
    const issue=checkMeterInputs(m);
    if(issue){selectFeed(issue.id);return problem('meters',issue.reason)}
    if(m.acPlug&&m.acPlug!==mapping.acPlug&&!confirm('Confirm this plug and air conditioner are rated and approved for mains switching. Use the IR controls for daily operation.'))return;
  }
  const ids=meterSlots.map(([k])=>m[k]).filter(Boolean);
  if(ids.length!==new Set(ids).size)return problem('meters','Use each power or energy sensor only once.');
  if(bridgeVersion<6&&period!=='individual'&&!mains.every(f=>m[f.id+'Energy']))return problem('meters','Map all three main energy sensors or choose Separate readings.');
  if(m.ac?.startsWith('switch.')&&m.ac!==mapping.ac&&!confirm('Confirm this air-conditioning switch is manufacturer-approved and has appropriate compressor protection.'))return;
  error.textContent='';button.disabled=true;
  try{
    await request('mapping',{base:mapping,mapping:m,energy_period:period,meter_revision:bridgeVersion>=6?6:5});
    if($('#saveMap')===button){dialog.close();toast('Device mapping saved on the Dell')}
  }catch(e){error.textContent=e.message;button.disabled=false}
}
function entity(k){return entities[mapping[k]]}function available(k){return !!(connected&&entity(k)&&!['unknown','unavailable'].includes(entity(k).state))}function value(k){return available(k)?esc(entity(k).state+' '+(entity(k).attributes?.unit_of_measurement||'')):'—'}function description(k){return !connected?'Offline':!mapping[k]?'Not mapped':!available(k)?'Unavailable':esc(alias(k,entity(k).attributes?.friendly_name||mapping[k]))}

function alarmState(){return available('alarm')?entity('alarm').state:'unavailable'}
function supportedArms(){
  const flags=entity('alarm')?.attributes?.supported_features;
  return ['arm_away','arm_home'].filter(a=>!Number.isInteger(flags)||flags&(a==='arm_away'?2:1));
}
function canAlarm(action){
  const state=alarmState();
  return !!(available('alarm')&&(action==='disarm'?state.startsWith('armed_')||['arming','pending','triggered'].includes(state):state==='disarmed'&&supportedArms().includes(action)));
}
function zoneState(k,state){
  if(k==='alarm')return alarmNames[state]||'Unavailable';
  if(state==='on')return k==='motion'?'Motion':'Open';
  if(state==='off')return k==='motion'?'Clear':'Closed';
  return 'Unavailable';
}
function zoneName(k){return alias(k,entity(k)?.attributes?.friendly_name?friendly(entity(k)):labels[k])}
function zoneOnline(k){return available(k)&&['on','off'].includes(entity(k).state)}
function zoneWarning(){
  const blockers=entity('alarm')?.attributes?.open_sensors;
  if(Array.isArray(blockers)&&blockers.length)return 'Alarmo open · '+blockers.map(id=>entities[id]?friendly(entities[id]):id).join(', ');
  const open=zones.filter(k=>k!=='motion'&&zoneOnline(k)&&entity(k).state==='on');
  if(open.length)return 'Open door'+(open.length>1?'s':'')+' · '+open.map(zoneName).join(', ');
  if(zones.some(k=>!zoneOnline(k)))return 'Some sensors are unavailable or unmapped.';
  if(entity('motion').state==='on')return 'Motion detected in the studio.';
  return '';
}
function alarmActivity(){
  if(!connected||bridgeVersion<5)return;
  modal('Security activity','<small>Recent changes recorded on the Dell. Times in Brisbane.</small><div id=events></div>');
  drawActivity();
}
function drawActivity(){
  const holder=$('#events');if(!holder||!dialog.open)return;
  if(!connected)return setContent(holder,'<p>Activity unavailable while offline.</p>');
  setContent(holder,activity.map(({slot,state,at})=>`<div class=zone>${icon(slot==='alarm'?'shield':slot==='motion'?'motion':'door')}<div><b>${esc(zoneName(slot))}</b><small>${esc(zoneState(slot,state))}</small></div><small class=push>${esc(localTime(at))}<br>${esc(when(at))}</small></div>`).join('')||'<p>No security changes recorded yet.</p>');
}
function security(){
  const state=alarmState(),ready=state==='disarmed',armed=state.startsWith('armed_'),urgent=['pending','triggered'].includes(state);
  const modes=supportedArms();
  if(!modes.includes(armMode)&&modes.length)armMode=modes[0];
  const action=ready?armMode:'disarm';
  const working=alarmPending&&alarmPending.state===state;
  const name=alarmNames[state]||(!connected?'Offline':mapping.alarm?'Unavailable':'Map Alarmo');
  const since=available('alarm')?when(entity('alarm').last_changed):'';
  const online=zones.filter(zoneOnline),doors=online.filter(k=>k!=='motion');
  const open=doors.filter(k=>entity(k).state==='on').length;
  const warning=ready?zoneWarning():'';
  const lastMotion=activity.find(ev=>ev.slot==='motion'&&ev.state==='on');
  const recentMotion=lastMotion&&when(lastMotion.at);
  let subtext=since?'Changed '+since.toLowerCase():description('alarm');
  if(!connected)subtext='Connect to see the alarm state';
  else if(!mapping.alarm)subtext='Choose your alarm in Map devices';
  else if(urgent)subtext=state==='pending'?'Disarm before the entry delay ends':'Check the studio before disarming';
  else if(state==='arming')subtext='Exit delay in progress';
  return `<section id=security class=security>
    <h2>${icon('shield')}Security<button class="textBtn push" onclick="alarmActivity()" ${connected&&bridgeVersion>=5?'':'disabled'}>${icon('clock')}Activity</button></h2>
    <div class="alarmHero ${urgent?'danger':armed?'protected':ready||state==='arming'?'standby':''}" role=status>
      <div class=badge>${icon(wall?wallSymbol81(state):urgent?'alert':armed?'check':ready?'unlock':'shield')}</div>
      <div><strong>${esc(name)}</strong><small>${subtext}</small></div>
    </div>
    <div class=securityActions>
      ${ready?`<div class=tabs role=group aria-label="Arming mode">${['arm_away','arm_home'].map(m=>`<button aria-pressed="${m===armMode}" onclick="armMode='${m}';render()" ${modes.includes(m)&&!working?'':'disabled'}>${icon(m==='arm_away'?'away':'home')}${m==='arm_away'?'Away':'Home'}</button>`).join('')}</div>`:''}
      <button class="primary alarmAction" onclick="keypad('${action}')" ${canAlarm(action)&&!working?'':'disabled'}>${icon(ready||state==='unavailable'?'lock':'unlock')}${working?'Waiting for Alarmo…':state==='unavailable'?'Arm / Disarm':state==='disarming'?'Disarming…':ready&&!modes.length?'Arming unavailable':actions[action]}</button>
      <small class="${warning?'gold':''}">${warning?esc(warning):available('alarm')?'Alarmo PIN required':'Controls locked until Alarmo is available'}</small>
    </div>
    <div class=zoneStats>
      <div><b>${online.length||connected?online.length+' / 3':'—'}</b><small>Sensors online</small></div>
      <div><b class="${open?'gold':''}">${doors.length?open+' / '+doors.length:'—'}</b><small>Doors open</small></div>
      <div><b>${zoneOnline('motion')?zoneState('motion',entity('motion').state):'—'}</b><small>Motion</small></div>
    </div>
    <div class=zones>${zones.map(k=>{
      const live=zoneOnline(k),state=live?entity(k).state:null,stamp=live?when(entity(k).last_changed):'';
      const hint=k==='motion'&&live&&state==='off'&&recentMotion?'Motion '+recentMotion.toLowerCase():stamp?'Changed '+stamp.toLowerCase():!connected?'Offline':!mapping[k]?'Not mapped':labels[k];
      return `<div class=zone>${icon(k==='motion'?'motion':'door')}<div><b>${esc(zoneName(k))}</b><small>${esc(hint)}</small></div><span class="push ${live?state==='on'?'gold':'success':'muted'}">${live?zoneState(k,state):'—'}</span></div>`;
    }).join('')}</div>
    ${connected&&bridgeVersion<5?'<small></small>':''}
  </section>`;
}
function digit(n){
  const field=$('#alarmPin');
  if(!field||field.disabled)return;
  field.value=n==='clear'?'':n==='back'?field.value.slice(0,-1):(field.value+n).slice(0,32);
  $('#alarmError').textContent='';
}
function keypad(action){
  if(wallRestricted81()&&(document.hidden||action!=='disarm'))return;
  if(!screenOn()||!canAlarm(action)||alarmPending)return;
  const label=actions[action],expected=mapping.alarm,warning=action==='disarm'?'':zoneWarning();
  const alpha=entity('alarm').attributes?.code_format==='text';
  modal(label,`<form id=alarmForm class=fields autocomplete=off>
    ${warning?`<p class=upgradeNotice>${esc(warning)}</p>`:''}
    ${wall&&action==='disarm'?'<div id=pinCountdown812 role=timer aria-live=off></div>':''}
    <label>Alarmo PIN<input type=password id=alarmPin inputmode="${alpha?'text':'numeric'}" autocomplete=off autocapitalize=none spellcheck=false maxlength=32 required></label>
    <div class=pad>${['1','2','3','4','5','6','7','8','9','clear','0','back'].map(n=>`<button type=button onclick="digit('${n}')" ${n==='back'?'aria-label="Delete digit"':''}>${n==='clear'?'Clear':n==='back'?icon('backspace'):n}</button>`).join('')}</div>
    <p id=alarmError role=alert class=error></p>
    <button type=submit class="primary alarmAction" id=submitAlarm>${icon(action==='disarm'?'unlock':'lock')}Confirm ${label.toLowerCase()}</button>
    <small>Home Assistant verifies your PIN. Studio Control never saves it.</small></form>`,false,action==='disarm');
  pinAction={action,expected};if(wall)count8();
  const form=$('#alarmForm'),field=$('#alarmPin'),error=$('#alarmError'),button=$('#submitAlarm');
  form.onsubmit=async event=>{
    event.preventDefault();
    if(alarmPending||button.disabled)return;
    if(!screenOn()||!canAlarm(action)||expected!==mapping.alarm){field.value='';dialog.close();toast('Alarm changed. Check the current state.');return}
    const code=field.value;field.value='';
    if(!code.trim()){error.textContent='Enter your Alarmo PIN.';return}
    button.disabled=field.disabled=true;
    const job={state:alarmState(),expected};
    alarmPending=job;render();
    try{
      await request('action',{slot:'alarm',action,expected_entity:expected,code});
      if($('#alarmForm')===form)dialog.close();
      if(alarmPending===job){
        toast('Request sent. Waiting for Alarmo to confirm.');
        setTimeout(()=>{
          if(alarmPending!==job)return;
          alarmPending=null;render();toast('No alarm change confirmed. Check Alarmo and your PIN.');
        },10000);
      }
    }catch(e){
      if(alarmPending===job)alarmPending=null;
      if(dialog.open&&$('#alarmForm')===form){error.textContent=e.message;button.disabled=field.disabled=false}
      else toast(e.message);
      render();
    }
  };
}
dialog.onclose=()=>{
  if(dialog.open)return;
  pinAction=null;plugPrompt=null;mappingSession=null;pcStep=null;
  const pin=$('#alarmPin');if(pin)pin.value='';
  dialog.innerHTML='';
};

function lightState(){
  const state=entity('lights')?.state;
  return bridgeVersion>=5&&available('lights')&&['on','off'].includes(state)?state:null;
}
async function toggleLight(){
  const state=lightState();
  const gated=wallRestricted81()
  if(sceneBusy||!screenOn()||!state||lightPending||(gated&&alarmState()!=='armed_home'))return;
  const job={expected:mapping.lights,state};
  lightPending=job;render();
  try{
    const change={expected_entity:job.expected,action:state==='on'?'off':'on'}
    if(gated)await request('wallLight',{...change,expected_alarm:mapping.alarm,expected_state:state})
    else await request('action',{...change,slot:'lights'});
    setTimeout(()=>{
      if(lightPending!==job)return;
      lightPending=null;render();toast('No change confirmed. Check the lighting plug.');
    },8000);
  }catch(e){
    if(lightPending===job)lightPending=null;
    render();toast(e.message);
  }
}
function lighting(){
  const state=lightState(),on=state==='on';
  const info=!connected?'Offline':bridgeVersion<5?'Bridge v6 required':!mapping.lights?'Choose a smart plug':description('lights');
  return `<div class="lighting row ${on?'lit':''}"><span class=lamp>${icon('bulb')}</span>
    <div class=lightName><strong>Lighting</strong><small>${info}</small></div>
    ${connected?`<button class="textBtn push" onclick="mapDialog('lights')" aria-label="Map lighting smart plug">${mapping.lights?icon('settings'):'Map plug'}</button>`:'<div class=push></div>'}
    <span class="plugStatus ${on?'gold':'muted'}" role=status>${lightPending?'Waiting…':on?'On':state?'Off':'—'}</span>
    <button class="switch ${on?'on':''}" aria-label="Studio lighting" role=switch aria-checked="${on}" onclick="toggleLight()" ${state&&!lightPending?'':'disabled'}></button></div>`;
}

function outsideTemp(){
  if(!available('outside'))return '—';
  const e=entity('outside'),a=e.attributes||{},weather=e.entity_id.startsWith('weather.');
  const raw=weather?a.temperature:e.state,u=weather?a.temperature_unit:a.unit_of_measurement;
  if(raw==null||!['number','string'].includes(typeof raw)||!String(raw).trim()||!Number.isFinite(Number(raw)))return '—';
  let temp=Number(raw);
  if(u==='°F'||u==='F')temp=(temp-32)*5/9;
  else if(u==='K')temp-=273.15;
  else if(!['°C','C'].includes(u))return '—';
  return Number(temp.toFixed(1))+' °C';
}
function acOn(){let e=entity('ac');return available('ac')&&!['off','unknown','unavailable'].includes(e.state)}
function climateAttrs(){return entity('ac')?.attributes||{}}
function tempSpec(){let a=climateAttrs(),lo=a.min_temp,hi=a.max_temp,step=a.target_temp_step??1,t=a.temperature;return [lo,hi,step,t].every(Number.isFinite)&&step>0&&hi>=lo?{lo,hi,step,t}:null}
function acModes(){return (climateAttrs().hvac_modes||[]).filter(x=>['cool','off'].includes(x))}
function fanModes(){return (climateAttrs().fan_modes||[]).filter(x=>typeof x==='string'&&['auto','low','high'].includes(x.toLowerCase()))}
async function climateCommand(action,data={}){if(busy||!available('ac')||bridgeVersion<3)return;busy=true;render();try{await request('action',{slot:'ac',action,...data});toast('Command accepted · awaiting reported state')}catch(e){toast(e.message)}finally{busy=false;render()}}
async function acToggle(){if(busy||!available('ac'))return;if(entity('ac').entity_id.startsWith('climate.'))return climateCommand('set_hvac_mode',{mode:acOn()?'off':'cool'});busy=true;render();try{await request('action',{slot:'ac',action:acOn()?'off':'on'});toast('Request sent · waiting for device state')}catch(e){toast(e.message)}finally{busy=false;render()}}
function stepTemp(dir){let s=tempSpec();if(!s)return;let next=Number((s.lo+(Math.round((s.t-s.lo)/s.step)+dir)*s.step).toFixed(6));if(next>=s.lo&&next<=s.hi)climateCommand('set_temperature',{temperature:next})}

function chooseTarget(n){
  const spec=tempSpec(),t=Number(n);
  if(!spec||n===''||!Number.isFinite(t)||!available('ac')||entity('ac').state!=='cool'||t<spec.lo||t>spec.hi||Math.abs((t-spec.lo)/spec.step-Math.round((t-spec.lo)/spec.step))>1e-6)return;
  if(t!==spec.t)climateCommand('set_temperature',{temperature:t});
}
function targetPicker(s,active,unit){
  if(!s||!active)return '';
  const count=Math.floor((s.hi-s.lo)/s.step+1e-6)+1;
  if(!Number.isSafeInteger(count)||count>1500)return '';
  return `<select class=targetPick aria-label="Choose target temperature" onchange="chooseTarget(this.value)">${Array.from({length:count},(_,i)=>{
    const t=Number((s.lo+i*s.step).toFixed(6));
    return `<option value="${t}" ${t===s.t?'selected':''}>${t} ${esc(unit)}</option>`;
  }).join('')}</select><span class=pickHint>Tap to select</span>`;
}
function climateMode(mode){if(acModes().includes(mode))climateCommand('set_hvac_mode',{mode})}
function climateFan(i){let mode=fanModes()[i];if(mode)climateCommand('set_fan_mode',{mode})}
function thermostat(){let e=entity('ac'),a=climateAttrs(),s=available('ac')?tempSpec():null,enabled=!!available('ac')&&!busy&&bridgeVersion>=3,isClimate=!mapping.ac||(e?.entity_id||mapping.ac||'').startsWith('climate.'),mode=available('ac')?e.state:'unavailable',cool=available('ac')&&mode==='cool',unit=a.temperature_unit||entity('temp')?.attributes?.unit_of_measurement||'°C',powerDisabled=!enabled||!acModes().includes(cool?'off':'cool'),target=available('ac')&&Number.isFinite(a.temperature)?esc(a.temperature)+'°':'—',arc=s&&s.hi>s.lo?Math.max(0,Math.min(100,(s.t-s.lo)/(s.hi-s.lo)*100)):0;
const power=`<button role=switch aria-label="Air conditioning power" aria-checked="${acOn()}" class="push switch ${acOn()?'on':''}" onclick="acToggle()" ${isClimate?powerDisabled?'disabled':'':available('ac')&&!busy?'':'disabled'}></button>`;
return `<section class=thermostat id=climate><h2>${icon('snow')}Studio air conditioning ${power}</h2><div class=thermoName><span>${description('ac')}</span><span class="thermoStatus ${available('ac')&&cool?'gold':'muted'}">${available('ac')?esc(cool?'Cool':mode==='off'?'Off':mode):'Unavailable'}</span></div><div class=roomReadings><div><small>Room</small><strong>${value('temp')}</strong></div><div><small>Humidity</small><strong>${value('humidity')}</strong></div><div title="Outside air"><small>Outside</small><strong>${outsideTemp()}</strong></div></div><div class=outdoorSource>${icon('map')} your local area · ${mapping.outside?description('outside'):connected?'<button class=textBtn onclick="mapDialog(\'climate\')">Map outside temperature</button>':'Outside air'}</div>${isClimate?`<div class=thermoDial><button class=tempBtn aria-label="Decrease target temperature" onclick="stepTemp(-1)" ${enabled&&cool&&s&&s.t-s.step>=s.lo-1e-6?'':'disabled'}>−</button><div class=targetDial><svg viewBox="0 0 180 146" aria-hidden=true><path d="M 27 120 A 74 74 0 1 1 153 120" fill="none" stroke="#38383b" stroke-width="8" stroke-linecap="round"/><path d="M 27 120 A 74 74 0 1 1 153 120" fill="none" stroke="${cool?'#f5c762':'#77777a'}" stroke-width="8" stroke-linecap="round" pathLength="100" stroke-dasharray="${arc} 100"/></svg><div class=targetText><small>Target temperature</small><strong>${target}</strong>${enabled&&cool&&s?targetPicker(s,true,unit):`<small>${esc(unit)}</small>`}</div></div><button class=tempBtn aria-label="Increase target temperature" onclick="stepTemp(1)" ${enabled&&cool&&s&&s.t+s.step<=s.hi+1e-6?'':'disabled'}>+</button></div><div class=rangeNote>${s?'Range '+esc(s.lo)+'–'+esc(s.hi)+' '+esc(unit)+' · '+esc(s.step)+'° steps':'Temperature limits unavailable'}</div><div class=controlLabel>Mode</div><div class=modeGrid>${['off','cool'].map(m=>`<button class="modeChoice ${mode===m?'active':''}" aria-pressed="${mode===m}" onclick="climateMode('${m}')" ${enabled&&acModes().includes(m)?'':'disabled'}>${icon(m==='off'?'power':'snow')}${m==='off'?'Off':'Cool'}</button>`).join('')}</div><div class=controlLabel>Fan speed</div><div class=fanGrid>${['low','high','auto'].map(m=>{let i=fanModes().findIndex(x=>x.toLowerCase()===m);let selected=available('ac')&&typeof a.fan_mode==='string'&&a.fan_mode.toLowerCase()===m;return `<button class="modeChoice ${selected?'active':''}" aria-pressed="${selected}" onclick="climateFan(${i})" ${enabled&&cool&&i>=0?'':'disabled'}>${m[0].toUpperCase()+m.slice(1)}</button>`}).join('')}</div><small>${!connected?"Connect to see the thermostat and room sensors.":!mapping.ac?"Choose the H110 thermostat in Map devices.":"Infrared controls show the settings reported by Home Assistant."}</small>`:'<p class=muted>Map the Tapo H110 climate entity to unlock target temperature and fan speed.</p>'}<div class="row foot">${[['Fridge','fridge'],['Freezer','freezer']].map(([n,k],i)=>`<div class=cold><div class="row muted">${icon(i?'snow':'fridge')}${n}</div><strong>${value(k)}</strong><small>${description(k)}</small></div>`).join('')}</div></section>`}
function toast(s){$('.toast').textContent=s;setTimeout(()=>{if($('.toast').textContent===s)$('.toast').textContent=''},4000)}


let plugPrompt=null;
const plugPending=new Map();
function plugState(id){
  const k=id+'Plug';
  return available(k)&&['on','off'].includes(entity(k).state)?entity(k).state:null;
}
function plugControl(f){
  const k=f.id+'Plug';
  if(!mapping[k])return '';
  const state=plugState(f.id),on=state==='on',pending=plugPending.has(f.id);
  return `<button class="plugBtn ${on?'onPlug':''}" aria-label="${f.label} smart plug" role=switch aria-checked="${on}" ${state&&!pending?'':'disabled'} onclick="promptPlug('${f.id}')">${icon('power')}${pending?'Waiting':!state?'Offline':on?'On':'Off'}</button>`;
}
function promptPlug(id){
  const f=feeds.find(x=>x.id===id),state=plugState(id);
  if(sceneBusy||!screenOn()||!state||!f||plugPending.has(id))return;
  const off=state==='on',label=f.label+' plug',action=off?'off':'on',slot=id+'Plug';
  const job={id,slot,state,action,expected:mapping[slot],step:1};
  const message={
    desk:off?'This can shut down the Production PC, disconnect the network and leave you unable to switch it back on remotely.':'This restores power to the network, desk and downstream PC equipment.',
    pc:off?'Shut the PC down normally first. Cutting power while it is running can cause data loss.':'This restores mains power to the PC. The computer may stay shut down.',
    audio:off?'Mute the audio outputs and shut down powered speakers or amplifiers first.':'Check audio levels before powering up equipment.',
    ac:off?'This cuts mains power to the air conditioner. Turn it off with the IR thermostat first and wait for it to stop.':'Restore aircon mains power only when safe. Observe the manufacturer’s minimum restart interval.'
  }[id];
  modal(label,`<p>${message}</p><small>${description(slot)}</small>
    <div class=fields><button class="${off?'cut':'primary'}" onclick="confirmPlug()">${id==='desk'?'Continue · 1 of 2':'Turn plug '+action}</button>
    <button onclick="dialog.close()">Cancel</button></div>`);
  plugPrompt=job;
}
function validPrompt(job){
  return job&&screenOn()&&mapping[job.slot]===job.expected&&plugState(job.id)===job.state;
}
async function confirmPlug(){
  const job=plugPrompt;
  if(!validPrompt(job)||!dialog.open){dialog.close();return}
  if(job.id==='desk'&&job.step===1){
    job.step=2;
    const off=job.action==='off';
    modal('Network + Desk · 2 of 2',`<p class=upgradeNotice>${off?'You may need someone at the studio to restore power.':'Network equipment and the Production PC supply may power up together.'}</p>
    <label class=remember><input type=checkbox id=deskCheck onchange="document.getElementById('deskFinal').disabled=!this.checked">${off?'I have shut down the PC and can restore power locally.':'I have checked the connected equipment is safe to power on.'}</label>
    <button onclick="dialog.close()">Cancel</button><button class="${off?'cut':'primary'}" id=deskFinal disabled onclick="confirmPlug()">Switch Network + Desk ${job.action}</button>`);
    plugPrompt=job;return;
  }
  if(job.id==='desk'&&(job.step!==2||!$('#deskCheck')?.checked))return;
  if(plugPending.has(job.id))return;
  plugPrompt=null;dialog.close();
  plugPending.set(job.id,job);render();
  try{
    await request('action',{slot:job.slot,action:job.action,expected_state:job.state,expected_entity:job.expected,confirmed:true,...(job.id==='desk'?{confirm_desk:job.action}:{})});
    setTimeout(()=>{
      if(plugPending.get(job.id)!==job)return;
      plugPending.delete(job.id);render();toast('No power change confirmed. Check the smart plug.');
    },9000);
  }catch(e){
    if(plugPending.get(job.id)===job)plugPending.delete(job.id);
    render();toast(e.message);
  }
}

function reading(id,kind){
  const key=id+kind,current=mapping[key]||priorEnergy(key),e=entities[current],type=meterKinds[kind]||kind.toLowerCase();
  if(!connected||!e||!meterMatch(e,type)||e.state==null||!String(e.state).trim())return null;
  const scaled=Number(e.state)*unitScale[type][e.attributes.unit_of_measurement??''];
  return Number.isFinite(scaled)&&scaled>=0?scaled:null;
}
// Only measured current can feed VA. Never feed derived amps back into PF.
function electrical(id,w,v,current){
  const measured=reading(id,'Factor')
  const stale=kind=>{
    const stamp=reportAt(id+kind)
    return Number.isFinite(stamp)&&Date.now()-stamp>(studio?.prefs?.quiet||15)*60000
  }
  const mapped=measured!==null&&measured>=0&&measured<=1&&!stale('Factor')
  const product=v>0&&current!==null?v*current:null
  const va=Number.isFinite(product)&&!stale('Voltage')&&!stale('Current')?product:null
  const ratio=va>0&&w!==null&&!stale('Power')?w/va:null
  const inconsistent=va!==null&&w!==null&&!stale('Power')&&w>va
  const factor=va===0?null:mapped?measured:ratio!==null&&ratio<=1?ratio:null
  const source=factor===null?'':mapped?'Sensor':'Calculated'
  let note=''
  if(inconsistent)note='Watts exceed VA. Check the sensors and update times.'
  else if(va===null)note=current===null||!v?'VA needs voltage and measured current.':'Check voltage and current report times.'
  else if(va===0)note='No current. Power factor is undefined.'
  else if(factor===null)note='Check the power reading and report time.'
  return {va,factor,source,note}
}
function powerDetails(f){
  const pct=f.factor===null?'—':(f.factor*100).toFixed(1)+'%'
  return `<div class="apparent">
    <div><small>Apparent power</small><b>${unit(f.va,'VA')}</b></div>
    <div><small>Power factor</small><b>${pct}</b> ${f.source?'<span>'+f.source+'</span>':''}</div>
  </div>${f.note?'<small class="meterHint">'+f.note+'</small>':''}`
}
function getFeed(f){
  const id=f.id,w=reading(id,'Power'),v=reading(id,'Voltage'),current=reading(id,'Current');
  const detail=electrical(id,w,v,current),pf=detail.factor,validFactor=detail.source==='Sensor'&&pf>0;
  let amps=current,quality=current!==null?'Measured':'';
  if(current===null&&v>0&&w!==null&&(validFactor||!mapping[id+'Factor'])){
    amps=w/(v*(validFactor?pf:1));quality=validFactor?'Calculated':'Estimate';
  }
  return {...f,...detail,w,v,amps,quality,kwh:reading(id,'Energy'),daily:reading(id,'Daily'),monthly:reading(id,'Monthly')};
}
function meterData(){
  const rows=feeds.map(getFeed),main=rows.filter(r=>!r.parent);
  function sum(field,kind){
    const keys=rows.map(r=>mapping[r.id+kind]||priorEnergy(r.id+kind)).filter(Boolean);
    if(keys.length!==new Set(keys).size||main.some(r=>r[field]===null))return null;
    return main.reduce((total,r)=>total+r[field],0);
  }
  const desk=rows.find(r=>r.id==='desk').w,pc=rows.find(r=>r.id==='pc').w;
  return {rows,power:sum('w','Power'),energy:energyPeriod==='individual'?null:sum('kwh','Energy'),
    daily:sum('daily','Daily'),monthly:sum('monthly','Monthly'),
    powerCount:main.filter(r=>r.w!==null).length,energyCount:main.filter(r=>r.kwh!==null).length,
    remainder:desk!==null&&pc!==null&&desk>=pc?desk-pc:null,inconsistent:desk!==null&&pc!==null&&desk<pc};
}
function unit(n,kind='W'){
  if(n===null||!Number.isFinite(n))return '—';
  const scale=kind==='kW'?4:kind==='A'||kind==='kWh'?3:1;
  const value=n>0&&n<0.5*10**(-scale)?'&lt;'+(10**(-scale)).toFixed(scale):n.toLocaleString('en-AU',{maximumFractionDigits:scale});
  return value+'<span class=unit> '+kind+'</span>';
}
function watts(w){
  if(w===null)return '—';
  if(powerUnit==='kW')return unit(w/1000,'kW');
  return unit(w)+(powerUnit==='both'?`<small class=also>${unit(w/1000,'kW')}</small>`:'');
}
function powerPanel(){
  const d=meterData(),live=meterView==='live',est=d.rows.some(f=>f.quality==='Estimate');
  return `<section id=energy class="energy v6">
    <h2>${icon('bolt')}Power &amp; energy${connected?'<button class="textBtn push" onclick="mapDialog(\'meters\')">Map meters</button>':''}</h2>
    <div class=totalPower><div><small>Monitored power</small><strong class=gold>${watts(d.power)}</strong></div>
      <div class=unitGroup><div class=tabs role=group aria-label="Power units">${['W','kW','both'].map(v=>`<button aria-pressed="${powerUnit===v}" onclick="setPowerUnit('${v}')">${v==='both'?'Both':v}</button>`).join('')}</div>
      <small>${connected?d.powerCount+' of 3 reporting':'Offline'}</small></div></div>
    <div class=splitBar>${d.power>0?d.rows.filter(r=>!r.parent&&r.w>0).map(r=>`<i style="background:${r.colour};flex:${r.w}"></i>`).join(''):''}</div>
    <div class=meterSummary>${[['Today','daily'],['This month','monthly']].map(([label,k])=>`<div><small>${label}</small><strong>${unit(d[k],'kWh')}</strong>${connected&&d[k]===null?`<small>${d.rows.filter(r=>!r.parent&&r[k]!==null).length} of 3 reporting</small>`:''}</div>`).join('')}</div>
    <div class="tabs views"><button aria-pressed="${live}" onclick="meterView='live';render()">Live power</button><button aria-pressed="${!live}" onclick="meterView='energy';render()">Consumption</button></div>
    <div class=loadList>${d.rows.map(f=>`<div class="load ${f.parent?'child':''}">
      <div class=row><b style="color:${f.colour||'var(--m)'}">${icon(f.icon)}</b><strong>${esc(alias(f.id+'Power',f.label))}</strong>${f.parent?'<small>Included</small>':''}<div class=push>${plugControl(f)}</div></div>
      <div class="loadValues ${live?'':'periods'}">${live?
      `<div><small>Power</small>${watts(f.w)}</div><div><small>Voltage</small>${unit(f.v,'V')}</div><div><small>${f.quality||'Current'}</small>${f.quality==='Estimate'?'≈ ':''}${unit(f.amps,'A')}</div>`:
      `<div><small>Today</small>${unit(f.daily,'kWh')}</div><div><small>This month</small>${unit(f.monthly,'kWh')}</div>`}
      </div>
      ${live?powerDetails(f):''}
      ${connected&&!live&&mapping[f.id+'Energy']&&!['Daily','Monthly'].some(t=>mapping[f.id+t]||priorEnergy(f.id+t))?`<small>Previous reading · ${unit(f.kwh,'kWh')}</small>`:''}
    </div>`).join('')}</div>
    <small class="meterNote ${d.inconsistent?'gold':''}">${d.inconsistent?'PC power exceeds its parent reading. Check update times.':d.remainder!==null&&live?'Network + Desk excluding PC · '+watts(d.remainder):'Production PC is included in Network + Desk and counted once.'}</small>
    ${live&&est?'<small>≈ Amps assume a power factor of 1. Actual current can be higher. Use a measured current sensor for load checks.</small>':''}
    ${connected&&!live?'<small>Daily and monthly totals use their own sensors. Each needs all three main meters.</small>':''}
    ${live?`<div class="trend foot"><div class=row><b>Power trend</b><small class=push>${history.length>1?'Peak '+watts(Math.max(...history.map(p=>p.w))):'This session'}</small></div>${plot()}</div>`:''}
  </section>`;
}
function samplePower(){
  const key=JSON.stringify(['studio',...mains.map(f=>mapping[f.id+'Power'])]);
  const w=meterData().power,t=Date.now(),prev=history.at(-1);
  if(key!==sampleKey||w===null||prev&&t-prev.t>30000)history=[];
  sampleKey=key;
  if(w!==null&&(!history.length||t-prev.t>=15000)){history.push({t,w});history=history.slice(-240)}
}
function plot(){
  if(history.length<2)return `<div class=chartWaiting>${icon('chart')}<small>${!connected?'Connect to start the power chart':meterData().power===null?'The chart needs all three main power sensors.':'Collecting live readings every 15 seconds…'}</small></div>`;
  const max=Math.max(1,...history.map(p=>p.w)),points=history.map((p,i)=>`${i*360/(history.length-1)},${80-p.w/max*74}`).join(' ');
  return `<svg class=chart viewBox="0 0 360 81" preserveAspectRatio="none" role=img aria-label="Monitored power over this session">
    <defs><linearGradient id=fade x2="0" y2="1"><stop stop-color="#f5c762" stop-opacity=".26"/><stop offset="1" stop-color="#f5c762" stop-opacity="0"/></linearGradient></defs>
    <path d="M0 6H360M0 43H360M0 80H360" stroke="#383838" stroke-dasharray="3 4"/>
    <polygon points="0,81 ${points} 360,81" fill="url(#fade)"/>
    <polyline points="${points}" stroke="#f5c762" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/></svg>
    <div class="row muted">${localTime(history[0].t)}<span class=push>${localTime(history.at(-1).t)}</span></div>`;
}
function metering(){return powerPanel()}
// Only the wall display is gated. The bridge checks the Home light and Alarmo again.
let gateActive81=false, clockDelta812=0
const armed812=state=>state==='armed_home'||state==='armed_away'
function wallRestricted81(){
 if(!wall)return false
 if(document.hidden||!screenOn()||!studio)return true
 const state=alarmState()
 if(armed812(state))return true
 return !(state==='disarmed'||state.startsWith('armed_'))
}
function allowedWall812(type,data){
 if(document.hidden||!screenOn()||!studio)return false
 const mode=alarmState()
 if(type==='action')return data.slot==='alarm'&&data.action==='disarm'&&data.expected_entity===mapping.alarm&&canAlarm('disarm')
 if(type==='wallLight')return mode==='armed_home'&&data.expected_alarm===mapping.alarm&&
   data.expected_entity===mapping.lights&&data.expected_state===lightState()&&!!lightState()&&
   data.action===(lightState()==='on'?'off':'on')
 if(type==='kioskBrightness')return armed812(mode)&&data.mode===mode&&data.expected_entity===mapping.alarm&&
   !!kiosk812.target&&data.target===kiosk812.target
 return false
}
function wallSymbol81(state){
 if(state==='disarmed')return 'unlock'
 if(state.startsWith('armed_')||['pending','triggered','disarming'].includes(state))return 'lock'
 return 'shield'
}
function mood812(){
 const state=lightState(),on=state==='on'
 const label=!state?'Unavailable':lightPending?'Waiting…':on?'On':'Off'
 return `<button class="mood812" role=switch aria-label="Mood lights" aria-checked="${on}" onclick="toggleLight()" ${state&&!lightPending&&!sceneBusy?'':'disabled'}>
  ${icon('bulb')}<span>Mood lights</span><small>${label}</small><i aria-hidden=true></i>
 </button>`
}
function wallAlarm81(){
 const state=!document.hidden&&screenOn()?alarmState():'unavailable'
 const urgent=['pending','triggered'].includes(state)
 const delay=state==='arming'||state==='pending'
 const waiting=!!alarmPending||state==='disarming'
 const disarm=state!=='unavailable'&&canAlarm('disarm')&&!waiting
 const title=state==='arming'?'Exit delay':alarmNames[state]||'Alarm unavailable'
 const caption=waiting?'Waiting for Alarmo…':disarm?(state==='arming'?'Tap to cancel arming':'Tap to disarm'):'Waiting for alarm status…'
 const face=delay?'<span id=gateCountdown81 role=timer aria-live=off>–:––</span>':icon(wallSymbol81(state))
 return `<div class="wallAlarm81 ${urgent?'urgent81':''} ${delay?'timed812':''}">
  <div class="wallStatus81"><div>SHOW HAUS <span class=gold>AV</span></div>
   <h1 role=status>${esc(title)}</h1></div>
  <button class="${delay?'clockFace812':'lockFace81'}" aria-label="${state==='arming'?'Cancel arming':'Disarm'} with Alarmo PIN" onclick="keypad('disarm')" ${disarm?'':'disabled'}>
   ${face}
  </button>
  <div class="wallPrompt81"><b>${caption}</b>
   ${disarm?'<small>Alarmo PIN required</small>':''}
   ${state==='armed_home'?mood812():''}</div>
 </div>`
}
function syncWall81(){
 if(!document.body)return false
 const locked=wallRestricted81()
 syncBrightness812()
 const dashboard=$('#dashboard81'),gate=$('#gate81')
 dashboard.hidden=dashboard.inert=locked
 gate.hidden=!locked
 if(locked!==gateActive81){
   gateActive81=locked
   page81=locked?'security':'home'
   document.body.dataset.page=page81
   inspect81=null;source81='total'
   $('.toast').textContent=''
   window.scrollTo(0,0)
 }
 if(!locked)return false
 if(!connected){chart81=null;chartDue=0}
 // A live snapshot must not dismiss an in-progress disarm keypad.
 const validPin=pinAction?.action==='disarm'&&pinAction.expected===mapping.alarm&&screenOn()&&canAlarm('disarm')
 if(dialog.open&&!validPin){
   const pin=$('#alarmPin')
   if(pin)pin.value=''
   pinAction=null;dialog.close()
 }
 mappingSession=editor=pcStep=plugPrompt=null
 setContent(gate,wallAlarm81())
 count8()
 return true
}

function render(){
  if(!connected){history=[];activity=[];bridgeVersion=0;entities={}}
  if(plugPrompt&&!validPrompt(plugPrompt)){plugPrompt=null;dialog.close()}
  for(const [id,job] of plugPending)if(!validPrompt(job))plugPending.delete(id);
  if(lightPending&&(lightPending.expected!==mapping.lights||lightPending.state!==lightState()))lightPending=null;
  if(alarmPending&&(alarmPending.expected!==mapping.alarm||alarmPending.state!==alarmState()))alarmPending=null;
  if(pinAction&&dialog.open&&(!canAlarm(pinAction.action)||pinAction.expected!==mapping.alarm)){
    const field=$('#alarmPin');if(field)field.value='';
    dialog.close();pinAction=null;
  }
  if(syncWall81())return;
  reports();drawActivity();
  $('.sim').textContent=connected?'Connected':'Offline';
  $('.sim').className='sim push'+(connected?' live':'');
  setContent($('#connectionNote'),`<div class="notice ${connected?'paired':''}"><div class=network>${icon('wifi')}<div><b>${esc(status)}</b><small>${connected?(Object.keys(mapping).length+' devices and sensors mapped'):'Studio Control · Dell'}</small></div></div><button class="${connected?'':'primary'}" onclick="${connected?'mapDialog()':'settings()'}">${connected?'Map devices':'Diagnostics'}</button></div>`);
  setContent($('#lightStrip'),lighting());
  const root=$('.grid');
  if(!root._ready){
    root.innerHTML='<div id=securityPanel></div><div id=climatePanel></div><div id=meterPanel></div>';
    root._ready=true;
  }
  setContent($('#securityPanel'),security());
  setContent($('#climatePanel'),thermostat());
  setContent($('#meterPanel'),metering());draw8();
}
let studio=null,sceneBusy=false,layout=['climate','security','systems','meter','cost','network'],hiddenCards=[],theme='auto',wall=false,editor=null;
const cards={security:'Security',climate:'Climate',systems:'Lights & audio',meter:'Power',cost:'Today',network:'Network'};
function alias(k,fallback){
 const a=studio?.prefs.aliases[k];return a?((a[1]?a[1]+' ':'')+(a[0]||fallback)):fallback
}
function stored(){
 try{
 const x=JSON.parse(localStorage.getItem('studio8')||'{}')
 if(Array.isArray(x.layout)){
 const valid=[...new Set(x.layout.filter(k=>Object.hasOwn(cards,k)))]
 layout=valid.concat(Object.keys(cards).filter(k=>!valid.includes(k)))
 }
 hiddenCards=layout.filter(k=>x.hidden?.includes(k));theme=['light','dark','auto'].includes(x.theme)?x.theme:'auto';wall=!!x.wall
 }catch{}
}
function appearance(){
 document.body.classList.toggle('bright',theme==='light'||theme==='auto'&&matchMedia('(prefers-color-scheme: light)').matches);
 document.body.classList.toggle('wall',wall);
 try{localStorage.setItem('studio8',JSON.stringify({layout,hidden:hiddenCards,theme,wall}))}catch{}
 draw81()
}
function moveCard(i,d){
 const j=i+d;if(j<0||j>=layout.length)return;
 [layout[i],layout[j]]=[layout[j],layout[i]];appearance();customise()
}
function toggleCard(k){
 hiddenCards=hiddenCards.includes(k)?hiddenCards.filter(x=>x!==k):hiddenCards.concat(k);appearance();customise()
}
async function tablet(){
 if(wallRestricted81())return
 wall=!wall;dialog.close();go81('home');appearance();render()
 try{if(wall)await document.documentElement.requestFullscreen();else if(document.fullscreenElement)await document.exitFullscreen()}catch{if(wall)toast('Compact view active. Full screen requires browser permission.')}
}
// Bind this display separately from the studio's iPhone notification settings.
// Exclude the device target and temporary brightness from portable backups.
const kioskKey812='studio.wall.ipad.812'
const target812=name=>typeof name==='string'&&/^mobile_app_[a-z0-9_]{1,100}$/.test(name)
const percent812=n=>Number.isInteger(n)&&n>=2&&n<=100
function readKiosk812(){
 try{
   const x=JSON.parse(localStorage.getItem(kioskKey812))
   if(target812(x?.target)&&percent812(x.normal))
     return {target:x.target,sensor:typeof x.sensor==='string'?x.sensor:'',normal:x.normal,restore:percent812(x.restore)?x.restore:null}
 }catch{}
 return {target:'',normal:70,sensor:'',restore:null}
}
let kiosk812=readKiosk812(),kioskSend812=null,kioskSent812=null
function persistKiosk812(value){
 try{localStorage.setItem(kioskKey812,JSON.stringify(value));return true}catch{return false}
}
function priorBrightness812(cfg){
 const e=entities[cfg.sensor],reading=Number(e?.state)
 if(e?.attributes?.unit_of_measurement==='%'&&Number.isFinite(reading)&&reading>0&&reading<=100)
   return Math.max(2,Math.round(reading))
 return cfg.normal
}
async function syncBrightness812(){
 const cfg=kiosk812,mode=alarmState(),dim=armed812(mode)
 if(!cfg.target||!wall||!screenOn()||!studio||!mapping.alarm||document.hidden||!ws||kioskSend812)return
 if(!dim&&(mode!=='disarmed'||cfg.restore===null))return
 const key=[cfg.target,mapping.alarm,mode].join('/')
 const lastJob=kioskSent812
 const match=lastJob?.key===key&&lastJob.socket===ws
 if(match&&Date.now()<lastJob.retry)return
 if(dim&&cfg.restore===null){
   cfg.restore=priorBrightness812(cfg)
   persistKiosk812(cfg)
 }
 const job={socket:ws,key,retry:Infinity,attempt:match?lastJob.attempt+1:1}
 kioskSend812=job
 try{
   await request('kioskBrightness',{target:cfg.target,mode,expected_entity:mapping.alarm,normal:cfg.restore})
   if(!dim&&cfg===kiosk812&&alarmState()==='disarmed'){
     cfg.restore=null
     persistKiosk812(cfg)
   }
 }catch{
   if(job.attempt<3)job.retry=Date.now()+15000
   if(ws===job.socket&&mode===alarmState()&&job.attempt===1)toast('Check iPad brightness settings')
 }finally{
   kioskSend812=null
   kioskSent812=job
   // If the alarm changed in flight, send the corresponding level now.
   if(mode!==alarmState()||ws!==job.socket)syncBrightness812()
 }
}
async function ipadSettings812(){
 if(wallRestricted81())return
 const cfg=kiosk812
 modal('iPad brightness',`<form id=ipad812 class=fields>
 <p>Wall mode dims this iPad to 10% in Home and Away. Enable Kiosk mode and Accept kiosk remote commands in the Home Assistant app.</p>
 <label>Wall iPad<select id=target812 disabled><option>Finding devices…</option></select></label>
 <label>Disarmed brightness (%)<input type=number min=2 max=100 step=1 required id=normal812 value="${cfg.normal}"></label>
 <label>Restore previous level<select id=sensor812><option value="">Use disarmed brightness</option></select></label>
 <small>Choose this iPad’s kiosk brightness sensor to restore its previous reading. The percentage above is used when the sensor is unavailable.</small>
 <small role=status id=status812></small>
 <button class=primary id=save812 disabled>Save on this display</button></form>`)
 const form=$('#ipad812'),target=$('#target812'),sensor=$('#sensor812'),status=$('#status812')
 const relevant=e=>e.entity_id.startsWith('sensor.')&&/brightness/i.test(e.entity_id+' '+(e.attributes?.friendly_name||''))&&e.attributes?.unit_of_measurement==='%'
 const options=Object.values(entities).filter(relevant).map(e=>e.entity_id)
 if(cfg.sensor&&!options.includes(cfg.sensor))options.push(cfg.sensor)
 sensor.innerHTML+=options.sort().map(id=>`<option value="${esc(id)}">${esc(entities[id]?.attributes?.friendly_name||id)}</option>`).join('')
 sensor.value=cfg.sensor
 form.onsubmit=event=>{
   event.preventDefault()
   if(target.disabled||wallRestricted81()||form!==$('#ipad812'))return
   const normal=Number($('#normal812').value)
   if(!percent812(normal)||target.value&&!target812(target.value))return
   const next={target:target.value,sensor:sensor.value,normal,restore:null}
   if(!persistKiosk812(next)){status.textContent='Allow local storage to save this setting.';return}
   kiosk812=next;kioskSent812=null
   dialog.close();toast(next.target?'Saved · iPad dimming in wall mode':'iPad dimming off')
 }
 let ids=[]
 try{ids=(await request('kioskTargets')).targets.filter(target812)}
 catch{status.textContent='Unable to load iPads. Check Home Assistant and reopen this setting.'}
 if(!dialog.open||form!==$('#ipad812')||wallRestricted81())return
 if(!ids.length&&!status.textContent)status.textContent='No mobile notification actions found. Check the iPad’s Home Assistant registration.'
 if(cfg.target&&!ids.includes(cfg.target))ids.push(cfg.target)
 target.innerHTML='<option value="">Off</option>'+ids.map(id=>`<option value="${esc(id)}">notify.${esc(id)}</option>`).join('')
 target.value=cfg.target
 target.disabled=$('#save812').disabled=false
}

function customise(){
 modal('Display',`<div class="row">${['auto','light','dark'].map(t=>`<button class="${theme===t?'primary':''}" onclick="theme='${t}';appearance();customise()">${t}</button>`).join('')}</div>
 <button onclick="ipadSettings812()">iPad brightness · ${kiosk812.target?'10% when armed':'Set up'}</button>
 <button onclick="tablet()">${wall?'Exit':'Enter'} wall mode</button><small>Overview tiles · saved on this device</small>
 ${layout.map((k,i)=>`<div class="row"><b>${cards[k]}</b><button class=push onclick="moveCard(${i},-1)">↑</button><button onclick="moveCard(${i},1)">↓</button><button onclick="toggleCard('${k}')">${hiddenCards.includes(k)?'Show':'Hide'}</button></div>`).join('')}`)
}
async function wakePC(){
 const expected=mapping.wake
 if(sceneBusy||!expected||!confirm('Press Wake on LAN button '+expected+'?'))return;
 try{await request('wake',{expected,confirmed:true});wakingUntil=Date.now()+90000;draw81();toast('Wake requested · check PC status')}catch(e){toast(e.message)}
}
function reportAt(k){const e=entity(k);return Date.parse(e?.last_reported||e?.last_updated)}
function warning8(){
 if(!studio||!screenOn()||!available('alarm'))return 'Alarm status unverified · check Home Assistant'
 if(['triggered','pending','arming'].includes(alarmState()))return 'Alarm · '+alarmState()+' · check Security'
 const quiet=Object.keys(mapping).filter(k=>['entry','door','motion','alarm','tapo'].includes(k)||k.endsWith('Power')).filter(k=>!available(k)||!reportAt(k)||Date.now()-reportAt(k)>studio.prefs.quiet*60000)
 return [studio.high?'High demand · last valid sample':'',quiet.length?'Check reports · '+quiet.join(', ')+' · quiet sensors can be normal':'',zoneWarning()&&alarmState()==='disarmed'?zoneWarning():'',entity('release')?.state==='on'?'Update available':''].filter(Boolean).join(' / ')
}
// Alarmo's delay is a duration. Keep the original deadline across repeated
// snapshots and use the new timestamp only when Alarmo shortens the delay.
let phase812=null
function countdown812(){
 const state=alarmState(),e=entity('alarm')
 if(!screenOn()||!e||!['arming','pending'].includes(state)){phase812=null;return null}
 const start=Date.parse(e.last_changed)
 const reported=Number(e.attributes?.delay)
 const seconds=reported>0?reported:Number(state==='arming'?studio?.prefs.exit:studio?.prefs.entry)
 if(!Number.isFinite(start)||!Number.isFinite(seconds)||seconds<=0)return null
 const key=[mapping.alarm,state,start].join('|')
 if(phase812?.key!==key)phase812={key,seconds,end:start+seconds*1000}
 else if(seconds!==phase812.seconds){
   const revised=Date.parse(e.last_updated)
   const since=Number.isFinite(revised)&&revised>start?revised:start
   phase812.end=seconds<phase812.seconds?Math.min(phase812.end,since+seconds*1000):start+seconds*1000
   phase812.seconds=seconds
 }
 return Math.max(0,Math.min(Math.ceil(seconds),Math.ceil((phase812.end-Date.now()-clockDelta812)/1000)))
}
function count8(){
 const s=alarmState(),left=countdown812(),label=s==='arming'?'Exit':'Entry'
 const time=left===null?'–:––':String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0')
 const show=(node,value)=>{if(node&&node.textContent!==value)node.textContent=value}
 if(gateActive81){
   show($('#gateCountdown81'),time)
   show($('#pinCountdown812'),['arming','pending'].includes(s)?label+' · '+time:'')
 }else show($('#count8'),left!==null?'Approx. '+label.toLowerCase()+' · '+left+'s':'')
}
function draw8(){
 if(document.body)document.body.classList.toggle('running8',sceneBusy)
 if(!studio||!$('#tools8'))return draw81()
 setContent($('#scenes8'),studio.prefs.scenes.map((s,i)=>`<button onclick="runScene(${i})" ${connected&&!sceneBusy?'':'disabled'}>${esc(s.name)}</button>`).join(''))
 count8()
 draw81()
}
function need(k){if(!screenOn()||!available(k))throw Error('Map or check '+k)}
async function runScene(i){
 if(wallRestricted81()||sceneBusy||!screenOn()||pending.size||dialog.open)return
 const s=studio.prefs.scenes[i],base=JSON.stringify(mapping),socket=ws
 const check=()=>{if(wallRestricted81()||dialog.open||!screenOn()||socket!==ws||JSON.stringify(mapping)!==base||document.hidden)throw Error('Session changed')}
 const wait=async ok=>{for(let n=0;n<32;n++){check();if(ok())return;await new Promise(r=>setTimeout(r,250))}throw Error('No state confirmation')}
 const send=async(slot,action,args={})=>{check();need(slot);await request('action',{slot,action,expected_entity:mapping[slot],...args})}
 try{
 if(s.arm&&!canAlarm(s.arm))throw Error('Check alarm state and mode')
 const switches=[['lights',s.lights],['audioPlug',s.audio]].filter(x=>x[1]!=='keep')
 switches.forEach(([k])=>need(k))
 if(s.ac!=='keep'){
 need('ac');const a=entity('ac').attributes
 if(!mapping.ac.startsWith('climate.')||!a.hvac_modes?.includes(s.ac))throw Error('Check climate mode')
 if(s.ac==='cool'&&(!(s.temp>=a.min_temp&&s.temp<=a.max_temp)||s.fan!=='keep'&&!a.fan_modes?.includes(s.fan)))throw Error('Check climate limits or fan mode')
 }
 const summary=[...switches.map(([k,v])=>mapping[k]+' → '+v),s.ac==='keep'?'':s.ac==='off'?'Climate off':'Cool '+s.temp+'°C · fan '+s.fan,s.arm?'Next · '+actions[s.arm]+' with PIN':''].filter(Boolean)
 if(!summary.length)throw Error('Set scene actions first')
 if(!confirm(s.name+'\n'+summary.join('\n')))return
 sceneBusy=true;draw8()
 for(const [k,v] of switches){
 if(entity(k).state!==v){await send(k,v,{expected_state:entity(k).state,confirmed:true});await wait(()=>entity(k)?.state===v)}
 }
 if(s.ac!=='keep'&&entity('ac').state!==s.ac){await send('ac','set_hvac_mode',{mode:s.ac});await wait(()=>entity('ac')?.state===s.ac)}
 if(s.ac==='cool'){
 await send('ac','set_temperature',{temperature:s.temp});await wait(()=>Number(entity('ac')?.attributes.temperature)===s.temp)
 if(s.fan!=='keep'){await send('ac','set_fan_mode',{mode:s.fan});await wait(()=>entity('ac')?.attributes.fan_mode===s.fan)}
 }
 check();if(s.arm){if(!canAlarm(s.arm)||dialog.open)throw Error('Arm manually after verifying devices');keypad(s.arm)}else toast('Scene applied')
 }catch(e){toast(e.message+' · verify devices and alarm')}finally{sceneBusy=false;draw8()}
}
function menu8(){
 if(!studio||!connected)return settings()
 modal('Studio Control · 8.1.2',`<input class=search81 placeholder="Find settings" aria-label="Find settings" oninput="filter81(this.value)"><div class=choices>${Object.entries({systems:'System sensors',alerts:'Tariff & alerts',scenes:'Edit scenes',names:'Names & icons'}).map(([k,n])=>`<button onclick="edit8('${k}')">${n}</button>`).join('')}<button onclick="mapDialog()">Map devices</button><button onclick="test81()">Test notification</button><button onclick="customise()">Display</button><button onclick="backups()">Backups</button><button onclick="journal()">Event log</button><button onclick="settings()">Sensor health</button></div>
 <p>${available('release')?entity('release').state==='on'?'Update available in Home Assistant':'No update reported':'Map the app update entity in System sensors.'}</p>
 <details><summary>Release notes · 8.1.2</summary>Both arm modes lock the wall panel. Home keeps Mood lights. Full-screen delay timers and iPad brightness are available. Install future releases from Home Assistant Settings → Updates after backing up.</details><details><summary>8.0.0 · Previous version</summary>Scenes, alarms, monitoring, tariff estimates and portable settings.</details>`)
}
function journal(){
 modal('Event log',`<div class=scroll8>${[...studio.log.map(([t,v])=>[t*1000,v]),...studio.events.map(e=>[Date.parse(e.at),e.slot+' · '+e.state])].sort((a,b)=>b[0]-a[0]).map(([t,v])=>`<div class=report>${esc(v)}<small>${esc(new Date(t).toLocaleString('en-AU',{timeZone:'Australia/Brisbane'}))}</small></div>`).join('')||'No events'}</div>`)
}
const nums8={budget:'Monthly budget · AUD (0 disables)',standby:'Standby threshold · W per plug',vmin:'Low voltage · V (0 disables)',vmax:'High voltage · V (0 disables)',battery:'Low battery · %',refresh:'Dashboard heartbeat · 2–10 seconds',rate:'AUD per kWh',supply:'Daily supply · AUD',threshold:'High demand · W (0 disables)',quiet:'Quiet reports · minutes (5–1440)',entry:'Entry delay · seconds',exit:'Exit delay · seconds'}
const pick8=(id,title,opts,v)=>`<label>${title}<select id="${id}">${opts.map(x=>`<option value="${x}" ${x===v?'selected':''}>${x||'No arm'}</option>`).join('')}</select></label>`
function begin8(){editor={base:mapping,basePrefs:studio.prefs,ws}}
function edit8(type){
 begin8();const p=studio.prefs;let body=''
 if(type==='systems')body=Object.entries(studio.groups).map(([name,g])=>`<details><summary>${esc(name)}</summary><div class=fields>${Object.keys(g).map(k=>mapField([k,g[k],'sensor,binary_sensor,device_tracker'])).join('')}</div></details>`).join('')+mapField(['shutdown','PC shutdown · OS button only','button'])+mapField(['restart','PC restart · OS button only','button'])+mapField(['wake','Only a Wake on LAN button','button'])+mapField(['release','Studio Control update','update'])+mapField(['tapo','Tapo power sensor for recovery','sensor','power'])
 if(type==='alerts')body=Object.keys(nums8).map(k=>`<label>${nums8[k]}<input id="v${k}" type=number required step=any min=0 value="${p[k]}"></label>`).join('')+`<small>Match the delays to Alarmo. Set 0 to hide estimates. Values are thresholds for dashboard warnings.</small><label>iPhone notify action, optional<input id=notify8 placeholder="mobile_app_your_iphone" value="${esc(p.notify)}"></label><small>Alarm alerts use critical sound. Demand alerts are standard. Leave blank to disable both.</small>${pick8('recover8','Reload mapped Tapo entry after 5 min unavailable',['off','on'],p.recover?'on':'off')}${pick8('stale8','Also recover stale numeric Tapo reports',['off','on'],p.stale?'on':'off')}<small>Requires reload enabled, another recently reporting meter and 5 extra minutes. Disarmed only · up to once per hour. Reloading may temporarily interrupt devices on that entry.</small>`
 if(type==='names')body=Object.keys(mapping).map(k=>`<label>${esc(k)} · ${esc(mapping[k])}<div class=row><input id="icon_${k}" maxlength=6 placeholder="◆" value="${esc(p.aliases[k]?.[1])}"><input id="name_${k}" maxlength=36 placeholder="Display name" value="${esc(p.aliases[k]?.[0])}"></div></label>`).join('')||'Map devices first'
 if(type==='scenes')body=p.scenes.map((s,i)=>`<details><summary>${esc(s.name)}</summary><div class=fields><label>Name<input id="n${i}" maxlength=30 value="${esc(s.name)}"></label>${['lights','audio','ac','fan','arm'].map(k=>pick8(k+i,k,{ac:['keep','cool','off'],fan:['keep','auto','high','low'],arm:['','arm_home','arm_away']}[k]||['keep','on','off'],s[k])).join('')}<label>Cooling · °C<input type=number required min=10 max=35 step=0.5 id="t${i}" value="${s.temp}"></label></div></details>`).join('')
 modal('Edit '+type,`<form id=form8 class=fields><div class="fields scroll8">${body}</div><small id=error8 role=alert></small><button class=primary>Save changes</button></form>`)
 $('#form8').onsubmit=e=>{
 e.preventDefault();const prefs=JSON.parse(JSON.stringify(p)),m={}
 if(type==='systems')dialog.querySelectorAll('select').forEach(x=>m[x.id.slice(4)]=x.value)
 if(type==='alerts'){for(const k in nums8)prefs[k]=Number($('#v'+k).value);prefs.notify=$('#notify8').value.trim().replace(/^notify\./,'');prefs.recover=$('#recover8').value==='on';prefs.stale=prefs.recover&&$('#stale8').value==='on'}
 if(type==='names')for(const k of Object.keys(mapping))prefs.aliases[k]=[$('#name_'+k).value,$('#icon_'+k).value]
 if(type==='scenes')prefs.scenes.forEach((s,i)=>{s.name=$('#n'+i).value;s.temp=Number($('#t'+i).value);for(const k of ['lights','audio','ac','fan','arm'])s[k]=$('#'+k+i).value})
 save8(m,prefs)
 }
}
async function save8(m,prefs,extra={}){
 const box=$('#error8')
 try{
 if(editor.ws!==ws)throw Error('Reconnect and reopen settings')
 if(m.wake&&m.wake!==mapping.wake&&!confirm('Confirm '+m.wake+' is a Wake on LAN button for the studio PC.'))return
 for(const key of ['shutdown','restart'])if(m[key]&&m[key]!==mapping[key]&&!confirm('Confirm '+m[key]+' is the dedicated PC '+key+' button. Never map a smart plug or network control.'))return
 if(prefs.recover&&(prefs.stale!==editor.basePrefs.stale||!editor.basePrefs.recover||m.tapo&&m.tapo!==mapping.tapo)&&!confirm('Confirm the mapped power sensor belongs to Tapo and allow temporary interruption while disarmed.'))return
 await request('mapping',{base:editor.base,basePrefs:editor.basePrefs,mapping:m,prefs,...extra})
 chart81=null;chartDue=0;if(box===$('#error8'))dialog.close();toast('Saved on Dell')
 }catch(e){box.textContent=e.message}
}
function backups(){
 begin8()
 modal('Portable settings',`<button onclick="export8()">Export JSON</button><small>Keep this private. Includes device IDs, preferences, scenes and display layout. No passwords or history.</small><label>Import V8 export or V7 mappings.json<input type=file id=import8 accept=".json,application/json"></label><small>Review entity IDs first. Import replaces mappings. Notifications and recovery are disabled on import.</small><small id=error8></small>`)
 $('#import8').onchange=async e=>{
 try{
 const f=e.target.files[0];if(!f||f.size>25000)throw Error('Choose a settings file under 25 KB')
 const x=JSON.parse(await f.text())
 if(wallRestricted81()||!dialog.open||e.target!==$('#import8'))return
 if(!x.mapping||typeof x.mapping!=='object'||Array.isArray(x.mapping)||!Object.keys(x.mapping).length)throw Error('Missing mappings')
 const m={...Object.fromEntries(Object.keys(mapping).map(k=>[k,''])),...x.mapping}
 if(!confirm('Replace current settings? Check controls and mains plugs before importing.\n'+Object.entries(m).filter(([k,v])=>v).map(([k,v])=>k+' → '+v).join('\n')))return
 await save8(m,{...(x.prefs||studio.prefs),recover:false,stale:false,notify:''},{energy_period:x.energy_period||'individual',meter_revision:x.meter_revision})
 if(!wallRestricted81()&&!dialog.open&&x.display){localStorage.setItem('studio8',JSON.stringify(x.display));stored();appearance()}
 }catch(e){const box=$('#error8');if(box)box.textContent=e.message}
 }
}
function export8(){
 const a=document.createElement('a');a.download='studio-control-settings.json'
 a.href=URL.createObjectURL(new Blob([JSON.stringify({version:8,mapping,energy_period:energyPeriod,meter_revision:meterRevision,prefs:studio.prefs,display:{layout,hidden:hiddenCards,theme,wall}},null,2)],{type:'application/json'}))
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
function init8(){
 if(!document.body)return
 stored();appearance();setInterval(()=>{loadGraph81();if(wakingUntil&&page81==='systems'){draw81();if(Date.now()>wakingUntil+30000)wakingUntil=0}},1500);matchMedia('(prefers-color-scheme: light)').addEventListener('change',appearance);setInterval(count8,250)
 let y=null
 document.addEventListener('touchstart',e=>{y=window.scrollY===0&&!dialog.open&&!sceneBusy?e.touches[0].clientY:null},{passive:true})
 document.addEventListener('touchend',e=>{if(y!==null&&e.changedTouches[0].clientY-y>105&&!pending.size&&!dialog.open){connect();toast('Refreshing…')}y=null},{passive:true})
}

// Display and analysis for the 8.1 panel.
const tabs81={home:['home','Overview'],security:['shield','Security'],climate:['snow','Climate'],meter:['bolt','Power'],cost:['chart','Costs'],network:['wifi','Network'],systems:['pc','Systems']}
const colours81=['#f2c464','#69cbb6','#98aefc','#dc8b73']
let page81='home',period81='day',inspect81=null,source81='total',chart81=null,chartDue=0,wakingUntil=0,chartLoading=false,chartError='',pcStep=null
const periodLabels={day:'Today',week:'Week',month:'Month',year:'Year'}
const fmt81=(n,d=1)=>Number.isFinite(n)?n.toLocaleString('en-AU',{maximumFractionDigits:d}):'—'
const money81=n=>Number.isFinite(n)?'$'+n.toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
const sum81=a=>a.length&&a.every(Number.isFinite)?a.reduce((t,v)=>t+v,0):null
const date81=t=>new Date(t).toLocaleString('en-AU',{timeZone:'Australia/Brisbane',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
function link81(k){
 const s=available(k)?String(entity(k).state).toLowerCase():''
 return ['on','home','connected','online','up','true','1'].includes(s)?'Online':['off','not_home','disconnected','offline','down','false','0'].includes(s)?'Offline':'Unknown'
}
function go81(k){
 if(wallRestricted81()||!tabs81[k])return
 page81=k;inspect81=null
 if(k==='network')source81='download'
 else if(k==='meter')source81='ac'
 else source81='total'
 document.body.dataset.page=k;document.body.dataset.enter='yes';setTimeout(()=>document.body.dataset.enter='no',350)
 if(dialog.open)dialog.close()
 draw81();window.scrollTo(0,0);loadGraph81()
}
async function loadGraph81(){
 if(wallRestricted81()||document.hidden||!screenOn()||!['network','cost','meter'].includes(page81)||chartLoading||Date.now()<chartDue)return
 chartLoading=true
 try{
 const s=ws,r=await request('charts')
 if(ws===s&&connected){chart81=r.charts;chartError='';chartDue=Date.now()+15000}
 }catch(e){chartError='History unavailable';chartDue=Date.now()+5000}
 finally{chartLoading=false;draw81()}
}
function nav81(){
 return Object.entries(tabs81).map(([key,[symbol,name]])=>`<button aria-label="${name}" aria-pressed="${key===page81}" onclick="go81('${key}')">${icon(symbol)}<span>${name}</span></button>`).join('')
}
function periodBar81(){
 return `<div class="strip81">${Object.keys(periodLabels).map(k=>`<button aria-pressed="${period81===k}" onclick="period81='${k}';inspect81=null;draw81()">${periodLabels[k]}</button>`).join('')}</div>`
}
function costData81(period){
 const p=studio.prefs,kind={day:'Daily',week:'Weekly',month:'Monthly',year:'Yearly'}[period]
 const entries=mains.map(f=>({id:f.id,name:alias(f.id+'Power',f.label),v:reading(f.id,kind),colour:colours81[feeds.indexOf(f)]}))
 const total=sum81(entries.map(x=>x.v)),cost=n=>n!==null&&p.rate>0?n*p.rate:null
 const m=meterData(),today=cost(m.daily),month=cost(m.monthly)
 const local=new Date(Date.now()+36000000),n=local.getUTCDate(),year=local.getUTCFullYear()
 const days=new Date(Date.UTC(year,local.getUTCMonth()+1,0)).getUTCDate()
 const daily=month===null?null:month/n+p.supply
 const yesterday=cost(sum81([0,1,3].map(i=>chart81?.yesterday?.[i])))
 return {entries,total,cost,amount:cost(total),today,month,yesterday,spent:month===null?null:month+n*p.supply,
 monthProjection:daily===null?null:daily*days,annual:daily===null?null:daily*(new Date(Date.UTC(year,1,29)).getUTCMonth()===1?366:365),
 hourly:cost(m.power===null?null:m.power/1000)}
}
function split81(data){
 const {entries,total,cost,amount}=data
 let offset=0
 const arcs=entries.map(e=>{
 const share=total>0?e.v/total*100:0
 const shape=share?`<circle cx="60" cy="60" r="48" pathLength="100" fill="none" stroke="${e.colour}" stroke-dasharray="${share} ${100-share}" stroke-dashoffset="-${offset}" stroke-width="11"/>`:''
 offset+=share;return shape
 }).join('')
 return `<article class="box81 share81"><div class="cap81">Usage split · ${periodLabels[period81]}</div>
 <div class="split81"><div class="ring81"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="48" stroke="var(--line)" fill="none" stroke-width="11"/>${arcs}</svg>
 <div><strong>${money81(amount)}</strong><small>${fmt81(total)} kWh</small></div></div>
 <div class="parts81">${entries.map(e=>`<button style="--ink:${e.colour}" aria-pressed="${source81===e.id}" onclick="choose81('${e.id}')"><div><i></i>${esc(e.name)}<b>${total>0?fmt81(e.v/total*100)+'%':'—'}</b></div><div class="line81"><i style="width:${total>0?100*e.v/total:0}%"></i></div><div><small>${fmt81(e.v,2)} kWh</small><b>${money81(cost(e.v))}</b></div></button>`).join('')}</div></div>
 <small>${total===null?'Map all three main meters for this period. ':''}Production PC is included in Network + Desk. Supply charges are excluded.</small></article>`
}
function metric81(name,val,sub=''){return `<div class="metric81"><small>${name}</small><strong>${val}</strong>${sub?'<small>'+sub+'</small>':''}</div>`}
function bill81(){
 const x=costData81(period81),p=studio.prefs
 const diff=x.today!==null&&x.yesterday!==null?x.today-x.yesterday:null
 return `<div class=title81><h1>Operating costs</h1><button onclick="edit8('alerts')">${p.rate?'$'+p.rate+' / kWh':'Set tariff'}</button></div>
 <div class="metrics81">${metric81('Running now',money81(x.hourly),'/ hour · usage')+metric81('Today',money81(x.today),diff===null?'No previous day':(diff>=0?'+':'−')+money81(Math.abs(diff))+' vs yesterday')+metric81('This week',money81(costData81('week').amount),'Usage')+metric81('This month',money81(x.month),'Usage')+metric81('This year',money81(costData81('year').amount),'Usage')}</div>
 <div class="board81">${graph81('cost')+split81(x)}</div>
 <article class="box81"><div class="cap81">Outlook · AUD</div><div class="metrics81 forecast81">${metric81('Month with supply',money81(x.spent))+metric81('Projected month',money81(x.monthProjection))+metric81('Projected year',money81(x.annual))+metric81('Yesterday',money81(x.yesterday),'Last daily reading')}</div>
 ${p.budget>0&&x.spent!==null?`<div class=budget81>${money81(x.spent)} of ${money81(p.budget)} · ${fmt81(x.spent/p.budget*100)}%<progress max="${p.budget}" value="${Math.min(p.budget,x.spent)}"></progress></div>`:'<small>Set a monthly budget in Tariff & alerts to track spending.</small>'}
 <small>Projections use the average so far this month including today and ${money81(p.supply)} daily supply. Partial meter periods can understate costs.</small></article>`
}
function choose81(k){source81=k===source81&&page81==='cost'?'total':k;inspect81=null;draw81()}
function label81(key){
 if(period81==='day')return key.slice(-2)+':00'
 if(period81==='year')return new Date(key+'-01T12:00:00Z').toLocaleString('en-AU',{month:'short'})
 return new Date(key+'T12:00:00Z').toLocaleString('en-AU',{day:'numeric',month:'short'})
}
function graph81(kind){
 const net=kind==='net',cost=kind==='cost',src=source81,rate=studio.prefs.rate
 const series=chart81?.[period81]||[]
 const choices=net?[['download','Download'],['upload','Upload']]:[...(cost?[['total','All']]:[]),...feeds.map(f=>[f.id,f.id==='desk'?'Desk':f.id==='pc'?'PC':f.label])]
 const idx=net?(src==='download'?5:6):feeds.findIndex(f=>f.id===src)+1
 const ink=idx>=1&&idx<=4?colours81[idx-1]:net?'#69cbb6':'#f2c464'
 const vals=series.map(r=>cost?(rate>0?sum81((src==='total'?[1,2,4]:[idx]).map(i=>Number.isFinite(r[i]?.[3])?r[i][3]*rate:null)):null):r[idx]?.[0]??null)
 const hi=Math.max(.00001,...vals.filter(Number.isFinite))
 const chosen=Number.isFinite(vals[inspect81])?inspect81:vals.reduce((a,v,i)=>v===null?a:i,-1)
 const step=(d,label,arrow)=>{
 let next=chosen+d
 while(next>=0&&next<vals.length&&!Number.isFinite(vals[next]))next+=d
 return `<button class="jump81" aria-label="${label} reading" ${next<0||next>=vals.length?'disabled':''} onclick="inspect81=${next};draw81()">${arrow}</button>`
 }
 const money=n=>!Number.isFinite(n)?'—':n>0&&n<.01?'< $0.01':money81(n)
 const show=n=>cost?money(n):Number.isFinite(n)?fmt81(n,2)+(net?' Mbps':' W'):'—'
 const valid=vals.some(Number.isFinite)
 return `<article class="box81 graph81" style="--ink:${ink}"><div class=bar81><b>${cost?'Sampled cost':net?'WAN traffic':'Average power'}</b>${periodBar81()}</div>
 <div class="chips81">${choices.map(([k,v])=>`<button onclick="choose81('${k}')" aria-pressed="${src===k}">${esc(v)}</button>`).join('')}</div>
 <div class="bar81 probe81"><strong>${show(vals[chosen])}</strong>${valid?step(-1,'Previous','‹'):''}<small>${series[chosen]?label81(series[chosen][0]):chartError||'Waiting for samples'}</small>${valid?step(1,'Next','›'):''}</div>
 <div class="bars81">${valid?vals.map((v,i)=>`<button aria-label="${label81(series[i][0])} ${show(v)}" aria-pressed="${chosen===i}" onclick="inspect81=${i};draw81()" ${v===null?'disabled':''}><i style="height:${v===null?0:Math.max(2,100*v/hi)}%"></i></button>`).join(''):'<small>'+(cost&&!rate?'Enter your electricity rate.':'History builds as mapped devices report.')+'</small>'}</div>
 <div class=bar81><small>${series.length?label81(series[0][0]):''}</small><small>${series.length?label81(series.at(-1)[0]):''}</small></div>
 <small>Tap a bar to inspect. ${cost?'Estimated from sampled watts at the current tariff. Totals use kWh meters.':'Gaps mark missing samples.'}</small></article>`
}
function plugStats81(){
 const rows=chart81?.[period81]||[]
 const peak=a=>a.some(Number.isFinite)?Math.max(...a.filter(Number.isFinite)):null
 return `<article class=box81><div class=cap81>Plug details · ${periodLabels[period81]}</div>${meterData().rows.map((f,i)=>{
 const data=rows.map(x=>x[i+1]).filter(Boolean)
 const a=peak(data.map(r=>r[2])),w=peak(data.map(r=>r[1])),standby=sum81(data.filter(r=>r[5]).map(r=>r[4]))
 return `<div class=peak81><b>${esc(alias(f.id+'Power',f.label))}</b><strong>${money81(f.w!==null&&studio.prefs.rate?f.w*studio.prefs.rate/1000:null)}/h</strong>
 <small>Peak ${fmt81(w)} W · ${fmt81(a,2)} A</small><small>Standby ${fmt81(standby,3)} kWh</small></div>`
 }).join('')}<small>Measured peaks · Standby estimates include samples at or below ${studio.prefs.standby} W. PC is a submeter.</small></article>`
}
function warn81(){
 const p=studio.prefs,out=[]
 if(wall&&page81==='home'&&studio.high)out.push('High demand')
 if(mapping.tapo&&(!available('tapo')||Date.now()-reportAt('tapo')>p.quiet*60000))out.push('Check Tapo reports')
 for(const f of feeds){
 const v=reading(f.id,'Voltage')
 if(v!==null&&((p.vmin&&v<p.vmin)||(p.vmax&&v>p.vmax)))out.push(f.label+' '+fmt81(v)+' V')
 }
 for(const [k,name] of Object.entries(studio.groups['Security batteries']||{})){
 if(available(k)&&Number(entity(k).state)<=p.battery)out.push(name+' battery '+entity(k).state+'%')
 }
 for(const [k,name] of [['wan','Internet'],['gateway','Gateway'],['ap','AP'],['lanSwitch','Switch']]){
 if(mapping[k]&&link81(k)!=='Online')out.push(name+' '+link81(k).toLowerCase())
 }
 return out
}
function health81(){
 const keys=['gateway','wan','ap','lanSwitch'].filter(k=>mapping[k])
 const ok=keys.filter(k=>link81(k)==='Online').length
 return keys.length?ok+' / '+keys.length+' online':'Map devices'
}
function duration81(sec){
 if(!Number.isFinite(sec)||sec<0)return '—'
 return [Math.floor(sec/86400)+'d',Math.floor(sec%86400/3600)+'h',Math.floor(sec%3600/60)+'m'].filter((v,i)=>i===2||parseInt(v)).join(' ')
}
function ramGB81(k){
 if(!available(k))return null
 const n=Number(entity(k).state)*({GB:1,GiB:1.073741824,MB:.001,MiB:.001048576,kB:.000001,KiB:.000001024,B:1e-9}[entity(k).attributes.unit_of_measurement]??NaN)
 return Number.isFinite(n)?n:null
}
function device81(k){
 if(!available(k))return 'Unavailable'
 const e=entity(k),u=e.attributes.unit_of_measurement,n=Number(e.state)
 if(k.endsWith('Boot')){
 const scale={s:1,min:60,h:3600,d:86400,ms:.001}[u]
 if(scale&&Number.isFinite(n))return duration81(n*scale)
 if(!Number.isFinite(n)&&Number.isFinite(Date.parse(e.state)))return duration81((Date.now()-Date.parse(e.state))/1000)
 }
 if(['pcRam','hostRam'].includes(k)){
 const total=ramGB81(k+'Total'),used=ramGB81(k+'Used')??ramGB81(k)??(total&&u==='%'?n*total/100:null)
 if(total&&used!==null)return fmt81(used)+' / '+fmt81(total)+' GB · '+fmt81(used*100/total)+'%'
 if(used!==null&&u==='%')return fmt81(used)+' GB · '+fmt81(n)+'%'
 }
 if(['wan','gateway','lanSwitch','ap','pcOnline'].includes(k)&&link81(k)!=='Unknown')return link81(k)
 return value(k)
}
function equipment81(name){
 const g=studio.groups[name]||{},keys=Object.keys(g).filter(k=>mapping[k])
 return `<article class=box81><div class=bar81><h2>${esc(name)}</h2><button class=textBtn onclick="edit8('systems')">Map</button></div>
 <div class=devices81>${keys.map(k=>`<div><small>${esc(alias(k,g[k]))}</small><b class="${!available(k)||link81(k)==='Offline'&&['gateway','wan','lanSwitch','ap','pcOnline'].includes(k)?'bad81':''}">${device81(k)}</b><small>${esc(age(reportAt(k)))}</small></div>`).join('')||'<small>Map the available Home Assistant sensors.</small>'}</div></article>`
}
function timeline81(type){
 const securityLog=type==='security'
 const rows=securityLog?(studio.events||[]).map(e=>[Date.parse(e.at),e.slot,zoneState(e.slot,e.state)]):(chart81?.changes||studio.links||[]).filter(r=>type==='pc'?r[1]==='pcOnline':r[1]!=='pcOnline').map(r=>[r[0]*1000,r[1],r[2]])
 return `<article class=box81><div class=cap81>${securityLog?'Security activity':type==='pc'?'PC connection history':'Connectivity & outages'}</div>
 <div class=timeline81>${rows.map(([t,k,state])=>`<div><i class="${['Offline','Triggered','Open'].includes(state)?'bad81':''}"></i><b>${esc(k==='pcOnline'?'Studio PC':studio.groups.UniFi?.[k]||labels[k]||k)} · ${esc(state)}</b><small>${esc(date81(t))}</small></div>`).join('')||'<small>No changes recorded yet.</small>'}</div></article>`
}
function wakeLine81(){
 if(!wakingUntil)return ''
 if(link81('pcOnline')==='Online'){wakingUntil=0;return '<small class=ok81>PC online</small>'}
 const left=Math.ceil((wakingUntil-Date.now())/1000)
 return left>0?`<small>Waiting for the PC · ${left}s</small><progress value="${90-left}" max=90></progress>`:'<small>Wake not confirmed. Check power and reachability.</small>'
}
function pc81(){
 return `<article class=box81><div class=cap81>PC controls</div>${wakeLine81()}<div class=chips81><button onclick="wakePC()" ${!mapping.wake||!connected||link81('pcOnline')==='Online'?'disabled':''}>Wake PC</button>
 ${['restart','shutdown'].map(k=>`<button onclick="prepare81('${k}')" ${!mapping[k]||link81('pcOnline')!=='Online'?'disabled':''}>${k==='shutdown'?'Shut down':'Restart'}</button>`).join('')}</div>
 <small>Requires dedicated OS buttons. These actions leave mains power connected.</small></article>`
}
async function prepare81(op){
 if(sceneBusy||!screenOn()||!mapping[op]||link81('pcOnline')!=='Online')return
 const expected=mapping[op],session=ws
 if(!confirm('Request '+op+' for Studio PC? Save your work before continuing.'))return
 try{
 const r=await request('pcPrepare',{operation:op,expected})
 if(wallRestricted81()||ws!==session||document.hidden||dialog.open)return
 pcStep={session,expected,operation:op,challenge:r.challenge}
 modal('Confirm PC '+op,`<p>Unsaved work may be lost. Enter <b>${op.toUpperCase()}</b> within 30 seconds.</p><small>${esc(expected)}</small><input id=confirm81 autocomplete=off aria-label="Confirmation word"><button class=cut onclick="execute81()">Confirm ${op}</button><button onclick="dialog.close()">Cancel</button>`)
 }catch(e){toast(e.message)}
}
async function execute81(){
 const job=pcStep
 if(!job||job.session!==ws||document.hidden||!screenOn()||link81('pcOnline')!=='Online')return
 const word=$('#confirm81').value.trim()
 if(word!==job.operation.toUpperCase()){toast('Check the confirmation word');return}
 pcStep=null;dialog.close()
 try{await request('pcConfirm',{operation:job.operation,challenge:job.challenge,expected:job.expected,confirm:word});toast('PC request sent')}catch(e){toast(e.message)}
}
async function test81(){
 try{await request('notifyTest');toast('Standard test sent. Check your phone.')}catch(e){toast(e.message)}
}
function overview81(){
 const state=alarmState(),message=alarmNames[state]||'Check alarm',spec=tempSpec(),m=meterData(),p=studio.prefs
 const light=lightState(),audio=plugState('audio'),set=spec&&acOn()&&entity('ac')?.state==='cool'&&!busy
 const switcher=(label,symbol,on,handler,enabled)=>`<button class="switch81" aria-pressed="${on==='on'}" onclick="${handler}" ${enabled?'':'disabled'}>${icon(symbol)}<b>${label}</b><span>${on==='on'?'On':on==='off'?'Off':'—'}</span></button>`
 const tile=(k,symbol,label,body)=>`<article class="tile81 tile-${k}" style="order:${layout.indexOf(k)}" ${hiddenCards.includes(k)?'hidden':''}><button class=tileHead81 onclick="go81('${k}')">${icon(symbol)}${label}<span>↗</span></button>${body}</article>`
 const temp=available('temp')?fmt81(Number(entity('temp').state))+'°':'—'
 const charge=costData81('day')
 return `<div class=overview81>
 ${tile('climate','snow','Climate',`<div class=clim81><div class="dial81 ${acOn()?'active81':''}"><b>${temp}</b><small>Room</small></div><div><b>${acOn()?'Cooling':available('ac')?'Off':'Check unit'}</b><small>Outside ${outsideTemp()}</small></div></div>
 <div class=steps81><button aria-label="Lower temperature" onclick="stepTemp(-1)" ${set?'':'disabled'}>−</button><b>${spec?fmt81(spec.t)+'°':'—'}</b><button aria-label="Raise temperature" onclick="stepTemp(1)" ${set?'':'disabled'}>+</button><button aria-label="Aircon power" onclick="acToggle()" aria-pressed="${acOn()}" ${available('ac')&&!busy?'':'disabled'}>${icon('power')}</button></div>`)}
 ${tile('security','shield','Security',`<button class="guard81 ${state==='triggered'||state==='unavailable'?'bad81':''}" onclick="go81('security')">${wall?icon(wallSymbol81(state)):''}<b>${esc(message)}</b><small>${esc(zoneWarning()||'All mapped zones clear')}</small></button><div class=zones81>${zones.map(k=>`<span>${icon(k==='motion'?'motion':'door')}${esc(zoneState(k,entity(k)?.state))}</span>`).join('')}</div>`)}
 ${tile('systems','pc','Studio',`<div class=quick81>${switcher('Mood lights','bulb',light,'toggleLight()',light&&!lightPending&&!sceneBusy)}${switcher('Desk audio','audio',audio,"promptPlug('audio')",audio&&!sceneBusy)}</div>`)}
 ${tile('meter','bolt','Live power',`<button class=read81 onclick="go81('meter')"><strong>${watts(m.power)}</strong><small>${m.power===null?'Check main meters':p.rate?money81(charge.hourly)+' / hour':'Current demand'}</small></button>`)}
 ${tile('cost','chart','Today',`<button class=read81 onclick="go81('cost')"><strong>${money81(charge.today)}</strong><small>${fmt81(m.daily,2)} kWh · usage</small>
 <div class=shareStrip81>${charge.total>0?charge.entries.map(e=>`<i style="background:${e.colour};width:${100*e.v/charge.total}%"></i>`).join(''):''}</div></button>`)}
 <article class="tile81 tile-net" style="order:${layout.indexOf('network')}" ${hiddenCards.includes('network')?'hidden':''}><button class=tileHead81 onclick="go81('network')">${icon('wifi')}Network<span>↗</span></button><button class=read81 onclick="go81('network')"><strong>${available('latency')?value('latency'):esc(link81('wan'))}</strong><small>${health81()} · PC ${esc(link81('pcOnline'))}</small></button></article>
 </div>`
}
function draw81(){
 if(!document.body||syncWall81())return
 setContent($('#nav81'),nav81())
 const target=$('#view81'),info=$('#extra81')
 const ok=studio&&connected
 const urgent=['triggered','pending','arming'].includes(alarmState())||!available('alarm')
 if(pcStep&&(!screenOn()||link81('pcOnline')!=='Online'||mapping[pcStep.operation]!==pcStep.expected)){pcStep=null;dialog.close()}
 const warnings=ok?warn81():[]
 $('#warning8').textContent=urgent?warning8():[...warnings,wall&&page81==='home'?'':warning8()].filter(Boolean).join(' · ')
 $('#warning8').onclick=()=>urgent?go81('security'):settings()
 if(!ok){chart81=null;chartDue=0;setContent(target,'<div class=box81>Waiting for Home Assistant · controls locked</div>');setContent(info,'');return}
 const page={
 home:()=>overview81(),
 cost:()=>bill81(),
 network:()=>`<div class=title81><h1>Network</h1><b>${health81()}</b></div><div class=board81>${equipment81('UniFi')}<div class=stack81>${graph81('net')+timeline81('network')}</div></div>`,
 systems:()=>`<div class=title81><h1>Systems</h1><button onclick="edit8('systems')">Map sensors</button></div><div class=board81><div class=stack81>${equipment81('Studio PC')+pc81()}</div><div class=stack81>${equipment81('Dell host')+timeline81('pc')}</div></div>`,
 security:()=>'<div class=title81><h1>Security</h1><button onclick="test81()">Test notification</button></div>',
 climate:()=>'<div class=title81><h1>Climate</h1><button onclick="mapDialog()">Map devices</button></div>',
 meter:()=>'<div class=title81><h1>Power</h1><button onclick="go81(\'cost\')">Operating costs ↗</button></div>'
 }
 setContent(target,page[page81]())
 setContent(info,page81==='security'?equipment81('Security batteries')+timeline81('security'):page81==='meter'?graph81('power')+plugStats81():page81==='climate'?`<article class=box81><div class=cap81>Last reports</div>${['temp','humidity','ac','fridge','freezer','outside'].map(k=>`<div class=report><b>${esc(alias(k,labels[k]||'Outside'))}</b><small>${esc(age(reportAt(k)))}</small></div>`).join('')}</article>`:'')
}

function filter81(q){
 const terms={'System sensors':'unifi network temperature pc wake shutdown update dell battery','Tariff & alerts':'tapo price energy budget voltage recovery notification fresh refresh','Map devices':'lights aircon sensors power meters alarm','Display':'wall ipad theme full screen'}
 dialog.querySelectorAll('.choices button').forEach(x=>x.hidden=!(x.textContent+' '+(terms[x.textContent]||'')).toLowerCase().includes(q.trim().toLowerCase()))
}
init8();render();
startIngress();
