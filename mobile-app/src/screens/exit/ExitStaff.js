import { campusLabel } from '../../../../shared/campusPresence';
import RequestQueue from '../../components/warden/RequestQueue';
import WardenRequestCard from '../../components/warden/WardenRequestCard';
import { SearchField } from '../../components/warden/WardenUI';
import StatusPill from '../../components/common/StatusPill';
import Touchable from '../../components/common/Touchable';
import { CheckSquare, Square } from 'lucide-react-native';
import DecisionBar from '../../components/common/DecisionBar';
import { ApplicationList, TripContact } from '../../components/exit/RequestSections';
import { useAuth } from '../../hooks/useAuth';
import { Segments } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';
import React, { useRef, useState } from 'react';
import { Image, Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_BASE_URL } from '../../api/api';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { DetailSchedule, RequestCard, Schedule, StudentRequestSummary } from './StudentExitUI';
import { ChevronRight, DoorOpen, LogIn, Route, ScanLine, UserRound } from 'lucide-react-native';
import Dropdown from '../../components/common/Dropdown';
import { useIsFocused } from '@react-navigation/native';
import api from '../../api/api';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import Input from '../../components/common/Input';
import { Text } from '../../components/common/ReferenceDesign';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { usePermissions } from '../../auth/PermissionContext';
import { CardTitle, downloadExitFile, errorMessage, heading, ist, label, Page, spacing, Timeline, Trip, useExitData } from './ExitUI';

const approvalPath='/exit-approvals';
export const loadApprovals=async signal=>(await api.get(approvalPath,{signal})).data;
const movements=async signal=>(await api.get('/exit-movement',{signal})).data;
const strength=async signal=>(await api.get('/mess/exit-strength',{signal})).data.data;

const actionable=item=>item.canDecide??(item.status==='Pending');
export const needsDecision=row=>row.items.some(actionable);
const byDeparture=(a,b)=>a.start-b.start;
const quickEligible=row=>row.items.length>0&&row.items.every(item=>actionable(item)&&!item.file);

export function WardenExitCard({row,refresh,onReview}){
  const assigned=row.items.filter(actionable).map(item=>item.title);
  const soon=assigned.length>0 && row.start>Date.now() && row.start-Date.now()<86400000;
  return <WardenRequestCard reference={'EX-'+row.id} status={assigned.length?'Awaiting you':row.status} domain="exit"
    name={row.name} meta={[row.roll,row.room&&'Room '+row.room].filter(Boolean).join(' · ')}
    title={row.trip.destination} summary={[row.trip.purpose,assigned.length?'Needs your decision: '+assigned.join(', '):null].filter(Boolean).join(' · ')}
    trip={row.trip}
    facts={row.campus?[{label:'Campus',value:campusLabel(row.campus)}]:[]}
    attention={soon?'Departs within 24 hours':null} attachments={row.items.filter(item=>item.file).length}
    onReview={onReview} reviewLabel={assigned.length?'Review':'View details'}
    action={quickEligible(row)?<QuickApprove row={row} refresh={refresh}/>:null}/>;
}

export function QuickApprove({row,refresh}) {
  const [busy,setBusy]=useState(false);
  const {user}=useAuth();
  const permissionScreen=user?.role==='tutor'?'tutor-portal':'exit-approvals';
  if (!quickEligible(row))return null;
  return <Button style={{flexGrow:1,flexBasis:110,paddingHorizontal:8}} permissionScreen={permissionScreen} permissionAction="approve" loading={busy} accessibilityLabel={'Approve request for '+row.name} onPress={async()=>{
    if(busy)return;
    setBusy(true);
    try {
      await api.post(approvalPath+'/'+row.id+'/decision',{action:'Approved',selected:row.items.map(item=>item.title),note:'',revision:row.revision});
      showNotice('Request approved');
    } catch(error) {showNotice('Could not approve',errorMessage(error));}
    finally {await refresh();setBusy(false);}
  }}>Approve</Button>;
}

