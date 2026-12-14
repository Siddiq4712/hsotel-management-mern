import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Empty, Input, Modal, Space, Table, Tabs, Tag, Typography } from 'antd';
import moment from 'moment';
import { Check, FileText, RefreshCw, Users, X } from 'lucide-react';
import { tutorAPI } from '../../services/api';
import WorkspacePageHeader from '../common/WorkspacePageHeader';
import WorkspaceAlert from '../common/WorkspaceAlert';
import { WorkflowStepsTags } from '../common/WorkflowStageBadge';
import { categoryInfo } from '../../utils/reductionOptions';

const { Text } = Typography;

export default function TutorDashboard() {
  const { message } = useWorkspaceFeedback();
  const [data, setData] = useState({ students: [], outpasses: [], leaves: [], reductions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await tutorAPI.getDashboard();
      setData(res.data?.data || { students: [], outpasses: [], leaves: [], reductions: [] });
    } catch (err) {
      setError(err.message || 'Unable to load tutor approvals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const combined = useMemo(() => {
    const mapRow = (entityType, row) => {
      const tutorStep = (row.ApprovalSteps || []).find(s => s.stage === 'tutor');
      const awaitingTutor = (row.awaiting_stages || []).includes('tutor');
      return {
        key: `${entityType}-${row.id}`,
        entityType,
        raw: row,
        id: row.id,
        student: row.Student,
        hostel: row.Hostel?.name || '—',
        tutorStep,
        awaitingTutor,
        createdAt: row.createdAt,
        summary: entityType === 'outpass'
          ? `${row.purpose} · To ${row.destination}`
          : entityType === 'leave'
            ? `${row.leave_type} leave · ${row.reason}`
            : `${categoryInfo(row.category)?.label || row.category} · ${row.reason}`,
        period: entityType === 'outpass'
          ? `${moment(row.from_date).format('DD MMM, h:mm A')} → ${moment(row.to_date).format('DD MMM, h:mm A')}`
          : `${moment(row.from_date).format('DD MMM YYYY')} → ${moment(row.to_date).format('DD MMM YYYY')}`,
      };
    };
    return [
      ...data.outpasses.map(r => mapRow('outpass', r)),
      ...data.leaves.map(r => mapRow('leave', r)),
      ...data.reductions.map(r => mapRow('reduction', r)),
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }, [data]);

  const pendingItems = useMemo(() => combined.filter(item => item.awaitingTutor), [combined]);

  const openDocument = async (entityType, id, name) => {
    try {
      const res = entityType === 'leave' ? await tutorAPI.leaveDocument(id) : await tutorAPI.reductionDocument(id);
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      message.error(err.message || `Could not open ${name || 'document'}.`);
    }
  };

  const confirmDecision = async () => {
    if (!modal || saving) return;
    setSaving(true);
    try {
      await tutorAPI.decideRequest(modal.item.entityType, modal.item.id, {
        decision: modal.decision,
        remarks: remarks.trim() || undefined,
      });
      message.success(`Request ${modal.decision}.`);
      setModal(null);
      setRemarks('');
      await load();
    } catch (err) {
      message.error(err.response?.data?.message || err.message || 'Could not save decision.');
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: 'Type',
      dataIndex: 'entityType',
      width: 120,
      render: t => <Tag color={t === 'outpass' ? 'blue' : t === 'leave' ? 'purple' : 'cyan'}>{t === 'outpass' ? 'Gate Pass' : t === 'leave' ? 'Leave' : 'Reduction'}</Tag>,
    },
    {
      title: 'Student',
      key: 'student',
      render: (_, r) => (
        <>
          <Text strong>{r.student?.userName || 'Student'}</Text>
          <div className="text-xs text-slate-500">{r.student?.roll_number} · {r.hostel}</div>
        </>
      ),
    },
    {
      title: 'Details',
      key: 'details',
      render: (_, r) => (
        <div>
          <div>{r.summary}</div>
          <div className="text-xs text-slate-500">{r.period}</div>
          {r.raw.document && (
            <Button type="link" size="small" icon={<FileText size={13} />} className="px-0" onClick={() => openDocument(r.entityType, r.id, r.raw.document.name)}>
              View {r.raw.document.name}
            </Button>
          )}
        </div>
      ),
    },
    {
      title: 'Workflow Stages',
      key: 'stages',
      render: (_, r) => <WorkflowStepsTags steps={r.raw.ApprovalSteps} />,
    },
    {
      title: 'Action',
      key: 'action',
      align: 'right',
      render: (_, r) => r.awaitingTutor ? (
        <Space>
          <Button type="primary" size="small" icon={<Check size={14} />} onClick={() => { setModal({ item: r, decision: 'approved' }); setRemarks(''); }}>
            Approve
          </Button>
          <Button danger size="small" icon={<X size={14} />} onClick={() => { setModal({ item: r, decision: 'rejected' }); setRemarks(''); }}>
            Reject
          </Button>
        </Space>
      ) : (
        <Text type="secondary" className="text-xs capitalize">{r.tutorStep?.status?.replace('_', ' ') || r.raw.status}</Text>
      ),
    },
  ];

  return (
    <section className="module-page p-6" aria-labelledby="tutor-title">
      <WorkspacePageHeader
        id="tutor-title"
        title="Tutor Approvals"
        description="Review Gate Pass, Leave, and Mess Reduction requests from your assigned IMS hostellers."
      >
        <Button icon={<RefreshCw size={15} />} onClick={load} loading={loading}>Refresh</Button>
      </WorkspacePageHeader>

      {error && <div className="mb-4"><WorkspaceAlert type="error" showIcon title={error} /></div>}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <Card className="rounded-surface">
          <Text type="secondary" className="text-xs">Assigned Hostellers</Text>
          <div className="text-2xl font-bold text-slate-800 mt-1 flex items-center gap-2"><Users size={18} />{data.students.length}</div>
        </Card>
        <Card className="rounded-surface">
          <Text type="secondary" className="text-xs">Awaiting Your Approval</Text>
          <div className="text-2xl font-bold text-amber-600 mt-1">{pendingItems.length}</div>
        </Card>
        <Card className="rounded-surface">
          <Text type="secondary" className="text-xs">Total Tutor-Gated Requests</Text>
          <div className="text-2xl font-bold text-slate-800 mt-1">{combined.length}</div>
        </Card>
      </div>

      <Card className="rounded-surface">
        <Tabs
          items={[
            {
              key: 'pending',
              label: `Pending (${pendingItems.length})`,
              children: <Table rowKey="key" loading={loading} dataSource={pendingItems} columns={columns} scroll={{ x: 820 }} locale={{ emptyText: <Empty description="No requests awaiting tutor approval." /> }} />,
            },
            {
              key: 'all',
              label: `All Requests (${combined.length})`,
              children: <Table rowKey="key" loading={loading} dataSource={combined} columns={columns} scroll={{ x: 820 }} />,
            },
            {
              key: 'students',
              label: `My Hostellers (${data.students.length})`,
              children: (
                <Table
                  rowKey="userId"
                  loading={loading}
                  dataSource={data.students}
                  columns={[
                    { title: 'Roll Number', dataIndex: 'roll_number' },
                    { title: 'Student Name', dataIndex: 'userName' },
                    { title: 'Hostel', render: (_, s) => s.Hostel?.name || '—' },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(modal)}
        title={modal ? `${modal.decision === 'approved' ? 'Approve' : 'Reject'} ${modal.item.entityType} #${modal.item.id}` : ''}
        onCancel={() => !saving && setModal(null)}
        onOk={confirmDecision}
        confirmLoading={saving}
        okText={modal?.decision === 'approved' ? 'Confirm Approval' : 'Confirm Rejection'}
        okButtonProps={{ danger: modal?.decision === 'rejected' }}
      >
        {modal && (
          <div className="space-y-3">
            <Text className="block">{modal.item.student?.userName} ({modal.item.student?.roll_number})</Text>
            <Text type="secondary" className="block text-xs">{modal.item.summary}</Text>
            <Input.TextArea
              rows={3}
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              placeholder="Optional remarks for student and warden..."
            />
          </div>
        )}
      </Modal>
    </section>
  );
}
