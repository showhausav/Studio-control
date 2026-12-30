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
      job.resolve({ok:true})
    }}
    wall=false; appearance(); go81('climate')
  `)
  state('armed_away')
  checkGate(false)
  assert.equal(run('page81'), 'climate')
  state('disarmed')
  run('wall=true; appearance(); go81("home")')
  checkGate(false)
  assert.ok(get('#view81').innerHTML.includes(run('paths.unlock')))
  state('armed_home')
  checkGate(false)
  assert.ok(get('#view81').innerHTML.includes(run('paths.lock')))
  state('pending')
  checkGate(false)
  state('armed_home')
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
  console.log('PASS: wall-only Away lock, navigation, PIN, command restrictions, reconnect and disarm')
}
test().catch(error => { console.error(error); process.exitCode=1 })
