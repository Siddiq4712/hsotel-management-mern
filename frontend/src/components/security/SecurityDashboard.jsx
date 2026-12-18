import WorkspacePageHeader from '../common/WorkspacePageHeader';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import React, { useState, useEffect, useCallback } from 'react';
import { 
  Card, Typography, Tabs, Table, Tag,
  Button, Input, ConfigProvider, Space, Avatar
} from 'antd';
import Alert from '../common/WorkspaceAlert';
import { message } from '../common/workspaceFeedback';
import { 
  Shield, Key, CheckCircle, LogOut, RefreshCw, Users
} from 'lucide-react';
import api, { outpassAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../context/PermissionContext';
import moment from 'moment';

const { Title, Text } = Typography;

function GateHours(){
  const [gates,setGates]=useState([]);
  const [stale,setStale]=useState(false);
  useEffect(()=>{
    let controller,timer;
    async function update(){
      clearTimeout(timer);
      controller?.abort();
      if(document.hidden)return;
      controller=new AbortController();
      const {signal}=controller;
      try{
        const {data}=await api.get('/exit-movement/gate-status',{signal});
        if(signal.aborted)return;
        setGates(data.data);setStale(false);
        const delay=Math.min(30000,...data.data.filter(g=>g.nextTransition).map(g=>g.nextTransition-g.serverTime+100));
        timer=setTimeout(update,Math.max(300,delay));
      }catch{
        if(!signal.aborted){setStale(true);timer=setTimeout(update,5000);}
      }
    }
    update();
    window.addEventListener('focus',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      clearTimeout(timer);controller?.abort();window.removeEventListener('focus',update);
      document.removeEventListener('visibilitychange',update);
    };
  },[]);
  if(stale)return <p role="alert">Gate verification times unavailable. Retrying…</p>;
  if(!gates.length)return null;
  return <Card><div aria-live="polite">{gates.map(g=><div key={g.hostelId}>
    <strong>{g.name} · Campus exit {g.exit.mode} · Return {g.entry.mode}</strong>
    {g.nextTransition&&<p>Next change {new Date(g.nextTransition).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
  </div>)}</div><Text type="secondary">Scan the student's gate pass to confirm eligibility.</Text></Card>;
}

const SecurityDashboard = ({ onOpenGatePass }) => {
  const { logout } = useAuth();
  const { can } = usePermissions();
  const canViewActivity = can('gate-activity');
  const canViewScanner = can('gate-scan');
  const canScan = can('gate-scan', 'create');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState({ exits: 0, returns: 0, outside: 0 });
  const [recentScans, setRecentScans] = useState([]);
  const [outsideStudents, setOutsideStudents] = useState([]);
  
  // Manual Verification State
  const [qrToken, setQrToken] = useState('');
  const [scanResult, setScanResult] = useState(null);
  const [verifyLoading, setVerifyLoading] = useState(false);

  const fetchData = useCallback(async () => {
    if (!canViewActivity) return;
    setLoading(true);
    setLoadError('');
    try {
      const [activityRes, outsideRes, scansRes] = await Promise.all([
        outpassAPI.getTodayGateActivity(),
        outpassAPI.getStudentsCurrentlyOutside(),
        outpassAPI.getRecentScans()
      ]);

      const activities = activityRes.data?.data || [];
      const outsideList = outsideRes.data?.data || [];
      const scansList = scansRes.data?.data || [];

      const today = moment();
      const exitsToday = activities.filter(a => a.exit_time && moment(a.exit_time).isSame(today, 'day')).length;
      const returnsToday = activities.filter(a => a.return_time && moment(a.return_time).isSame(today, 'day')).length;

      setStats({
        exits: exitsToday,
        returns: returnsToday,
        outside: outsideList.length
      });

      setOutsideStudents(outsideList);
      setRecentScans(scansList.slice(0, 10));
    } catch (error) {
      setLoadError(error.message || 'Could not load gate activity.');
    } finally {
      setLoading(false);
    }
  }, [canViewActivity]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleVerify = async (e) => {
    if (e) e.preventDefault();
    if (!canScan || verifyLoading) return;
    if (!qrToken.trim()) {
      message.warning('Please enter a valid QR Token / Outpass ID');
      return;
    }

    setVerifyLoading(true);
    setScanResult(null);
    try {
      if(/^(HX1|GX1)\./.test(qrToken.trim())&&onOpenGatePass){setQrToken('');onOpenGatePass();return;}
      const res = await outpassAPI.scanOutpassQR(qrToken.trim());
      if (res.data?.success) {
        message.success(res.data.message || 'Verification successful');
        setScanResult({
          success: true,
          message: res.data.message,
          outpass: res.data.data
        });
        setQrToken('');
        fetchData(); // Refresh list and stats
      }
    } catch (error) {
      const errMsg = error.response?.data?.message || error.message || 'Could not verify the outpass.';
      message.error(errMsg);
      setScanResult({
        success: false,
        message: errMsg,
        outpass: error.response?.data?.data
      });
    } finally {
      setVerifyLoading(false);
    }
  };

  const getStatusTag = (status) => {
    const statusMap = {
      pending: { color: 'gold', text: 'PENDING' },
      approved: { color: 'blue', text: 'APPROVED' },
      rejected: { color: 'magenta', text: 'REJECTED' },
      cancelled: { color: 'default', text: 'CANCELLED' },
      outside: { color: 'purple', text: 'OUTSIDE' },
      completed: { color: 'green', text: 'COMPLETED' },
      expired: { color: 'red', text: 'EXPIRED' },
      late_return: { color: 'red', text: 'LATE RETURN' }
    };
    const details = statusMap[status] || { color: 'default', text: String(status).toUpperCase() };
    return <Tag color={details.color} className="rounded-full px-3 py-0.5 border-none font-bold text-[10px] tracking-wider">{details.text}</Tag>;
  };

  const purposeColumn = {
    title: 'Purpose of visit', dataIndex: 'purpose', key: 'purpose',
    render: purpose => purpose?.trim() || 'Not recorded',
  };

  const recentColumns = [
    { 
      title: 'Student Details', 
      key: 'student', 
      render: (_, r) => (
        <Space>
          <Avatar src={r.Student?.profile_picture} icon={<Users size={14} />} />
          <div>
            <Text strong className="block text-slate-700">{r.Student?.userName}</Text>
            <Text type="secondary" className="text-xs">Roll: {r.Student?.roll_number}</Text>
          </div>
        </Space>
      )
    },
    purposeColumn,
    { 
      title: 'Exit Time', 
      dataIndex: 'exit_time', 
      key: 'exit', 
      render: (t) => t ? moment(t).format('LT') : <Text type="secondary" className="text-xs">Not recorded</Text> 
    },
    { 
      title: 'Return Time', 
      dataIndex: 'return_time', 
      key: 'return', 
      render: (t) => t ? moment(t).format('LT') : <Text type="secondary" className="text-xs">Not returned</Text> 
    },
    { title: 'Status', dataIndex: 'status', key: 'status', render: (s) => getStatusTag(s) }
  ];

  const outsideColumns = [
    {
      title: 'Student Details',
      key: 'student',
      render: (_, r) => (
        <Space>
          <Avatar src={r.Student?.profile_picture} icon={<Users size={14} />} />
          <div>
            <Text strong className="block text-slate-700">{r.Student?.userName}</Text>
            <Text type="secondary" className="text-xs">Roll: {r.Student?.roll_number}</Text>
          </div>
        </Space>
      )
    },
    { title: 'Hostel', key: 'hostel', render: (_, r) => r.Student?.Hostel?.name || '—' },
    purposeColumn,
    { title: 'Exited At', dataIndex: 'exit_time', key: 'exit', render: (t) => t ? moment(t).format('lll') : '—' },
    { title: 'Expected Return', dataIndex: 'to_date', key: 'expected', render: (t) => t ? moment(t).format('lll') : '—' },
    { title: 'Status', dataIndex: 'status', key: 'status', render: (s) => getStatusTag(s) }
  ];

  return (
    <ConfigProvider>
      <div className="module-page">
        
        <WorkspacePageHeader title="Security Gate Console" icon={Shield}
          description={`Campus gate · ${moment().format('DD MMM YYYY')}`}>
          <Button icon={<LogOut size={16} />} onClick={logout}>Sign out</Button>
        </WorkspacePageHeader>

        <div className="space-y-4">
            {canViewScanner&&<GateHours/>}
            {/* Manual Verification Form */}
            {canViewScanner && <Card>
              <Title level={4} className="mb-4 flex items-center gap-2">
                <Key size={20} className="text-indigo-600" />
                Verify and log gate activity
              </Title>
              <form onSubmit={handleVerify} className="workspace-toolbar">
                <Input 
                  aria-label="Outpass QR token"
                  placeholder="Enter the outpass QR token"
                  value={qrToken}
                  onChange={(e) => setQrToken(e.target.value)}
                  className="workspace-search"
                  disabled={verifyLoading || !canScan}
                />
                <Button 
                  type="primary" 
                  htmlType="submit" 
                  loading={verifyLoading} 
                  disabled={!canScan}
                >
                  Verify & Log
                </Button>
                {onOpenGatePass&&<Button onClick={onOpenGatePass}>College gate pass scanner</Button>}
              </form>

              {/* Scan result display panel */}
              {scanResult && (
                <div role={scanResult.success ? 'status' : 'alert'} className={`mt-6 p-5 rounded-surface border ${scanResult.success ? 'bg-emerald-50/50 border-emerald-100' : 'bg-rose-50/50 border-rose-100'} transition-all duration-300`}>
                  <div className="flex gap-4 items-start">
                    <div className={`p-2.5 rounded-control ${scanResult.success ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                      <CheckCircle size={20} />
                    </div>
                    <div className="flex-1">
                      <Title level={5} style={{ margin: 0, color: scanResult.success ? '#065f46' : '#991b1b' }}>
                        {scanResult.message}
                      </Title>
                      
                      {scanResult.outpass && (
                        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 bg-white/70 p-4 rounded-surface border border-slate-100">
                          <div>
                            <Text type="secondary" className="text-xs">Student Name</Text>
                            <Text className="block font-bold text-slate-800">{scanResult.outpass.Student?.userName}</Text>
                          </div>
                          <div>
                            <Text type="secondary" className="text-xs">Roll Number</Text>
                            <Text className="block font-bold text-slate-800">{scanResult.outpass.Student?.roll_number}</Text>
                          </div>
                          <div>
                            <Text type="secondary" className="text-xs">Purpose of visit</Text>
                            <Text className="block font-medium text-slate-700">{scanResult.outpass.purpose?.trim() || 'Not recorded'}</Text>
                            {scanResult.outpass.destination && <Text type="secondary" className="text-xs">To: {scanResult.outpass.destination}</Text>}
                          </div>
                          <div>
                            <Text type="secondary" className="text-xs">Expected Return</Text>
                            <Text className="block font-bold text-slate-800">{moment(scanResult.outpass.to_date).format('lll')}</Text>
                          </div>
                          <div>
                            <Text type="secondary" className="text-xs">Log Status</Text>
                            <div className="mt-0.5">{getStatusTag(scanResult.outpass.status)}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </Card>}

          {canViewActivity && <section className="workspace-data-panel" aria-label="Gate records">
            <div className="workspace-toolbar workspace-data-toolbar justify-between">
              <Title level={4} style={{ margin: 0 }}>Gate records</Title>
              <Button icon={<RefreshCw size={16} />} onClick={fetchData} loading={loading}>Refresh</Button>
            </div>
            {loadError && <div className="workspace-data-content"><Alert type="error" showIcon title="Gate activity unavailable"
              description={loadError} action={<Button onClick={fetchData} loading={loading}>Retry</Button>} /></div>}
            <WorkspaceTableSummary entries={[
              ['Students currently outside', loadError || loading ? '—' : stats.outside],
              ['Recorded exits today', loadError || loading ? '—' : stats.exits],
              ['Recorded returns today', loadError || loading ? '—' : stats.returns],
            ]} />
            <Tabs className="workspace-data-tabs" items={[
              { key: 'recent', label: 'Today’s activity', children: <Table rowKey="id" dataSource={loadError ? [] : recentScans}
                columns={recentColumns} pagination={{ pageSize: 10 }} loading={loading} scroll={{ x: 650 }}
                locale={{ emptyText: loadError ? 'Gate scans could not be loaded.' : 'No recent gate scans.' }} /> },
              { key: 'outside', label: 'Currently outside', children: <Table rowKey="id" dataSource={loadError ? [] : outsideStudents}
                columns={outsideColumns} pagination={{ pageSize: 10 }} loading={loading} scroll={{ x: 720 }}
                locale={{ emptyText: loadError ? 'Outside status could not be loaded.' : 'All students are inside.' }} /> },
            ]} />
          </section>}
        </div>
      </div>
    </ConfigProvider>
  );
};

export default SecurityDashboard;
