import { campusDefaults } from '../../../../shared/campusPresence';
import { useState } from 'react';
import WorkflowNotice from './WorkflowNotice';
import { Button, Drawer, Checkbox, Select, Popconfirm } from 'antd';
import { LockKeyhole, Clock3, CalendarDays, Gauge, Utensils, Bell, Plus } from 'lucide-react';
import { purposes, roles, items, requestItems, checkoutMatrix, access, modes, sequence, weeklyRows, boundary, holiday, options, events, residents, days, date } from './simulation';

export { purposes };
const verifier=['Warden','Hostel Security','Either'];
const gates=['Mandatory','Optional','Disabled'];
const papers=['HOD-signed letter','Medical certificate','Parent consent','Internship authorization'];

export function Field({label,value,onChange,choices,type='text',multiple=false,...rest}) {
  return <label className="wf-field"><span>{label}</span>
    {choices ? <Select aria-label={label} mode={multiple?'multiple':undefined} value={value} onChange={onChange}
      showSearch={{ optionFilterProp: 'label' }} options={choices.map(v=>typeof v==='string'?{value:v,label:v}:v)} {...rest}/> :
      <input type={type} value={value} onChange={e=>onChange(type==='number'?Number(e.target.value):e.target.value)} {...rest}/>}
  </label>;
}
export function fields(data,update) {
  return (key,label,choices,props={})=><Field key={key} label={label} value={data[key]} choices={choices}
    onChange={value=>update({[key]:value})} {...props}/>;
}
export function Block({title, children, extra, icon:Icon}) {
  return <section className="wf-block"><header><h3>{Icon&&<Icon size={18} aria-hidden="true"/>}{title}</h3>{extra}</header>{children}</section>;
}
export function Matrix({data,update}) {
  const visibleItems=data.requirements ? requestItems.slice(0,2) : requestItems;
  return <Block title="Approval and visibility">
    <div className="wf-table"><table><thead><tr><th>Role</th>{visibleItems.map(item=><th key={item}>{item}</th>)}</tr></thead>
      <tbody>{roles.map((role,i)=><tr key={role}><th>{role}</th>{data.matrix[i].map((value,j)=> !visibleItems.includes(items[j]) ? null :
        role==='Tutor' && j===0 ? <td key={j}><strong>College hours only</strong></td> :
        <td key={j}><select aria-label={role+' · '+items[j]} className={'wf-'+value} value={value} onChange={e=>{
          const matrix=structuredClone(data.matrix);
          matrix[i][j]=e.target.value;
          update({matrix});
        }}>{access.map(option=><option key={option}>{option}</option>)}</select></td>)}</tr>)}</tbody>
    </table></div>
    <p>Approve creates a task. Notify includes viewing access. View sends no alert. Hidden conceals the item and its history.</p>
    {fields(data,update)('mode','Approval sequence',modes)}
    <div className="wf-summary">{visibleItems.map((item,i)=><div key={item}><span>{item}</span>
      <strong>{sequence(checkoutMatrix(data.matrix,false),data.mode,items.map(name=>name===item))}{i===0 && ' · Tutor during college hours'}</strong></div>)}</div>
    <p>+ means simultaneous review. One eligible Associate Warden completes that stage.</p>
  </Block>;
}
export function Documents({data,update}) {
  const visibleItems=data.requirements ? requestItems.slice(0,2) : requestItems;
  return <Block title="Required documents"><div className="wf-grid">{visibleItems.map(item=>
    <Field key={item} label={item} value={data.documents[items.indexOf(item)]||undefined} placeholder="None" choices={papers} allowClear
      onChange={value=>update({documents:data.documents.map((old,j)=>items[j]===item?value||'':old)})}/>)}</div></Block>;
}
export function General({data,update,hideCalendar=false}) {
  const f=fields(data,update);
  const [event,setEvent]=useState({date:date(1),type:'Holiday'});
  return <>
    <p>Checkout requires tutor approval for trips that overlap these hours. Sunday is excluded unless marked as a working day.</p>
    <Block title="College hours" icon={Clock3} extra={<small>India time (IST)</small>}><div className="wf-grid">
      {f('start','Working day starts',null,{type:'time'})}{f('end','Working day ends',null,{type:'time'})}
      {f('saturday','Saturday ends',null,{type:'time'})}
    </div></Block>
    {!hideCalendar&&<Block title="College calendar" icon={CalendarDays}><div className="wf-calendar">
      <Field label="Date" type="date" value={event.date} onChange={date=>setEvent({...event,date})}/>
      <Field label="Day type" choices={['Holiday','Vacation','Working day']} value={event.type} onChange={type=>setEvent({...event,type})}/>
      <Button icon={<Plus size={16}/>} disabled={!event.date} onClick={()=>update({holidays:[...data.holidays.filter(h=>h.date!==event.date),event]})}>
        {data.holidays.some(h=>h.date===event.date)?'Update date':'Add date'}</Button>
    </div>
      {[...data.holidays].sort((a,b)=>a.date.localeCompare(b.date)).map(h=><div className="wf-row wf-date" key={h.date}>
        <strong>{new Date(h.date+'T00:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}</strong>{h.type}
        <Button type="link" danger aria-label={'Remove '+h.date} onClick={()=>update({holidays:data.holidays.filter(v=>v!==h)})}>Remove</Button></div>)}
    </Block>
    }
    <Block title="Request limits" icon={Gauge}><div className="wf-grid">
      {f('limit','Maximum days',null,{type:'number',min:1})}{f('notice','Advance notice in hours',null,{type:'number',min:0})}
      {f('monthly','Requests per month',null,{type:'number',min:1})}
    </div></Block>
    <Block title="Mess reduction" icon={Utensils}><div className="wf-grid wf-reduction">
      {f('minimum','Absence longer than (days)',null,{type:'number',min:0})}
      {f('reduction','Eligibility',['Automatic','Optional'])}
      <label className="wf-field"><span>Eligible purposes</span>
        <Select mode="tags" aria-label="Eligible purposes" value={data.categories}
          options={[...new Set([...purposes,...data.categories])].map(value=>({value,label:value}))}
          onChange={values=>{
            const unique=new Map();
            for (const value of values) {
              const label=value.trim();
              if (label && !unique.has(label.toLowerCase())) unique.set(label.toLowerCase(),label);
            }
            update({categories:[...unique.values()]});
          }}/>
        <small>Type a purpose and press Enter to add it.</small>
      </label>
      {f('cap','Monthly limit in days',null,{type:'number',min:1})}

    </div>
    <p>Absence must exceed {data.minimum} full days ({data.minimum*24} hours) to qualify.</p>
    <Checkbox checked={data.adjust} onChange={e=>update({adjust:e.target.checked})}>Adjust for early return</Checkbox>
      <p>Verified hostel movement determines actual absence. Pending reduction does not delay departure.</p></Block>
    <Block title="Notifications" icon={Bell}>{f('events','Eligible events',events,{multiple:true})}</Block>
  </>;
}
export function Weekly({data,update}) {
  const rows=weeklyRows(data);
  const [editing,setEditing]=useState(null);
  const close=()=>setEditing(null);
  const patch=values=>setEditing({...editing,...values});
  const changeRequirement=(id,index,value)=>{
    const weekly=structuredClone(rows);
    weekly.find(row=>row.id===id).requirements[index]=value;
    update({weekly});
  };
  const valid=editing && editing.name.trim() && editing.on.length && editing.from && editing.to &&
    boundary(data,editing.from)<boundary(data,editing.to);
  const save=()=>{
    update({weekly:[...rows,editing]});
    close();
  };
  const timeField=(key,label)=>{
    const value=editing[key];
    return <div className="wf-stack">
      <Field label={label} type="time" value={value==='24:00'?'':boundary(data,value)}
        disabled={value==='24:00'} onChange={time=>patch({[key]:time})}/>
      {key==='to' && <Checkbox checked={value==='24:00'} onChange={e=>patch({to:e.target.checked?'24:00':'18:00'})}>End of day</Checkbox>}
    </div>;
  };
  return <>
    <Block title="Weekly requirements" extra={<Button type="primary" onClick={()=>setEditing({
      id:crypto.randomUUID(),name:'',on:[],from:'00:00',to:'24:00',requirements:['Required','Disabled'],
    })}>Add rule</Button>}>
      <div className="wf-table"><table><thead><tr><th>Period</th>{requestItems.slice(0,2).map(v=><th key={v}>{v}</th>)}<th>Actions</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.id}>
          <th scope="row" title={row.on.join(', ')+' · '+boundary(data,row.from)+' – '+boundary(data,row.to)}>{row.name}</th>
          <td><LockKeyhole size={13}/> Required</td>
          {row.requirements.map((value,j)=>j===0?null:<td key={j}>
            <select className={'wf-'+value} aria-label={row.name+' '+items[j+1]} value={value}
              onChange={event=>changeRequirement(row.id,j,event.target.value)}>
              {options.map(option=><option key={option}>{option}</option>)}
            </select>
          </td>)}
          <td>
            <Popconfirm title={'Delete '+row.name+'?'} description="This removes the time range from your draft."
              okText="Delete rule" onConfirm={()=>update({weekly:rows.filter(v=>v.id!==row.id)})}>
              <Button danger type="text">Delete</Button>
            </Popconfirm></td>
        </tr>)}</tbody></table></div>
      {!rows.length && <WorkflowNotice type="warning" title="No weekly rules. Add a rule to cover regular departures."/>}
      <p>A departure without a matching rule is flagged in preview.</p>
    </Block>
    <Drawer title="Add default rule" open={!!editing} onClose={close}
      footer={<div className="wf-row"><Button onClick={close}>Cancel</Button>
        <Button type="primary" disabled={!valid} onClick={save}>Apply to draft</Button></div>}>
      {editing && <div className="wf-stack">
        {fields(editing,patch)('name','Rule name')}
        {fields(editing,patch)('on','Applicable days',[...days,holiday],{multiple:true})}
        <div className="wf-grid">{timeField('from','Starts at')}{timeField('to','Ends at')}</div>
        <WorkflowNotice title="Hostel checkout is required."/>
        {editing.requirements.map((value,i)=>i===0?null:<Field key={i} label={items[i+1]} choices={options} value={value}
          onChange={next=>patch({requirements:editing.requirements.map((old,j)=>i===j?next:old)})}/>)}
        {!valid && <p>Enter a name, select days and choose an end time after the start.</p>}
      </div>}
    </Drawer>
    <Documents data={data} update={update}/>
  </>;
}
export function Movement({data,update,admin,security}) {
  const f=fields(data,update);
  const campus=data.campus||campusDefaults;
  const configure=patch=>update({campus:{...campus,...patch},
    ...(patch.enabled?{events:[...new Set([...data.events,'Return reminder'])]}:{})});
  const setting=fields(campus,configure);
  const [officer,setOfficer]=useState('');
  return <>
    <Block title="Movement checkpoints">
      <ol className="wf-flow">{['Approved','Hostel out','Campus out','Campus in','Hostel in'].map((v,i)=>
        <li key={v}><strong>{v}</strong><small>{['Decision','Required',data.gate?'Gate schedule':data.exit,data.gate?'Gate schedule':data.entry,'Required'][i]}</small></li>)}</ol>
      <p>Each event has its own timestamp. Missing campus scans flag a review and still allow hostel check-in. Disabled scans show “Not recorded”.</p>
      <div className="wf-grid">{f('checkout','Hostel checkout · required',verifier)}{f('checkin','Hostel check-in · required',verifier)}
        {!data.gate&&f('exit','Campus exit',gates)}{!data.gate&&f('entry','Campus return',gates)}{f('method','Verification method',['QR','Manual lookup','Both'])}
        {f('early','Early checkout (minutes)',null,{type:'number',min:0})}{f('grace','Late grace (minutes)',null,{type:'number',min:0})}
        {f('expiry','Unused expiry (hours)',null,{type:'number',min:1})}
      </div>
      <Checkbox checked={data.extension} onChange={e=>update({extension:e.target.checked})}>Allow return extensions</Checkbox>
      <p><LockKeyhole size={14}/> Hostel checkout and check-in require staff verification. Overlapping trips are blocked.</p>
    </Block>
    <Block title="Campus presence and return reminders" icon={Bell}>
      <Checkbox checked={campus.enabled} onChange={e=>configure({enabled:e.target.checked})}>Enable GPS verification and return reminders</Checkbox>
      <p>Confirm the campus centre and radius before publishing. Changes apply to new requests. GPS never replaces hostel check-in.</p>
      {campus.enabled&&<>
        <div className="wf-grid">
          {setting('latitude','Latitude',null,{type:'number',step:'any',min:-90,max:90})}
          {setting('longitude','Longitude',null,{type:'number',step:'any',min:-180,max:180})}
          {setting('radius','Campus radius (m)',null,{type:'number',min:50,max:5000})}
          {setting('accuracy','Maximum GPS error (m)',null,{type:'number',min:1,max:100})}
          {setting('first','First reminder (minutes before return)',null,{type:'number',min:2,max:1440})}
          {setting('second','Second reminder (minutes before return)',null,{type:'number',min:1,max:campus.first-1})}
          {setting('interval','Recheck and expiry (minutes)',null,{type:'number',min:15,max:240})}
        </div>
        <Checkbox checked={campus.deadline} onChange={e=>configure({deadline:e.target.checked})}>Remind at the return deadline</Checkbox>
        <p>Return reminders use the Return reminder event. Overdue alerts follow late grace. Rechecks run silently unless location is off. Background checks may be delayed.</p>
      </>}
    </Block>
    <Block title="Security assignments">
      {security && !security.length && !Object.keys(data.officers).length && <p>No Security officers are listed for this scope.</p>}
      {(security?.length ? security.map(user=>[String(user.userId), user.userName])
        : Object.keys(data.officers).map(key=>[key,key])).map(([id,name])=>
        <div className="wf-row" key={id}><strong>{name}</strong>{data.officers[id] || 'Unassigned'}
          {admin && <Button onClick={()=>setOfficer(id)}>Edit</Button>}</div>)}
    </Block>
    <Drawer open={!!officer} title={security?.find(user=>String(user.userId)===officer)?.userName || 'Security assignment'} onClose={()=>setOfficer('')}>
      {officer && <Field label="Assignment for this hostel" choices={['Hostel Security','College Gate Security','Both','Unassigned']}
        value={data.officers[officer] || 'Unassigned'} onChange={value=>{update({officers:{...data.officers,[officer]:value}});setOfficer('');}}/>}
    </Drawer>
  </>;
}
export function studentChoices(roster) {
  return roster.map(s=>({value:s.id ?? s.name,label:s.roll? s.name+' · '+s.roll:s.name}));
}
export function Conditions({data,update,scopeOnly=false,roster=residents}) {
  const f=fields(data,update);
  const choices=key=>['All',...new Set(roster.map(s=>s[key]).filter(Boolean))];
  if (!scopeOnly) return <Block title="Effective dates">
    <div className="wf-grid">{f('from','Start date',null,{type:'date'})}{f('until','End date',null,{type:'date'})}</div>
    <p>Applies all day on both dates and every day in between. Choose the same date for a single-day rule.</p>
  </Block>;
  return <Block title="Who is affected?"><div className="wf-grid">
    {f('name','Rule name')}{f('dept','Department',choices('dept'))}{f('batch','Admission batch',choices('batch'))}
    {f('student','Student',['All',...studentChoices(roster)])}
  </div></Block>;
}

