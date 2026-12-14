import React, { useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { dateError, istTime, wallTime } from '../../utils/exitDates';
import { FormField, InlineError } from '../../components/common/States';
import { Segments } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import { Modal } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import Dropdown from '../../components/common/Dropdown';
import { CalendarClock, ChevronRight, Clock3, DoorOpen, MapPin, Route, UserRound } from 'lucide-react-native';
import { useTextSize } from '../../theme/TextSizeContext';
import { textSizeOption } from '../../theme/typography';
import Card from '../../components/common/Card';
import Input from '../../components/common/Input';
import Touchable from '../../components/common/Touchable';
import { Text } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';
import { Badge, CardTitle, heading, label, rowLayout, spacing, tripTime, tripDuration } from './ExitUI';

export const styles = StyleSheet.create({
  section: { gap:16, padding:16 },
  muted: { color:colors.mutedText, fontSize:14 },
  line: { borderTopWidth:1, borderColor:colors.border, paddingTop:14, gap:10 },
  link: { ...label, color:colors.primary },
  count: { ...label, color:colors.primary, backgroundColor:colors.primarySoft, borderRadius:14, paddingHorizontal:10, paddingVertical:3 },
  field: { borderWidth:1, borderColor:colors.borderStrong, borderRadius:12, backgroundColor:colors.card, overflow:'hidden' },
  input: { paddingHorizontal:12, color:colors.text },
  inset: { padding:12, backgroundColor:colors.surface, borderRadius:12, gap:12 },
  center: { alignItems:'center', gap:10 },
  between: { ...rowLayout, justifyContent:'space-between' },
  warning: { color:colors.warning, backgroundColor:colors.warningSoft, borderRadius:10, padding:12 },
});

function ScheduleTime({name,value,style,align='left',compact=false}) {
  const date=new Date(value+'+05:30');
  const format=options=>date.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',...options});
  return <View style={[{gap:3},style]}>
    <Text accessibilityLabel={name} style={[styles.muted,{textAlign:align}]}>{compact&&name==='Expected return'?'Return':name}</Text>
    <Text style={{...heading,fontSize:compact?16:18,textAlign:align}}>{format({hour:'numeric',minute:'2-digit',hour12:true})}</Text>
    <Text style={[label,{textAlign:align},compact&&{fontSize:13}]}>{format({day:'numeric',month:'short',year:'numeric'})}</Text>
  </View>;
}

export function DetailSchedule({trip}) {
  const {fontScale}=useWindowDimensions();
  const {preference}=useTextSize();
  const [width,setWidth]=useState(0);
  const duration=tripDuration(trip);
  const scale=Math.max(1,fontScale*textSizeOption(preference).scale);
  const compact=width<(260+Math.max(64,duration.length*9+16))*scale;
  return <Card style={styles.section}>
    <View style={styles.between}>
      <View style={rowLayout}><CalendarClock size={20} color={colors.primary}/><Text style={heading}>Travel schedule</Text></View>
      <Text style={styles.muted}>IST</Text>
    </View>
    <View onLayout={event=>setWidth(event.nativeEvent.layout.width)}
      style={{flexDirection:'row',alignItems:'flex-start',gap:compact?4:8}}>
      <ScheduleTime name="Departure" value={trip.depart} compact={compact} style={{flex:1}}/>
      <View accessible accessibilityLabel={'Duration '+duration} style={{backgroundColor:colors.primarySoft,
        borderRadius:14,paddingHorizontal:compact?5:8,paddingVertical:6,alignItems:'center',
        alignSelf:'center',maxWidth:'28%',gap:4}}>
        <Clock3 size={15} color={colors.primary}/>
        <Text style={[styles.link,{textAlign:'center'},compact&&{fontSize:13}]}>{duration}</Text>
      </View>
      <ScheduleTime name="Expected return" value={trip.returnAt} compact={compact} style={{flex:1}} align="right"/>
    </View>
  </Card>;
}

export function Schedule({trip,full=false}) {
  const {fontScale}=useWindowDimensions();
  const {preference}=useTextSize();
  const columnWidth=Math.ceil(122*Math.max(1,fontScale*textSizeOption(preference).scale));
  return <View style={[styles.inset,full&&{backgroundColor:colors.card,padding:16}]}>
    {full&&<View style={rowLayout}><CalendarClock size={20} color={colors.primary}/><Text style={heading}>Travel schedule</Text></View>}
    <View style={{...rowLayout,alignItems:'flex-start'}}>
      {[['Departure',trip.depart],['Expected return',trip.returnAt]].map(([name,value])=>
        <ScheduleTime key={name} name={name} value={value} style={{flexBasis:columnWidth,flexGrow:1}}/>)}
    </View>
    <View style={[styles.line,styles.between,{paddingTop:10}]}>
      <View style={rowLayout}><Clock3 size={16} color={colors.primary}/><Text style={styles.link}>{tripDuration(trip)}</Text></View>
      <Text style={styles.muted}>India time (IST)</Text>
    </View>
  </View>;
}

export function RequestHeader({row}) {
  return <View style={spacing}>
    <View style={styles.between}>
      <Text style={label}>EX-{row.id}</Text>
      <Badge status={row.status}/>
    </View>
    {row.name?<><CardTitle title={row.name} icon={UserRound}
      detail={[row.roll,row.dept,row.room&&'Room '+row.room,row.hostel].filter(Boolean).join(' · ')}/>
      <Text style={label}>{row.trip.destination} · {row.trip.purpose}</Text></>:
      <CardTitle title={row.trip.destination} detail={row.trip.purpose}/>}
  </View>;
}

export function RequestCard({row,onPress,review=false}) {
  const routes=[...new Set(row.items.filter(item=>item.status==='Pending').map(item=>item.approvers))];
  const waiting=row.status==='Pending' && routes.length===1 && routes[0] &&
    routes[0]!=='No approval stage' && !/[→+]/.test(routes[0]);
  return <Touchable accessibilityRole="button" onPress={onPress}>
    <Card style={styles.section}>
      <CardTitle title={row.name||row.trip.destination} detail={row.roll} status={row.status}/>
      <Text>{tripTime(row.trip.depart)} – {tripTime(row.trip.returnAt)}</Text>
      <View style={styles.between}>
        <Text style={styles.muted}>{waiting?'Awaiting '+routes[0]:row.items.length+(row.items.length===1?' application':' applications')}</Text>
        <View style={{...rowLayout,gap:3}}><Text style={styles.link}>{review?'Review':'View details'}</Text><ChevronRight size={17} color={colors.primary}/></View>
      </View>
    </Card>
  </Touchable>;
}

export function RequestList({info,navigation}) {
  const [filter,setFilter]=useState('All');
  const options=[...new Set(['All',...(info.draft?['Draft']:[]),...info.requests.map(row=>row.status)])];
  const active=options.includes(filter)?filter:'All';
  const rows=info.requests.filter(row=>active==='All'||row.status===active);
  const draft=info.draft && (active==='All'||active==='Draft');
  return <>
    <CardTitle icon={DoorOpen} title={info.scope} detail={info.presence==='Unverified'?'Presence has not been recorded':info.presence}/>
    {!info.ready&&<Text style={styles.warning}>{info.message||'New requests are unavailable for this hostel.'}</Text>}
    <View style={rowLayout}><Text style={heading}>My requests</Text><Text style={styles.count}>{rows.length+(draft?1:0)}</Text></View>
    {!!info.requests.length&&<Segments scrollable value={active} onChange={setFilter} items={options.map(value=>[value,value])}/>}
    {draft&&<Button variant="secondary" onPress={()=>navigation.navigate('ExitApply')}>Resume draft · {info.draft.destination||'Trip details incomplete'}</Button>}
    {rows.map(row=><RequestCard key={row.id} row={row} onPress={()=>navigation.navigate('ExitStudentDetail',{id:row.id})}/>)}
    {!draft&&!rows.length&&<Card style={[styles.center,{paddingVertical:32}]}>
      <Route size={32} color={colors.primary}/><Text style={heading}>No trips submitted yet</Text>
      <Text style={[styles.muted,{textAlign:'center'}]}>Your trip dates, approval progress and return status will appear here.</Text>
    </Card>}
  </>;
}

export function Progress({step}) {
  return <View style={spacing}>
    <View style={styles.between}>
      <Text style={heading}>{['Trip details','Required items','Review and submit'][step]}</Text>
      <Text style={styles.link}>Step {step+1} of 3</Text>
    </View>
    <View style={rowLayout}>{[0,1,2].map(i=><View key={i} style={{flex:1,height:5,borderRadius:3,backgroundColor:i<=step?colors.primary:colors.border}}/>)}</View>
  </View>;
}

function DateField({title,value,initial='',onChange,busy,required}) {
  const [draft,setDraft]=useState(null);
  const [error,setError]=useState('');
  const timeZoneName='Asia/Kolkata';
  const minimumDate=new Date(Math.max(Math.ceil(Date.now()/60000)*60000,(istTime(initial)||0)+60000));
  function commit(date) {
    setDraft(null);
    const next=wallTime(date);
    const issue=dateError(next,initial);
    setError(issue);
    if(!issue)onChange(next);
  }
  function choose(){
    const date=new Date(Math.max(istTime(value)||0,minimumDate.getTime()));
    if(Platform.OS==='ios')return setDraft(date);
    DateTimePickerAndroid.open({mode:'date',timeZoneName,minimumDate,value:date,
      onValueChange:(_,day)=>DateTimePickerAndroid.open({mode:'time',value:day,timeZoneName,is24Hour:false,
        onValueChange:(_,time)=>commit(time)})});
  }
  return <View style={{gap:6}}>
    <Text style={label}>{title}</Text>
    {Platform.OS!=='web'?<Touchable accessibilityRole="button" accessibilityLabel={title+', '+(value?tripTime(value):'Select date and time')}
      disabled={busy} onPress={choose} style={[styles.field,styles.between,{padding:12,minHeight:50,flexWrap:'nowrap'}]}>
      <Text style={[value?label:styles.muted,{flex:1}]}>{value?tripTime(value):'Select date and time'}</Text>
      <CalendarClock size={19} color={colors.primary}/>
    </Touchable>:<Input style={[styles.field,styles.input]} accessibilityLabel={title} editable={!busy} placeholder="YYYY-MM-DD HH:mm" value={value.replace('T',' ')} onChangeText={onChange}/>}
    <InlineError message={error || ((value || required) ? dateError(value,initial) : '')}/>
    {draft&&<Modal transparent animationType="slide" onRequestClose={()=>setDraft(null)}>
      <View style={{flex:1,justifyContent:'flex-end',backgroundColor:colors.withOpacity(colors.text,0.4)}}>
        <View style={{backgroundColor:colors.card,padding:24,gap:10}}>
          <DateTimePicker themeVariant="light" mode="datetime" display="spinner" value={draft} minimumDate={minimumDate}
            timeZoneName={timeZoneName} onValueChange={(_,next)=>setDraft(next)}/>
          <Button onPress={()=>commit(draft)}>Done</Button>
          <Button variant="ghost" onPress={()=>setDraft(null)}>Cancel</Button>
        </View>
      </View>
    </Modal>}
  </View>;
}

export function TripFields({trip,update,busy,purposes,validate}) {
  const duration=tripDuration({depart:trip.depart.replace(' ','T'),returnAt:trip.returnAt.replace(' ','T')});
  return <>
    <Card style={styles.section}>
      <View style={rowLayout}><CalendarClock size={21} color={colors.primary}/><Text style={heading}>Travel schedule</Text></View>
      <Text style={styles.muted}>India time (IST)</Text>
      <DateField required={validate} title="Departure" busy={busy} value={trip.depart} onChange={value=>update('depart',value)}/>
      <DateField required={validate} title="Expected return" busy={busy} value={trip.returnAt} initial={trip.depart} onChange={value=>update('returnAt',value)}/>
      {duration!=='—'&&<View style={rowLayout}><Clock3 size={16} color={colors.primary}/><Text style={styles.link}>Duration · {duration}</Text></View>}
    </Card>
    <Card style={styles.section}>
      <View style={rowLayout}><MapPin size={21} color={colors.primary}/><Text style={heading}>Visit details</Text></View>
      <View style={{gap:6}}><Text style={label}>Purpose</Text><InlineError message={validate&&!trip.purpose?"Select a purpose":""}/>
        <Dropdown accessibilityLabel="Purpose" placeholder="Select purpose" value={trip.purpose} disabled={busy}
          options={purposes.map(value=>[value,value])}
          onChange={value=>{if(value!==trip.purpose)update('purpose',value);}}/>
      </View>
      {[['destination','Destination','Where are you going?'],['contact','Contact number','Phone number during your trip'],['reason','Reason','Explain why you need to leave']].map(([key,title,hint])=>
        <FormField key={key} label={title} error={validate&&!trip[key].trim()?title+" is required":""}>
          <Input style={[styles.field,styles.input]} accessibilityLabel={title} editable={!busy} placeholder={hint}
            keyboardType={key==='contact'?'phone-pad':'default'} multiline={key==='reason'}
            value={trip[key]} onChangeText={value=>update(key,value)}/>
        </FormField>)}
    </Card>
  </>;
}
