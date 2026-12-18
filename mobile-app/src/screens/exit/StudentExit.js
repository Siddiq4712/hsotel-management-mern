import { startCampus, reconcileCampus } from '../../services/campusMonitor';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import * as Brightness from 'expo-brightness';
import { useFocusEffect } from '@react-navigation/native';
import { Modal, AppState } from 'react-native';
import { Segments } from '../../components/common/ReferenceDesign';
import Touchable from '../../components/common/Touchable';
import { dateError } from '../../utils/exitDates';
import colors from '../../theme/colors';
import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { DetailSchedule, Progress, RequestList, Schedule, StudentRequestSummary, TripFields, styles } from './StudentExitUI';
import Svg, { Path, Rect } from 'react-native-svg';
import qrcode from 'qrcode-generator';
import { DoorOpen, Route, Utensils } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import api from '../../api/api';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import { Text } from '../../components/common/ReferenceDesign';
import { usePermissions } from '../../auth/PermissionContext';
import { useAuth } from '../../hooks/useAuth';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { ApplicationList, TripContact } from '../../components/exit/RequestSections';
import { CardTitle, errorMessage, heading, label, Page, rowLayout, spacing, Timeline, Trip, useExitData } from './ExitUI';

const path='/student/exit-requests';
const load=async signal=>{
  const data=(await api.get(path,{signal})).data.data;
  if(!signal?.aborted)await reconcileCampus(data.requests).catch(()=>{});
  return data;
};
const applicationIcons={'Checkout':DoorOpen,'Gate pass':Route,'Mess reduction':Utensils};
const blank={depart:'',returnAt:'',purpose:'',destination:'',reason:'',contact:''};
const parts=trip=>({...trip,depart:trip.depart.replace(' ','T'),returnAt:trip.returnAt.replace(' ','T')});
const validTrip=trip=>Object.values(trip).every(value=>value.trim())&&
  [trip.depart,trip.returnAt].every(value=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value));
const multipart={headers:{'Content-Type':'multipart/form-data'}};
const appendFile=(body,name,file)=>body.append(name,{uri:file.uri,name:file.name,type:file.mimeType||'application/octet-stream'});

async function pickFile(){
  const result=await DocumentPicker.getDocumentAsync({type:['application/pdf','image/png','image/jpeg'],copyToCacheDirectory:true});
  const file=!result.canceled&&result.assets[0];
  if(file?.size>5*1024*1024)throw new Error('Attach a file no larger than 5 MB.');
  return file;
}
function PassCard({row}) {
  const options=[['tripCode','Hostel'],['gatePassCode','College gate']].filter(([key])=>row[key]);
  const gateReady=!!(row.gate&&row.gatePassCode)||row.items.some(item=>item.name==='Gate pass'&&item.status==='Approved');
  const [selected,select]=useState(gateReady && row.gatePassCode && ['Currently outside','Overdue'].includes(row.status)?'gatePassCode':options[0][0]);
  const [full,open]=useState(false);
  const key=row[selected]?selected:options[0][0];
  useEffect(()=>{
    if(!full)return;
    const listener=AppState.addEventListener('change',s=>{if(s!=='active')open(false);});
    let active=true;
    const raised=Brightness.getBrightnessAsync().then(async previous=>{
      if(active){await Brightness.setBrightnessAsync(1);return previous;}
    }).catch(()=>undefined);
    return ()=>{active=false;listener.remove();raised.then(previous=>{
      if(previous!=null)return Brightness.setBrightnessAsync(previous);
    }).catch(()=>{});};
  },[full]);
  return <Card style={styles.center}>
    {options.length>1&&<Segments items={options} value={key} onChange={select}/>}
    <Text style={[label,{textAlign:'center'}]}>{key==='tripCode'?'Show at hostel checkout and check-in':'Show at the college gate'}</Text>
    <Touchable accessibilityRole="button" accessibilityLabel="Enlarge QR" onPress={()=>open(true)}>
      <TripQR value={row[key]}/>
    </Touchable>
    {row.gate&&row.gatePassCode&&<Text accessibilityLiveRegion="polite">Campus exit {row.gate.exit.mode} · Return {row.gate.entry.mode}
      {row.gate.nextTransition?' · Changes '+new Date(row.gate.nextTransition).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':''}</Text>}
    {key==='gatePassCode'&&!gateReady&&<Text>Gate pass approval is pending.</Text>}
    <Text style={styles.muted}>Tap the code to enlarge</Text>
    <Modal visible={full} onRequestClose={()=>open(false)}>
      <View style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.card,gap:24}}>
        <Text style={heading}>{key==='tripCode'?'Hostel':'College gate'} · EX-{row.id}</Text>
        <TripQR value={row[key]} width={280}/>
        <Button onPress={()=>open(false)}>Close</Button>
      </View>
    </Modal>
  </Card>;
}