export function ExitApprovalsList({navigation,initialStudentId,warden=false}){
  const state=useExitData(loadApprovals);
  const [query,search]=useState('');
  const [chosen,setFilter]=useState('');
  const filter=chosen||(['Parent','Principal'].includes(state.data?.role)?'all':'mine');
  const parent=state.data?.role==='Parent';
  const child=initialStudentId?String(initialStudentId):'';
  const campusFilters=['Principal','Associate Warden','Warden'].includes(state.data?.role)?
    [['late','Overdue'],['gps','GPS verified']]:[];
  const rows=(state.data?.data||[]).filter(row=>
    (filter==='late'?row.status==='Overdue':filter==='gps'?row.campus?.expiresAt>Date.now():filter==='all'||needsDecision(row))&&(!child||String(row.studentId)===child)&&
    [row.name,row.roll,'EX-'+row.id,row.hostel,row.trip.destination].join(' ').toLowerCase().includes(query.trim().toLowerCase())).sort(byDeparture);
  if(warden||state.data?.role==='Warden'){
    const queue=rows.filter(needsDecision).map(r=>r.id);
    const count=(state.data?.data||[]).filter(needsDecision).length;
    return <RequestQueue data={rows} loading={state.loading} error={state.error} onRefresh={state.refresh}
      filters={[['mine','Awaiting you · '+count],['all','All'],...campusFilters]} value={filter} onChange={setFilter}
      searchLabel="Search student, roll no. or destination" query={query} onSearch={search}
      emptyTitle={filter==='mine'?'No exits awaiting you':'No exit requests'}
      emptyBody={filter==='mine'?'Select All to see previous decisions and other approval stages.':undefined}
      renderItem={({item})=><WardenExitCard row={item} refresh={state.refresh}
        onReview={()=>navigation.navigate('ExitApprovalDetail',{id:item.id,queue})}/>}/>;
  }
  const waiting=(state.data?.data||[]).filter(needsDecision).length;
  return <Page {...state}>
    <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
      <Text accessibilityRole="header" style={[heading,{flex:1}]}>{parent?'Your child’s requests':'Exit requests'}</Text>
      {!parent&&waiting>0&&<Text style={{fontSize:12,fontWeight:'700',color:colors.warning,backgroundColor:colors.warningSoft,
        borderRadius:999,paddingHorizontal:10,paddingVertical:5,overflow:'hidden'}}>{waiting} awaiting you</Text>}
    </View>
    {!parent&&<>
      <Segments items={[['mine','Awaiting you'],['all','All'],...campusFilters]} value={filter} onChange={setFilter}/>
      <SearchField accessibilityLabel="Search requests" placeholder="Search name, roll no. or destination" value={query} onChangeText={search}/>
    </>}
    {!state.loading&&!state.error&&!rows.length&&<Card style={{alignItems:'center',gap:8,paddingVertical:32,paddingHorizontal:16}}>
      <Route size={32} color={colors.primary}/>
      <Text style={heading}>{query.trim()?'No matching requests':filter==='mine'?'Nothing awaiting you':'No exit requests yet'}</Text>
      <Text style={{textAlign:'center',color:colors.mutedText,lineHeight:20}}>{query.trim()?'Try a different name, roll number or destination.':
        filter==='mine'?'Select All to see earlier requests and decisions.':'Trip requests will appear here once submitted.'}</Text>
    </Card>}
    {rows.map(row=>{
      const soon=needsDecision(row)&&row.start>Date.now()&&row.start-Date.now()<86400000;
      return <View key={row.id} style={{gap:8}}>
        {soon&&<Text style={{alignSelf:'flex-start',fontSize:12,fontWeight:'700',color:colors.warning,backgroundColor:colors.warningSoft,
          borderRadius:999,paddingHorizontal:10,paddingVertical:4,overflow:'hidden'}}>Departs within 24 hours</Text>}
        <RequestCard row={row} review={needsDecision(row)}
          onPress={()=>navigation.navigate('ExitApprovalDetail',{id:row.id,queue:rows.filter(needsDecision).map(r=>r.id)})}/>
        {!parent&&<QuickApprove row={row} refresh={state.refresh}/>}
      </View>;
    })}
  </Page>;
}

