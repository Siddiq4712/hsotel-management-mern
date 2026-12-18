import React, { useCallback, useState } from 'react';
import { AppState, ActivityIndicator, ScrollView, useWindowDimensions, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { CalendarClock, Check, CircleAlert, Clock3, MapPin } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import colors from '../../theme/colors';
import { API_BASE_URL } from '../../api/api';

export const errorMessage=error=>error.response?.data?.message || error.message;
export const ist=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'—';
export const tripTime=value=>value?ist(value+'+05:30'):'—';
export const spacing={gap:12};
export const heading={fontSize:20,fontWeight:'700',color:colors.text};
export const label={fontSize:15,fontWeight:'600',color:colors.text};
export const rowLayout={flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:10};

import { useTextSize } from '../../theme/TextSizeContext';
import { textSizeOption } from '../../theme/typography';
import Badge from '../../components/common/StatusPill';
export { Badge };
export function CardTitle({title,detail,status,icon:Icon=MapPin}){
  return <View style={rowLayout}>
    <View style={{padding:10,borderRadius:12,backgroundColor:colors.primarySoft}}><Icon size={20} color={colors.primary}/></View>
    <View style={{flexGrow:1,flexShrink:1,flexBasis:140}}>
      <Text style={heading}>{title}</Text>{detail&&<Text style={{color:colors.mutedText}}>{detail}</Text>}
    </View>
    {status&&<Badge status={status}/>}
  </View>;
}
export function tripDuration(trip){
  const minutes=Math.floor((Date.parse(trip.returnAt+'+05:30')-Date.parse(trip.depart+'+05:30'))/60000);
  return minutes>0?[Math.floor(minutes/1440)&&Math.floor(minutes/1440)+'d',
    Math.floor(minutes%1440/60)&&Math.floor(minutes%1440/60)+'h',minutes%60&&minutes%60+'m'].filter(Boolean).join(' '):'—';
}
export function DurationMarker({duration}){
  const line={height:2,backgroundColor:colors.border,flex:1};
  return <View accessible accessibilityLabel={'Duration '+duration}
    style={{alignSelf:'center',alignItems:'center',gap:4,width:'100%'}}>
    <View style={{flexDirection:'row',alignItems:'center',width:'100%',gap:4}}>
      <View style={{width:6,height:6,borderRadius:3,borderWidth:1.5,borderColor:colors.primary}}/>
      <View style={line}/>
      <View style={{padding:5,borderRadius:14,backgroundColor:colors.primarySoft}}>
        <Clock3 size={15} color={colors.primary}/>
      </View>
      <View style={line}/>
      <View style={{width:6,height:6,borderRadius:3,backgroundColor:colors.primary}}/>
    </View>
    <Text style={{fontSize:13,fontWeight:'700',color:colors.primary,textAlign:'center'}}>{duration}</Text>
  </View>;
}

export function TravelTimes({trip,children}){
  const {fontScale}=useWindowDimensions();
  const {preference}=useTextSize();
  const [width,setWidth]=useState(0);
  const duration=tripDuration(trip);
  const scale=Math.max(1,fontScale*textSizeOption(preference).scale);
  const markerWidth=Math.max(60,duration.length*8+4)*scale;
  const inline=width>=markerWidth+184*scale+8;
  const singleColumn=width<184*scale+4;
  const marker=<DurationMarker duration={duration}/>;
  const side=singleColumn?{width:'100%'}:{flex:1};
  return <View onLayout={event=>setWidth(event.nativeEvent.layout.width)}
    style={{gap:8}}>
    <View style={{flexDirection:singleColumn?'column':'row',alignItems:'center',gap:4}}>
      <View style={side}>{children[0]}</View>
      {inline&&<View style={{width:markerWidth}}>{marker}</View>}
      <View style={side}>{children[1]}</View>
    </View>
    {!inline&&marker}
  </View>;
}

export function TravelSchedule({trip,full=false}){
  return <View style={{backgroundColor:colors.surface,borderRadius:12,padding:14,gap:12}}>
    {full&&<View style={rowLayout}><CalendarClock size={18} color={colors.primary}/>
      <Text style={heading}>Travel schedule</Text></View>}
    <TravelTimes trip={trip}>
      {['Departure','Expected return'].map((name,i)=>
        <View key={name} style={{gap:4}}>
          <Text style={{color:colors.mutedText,textAlign:i?'right':'left'}}>{name}</Text>
          <Text style={[label,{textAlign:i?'right':'left'}]}>{tripTime(i?trip.returnAt:trip.depart)} IST</Text>
        </View>)}
    </TravelTimes>
  </View>;
}

export function useExitData(load){
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const refresh=useCallback(async signal=>{
    if(!load){setData(null);setLoading(false);setError('');return;}
    setLoading(true);setError('');
    try{const value=await load(signal);if(!signal?.aborted)setData(value);}
    catch(error){if(!signal?.aborted)setError(errorMessage(error));}
    finally{if(!signal?.aborted)setLoading(false);}
  },[load]);
  useFocusEffect(useCallback(()=>{
    const controller=new AbortController();
    refresh(controller.signal);
    return ()=>controller.abort();
  },[refresh]));
  useFocusEffect(useCallback(()=>{
    const clocks=[...(data?.gates||[]),...(data?.requests||[]).map(r=>r.gate).filter(Boolean)];
    if(!clocks.length&&!data?.gates&&!(data?.requests||data?.data||[]).some?.(row=>row.campus))return;
    if(!load)return;
    const controller=new AbortController();
    let pending=false;
    const sync=async()=>{
      if(pending||AppState.currentState!=='active')return;
      pending=true;
      try{
        const next=await load(controller.signal);
        if(!controller.signal.aborted){setData(next);setError('');}
      }catch{if(!controller.signal.aborted)setError('Gate status may be stale. Pull to refresh.');}finally{pending=false;}
    };
    const delay=Math.min(30000,...clocks.filter(g=>g.nextTransition).map(g=>g.nextTransition-g.serverTime+150));
    const timer=setInterval(sync,error?5000:Math.max(delay,500));
    const listener=AppState.addEventListener('change',state=>{if(state==='active')sync();});
    return ()=>{controller.abort();clearInterval(timer);listener.remove();};
  },[load,data,error]));
  return {data,error,loading,refresh};
}
export { default as Page } from '../../components/common/DetailPage';
export function Trip({trip,details=false,schedule:Schedule=TravelSchedule}){
  return <>
    <Schedule trip={trip} full/>
    {details&&<Card style={spacing}>
      <CardTitle title="Visit details"/>
      <View style={{...rowLayout,alignItems:'flex-start'}}>
        {[['Destination',trip.destination],['Contact number',trip.contact],['Purpose',trip.purpose]].map(([name,value])=>
          <View key={name} style={{flexBasis:130,flexGrow:1,gap:4}}>
            <Text style={{color:colors.mutedText}}>{name}</Text><Text style={label}>{value||'—'}</Text>
          </View>)}
      </View>
      <View style={{borderTopWidth:1,borderColor:colors.border,paddingTop:12,gap:4}}>
        <Text style={{color:colors.mutedText}}>Reason</Text><Text>{trip.reason||'—'}</Text>
      </View>
    </Card>}
  </>;
}
export { default as Timeline } from '../../components/common/Timeline';
export async function downloadExitFile(path,name){
  const token=await AsyncStorage.getItem('token');
  if(!token)throw new Error('Sign in again to open the attachment.');
  const safe=String(name||'attachment').replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100);
  const local=FileSystem.cacheDirectory+Date.now()+'-'+safe;
  try{
    const response=await FileSystem.downloadAsync(API_BASE_URL+path,local,{headers:{Authorization:'Bearer '+token}});
    if(response.status!==200)throw new Error('This attachment is unavailable.');
    if(!await Sharing.isAvailableAsync())throw new Error('File sharing is unavailable on this device.');
    await Sharing.shareAsync(response.uri,{dialogTitle:'Open attachment'});
  }finally{await FileSystem.deleteAsync(local,{idempotent:true});}
}