function TripQR({value,width=210}){
  const {size,path}=useMemo(()=>{
    const qr=qrcode(0,'M');qr.addData(value);qr.make();
    const count=qr.getModuleCount();
    let path='';
    for(let y=0;y<count;y++)for(let x=0;x<count;x++)if(qr.isDark(y,x))path+='M'+(x+4)+' '+(y+4)+'h1v1h-1z';
    return {size:count+8,path};
  },[value]);
  return <Svg width={width} height={width} viewBox={'0 0 '+size+' '+size} accessibilityLabel="Trip verification QR">
    <Rect width={size} height={size} fill="white"/><Path d={path} fill="black"/>
  </Svg>;
}

export function StudentExitList({navigation}) {
  const state=useExitData(load);
  const {can}=usePermissions();
  const {user}=useAuth();
  const [local,setLocal]=useState(null);
  useFocusEffect(React.useCallback(()=>{
    let active=true;
    AsyncStorage.getItem('exit-draft-v1:'+user?.userId).then(value=>{
      if(active)setLocal(JSON.parse(value));
    }).catch(()=>{if(active)setLocal(null);});
    return ()=>{active=false;};
  },[user?.userId]));
  const info=state.data&&{...state.data,draft:can('my-exit-requests','create')?(local||state.data.draft):null};
  return <Page {...state} footer={info?.ready&&!info.draft&&can('my-exit-requests','create')?
    <Button onPress={()=>navigation.navigate('ExitApply')}>Request to leave hostel</Button>:null}>
    {info&&<RequestList info={info} navigation={navigation}/>}
  </Page>;
}

export function StudentExitDetail({route,navigation}){
  const state=useExitData(load);
  const {can}=usePermissions();
  const [busy,setBusy]=useState(false);
  const row=state.data?.requests.find(request=>request.id===Number(route.params?.id));
  async function resubmit(item){
    try{
      const file=await pickFile();
      if(!file)return;
      setBusy(true);
      const form=new FormData();form.append('action','Document resubmitted');form.append('item',item);appendFile(form,item,file);
      await api.post(path+'/'+row.id+'/actions',form,multipart);
      await state.refresh();showNotice('Document resubmitted');
    }catch(error){showNotice('Could not upload document',errorMessage(error));}finally{setBusy(false);}
  }
  function cancel(){
    AppAlert.alert('Cancel EX-'+row.id+'?','This cancels the pending trip and its linked applications.',[
      {text:'Keep request',style:'cancel'},{text:'Cancel request',style:'destructive',onPress:async()=>{
        try{setBusy(true);await api.delete(path+'/'+row.id);navigation.goBack();showNotice('Request cancelled');}
        catch(error){showNotice('Could not cancel',errorMessage(error));}finally{setBusy(false);}
      }},
    ]);
  }
  return <Page {...state}>
    {state.data&&!row&&<Text>This request is unavailable.</Text>}
    {row&&<>
      <StudentRequestSummary row={row}/>
      {row.campus&&can('my-exit-requests','create')&&<Card style={spacing}>
        <Text>After verification, the app checks for campus exits and rechecks GPS every {row.interval} minutes until hostel check-in or exit. Allow background location for automatic checks. Your phone may delay them.</Text>
        <Button loading={busy} onPress={async()=>{
          setBusy(true);
          try{const message=await startCampus(row.id);await state.refresh();showNotice(message);}
          catch(error){showNotice('Campus verification failed',error.response?.data?.message||error.message);}
          finally{setBusy(false);}
        }}>Confirm I’m inside campus</Button>
      </Card>}
      {(row.tripCode||row.gatePassCode)&&!['Completed','Checkout expired','Cancelled','Rejected'].includes(row.status)&&<PassCard row={row}/>}
      <DetailSchedule trip={row.trip}/>
      <TripContact trip={row.trip}/>
      <ApplicationList items={row.items.map(item=>({key:item.name,name:item.name,
        status:row.status==='Cancelled'?'Cancelled':item.status,
        detail:item.status==='Pending'&&row.status!=='Cancelled'?'Awaiting '+item.approvers:null,
        feedback:item.feedback,
        children:item.status==='Correction required'&&can('my-exit-requests','create')?
          <Button variant="secondary" loading={busy} onPress={()=>resubmit(item.name)}>Upload corrected document</Button>:null}))}/>
      <Timeline events={[{action:'Request submitted',at:row.createdAt,actor:'You'},...(row.history||[]),...(row.cancelledAt?[{action:'Cancelled',at:row.cancelledAt,actor:'You'}]:[])]}/>
      {row.status==='Pending'&&can('my-exit-requests','delete')&&<Button variant="ghost" loading={busy} onPress={cancel}>Cancel request</Button>}
    </>}
  </Page>;
}

