import React, { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { message } from '../common/workspaceFeedback';
import { ArrowUpRight } from 'lucide-react';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import { wardenListPagination } from './WardenWorkspace';
import { wardenAPI } from '../../services/api';
import {
  DEPARTMENT_RULE_OPTIONS,
  RULE_ENFORCEMENT_OPTIONS,
} from '../../../../shared/roomAllocationRules';
import { compareRoomPositions, renderRoomRangeOption, roomRangeOption } from './roomRangeOptions';

const { Text } = Typography;

/**
 * Promotes a batch to its next year inside this hostel. Rooms are re-allocated starting at the
 * chosen start room and moving forward (same floor, then higher floors), never below it.
 */
const PromoteBatchPanel = ({ batchOptions, batchesLoading, onPromoted }) => {
  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [batchId, setBatchId] = useState(undefined);
  const [startRoomId, setStartRoomId] = useState(undefined);
  const [endRoomId, setEndRoomId] = useState(undefined);
  const [departmentRule, setDepartmentRule] = useState('any');
  const [ruleEnforcement, setRuleEnforcement] = useState('prefer');
  const [plan, setPlan] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRoomsLoading(true);
    Promise.resolve()
      .then(() => wardenAPI.getRooms())
      .then(response => {
        if (!cancelled) setRooms(response?.data?.data || []);
      })
      .catch(error => {
        if (!cancelled) message.error(error.response?.data?.message || 'Unable to load hostel rooms.');
      })
      .finally(() => {
        if (!cancelled) setRoomsLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  // Only active rooms with a floor can bound a range: the floor decides what "below" means.
  const usableRooms = useMemo(
    () => rooms.filter(room => room.is_active !== false && room.floor != null && room.floor !== '').sort(compareRoomPositions),
    [rooms]
  );
  const startRoom = usableRooms.find(room => room.id === startRoomId);
  const startOptions = usableRooms.map(room => roomRangeOption(room, 'student', true));
  const endOptions = startRoom
    ? usableRooms.filter(room => compareRoomPositions(room, startRoom) >= 0).map(room => roomRangeOption(room, 'student', true))
    : [];

  const resetPlan = () => setPlan(null);
  const payload = (dryRun) => ({
    start_room_id: startRoomId,
    end_room_id: endRoomId ?? null,
    department_rule: departmentRule,
    rule_enforcement: ruleEnforcement,
    dry_run: dryRun,
  });

  const handlePreview = async () => {
    if (!batchId || !startRoomId) return;
    setPreviewing(true);
    try {
      const response = await wardenAPI.promoteBatch(batchId, payload(true));
      setPlan(response.data?.data || null);
    } catch (error) {
      setPlan(null);
      message.error(error.response?.data?.message || 'Unable to preview the promotion.');
    } finally {
      setPreviewing(false);
    }
  };

  const canPromote = Boolean(plan && plan.summary?.assignedCount > 0 && !plan.summary?.unassignedCount && !submitting);

  const handlePromote = () => {
    if (!canPromote) return;
    Modal.confirm({
      title: `Promote batch ${plan.batchName}?`,
      okText: 'Promote Batch',
      content: (
        <Space direction="vertical" size={6}>
          <Text>
            <strong>{plan.summary.assignedCount}</strong> student(s) leave their current rooms and move to rooms{' '}
            {endRoomId ? 'in the selected range' : `from ${startRoom?.room_number} onwards`}.
          </Text>
          <Text type="secondary">Their old rooms become free for the incoming batch. Bills and records are kept.</Text>
        </Space>
      ),
      onOk: async () => {
        setSubmitting(true);
        try {
          const response = await wardenAPI.promoteBatch(batchId, payload(false));
          message.success(response.data?.message || 'Batch promoted.');
          setPlan(null);
          setBatchId(undefined);
          setStartRoomId(undefined);
          setEndRoomId(undefined);
          await onPromoted?.();
        } catch (error) {
          message.error(error.response?.data?.message || 'Batch promotion failed.');
        } finally {
          setSubmitting(false);
        }
      },
    });
  };

  const columns = [
    { title: 'Roll Number', dataIndex: 'roll_number', key: 'roll_number', render: v => v || '—' },
    { title: 'Student Name', dataIndex: 'userName', key: 'userName', render: v => <Text strong>{v}</Text> },
    {
      title: 'Current Room',
      key: 'from',
      render: (_, row) => row.from_room_number ? <Tag>{row.from_room_number}</Tag> : <Tag>No Room</Tag>,
    },
    {
      title: 'New Room',
      key: 'to',
      render: (_, row) => row.status === 'unassigned'
        ? <Tag color="warning">{row.reason || 'No room'}</Tag>
        : <Tag color="blue">{row.room_number} · Floor {row.floor}</Tag>,
    },
  ];
  const planRows = plan ? [...(plan.unassigned || []), ...(plan.assignments || [])] : [];

  return (
    <section className="workspace-data-panel warden-table-panel" aria-label="Batch promotion">
      <WorkspaceToolbar className="workspace-data-toolbar workspace-toolbar-labeled warden-transfer-toolbar">
        <div className="warden-transfer-field">
          <Text strong>Batch to promote</Text>
          <Select
            aria-label="Select batch to promote"
            placeholder="Choose a batch in this hostel"
            loading={batchesLoading}
            value={batchId}
            onChange={(value) => { setBatchId(value); resetPlan(); }}
            options={batchOptions}
            notFoundContent={batchesLoading ? undefined : 'No active batches are assigned to your hostel.'}
          />
        </div>
        <div className="warden-transfer-field">
          <Text strong>Start room</Text>
          <Select
            aria-label="Select start room"
            placeholder="First room for this batch"
            showSearch
            optionFilterProp="label"
            loading={roomsLoading}
            value={startRoomId}
            onChange={(value) => { setStartRoomId(value); setEndRoomId(undefined); resetPlan(); }}
            options={startOptions}
            optionRender={renderRoomRangeOption}
          />
        </div>
        <div className="warden-transfer-field">
          <Text strong>End room (optional)</Text>
          <Select
            aria-label="Select end room"
            placeholder="Up to the last room"
            allowClear
            showSearch
            optionFilterProp="label"
            disabled={!startRoomId}
            value={endRoomId}
            onChange={(value) => { setEndRoomId(value); resetPlan(); }}
            options={endOptions}
            optionRender={renderRoomRangeOption}
          />
        </div>
      </WorkspaceToolbar>
      <div className="warden-transfer-options">
        
        <div className="warden-transfer-rules">
          <div className="warden-transfer-field">
            <Text strong>Department mix</Text>
            <Select value={departmentRule} onChange={(v) => { setDepartmentRule(v); resetPlan(); }} options={DEPARTMENT_RULE_OPTIONS} aria-label="Promotion department rule" />
          </div>
          <div className="warden-transfer-field">
            <Text strong>Rule mode</Text>
            <Select value={ruleEnforcement} onChange={(v) => { setRuleEnforcement(v); resetPlan(); }} options={RULE_ENFORCEMENT_OPTIONS} aria-label="Promotion rule mode" />
          </div>
          <Button
            className="warden-transfer-preview"
            disabled={!batchId || !startRoomId || submitting}
            loading={previewing}
            onClick={handlePreview}
          >
            Preview promotion
          </Button>
          <Button
            type="primary"
            icon={<ArrowUpRight size={16} aria-hidden="true" />}
            disabled={!canPromote}
            loading={submitting}
            onClick={handlePromote}
          >
            Promote Batch
          </Button>
        </div>
        {plan && (
          <div className="warden-transfer-plan" role="status">
            <Text strong>Promotion plan</Text>
            <Tag color="success">{plan.summary?.assignedCount || 0} matched to rooms</Tag>
            <Tag color={plan.summary?.unassignedCount ? 'warning' : 'default'}>
              {plan.summary?.unassignedCount || 0} without a room
            </Tag>
            {plan.summary?.unassignedCount > 0 && (
              <Text type="warning">Choose an earlier start room or a later end room so everyone fits.</Text>
            )}
          </div>
        )}
      </div>
      <Table
        rowKey="student_id"
        size="small"
        scroll={{ x: 580 }}
        columns={columns}
        dataSource={planRows}
        loading={previewing}
        pagination={wardenListPagination(8, 'students')}
        locale={{
          emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Choose a batch and start room, then preview the promotion." />,
        }}
      />
    </section>
  );
};

export default PromoteBatchPanel;
