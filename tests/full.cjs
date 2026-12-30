const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict')
const nodes=new Map(),get=s=>{
 if(!nodes.has(s)) nodes.set(s,{style:{},innerHTML:'',textContent:'',open:false,setAttribute(){},showModal(){this.open=true},close(){this.open=false}})
 return nodes.get(s)
}
const ctx=vm.createContext({document:{querySelector:get,hidden:false,body:{dataset:{},classList:{toggle(){}}},addEventListener(){}},window:{scrollTo(){}},matchMedia:()=>({matches:false,addEventListener(){}}),setInterval(){},setTimeout(){},clearTimeout(){},localStorage:{getItem:()=>null,setItem(){}},console,URL})
const run=s=>vm.runInContext(s,ctx)
if(process.argv[2]){
 const data=fs.readFileSync(process.argv[2],'utf8').split('<script>').pop().split('</script>')[0]
 run(data)
}else{
 run(fs.readFileSync('studio_control/app.js','utf8').replace('startIngress();',''))
 run(fs.readFileSync('tests/studio_fixture.js','utf8'))
 run(`studio={groups:{UniFi:{wan:'WAN'}},events:[],log:[],prefs:{aliases:{},rate:.3,supply:1,quiet:10,standby:10,budget:200,battery:20,scenes:[]}}
 bridgeVersion=8;simulated('wan','binary_sensor','on','WAN')
 for(const e of Object.values(entities))e.last_updated=new Date().toISOString()
 for(const f of feeds) for(const k of ['Daily','Weekly','Monthly','Yearly'])simulated(f.id+k,'sensor','2','meter',{device_class:'energy',unit_of_measurement:'kWh'})
 render();chartDue=Infinity`)
 assert.equal(run('costData81("day").total'),6)
 assert.ok(Math.abs(run('costData81("month").amount')-1.8)<.00001)
 assert.equal(run('duration81(274380)'),'3d 4h 13m')
 assert.equal(run("link81('wan')"),'Online')
 run("entity('deskWeekly').state='unknown'")
 assert.equal(run("costData81('week').total"),null)
}
for(const name of ['home','cost','meter','network','systems','climate','security']){
 run("go81('"+name+"')")
 assert.ok(get('#view81').innerHTML.length>20,name)
 assert.doesNotMatch(get('#view81').innerHTML,/NaN|undefined|Infinity/)
}
for(const k of ['day','week','month','year']){
 run("go81('cost');period81='"+k+"';draw81()")
 assert.match(get('#view81').innerHTML,/Usage split/)
}
run("go81('home');connected=false;render()")
assert.match(get('#view81').innerHTML,/locked/)
console.log('PASS: panel boot, seven pages, four cost periods, offline state')
