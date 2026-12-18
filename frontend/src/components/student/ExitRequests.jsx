import { CampusCheck, CampusStatus } from '../workflow/CampusPresence';
import { useEffect, useState, useRef } from 'react';
import { Button, Checkbox, Input, QRCode, Select, Tag } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { ArrowLeft, ArrowRight, CalendarClock, Check, DoorOpen, MapPin, Route, FileText, Utensils, Plus, Clock3, CircleAlert, ChevronDown } from 'lucide-react';
import './ExitRequests.css';

const blank = {depart:'',returnAt:'',purpose:'',destination:'',reason:'',contact:''};
const labels = {depart:'Departure',returnAt:'Expected return',purpose:'Purpose',destination:'Destination',reason:'Reason',contact:'Contact number'};
const steps=['Trip details','Required items','Review and submit'];
const icons={'Checkout':DoorOpen,'Gate pass':Route,'Mess reduction':Utensils};
const format = value => value && new Date(value+'+05:30').toLocaleString('en-IN',{
  timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,
});
const hints={reason:'Briefly explain why you need to leave',destination:'City or place you are visiting',contact:'Number to reach you during the trip'};
const duration = trip => {
  const minutes=(Date.parse(trip.returnAt+'+05:30')-Date.parse(trip.depart+'+05:30'))/60000;
  return minutes>0 ? [Math.floor(minutes/1440),Math.floor(minutes%1440/60),minutes%60]
    .map((n,i)=>n ? n+['d','h','m'][i] : '').filter(Boolean).join(' ') : '—';
};

function ApprovalGuide({client,hours,trip}) {
  const {depart,returnAt,purpose}=trip;
  const [guide,setGuide]=useState(null);
  const valid=depart && returnAt && returnAt>depart;
  useEffect(()=>{
    setGuide(null);
    if(!valid||!client.guide)return;
    let active=true;
    const timer=setTimeout(async()=>{
      try{
        const result=await client.guide({depart,returnAt,purpose});
        if(active)setGuide(result);
      }catch{if(active)setGuide({error:'Preview unavailable. Continue to check the required approvals.'});}
    },300);
    return ()=>{active=false;clearTimeout(timer);};
  },[client,depart,returnAt,purpose,valid]);
  if(!hours)return null;
  return <section aria-label="Approval guide" className="exit-guide">
    <header><h3><Check size={17} aria-hidden="true"/> Who needs to approve?</h3><small>India time (IST)</small></header>
    <div aria-live="polite">
      {guide?.error?<p>{guide.error}</p>:guide?<>
        <strong>Tutor for checkout · {guide.tutor?'Required':'Not required'}</strong>
        <p>{guide.tutorReason}</p>
        {!purpose&&<p>Select a purpose to see all approval steps.</p>}
        {guide.routes.map(route=><div key={route.name} className="exit-guide-route">
          <div><strong>{route.name}</strong>{route.optional&&<small> · Optional</small>}</div>
          <div><b>{route.approvers}</b><p>{route.why}</p></div>
        </div>)}
        {guide.linked&&purpose&&<p>Gate pass approval follows checkout.</p>}
      </>:<p>{valid?'Checking approvals…':depart&&returnAt?'Choose a return after departure.':hours.rule}</p>}
    </div>
    <details open={!valid}><summary>When is tutor approval needed?</summary>
      {valid&&<p>{hours.rule}</p>}
      <div className="exit-guide-hours"><span>Mon–Fri <b>{hours.weekdays}</b></span><span>Sat <b>{hours.saturday}</b></span></div>
      <p>{hours.exceptions}</p>
    </details>
  </section>;
}

