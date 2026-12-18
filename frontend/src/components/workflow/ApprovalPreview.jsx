import { CampusStatus } from './CampusPresence';
import { useEffect, useState } from 'react';
import { Button, Checkbox, ConfigProvider, Drawer, Input, Modal, Tag } from 'antd';
import { ArrowLeft, ArrowUpRight, Check, ClipboardCheck, FileText, MapPin, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import { TripSchedule, VisitDetails } from '../student/ExitRequests';
import workspaceTheme from '../../theme/workspaceTheme';
import api from '../../services/api';
import WorkflowNotice from './WorkflowNotice';
import './ApprovalPreview.css';

const hour=3600000;
const dateAt=ms=>new Date(ms+5.5*hour).toISOString().slice(0,16);
const stamp=ms=>new Date(ms).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true});
const storage='approval-demo-v1';
const tabs=['Awaiting me','Departing today','Urgent','Corrections','Approved today','Rejected','All'];
const colors={Pending:'gold',Approved:'green',Rejected:'red',Correction:'orange'};
const reviewer='Meena · Associate Warden';
const pending=row=>row.items.filter(item=>item.status==='Pending');
function samples(){
  const now=Date.now();
  return [
    ['Arjun Krishnan','CSE','Salem','Home visit',1,1.5,48,'Pending','Family function on Saturday. I will return by bus.'],
    ['Pranav Iyer','ECE','Tiruppur','Medical',2,3,6,'Pending','Scheduled dental appointment.'],
    ['Kavin Raj','IT','Madurai','Home visit',1,7,96,'Pending','Visiting my parents during the break.'],
    ['Aditya Kumar','MECH','Coimbatore','Internship',2,26,72,'Pending','Attending an industrial training programme.'],
    ['Vijay Anand','CSE','Chennai','Internship',1,32,96,'Correction','Company orientation and training.'],
    ['Hari Nair','ECE','Kovilpatti','Outing',2,4,3,'Approved','Collecting books from the store.'],
    ['Naveen Roy','IT','Erode','Home visit',1,30,48,'Rejected','Family visit.'],
  ].map(([name,dept,destination,purpose,hostel,offset,length,status,reason],i)=>{
    const start=now+offset*hour;
    const submitted=now-(i+2)*hour;
    const items=['Checkout','Gate pass'].map(title=>({
      title,status:status==='Correction'&&title!=='Checkout'?'Approved':status,
      file:title==='Checkout'?'Supporting document · v1':null,
    }));
    if(length>72)items.push({title:'Mess reduction',status:'Awaiting Admin'});
    const events=[
      {title:'Submitted',actor:name,at:submitted},
      {title:'Parent approved',actor:'Lakshmi · Parent',at:submitted+900000},
      ...(length>=24?[{title:'Tutor approved',actor:'Ravi · Tutor',at:submitted+1800000}]:[]),
    ];
    if(status!=='Pending')events.push({title:status,actor:reviewer,at:now-600000,note:status==='Correction'?'Upload a clear signed letter.':status==='Rejected'?'Departure overlaps an internal exam.':''});
    return {id:1042+i,name,dept,hostel:'Boys Hostel '+hostel,room:'S-'+(100+i),roll:'NEC-10'+i,
      batch:Number(dateAt(now).slice(0,4))-2+i%3,submitted,start,status,events,items,
      trip:{depart:dateAt(start),returnAt:dateAt(start+length*hour),destination,purpose,reason,contact:'00000 0000'+i}};
  });
}
function Identity({row}){
  const year=Number(row.batch)?Number(dateAt(Date.now()).slice(0,4))-row.batch+1:'Unavailable';
  return <div className="ap-person">
    <span className="ap-avatar">{row.name.split(' ').map(w=>w[0]).join('')}</span>
    <div><strong>{row.name}</strong><p>{row.roll} · Room {row.room} · {row.dept} · Year {year}</p></div>
  </div>;
}
function readRows(){
  const saved=JSON.parse(localStorage.getItem(storage)||'null');
  return saved||samples();
}
const fullId=()=>Number(location.hash.match(/^#request-(\d+)$/)?.[1])||null;
export default function ApprovalPreview({live=false}){
  const [rows,setRows]=useState(()=>live?[]:readRows());
  const [context,setContext]=useState('');
  const [emailReview,setEmailReview]=useState(false);
  const [canSendNotice,setCanSendNotice]=useState(false);
  const [subject,setSubject]=useState('');
  const [role,setRole]=useState('');
  const [students,setStudents]=useState([]);
  const [busy,setBusy]=useState(false);
  async function refresh(){
    const {data}=await api.get('/exit-approvals');
    setRows(data.data);
    setRole(data.role);
    setEmailReview(Boolean(data.tutorEmail));
    setCanSendNotice(Boolean(data.canSendNotice));
    setStudents(data.students || []);
    const scope = data.role==='Principal' ? data.colleges || [] : data.hostels;
    setContext([data.role,...scope,'IST'].join(' / '));
    tick(Date.now());
  }
  async function download(item){
    try{
      const {data}=await api.get('/exit-approvals/'+row.id+'/document',{params:{item:item.title},responseType:'blob'});
      const url=URL.createObjectURL(data);
      const link=document.createElement('a');
      link.download=item.file;link.href=url;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch{notify('Unable to download the attachment.');}
  }

  const [tab,setTab]=useState(0);
  const [filters,setFilters]=useState({});
  const [advanced,toggle]=useState(false);
  const [drawer,open]=useState(null);
  const [page,setPage]=useState(fullId);
  const [notice,notify]=useState('');
  const [now,tick]=useState(Date.now);
  const [narrow,resize]=useState(()=>window.innerWidth<760);
  const [selected,choose]=useState([]);
  const [action,ask]=useState('');
  const [note,write]=useState('');
  const [due,setDue]=useState('');
  const [activity,filterActivity]=useState('All');
  const [itemFilter,setItemFilter]=useState('All');
  const activeId=page||drawer;
  const row=rows.find(r=>r.id===activeId);
  useEffect(()=>{
    function navigate(){setPage(fullId());open(null);window.scrollTo(0,0);}
    const measure=()=>resize(window.innerWidth<760);
    function sync(e){if(!live&&e.key===storage)setRows(readRows());}
    window.addEventListener('hashchange',navigate);
    window.addEventListener('resize',measure);
    window.addEventListener('storage',sync);
    const timer=setInterval(()=>tick(Date.now()),60000);
    return ()=>{clearInterval(timer);window.removeEventListener('hashchange',navigate);window.removeEventListener('resize',measure);window.removeEventListener('storage',sync);};
  },[]);
  useEffect(()=>{if(!live)localStorage.setItem(storage,JSON.stringify(rows));},[rows,live]);
  useEffect(()=>{
    if(!live)return;
    refresh().catch(e=>{setContext('Unable to load approvals. Select Refresh to retry.');notify(e.message);});
  },[live]);
  useEffect(()=>{
    choose(row?pending(row).map(item=>item.title):[]);
    ask('');write('');setDue('');setSubject('');filterActivity('All');setItemFilter('All');
  },[row]);
  const campusStaff=live&&['Principal','Associate Warden','Warden'].includes(role);
  useEffect(()=>{
    if(!campusStaff||activeId||busy)return;
    const timer=setInterval(()=>{if(!document.hidden)refresh().catch(()=>notify('Could not refresh campus status.'));},30000);
    return ()=>clearInterval(timer);
  },[campusStaff,activeId,busy]);
  const today=dateAt(now).slice(0,10);
  const urgent=r=>pending(r).length>0&&r.start>=now&&r.start-now<=2*hour;
  const matches=(r,i)=>[pending(r).length>0,r.trip.depart.startsWith(today),urgent(r),r.items.some(it=>it.status==='Correction required')||r.status==='Correction',
    r.events.some(e=>e.title==='Approved'&&dateAt(e.at).startsWith(today)),r.status==='Rejected'||r.items.some(it=>it.status==='Rejected'),true,r.status==='Overdue',r.campus?.expiresAt>now,r.status==='Overdue'&&!(r.campus?.expiresAt>now)&&r.campus?.state!=='gate'][i];
  const filtered=rows.filter(r=>Object.entries(filters).every(([key,value])=>!value||(
    key==='search'?[r.name,r.roll,''+r.id,r.trip.destination].join(' ').toLowerCase().includes(value.toLowerCase()):
    key==='date'?r.trip.depart.startsWith(value):key==='item'?r.items.some(it=>it.title===value):
    key==='wait'?pending(r).length>0&&now-r.submitted>=Number(value)*hour:String(r[key])===value)));
  const queue=filtered.filter(r=>matches(r,tab));
  function fullPage(id){
    history.pushState(null,'','#request-'+id);
    setPage(id);
    open(null);
    window.scrollTo(0,0);
  }
  function review(id){
    if(page||narrow){
      if(page){history.replaceState(history.state,'','#request-'+id);setPage(id);window.scrollTo(0,0);}
      else fullPage(id);
    }else open(id);
  }
  function close(){
    if(page){history.replaceState(null,'',location.pathname);setPage(null);}
    open(null);
  }
  function next(){
    const index=queue.findIndex(r=>r.id===activeId);
    const following=[...queue.slice(index+1),...queue.slice(0,Math.max(0,index))].find(r=>pending(r).length);
    if(following)review(following.id);else close();
  }
  async function commit(){
    if(live){
      if(busy)return;
      setBusy(true);
      let saved=false;
      try{
        const path='/exit-approvals/'+row.id;
        if(action==='Notice')await api.post(path+'/notice',{subject,note});
        else await api.post(path+'/decision',{selected,action,note,due,revision:row.revision});
        saved=true;
        ask('');
        await refresh();
        notify(''+row.id+' · '+(action==='Notice'?'Notice sent':action));
        if(action==='Approved'&&selected.length===pending(row).length)next();
      }catch(error){
        ask('');
        notify(saved?'Decision saved. Refresh the queue.':error.message);
        await refresh().catch(()=>setRows([]));
      }finally{setBusy(false);}
      return;
    }
    const stored=readRows();
    const latest=stored.find(r=>r.id===row.id);
    if(JSON.stringify(latest)!==JSON.stringify(row)){
      setRows(stored);ask('');notify('This request changed. Review the latest activity.');return;
    }
    const noticeOnly=action==='Notice';
    const items=row.items.map(it=>!noticeOnly&&selected.includes(it.title)&&it.status==='Pending'?{...it,status:action}:it);
    const status=items.some(it=>it.status==='Pending')?'Pending':items.some(it=>it.status==='Rejected')?'Rejected':
      items.some(it=>it.status==='Correction')?'Correction':'Approved';
    const event={title:action,at:Date.now(),actor:reviewer,items:noticeOnly?[]:selected,note:note.trim(),due:action==='Correction'?due:'',
      documents:noticeOnly?[]:row.items.filter(it=>it.file&&selected.includes(it.title)).map(it=>it.file)};
    const updated=stored.map(r=>r.id===row.id?{...row,items,status,events:[...row.events,event]}:r);
    localStorage.setItem(storage,JSON.stringify(updated));
    setRows(updated);ask('');tick(Date.now());
    notify(''+row.id+' · '+(noticeOnly?'Sample notice saved':action));
    if(action==='Approved'&&!pending({items}).length)next();
  }
  const set=(key,value)=>setFilters({...filters,[key]:value});
  const select=(key,label,values)=><label key={key}>{label}<select value={filters[key]||''} onChange={e=>set(key,e.target.value)}>
    <option value="">All</option>{[...new Set(values)].map(v=><option key={v}>{v}</option>)}</select></label>;
  const flash=notice&&<WorkflowNotice type="info" title={notice} onDismiss={()=>notify('')}/>;
  const list=<>
    <header className="ap-top"><div className="ap-person"><span className="ap-avatar"><ClipboardCheck/></span>
      <div><h1>Exit approvals</h1><p>{live?context:'Associate Warden / Boys Hostel 1 & 2 / IST'}</p></div></div>
      {live?<Button onClick={()=>refresh().catch(e=>notify(e.message))}>Refresh</Button>:<><Tag color="blue">Local prototype</Tag><Button icon={<RotateCcw size={15}/>} onClick={()=>ask('Reset')}>Reset demo</Button></>}</header>
    {!row&&flash}
    <section className="ap-panel">
      {role==='Parent'&&students.length>0&&<div className="ap-filter ap-child-filter">
        <label>Linked student
          <select value={filters.studentId||''} onChange={e=>set('studentId',e.target.value)}>
            <option value="">All linked students</option>
            {students.map(student=><option key={student.id} value={student.id}>
              {student.name}{student.roll?' · '+student.roll:''}
            </option>)}
          </select>
        </label>
      </div>}
      <nav aria-label="Approval queues">{(campusStaff?[...tabs,'Overdue','GPS verified','Unverified overdue']:tabs).map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>setTab(i)}>{label} <b>{filtered.filter(r=>matches(r,i)).length}</b></button>)}</nav>
      <div className="ap-tools"><Input prefix={<Search size={17}/>} placeholder="Search student, roll number, request or place" aria-label="Search requests" allowClear value={filters.search||''} onChange={e=>set('search',e.target.value)}/>
        <Button icon={<SlidersHorizontal size={16}/>} onClick={()=>toggle(!advanced)} aria-expanded={advanced}>Filters</Button>
        {Object.values(filters).some(Boolean)&&<Button type="link" onClick={()=>setFilters({})}>Clear</Button>}</div>
      {advanced&&<div className="ap-filter">
        {select('hostel','Hostel',rows.map(r=>r.hostel))}
        {rows.some(r=>r.college)&&select('college','College',rows.map(r=>r.college).filter(Boolean))}{select('dept','Department',rows.map(r=>r.dept))}
        {select('batch','Batch',rows.map(r=>r.batch))}{select('item','Application',rows.flatMap(r=>r.items.map(it=>it.title)))}
        {select('status','Status',[...new Set([...Object.keys(colors),...rows.map(r=>r.status)])])}{select('wait','Waiting at least (hours)',[1,2,4,8])}
        <label>Departure date<input type="date" value={filters.date||''} onChange={e=>set('date',e.target.value)}/></label>
      </div>}
      {emailReview&&role==='Tutor'&&<p>Use the confirmation links in your college email to review checkout requests. Other assigned applications appear here.</p>}
      {!queue.length&&<p className="ap-empty">{live&&!context?'Loading approvals…':tab===0&&rows.length?'Nothing awaiting your decision. Choose All to see other visible requests.':'No matching requests in this queue.'}</p>}
      {queue.map(r=><QueueCard key={r.id} row={r} now={now} urgent={urgent(r)} review={review}/>)}
    </section>
  </>;
  const decisions=['Approved','Correction','Rejected','Notice'];
  const controls=row&&<div className="ap-actions">
    {(!live||canSendNotice)&&<Button onClick={()=>ask('Notice')}>Send notice</Button>}
    {pending(row).length?<>{role!=='Parent'&&<Button disabled={!selected.length} onClick={()=>ask('Correction')}>Request correction</Button>}
      <Button danger disabled={!selected.length} onClick={()=>ask('Rejected')}>Reject</Button>
      <Button type="primary" disabled={!selected.length} onClick={()=>ask('Approved')}>{selected.length===pending(row).length?'Approve & next':'Approve selected'} ({selected.length})</Button></>:
      <Button type="primary" onClick={next}>Show next</Button>}
  </div>;
  const body=row&&<div className={'ap-body exit-requests'+(page?' ap-wide':'')}>
    <div className="ap-stack">{flash}
      <section className="ap-card"><header><Identity row={row}/><Button onClick={()=>ask('Profile')}>Profile</Button></header>
        <CampusStatus info={row.campus}/><TripSchedule trip={row.trip}/><VisitDetails trip={row.trip}/></section>
      {live&&row.tutorMail&&<section className="ap-card">
        <h3>Tutor email · Checkout</h3>
        <p role="status">{row.tutorMail.label}</p>
        {row.tutorMail.canResend&&<Button loading={busy} onClick={async()=>{
          setBusy(true);
          try{
            await api.post('/exit-approvals/'+row.id+'/resend-tutor');
            notify('New email queued. The earlier link has expired.');
          }catch(e){notify(e.message);}
          finally{await refresh().catch(e=>notify(e.message));setBusy(false);}
        }}>Resend tutor email</Button>}
      </section>}
      <section className="ap-card"><h3>Linked applications</h3>
        {row.items.map(it=><div className="ap-item" key={it.title}>
          <Checkbox disabled={it.status!=='Pending'} checked={selected.includes(it.title)} onChange={e=>choose(e.target.checked?[...selected,it.title]:selected.filter(v=>v!==it.title))}>{it.title}</Checkbox>
          {it.nextStage?.length>0&&<small>Next · {it.nextStage.join(' + ')}</small>}
          {it.file&&<Button type="link" icon={<FileText size={15}/>} onClick={()=>live?download(it):ask('Document')}>{live?'Download':'View letter'}</Button>}
          <Tag color={colors[it.status]}>{it.status==='Pending'?'Awaiting you':it.status}</Tag>
        </div>)}</section>
    </div>
    <aside className="ap-stack"><section className="ap-card"><h3>Approval timeline</h3>
      <div className="ap-filter">
        <select aria-label="Filter timeline" value={activity} onChange={e=>filterActivity(e.target.value)}>
          <option value="All">All events</option>{[...new Set(row.events.map(e=>e.title))].map(v=><option key={v}>{v}</option>)}</select>
        <select aria-label="Filter by application" value={itemFilter} onChange={e=>setItemFilter(e.target.value)}>
          <option value="All">All applications</option>{row.items.map(it=><option key={it.title}>{it.title}</option>)}</select>
      </div>
      <ol>{row.events.filter(e=>(activity==='All'||activity===e.title)&&(itemFilter==='All'||!e.items?.length||e.items.includes(itemFilter))).map((e,i)=><li key={i}>
        <strong>{e.title}</strong><p>{e.actor}</p><small>{stamp(e.at)} IST</small>
        {e.items?.length>0&&<p>{e.items.join(' · ')}</p>}{e.documents?.length>0&&<p>{e.documents.join(', ')}</p>}{e.note&&<p>{e.note}</p>}{e.due&&<p>Due {e.due}</p>}</li>)}
        {activity==='All'&&pending(row).some(it=>itemFilter==='All'||itemFilter===it.title)&&<li className="ap-wait"><strong>Awaiting your decision</strong><p>{pending(row).filter(it=>itemFilter==='All'||itemFilter===it.title).map(it=>it.title).join(' · ')}</p></li>}
      </ol></section>
      {!live&&<section className="ap-card"><h3>Movement history</h3><p>No verified movements recorded.</p></section>}
    </aside>
  </div>;
  const actionable=decisions.includes(action);
  const confirm=actionable||action==='Reset';
  return <ConfigProvider theme={workspaceTheme}><main className="ap-root">
    {!page?list:<><header className="ap-top"><Button icon={<ArrowLeft size={16}/>} onClick={close}>Queue</Button><h1>Request {page}</h1>{!live&&<Tag color="blue">Local prototype</Tag>}</header>
      {body||<p>Sample request unavailable.</p>}{controls}</>}
    <Drawer open={!!drawer&&!!row} onClose={close} size={row?.items.some(it=>it.file)?720:640}
      title={'Request '+drawer} extra={<Button onClick={()=>fullPage(drawer)} icon={<ArrowUpRight size={16}/>}>Open full page</Button>}
      footer={drawer?controls:null} destroyOnHidden>{drawer&&body}</Drawer>
    <Modal confirmLoading={busy} open={!!action} title={({Approved:'Approve applications',Correction:'Request correction',Rejected:'Reject applications',Notice:live?'Send notice':'Send sample notice',Reset:'Reset sample requests?',Profile:'Student profile',Document:'Supporting document · v1'})[action]}
      onCancel={()=>{ask('');write('');setDue('');}} footer={confirm?undefined:null}
      okText={({Approved:'Confirm approval',Correction:'Save correction',Rejected:'Confirm rejection',Notice:'Save notice',Reset:'Reset demo'})[action]}
      okButtonProps={{danger:action==='Rejected',disabled:actionable&&action!=='Approved'&&(!note.trim()||action==='Notice'&&live&&!subject.trim())}}
      onOk={()=>{if(action==='Reset'){setRows(samples());setFilters({});setTab(0);ask('');notify('Sample requests reset');}else commit();}}>
      {action==='Reset'&&<p>This clears local demo decisions only.</p>}
      {row&&<div className="ap-modal"><Identity row={row}/>
        {action==='Profile'&&<p>{row.hostel} · Batch {row.batch} · {row.roll}</p>}
        {action==='Document'&&<><p>Sample document · {row.id}</p><p>I plan to visit {row.trip.destination}. {row.trip.reason}</p><p>Signed by {row.name}</p></>}
        {actionable&&<><p>{row.id} · {row.trip.destination}</p>
          {action!=='Notice'&&row.items.filter(it=>selected.includes(it.title)).map(it=><p key={it.title}><Check size={14}/> {it.title} {it.file}</p>)}
          {action==='Notice'&&live&&<Input aria-label="Notice subject" placeholder="Subject" maxLength={140} value={subject} onChange={e=>setSubject(e.target.value)}/>}
          {action!=='Approved'&&<Input.TextArea aria-label="Remarks" placeholder={action==='Correction'?'What should the student correct?':'Enter a message'} rows={3} value={note} onChange={e=>write(e.target.value)}/>}
          {action==='Correction'&&<label>Due date (optional) <input type="date" value={due} min={today} onChange={e=>setDue(e.target.value)}/></label>}
          {!live&&<small>Prototype only. No live decisions or messages will be sent.</small>}</>}
      </div>}
    </Modal>
  </main></ConfigProvider>;
}

function QueueCard({row,now,urgent,review}) {
  const count=pending(row).length;
  const year=Number(row.batch)?Number(dateAt(now).slice(0,4))-row.batch+1:'Unavailable';
  return <section className="ap-card ap-trip" aria-label={'Request '+row.id}>
    <header>
      <span className="ap-avatar" aria-hidden="true">{row.name.split(' ').map(word=>word[0]).join('')}</span>
      <div className="ap-student">
        <strong>{row.name}</strong>
        <div className="ap-student-meta">
          <span>{row.roll}</span><span>{row.dept} · Year {year}</span>
          <span>{row.hostel} · Room {row.room}</span>
        </div>
      </div>
      <div className="ap-trip-state">
        {urgent&&<Tag color="red">Due within 2h</Tag>}
        <Tag color={colors[row.status]}>{row.status}</Tag>
      </div>
    </header>
    <CampusStatus info={row.campus}/>
    <div className="ap-trip-info">
      <div className="ap-place"><MapPin size={20} aria-hidden="true"/>
        <div><strong>{row.trip.destination}</strong><small>{row.trip.purpose}</small></div>
      </div>
      <TripSchedule trip={row.trip}/>
    </div>
    <div className="ap-foot">
      <span className="ap-trip-id">{row.id}</span>
      {count>0?<><strong>{count} {count===1?'item':'items'} awaiting you</strong>
        <span>Waiting {Math.max(0,Math.floor((now-row.submitted)/hour))}h</span></>:
        <span>{row.items.length} applications</span>}
      <Button type={count?'primary':'default'} onClick={()=>review(row.id)}>{count?'Review':'View details'}</Button>
    </div>
  </section>;
}
