import React from 'react';
import { View } from 'react-native';
import { Check, CircleAlert } from 'lucide-react-native';
import { Text } from './ReferenceDesign';
import Card from './Card';
import Button from './Button';
import colors from '../../theme/colors';
export const ist=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'—';
export const tripTime=value=>value?ist(value+'+05:30'):'—';
export const spacing={gap:12};
export const heading={fontSize:20,fontWeight:'700',color:colors.text};
export const label={fontSize:15,fontWeight:'600',color:colors.text};
export const rowLayout={flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:10};

export default function Timeline({events,compact=false}){
  const [all,setAll]=React.useState(false);
  return <Card style={spacing}>
    <Text style={heading}>Activity</Text>
    {events.length===0&&<Text>No activity recorded.</Text>}
    {compact && events.length>3 && <Button variant="ghost" onPress={()=>setAll(!all)}>{all?"Show less":"Show all"}</Button>}
    {(compact&&!all?events.slice(-3):events).map((event,index)=>{
      const action=event.action||event.title;
      const attention=/correction|cancel|reject|decline/i.test(action);
      const Icon=attention?CircleAlert:Check;
      return <View key={index} style={{flexDirection:'row',alignItems:'stretch',gap:12}}>
        <View style={{alignItems:'center',gap:4,width:30}}>
          <View style={{padding:7,borderRadius:16,backgroundColor:attention?colors.warningSoft:colors.successSoft}}>
            <Icon size={16} color={attention?colors.warning:colors.success}/>
          </View>
          {index<events.length-1&&<View style={{flex:1,width:2,backgroundColor:colors.border}}/>}
        </View><View style={{flex:1,gap:3,paddingBottom:12}}>
      <Text style={label}>{event.action||event.title}{event.item?' · '+event.item:''}</Text>
      <Text>{[event.actor||event.actorName,event.actorRole].filter(Boolean).join(' · ')||'Student'} · {ist(event.at)} IST</Text>
      {!!event.items?.length&&<Text>{event.items.join(' · ')}</Text>}
      {!!event.method&&<Text>{event.method}</Text>}
      {!!event.note&&<Text>{event.note}</Text>}
    </View></View>;})}
  </Card>;
}
