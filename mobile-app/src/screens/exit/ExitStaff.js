import DecisionBar from '../../components/common/DecisionBar';
import { useAuth } from '../../hooks/useAuth';
import { Segments } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';
import React, { useRef, useState } from 'react';
import { Image, Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_BASE_URL } from '../../api/api';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { DetailSchedule, RequestCard, RequestHeader, Schedule } from './StudentExitUI';
import { ClipboardCheck, DoorOpen } from 'lucide-react-native';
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
export function QuickApprove({row,refresh}) {
  const [busy,setBusy]=useState(false);
  const {user}=useAuth();
  const permissionScreen=user?.role==='tutor'?'tutor-portal':'exit-approvals';
  if (!row.items.length || !row.items.every(item=>actionable(item)&&!item.file))return null;
  return <Button permissionScreen={permissionScreen} permissionAction="approve" loading={busy} accessibilityLabel={'Approve request for '+row.name} onPress={async()=>{
    if(busy)return;
    setBusy(true);
    try {
      await api.post(approvalPath+'/'+row.id+'/decision',{action:'Approved',selected:row.items.map(item=>item.title),note:'',revision:row.revision});
      showNotice('Request approved');
    } catch(error) {showNotice('Could not approve',errorMessage(error));}
    finally {await refresh();setBusy(false);}
  }}>Approve</Button>;
}

export function ExitApprovalsList({navigation,initialStudentId}){
  const state=useExitData(loadApprovals);
  const [query,search]=useState('');
  const [chosen,setFilter]=useState('');
  const filter=chosen||(['Parent','Principal'].includes(state.data?.role)?'all':'mine');
  const parent=state.data?.role==='Parent';
  const child=initialStudentId?String(initialStudentId):'';
  const rows=(state.data?.data||[]).filter(row=>
    (filter==='all'||needsDecision(row))&&(!child||String(row.studentId)===child)&&
    [row.name,row.roll,'EX-'+row.id,row.hostel].join(' ').toLowerCase().includes(query.trim().toLowerCase())).sort(byDeparture);
  return <Page {...state}>
    <Text style={heading}>{parent?'Your child’s requests':filter==='mine'?'Awaiting you':'All requests'} · {rows.length}</Text>
    {!parent&&<>
      <Segments items={[['mine','Awaiting me'],['all','All']]} value={filter} onChange={setFilter}/>
      <Input accessibilityLabel="Search requests" placeholder="Search name, roll number or request" value={query} onChangeText={search}/>
    </>}
    {!state.loading&&!state.error&&!rows.length&&<Text>No matching requests.</Text>}
    {rows.map(row=><View key={row.id} style={{gap:6}}>
      {needsDecision(row)&&row.start>Date.now()&&row.start-Date.now()<86400000&&<Text style={{color:colors.warning}}>Departing within 24 hours</Text>}
      <RequestCard row={row} review={needsDecision(row)}
      onPress={()=>navigation.navigate('ExitApprovalDetail',{id:row.id,queue:rows.filter(needsDecision).map(r=>r.id)})}/>
      {!parent&&<QuickApprove row={row} refresh={state.refresh}/>}
    </View>)}
  </Page>;
}