export function ExitApprovalDetail({route,navigation}){
  const state=useExitData(loadApprovals);
  const [selected,setSelected]=useState(null);
  const [choosing,toggle]=useState(false);
  const [decisionError,setDecisionError]=useState('');
  const [saved,setSaved]=useState(false);
  const [busy,setBusy]=useState(false);
  const row=state.data?.data.find(entry=>entry.id===Number(route.params?.id));
  const eligible=row?.items.filter(actionable).map(item=>item.title)||[];
  const targets=(selected??eligible).filter(item=>eligible.includes(item));
  const queue=route.params?.queue||[];
  const remaining=(state.data?.data||[]).filter(r=>queue.includes(r.id)&&r.id!==row?.id&&needsDecision(r)).sort(byDeparture);
  async function decide(action,remarks){
    setDecisionError('');
    setBusy(true);
    try{
      await api.post(approvalPath+'/'+row.id+'/decision',{selected:targets,action,note:remarks,revision:row.revision});
      setSelected(null);toggle(false);setSaved(true);
      await state.refresh();showNotice('Decision saved');return true;
    }catch(error){setDecisionError(errorMessage(error));showNotice('Could not save decision',errorMessage(error));await state.refresh();}
    finally{setBusy(false);}
  }
  const warden=state.data?.role==='Warden';
  return <Page {...state} footer={(targets.length>0||saved)? <>
    {saved&&!remaining.length&&!targets.length&&<Button variant="secondary" onPress={()=>navigation.goBack()}>{warden?'Back to requests':'Done'}</Button>}
    {saved&&!!remaining.length&&<Button variant={targets.length?'secondary':'primary'} onPress={()=>navigation.replace('ExitApprovalDetail',{id:remaining[0].id,queue})}>
      {'Next: '+remaining[0].name+' ('+remaining.length+' left)'}</Button>}
    {!!targets.length&&<DecisionBar context={[row.name,...targets].join(' · ')} error={decisionError} permissionScreen={state.data.role==="Parent"?"parent-portal":state.data.role==="Tutor"?"tutor-portal":"exit-approvals"} busy={busy||state.loading} parent={state.data.role==='Parent'} onDecision={decide}/>}
  </>:null}>
    {state.data&&!row&&<Text>This request is unavailable.</Text>}
    {row&&<>
      <StudentRequestSummary student row={row} status={eligible.length?'Awaiting you':row.status}/>
      <DetailSchedule trip={row.trip}/>
      <TripContact trip={row.trip}/>
      {!!row.tutorMail&&<Card>
        <Text style={heading}>Tutor email · Checkout</Text>
        <Text>{row.tutorMail.label}</Text>
        {row.tutorMail.canResend&&<Button variant="secondary" permissionScreen="exit-approvals" permissionAction="approve" loading={busy} onPress={async()=>{
          if(busy)return;
          setBusy(true);
          try{await api.post(approvalPath+'/'+row.id+'/resend-tutor');showNotice('New tutor email queued');}
          catch(error){showNotice('Could not resend',errorMessage(error));}
          finally{await state.refresh();setBusy(false);}
        }}>Resend tutor email</Button>}
      </Card>}
      <ApplicationList 
        note={warden&&eligible.length>1?(targets.length?'Your decision applies to '+targets.length+' of '+eligible.length+'. Untick any to decide later.':'Tick at least one application to decide.'):null}
        items={row.items.map(item=>{
          const pickable=eligible.length>1&&actionable(item);
          const picked=targets.includes(item.title);
          const pick=()=>setSelected(picked?targets.filter(t=>t!==item.title):[...targets,item.title]);
          return {key:item.title,name:item.title,status:actionable(item)?'Awaiting you':item.status,
            detail:item.nextStage?.length?'Next · '+item.nextStage.join(' + '):!actionable(item)&&item.status==='Pending'&&item.approvers?'Awaiting '+item.approvers:null,
            feedback:item.feedback,
            leading:warden&&pickable?<Touchable accessibilityRole="checkbox" accessibilityState={{checked:picked}}
              accessibilityLabel={'Include '+item.title} onPress={pick} hitSlop={10}
              style={{minWidth:32,minHeight:40,alignItems:'center',justifyContent:'center'}}>
              {picked?<CheckSquare size={22} color={colors.primary}/>:<Square size={22} color={colors.mutedText}/>}</Touchable>:null,
            children:<>
              {!warden&&choosing&&eligible.includes(item.title)&&<Button disabled={busy} variant={picked?'primary':'secondary'}
                accessibilityLabel={'Select '+item.title} onPress={pick}>{picked?'Selected':'Select'}</Button>}
              {item.file&&<Button variant="secondary" onPress={()=>downloadExitFile(approvalPath+'/'+row.id+'/document?item='+encodeURIComponent(item.title),item.file)
                .catch(error=>showNotice('Attachment unavailable',errorMessage(error)))}>Open attachment · {item.file}</Button>}
            </>};
        })}>
        {!warden&&!!eligible.length&&<Button variant="secondary" disabled={busy} onPress={()=>toggle(!choosing)}>{choosing?'Done choosing':'Choose applications'}</Button>}
      </ApplicationList>
      <Timeline compact={warden} events={row.events}/>
    </>}
  </Page>;
}

