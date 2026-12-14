import { useCallback, useEffect, useState } from 'react';
import { Button, Table } from 'antd';
import Alert from '../common/WorkspaceAlert';
import api from '../../services/api';
import '../workflow/ApprovalPreview.css';

const counters=[
  ['enrolled','Enrolled'],['inside','Currently in hostel'],['outside','Outside'],
  ['unverified','No movement recorded'],['returning','Returning today'],
];
const columns=counters.map(([dataIndex,title])=>({dataIndex,title}));
const asTime=at=>new Date(at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});

export default function ExitMessStrength() {
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  const refresh=useCallback(async ()=>{
    setBusy(true);
    setError('');
    try{const response=await api.get('/mess/exit-strength');setData(response.data.data);}
    catch(error){setError(error.message);}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{
    refresh();
    const timer=setInterval(()=>{if(!document.hidden) refresh();},60000);
    return ()=>clearInterval(timer);
  },[refresh]);
  return <main className="ap-root">
    <header className="ap-top"><div><h1>Verified Mess Strength</h1>
      <p>{data?.inventory||'Assigned hostel inventory'}{data?.at&&' · Updated '+asTime(data.at)+' IST'}</p>
      {error&&data&&<p>Showing the last available totals.</p>}</div>
      <Button loading={busy} onClick={refresh}>Refresh</Button>
    </header>
    {error&&<Alert showIcon type="error" title={error}/>}
    {data&&<div className="ap-stack">
      <section className="ap-card">
        <h3>Hostel presence</h3>
        <Table rowKey="name" size="small" pagination={false} scroll={{x:560}}
          columns={[{title:'Hostel',dataIndex:'name'},...columns]}
          dataSource={[...data.hostels,{name:'Total',...data.totals}]}/>
        <p>Currently in hostel includes enrolled students with no movement recorded.</p>
      </section>
      <section className="ap-card"><h3>Today’s meal projections</h3>
        <p>Projections start from residents with verified hostel movement.</p>
        <Table rowKey="label" size="small" pagination={false} scroll={{x:520}} dataSource={data.meals}
          columns={[{title:'Meal',dataIndex:'label'},{title:'Time (IST)',dataIndex:'time'},
            {title:'Projected verified presence',render:(_,row)=>row.passed?'Time passed':row.projected}]}
          expandable={{rowExpandable:row=>!row.passed,expandedRowRender:row=>
            <p>{row.departures} expected to leave · {row.returns} expected to return before this meal.</p>}}/>
      </section>
      <section className="ap-card"><h3>Reduction estimates</h3>
        <Table rowKey="id" size="small" pagination={{pageSize:8}} scroll={{x:570}} dataSource={data.reductions}
          columns={[{title:'Request',render:(_,row)=>'EX-'+row.id},{title:'Requested days',dataIndex:'requestedDays'},
            {title:'Verified days',render:(_,row)=>row.actualDays??'—'},{title:'Estimated days',dataIndex:'candidateDays'}]}
          expandable={{expandedRowRender:row=><div>
            <p>{row.reason}</p>
            <p>{row.checkoutAt&&'Checkout '+asTime(row.checkoutAt)}{row.checkinAt&&' · Check-in '+asTime(row.checkinAt)}</p>
          </div>}}/>
      </section>
    </div>}
  </main>;
}