function ApprovalGuide({trip,hours}){
  const {depart,returnAt,purpose}=parts(trip);
  const valid=!!(depart&&returnAt&&returnAt>depart);
  const [guide,setGuide]=useState(null);
  const [expanded,toggle]=useState(false);
  useEffect(()=>{
    setGuide(null);
    if(!valid)return;
    let active=true;
    const timer=setTimeout(async()=>{
      try{
        const response=await api.post(path+'/preview',{guide:true,depart,returnAt,purpose});
        if(active)setGuide(response.data.data);
      }catch{if(active)setGuide({error:'Preview unavailable. Continue to check the required approvals.'});}
    },300);
    return ()=>{active=false;clearTimeout(timer);};
  },[depart,returnAt,purpose,valid]);
  if(!hours)return null;
  return <Card style={styles.section}>
    <Text style={heading} accessibilityRole="header">Who needs to approve?</Text>
    <View accessibilityLiveRegion="polite" style={{gap:8}}>
      {guide?.error?<Text style={styles.muted}>{guide.error}</Text>:guide?<>
        <Text style={label}>Tutor for checkout · {guide.tutor?'Required':'Not required'}</Text>
        <Text style={styles.muted}>{guide.tutorReason}</Text>
        {!purpose&&<Text style={styles.muted}>Select a purpose to see all approval steps.</Text>}
        {guide.routes.map(route=><View key={route.name} style={styles.line}>
          <Text style={label}>{route.name}{route.optional?' · Optional':''}</Text>
          <Text style={styles.link}>{route.approvers}</Text>
          <Text style={styles.muted}>{route.why}</Text>
        </View>)}
        {guide.linked&&!!purpose&&<Text style={styles.muted}>Gate pass approval follows checkout.</Text>}
      </>:<Text style={styles.muted}>{valid?'Checking approvals…':depart&&returnAt?'Choose a return after departure.':hours.rule}</Text>}
    </View>
    {valid&&<Touchable accessibilityRole="button" accessibilityState={{expanded}} style={{minHeight:44,justifyContent:'center'}} onPress={()=>toggle(!expanded)}>
      <Text style={styles.link}>{expanded?'Hide college hours':'When is tutor approval needed?'}</Text>
    </Touchable>}
    {(!valid||expanded)&&<View style={{gap:6}}>
      {valid&&<Text style={styles.muted}>{hours.rule}</Text>}
      <Text style={label}>Mon–Fri · {hours.weekdays} IST</Text>
      <Text style={label}>Sat · {hours.saturday} IST</Text>
      <Text style={styles.muted}>{hours.exceptions}</Text>
    </View>}
  </Card>;
}

