connected=true;last=Date.now();bridgeVersion=5;
entities={};mapping={};energyPeriod='today';
function simulated(slot,domain,state,friendly_name,attrs={}){
  const entity_id=domain+'.'+slot.toLowerCase();
  mapping[slot]=entity_id;
  entities[entity_id]={entity_id,state,attributes:{friendly_name,...attrs},last_changed:new Date(Date.now()-540000).toISOString()};
}
simulated('lights','switch','on','Studio light plug');
simulated('alarm','alarm_control_panel','disarmed','Alarmo',{supported_features:3});
simulated('entry','binary_sensor','off','Front door',{device_class:'door'});
simulated('door','binary_sensor','on','Back door',{device_class:'door'});
simulated('motion','binary_sensor','off','Studio motion',{device_class:'motion'});
simulated('outside','weather','sunny','Local weather',{temperature:26.2,temperature_unit:'°C'});
simulated('ac','climate','cool','H110 air conditioner',{temperature:22,min_temp:16,max_temp:30,target_temp_step:1,hvac_modes:['cool','off'],fan_modes:['high','low','auto'],fan_mode:'auto'});
for(const [slot,state,unit] of [['temp','23.7','°C'],['fridge','3.6','°C'],['freezer','-17','°C'],['humidity','64','%'],['acPower','0.95','kW'],['deskPower','500','W'],['pcPower','360','W'],['audioPower','50','W'],['acEnergy','5200','Wh'],['deskEnergy','2.5','kWh'],['pcEnergy','1.5','kWh'],['audioEnergy','0.3','kWh']]){
  simulated(slot,'sensor',state,slot.replace(/([A-Z])/g,' $1'),{unit_of_measurement:unit,device_class:unit==='°C'?'temperature':unit==='%'?'humidity':unit.endsWith('h')?'energy':'power'});
}
samplePower();updateStatus('Simulated devices');
