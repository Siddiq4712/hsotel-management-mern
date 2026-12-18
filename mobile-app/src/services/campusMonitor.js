import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import * as Tasks from 'expo-task-manager';
import * as Background from 'expo-background-task';
import api from '../api/api';

const key='campus-monitor-v1';
const fence='campus-boundary';
const periodic='campus-recheck';
const read=async()=>JSON.parse(await AsyncStorage.getItem(key));
const post=async(id,body)=>(await api.post('/student/exit-requests/'+id+'/campus',body)).data.data;
let timer;
let pending=false;

export async function stopCampus(){
  clearInterval(timer);
  await AsyncStorage.removeItem(key);
  await Promise.allSettled([
    Tasks.isTaskRegisteredAsync(fence).then(active=>active&&Location.stopGeofencingAsync(fence)),
    Tasks.isTaskRegisteredAsync(periodic).then(active=>active&&Background.unregisterTaskAsync(periodic)),
  ]);
}

async function sample(){
  const {coords,timestamp,mocked}=await Location.getCurrentPositionAsync({
    accuracy:Location.Accuracy.High,mayShowUserSettingsDialog:false,
  });
  return {latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,timestamp,mocked};
}

async function check(exitSession){
  if(pending&&!exitSession)return;
  pending=true;
  try{
    const current=await read();
    if(!current||(exitSession&&exitSession!==current.session))return;
    const {id,session,next,interval}=current;
    if(!exitSession&&Date.now()+5000<next)return;
    // Confirm the trip and device session before obtaining another GPS fix.
    if(exitSession){
      // Revoke stale reassurance even if the follow-up fix is ambiguous.
      await AsyncStorage.setItem(key,JSON.stringify({...current,next:0}));
      await post(id,{session,boundary:true});
    }else await post(id,{session,probe:true});
    if((await read())?.session!==session)return;
    const enabled=await Location.hasServicesEnabledAsync()&&(await Location.getForegroundPermissionsAsync()).granted;
    const fix=enabled?await sample():{off:true};
    if((await read())?.session!==session)return;
    const result=await post(id,{session,...fix});
    if((await read())?.session!==session)return;
    if(!result.session)return stopCampus();
    await AsyncStorage.setItem(key,JSON.stringify({...current,next:Date.now()+interval*60000}));
  }catch(error){
    if([401,403,404,409].includes(error.response?.status))return stopCampus();
    throw error;
  }finally{pending=false;}
}

Tasks.defineTask(fence,async({data})=>{
  if(data?.eventType===Location.GeofencingEventType.Exit){
    await check(data.region.identifier).catch(()=>{});
  }
});
Tasks.defineTask(periodic,async()=>{
  try{await check();return Background.BackgroundTaskResult.Success;}
  catch{return Background.BackgroundTaskResult.Failed;}
});

function foreground(){
  clearInterval(timer);
  timer=setInterval(()=>{
    if(AppState.currentState==='active')check().catch(()=>{});
  },15000);
}
export async function resumeCampus(){
  if(await read()){
    foreground();
    await check();
  }
}

export async function startCampus(id){
  if(!(await Location.requestForegroundPermissionsAsync()).granted||!await Location.hasServicesEnabledAsync())
    throw new Error('Enable precise location to verify campus presence.');
  const {session,region,interval}=await post(id,await sample());
  await stopCampus();
  if(!session)return 'Outside campus detected. Automatic checks stopped.';
  await AsyncStorage.setItem(key,JSON.stringify({session,id,interval,next:Date.now()+interval*60000}));
  foreground();
  try{
    if(await Tasks.isAvailableAsync()&&(await Location.requestBackgroundPermissionsAsync()).granted){
      await Location.startGeofencingAsync(fence,[{...region,identifier:session,notifyOnEnter:false,notifyOnExit:true}]);
      await Background.registerTaskAsync(periodic,{minimumInterval:interval});
      return 'Campus verified. Automatic checks enabled.';
    }
  }catch{/* Foreground checks remain available on unsupported devices. */}
  return 'Verified. Keep the app open for rechecks. Background monitoring is limited on this device.';
}

export async function reconcileCampus(requests){
  const current=await read();
  if(current&&!requests.some(r=>r.id===current.id&&r.campus&&!['departed','outside'].includes(r.campus.state)))
    await stopCampus();
}
