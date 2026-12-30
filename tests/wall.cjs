// Exercise the real dashboard and Alarmo form with a simulated DOM and transport.
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')

const nodes = new Map()
function get(selector) {
  if (!nodes.has(selector)) nodes.set(selector, {
    style: {}, dataset: {}, classList: {toggle(){}},
    innerHTML: '', textContent: '', value: '', open: false, disabled: false,
    setAttribute(){}, focus(){}, blur(){}, addEventListener(){},
    showModal(){ this.open = true },
    close(){ this.open = false; this.onclose?.() }
  })
  return nodes.get(selector)
}
const ctx = vm.createContext({
  document: {querySelector: get, hidden: false, body: get('body'), addEventListener(){}},
  window: {scrollTo(){}}, matchMedia: () => ({matches: false, addEventListener(){}}),
  setInterval(){}, setTimeout(){}, clearTimeout(){},
  localStorage: {getItem:k=>k==='studio8'?'{"wall":true}':null, setItem(){}}, console, URL
})
const run = code => vm.runInContext(code, ctx)
const state = value => run(`entity('alarm').state = ${JSON.stringify(value)}; render()`)
const settle = () => new Promise(resolve => setImmediate(resolve))
const switches = () => gate.innerHTML.match(/<button\b[^>]*\brole=["']?switch\b[^>]*>/gi) || []
const commands = () => JSON.parse(run('JSON.stringify(sent)'))
const gate = get('#gate81'), dashboard = get('#dashboard81'), dialog = get('dialog')
gate.hidden = true

function checkGate(locked) {
  assert.equal(Boolean(dashboard.hidden), locked)
  assert.equal(Boolean(dashboard.inert), locked)
  assert.equal(Boolean(gate.hidden), !locked)
  if (locked) assert.equal(run('page81'), 'security')
}

async function test() {
  run(fs.readFileSync('studio_control/app.js','utf8').replace('startIngress();',''))
  checkGate(true)
  assert.match(gate.innerHTML,/Alarm unavailable/)
  run(fs.readFileSync('tests/studio_fixture.js','utf8'))
  run(`
    studio={groups:{},events:[],log:[],prefs:{aliases:{},rate:.3,supply:1,quiet:10,standby:10,budget:200,battery:20,scenes:[]}}
    bridgeVersion=8; chartDue=Infinity
    const sent=[]
    ws={readyState:1,send(value) {
      const message=JSON.parse(value)
      sent.push(message)
      const job=pending.get(message.id)
      pending.delete(message.id)
      job.resolve({ok:true,level:message.mode==='disarmed'?message.normal:10})
    }}
    wall=false; appearance(); go81('climate')
  `)
  state('armed_away')
  checkGate(false)
  assert.equal(run('page81'), 'climate')
  state('armed_home')
  checkGate(false)
  assert.equal(run('page81'), 'climate')
  state('disarmed')
  run('wall=true; appearance(); go81("home")')
  checkGate(false)
  assert.ok(get('#view81').innerHTML.includes(run('paths.unlock')))
  // The alarm transition time, not the local arrival of its snapshot,
  // determines what an iPad sees halfway through either delay.
  run(`
    const wallClock=Date.now()
    Date.now=()=>wallClock
    studio.prefs.exit=75
    studio.prefs.entry=45
  `)
  for (const [mode, fallback] of [['arming','01:05'],['pending','00:35']]) {
    run("entity('alarm').attributes.delay=30;entity('alarm').last_changed=new Date(Date.now()).toISOString()")
    state(mode)
    checkGate(true)
    assert.equal(switches().length,0)
    assert.match(gate.innerHTML, /id=["']?gateCountdown81\b/)
    assert.equal(get('#gateCountdown81').textContent,'00:30')
    assert.match(gate.innerHTML, /keypad\(['"]disarm['"]\)/)
    run("keypad('disarm'); digit('2')")
    assert.equal(dialog.open,true)
    run("entity('alarm').last_changed=new Date(Date.now()-10000).toISOString();render()")
    assert.equal(get('#gateCountdown81').textContent,'00:20')
    assert.equal(get('#alarmPin').value,'2')
    assert.ok(get('#pinCountdown812').textContent.endsWith('00:20'))
    run('clockDelta812=21000;count8()')
    assert.equal(get('#gateCountdown81').textContent,'00:00')
    checkGate(true)
    run('clockDelta812=0')
    run("dialog.close();delete entity('alarm').attributes.delay;render()")
    assert.equal(get('#gateCountdown81').textContent,fallback)
    state('disarmed')
    checkGate(false)
  }
  run("go81('cost'); menu8()")
  state('armed_home')
  checkGate(true)
  assert.equal(dialog.open, false)
  assert.ok(gate.innerHTML.includes(run('paths.lock')))
  assert.match(gate.innerHTML, /keypad\(['"]disarm['"]\)/)
  assert.match(gate.innerHTML, /Mood lights/i)
  assert.doesNotMatch(gate.innerHTML, /go81\(|menu8\(|tablet\(|runScene\(|test81\(|mapDialog\(/)
  assert.equal(switches().length, 1)
  assert.match(switches()[0], /toggleLight\(\)/)
  assert.match(switches()[0], /aria-checked=["']?true/)
  run("go81('network'); menu8()")
  checkGate(true)
  assert.equal(dialog.open, false)
  await assert.rejects(run("request('action',{slot:'audioPlug',action:'off'})"))
  await run('toggleLight()')
  assert.equal(commands().length, 1)
  const [light] = commands()
  assert.equal(light.type, 'wallLight')
  assert.equal(light.expected_entity, run('mapping.lights'))
  assert.equal(light.expected_alarm, run('mapping.alarm'))
  assert.equal(light.expected_state, 'on')
  assert.equal(light.action, 'off')
  assert.match(switches()[0], /disabled/)
  await run('toggleLight()')
  assert.equal(commands().length, 1)
  run("entity('lights').state='off'; render()")
  assert.match(switches()[0], /aria-checked=["']?false/)
  assert.doesNotMatch(switches()[0], /disabled/)
  await run('toggleLight()')
  assert.equal(commands()[1].action, 'on')
  run("entity('lights').state='on'; render(); sent.length=0")
  for (const s of ['pending','triggered','disarming','unavailable','unknown','armed_away']) {
    state(s)
    checkGate(true)
    assert.equal(switches().length, 0)
    await assert.rejects(run("request('wallLight',{expected_entity:mapping.lights,expected_alarm:mapping.alarm,action:'off',expected_state:'on'})"))
  }
  state('disarmed')
  checkGate(false)
  assert.equal(run('page81'), 'home')
  run("go81('network'); menu8()")
  assert.equal(run('page81'), 'network')
  assert.equal(dialog.open, true)

  // Remote arming must interrupt another page and any open settings.
  state('armed_away')
  checkGate(true)
  assert.equal(dialog.open, false)
  assert.ok(gate.innerHTML.includes(run('paths.lock')))
  assert.match(gate.innerHTML, /keypad\(['"]disarm['"]\)/)
  assert.doesNotMatch(gate.innerHTML, /go81\(|menu8\(|tablet\(|runScene\(|test81\(|mapDialog\(/)
  run("go81('cost'); menu8(); customise()")
  await run('tablet()')
  assert.equal(run('wall'), true)
  assert.equal(dialog.open, false)
  checkGate(true)
  for (const command of [
    "request('action',{slot:'lights',action:'on'})",
    "request('mapping',{})", "request('pcPrepare',{operation:'shutdown'})"
  ]) await assert.rejects(run(command))
  assert.equal(run('sent.length'), 0)

  // A new snapshot must not dismiss valid PIN entry. Service success alone
  // does not release the panel before the alarm's confirmed disarmed state.
  run("keypad('disarm'); digit('9'); dialog.close()")
  checkGate(true)
  assert.equal(get('#alarmPin').value, '')
  run("keypad('disarm'); digit('4'); render()")
  assert.equal(dialog.open, true)
  assert.equal(get('#alarmPin').value, '4')
  await get('#alarmForm').onsubmit({preventDefault(){}})
  assert.equal(run('sent.length'), 1)
  assert.equal(run('sent[0].slot'), 'alarm')
  assert.equal(run('sent[0].action'), 'disarm')
  assert.equal(get('#alarmPin').value, '')
  checkGate(true)
  for (const s of ['pending','triggered','disarming','unavailable','unknown']) {
    state(s)
    checkGate(true)
  }
  run('const saved=entities; connected=false; render()')
  checkGate(true)
  assert.equal(switches().length, 0)
  run('connected=true; entities=saved; last=Date.now()')
  state('armed_away')
  checkGate(true)
  run("keypad('disarm'); digit('1')")
  state('disarmed')
  assert.equal(dialog.open,false)
  assert.equal(get('#alarmPin').value,'')
  checkGate(false)
  assert.equal(run('page81'), 'home')
  run("go81('systems')")
  assert.equal(run('page81'), 'systems')

  // Simulate an iPad brightness reading before each arm. The repeated
  // snapshots must neither resubmit the command nor capture 10% as the
  // level to restore when disarmed.
  run(`
    sent.length=0
    kiosk812={target:'mobile_app_wall',normal:70,sensor:'sensor.ipad_kiosk_brightness',restore:null}
    simulated('ipad_kiosk_brightness','sensor','63','iPad kiosk brightness',{unit_of_measurement:'%'})
    entity('ipad_kiosk_brightness').last_reported=new Date(Date.now()).toISOString()
    wall=false; appearance()
  `)
  state('armed_home')
  await settle()
  assert.equal(commands().length, 0)
  state('disarmed')
  run('wall=true; appearance()')
  await settle()
  assert.equal(commands().length, 0)
  for (const [mode, original] of [['armed_home',63],['armed_away',42],['armed_home','unavailable']]) {
    run(`entity('ipad_kiosk_brightness').state='${original}';render();sent.length=0`)
    state(mode)
    state(mode)
    await settle()
    run("entity('ipad_kiosk_brightness').state='10'; render()")
    await settle()
    assert.equal(commands().length, 1)
    const [dim] = commands()
    assert.equal(dim.type, 'kioskBrightness')
    assert.equal(dim.mode, mode)
    assert.equal(dim.target, 'mobile_app_wall')
    assert.equal(dim.expected_entity, run('mapping.alarm'))
    state('disarming')
    await settle()
    assert.equal(commands().length, 1)
    state('disarmed')
    state('disarmed')
    await settle()
    run('render()')
    await settle()
    assert.equal(commands().length, 2)
    const restore = commands()[1]
    assert.equal(restore.type, 'kioskBrightness')
    assert.equal(restore.target, 'mobile_app_wall')
    assert.equal(restore.mode, 'disarmed')
    assert.equal(restore.normal, original==='unavailable' ? 70 : original)
    checkGate(false)
  }
  console.log('PASS: wall-only Home and Away lock, mood lights, PIN, reconnect, iPad dim and restore')
}
test().catch(error => { console.error(error); process.exitCode=1 })
