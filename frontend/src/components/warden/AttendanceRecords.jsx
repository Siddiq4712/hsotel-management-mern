import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import { MonthStringSelector } from '../common/MonthSelector';
import { PermissionButton as Button } from '../common/PermissionControls';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, Input, Select, Space, Table, Tag, Typography } from 'antd';
import Alert from '../common/WorkspaceAlert';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';
import SelectionOptions from '../common/SelectionOptions';
import { Search } from 'lucide-react';
import { useWardenHostelName, wardenListPagination } from './WardenWorkspace';
import { wardenAPI } from '../../services/api';
import { initialBillingDate } from '../../utils/billingDate';
import { categoryInfo } from '../../utils/reductionOptions';
import { ScopeAnchor, useScopeDraft, useWorkspaceScope } from '../common/WorkspaceScope';

const attendanceOptions = [
  { value: 'P', label: 'Present' },
  { value: 'A', label: 'Absent' },
  { value: 'OD', label: 'On Duty' },
];

export default function AttendanceRecords() {
  const { message } = useWorkspaceFeedback();
  const [date, setDate] = useState(() => initialBillingDate().format('YYYY-MM-DD'));
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get('view') === 'monthly' ? 'monthly' : 'daily');
  const [students, setStudents] = useState([]), [rows, setRows] = useState([]), [legacy, setLegacy] = useState([]);
  const [search, setSearch] = useState(''), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [changes, setChanges] = useState({});
  const [loadError, setLoadError] = useState('');
  const savingRef = useRef(false);
  const scope = useWorkspaceScope();
  const hostelName = useWardenHostelName();
  const needsHostel = scope?.kind === 'hostel' && scope.allHostels;
  useScopeDraft(Object.keys(changes).length > 0, saving);
  const load = useCallback(async () => {
    setLoading(true); setChanges({}); setLoadError('');
    try {
      const [people, records] = await Promise.all([wardenAPI.getAttendanceRoster(), wardenAPI.getAttendance(view === 'daily' ? { date } : {view:'monthly',month:Number(date.slice(5,7)),year:Number(date.slice(0,4))})]);
      setStudents(people.data.data || []); setRows(records.data.data || []); setLegacy(records.data.legacyMonthlySummaries || []);
    } catch (error) { setLoadError(error.message); message.error(error.message); }
    finally { setLoading(false); }
  }, [date, view]);
  useEffect(() => { load(); }, [load]);
  const roster = useMemo(() => {
    const data = view === 'monthly' ? rows.map(row => ({...row,key:`${row.student_id}:${row.date}`,person:row.Student}))
      : students.map(student => {
        const id = student.userId ?? student.id;
        const record = rows.find(row => Number(row.student_id) === Number(id));
        return {...record,key:String(id),student_id:id,person:{...student,userName:student.userName||student.username}};
      });
    return data;
  }, [students, rows, view]);
  const source = useMemo(() => roster.filter(row => `${row.person?.userName} ${row.person?.roll_number}`.toLowerCase().includes(search.toLowerCase())), [roster, search]);
  const editable = roster.filter(row => !row.reduction_request_id);
  const save = async (entries, successMessage = 'Attendance saved. Reduction eligibility is unchanged.') => {
    if (needsHostel || savingRef.current || loading || loadError || !entries.length) return;
    savingRef.current = true;
    setSaving(true);
    try {
      for (let offset = 0; offset < entries.length; offset += 1000) {
        await wardenAPI.bulkMarkAttendance({ date, attendanceData: entries.slice(offset, offset + 1000) });
      }
      message.success(successMessage); await load();
    } catch (error) { message.error(error.message); await load(); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const markAll = status => {
    if (needsHostel || savingRef.current || loading || loadError) return;
    setChanges(Object.fromEntries(editable.map(row => [row.student_id, status])));
  };
  const columns = [
    {title:'Student',key:'student',render:(_,row)=><><strong>{row.person?.userName || `Student #${row.student_id}`}</strong><span className="warden-record-meta">{row.person?.roll_number}</span></>},
    ...(view==='monthly'?[{title:'Date',dataIndex:'date',key:'date'}]:[]),
    {title:'Attendance',key:'status',render:(_,row)=>{const status=changes[row.student_id] || row.status;return <Tag color={status==='P'?'green':status==='A'?'red':'blue'}>{({P:'Present',A:'Absent',OD:'OD'})[status] || 'Unmarked'}</Tag>;}},
    {title:'Source / approval',key:'source',render:(_,row)=>row.reduction_request_id?<><Tag color="purple">Approved reduction #{row.reduction_request_id}</Tag><div>{categoryInfo(row.ReductionRequest?.category)?.label}</div><div>{row.MarkedBy?.userName || 'Warden / admin'}</div></>:row.source || (row.id?'Manual':'No record')},
    ...(view === 'daily' ? [{
      title: 'Record attendance', key: 'actions', width: 280,
      render: (_, row) => {
        if (row.reduction_request_id) return <Typography.Text type="secondary">Managed through reduction approval</Typography.Text>;
        const name = row.person?.userName || row.student_id;
        return <SelectionOptions aria-label={`Attendance for ${name}`}
          optionLabel={label => `${label} for ${name}`} options={attendanceOptions}
          value={changes[row.student_id] ?? row.status ?? null}
          disabled={needsHostel || saving || loading || Boolean(loadError)}
          onChange={status => setChanges(current => ({ ...current, [row.student_id]: status }))} />;
      },
    }] : [])
  ];
  return <div className="module-page warden-page">
    <WorkspaceContextHeader title="Attendance" headingAs="h1" scope={hostelName}
      description={hostelName ? `Record daily attendance for ${hostelName}.` : 'Record daily hostel attendance.'} />
    <div className="warden-page-stack">
    <ScopeAnchor />
    {needsHostel && <Alert persistent type="info" showIcon title="Choose a hostel above to mark attendance. You can still browse all attendance records." />}
    <Alert persistent type="info" showIcon closable title="Attendance records presence; it does not grant reduction"
      description="Absent or OD entries alone do not reduce food charges. Approved reduction requests mark their dates automatically. To correct an approval-linked entry, use Mess Reductions." />
    {loadError && <Alert type="error" showIcon message="Unable to load attendance" description={loadError} />}
    <section className="workspace-data-panel warden-table-panel" aria-label="Attendance roster">
      <div className="workspace-data-toolbar" aria-label="Attendance filters and actions">
      <div className="warden-attendance-filters">
        <label className="flex flex-col gap-2"><span>View</span><Select aria-label="Attendance view" disabled={saving} value={view} onChange={setView} style={{width:'100%'}} options={[{value:'daily',label:'Daily attendance'},{value:'monthly',label:'Monthly attendance'}]} /></label>
        <div className="flex flex-col gap-2">
          <label htmlFor="attendance-period">{view === 'monthly' ? 'Month' : 'Date'}</label>
          {view === 'monthly' ? <MonthStringSelector id="attendance-period" aria-label="Attendance month" disabled={saving}
            value={date.slice(0, 7)} onChange={month => setDate(`${month}-01`)} />
            : <input id="attendance-period" aria-label="Attendance date" disabled={saving} type="date" value={date}
              onChange={event => { if (event.target.value) setDate(event.target.value); }} className="border border-slate-300 px-3 rounded-control h-10 w-full bg-white" />}
        </div>
        <label className="flex flex-col gap-2"><span>Student</span><Input aria-label="Search attendance" placeholder="Search name or roll number" prefix={<Search size={16} aria-hidden="true" />} allowClear value={search} onChange={e=>setSearch(e.target.value)} /></label>
        <Button onClick={load} disabled={saving} loading={loading}>Refresh</Button>
      </div>
      {view==='daily'&&<div className="mt-5 pt-5 border-t border-slate-200 space-y-4">
        <Typography.Text strong>{[hostelName, date].filter(Boolean).join(' · ')}</Typography.Text>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Space wrap size={12}><Button permissionAction="edit" disabled={needsHostel||saving||loading||!!loadError||!editable.length} onClick={()=>markAll('P')}>Present all</Button>
            <Button permissionAction="edit" danger disabled={needsHostel||saving||loading||!!loadError||!editable.length} onClick={()=>markAll('A')}>Absent all</Button></Space>
          <Button permissionAction="edit" type="primary" loading={saving} disabled={saving||loading||!!loadError||!Object.keys(changes).length} onClick={()=>save(Object.entries(changes).map(([student_id,status])=>({student_id:Number(student_id),status})))}>Save attendance ({Object.keys(changes).length})</Button>
        </div>
        <Typography.Paragraph type="secondary" style={{margin:0}}>Present all and Absent all select the entire roster, including students hidden by search or pagination. Adjust individual students, then click Save attendance to confirm. Approved reduction entries stay locked.</Typography.Paragraph>
      </div>}
      </div>
      <div className="workspace-data-note">{students.length} enrolled students · {rows.length} recorded student-days</div>
      <Table key={`${view}:${date}:${search}`} rowKey="key" columns={columns} dataSource={source} loading={loading} scroll={{x:800}}
        pagination={wardenListPagination(view === 'daily' ? 5 : 10, view === 'daily' ? 'students' : 'student-days')} />
    </section>
    {view==='monthly'&&legacy.length>0&&<Card title="Legacy monthly totals"><Alert persistent type="warning" message="These imported totals do not identify individual attendance dates and do not grant reductions." />
      <Table key={date.slice(0, 7)} rowKey="id" dataSource={legacy} scroll={{x:480}} pagination={wardenListPagination(10, 'students')} columns={[{title:'Student',key:'student',render:(_,r)=>r.Student?.userName || r.student_id},{title:'Recorded legacy total',dataIndex:'totalManDays',key:'days'}]} />
    </Card>}
    </div>
  </div>;
}
