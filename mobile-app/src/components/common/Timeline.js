import React from 'react';
import { View } from 'react-native';
import { Check, Circle, CircleAlert, X } from 'lucide-react-native';
import { Text } from './ReferenceDesign';
import Card from './Card';
import Touchable from './Touchable';
import colors from '../../theme/colors';
export const ist=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'—';
export const tripTime=value=>value?ist(value+'+05:30'):'—';
export const spacing={gap:12};
export const heading={fontSize:20,fontWeight:'700',color:colors.text};
export const label={fontSize:15,fontWeight:'600',color:colors.text};
export const rowLayout={flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:10};

const when=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',
  year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}):'';
const toneOf=action=>/reject|decline|cancel|expired|overdue/i.test(action)?'danger'
  :/correction|reopen|extension|missing/i.test(action)?'warning'
  :/approv|resolv|complete|check(ed)?[ -]?in|returned|verified/i.test(action)?'success':'primary';
const tones={danger:[colors.danger,colors.dangerSoft||colors.dangerTint,X],warning:[colors.warning,colors.warningSoft,CircleAlert],
  success:[colors.success,colors.successSoft,Check],primary:[colors.primary,colors.primarySoft,Circle]};
const capital=value=>String(value||'').replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());

// Vertical activity log. Newest event first; compact shows the latest three with a toggle for the rest.
export default function Timeline({events=[],compact=false,title='Activity'}){
  const [all,setAll]=React.useState(false);
  const ordered=[...events].reverse();
  const shown=compact&&!all?ordered.slice(0,3):ordered;
  return <Card style={{padding:16,gap:12}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
      <Text accessibilityRole="header" style={{flex:1,fontSize:17,lineHeight:23,fontWeight:'700',color:colors.text}}>{title}</Text>
      {!!events.length&&<Text style={{fontSize:12,color:colors.mutedText}}>Latest first</Text>}
    </View>
    {!events.length&&<Text style={{fontSize:14,color:colors.mutedText}}>No activity recorded yet.</Text>}
    <View>
      {shown.map((event,index)=>{
        const action=capital(event.action||event.title);
        const [color,fill,Icon]=tones[toneOf(action)];
        const actor=[event.actor||event.actorName,event.actorRole&&event.actorRole!==(event.actor||event.actorName)?event.actorRole:null].filter(Boolean).join(' · ');
        const last=index===shown.length-1;
        return <View key={index} accessible accessibilityLabel={[action,event.item,actor,when(event.at),event.note].filter(Boolean).join(', ')}
          style={{flexDirection:'row',gap:12}}>
          <View style={{alignItems:'center',width:28}}>
            <View style={{width:28,height:28,borderRadius:14,backgroundColor:fill,alignItems:'center',justifyContent:'center'}}>
              <Icon size={14} color={color} strokeWidth={2.5}/>
            </View>
            {!last&&<View style={{flex:1,width:2,marginVertical:4,borderRadius:1,backgroundColor:colors.border}}/>}
          </View>
          <View style={{flex:1,minWidth:0,gap:4,paddingBottom:last?0:18,paddingTop:3}}>
            <View style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:6}}>
              <Text style={{fontSize:15,lineHeight:20,fontWeight:index===0?'700':'600',color:colors.text}}>{action}</Text>
              {!!event.item&&<Text style={{fontSize:12,fontWeight:'600',color:colors.mutedText,backgroundColor:colors.surface,
                borderRadius:999,paddingHorizontal:8,paddingVertical:2,overflow:'hidden'}}>{event.item}</Text>}
            </View>
            <Text style={{fontSize:13,lineHeight:18,color:colors.mutedText}}>{[actor||'Student',when(event.at)].filter(Boolean).join(' · ')}</Text>
            {!!event.items?.length&&<Text style={{fontSize:13,lineHeight:18,color:colors.text}}>{event.items.join(' · ')}</Text>}
            {!!event.method&&<Text style={{fontSize:13,lineHeight:18,color:colors.text}}>Via {event.method}</Text>}
            {!!event.note&&<View style={{marginTop:2,borderLeftWidth:3,borderColor:color,backgroundColor:colors.surface,
              borderRadius:8,paddingVertical:8,paddingHorizontal:10}}>
              <Text selectable style={{fontSize:14,lineHeight:20,color:colors.text}}>{event.note}</Text>
            </View>}
          </View>
        </View>;
      })}
    </View>
    {compact&&events.length>3&&<Touchable accessibilityRole="button" onPress={()=>setAll(!all)}
      style={{minHeight:44,alignItems:'center',justifyContent:'center',borderTopWidth:1,borderColor:colors.border,marginTop:4}}>
      <Text style={{fontSize:14,fontWeight:'700',color:colors.primary}}>{all?'Show less':'Show all '+events.length+' events'}</Text>
    </Touchable>}
  </Card>;
}
