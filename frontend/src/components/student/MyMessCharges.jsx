import MomentMonthSelector from '../common/MomentMonthSelector';
import { cornerRadius } from '../../theme/cornerRadius';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Typography, Row, Col, Button, ConfigProvider, Skeleton, Table, Tag, Empty } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { Receipt, CheckCircle2, XCircle, Clock, ChevronLeft, ChevronRight, RefreshCw, Info, Inbox } from 'lucide-react';
import { studentAPI } from '../../services/api';
import moment from 'moment';

const { Title, Text } = Typography;

const ChargeSkeleton = () => (
  <div className="module-page p-8 space-y-6 bg-slate-50 min-h-screen">
    <div className="flex justify-between items-center">
      <Skeleton.Input active style={{ width: 300 }} />
      <Skeleton.Button active style={{ width: 120 }} />
    </div>
    <Row gutter={24}>
      {[...Array(3)].map((_, i) => (
        <Col span={8} key={i}><Skeleton.Button active block style={{ height: 120, borderRadius: cornerRadius.surface }} /></Col>
      ))}
    </Row>
    <Skeleton active paragraph={{ rows: 10 }} />
  </div>
);

const MyMessCharges = () => {
  const [dailyCharges, setDailyCharges] = useState([]);
  const [monthlyFlatFees, setMonthlyFlatFees] = useState([]);
  const [summaryData, setSummaryData] = useState({ dailyRate: 0, manDays: 0, specialFood: 0 });
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState(moment());
  
  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;



  const handleToday = () => {
    setSelectedDate(moment());
    setCurrentPage(1);
  };

  const fetchCharges = useCallback(async () => {
    setLoading(true);
    try {
      const month = selectedDate.month() + 1;
      const year = selectedDate.year();
      const response = await studentAPI.getMyDailyMessCharges({ month, year });
      const data = response.data.data;

      setDailyCharges(data.dailyCharges || []);
      setMonthlyFlatFees(data.monthlySummary.flatFees || []);
      setSummaryData({
        dailyRate: data.monthlySummary.monthlyCalculatedDailyRate || 0,
        manDays: data.monthlySummary.studentTotalManDaysForMonth || 0,
        specialFood: data.monthlySummary.totalMonthlySpecialFoodCost || 0,
        baseDays: data.monthlySummary.baseDays, reductionDays: data.monthlySummary.approvedReductionDays, historicalTotal: data.monthlySummary.historicalFinalAmount, historicalMess: data.monthlySummary.historicalMessAmount
      });
    } catch (error) {
      console.error('Fetch Error:', error);
    } finally {
      setTimeout(() => setLoading(false), 800);
    }
  }, [selectedDate]);

  useEffect(() => { fetchCharges(); }, [fetchCharges]);

  const totalFlatFees = useMemo(() => 
    monthlyFlatFees.reduce((sum, fee) => sum + parseFloat(fee.amount || 0), 0)
  , [monthlyFlatFees]);

  const totalBill = useMemo(() => 
    summaryData.historicalTotal ?? ((summaryData.dailyRate * summaryData.manDays) + summaryData.specialFood + totalFlatFees)
  , [summaryData, totalFlatFees]);

  const columns = [
    {
      title: 'Date',
      dataIndex: 'date',
      key: 'date',
      render: (d) => <Text strong className="text-slate-700">{moment(d).format('DD MMM, ddd')}</Text>
    },
    {
      title: 'Attendance Status',
      dataIndex: 'attendance_status',
      key: 'status',
      render: (status) => {
        const config = {
          P: { color: 'success', text: 'Present', icon: <CheckCircle2 size={12}/> },
          A: { color: 'error', text: 'Absent', icon: <XCircle size={12}/> },
          OD: { color: 'processing', text: 'Institutional OD', icon: <Clock size={12}/> },
          default: { color: 'default', text: 'Unmarked', icon: <Info size={12}/> }
        };
        const s = config[status] || config.default;
        return <Tag icon={s.icon} color={s.color} className="rounded-full border-none px-3 font-bold uppercase text-[9px]">{s.text}</Tag>;
      }
    },
    {
      title: 'Food Charge',
      dataIndex: 'baseMessCharge',
      align: 'right',
      render: (v) => <Text className="text-slate-500">₹{parseFloat(v).toFixed(2)}</Text>
    },
    {
      title: 'Additional Food',
      dataIndex: 'specialFoodCost',
      align: 'right',
      render: (v) => parseFloat(v) > 0 ? <Text className="text-orange-500 font-medium">+ ₹{parseFloat(v).toFixed(2)}</Text> : <Text className="text-slate-300">—</Text>
    },
    {
      title: 'Daily Total',
      dataIndex: 'dailyTotalCharge',
      align: 'right',
      fixed: 'right',
      width: 120,
      render: (v) => (
        <div className="bg-slate-50 px-3 py-1 rounded-control border border-slate-100">
          <Text strong className="text-blue-600">₹{parseFloat(v).toFixed(2)}</Text>
        </div>
      )
    }
  ];

  if (loading) return <ChargeSkeleton />;

  return (
    <ConfigProvider>
      <div className="module-page p-8 bg-slate-50 min-h-screen space-y-6">
        
        {/* Header & Navigation */}
        <div className="module-page-header flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-blue-600 rounded-control shadow-lg shadow-blue-100">
              <Receipt className="text-white" size={24} />
            </div>
            <div>
              <Title level={2} style={{ margin: 0 }}>Official Expenditure Statement</Title>
              <Text type="secondary">Session: {selectedDate.format('MMMM YYYY')}</Text>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <MomentMonthSelector aria-label="Billing month" value={selectedDate} onChange={setSelectedDate} />
            <Button onClick={handleToday} className="rounded-control h-11 border-slate-200 text-slate-500 font-medium">Today</Button>
          </div>
        </div>

        <section className="workspace-data-panel" aria-label="Monthly mess charges">
          <div className="workspace-toolbar workspace-data-toolbar justify-between">
            <Title level={4} style={{ margin: 0 }}>Daily Audit Ledger</Title>
            <div className="workspace-toolbar-actions">
              <Button icon={<RefreshCw size={16} />} onClick={fetchCharges}>Refresh</Button>
              <Button type="primary" onClick={() => window.open("https://www.iobnet.co.in/iobpay/commonpage.do?type=MESS%20FEES", "_blank")}>Pay Mess Fees (IOB)</Button>
            </div>
          </div>
          <WorkspaceTableSummary entries={[
            ['Total payable amount', `₹${totalBill.toFixed(2)}`],
            ['Food daily rate', `₹${summaryData.dailyRate.toFixed(2)}`],
            ['Billable food days', summaryData.manDays],
          ]} />
          <details className="workspace-data-content">
            <summary>Charge breakdown</summary>
            <Alert className="mt-3" type="info" title={`Base days: ${summaryData.baseDays ?? 'Legacy'} · Approved reductions: ${summaryData.reductionDays ?? 'Legacy'}`}
              description="Only approved operational dates reduce food charges. Attendance status does not grant a reduction. Water and other charges are unchanged." />
            <dl className="mt-3 space-y-2">
              <div className="flex justify-between gap-3"><dt>Additional food bill</dt><dd>₹{Number(summaryData.specialFood).toFixed(2)}</dd></div>
              {monthlyFlatFees.map((fee, index) => <div key={index} className="flex justify-between gap-3">
                <dt className="capitalize">{fee.fee_type.replace(/_/g, ' ')}</dt><dd>₹{parseFloat(fee.amount).toFixed(2)}</dd>
              </div>)}
            </dl>
          </details>
          {dailyCharges.length > 0 ? (
            <Table 
              columns={columns} 
              dataSource={dailyCharges} 
              rowKey="id"
              scroll={{ x: 1000 }}
              pagination={{
                current: currentPage,
                pageSize: pageSize,
                onChange: (page) => setCurrentPage(page),
                showSizeChanger: false,
                position: ['bottomCenter'],
                itemRender: (page, type, originalElement) => {
                  if (type === 'prev') return <Button type="text" icon={<ChevronLeft size={14}/>} />;
                  if (type === 'next') return <Button type="text" icon={<ChevronRight size={14}/>} />;
                  return originalElement;
                }
              }}
            />
          ) : (
            <div className="py-24 flex flex-col items-center justify-center bg-white">
              <Empty 
                image={<Inbox size={64} className="text-slate-200" />}
                description={
                  <div className="space-y-1">
                    <Text strong className="text-slate-600 text-lg block">Ledger Not Finalized</Text>
                    <Text className="text-slate-400 block">The accounts office hasn't released data for {selectedDate.format('MMMM YYYY')} yet.</Text>
                  </div>
                }
              />
            </div>
          )}
        </section>
      </div>
    </ConfigProvider>
  );
};

export default MyMessCharges;
