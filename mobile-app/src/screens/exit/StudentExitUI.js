import { campusLabel } from '../../../../shared/campusPresence';
import React, { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { dateError, istTime, wallTime } from '../../utils/exitDates';
import { FormField, InlineError } from '../../components/common/States';
import { Segments } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import { Modal } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import Dropdown from '../../components/common/Dropdown';
import { CalendarClock, ChevronRight, DoorOpen, MapPin, Route, UserRound } from 'lucide-react-native';
import Card from '../../components/common/Card';
import Input from '../../components/common/Input';
import Touchable from '../../components/common/Touchable';
import { Text } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';
import { Badge, heading, label, rowLayout, spacing, tripTime, tripDuration, DurationMarker, TravelTimes } from './ExitUI';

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
  warning: { color:colors.warning, backgroundColor:colors.warningSoft, borderRadius:10, padding:12, lineHeight:20 },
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

function ScheduleTimes({trip}){
  return <TravelTimes trip={trip}>
    <ScheduleTime name="Departure" value={trip.depart} compact/>
    <ScheduleTime name="Expected return" value={trip.returnAt} compact align="right"/>
  </TravelTimes>;
}

export function DetailSchedule({trip}) {
  return <Card style={styles.section}>
    <View style={styles.between}>
      <Text accessibilityRole="header" style={sectionTitle}>Travel schedule</Text>
      <Text style={styles.muted}>India time</Text>
    </View>
    <ScheduleTimes trip={trip}/>
  </Card>;
}

export function Schedule({trip,full=false}) {
  return <View style={[styles.inset,full&&{backgroundColor:colors.card,padding:16}]}>
    {full&&<View style={rowLayout}><CalendarClock size={20} color={colors.primary}/><Text style={heading}>Travel schedule</Text></View>}
    <ScheduleTimes trip={trip}/>
    <Text style={styles.muted}>India time (IST)</Text>
  </View>;
}

const sectionTitle={fontSize:17,lineHeight:23,fontWeight:'700',color:colors.text};
const capital=value=>String(value||'').replace(/^./,c=>c.toUpperCase());
const cardTime=value=>{
  const date=new Date(value+'+05:30');
  const format=options=>date.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',...options});
  return [format({hour:'numeric',minute:'2-digit',hour12:true}),format({day:'numeric',month:'short',year:'numeric'})];
};
// Who the request is waiting on, if a single approver stage is pending; otherwise the application count.
export function requestProgress(row){
  const routes=[...new Set(row.items.filter(item=>item.status==='Pending').map(item=>item.approvers))];
  const waiting=row.status==='Pending'&&routes.length===1&&routes[0]&&routes[0]!=='No approval stage'&&!/[→+]/.test(routes[0]);
  return waiting?'Awaiting '+routes[0]:row.items.length+(row.items.length===1?' application':' applications');
}

// Mirrors the web request card: destination + reference/purpose + status, a tinted itinerary, then progress.
export function RequestCard({row,onPress,review=false}) {
  const [departTime,departDate]=cardTime(row.trip.depart);
  const [returnTime,returnDate]=cardTime(row.trip.returnAt);
  const subtitle=[row.name,'EX-'+row.id,row.trip.purpose].filter(Boolean).join(' · ');
  return <Touchable accessibilityRole="button" onPress={onPress}
    accessibilityLabel={`${capital(row.trip.destination)}, ${row.status}. Leaves ${departTime} ${departDate}, returns ${returnTime} ${returnDate}. Duration ${tripDuration(row.trip)}. ${requestProgress(row)}. ${review?'Review':'View details'}`}>
    <Card style={card.card}>
      <View style={card.title}>
        <View style={card.icon}><MapPin size={20} color={colors.primary}/></View>
        <View style={{flex:1,minWidth:0,gap:2}}>
          <Text numberOfLines={1} style={card.destination}>{capital(row.trip.destination)||'Trip'}</Text>
          <Text numberOfLines={1} style={card.subtitle}>{subtitle}</Text>
        </View>
        <Badge compact domain="exit" status={row.status}/>
      </View>
      {!!row.campus&&<Text>{campusLabel(row.campus)}</Text>}
      <View style={card.itinerary}><ScheduleTimes trip={row.trip}/></View>
      <View style={card.footer}>
        <Text numberOfLines={1} style={card.progress}>{requestProgress(row)}</Text>
        <Text style={card.link}>{review?'Review':'View details'}</Text>
        <ChevronRight size={17} color={colors.primary}/>
      </View>
    </Card>
  </Touchable>;
}

// Detail-page header: everything that identifies the trip, shown once. Staff also see who the student is.
const notes={
  student:{
    'Overdue':'Your expected return time has passed. Check in at the hostel as soon as you arrive.',
    'Correction required':'An approver asked for a correction. See Applications below.',
    'Checkout expired':'This trip was not checked out in time. Submit a new request if you still need to leave.',
  },
  staff:{
    'Overdue':'The expected return time has passed and the student has not checked in.',
    'Correction required':'Waiting for the student to upload a corrected document.',
    'Checkout expired':'The student did not check out in time, so this trip has closed.',
  },
};
const initials=name=>String(name||'').trim().split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase()||'?';

function InfoCell({label,value,wide}) {
  return <View style={[card.cell,wide&&card.cellWide]}>
    <Text style={card.caption}>{label}</Text>
    <Text selectable style={card.cellValue}>{value||'—'}</Text>
  </View>;
}
// Names arrive in capitals from the ERP; show them in title case so they read as names, not shouting.
const titleCase=value=>/[a-z]/.test(value||'')?value:String(value||'').toLowerCase().replace(/(^|[\s(])(\S)/g,(m,a,b)=>a+b.toUpperCase());

// Review header. Order: reference + status, who, where. Each fact appears once.
export function StudentRequestSummary({row,status=row.status,student=false}) {
  const note=notes[row.name?'staff':'student'][row.status];
  const staff=student&&!!row.name;
  const clean=value=>value&&value!=='—'?String(value):'';
  return <Card style={card.summary}>
    <View style={card.topline}>
      <Text style={card.ref}>EX-{row.id}</Text>
      {!!status&&<Badge compact domain="exit" status={status}/>}
    </View>
    {!!row.campus&&<Text>{campusLabel(row.campus)}</Text>}
    {staff&&<View style={{gap:12}}>
      <View style={card.person}>
        <View style={card.avatar}><Text style={card.initials}>{initials(row.name)}</Text></View>
        <View style={{flex:1,minWidth:0,gap:2}}>
          <Text accessibilityRole="header" style={card.name}>{titleCase(row.name)}</Text>
          {!!clean(row.roll)&&<Text selectable style={card.subtitle}>Roll no. {row.roll}</Text>}
        </View>
      </View>
      <View style={card.grid}>
        {!!clean(row.dept)&&<InfoCell wide label="Department" value={clean(row.dept)}/>}
        <InfoCell label="Room" value={clean(row.room)}/>
        <InfoCell label="Hostel" value={titleCase(clean(row.hostel))}/>
      </View>
    </View>}
    <View style={[card.where,staff&&card.whereDivider]}>
      <View style={card.pin}><MapPin size={20} color={colors.primary}/></View>
      <View style={{flex:1,minWidth:0,gap:4}}>
        <Text style={card.caption}>Going to</Text>
        <Text accessibilityRole={staff?undefined:'header'} style={card.place}>{capital(row.trip.destination)||'Not specified'}</Text>
        {!!row.trip.purpose&&<Text style={card.purpose}>{row.trip.purpose}</Text>}
      </View>
    </View>
    {!!note&&<Text accessibilityRole="alert" style={styles.warning}>{note}</Text>}
  </Card>;
}

const card=StyleSheet.create({
  card:{padding:16,gap:14,borderRadius:16},
  summary:{padding:16,gap:16,borderRadius:16},
  topline:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  ref:{fontSize:13,fontWeight:'700',letterSpacing:0.4,color:colors.mutedText},
  person:{flexDirection:'row',alignItems:'center',gap:14},
  avatar:{width:52,height:52,borderRadius:26,backgroundColor:colors.primary,alignItems:'center',justifyContent:'center'},
  initials:{fontSize:18,fontWeight:'700',color:colors.card},
  name:{fontSize:20,lineHeight:26,fontWeight:'700',color:colors.text},
  grid:{flexDirection:'row',flexWrap:'wrap',gap:8},
  cell:{flexGrow:1,flexBasis:'40%',minWidth:0,gap:2,backgroundColor:colors.surface,borderRadius:10,paddingVertical:10,paddingHorizontal:12},
  cellWide:{flexBasis:'100%'},
  cellValue:{fontSize:15,lineHeight:20,fontWeight:'600',color:colors.text},
  where:{flexDirection:'row',alignItems:'flex-start',gap:12},
  whereDivider:{borderTopWidth:1,borderColor:colors.border,paddingTop:16},
  pin:{width:40,height:40,borderRadius:12,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center',marginTop:2},
  place:{fontSize:20,lineHeight:26,fontWeight:'700',color:colors.text},
  purpose:{fontSize:14,lineHeight:20,color:colors.mutedText},
  title:{flexDirection:'row',alignItems:'center',gap:12},
  icon:{width:42,height:42,borderRadius:12,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'},
  destination:{fontSize:17,lineHeight:23,fontWeight:'700',color:colors.text},
  subtitle:{fontSize:13,lineHeight:18,color:colors.mutedText},
  itinerary:{backgroundColor:colors.surface,borderRadius:12,padding:12},
  caption:{fontSize:12,lineHeight:16,color:colors.mutedText},
  time:{fontSize:15,lineHeight:20,fontWeight:'700',color:colors.text},
  footer:{flexDirection:'row',alignItems:'center',gap:4},
  progress:{flex:1,fontSize:13,lineHeight:18,color:colors.mutedText},
  link:{fontSize:14,fontWeight:'700',color:colors.primary},
  draft:{flexDirection:'row',alignItems:'center',gap:12,padding:14,borderRadius:16,borderWidth:1.5,borderStyle:'dashed',borderColor:colors.primary,backgroundColor:colors.primarySoft},
});

const presenceTone=presence=>presence==='Outside hostel'?['warning','warningSoft']:presence==='Inside hostel'?['success','successSoft']:['mutedText','surface'];

export function RequestList({info,navigation}) {
  const [filter,setFilter]=useState('All');
  const statuses=[...new Set(info.requests.map(row=>row.status))];
  // Filtering only helps once there is something to filter.
  const showFilter=info.requests.length>=4&&statuses.length>1;
  const active=showFilter&&statuses.includes(filter)?filter:'All';
  const rows=info.requests.filter(row=>active==='All'||row.status===active);
  const presence=info.presence==='Unverified'?'Presence not recorded':info.presence;
  const [tone,fill]=presenceTone(info.presence);
  return <>
    <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8}}>
      <Text accessibilityRole="header" style={heading}>My requests</Text>
      {!!presence&&<View style={{flexDirection:'row',alignItems:'center',gap:6,backgroundColor:colors[fill],borderRadius:999,paddingHorizontal:10,paddingVertical:5}}>
        <View style={{width:7,height:7,borderRadius:4,backgroundColor:colors[tone]}}/>
        <Text style={{fontSize:12,fontWeight:'700',color:colors[tone]}}>{presence}</Text>
      </View>}
    </View>
    {!info.ready&&<Text style={styles.warning}>{info.message||'New requests are unavailable for this hostel.'}</Text>}
    {showFilter&&<Segments scrollable value={active} onChange={setFilter} items={[['All','All'],...statuses.map(value=>[value,value])]}/>}
    {!!info.draft&&active==='All'&&<Touchable accessibilityRole="button" accessibilityLabel={'Continue draft to '+(info.draft.destination||'an unfinished trip')}
      onPress={()=>navigation.navigate('ExitApply')} style={card.draft}>
      <View style={[card.icon,{backgroundColor:colors.card}]}><Route size={20} color={colors.primary}/></View>
      <View style={{flex:1,minWidth:0,gap:2}}>
        <Text style={card.caption}>DRAFT · NOT SUBMITTED</Text>
        <Text numberOfLines={1} style={card.time}>{capital(info.draft.destination)||'Trip details incomplete'}</Text>
      </View>
      <Text style={card.link}>Continue</Text><ChevronRight size={17} color={colors.primary}/>
    </Touchable>}
    {rows.map(row=><RequestCard key={row.id} row={row} onPress={()=>navigation.navigate('ExitStudentDetail',{id:row.id})}/>)}
    {!info.draft&&!rows.length&&<Card style={[styles.center,{paddingVertical:32}]}>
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

export function TripFields({trip,update,busy,purposes,validate,guide}) {
  const duration=tripDuration({depart:trip.depart.replace(' ','T'),returnAt:trip.returnAt.replace(' ','T')});
  return <>
    <Card style={styles.section}>
      <View style={rowLayout}><CalendarClock size={21} color={colors.primary}/><Text style={heading}>Travel schedule</Text></View>
      <Text style={styles.muted}>India time (IST)</Text>
      <DateField required={validate} title="Departure" busy={busy} value={trip.depart} onChange={value=>update('depart',value)}/>
      {duration!=='—'&&<DurationMarker duration={duration}/>}
      <DateField required={validate} title="Expected return" busy={busy} value={trip.returnAt} initial={trip.depart} onChange={value=>update('returnAt',value)}/>
      <View style={{gap:6}}><Text style={label}>Purpose</Text><InlineError message={validate&&!trip.purpose?"Select a purpose":""}/>
        <Dropdown accessibilityLabel="Purpose" placeholder="Select purpose" value={trip.purpose} disabled={busy}
          options={purposes.map(value=>[value,value])}
          onChange={value=>{if(value!==trip.purpose)update('purpose',value);}}/>
      </View>
    </Card>
    {guide}
    <Card style={styles.section}>
      <View style={rowLayout}><MapPin size={21} color={colors.primary}/><Text style={heading}>Visit details</Text></View>
      {[['destination','Destination','Where are you going?'],['contact','Contact number','Phone number during your trip'],['reason','Reason','Explain why you need to leave']].map(([key,title,hint])=>
        <FormField key={key} label={title} error={validate&&!trip[key].trim()?title+" is required":""}>
          <Input style={[styles.field,styles.input]} accessibilityLabel={title} editable={!busy} placeholder={hint}
            keyboardType={key==='contact'?'phone-pad':'default'} multiline={key==='reason'}
            value={trip[key]} onChangeText={value=>update(key,value)}/>
        </FormField>)}
    </Card>
  </>;
}