export function StudentExitApply({navigation}){
  const {user}=useAuth();
  const {can}=usePermissions();
  const key='exit-draft-v1:'+user?.userId;
  const state=useExitData(load);
  const [trip,setTrip]=useState(null);
  const [validate,setValidate]=useState(false);
  const [step,setStep]=useState(0);
  const [rulesOpen,setRulesOpen]=useState(false);
  const [evaluation,setEvaluation]=useState(null);
  const [optional,setOptional]=useState([]);
  const [files,setFiles]=useState({});
  const previewRevision=React.useRef(0);
  const [submitted,setSubmitted]=useState(null);
  useUnsavedChangesGuard(!submitted && Object.keys(files).length>0,()=>setFiles({}),
    'Trip details are saved on this device. You will need to attach your files again.');
  useEffect(()=>{
    if(submitted)navigation.replace('ExitStudentDetail',{id:submitted});
  },[submitted,navigation]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(trip||!state.data)return;
    let active=true;
    AsyncStorage.getItem(key).then(value=>{
      let local;
      try{local=JSON.parse(value);}catch{}
      if(active)setTrip({...blank,...(local||state.data.draft)});
    }).catch(()=>{if(active)setTrip({...blank,...state.data.draft});});
    return ()=>{active=false;};
  },[key,trip,state.data]);
  const selected=evaluation?.items.filter(item=>['Required','Automatic'].includes(item.status)||optional.includes(item.name))||[];
  const missing=selected.some(item=>item.document&&!files[item.name]);
  function update(field,value){
    previewRevision.current++;
    const next={...trip,[field]:value};
    setRulesOpen(false);setTrip(next);setEvaluation(null);setOptional([]);setError('');
    AsyncStorage.setItem(key,JSON.stringify(next)).catch(()=>showNotice('Could not save draft on this device'));
  }
  async function proceed(){
    setBusy(true);setError('');
    try{
      if(step===0){
        setValidate(true);
        const issue=dateError(trip.depart)||dateError(trip.returnAt,trip.depart);
        if(issue)throw new Error(issue);
        if(!validTrip(parts(trip)))throw new Error('Complete all trip details and select both dates and times.');
        const revision=++previewRevision.current;
        const result=(await api.post(path+'/preview',parts(trip))).data.data;
        if(revision===previewRevision.current){setEvaluation(result);setStep(1);}
      }else if(step===1)setStep(2);
      else {
        const form=new FormData();form.append('payload',JSON.stringify({trip:parts(trip),version:evaluation.version,optional}));
        for(const item of selected)if(files[item.name])appendFile(form,item.name,files[item.name]);
        const result=(await api.post(path,form,multipart)).data.data;
        await AsyncStorage.removeItem(key).catch(()=>{});
        setSubmitted(result.id);
        showNotice('Request EX-'+result.id+' submitted');
      }
    }catch(error){if(error.response?.status===409)setStep(0);setError(errorMessage(error));}
    finally{setBusy(false);}
  }
  async function save(){
    setBusy(true);
    try{await api.post(path+'/draft',parts(trip));showNotice('Draft saved','Attach files again when you resume.');navigation.goBack();}
    catch(error){setError(errorMessage(error));}finally{setBusy(false);}
  }
  if(!state.data?.ready||!can('my-exit-requests','create'))return <Page {...state}>
    {!!state.data&&<Text>{state.data.message||'New requests are unavailable for this hostel.'}</Text>}
  </Page>;
  if(!trip)return <Page loading/>;
  return <Page key={step} error={error||state.error} footer={<>
    <View style={rowLayout}>
      {step>0&&<Button variant="secondary" disabled={busy} onPress={()=>{setError('');setStep(step-1);}}>Back</Button>}
      <Button style={{flexGrow:1,flexBasis:150}} loading={busy} disabled={step===1&&Boolean(missing||evaluation?.blocked)} onPress={proceed}>
        {step===2?'Submit request':'Continue'}
      </Button>
    </View>

  </>}>
    <Progress step={step}/>
    {step===0&&<TripFields validate={validate} trip={trip} update={update} busy={busy} purposes={state.data.purposes} guide={<ApprovalGuide trip={trip} hours={state.data.collegeGuide}/>}/>}
    {step===0&&<Button variant="ghost" disabled={busy||!!Object.keys(files).length} onPress={save}>Save trip details to my account</Button>}
    {step!==0&&<Trip schedule={Schedule} trip={parts(trip)} details={step===2}/>}
    {step===1&&!!evaluation.gateApproval&&<Text>Expected campus scans · Exit {evaluation.details['Campus exit']} · Return {evaluation.details['Campus return']}.
      {evaluation.gateApproval==='Follow checkout'?' Gate approval follows checkout.':''} Security checks the actual time in IST.</Text>}
    {step===1&&!!evaluation.blocked&&<Text style={styles.warning} accessibilityRole="alert">{evaluation.blocked}</Text>}
    {step>0&&<Card style={styles.section}>
      <View style={styles.between}>
        <Text style={heading}>{step===1?'Applications for this trip':'Included applications'}</Text>
        <Text style={styles.count}>{step===1?selected.length+' of '+evaluation.items.length+' included':selected.length}</Text>
      </View>
      {(step===1?evaluation.items:selected).map(item=>{
        const included=selected.includes(item);
        const available=included||item.status==='Optional';
        const explanation={
          Disabled:'Not required for this trip.',
          Blocked:'Restricted by your hostel for these dates.',
          Ineligible:evaluation.reasons.find(reason=>reason.startsWith('Reduction needs'))||'This trip does not meet the eligibility rules.',
        }[item.status];
        return <View key={item.name} style={styles.line}>
          <CardTitle title={item.name} status={step===1?item.status:null} icon={applicationIcons[item.name]}/>
          {available?<Text style={styles.muted}>{item.approvers==='No approval stage'?'No approval needed':
            <>Approval by <Text style={label}>{item.approvers}</Text></>}</Text>:<Text style={styles.muted}>{explanation}</Text>}
          {available&&!!evaluation.guide&&<Text style={styles.muted}>{evaluation.guide.routes.find(r=>r.name===item.name)?.why}</Text>}
          {item.name==='Checkout'&&!!evaluation.guide?.tutor&&<Text style={styles.muted}>{evaluation.guide.tutorReason}</Text>}
          {step===1&&item.status==='Optional'&&<Touchable accessibilityRole="checkbox" accessibilityState={{checked:included}} style={{minHeight:48,justifyContent:'center'}} disabled={busy} onPress={()=>
            setOptional(current=>current.includes(item.name)?current.filter(name=>name!==item.name):[...current,item.name])}>
            <Text>{included?'☑':'☐'} Include {item.name}</Text></Touchable>}
          {!!item.document&&available&&<View style={styles.inset}>
            <Text style={label}>{included?'Required document':'Required if included'} · {item.document}</Text>
            <Text style={styles.muted}>{files[item.name]?.name||'PDF, PNG or JPEG · up to 5 MB'}</Text>
            {step===1&&included&&<Button variant="secondary" disabled={busy} onPress={async()=>{
              try{const file=await pickFile();if(file)setFiles(current=>({...current,[item.name]:file}));}catch(error){setError(errorMessage(error));}
            }}>{files[item.name]?'Replace document':'Attach document'}</Button>}
          </View>}
          {step===2&&item.name==='Mess reduction'&&evaluation.days!=null&&
            <Text style={styles.muted}>Estimated absence · {evaluation.days} days. Actual credit depends on verified movement.</Text>}
        </View>;
      })}
      {step===1&&missing&&<Text style={styles.warning}>Attach the required documents to continue.</Text>}
    </Card>}
    {step===1&&evaluation.reasons.length>0&&<Card style={spacing}>
      <Button variant="ghost" accessibilityState={{expanded:rulesOpen}} onPress={()=>setRulesOpen(open=>!open)}>
        {rulesOpen?'Hide hostel rules':'How your hostel rules apply'}
      </Button>
      {rulesOpen&&evaluation.reasons.map((reason,index)=><Text style={styles.muted} key={index}>{reason}</Text>)}
    </Card>}
  </Page>;
}