export function ExitApprovalDetail({route,navigation}){
  const state=useExitData(loadApprovals);
  const [selected,setSelected]=useState(null);
  const [choosing,toggle]=useState(false);
  const [saved,setSaved]=useState(false);
  const [busy,setBusy]=useState(false);
  const row=state.data?.data.find(entry=>entry.id===Number(route.params?.id));
  const eligible=row?.items.filter(actionable).map(item=>item.title)||[];
  const targets=(selected??eligible).filter(item=>eligible.includes(item));
  const queue=route.params?.queue||[];
  const remaining=(state.data?.data||[]).filter(r=>queue.includes(r.id)&&r.id!==row?.id&&needsDecision(r)).sort(byDeparture);
  async function decide(action,remarks){
    setBusy(true);
    try{
      await api.post(approvalPath+'/'+row.id+'/decision',{selected:targets,action,note:remarks,revision:row.revision});
      setSelected(null);toggle(false);setSaved(true);
      await state.refresh();showNotice('Decision saved');return true;
    }catch(error){showNotice('Could not save decision',errorMessage(error));await state.refresh();}
    finally{setBusy(false);}
  }
  return <Page {...state} footer={<>
    {saved&&!!remaining.length&&<Button variant="secondary" onPress={()=>navigation.replace('ExitApprovalDetail',{id:remaining[0].id,queue})}>Next request ({remaining.length} left)</Button>}
    {!!targets.length&&<DecisionBar permissionScreen={state.data.role==="Parent"?"parent-portal":state.data.role==="Tutor"?"tutor-portal":"exit-approvals"} busy={busy||state.loading} parent={state.data.role==='Parent'} onDecision={decide}/>}
  </>}>
    {state.data&&!row&&<Text>This request is unavailable.</Text>}
    {row&&<>
      <RequestHeader row={row}/>
      <Trip schedule={DetailSchedule} trip={row.trip} details/>
      <Card style={spacing}><Text style={heading}>Applications</Text>
        {!!eligible.length&&<Button variant="secondary" disabled={busy} onPress={()=>toggle(!choosing)}>Choose applications ({targets.length})</Button>}
        {row.items.map(item=><View key={item.title} style={{gap:7}}>
          <CardTitle title={item.title} icon={ClipboardCheck}
            status={actionable(item)?'Awaiting you':item.status}/>
          {choosing&&eligible.includes(item.title)&&<Button disabled={busy} variant={targets.includes(item.title)?'primary':'secondary'}
            accessibilityLabel={'Select '+item.title} onPress={()=>setSelected(targets.includes(item.title)?
              targets.filter(name=>name!==item.title):[...targets,item.title])}>{targets.includes(item.title)?'Selected':'Select'}</Button>}
          {item.file&&<Button variant="secondary" onPress={()=>downloadExitFile(approvalPath+'/'+row.id+'/document?item='+encodeURIComponent(item.title),item.file)
            .catch(error=>showNotice('Attachment unavailable',errorMessage(error)))}>Open attachment</Button>}
        </View>)}
      </Card>
      <Timeline events={row.events}/>
    </>}
  </Page>;
}

const checkpoints={checkout:'Hostel checkout',campusExit:'Campus exit',campusReturn:'Campus return',checkin:'Hostel check-in'};
function StudentIdentity({person}){
  const [failed,setFailed]=useState(false);
  const photo=person.photo;
  const uri=photo?.startsWith('/')?API_BASE_URL.replace(/\/api\/?$/,'')+photo:photo;
  return <View style={{flexDirection:'row',alignItems:'center',gap:14}}>
    {uri&&!failed?<Image source={{uri}} onError={()=>setFailed(true)} accessibilityLabel="Student photo" style={{width:96,height:112,borderRadius:12}}/>:<Text>Photo unavailable</Text>}
    <View style={{flex:1}}><Text style={heading}>{person.student}</Text><Text>{person.roll}</Text></View>
  </View>;
}

