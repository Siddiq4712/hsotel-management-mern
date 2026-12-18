import { CampusStatus } from './CampusPresence';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Modal, Tag } from 'antd';
import api from '../../services/api';
import { usePermissions } from '../../context/PermissionContext';
import Alert from '../common/WorkspaceAlert';
import { TripSchedule, VisitDetails } from '../student/ExitRequests';
import './ApprovalPreview.css';

const checkpoints = {
  checkout:'Hostel checkout', campusExit:'Campus exit', campusReturn:'Campus return', checkin:'Hostel check-in',
};
const tabs = ['Awaiting departure','Outside','Expected returns','Overdue','Departures today','Returns today','History'];
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',dateStyle:'short'}).format(new Date());
const day = date => new Date(date).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const timestamp = date => new Date(date).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});

function Camera({onCode,onError}) {
  const video = useRef(null);
  useEffect(()=>{
    let stopped=false, stream, timer;
    async function scan(){
      try{
        const detector=new window.BarcodeDetector({formats:['qr_code']});
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});
        if(stopped){stream.getTracks().forEach(track=>track.stop());return;}
        video.current.srcObject=stream;
        await video.current.play();
        const frame=async()=>{
          if(stopped)return;
          try {
            const [code]=await detector.detect(video.current);
            if(code?.rawValue && !stopped){onCode(code.rawValue);return;}
            if(!stopped)timer=setTimeout(frame,300);
          } catch { if(!stopped)onError('Unable to scan. Try a QR reader or manual lookup.'); }
        };
        frame();
      }catch{if(!stopped)onError('Could not start the camera. Check browser permissions or use a QR reader.');}
    }
    scan();
    return ()=>{stopped=true;clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop());};
  },[onCode,onError]);
  return <video ref={video} muted playsInline aria-label="Live QR camera" style={{width:'100%',maxHeight:320}}/>;
}