const notice=(color,fill)=>({color,backgroundColor:fill,borderRadius:12,padding:12,fontSize:14,lineHeight:20,fontWeight:'600'});
const checkpoints={checkout:'Hostel checkout',campusExit:'Campus exit',campusReturn:'Campus return',checkin:'Hostel check-in'};
function StudentIdentity({person}){
  const [failed,setFailed]=useState(false);
  const photo=person.photo;
  const uri=photo?.startsWith('/')?API_BASE_URL.replace(/\/api\/?$/,'')+photo:photo;
  const facts=[['Roll no.',person.roll],['Department',person.dept],['Room',person.room]].filter(([,value])=>value&&value!=='—');
  return <Card style={{padding:16,gap:14}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:14}}>
      {uri&&!failed?<Image source={{uri}} onError={()=>setFailed(true)} accessibilityLabel={'Photo of '+(person.student||'student')}
        style={{width:84,height:100,borderRadius:12,backgroundColor:colors.surface}}/>:
        <View accessibilityLabel="No photo on file" style={{width:84,height:100,borderRadius:12,backgroundColor:colors.surface,alignItems:'center',justifyContent:'center',gap:4}}>
          <UserRound size={30} color={colors.mutedText}/><Text style={{fontSize:11,color:colors.mutedText}}>No photo</Text>
        </View>}
      <View style={{flex:1,minWidth:0,gap:4}}>
        <Text style={{fontSize:12,color:colors.mutedText}}>Check this matches the student</Text>
        <Text accessibilityRole="header" style={{fontSize:20,lineHeight:26,fontWeight:'700',color:colors.text}}>{person.student||'Student'}</Text>
      </View>
    </View>
    {!!facts.length&&<View style={{flexDirection:'row',gap:8}}>
      {facts.map(([name,value])=><View key={name} style={{flex:1,minWidth:0,gap:2,backgroundColor:colors.surface,borderRadius:10,padding:10}}>
        <Text style={{fontSize:12,color:colors.mutedText}}>{name}</Text>
        <Text selectable numberOfLines={2} style={{fontSize:14,fontWeight:'600',color:colors.text}}>{value}</Text>
      </View>)}
    </View>}
  </Card>;
}

const when=value=>value?new Date(value+(String(value).length<=16?'+05:30':'')).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',
  day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}):'—';
