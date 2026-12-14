import { useEffect, useState } from 'react';
import { Button, Input, Modal, Select, Table, Tabs, Tag } from 'antd';
import api from '../../services/api';
import Alert from '../common/WorkspaceAlert';
import { noticeCategories, noticeChannels, noticeFrequencies } from '../../../../shared/exitNoticePreferences.js';
import './ApprovalPreview.css';

const url='/exit-notices';
const emptyAudience={hostelIds:[],roles:[]};
const recipientRoles=['student','parent','warden','mess','security'];
const showTime=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'—';

export default function ExitNotices({ composer=false }) {
  const [rows,setRows]=useState([]);
  const [sent,setSent]=useState([]);
  const [tab,setTab]=useState('inbox');
  const [opened,setOpened]=useState(null);
  const [hostels,setHostels]=useState([]);
  const [audience,setAudience]=useState(emptyAudience);
  const [draft,setDraft]=useState({subject:'',body:'',category:'general',priority:'normal',schedule:'',expiry:''});
  const [file,setFile]=useState();
  const [count,setCount]=useState(null);
  const [audienceKey,setAudienceKey]=useState('');
  const [preview,setPreview]=useState(false);
  const [preferences,setPreferences]=useState(null);
  const [channels,setChannels]=useState({});
  const [message,setMessage]=useState(null);
  const [busy,setBusy]=useState(false);
  const feedback=(type,title)=>setMessage({type,title});
  async function run(fn) {
    setBusy(true);setMessage(null);
    try{await fn();}catch(error){feedback('error',error.message);}
    finally{setBusy(false);}
  }
  async function load(which) {
    if(which==='inbox')setRows((await api.get(url)).data.data);
    if(which==='sent')setSent((await api.get(url+'/sent')).data.data);
    if(which==='compose')setHostels((await api.get(url+'/scope')).data.data);
    if(which==='preferences'){
      const result=(await api.get(url+'/preferences')).data;
      setPreferences(result.data);setChannels(result.channels);
    }
  }
  useEffect(()=>{
    setBusy(true);
    load(tab).catch(error=>feedback('error',error.message)).finally(()=>setBusy(false));
  },[tab]);
  function changeAudience(key,value){setAudience({...audience,[key]:value});setCount(null);}
  const changeDraft=(key,value)=>setDraft({...draft,[key]:value});
  async function send(){
    await run(async()=>{
      const form=new FormData();
      form.append('payload',JSON.stringify({...draft,audience,confirmedCount:count,confirmedKey:audienceKey}));
      if(file)form.append('attachment',file);
      const {data}=await api.post(url,form);
      setPreview(false);setCount(null);setFile(null);
      setDraft({...draft,subject:'',body:'',schedule:'',expiry:''});
      setTab('sent');
      await load('sent');
      feedback('success','Notice saved for '+data.data.count+' recipients.');
    });
  }
  async function open(row){
    await run(async()=>{
      const {data}=await api.patch(url+'/'+row.notice.id+'/read');
      setOpened(row.notice);
      setRows(current=>current.map(item=>item.id===row.id?{...item,read_at:data.data.readAt}:item));
    });
  }
  async function download(){
    await run(async()=>{
      const {data}=await api.get(url+'/'+opened.id+'/attachment',{responseType:'blob'});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(data);link.download=opened.file_name;link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
  }
  const content=notice=><div className="ap-stack">
    <p>{notice.sender_name||'Hostel workflow'} · {showTime(notice.scheduled_at)} IST</p>
    {notice.request_id&&<p>Exit request EX-{notice.request_id}</p>}
    <p style={{whiteSpace:'pre-wrap'}}>{notice.body}</p>
    {notice.file_name&&<Button onClick={download} loading={busy}>Download {notice.file_name}</Button>}
  </div>;
  const fields=[['department','Department'],['batch','Admission batch'],['roll','Student roll number']];
  const missing=!draft.subject.trim()||!draft.body.trim()||!audience.hostelIds.length||!audience.roles.length;
  return <main className="ap-root">
    <header className="ap-top"><h1>Notices</h1><Button onClick={()=>run(()=>load(tab))} loading={busy}>Refresh</Button></header>
    {message&&<Alert showIcon {...message} onDismiss={()=>setMessage(null)}/>}
    <section className="ap-panel">
      <Tabs activeKey={tab} onChange={key=>{setCount(null);setTab(key);}} items={[
        {key:'inbox',label:'Inbox'},...(composer?[{key:'compose',label:'Compose'},{key:'sent',label:'Sent'}]:[]),
        {key:'preferences',label:'Notification preferences'},
      ]}/>
      {tab==='inbox'&&<div className="ap-stack">
        {!rows.length&&!busy&&<p>No notices available.</p>}
        {rows.map(row=><article key={row.id} className="ap-card"><header>
          <h3>{row.notice.subject}</h3>
          {row.notice.priority==='urgent'&&<Tag color="red">Urgent</Tag>}
          {!row.read_at&&<Tag color="blue">Unread</Tag>}
        </header>
          <p>{row.notice.sender_name||'Hostel workflow'} · {showTime(row.notice.scheduled_at)} IST</p>
          <Button onClick={()=>open(row)} disabled={busy}>Open notice</Button>
        </article>)}
      </div>}
      {tab==='compose'&&<form className="ap-stack" onSubmit={event=>{
        event.preventDefault();run(async()=>{
          const {data}=await api.post(url+'/preview',{audience});
          setCount(data.data.count);setAudienceKey(data.data.key);setPreview(true);
        });
      }}>
        <section className="ap-card">
          <h3>Recipients</h3>
          <div className="ap-filter">
            <label>Hostels<Select aria-label="Hostels" mode="multiple" value={audience.hostelIds}
              onChange={value=>changeAudience('hostelIds',value)} options={hostels.map(hostel=>({value:hostel.id,label:hostel.name}))}/></label>
            <label>Roles<Select aria-label="Roles" mode="multiple" value={audience.roles} options={recipientRoles.map(value=>({value,label:value}))}
              onChange={value=>changeAudience('roles',value)}/></label>
            <label>College<select value={audience.college||''} onChange={e=>changeAudience('college',e.target.value)}>
              <option value="">All colleges</option><option value="nec">NEC</option><option value="lapc">LAPC</option></select></label>
            {fields.map(([key,label])=><label key={key}>{label}<Input value={audience[key]||''} onChange={e=>changeAudience(key,e.target.value)}/></label>)}
          </div>
          <p>College, department, batch and roll filters apply to students and linked parents.</p>
        </section>
        <section className="ap-card">
          <label>Subject<Input required maxLength={140} value={draft.subject} onChange={e=>changeDraft('subject',e.target.value)}/></label>
          <label>Message<Input.TextArea required maxLength={4000} rows={5} value={draft.body} onChange={e=>changeDraft('body',e.target.value)}/></label>
          <div className="ap-filter">
            <label>Category<select value={draft.category} onChange={e=>changeDraft('category',e.target.value)}>
              {['general','academics','mess'].map(key=><option value={key} key={key}>{noticeCategories[key]}</option>)}</select></label>
            <label>Priority<select value={draft.priority} onChange={e=>changeDraft('priority',e.target.value)}><option value="normal">Normal</option><option value="urgent">Urgent</option></select></label>
            <label>Deliver at (IST)<input type="datetime-local" value={draft.schedule} onChange={e=>changeDraft('schedule',e.target.value)}/></label>
            <label>Expires at (IST)<input type="datetime-local" value={draft.expiry} onChange={e=>changeDraft('expiry',e.target.value)}/></label>
            <label>Attachment (optional)<input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>setFile(e.target.files[0])}/>{file&&<span>{file.name} <Button type="link" onClick={()=>setFile(null)}>Remove</Button></span>}</label>
          </div>
        </section>
        <Button htmlType="submit" type="primary" disabled={missing} loading={busy}>Preview notice</Button>
      </form>}
      {tab==='sent'&&<Table rowKey="id" dataSource={sent} loading={busy} size="small" scroll={{x:660}} columns={[
        {title:'Subject',dataIndex:'subject'},
        {title:'Sender',dataIndex:'sender_name'},
        {title:'Delivery time (IST)',dataIndex:'scheduled_at',render:showTime},
        {title:'Recipients',dataIndex:'recipients'},{title:'Delivered',dataIndex:'delivered'},{title:'Read',dataIndex:'read'},
      ]}/>}
      {tab==='preferences'&&preferences&&<div className="ap-stack">
        <p>Preferences control alerts for exit updates and notices. Requests still appear in approval queues. Email and push availability depends on server settings and the recipient’s account or device.</p>
        {Object.entries(noticeCategories).map(([key,label])=><details key={key} className="ap-card">
          <summary>{label}</summary>
          <div className="ap-filter">{noticeChannels.map(channel=><label key={channel}>{({inApp:'In-app',email:'Email',push:'Push'})[channel]}
            <select value={preferences[key][channel]} disabled={!channels[channel]} onChange={event=>
              setPreferences({...preferences,[key]:{...preferences[key],[channel]:event.target.value}})}>
              {noticeFrequencies.map(value=><option key={value}>{value}</option>)}
            </select>{!channels[channel]&&<small>Unavailable on this server</small>}</label>)}</div>
        </details>)}
        <Button type="primary" loading={busy} onClick={()=>run(async()=>{
          await api.put(url+'/preferences',preferences);feedback('success','Notification preferences saved.');
        })}>Save preferences</Button>
      </div>}
    </section>
    <Modal open={!!opened} title={opened?.subject} footer={null} onCancel={()=>setOpened(null)}>{opened&&content(opened)}</Modal>
    <Modal open={preview} title="Recipient preview" onCancel={()=>setPreview(false)} okText="Send notice"
      okButtonProps={{disabled:!count}} confirmLoading={busy} onOk={send}>
      <div className="ap-stack"><Tag color={draft.priority==='urgent'?'red':'blue'}>{count} recipients</Tag>
        <strong>{draft.subject}</strong><p style={{whiteSpace:'pre-wrap'}}>{draft.body}</p>
        <p>{draft.schedule?'Scheduled '+draft.schedule.replace('T',' ')+' IST':'Deliver as soon as possible'}</p>
        {draft.expiry&&<p>Expires {draft.expiry.replace('T',' ')} IST</p>}{file&&<p>{file.name}</p>}
      </div>
    </Modal>
  </main>;
}
