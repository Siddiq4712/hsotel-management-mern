import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from '@babel/core';

test('background rechecks, location off, exit and check-in cleanup',async()=>{
  const tasks={},registered=new Set(),sent=[];
  let storage=null,now=0,on=true,complete=false;
  const grant=async()=>({granted:true});
  const modules={
    '@react-native-async-storage/async-storage':{
      getItem:async()=>storage,setItem:async(_,value)=>{storage=value;},removeItem:async()=>{storage=null;},
    },
    'react-native':{AppState:{currentState:'active'}},
    'expo-location':{
      Accuracy:{High:4},GeofencingEventType:{Exit:2},
      requestForegroundPermissionsAsync:grant,getForegroundPermissionsAsync:grant,requestBackgroundPermissionsAsync:grant,
      hasServicesEnabledAsync:async()=>on,
      getCurrentPositionAsync:async()=>({timestamp:now,coords:{accuracy:10,latitude:9,longitude:77}}),
      startGeofencingAsync:async name=>registered.add(name),stopGeofencingAsync:async name=>registered.delete(name),
    },
    'expo-task-manager':{defineTask:(name,fn)=>tasks[name]=fn,isAvailableAsync:async()=>true,
      isTaskRegisteredAsync:async name=>registered.has(name)},
    'expo-background-task':{BackgroundTaskResult:{Success:1,Failed:2},
      registerTaskAsync:async name=>registered.add(name),unregisterTaskAsync:async name=>registered.delete(name)},
    '../api/api':{post:async(_,body)=>{
      sent.push(body);
      if(complete)throw Object.assign(new Error(),{response:{status:409}});
      return {data:{data:{session:'abc',interval:30,region:{}}}};
    }},
  };
  const source=readFileSync(new URL('../src/services/campusMonitor.js',import.meta.url),'utf8');
  const {code}=transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-modules-commonjs']});
  const monitor={};
  Function('exports','require','Date','setInterval','clearInterval',code)(monitor,name=>modules[name],{now:()=>now},()=>1,()=>{});
  await monitor.startCampus(42);
  assert.equal(registered.size,2);
  const tick=tasks['campus-recheck'];
  await tick();
  assert.equal(sent.length,1);
  now+=1800000;
  await tick();
  assert.equal(sent.at(-1).timestamp,now);
  on=false;
  now+=1800000;
  await tick();
  assert.deepEqual(sent.at(-1),{session:'abc',off:true});
  on=true;
  await tasks['campus-boundary']({data:{eventType:2,region:{identifier:'abc'}}});
  assert.equal(sent.at(-2).boundary,true);
  complete=true;
  now+=1800000;
  await tick();
  assert.equal(sent.at(-1).probe,true);
  assert.equal(registered.size,0);
  assert.equal(storage,null);
});
