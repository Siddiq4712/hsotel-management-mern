import MomentMonthSelector from '../common/MomentMonthSelector';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Typography, Button, Space, Select, ConfigProvider, Tag, Table } from 'antd';
import { CheckCircle2, XCircle, Clock, RefreshCw, ArrowUpRight, ArrowDownLeft } from 'lucide-react';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import { studentAPI } from '../../services/api';
import moment from 'moment';

const { Text } = Typography;

const TransactionHistory = () => {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedDate, setSelectedDate] = useState(moment());

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const response = await studentAPI.getTransactions({
        month: selectedDate.month() + 1,
        year: selectedDate.year()
      });
      setTransactions(response.data.data || []);
    } catch (error) {
      console.error('Fetch error:', error);
    } finally {
      setTimeout(() => setLoading(false), 800);
    }
  }, [selectedDate]);

  useEffect(() => { fetchTransactions(); }, [fetchTransactions]);

  const statusConfig = {
    completed: { color: 'success', icon: <CheckCircle2 size={12} />, label: 'Completed' },
    pending: { color: 'warning', icon: <Clock size={12} />, label: 'Pending' },
    failed: { color: 'error', icon: <XCircle size={12} />, label: 'Failed' },
    cancelled: { color: 'default', icon: <XCircle size={12} />, label: 'Cancelled' }
  };

  const filteredTransactions = useMemo(() => {
    if (statusFilter === 'all') return transactions;
    return transactions.filter(t => t.status === statusFilter);
  }, [transactions, statusFilter]);

  const stats = useMemo(() => {
    const total = filteredTransactions.reduce((sum, t) => sum + parseFloat(t.amount), 0);
    return { total, count: filteredTransactions.length };
  }, [filteredTransactions]);

  const columns = [
    {
      title: 'Transaction Details',
      key: 'info',
      render: (_, r) => (
        <Space size={12}>
          <div className={`p-3 rounded-control ${r.transaction_type === 'refund' ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
            {r.transaction_type === 'refund' ? <ArrowDownLeft size={20} /> : <ArrowUpRight size={20} />}
          </div>
          <Space direction="vertical" size={0}>
            <Text strong className="text-slate-700 capitalize">{r.transaction_type}</Text>
            <Text className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">{r.reference_id || 'NO-REF'}</Text>
          </Space>
        </Space>
      )
    },
    {
      title: 'Method',
      dataIndex: 'payment_method',
      render: (m) => <Tag bordered={false} className="rounded-full px-3 text-[10px] font-bold uppercase bg-slate-100">{m?.replace('_', ' ')}</Tag>
    },
    {
      title: 'Date',
      dataIndex: 'createdAt',
      render: (d) => <Text className="text-slate-500 text-xs">{moment(d).format('DD MMM YYYY')}</Text>
    },
    {
      title: 'Status',
      dataIndex: 'status',
      align: 'center',
      render: (s) => (
        <Tag 
          icon={statusConfig[s]?.icon} 
          color={statusConfig[s]?.color} 
          className="rounded-full border-none px-3 font-bold uppercase text-[9px]"
        >
          {statusConfig[s]?.label || s}
        </Tag>
      )
    },
    {
      title: 'Amount',
      dataIndex: 'amount',
      align: 'right',
      render: (amt, r) => (
        <Text strong className={`text-lg ${r.transaction_type === 'refund' ? 'text-emerald-600' : 'text-slate-900'}`}>
          {r.transaction_type === 'refund' ? '+' : '-'} ₹{parseFloat(amt).toFixed(2)}
        </Text>
      )
    }
  ];

  return (
    <ConfigProvider>
      <div className="module-page p-8 bg-slate-50 min-h-screen space-y-6">
        
        <WorkspaceContextHeader headingAs="h1" title="Transaction History"
          description="Review your processed and pending hostel payments."
          actions={<>
            <MomentMonthSelector aria-label="Transaction month" value={selectedDate} onChange={setSelectedDate} />
            <Button onClick={() => setSelectedDate(moment())}>Today</Button>
          </>} />

        <section className="workspace-data-panel" aria-label="Transactions">
          <WorkspaceTableSummary entries={[
            ['Monthly volume', `₹${stats.total.toFixed(2)}`],
            ['Transactions', stats.count],
            ['Success rate', `${transactions.length ? Math.round((transactions.filter(row => row.status === 'completed').length / transactions.length) * 100) : 0}%`],
          ]} />
          <div className="workspace-toolbar workspace-data-toolbar justify-between">
            <Select aria-label="Transaction status" value={statusFilter} onChange={setStatusFilter}
              options={[
                { label: 'All transactions', value: 'all' },
                { label: 'Completed', value: 'completed' },
                { label: 'Pending', value: 'pending' },
                { label: 'Failed', value: 'failed' },
              ]} />
            <Button icon={<RefreshCw size={16} />} onClick={fetchTransactions} loading={loading}>Refresh</Button>
          </div>
          <Table columns={columns} dataSource={filteredTransactions} rowKey="id" loading={loading} scroll={{ x: 620 }}
            pagination={{ pageSize: 8 }} locale={{ emptyText: `No transactions found for ${selectedDate.format('MMMM YYYY')}.` }} />
        </section>
      </div>
    </ConfigProvider>
  );
};

export default TransactionHistory;