export default function ExitRequests({client, demo=false,summary=false,canCreate=true,canCancel=true}) {
  const [data,setData]=useState();
  const revision=useRef(0);
  const [trip,setTrip]=useState(blank);
  const [step,setStep]=useState(-1);
  const [evaluation,setEvaluation]=useState();
  const [files,setFiles]=useState({});
  const [optional,setOptional]=useState([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [filter,setFilter]=useState('All');
  const [notice,setNotice]=useState('');
  const run=async action=>{
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch(err){ if(err.status===409&&step===2)setStep(0);setError(err.message); }
    finally { setBusy(false); }
  };
  const load=async()=>setData(await client.load());
  useEffect(()=>{
    let current=true;
    run(async()=>{
      const initial=await client.load();
      if(!current)return;
      setData(initial);
      if(!summary&&canCreate&&initial.ready&&new URLSearchParams(window.location.search).get('apply')==='1'){
        setTrip(initial.draft||blank);
        setStep(0);
      }
    });
    return ()=>{current=false;};
  },[client,summary,canCreate]);
  useEffect(()=>{
    if(demo||busy||step>=0)return;
    let current=true;
    let fetching=false;
    async function sync(){
      if(document.hidden||fetching)return;
      fetching=true;
      try {
        const updated=await client.load();
        if(current)setData(updated);
      }catch(err){if(current)setError(err.message);}
      finally{fetching=false;}
    }
    const timer=setInterval(sync,30000);
    const delay=Math.min(...(data?.requests||[]).filter(r=>r.gate?.nextTransition).map(r=>r.gate.nextTransition-r.gate.serverTime));
    const boundary=Number.isFinite(delay)?setTimeout(sync,Math.max(300,delay+100)):null;
    window.addEventListener('focus',sync);
    return ()=>{current=false;clearInterval(timer);clearTimeout(boundary);window.removeEventListener('focus',sync);};
  },[client,demo,busy,step,data]);
  const selected=evaluation?.items.filter(item=>['Required','Automatic'].includes(item.status)||optional.includes(item.name)) || [];
  const missing=selected.some(item=>item.document&&!files[item.name]);
  const update=(key,value)=>{
    revision.current++;
    setFiles({});setTrip({...trip,[key]:value});
    setEvaluation(null);
    setOptional([]);
  };
  const next=event=>{
    event.preventDefault();
    run(async()=>{
      if(step===0){
        const version=++revision.current;
        const result=await client.evaluate(trip);
        if(version!==revision.current)return;
        setEvaluation(result);
        setStep(1);
      } else if(step===1) setStep(2);
      else {
        const saved=await client.submit(trip,evaluation.version,optional,files);
        setStep(-1);
        setFilter('All');
        setFiles({});
        setTrip(blank);
        setNotice('Request '+saved.id+' submitted');
        await load();
      }
    });
  };
  const requests=data?.requests||[];
  const active=[...requests].sort((a,b)=>a.trip.depart.localeCompare(b.trip.depart)).find(row=>!['Cancelled','Rejected','Completed'].includes(row.status));
  const visible=requests.filter(row=>filter==='All'||row.status===filter);
  const showDraft=data?.draft&&['All','Draft'].includes(filter);
  const heading=<header className="exit-heading">
    <div className="exit-identity"><span className="exit-icon"><DoorOpen size={24}/></span>
      <div><h2>Hostel exit requests</h2>
        {data&&<p>{data.scope} <span className="exit-presence">{data.presence==='Unverified'?'Presence unverified':data.presence}</span></p>}
      </div>
    </div>
    {demo&&<Tag color="blue">Local prototype</Tag>}
    {summary ? <>
      <Button href="/exit-requests">My requests</Button>
      {canCreate&&data?.ready&&<Button type="primary" href="/exit-requests?apply=1">{data.draft?'Resume draft':'Request to leave hostel'}</Button>}
    </> :
      step<0 && canCreate && <Button icon={<Plus size={17}/>} type="primary" disabled={!data?.ready||busy} onClick={()=>{
        setFiles({});setTrip(data.draft||blank);setStep(0);setError('');setNotice('');setEvaluation(null);setOptional([]);
      }}>{data?.draft?'Resume draft':'Request to leave hostel'}</Button>}</header>;
  return <section className={'exit-requests'+(summary?' exit-summary':'')}>
    {heading}
    {error&&<Alert type="error" showIcon title={error} action={!data&&<Button onClick={()=>run(load)}>Retry</Button>}/>}
    {notice&&<Alert type="success" showIcon title={notice}/>}
    {data&&!data.ready&&<Alert type="info" title={data.message||'No published workflow for this hostel.'}/>}
    {summary&&requests.some(row=>row.status==="Correction required")&&<Alert type="warning" title="A request needs corrections"/>}
    {summary&&<CampusStatus info={requests.find(row=>row.campus)?.campus}/>}
    {summary&&active&&<p>{active.id} · {active.status} · {format(active.trip.depart)} → {format(active.trip.returnAt)}</p>}
    {!summary&&step<0&&data&&<div className="exit-panel exit-list">
      <header><h3>My requests <span className="exit-count">{visible.length+(showDraft?1:0)}</span></h3><Select size="large" aria-label="Filter requests" value={filter} onChange={setFilter}
        options={['All','Draft','Pending','Correction required','Approved','Ready for checkout','Currently outside','Overdue','Completed','Checkout expired','Rejected','Cancelled'].map(value=>({value,label:value==='All'?'All statuses':value}))}/></header>
      {showDraft&&<p className="exit-draft">Draft · {data.draft.destination||'Trip details incomplete'}</p>}
      {visible.map(row=><details className="exit-record" key={row.id}>
        <TripSummary row={row}/>
        {row.campus&&canCreate&&client.campus&&<CampusCheck row={row} client={client} reload={load}/>}
        {row.gate&&row.gatePassCode&&<p aria-live="polite">Now · Campus exit {row.gate.exit.mode} · Return {row.gate.entry.mode}
          {row.gate.nextTransition&&' · Changes '+format(new Date(row.gate.nextTransition+19800000).toISOString().slice(0,16))+' IST'}</p>}
        {(['Currently outside','Overdue'].includes(row.status)?['gate','hostel']:['hostel','gate']).map(kind=>kind==='hostel'?
          row.tripCode&&<details key={kind} className="exit-rules"><summary>Show hostel QR</summary>
            <QRCode value={row.tripCode} size={180} type="svg"/><p>Show this at hostel checkout and check-in.</p>
          </details>:row.gatePassCode&&<details key={kind} className="exit-rules"><summary>Show college gate pass QR</summary>
            <QRCode value={row.gatePassCode} size={180} type="svg"/><p>Show this to college gate security after the gate pass is approved.</p>
          </details>)}
        <RequestFlow row={row} studentName={data.studentName}/>
        {client.action&&canCreate&&<FollowUp row={row} busy={busy} send={form=>run(async()=>{
          await client.action(row.id,form);await load();setNotice('Sent for review.');
        })}/>}
        {canCancel&&row.status==='Pending'&&<Button danger disabled={busy} onClick={()=>{
          if(window.confirm('Cancel request '+row.id+' and its linked items?'))run(async()=>{await client.cancel(row.id);await load();});
        }}>Cancel request</Button>}
      </details>)}
      {!visible.length&&!showDraft&&<div className="exit-empty">
        <Route size={36} aria-hidden="true"/>
        <h3>{filter==='All'?'No trips submitted yet':'No matching requests'}</h3>
        <p>{filter==='All'?'Your trip dates, approval progress and return status will appear here.':'Choose a different status to see more requests.'}</p>
      </div>}
    </div>}
    {step>=0&&<form className="exit-panel" onSubmit={next}>
      <ol className="exit-steps" aria-label="Request progress">{steps.map((name,i)=>
        <li key={name} aria-current={step===i?'step':undefined} className={i<step?'complete':''}>
          <span>{i<step?<Check size={16}/>:i+1}</span>
          <strong>{name}</strong>
        </li>)}</ol>
      <fieldset disabled={busy}>
        {step===0?<div className="exit-schedule">
          <header><h3><CalendarClock size={19}/> Travel schedule</h3><span>India time (IST)</span></header>
          <div className="exit-fields">{['depart','returnAt'].map(key=>
            <label key={key}>{labels[key]}<Input required type="datetime-local" value={trip[key]}
              onChange={e=>update(key,e.target.value)}/></label>)}</div>
          <label>Purpose<select required value={trip.purpose} onChange={e=>update('purpose',e.target.value)}>
            <option value="">Select purpose</option>{data.purposes.map(value=><option key={value}>{value}</option>)}
          </select></label>
          <div className="exit-duration" aria-live="polite"><Clock3 size={16}/> Duration
            <strong>{duration(trip)}</strong></div>
        </div>:<TripSchedule trip={trip}/>}
        {step===0&&<ApprovalGuide client={client} hours={data.collegeGuide} trip={trip}/>}
        {step===0&&<><h3><MapPin size={19}/> Visit details</h3>
        <div className="exit-fields">{['destination','contact','reason'].map(key=>
          <label key={key} style={key==='reason'?{gridColumn:'1 / -1'}:undefined}>{labels[key]}
            {key==='reason'?<Input.TextArea rows={2} placeholder={hints.reason} required maxLength={1000} value={trip[key]} onChange={e=>update(key,e.target.value)}/>:
              <Input required placeholder={hints[key]} type={key==='contact'?'tel':'text'}
                maxLength={key==='contact'?20:200} value={trip[key]} onChange={e=>update(key,e.target.value)}/>}
          </label>)}</div></>}
        {step===1&&evaluation&&<>
          {evaluation.gateApproval&&<p>Expected campus scans · Exit {evaluation.details['Campus exit']} · Return {evaluation.details['Campus return']}.
            {evaluation.gateApproval==='Follow checkout'?' Gate approval follows checkout.':''} Security checks the actual time in IST.</p>}
          {evaluation.blocked&&<Alert type="warning" title={evaluation.blocked}/>}
          <header className="exit-check-title">
            <h3>Applications for this trip</h3>
            <span aria-live="polite">{selected.length} of {evaluation.items.length} included</span>
          </header>
          <div className="exit-checklist">
          {evaluation.items.map(item=>{
            const Icon=icons[item.name]||FileText;
            const included=selected.includes(item);
            const available=included||item.status==='Optional';
            const explanation={
              Disabled:'Not required for this trip.',
              Blocked:'Restricted by your hostel for these dates.',
              Ineligible:evaluation.reasons.find(text=>text.startsWith('Reduction needs'))||'This trip does not meet the eligibility rules.',
            }[item.status];
            return <div key={item.name} className={'exit-check-row'+(available?'':' unavailable')}>
              <span className="exit-check-icon"><Icon size={20} aria-hidden="true"/></span>
              <div className="exit-check-copy">
                <strong>{item.name}</strong>
                <p>{available ? item.approvers==='No approval stage'?'No approval needed':<>Approval by <b>{item.approvers}</b></> : explanation}</p>
                {available&&evaluation.guide&&<p>{evaluation.guide.routes.find(r=>r.name===item.name)?.why}</p>}
                {item.name==='Checkout'&&evaluation.guide?.tutor&&<p>{evaluation.guide.tutorReason}</p>}
              </div>
              <div className="exit-check-state">
                <Tag color={({Required:'blue',Optional:'cyan',Automatic:'green',Blocked:'red'})[item.status]}>{item.status}</Tag>
                {item.status==='Optional'&&<Checkbox aria-label={'Include '+item.name} checked={included} onChange={e=>setOptional(e.target.checked?[...optional,item.name]:optional.filter(v=>v!==item.name))}>Include</Checkbox>}
              </div>
            {item.document&&included&&<label className="exit-document">Upload required · {item.document}
              <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>setFiles({...files,[item.name]:e.target.files[0]})}/>
              {files[item.name]?.name||'PDF, PNG or JPEG · up to 5 MB'}
            </label>}
            {item.document&&available&&!included&&<p className="exit-document">Required if included · {item.document}</p>}
            </div>})}
          </div>
          {missing&&<p role="status">Attach the required documents to continue.</p>}
          <details className="exit-rules"><summary>How your hostel rules apply</summary>
            {evaluation.reasons.map((reason,i)=><p key={i}>{reason}</p>)}
          </details>
        </>}
        {step===2&&<><VisitDetails trip={trip}/>
          <section className="exit-review" aria-labelledby="included-heading">
            <h3 id="included-heading">Included applications <span>{selected.length}</span></h3>
            <ul className="exit-checklist">
              {selected.map(item=>{
                const Icon=icons[item.name]||FileText;
                return <li key={item.name} className="exit-check-row">
                  <span className="exit-check-icon"><Icon size={20} aria-hidden="true"/></span>
                  <div className="exit-check-copy">
                    <strong>{item.name}</strong>
                    {item.document&&<p>Attached · {files[item.name]?.name}</p>}
                    {item.name==='Mess reduction'&&<p>Estimated absence · {evaluation.days} days. Actual credit depends on verified movement.</p>}
                  </div>
                  <div className="exit-review-approval">
                    {item.approvers==='No approval stage'?'No approval needed':
                      <>Approval by <strong>{item.approvers}</strong></>}
                  </div>
                </li>;
              })}
            </ul>
          </section></>}
      </fieldset>
      <footer>
        <Button disabled={busy} icon={<ArrowLeft size={15}/>} onClick={()=>{setStep(step-1);setError('');}}>{step?'Back':'My requests'}</Button>
        <Button disabled={busy} onClick={()=>run(async()=>{await client.save(trip);setData({...data,draft:trip});setNotice('Trip details saved. Attach documents again when resuming.');})}>Save draft</Button>
        <Button loading={busy} type="primary" htmlType="submit" disabled={busy||(step===1&&Boolean(missing||evaluation?.blocked))}>
          {step===2?'Submit request':'Continue'} <ArrowRight size={15}/>
        </Button>
      </footer>
    </form>}
  </section>;
}

const statusColors = {
  Pending:'gold', Approved:'green', Completed:'green', Overdue:'red', Rejected:'red',
  'Correction required':'orange', 'Ready for checkout':'cyan', 'Currently outside':'blue',
};

function TripSummary({row}) {
  const {trip,status}=row;
  const routes=[...new Set(row.items.filter(item=>item.status==='Pending').map(item=>item.approvers))];
  const waiting=status==='Pending' && routes.length===1 && routes[0] &&
    !['No approval stage'].includes(routes[0]) && !/[→+]/.test(routes[0]);
  return <summary>
    <span className="exit-record-title">
      <span className="exit-check-icon"><MapPin size={20} aria-hidden="true"/></span>
      <span><strong>{trip.destination}</strong><small>{row.id} · {trip.purpose}</small></span>
      <Tag color={statusColors[status]||'default'}>{status}</Tag>
    </span>
    <CampusStatus info={row.campus}/>
    <TripSchedule trip={trip}/>
    <span className="exit-record-footer">
      <small>{waiting?'Awaiting '+routes[0]:row.items.length+(row.items.length===1?' application':' applications')}</small>
      <span className="exit-expand">View details</span><span className="exit-collapse">Hide details</span>
      <ChevronDown size={17} aria-hidden="true"/>
    </span>
  </summary>;
}

export function TripSchedule({trip}) {
  return <span className="exit-itinerary">
      <span><small>Departure</small><time>{format(trip.depart)}</time></span>
      <span className="exit-journey"><Clock3 size={15} aria-hidden="true"/>{duration(trip)}</span>
      <span><small>Expected return</small><time>{format(trip.returnAt)}</time></span>
    </span>;
}

export function VisitDetails({trip}) {
  return <section className="exit-visit">
    <h3><MapPin size={19} aria-hidden="true"/>Visit details</h3>
    <dl>
      <div><dt>Destination</dt><dd>{trip.destination || '—'}</dd></div>
      <div><dt>Contact number</dt><dd dir="ltr">{trip.contact || '—'}</dd></div>
      <div><dt>Purpose</dt><dd>{trip.purpose || '—'}</dd></div>
      <div className="exit-reason"><dt>Reason</dt><dd>{trip.reason || '—'}</dd></div>
    </dl>
  </section>;
}

const eventTime=new Intl.DateTimeFormat('en-IN',{
  timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,
});
const studentActions=['Document resubmitted','Extension requested','Missing verification reported'];

export function RequestFlow({row,studentName}) {
  const student=studentName ? studentName+' (you)' : 'You';
  const events=[
    {action:'Request submitted',at:row.createdAt,actorRole:'Student'},
    ...(row.history||[]),
    ...(row.cancelledAt?[{action:'Request cancelled',at:row.cancelledAt,actorRole:'Student'}]:[]),
  ].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const pending=new Map();
  if(['Pending','Correction required','Ready for checkout','Currently outside','Overdue','Completed'].includes(row.status)){
    for(const item of row.items){
      if(!['Pending','Correction required'].includes(item.status))continue;
      const route=item.status==='Correction required'?'Your correction':item.approvers;
      if(!pending.has(route))pending.set(route,[]);
      pending.get(route).push(item.name);
    }
  }
  return <div className="exit-flow">
    <VisitDetails trip={row.trip}/>
    <header><h3>Request timeline</h3><small>All times in IST</small></header>
    <ol>
      {events.map((event,index)=>{
        const own=event.actorRole==='Student'||(!event.actorRole&&!event.actorName&&studentActions.includes(event.action));
        const actor=own?student:[event.actorName,event.actorRole].filter(Boolean).join(' · ');
        const date=new Date(event.at);
        const negative=/cancel|reject|declin|correction required/i.test(event.action);
        return <li key={index} className={negative?'attention':''}>
          <span className="exit-node" aria-hidden="true">{negative?<CircleAlert size={15}/>:<Check size={16}/>}</span>
          <div><header><strong>{event.action}{event.item&&' · '+event.item}</strong>
            {event.at&&Number.isFinite(date.getTime())?<time dateTime={date.toISOString()}>{eventTime.format(date)}</time>:<small>Time not recorded</small>}
          </header>
          <p>{actor||'Actor not recorded'}</p>
          {event.method&&<p>Verified by {event.method}</p>}
          {event.note&&<p>{event.note}</p>}
          {event.due&&<p>Due {event.due}</p>}
          {!!event.documentVersion&&<p>Document v{event.documentVersion}</p>}
          {event.returnAt&&<p>Requested return · {format(event.returnAt)}</p>}</div>
        </li>;
      })}
      {[...pending].map(([route,names])=><li className="waiting" key={route}>
        <span className="exit-node"><Clock3 size={16}/></span>
        <div><strong>{route==='Your correction'?'Correction needed from you':
          !route||route==='No approval stage'?'Processing':route.includes('→')?'Approval sequence · '+route:'Awaiting '+route}</strong>
          <p>{names.join(' · ')}</p></div>
      </li>)}
    </ol>
    <header><h3>Applications</h3><small>Workflow v{row.version}</small></header>
    <div className="exit-applications">{row.items.map(item=>{
      const Icon=icons[item.name]||FileText;
      const status=row.status==='Cancelled'?'Cancelled':row.status==='Rejected'&&item.status==='Pending'?'Closed':item.status;
      return <div key={item.name}>
        <header><Icon size={17}/><strong>{item.name}</strong>
          <Tag color={({Pending:'gold',Approved:'green',Rejected:'red','Correction required':'orange'})[status]}>{status}</Tag>
        </header>
        {item.document&&<p>{item.document}</p>}{item.feedback&&<p>{item.feedback}</p>}
      </div>;
    })}</div>
  </div>;
}

function FollowUp({row,busy,send}) {
  const actions=[];
  if(['Pending','Correction required','Ready for checkout'].includes(row.status)){
    for(const item of row.items.filter(entry=>entry.status==='Correction required'&&(!['Currently outside','Overdue','Completed'].includes(row.status)||entry.name==='Mess reduction'))){
      actions.push({name:'Document resubmitted',label:'Correct '+item.name,item:item.name});
    }
  }
  if(row.allowExtension&&['Currently outside','Overdue'].includes(row.status)){
    actions.push({name:'Extension requested',label:'Request return extension',extension:true});
  }
  if(['Approved','Ready for checkout','Currently outside','Overdue','Completed'].includes(row.status)){
    actions.push({name:'Missing verification reported',label:'Report missing verification'});
  }
  return actions.filter(action=>action.item||!row.history?.some(e=>e.action===action.name&&!e.resolved))
    .map(({name,label,item,extension})=><details key={label}>
      <summary>{label}</summary>
      <form onSubmit={e=>{e.preventDefault();send(new FormData(e.currentTarget));}}>
        <input type="hidden" name="action" value={name}/>
        {extension&&<label>New expected return (IST)<Input name="returnAt" required type="datetime-local"/></label>}
        {item?<label>Corrected document<input type="hidden" name="item" value={item}/>
          <input type="file" required accept=".pdf,.png,.jpg,.jpeg" name={item}/></label>:
          <label>Reason<Input.TextArea required maxLength={1000} name="note"/></label>}
        <Button loading={busy} htmlType="submit">Send for review</Button>
      </form>
    </details>);
}