export default function ExitMovement() {
  const {can}=usePermissions();
  const [rows,setRows]=useState([]);
  const [hostels,setHostels]=useState([]);
  const [hostel,setHostel]=useState('');
  const [tab,setTab]=useState(tabs[0]);
  const [code,setCode]=useState('');
  const [trip,setTrip]=useState(null);
  const [lookupCode,setLookupCode]=useState('');
  const [checkpoint,setCheckpoint]=useState('');
  const [reason,setReason]=useState('');
  const [message,setMessage]=useState(null);
  const [scanMode,setScanMode]=useState('');
  const [staff,setStaff]=useState({});
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const refresh=useCallback(async ()=>{
    try {
      const {data}=await api.get('/exit-movement');
      setRows(data.data);
      setHostels(data.hostels);
      setStaff(data);
    } catch(error) {setStaff(old=>({...old,stale:true}));setMessage({type:'error',title:error.message});}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>{
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>window.removeEventListener('focus',refresh);
  },[refresh]);

  useEffect(()=>{
    const delay=Math.min(30000,...(staff.gates||[]).filter(g=>g.nextTransition).map(g=>g.nextTransition-g.serverTime+100));
    const timer=setTimeout(()=>{if(!document.hidden)refresh();},Math.max(delay,300));
    return ()=>clearTimeout(timer);
  },[refresh,staff]);
  const lookup=useCallback(async value=>{
    setScanMode('');
    setMessage(null);
    setBusy(true);
    setTrip(null);
    try {
      const {data}=await api.post('/exit-movement/lookup',{code:value});
      setTrip(data.data);
      setLookupCode(value);
    } catch(error){setMessage({type:'error',title:error.message});}
    finally{setBusy(false);}
  },[]);
  const cameraError=useCallback(title=>{setScanMode('');setMessage({type:'error',title});},[]);
  const verify=useCallback(async (value,key,revision,decision,note)=>{
    setScanMode('');
    setBusy(true);
    try{
      const {data}=await api.post('/exit-movement/verify',{code:value,checkpoint:key,revision,decision,note,gateDecision:trip?.gateDecision});
      const receipt=data.data;
      setCheckpoint('');
      setReason('');
      await lookup(value);
      await refresh();
      setMessage({type:receipt.event?.missing?.length?'warning':'success',
        title:receipt.rejected?'Checkout rejected':key==='checkin'&&receipt.duplicate?'Already checked in':
          receipt.event.action+(receipt.duplicate?' already recorded':' verified')+' · '+timestamp(receipt.event.at)+' IST',
        description:receipt.event?.note});
    }catch(error){
      if(error.status===409&&trip?.gateDecision)await lookup(value);
      setMessage({type:'error',title:error.message});setCheckpoint('');
    }
    finally{setBusy(false);}
  },[lookup,refresh,trip]);
  const warden=staff.role==='warden';
  const onScan=useCallback(value=>{
    if(scanMode==='checkin')return verify(value,'checkin');
    if(!value.trim().startsWith(warden?'HX1.':'GX1.')&&!(staff.hostelSecurity&&value.trim().startsWith('HX1.'))) {
      cameraError(warden?'Scan the hostel QR.':'Scan the college gate pass QR.');
      return;
    }
    return lookup(value);
  },[scanMode,verify,lookup,warden,cameraError,staff.hostelSecurity]);
  const mayConfirm=warden?can('outpass-approvals','approve'):can('gate-scan','create');
  const canCheckIn=mayConfirm&&(warden||staff.hostelSecurity);
  const hasCamera=typeof window.BarcodeDetector==='function';

  const date=today();
  const outside=row=>['Currently outside','Outside campus','Overdue'].includes(row.status);
  const returned=row=>['Completed','Campus return recorded'].includes(row.status);
  const visible=rows.filter(row=>(!hostel||Number(hostel)===row.hostelId)&&({
    'Awaiting departure':['Pending','Correction required','Ready for checkout','Awaiting approved campus departure','Ready at college gate'].includes(row.status),
    'GPS verified':row.campus?.expiresAt>Date.now(),
    'Unverified overdue':row.status==='Overdue'&&!(row.campus?.expiresAt>Date.now())&&row.campus?.state!=='gate',
    Outside:outside(row),
    'Expected returns':outside(row)&&row.returnAt.startsWith(date),
    Overdue:row.status==='Overdue'||(row.status==='Outside campus'&&Date.parse(row.returnAt+'+05:30')<Date.now()),
    'Departures today':row.depart.startsWith(date),
    'Returns today':returned(row)&&day(row.lastEvent)===date,
    History:returned(row)||['Checkout expired','Rejected','Campus pass expired','Campus pass closed'].includes(row.status),
  })[tab]);
  const hostelName=id=>hostels.find(entry=>entry.id===id)?.name;
  return <main className="ap-root">
    <header className="ap-top"><div><h1>{warden?'Hostel Checkout and Check-in':'College Gate Pass Verification'}</h1>
      <p>{hostels.length?hostels.map(entry=>entry.name).join(' · '):'No authorized hostel'} · IST</p>
      <div aria-live="polite">{staff.stale?'Gate information may be out of date.':staff.gates?.map(g=><p key={g.hostelId}>
        <strong>{hostelName(g.hostelId)} · Exit {g.exit.mode} · Return {g.entry.mode}</strong>
        {g.nextTransition&&' · Changes '+timestamp(g.nextTransition)+' IST'} · Scan to confirm eligibility</p>)}</div>
      {warden&&<p><strong>{staff.currentCount}</strong> students currently in hostel</p>}</div>
      <Button onClick={refresh} loading={loading}>Refresh</Button></header>
    <section className="ap-panel">
      <nav aria-label="Movement queues">{(warden?[...tabs,'GPS verified','Unverified overdue']:tabs).map(label=>
        <button key={label} aria-pressed={label===tab} onClick={()=>setTab(label)}>{label}</button>)}</nav>
      <form className="ap-tools" onSubmit={event=>{event.preventDefault();lookup(code);}}>
        <Input value={code} onChange={event=>setCode(event.target.value)} aria-label="QR or request ID" placeholder="Enter a scanned QR or request ID" required/>
        <Button htmlType="submit" type="primary" disabled={!code.trim()} loading={busy}>Look up trip</Button>
        {hasCamera&&<Button disabled={busy} onClick={()=>setScanMode('review')}>{warden?'Scan hostel checkout':'Scan college gate pass'}</Button>}
        {canCheckIn&&hasCamera&&<Button disabled={busy} onClick={()=>setScanMode('checkin')}>Scan hostel check-in</Button>}
        {canCheckIn&&<Button disabled={busy||!code.trim().startsWith('HX1.')} onClick={()=>verify(code,'checkin')}>Check in entered QR</Button>}
      </form>
      {hostels.length>1&&<div className="ap-filter"><label>Hostel<select value={hostel} onChange={event=>setHostel(event.target.value)}>
        <option value="">All assigned hostels</option>{hostels.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label></div>}
      {!trip&&message&&<Alert showIcon {...message} onDismiss={()=>setMessage(null)}/>}
      {visible.map(row=><article className="ap-card" key={row.id}>
        <header><h3>{row.id}</h3><small>{hostelName(row.hostelId)}</small>
          <Tag color={row.status==='Overdue'?'red':'blue'}>{row.status}</Tag>
          {row.needsReview&&<Tag color="orange">Review needed</Tag>}</header>
        <CampusStatus info={row.campus}/>
        <TripSchedule trip={row}/>
        <Button disabled={busy} onClick={()=>lookup(String(row.id))}>Review trip</Button>
      </article>)}
      {!visible.length&&<p className="ap-empty">{loading?'Loading trips…':'No trips in this queue.'}</p>}
    </section>
    <Modal open={!!scanMode} title={scanMode==='checkin'?'Scan hostel check-in':warden?'Scan hostel checkout':'Scan college gate pass'}
      footer={null} onCancel={()=>setScanMode('')}>
      {scanMode&&<Camera onCode={onScan} onError={cameraError}/>}
    </Modal>
    <Modal open={!!trip} title={trip?''+trip.id+' · '+hostelName(trip.hostelId):''} footer={null}
      onCancel={()=>{setTrip(null);setMessage(null);}} width={700}>
      {trip&&<div className="ap-stack">
        {message&&<Alert showIcon {...message} onDismiss={()=>setMessage(null)}/>}
        <div><h3>{trip.student || 'Student unavailable'}</h3>
          <p>{[trip.roll,trip.dept,trip.room&&'Room '+trip.room].filter(Boolean).join(' · ')}</p>
        </div>
        <CampusStatus info={rows.find(r=>r.id===trip.id)?.campus}/>
        <TripSchedule trip={trip.trip}/>
        <VisitDetails trip={trip.trip}/>
        {!!trip.items?.length&&<section className="ap-card"><h3>Request approvals</h3>
          {trip.items.map(item=><p key={item.name}>{item.name} · {item.status}{item.status==='Pending'&&item.current?.length?
            ' · Awaiting '+item.current.join(' and '):''}</p>)}
        </section>}
        <section className="ap-card"><h3>Movement history</h3>
          {Object.entries(checkpoints).map(([key,label])=>{
            const event=trip.history.find(entry=>entry.checkpoint===key);
            return <div key={key}>
              <strong>{label}{trip.clock&&key.startsWith('campus')?' · '+trip.clock[key==='campusExit'?'exit':'entry'].mode:''}</strong>
              <p>{event ? timestamp(event.at)+' IST · '+event.actorName+' · '+event.method :
                trip.disabled.includes(key)?'Not recorded · not required':'Not recorded'}</p>
              {event?.note&&<p>{event.note}</p>}
            </div>;
          })}
        </section>
        {trip.requiresQr&&trip.status!=='Completed'&&<p>Scan the QR for this checkpoint to record movement.</p>}
        {trip.blocker&&<p>{trip.blocker}</p>}
        <div className="ap-actions">
          {mayConfirm&&trip.next.map(key=><Button key={key} type="primary" disabled={busy} onClick={()=>setCheckpoint(key)}>
            {key==='checkout'?(warden?'Approve & Check Out':'Check Out'):'Verify '+checkpoints[key].toLowerCase()}
          </Button>)}
          {mayConfirm&&trip.reviewCheckout&&<Button danger disabled={busy} onClick={()=>{setReason('');setCheckpoint('reject');}}>Reject checkout</Button>}
        </div>
      </div>}
    </Modal>
    <Modal open={!!checkpoint} title={checkpoint==='reject'?'Reject checkout':checkpoint==='checkout'&&warden?
      'Approve & Check Out':'Verify '+(checkpoints[checkpoint]||'').toLowerCase()} onOk={()=>
      verify(lookupCode,checkpoint==='reject'?'checkout':checkpoint,trip?.revision,checkpoint==='reject'?'Rejected':undefined,reason)}
      onCancel={()=>setCheckpoint('')} confirmLoading={busy} okButtonProps={{disabled:checkpoint==='reject'&&!reason.trim()}}
      okText={checkpoint==='reject'?'Reject checkout':checkpoint==='checkout'&&warden?'Approve & Check Out':'Verify movement'}>
      <p>{trip?.id} · {trip?.student} · {trip?.method}</p>
      {checkpoint==='reject'&&<Input.TextArea aria-label="Rejection reason" placeholder="Reason for rejecting checkout" value={reason}
        onChange={event=>setReason(event.target.value)} maxLength={1000}/>}
      {checkpoint==='checkin'&&<p>Missing scans will be shown as “Not recorded”.</p>}
    </Modal>
  </main>;
}