export function ExitMovementScreen({queueOnly=false}){
  const state=useExitData(movements);
  const {can}=usePermissions();
  const warden=state.data?.role==='warden';
  const mayConfirm=warden?can('outpass-approvals','approve'):can('gate-scan','create');
  const canCheckIn=mayConfirm&&(warden||state.data?.hostelSecurity);
  const [lastMode,setLastMode]=useState('review');
  const [receipt,setReceipt]=useState(null);
  const [manual,setManual]=useState(false);
  const [queue,showQueue]=useState(queueOnly);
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
      else if(data.trim().startsWith(warden?'HX1.':'GX1.'))await lookup(data);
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
      const {data}=await api.post('/exit-movement/verify',{code:value,checkpoint,decision,note:reason,revision:trip?.revision});
      const receipt=data.data;
      setReceipt({...receipt,title:receipt.rejected?'Checkout rejected':receipt.duplicate?'Movement already recorded':checkpoints[checkpoint]+' verified',
        note:receipt.event?.note||ist(receipt.event?.at)});
      setTrip(null);setRejecting(false);setReason('');setCode('');
      await state.refresh();
    }catch(error){setReceipt({failed:true,title:'Could not verify movement',note:errorMessage(error)});}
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
        <Text style={heading}>{scanning==='checkin'?'Hostel check-in':warden?'Hostel checkout':'College gate'}</Text>
        {focused&&permission?.granted&&<CameraView style={{flex:1}} barcodeScannerSettings={{barcodeTypes:['qr']}} onBarcodeScanned={busy?undefined:onScan}/>}
        <Button onPress={()=>{scan('');setManual(true);showQueue(false);}}>Enter code manually</Button>
        <Button variant="ghost" onPress={()=>scan('')}>Close camera</Button>
      </View>:<Page footer={<>
        {!queueOnly&&<Button disabled={busy} onPress={()=>{reset();openScanner(lastMode);}}>Scan next</Button>}
        <Button disabled={busy} variant="secondary" onPress={reset}>Back to {queue?'queue':'console'}</Button>
      </>}>
        <View style={{padding:20,backgroundColor:receipt?(receipt.failed||receipt.rejected?colors.danger:receipt.duplicate?colors.warning:colors.success):colors.primary}}>
          <Text accessibilityRole="alert" style={{color:colors.card,fontSize:24,fontWeight:'700'}}>{receipt?.title||'Review before verifying'}</Text>
          {!!receipt?.note&&<Text style={{color:colors.card}}>{receipt.note}</Text>}
        </View>
        {(receipt?.student||trip)&&<StudentIdentity person={receipt?.student?receipt:trip}/>}
        {trip&&!receipt&&<>
      <Text style={heading}>EX-{trip.id}</Text><Text>{[trip.roll,trip.dept,trip.room].filter(Boolean).join(' · ')}</Text>
      <Trip schedule={DetailSchedule} trip={trip.trip} details/>
      {trip.items?.map(item=><Text key={item.name}>{item.name} · {item.status}{item.status==='Pending'&&item.current?.length?
        ' · Awaiting '+item.current.join(' and '):''}</Text>)}
      <Timeline events={trip.history}/>
      {trip.requiresQr&&<Text>Scan the QR for this checkpoint to record movement.</Text>}
      {trip.blocker&&<Text>{trip.blocker}</Text>}
      {mayConfirm&&trip.next.map(checkpoint=>{
        const action=checkpoint==='checkout'?(warden?'Approve & Check Out':'Check Out'):'Verify '+checkpoints[checkpoint];
        return <Button key={checkpoint} loading={busy}
          onPress={()=>AppAlert.alert(action+'?',trip.student+' · EX-'+trip.id,[
            {text:'Cancel',style:'cancel'},{text:action,onPress:()=>verify(checkpoint)},
          ])}>{action}</Button>;
      })}
      {mayConfirm&&trip.reviewCheckout&&<Button variant="danger" disabled={busy}
        onPress={()=>setRejecting(!rejecting)}>{rejecting?'Cancel rejection':'Reject checkout'}</Button>}
      {rejecting&&<Card style={spacing}>
        <Input accessibilityLabel="Rejection reason" placeholder="Reason for rejecting checkout"
          value={reason} onChangeText={setReason} maxLength={1000} multiline/>
        <Button variant="danger" loading={busy} disabled={!reason.trim()}
          onPress={()=>verify('checkout',code,'Rejected')}>Confirm rejection</Button>
      </Card>}
    </>}
      </Page>}
    </SafeAreaView>
  </Modal>;
  return <Page {...state}>
    {!queueOnly&&<Segments items={[['scan','Scan'],['queue','Movement queue']]} value={queue?'queue':'scan'} onChange={v=>showQueue(v==='queue')}/>}
    <Text>{state.data?.hostels.map(hostel=>hostel.name).join(' · ')||'Assigned hostels'}</Text>
    {warden&&<Text>{state.data.currentCount} students currently in hostel</Text>}
    {!queue&&<Card style={spacing}>
      <Button variant="ghost" onPress={()=>setManual(!manual)}>Enter code manually</Button>
      {manual&&<>
      <Input accessibilityLabel="Trip QR or request ID" value={code} onChangeText={value=>{setTrip(null);setCode(value);}} autoCapitalize="none" placeholder="EX-1042 or trip QR"/>
      <Button loading={busy} disabled={!code.trim()} onPress={()=>lookup(code)}>Look up trip</Button></>}
      <Button variant="secondary" disabled={busy} onPress={()=>openScanner('review')}>
        {scanning==='review'?'Close camera':warden?'Scan hostel checkout':'Scan college gate pass'}
      </Button>
      {canCheckIn&&<Button variant="secondary" disabled={busy} onPress={()=>openScanner('checkin')}>
        {scanning==='checkin'?'Close check-in camera':'Scan hostel check-in'}
      </Button>}
      {canCheckIn&&code.trim().startsWith('HX1.')&&<Button variant="secondary" disabled={busy}
        onPress={()=>verify('checkin')}>Check in entered QR</Button>}
    </Card>}
    {queue&&<>
    <Segments value={filter} onChange={setFilter} items={[['active','Active'],['history','History'],['all','All']]}/>
    {!rows.length&&!state.loading&&<Text>No trips in this queue.</Text>}
    {rows.map(row=><Card key={row.id} style={spacing}>
      <CardTitle title={row.student||'EX-'+row.id} detail={[row.roll,'EX-'+row.id].filter(Boolean).join(' · ')} status={row.status} icon={DoorOpen}/>
      <Schedule trip={row}/>
      <Button variant="secondary" disabled={busy} onPress={()=>lookup(String(row.id))}>Review trip</Button>
    </Card>)}</>}
  </Page>;
}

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