const initialsOf=name=>String(name||'').trim().split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase()||'?';

function ScanTile({icon:Icon,title,detail,tone,onPress,disabled}){
  return <Touchable accessibilityRole="button" accessibilityLabel={title+'. '+detail} disabled={disabled} onPress={onPress}
    style={{flex:1,minHeight:112,borderRadius:16,padding:14,gap:8,justifyContent:'space-between',backgroundColor:tone,opacity:disabled?0.6:1}}>
    <View style={{width:40,height:40,borderRadius:12,backgroundColor:colors.withOpacity(colors.card,0.2),alignItems:'center',justifyContent:'center'}}>
      <Icon size={22} color={colors.card}/>
    </View>
    <View style={{gap:2}}>
      <Text style={{fontSize:16,lineHeight:21,fontWeight:'700',color:colors.card}}>{title}</Text>
      <Text style={{fontSize:12,lineHeight:16,color:colors.card}}>{detail}</Text>
    </View>
  </Touchable>;
}

function MovementRow({row,onPress,disabled}){
  return <Touchable accessibilityRole="button" disabled={disabled} onPress={onPress}
    accessibilityLabel={`${row.student||'Student'}, ${row.status}. Leaves ${when(row.depart)}, returns ${when(row.returnAt)}. Review trip`}
    style={{flexDirection:'row',alignItems:'center',gap:12,padding:14,borderRadius:14,borderWidth:1,borderColor:row.needsReview?colors.warning:colors.border,backgroundColor:colors.card}}>
    <View style={{width:40,height:40,borderRadius:20,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'}}>
      <Text style={{fontSize:14,fontWeight:'700',color:colors.primary}}>{initialsOf(row.student)}</Text>
    </View>
    <View style={{flex:1,minWidth:0,gap:3}}>
      <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
        <Text numberOfLines={1} style={{flex:1,fontSize:15,fontWeight:'700',color:colors.text}}>{row.student||'EX-'+row.id}</Text>
        <StatusPill compact status={row.status}/>
      </View>
      <Text numberOfLines={1} style={{fontSize:13,color:colors.mutedText}}>{[row.roll,'EX-'+row.id].filter(Boolean).join(' · ')}</Text>
      {!!row.campus&&<Text>{campusLabel(row.campus)}</Text>}
      <Text numberOfLines={1} style={{fontSize:13,color:colors.text}}>{when(row.depart)}  →  {when(row.returnAt)}</Text>
    </View>
    <ChevronRight size={18} color={colors.mutedText}/>
  </Touchable>;
}

export function ExitMovementScreen({queueOnly=false}){
  const state=useExitData(movements);
  const {can}=usePermissions();
  const warden=state.data?.role==='warden';
  const mayConfirm=warden?can('outpass-approvals','approve'):can('gate-scan','create');
  const canCheckIn=mayConfirm&&(warden||state.data?.hostelSecurity);
  const [lastMode,setLastMode]=useState('review');
  const [receipt,setReceipt]=useState(null);
  const [code,setCode]=useState('');
  const [trip,setTrip]=useState(null);
  const [scanning,scan]=useState('');
  const [rejecting,setRejecting]=useState(false);
  const [reason,setReason]=useState('');
  const [permission,requestPermission]=useCameraPermissions();
  const focused=useIsFocused();
  const [busy,setBusy]=useState(false);
  const [filter,setFilter]=useState('active');
  const scanInProgress=useRef(false);
  const historyStatuses=['Completed','Checkout expired','Rejected','Campus return recorded','Campus pass expired','Campus pass closed'];
  const rows=(state.data?.data||[]).filter(row=>filter==='all'||(filter==='history'?
    historyStatuses.includes(row.status):!historyStatuses.includes(row.status)));
  async function lookup(value){
    scan('');setReceipt(null);setBusy(true);setRejecting(false);setReason('');
    try{
      const {data}=await api.post('/exit-movement/lookup',{code:value});
      setTrip(data.data);setCode(value);
    }catch(error){setTrip(null);setReceipt({failed:true,title:'Trip unavailable',note:errorMessage(error)});}
    finally{setBusy(false);}
  }
  async function onScan({data}){
    if(scanInProgress.current)return;
    scanInProgress.current=true;
    try{
      if(scanning==='checkin')await verify('checkin',data);
      else if(data.trim().startsWith(warden?'HX1.':'GX1.')||(state.data?.hostelSecurity&&data.trim().startsWith('HX1.')))await lookup(data);
      else {
        scan('');
        setReceipt({failed:true,title:warden?'Scan the hostel QR':'Scan the college gate pass QR'});
      }
    }
    finally{scanInProgress.current=false;}
  }
  async function verify(checkpoint,value=code,decision){
    scan('');
    setBusy(true);
    try{
      const {data}=await api.post('/exit-movement/verify',{code:value,checkpoint,decision,note:reason,gateDecision:trip?.gateDecision,revision:trip?.revision});
      const receipt=data.data;
      setReceipt({...receipt,title:receipt.rejected?'Checkout rejected':receipt.duplicate?'Movement already recorded':checkpoints[checkpoint]+' verified',
        note:receipt.event?.note||ist(receipt.event?.at)});
      setTrip(null);setRejecting(false);setReason('');setCode('');
      await state.refresh();
    }catch(error){if(error.response?.status===409&&trip?.gateDecision)await lookup(value);setReceipt({failed:true,title:'Could not verify movement',note:errorMessage(error)});}
    finally{setBusy(false);}
  }
  async function openScanner(mode){
    if(scanning===mode){scan('');return;}
    const granted=permission?.granted||(await requestPermission()).granted;
    if(granted){setLastMode(mode);scan(mode);}else showNotice('Camera permission is required to scan a QR');
  }
  function reset() {setTrip(null);setReceipt(null);setReason('');setRejecting(false);setCode('');}
  if(receipt||trip||scanning)return <Modal visible onRequestClose={()=>{if(!busy){scan('');reset();}}}>
    <SafeAreaView style={{flex:1,backgroundColor:colors.background}}>
      {scanning?<View style={{flex:1,gap:12,padding:12}}>
        <Text style={heading}>{scanning==='checkin'?'Scan check-in QR':warden?'Scan checkout QR':'Scan gate pass QR'}</Text>
        {focused&&permission?.granted&&<CameraView style={{flex:1}} barcodeScannerSettings={{barcodeTypes:['qr']}} onBarcodeScanned={busy?undefined:onScan}/>}
        <Button variant="ghost" onPress={()=>scan('')}>Close camera</Button>
      </View>:<Page footer={trip&&!receipt?<>
        {rejecting?<>
          <Input accessibilityLabel="Rejection reason" placeholder="Why is this checkout rejected?"
            value={reason} onChangeText={setReason} maxLength={1000} multiline/>
          <View style={{flexDirection:'row',gap:8}}>
            <View style={{flex:1}}><Button variant="secondary" disabled={busy} onPress={()=>{setRejecting(false);setReason('');}}>Back</Button></View>
            <View style={{flex:1}}><Button variant="danger" loading={busy} disabled={!reason.trim()} onPress={()=>verify('checkout',code,'Rejected')}>Reject</Button></View>
          </View>
        </>:<>
          {mayConfirm&&trip.next.map(checkpoint=>{
            const action=checkpoint==='checkout'?(warden?'Approve & check out':'Check out'):'Verify '+checkpoints[checkpoint].toLowerCase();
            return <Button key={checkpoint} loading={busy}
              onPress={()=>AppAlert.alert(action+'?',trip.student+' · EX-'+trip.id,[
                {text:'Cancel',style:'cancel'},{text:action,onPress:()=>verify(checkpoint)},
              ])}>{action}</Button>;
          })}
          <View style={{flexDirection:'row',gap:8}}>
            <View style={{flex:1}}><Button variant="secondary" disabled={busy} onPress={reset}>Close</Button></View>
            {mayConfirm&&trip.reviewCheckout&&<View style={{flex:1}}><Button variant="danger" disabled={busy} onPress={()=>setRejecting(true)}>Reject</Button></View>}
          </View>
        </>}
      </>:<>
        {!queueOnly&&<Button disabled={busy} onPress={()=>{reset();openScanner(lastMode);}}>Scan next</Button>}
        <Button disabled={busy} variant="secondary" onPress={reset}>Done</Button>
      </>}>
        <View style={{padding:20,backgroundColor:receipt?(receipt.failed||receipt.rejected?colors.danger:receipt.duplicate?colors.warning:colors.success):colors.primary}}>
          <Text accessibilityRole="alert" style={{color:colors.card,fontSize:24,fontWeight:'700'}}>{receipt?.title||'Review before verifying'}</Text>
          {!!receipt?.note&&<Text style={{color:colors.card}}>{receipt.note}</Text>}
        </View>
        {(receipt?.student||trip)&&<StudentIdentity person={receipt?.student?receipt:trip}/>}
        {trip&&!receipt&&<>
      {!!trip.blocker&&<Text accessibilityRole="alert" style={notice(colors.danger,colors.dangerSoft)}>{trip.blocker}</Text>}
      {trip.clock&&<Text style={label}>Campus exit {trip.clock.exit.mode} · Return {trip.clock.entry.mode}</Text>}
      {trip.requiresQr&&<Text style={notice(colors.warning,colors.warningSoft)}>Scan the student's QR for this checkpoint to record the movement.</Text>}
      <StudentRequestSummary row={{id:trip.id,campus:trip.campus,trip:trip.trip,status:trip.status,name:trip.student}}/>
      <DetailSchedule trip={trip.trip}/>
      <TripContact trip={trip.trip}/>
      {!!trip.items?.length&&<ApplicationList items={trip.items.map(item=>({key:item.name,name:item.name,status:item.status,
        detail:item.status==='Pending'&&item.current?.length?'Awaiting '+item.current.join(' and '):null}))}/>}
      <Timeline events={trip.history}/>
    </>}
      </Page>}
    </SafeAreaView>
  </Modal>;
  const counts={active:0,history:0,all:(state.data?.data||[]).length};
  for(const row of state.data?.data||[])counts[historyStatuses.includes(row.status)?'history':'active']++;
  const out=(state.data?.data||[]).filter(row=>/outside|overdue/i.test(row.status)).length;
  return <Page {...state}>
    {!queueOnly&&<>
      <View style={{gap:4}}>
        {state.data?.gates?.map(g=><Text key={g.hostelId} accessibilityLiveRegion="polite" style={label}>
          {state.data.hostels.find(h=>h.id===g.hostelId)?.name} · Exit {g.exit.mode} · Return {g.entry.mode}
          {g.nextTransition?' · Changes '+ist(g.nextTransition)+' IST':''}</Text>)}
        <Text style={{fontSize:13,color:colors.mutedText}}>{state.data?.hostels.map(hostel=>hostel.name).join(' · ')||'Assigned hostels'}</Text>
        <View style={{flexDirection:'row',gap:8}}>
          {warden&&state.data?.currentCount!=null&&<View style={stat}><Text style={statValue}>{state.data.currentCount}</Text><Text style={statLabel}>In hostel</Text></View>}
          <View style={stat}><Text style={[statValue,out&&{color:colors.warning}]}>{out}</Text><Text style={statLabel}>Out now</Text></View>
          <View style={stat}><Text style={statValue}>{counts.active}</Text><Text style={statLabel}>Active trips</Text></View>
        </View>
      </View>
      {mayConfirm&&<View style={{flexDirection:'row',gap:10}}>
        <ScanTile icon={ScanLine} tone={colors.primary} disabled={busy} onPress={()=>openScanner('review')}
          title={warden?'Scan checkout':'Scan gate pass'} detail={warden?'Student leaving the hostel':'Student leaving campus'}/>
        {canCheckIn&&<ScanTile icon={LogIn} tone={colors.success} disabled={busy} onPress={()=>openScanner('checkin')}
          title="Scan check-in" detail="Student returning"/>}
      </View>}
      <Card style={{padding:14,gap:10}}>
        <Text style={{fontSize:14,fontWeight:'700',color:colors.text}}>No QR? Look up by request ID</Text>
        <View style={{flexDirection:'row',gap:8,alignItems:'center'}}>
          <View style={{flex:1}}><Input accessibilityLabel="Request ID or trip code" value={code} autoCapitalize="none" placeholder="EX-1042"
            onChangeText={value=>{setTrip(null);setCode(value);}} onSubmitEditing={()=>code.trim()&&lookup(code.trim().replace(/^EX-/i,''))}/></View>
          <Button loading={busy} disabled={!code.trim()} onPress={()=>lookup(code.trim().replace(/^EX-/i,''))}>Find</Button>
        </View>
        {canCheckIn&&code.trim().startsWith('HX1.')&&<Button variant="secondary" disabled={busy} onPress={()=>verify('checkin')}>Check in this QR</Button>}
      </Card>
    </>}
    <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:queueOnly?0:4}}>
      <Text accessibilityRole="header" style={{fontSize:17,fontWeight:'700',color:colors.text}}>Trips</Text>
    </View>
    <Segments value={filter} onChange={setFilter}
      items={[['active','Active · '+counts.active],['history','History · '+counts.history],['all','All']]}/>
    {!rows.length&&!state.loading&&<Card style={{alignItems:'center',gap:6,paddingVertical:28}}>
      <DoorOpen size={28} color={colors.primary}/>
      <Text style={{fontSize:15,fontWeight:'700',color:colors.text}}>{filter==='history'?'No past trips':'No active trips'}</Text>
      <Text style={{fontSize:13,color:colors.mutedText,textAlign:'center'}}>Approved trips waiting for checkout or return appear here.</Text>
    </Card>}
    {rows.map(row=><MovementRow key={row.id} row={row} disabled={busy} onPress={()=>lookup(String(row.id))}/>)}
  </Page>;
}

const stat={flex:1,backgroundColor:colors.card,borderRadius:14,borderWidth:1,borderColor:colors.border,padding:12,gap:2};
const statValue={fontSize:22,lineHeight:28,fontWeight:'700',color:colors.text};
const statLabel={fontSize:12,color:colors.mutedText};

export function ExitStrengthScreen(){
  const state=useExitData(strength);
  const data=state.data;
  const keys=[['enrolled','Enrolled'],['inside','Currently in hostel'],['outside','Outside'],
    ['unverified','No movement recorded'],['returning','Returning today']];
  return <Page {...state}>{data&&<>
    <Text>{data.inventory||'Assigned inventory'} · Updated {ist(data.at)} IST</Text>
    {[{name:'Total',...data.totals},...data.hostels].map(row=><Card key={row.name} style={spacing}>
      <Text style={heading}>{row.name}</Text>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:10}}>
        {keys.map(([key,name])=><View key={key} style={{width:'47%',backgroundColor:colors.primarySoft,padding:12,borderRadius:14}}>
          <Text style={heading}>{row[key]}</Text><Text>{name}</Text>
        </View>)}
      </View>
    </Card>)}
    <Card style={spacing}><Text style={heading}>Meal forecasts</Text>
      {data.meals.map(row=><View key={row.label} style={{flexDirection:'row',gap:8}}>
        <Text style={{flex:1,fontWeight:'600'}}>{row.label}</Text>
        <Text style={{flex:1}}>{row.time} IST</Text>
        <Text style={{flex:1,textAlign:'right'}}>{row.passed?'Passed':row.projected+' expected'}</Text>
      </View>)}
    </Card>
  </>}</Page>;
}
