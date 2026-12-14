import React, { useEffect, useState } from 'react';
import { Button, Skeleton, Table, Tag, Typography } from 'antd';
import { CalendarDays, IndianRupee, RefreshCw, Utensils } from 'lucide-react';
import moment from 'moment';
import MomentMonthSelector from '../common/MomentMonthSelector';
import WorkspaceAlert from '../common/WorkspaceAlert';
import Metric from '../ui/Metric';
import Panel from '../ui/Panel';
import { studentAPI } from '../../services/api';
import '../oversight/OversightWorkspace.css';

const { Text } = Typography;
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const attendance = {
  P: { color: 'success', label: 'Present' },
  A: { color: 'error', label: 'Absent' },
  OD: { color: 'processing', label: 'Institutional OD' },
};

const columns = [
  { title: 'Date', dataIndex: 'date', render: date => <Text strong>{moment(date).format('DD MMM, ddd')}</Text> },
  {
    title: 'Attendance status',
    dataIndex: 'attendance_status',
    render: status => <Tag color={attendance[status]?.color}>{attendance[status]?.label ?? 'Unmarked'}</Tag>,
  },
  { title: 'Food charge', dataIndex: 'baseMessCharge', align: 'right', render: amount => rupees.format(amount) },
  {
    title: 'Additional food',
    dataIndex: 'specialFoodCost',
    align: 'right',
    render: amount => Number(amount) > 0 ? rupees.format(amount) : '—',
  },
  {
    title: 'Daily total',
    dataIndex: 'dailyTotalCharge',
    align: 'right',
    render: amount => <Text strong>{rupees.format(amount)}</Text>,
  },
];

const paymentUrl = 'https://www.iobnet.co.in/iobpay/commonpage.do?type=MESS%20FEES';

export default function MyMessCharges({ isTabbed = false }) {
  const Heading = isTabbed ? 'h2' : 'h1';
  const [month, setMonth] = useState(() => moment().format('YYYY-MM'));
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const selectedDate = moment(month, 'YYYY-MM');
  const monthLabel = selectedDate.format('MMMM YYYY');
  const currentResult = result?.month === month && result.refresh === refresh ? result : null;
  const loading = !currentResult;
  const summary = currentResult?.data?.monthlySummary;
  const dailyCharges = currentResult?.data?.dailyCharges ?? [];
  const dailyRate = Number(summary?.monthlyCalculatedDailyRate ?? 0);
  const billableDays = Number(summary?.studentTotalManDaysForMonth ?? 0);
  const specialFood = Number(summary?.totalMonthlySpecialFoodCost ?? 0);
  const flatFees = summary?.flatFees ?? [];
  const totalFlatFees = flatFees.reduce((sum, fee) => sum + Number(fee.amount ?? 0), 0);
  const payable = summary?.historicalFinalAmount ?? (dailyRate * billableDays + specialFood + totalFlatFees);
  const reload = () => setRefresh(value => value + 1);

  useEffect(() => {
    let active = true;
    const [year, monthNumber] = month.split('-').map(Number);
    async function load() {
      try {
        const response = await studentAPI.getMyDailyMessCharges({ month: monthNumber, year });
        if (active) setResult({ month, refresh, data: response.data.data });
      } catch (error) {
        if (active) setResult({ month, refresh, error: error.response?.data?.message || 'Could not load your mess charges.' });
      }
    }
    load();
    return () => { active = false; };
  }, [month, refresh]);

  return (
    <section className="oversight-workspace" aria-labelledby="student-mess-title">
      <header className="oversight-bar">
        <div className="oversight-bar-row">
          <div className="oversight-bar-title">
            <span className="oversight-bar-icon"><Utensils size={20} aria-hidden="true" /></span>
            <div>
              <span className="oversight-role">Student</span>
              <div className="oversight-title-line"><Heading id="student-mess-title">Mess Details</Heading></div>
            </div>
          </div>
          <div className="oversight-bar-controls">
            <MomentMonthSelector aria-label="Billing month" value={selectedDate} onChange={date => setMonth(date.format('YYYY-MM'))} />
            <Button onClick={() => setMonth(moment().format('YYYY-MM'))}>Today</Button>
            <Button aria-label="Refresh mess details" loading={loading} icon={<RefreshCw size={16} aria-hidden="true" />} onClick={reload} />
            <Button type="primary" href={paymentUrl} target="_blank" rel="noopener noreferrer">Pay Mess Fees (IOB)</Button>
          </div>
        </div>
      </header>

      {currentResult?.error ? <WorkspaceAlert type="error" showIcon title={currentResult.error}
        action={<Button onClick={reload}>Retry</Button>} /> : <>
        <section className="oversight-metrics" aria-label="Mess summary">
          <Metric title="Food daily rate" value={rupees.format(dailyRate)} context="Per billable day"
            icon={Utensils} loading={loading} />
          <Metric title="Billable food days" value={billableDays} context={monthLabel}
            icon={CalendarDays} loading={loading} />
          <Metric title="Total payable amount" value={rupees.format(payable)} context={monthLabel}
            icon={IndianRupee} loading={loading} />
        </section>

        <Panel title="Charge breakdown">
          {loading ? <Skeleton active title={false} paragraph={{ rows: 3 }} /> : <>
            <dl className="space-y-2">
              <div className="flex justify-between gap-3"><dt>Base days</dt><dd>{summary?.baseDays ?? 'Legacy'}</dd></div>
              <div className="flex justify-between gap-3"><dt>Approved reductions</dt><dd>{summary?.approvedReductionDays ?? 'Legacy'}</dd></div>
              <div className="flex justify-between gap-3"><dt>Additional food</dt><dd>{rupees.format(specialFood)}</dd></div>
              {flatFees.map((fee, index) => <div key={index} className="flex justify-between gap-3">
                <dt className="capitalize">{fee.fee_type.replace(/_/g, ' ')}</dt><dd>{rupees.format(fee.amount)}</dd>
              </div>)}
            </dl>
            <p className="oversight-context">Only approved operational dates reduce the food charge. Attendance marks are displayed for reference.</p>
          </>}
        </Panel>

        <Panel title="Daily charges" empty={!loading && !dailyCharges.length && {
          title: 'No daily charges available',
          reason: `No daily entries are available for ${monthLabel}.`,
        }}>
          {loading ? <Skeleton active title={false} paragraph={{ rows: 5 }} /> : (
            <Table key={month} columns={columns} dataSource={dailyCharges} rowKey="date"
              scroll={{ x: 620 }} pagination={{ pageSize: 10, showSizeChanger: false, placement: ['bottomCenter'] }} />
          )}
        </Panel>
      </>}
    </section>
  );
}
