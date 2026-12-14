import { useState, useEffect } from 'react';
import { Button, ConfigProvider, Drawer, Modal, Tag } from 'antd';
import { SlidersHorizontal, CalendarDays, GitBranch, Users, Route, Ban, Play, History, Plus, ArrowLeft } from 'lucide-react';
import workspaceTheme from '../../theme/workspaceTheme';
import { defaults, newRule, conflicts, weeklyConflicts, priority, simulate, date, residents, items } from './simulation';
import { Field, fields, Block, General, Weekly, Matrix, Movement, Conditions, Requirements, RestrictionForm, purposes, studentChoices } from './Editors';
import './preview.css';
import WorkflowNotice from './WorkflowNotice';

const tabs=['General Settings','Default Rules','Custom Rules','Approval Matrix','Movement Verification','Restrictions','Rule Preview','Change History'];
const icons=[SlidersHorizontal,CalendarDays,GitBranch,Users,Route,Ban,Play,History];
const guidance=[
  'Set college hours, request limits and mess reduction eligibility.',
  'Choose which applications students need for each departure window.',
  'Set temporary exceptions for a department, batch or student.',
  'Choose who approves, receives updates or can view each application.',
  'Set the checks required when students leave and return.',
  'Block selected requests for a date range and group of students.',
  'Check which rules match a student’s trip before publishing.',
  'Review past versions and the reasons for each change.',
];
const scopes=['NEC · Boys Hostel 1','NEC · Boys Hostel 2','LAPC · LAPC Hostel'];
const steps=['Scope','Dates','Requirements','Approvals','Preview'];
const storage='workflow-preview-v1:';
function initial(scope) {
  const saved=localStorage.getItem(storage+scope);
  if(saved) return JSON.parse(saved);
  const config=defaults();
  const saturday=date(6-new Date().getDay() || 7);
  const example={...newRule(config),name:'Special working Saturday',dept:'CSE',from:saturday,until:saturday};
  example.matrix[1][1]='Approve';
  config.rules=[example];
  return {versions:[{config,by:'Admin',reason:'Initial sample configuration',at:new Date().toISOString()}],draft:config};
}
function Summary({values}) {
  return <div className="wf-summary">{Object.entries(values).map(([key,value])=>
    <div key={key}><span>{key}</span><strong>{value}</strong></div>)}</div>;
}
function Preview({data,live,rule,onRun,roster}) {
  const candidates = roster.length ? roster : [{ id: 'scenario', name: 'Example student', dept: '', batch: '' }];
  const [input,setInput]=useState({student:Math.max(0,candidates.findIndex(s=>matches(s,rule))),
    depart:(rule?.from||date(1))+'T'+(rule?.start||'10:00'),returnAt:(rule?.from||date(1))+'T18:00',
    purpose:rule?.purpose && rule.purpose!=='All'?rule.purpose:purposes[0],used:0,overlap:false});
  const [result,setResult]=useState(null);
  const update=patch=>{setInput({...input,...patch});setResult(null);onRun(false);};
  const f=fields(input,update);
  const student=candidates[input.student];
  const run=()=>{
    const draft=simulate(data,input,candidates);
    const current=simulate(live,input,candidates);
    setResult(previous=>({draft,current,run:(previous?.run||0)+1}));
    onRun(!draft.error);
  };
  return <div className="wf-split"><Block title="Simulate a trip">
    <Field label="Student" choices={studentChoices(candidates)} value={student?.id ?? student?.name} onChange={id=>update({student:candidates.findIndex(s=>(s.id ?? s.name)===id)})}/>
    <p>{[student?.room,student?.dept,student?.batch && student.batch+' batch'].filter(Boolean).join(' · ')}</p>
    {f('depart','Departure',null,{type:'datetime-local'})}{f('returnAt','Expected return',null,{type:'datetime-local'})}
    {f('purpose','Purpose',[...new Set([...purposes,...data.categories,...live.categories])])}{f('used','Requests this month',null,{type:'number',min:0})}
    <label><input type="checkbox" checked={input.overlap} onChange={e=>update({overlap:e.target.checked})}/> Overlapping active trip</label>
    <Button type="primary" onClick={run} disabled={!student}>Run simulation</Button>
  </Block><Block title="Draft outcome">
    {!result ? <p>Choose a student and travel dates to compare the draft with the published version.</p> :
      result.draft.error ? <WorkflowNotice key={result.run} type="error" title={result.draft.error}/> :
      [result.draft].map(d=><div key="result" className="wf-stack">
        {d.blocked?<WorkflowNotice key={result.run} type="warning" title={d.blocked}/>:
          <WorkflowNotice key={result.run} type="success" title="Request allowed"/>}
        <Summary values={{...Object.fromEntries(items.map((item,i)=>[item,d.result[i]])),...d.details}}/>
        <details open><summary>Why this result?</summary>{d.reasons.map(reason=><p key={reason}>{reason}</p>)}</details>
        <details><summary>Published outcome</summary><p>{result.current.error||result.current.blocked||'Request allowed'}</p>
          {!result.current.error && <Summary values={{...Object.fromEntries(items.map((item,i)=>[item,result.current.result[i]])),...result.current.details}}/>}</details>
      </div>)}
  </Block></div>;
}
function matches(student,rule) {
  return !rule || [['dept','dept'],['batch','batch'],['student','name']].every(([key,field])=>rule[key]==='All'||rule[key]===(key==='student'?(student.id ?? student.name):student[field]));
}
export function Workspace({scope,role,server,roster=residents,onDirty}) {
  const [state,setState]=useState(()=>server?.initial ?? initial(scope));
  const [tab,setTab]=useState(2);
  const [restriction,setRestriction]=useState(null);
  const [editor,setEditor]=useState(null);
  const [publishing,publish]=useState(false);
  const [reason,setReason]=useState('');
  const [tested,test]=useState(false);
  const [version,inspect]=useState(null);
  const [query,search]=useState('');
  const [saveError,setSaveError]=useState('');
  const [saving,setSaving]=useState(false);
  const [stale,setStale]=useState(false);
  const admin=role==='Admin';
  const readOnly=server ? !server.canEdit : role==='Principal';
  const canBuild=!readOnly && (admin||role==='Associate Warden');
  const {versions,draft}=state;
  const live=versions[0].config;
  const data=readOnly?live:draft;
  const changes=Object.keys(draft).filter(key=>JSON.stringify(draft[key])!==JSON.stringify(live[key]));
  const needsSync = !!server?.differingHostels?.length;
  const canPublish = changes.length > 0 || needsSync || (server && !versions[0].revision);
  const hasUnpublishedChanges = changes.length > 0 || Boolean(editor && !editor.view) || Boolean(restriction);
  useEffect(() => {
    onDirty?.(hasUnpublishedChanges || saving);
  }, [onDirty, hasUnpublishedChanges, saving]);
  const problems=[...conflicts(draft.rules),...weeklyConflicts(draft)];
  if(!draft.start||!draft.end||draft.start>=draft.end||!draft.saturday) problems.push('Check working hours in General Settings.');
  if(draft.limit<1||draft.monthly<1||!Number.isInteger(draft.minimum)||['minimum','notice','early','grace','expiry','cap'].some(k=>draft[k]<0))
    problems.push('Check request limits and timing values.');
  useEffect(()=>{
    if (server) return;
    const watch=e=>{if(e.key===storage+scope)setStale(true);};
    window.addEventListener('storage',watch);
    return ()=>window.removeEventListener('storage',watch);
  },[scope,server]);
  const save=next=>{
    if(readOnly||stale)return;
    if (!server) localStorage.setItem(storage+scope,JSON.stringify(next));
    setState(next);
    test(false);
  };
  const update=patch=>save({...state,draft:{...draft,...patch}});
  const go=i=>{setTab(i);setEditor(null);search('');};
  const rule=editor?.rule;
  const step=editor?.step;
  const edit=patch=>{setEditor({...editor,rule:{...rule,...patch}});test(false);};
  const start=rule=>{
    if (rule.block) { setRestriction(rule);return; }
    const editable={
      ...newRule(data), id:rule.id, name:rule.name, enabled:rule.enabled, dept:rule.dept,
      batch:rule.batch, student:rule.student, from:rule.from, until:rule.until,
      requirements:[...rule.requirements.slice(0,3),'Inherit'], documents:rule.documents,
      matrix:rule.matrix, mode:rule.mode,
    };
    setEditor({rule:editable,step:0,originalTimed:Boolean(rule.start)});test(false);
  };
  const rules=rule?[...data.rules.filter(r=>r.id!==rule.id),rule]:data.rules;
  const affected=roster.filter(s=>matches(s,rule)).length;
  const invalid=rule && (!rule.name.trim()||(!affected && rule.student!=='All')?'Enter a name and choose a matching student group.':
    !rule.from||!rule.until||rule.from>rule.until?'Check the effective dates.':conflicts(rules)[0]);
  const commit=()=>{update({rules});setEditor(null);test(tested);};
  const list=block=><Block title={block?'Request blocks':'Scheduled exceptions'} extra={(block?!readOnly:canBuild) &&
    <Button type="primary" icon={<Plus size={16}/>} onClick={()=>start(newRule(data,block))}>{block?'Add restriction':'Create rule'}</Button>}>
    <input type="search" placeholder="Search by name or department" aria-label="Search rules" value={query} onChange={e=>search(e.target.value)}/>
    {data.rules.filter(r=>r.block===block && (r.name+' '+r.dept).toLowerCase().includes(query.toLowerCase())).map(r=>{
      const published = live.rules.find(rule=>rule.id===r.id);
      const isDraft = JSON.stringify(published)!==JSON.stringify(r);
      const studentName = roster.find(student=>student.id === r.student)?.name || (server?'Student unavailable':r.student);
      return <article className="wf-rule" key={r.id}>
        <header><h3>{r.name}</h3><Tag color={isDraft?'blue':!r.enabled?'default':r.from>date(0)?'purple':r.until<date(0)?'default':'green'}>
          {isDraft?'Draft':!r.enabled?'Disabled':r.from>date(0)?'Scheduled':r.until<date(0)?'Expired':'Active period'}</Tag></header>
        <p>{r.dept==='All'?'All departments':r.dept} · {r.batch==='All'?'All batches':r.batch} · {r.student==='All'?'All students':studentName}</p>
        <div>{r.start && <>{r.day==='All'?'Daily':r.day} · {r.start} – {r.end} · </>}{r.from} to {r.until}</div>
        <div>{block?<Tag color="red">{r.target || 'All requests'}</Tag>:items.map((item,i)=>r.requirements[i]==='Required'&&<Tag color="blue" key={item}>{item}</Tag>)}</div>
        <div className="wf-row"><small>Priority {priority(r)}</small>
          <Button onClick={()=>{setEditor({rule:r,step:4,view:true});test(false);}}>Preview</Button>
          {(block?!readOnly:canBuild)&&<>
            <Button onClick={()=>start(r)}>Edit</Button>
            <Button onClick={()=>start({...r,id:crypto.randomUUID(),name:r.name+' copy'})}>Duplicate</Button>
            <Button onClick={()=>update({rules:data.rules.map(v=>v.id===r.id?{...v,enabled:!v.enabled}:v)})}>{r.enabled?'Disable':'Enable'}</Button>
          </>}</div>
      </article>;
    })}
    {!data.rules.some(r=>r.block===block&&(r.name+' '+r.dept).toLowerCase().includes(query.toLowerCase()))&&<p>No matching {block?'restrictions':'rules'} for this hostel.</p>}
  </Block>;
  const props={data,update};
  const ruleProps={data:rule,update:edit,roster};
  const preview=<Preview key={rule?.id||'general'} data={{...data,rules}} live={live} rule={rule} onRun={test} roster={roster}/>;
  const content=[<General {...props}/>,<Weekly {...props}/>,list(false),<Matrix {...props}/>,<Movement {...props} admin={admin} security={server?.security}/>,list(true),preview,
    <Block title="Configuration versions">{versions.map((v,i)=><div className="wf-row" key={v.revision ?? v.at}><strong>Version {v.revision ?? versions.length-i}</strong>
      <span>{v.reason} · {v.by}{v.at && ' · '+new Date(v.at).toLocaleString('en-IN')}</span><Button onClick={()=>inspect(i)}>View changes</Button></div>)}</Block>];
  return <>
    <header className="wf-row wf-heading"><div>
      <div className="wf-section-title"><h2>{rule?(editor.view?'Preview rule':rule.block?'Configure restriction':'Configure rule'):tabs[tab]}</h2>
        <Tag color={changes.length?'gold':!server||versions[0].revision?'green':'default'}>
          {changes.length?(server?'Unpublished draft':'Local draft'):!server?'Published sample':versions[0].revision?'Published · v'+versions[0].revision:'Unpublished'}
        </Tag>{readOnly&&<Tag>View only</Tag>}
      </div>
      <p>{rule?scope:guidance[tab]}</p></div>
      {rule?<Button icon={<ArrowLeft size={16}/>} onClick={()=>setEditor(null)}>Back to list</Button>:<>
        <Button icon={<Play size={15}/>} onClick={()=>go(6)}>Preview</Button>
        {!readOnly&&canPublish&&<Button type="primary" disabled={!!problems.length||stale} onClick={()=>tested?publish(true):go(6)}>{tested?'Publish':'Test draft'}</Button>}
      </>}
    </header>
    {needsSync&&<WorkflowNotice type="warning" title={'Editing settings from '+server.referenceHostel}
      description={'Publishing will replace different rules and settings in '+server.differingHostels.join(', ')+'. Security assignments stay separate.'}/>}
    {server?.referenceHostel&&[4,7].includes(tab)&&<p>Showing {tab===4?'Security assignments':'version history'} for {server.referenceHostel}.</p>}
    {stale&&<WorkflowNotice type="warning" title="The published settings changed. Reload before editing." action={<Button onClick={()=>window.location.reload()}>Reload</Button>}/>}
    {saveError&&<WorkflowNotice type="error" title={saveError}/>}
    {!readOnly&&problems.map(problem=><WorkflowNotice key={problem} type="error" title={problem}/>)}
    {rule?<div className="wf-stack">
      {!editor.view&&<div className="wf-row">{steps.map((label,i)=><Button key={label} type={i===step?'primary':'text'} disabled={i>step}
        onClick={()=>setEditor({...editor,step:i})}>{i+1}. {label}</Button>)}</div>}
      {step===4?preview:<div className="wf-builder"><div className="wf-stack">
        {!rule.block && editor.originalTimed && <WorkflowNotice type="warning" title="Saving replaces the previous conditions with full-day dates and uses the hostel movement and reduction settings."/>}
        {step===0&&<Conditions {...ruleProps} scopeOnly/>}
        {step===1&&<Conditions {...ruleProps}/>}
        {step===2&&!rule.block&&<Requirements {...ruleProps}/>}
        {step===3&&!rule.block&&<Matrix {...ruleProps}/>}
      </div><Block title="Rule summary"><Summary values={{Name:rule.name||'Untitled',Hostel:scope,Department:rule.dept,Batch:rule.batch,
        Students:affected,Priority:priority(rule),Starts:rule.from,Ends:rule.until}}/></Block></div>}
      {!editor.view&&<>
        {invalid&&<WorkflowNotice type="warning" title={invalid}/>}
        <div className="wf-row"><Button disabled={!step} onClick={()=>setEditor({...editor,step:step-1})}>Back</Button>
          <Button disabled={!!invalid} onClick={commit}>Save to draft</Button>
          {step<4?<Button type="primary" onClick={()=>setEditor({...editor,step:step+1})}>Continue</Button>:
            <Button type="primary" disabled={!tested||!!invalid||!!problems.length} onClick={()=>{commit();publish(true);}}>Review publication</Button>}</div>
      </>}
    </div>:<div className="wf-layout"><nav aria-label="Workflow settings">{tabs.map((title,i)=>{
      const Icon=icons[i];
      return <button key={title} aria-current={i===tab?'page':undefined} onClick={()=>go(i)}><Icon size={17}/>{title}</button>;
    })}</nav><div className="wf-stack">
      <ConfigProvider componentDisabled={readOnly&&[0,1,3,4].includes(tab)}>
        <fieldset disabled={readOnly&&[0,1,3,4].includes(tab)}>{content[tab]}</fieldset>
      </ConfigProvider>
      {!readOnly&&changes.length>0&&<div className="wf-row"><span>{changes.length} changed settings {server?'· unpublished':'· saved on this device'}</span>
        <Button danger onClick={()=>Modal.confirm({title:'Discard unpublished changes?',onOk:()=>update(live)})}>Discard draft</Button></div>}
    </div></div>}
    {restriction && <RestrictionForm initial={restriction} roster={roster} onClose={()=>setRestriction(null)} onSave={saved=>{
      update({rules:[...data.rules.filter(r=>r.id!==saved.id),saved]});
      setRestriction(null);
      search('');
    }}/>}
    <Modal open={publishing} title={server?"Publish hostel exit policy":"Publish sample workflow"} confirmLoading={saving} okText="Publish version" okButtonProps={{disabled:!reason.trim()||stale||!tested||!!problems.length}}
      onCancel={()=>{if(!saving)publish(false);}} onOk={async ()=>{
        if (saving) return;
        try {
          setSaving(true);
          setSaveError('');
          const revision=server?await server.publish(draft,reason):undefined;
          save({draft,versions:[{config:draft,reason,by:role,at:new Date().toISOString(),revision},...versions]});
          setReason('');publish(false);go(7);
        } catch (error) {
          if (error.status===409) setStale(true);
          setSaveError(error.message);
        } finally { setSaving(false); }
      }}>
      {saveError && <WorkflowNotice type="error" title={saveError}/>}
      <p><strong>Applies to {scope}</strong></p>
      {server?.referenceHostel&&<p>One workflow will be published to all assigned hostels together. Security assignments stay separate.</p>}
      {needsSync&&<WorkflowNotice type="warning" title={'Replace existing settings in '+server.differingHostels.join(', ')+' with this draft.'}/>}
      {changes.length>0&&<p>{changes.join(', ')}</p>}
      <p>Rules are evaluated against the effective dates in Rule Preview.</p>
      <Field label="Reason for change" value={reason} onChange={setReason} maxLength={500}/>
    </Modal>
    <Drawer open={version!==null} title="Version comparison" size="min(100%, 760px)" onClose={()=>inspect(null)}>
      {version!==null&&versions[version]&&<>
        <p>{versions[version].reason} · {versions[version].by}</p>
        {Object.entries(versions[version].config).map(([key,value])=>{
          const old=versions[version+1]?.config[key];
          return JSON.stringify(old)===JSON.stringify(value)?null:<details key={key}><summary>{key}</summary>
            <pre>{JSON.stringify(old,null,2)||'Initial configuration'}</pre><pre>{JSON.stringify(value,null,2)}</pre></details>;
        })}
        {!readOnly&&admin&&<Button onClick={()=>{update(versions[version].config);inspect(null);}}>Restore as draft</Button>}
      </>}
    </Drawer>
  </>;
}
export default function WorkflowPreview() {
  const [role,setRole]=useState('Associate Warden');
  const [scope,setScope]=useState(scopes[0]);
  return <ConfigProvider theme={workspaceTheme}><main className="wf">
    <div className="wf-top"><strong>Workflow Settings <Tag color="blue">Local prototype</Tag></strong>
      <Field label="Preview as" value={role} choices={['Admin','Associate Warden','Warden','Principal']}
        onChange={value=>{setRole(value);setScope(scopes[0]);}}/>
      {role==='Associate Warden'?<span>Boys Hostel 1, Boys Hostel 2</span>:
        <Field label="Hostel" value={scope} choices={scopes.slice(0,role==='Admin'?3:role==='Warden'?1:2).map(value=>({value,label:value.split(' · ')[1]}))} onChange={setScope}/>}
    </div>
    <Workspace key={role+scope} scope={scope} role={role}/>
  </main></ConfigProvider>;
}
