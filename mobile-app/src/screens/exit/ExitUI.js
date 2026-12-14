import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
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
export function TravelSchedule({trip,full=false}){
  const duration=tripDuration(trip);
  return <View style={{backgroundColor:colors.surface,borderRadius:12,padding:14,gap:12}}>
    {full&&<View style={rowLayout}><CalendarClock size={18} color={colors.primary}/>
      <Text style={heading}>Travel schedule</Text></View>}
    <View style={{...rowLayout,alignItems:'flex-start'}}>
      {[['Departure',trip.depart],['Expected return',trip.returnAt]].map(([name,value])=>
        <View key={name} style={{flexGrow:1,flexBasis:134,gap:4}}>
          <Text style={{color:colors.mutedText}}>{name}</Text><Text style={label}>{tripTime(value)} IST</Text>
        </View>)}
    </View>
    <View style={rowLayout}><Clock3 size={15} color={colors.primary}/><Text style={{color:colors.primary}}>Duration · {duration}</Text></View>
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