export function RestrictionForm({initial,onSave,onClose,roster=residents}) {
  const [data,setData]=useState({
    dept:initial.dept, batch:initial.batch, student:initial.student,
    from:initial.from, until:initial.until, target:initial.target || 'All requests',
  });
  const group=roster.filter(s=>(data.dept==='All'||data.dept===s.dept) && (data.batch==='All'||data.batch===s.batch));
  const f=fields(data,patch=>{
    const next={...data,...patch};
    if (patch.dept || patch.batch) next.student='All';
    if (patch.from && next.until<patch.from) next.until=patch.from;
    setData(next);
  });
  const valid=data.from && data.until && data.until>=data.from && group.length>0;
  return <Drawer open title="Request restriction" onClose={onClose}
    footer={<div className="wf-row"><Button onClick={onClose}>Cancel</Button>
      <Button type="primary" disabled={!valid} onClick={()=>onSave({
        ...data,id:initial.id,enabled:initial.enabled,block:true,name:'Block '+data.target.toLowerCase(),
      })}>Save to draft</Button></div>}>
    <div className="wf-stack">
      {f('dept','Department',['All',...new Set(roster.map(s=>s.dept).filter(Boolean))])}
      {f('batch','Batch',['All',...new Set(roster.map(s=>s.batch).filter(Boolean))])}
      {f('student','Student',['All',...studentChoices(group)])}
      {!group.length && <WorkflowNotice type="warning" title="No students in this batch and department."/>}
      <div className="wf-grid">
        {f('from','Start date',null,{type:'date'})}
        {f('until','End date',null,{type:'date',min:data.from})}
      </div>
      {f('target','Request to block',['All requests',...requestItems])}
      {initial.start && <WorkflowNotice title="Saving replaces the old time conditions with full-day dates."/>}
    </div>
  </Drawer>;
}

export function Requirements({data,update}) {
  return <>
    <Block title="Request items"><WorkflowNotice title="Hostel checkout is always required."/>
      <div className="wf-grid">{items.slice(1,3).map((item,i)=>i===0?null:<Field key={item} label={item}
        value={data.requirements[i+1]} choices={['Inherit',...options]}
        onChange={value=>update({requirements:data.requirements.map((v,j)=>j===i+1?value:v)})}/>)}
      </div></Block>
    <Documents data={data} update={update}/>
  </>;
}
