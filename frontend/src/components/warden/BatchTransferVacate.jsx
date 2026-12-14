import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography} from 'antd';
import { message } from '../common/workspaceFeedback';
import { ArrowUpRight, DoorOpen, MoveRight, RefreshCw, Search } from 'lucide-react';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import SelectionOptions from '../common/SelectionOptions';
import WardenWorkspace, { useWardenHostelName, wardenListPagination } from './WardenWorkspace';
import PromoteBatchPanel from './PromoteBatchPanel';
import { useAuth } from '../../context/AuthContext';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import { wardenAPI } from '../../services/api';
import {
  DEPARTMENT_RULE_OPTIONS,
  FILL_STRATEGY_OPTIONS,
  RULE_ENFORCEMENT_OPTIONS,
} from '../../../../shared/roomAllocationRules';

const { Text } = Typography;

const formatRoomLabel = (student) => {
  if (student?.room_number) return `Room ${student.room_number}`;
  if (student?.RoomAllotment?.HostelRoom?.room_number) return `Room ${student.RoomAllotment.HostelRoom.room_number}`;
  if (student?.tbl_RoomAllotments?.[0]?.HostelRoom?.room_number) {
    return `Room ${student.tbl_RoomAllotments[0].HostelRoom.room_number}`;
  }
  return null;
};

const getStudentId = (student) => student?.userId ?? student?.student_id ?? student?.id;

const BatchTransferVacate = () => {
  const hostelName = useWardenHostelName();
  const { user } = useAuth();
  const staff = useStaffWorkspace();
  const hostelId = Number(staff?.hostel?.id ?? user?.hostelId ?? user?.hostel_id ?? user?.hostel?.id ?? user?.Hostel?.id);
  const [batches, setBatches] = useState([]);
  const [hostels, setHostels] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Transfer Batch state
  const [transferBatchId, setTransferBatchId] = useState(undefined);
  const [targetHostelId, setTargetHostelId] = useState(undefined);
  const [vacateRoomsOnTransfer, setVacateRoomsOnTransfer] = useState(true);
  const [autoAllocateOnTransfer, setAutoAllocateOnTransfer] = useState(false);
  const [transferFillStrategy, setTransferFillStrategy] = useState('fill_first');
  const [transferDepartmentRule, setTransferDepartmentRule] = useState('any');
  const [transferRuleEnforcement, setTransferRuleEnforcement] = useState('prefer');
  const [transferRoomPlan, setTransferRoomPlan] = useState(null);
  const [transferPlanLoading, setTransferPlanLoading] = useState(false);
  const [transferPreview, setTransferPreview] = useState(null);
  const [transferPreviewLoading, setTransferPreviewLoading] = useState(false);

  // Vacate Students state
  const [vacateMode, setVacateMode] = useState('individual');
  const [vacateScope, setVacateScope] = useState('hostel');
  const [vacateBatchId, setVacateBatchId] = useState(undefined);
  const [vacatePreview, setVacatePreview] = useState(null);
  const [vacatePreviewLoading, setVacatePreviewLoading] = useState(false);
  const [vacatePreviewRevision, setVacatePreviewRevision] = useState(0);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [batchFilter, setBatchFilter] = useState(undefined);
  const [onlyWithRoom, setOnlyWithRoom] = useState(false);

  const loadWorkspaceData = useCallback(async () => {
    setLoading(true);
    try {
      const [batchesRes, hostelsRes, studentsRes] = await Promise.all([
        wardenAPI.getSessions(),
        wardenAPI.getHostels(),
        wardenAPI.getStudents()
      ]);
      setBatches(batchesRes.data?.data || []);
      setHostels(hostelsRes.data?.data || []);
      setStudents(studentsRes.data?.data || []);
    } catch (error) {
      message.error(error.response?.data?.message || 'Unable to load batch and student records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  const loadBatchPreview = useCallback(async (batchId, setPreview, setPreviewLoading) => {
    if (!batchId) {
      setPreview(null);
      return;
    }
    setPreviewLoading(true);
    try {
      const response = await wardenAPI.getBatchTransferPreview(batchId);
      setPreview(response.data?.data || null);
    } catch (error) {
      setPreview(null);
      message.error(error.response?.data?.message || 'Unable to load batch preview.');
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const hostelBatches = batches.filter((batch) => hostelId > 0 && Number(batch.hostel_id) === hostelId);
  const selectedTransferBatch = hostelBatches.find((batch) => batch.id === transferBatchId);
  const selectedTransferBatchId = selectedTransferBatch?.id;
  const currentTransferPreview = Number(transferPreview?.batch?.id) === Number(selectedTransferBatchId)
    ? transferPreview : null;
  const selectedVacateBatch = hostelBatches.find((batch) => batch.id === vacateBatchId);
  const selectedVacateBatchId = selectedVacateBatch?.id;
  const currentVacatePreview = Number(vacatePreview?.batch?.id) === Number(selectedVacateBatchId)
    && Number(vacatePreview?.batch?.hostel_id) === hostelId ? vacatePreview : null;
  const canVacateBatch = Boolean(currentVacatePreview?.summary?.activeStudents > 0
    && !vacatePreviewLoading && !loading && !submitting);

  useEffect(() => {
    loadBatchPreview(selectedTransferBatchId, setTransferPreview, setTransferPreviewLoading);
  }, [selectedTransferBatchId, loadBatchPreview]);

  useEffect(() => {
    setVacatePreview(null);
    const needsPreview = vacateMode === 'batch' && Boolean(selectedVacateBatchId);
    setVacatePreviewLoading(needsPreview);
    if (!needsPreview) return;

    let cancelled = false;
    wardenAPI.getBatchTransferPreview(selectedVacateBatchId)
      .then(response => {
        if (!cancelled) setVacatePreview(response.data?.data || null);
      })
      .catch(error => {
        if (!cancelled) message.error(error.response?.data?.message || 'Unable to load batch preview.');
      })
      .finally(() => {
        if (!cancelled) setVacatePreviewLoading(false);
      });
    return () => { cancelled = true; };
  }, [vacateMode, selectedVacateBatchId, hostelId, vacatePreviewRevision]);

  const refreshWorkspace = () => {
    setVacatePreview(null);
    setVacatePreviewRevision(revision => revision + 1);
    return loadWorkspaceData();
  };

  const destinationHostelOptions = useMemo(() => {
    const currentHostelId = selectedTransferBatch?.hostel_id;
    const batchGender = String(selectedTransferBatch?.gender || '').toLowerCase();
    return hostels
      .filter((h) => !currentHostelId || Number(h.id) !== Number(currentHostelId))
      // Only offer hostels for the batch's gender; hostels with no known gender stay available.
      .filter((h) => !batchGender || !h.genders?.length || h.genders.includes(batchGender))
      .map((h) => ({
        value: h.id,
        label: h.freeBeds != null ? `${h.name} · ${h.freeBeds} student ${h.freeBeds === 1 ? 'bed' : 'beds'} free` : h.name,
      }));
  }, [hostels, selectedTransferBatch]);

  const targetHostelCapacity = useMemo(() => {
    const hostel = hostels.find((h) => Number(h.id) === Number(targetHostelId));
    return hostel && hostel.totalBeds != null ? hostel : null;
  }, [hostels, targetHostelId]);

  const filteredStudents = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return students.filter((student) => {
      if (batchFilter && Number(student.session_id) !== Number(batchFilter)) return false;
      const roomLabel = formatRoomLabel(student);
      if (onlyWithRoom && !roomLabel) return false;
      if (!query) return true;
      return [student.userName, student.roll_number, student.userMail, student.batch, roomLabel]
        .some((val) => String(val || '').toLowerCase().includes(query));
    });
  }, [students, batchFilter, onlyWithRoom, searchTerm]);

  const handlePreviewBatchTransferRooms = async () => {
    if (!selectedTransferBatch || !targetHostelId) return;
    setTransferPlanLoading(true);
    try {
      const response = await wardenAPI.transferBatch(selectedTransferBatch.id, {
        target_hostel_id: targetHostelId,
        vacate_rooms: vacateRoomsOnTransfer,
        auto_allocate_rooms: true,
        fill_strategy: transferFillStrategy,
        department_rule: transferDepartmentRule,
        rule_enforcement: transferRuleEnforcement,
        dry_run: true,
      });
      setTransferRoomPlan(response.data?.data?.allocationPlan || null);
    } catch (error) {
      message.error(error.response?.data?.message || 'Unable to preview destination room allocation.');
    } finally {
      setTransferPlanLoading(false);
    }
  };

  const handleTransferBatch = () => {
    if (!selectedTransferBatch || !targetHostelId) return;
    const targetHostel = hostels.find((h) => Number(h.id) === Number(targetHostelId));
    const studentCount = currentTransferPreview?.summary?.activeStudents ?? selectedTransferBatch.student_count ?? 0;
    const occupiedRooms = currentTransferPreview?.summary?.occupiedRooms ?? 0;

    if (occupiedRooms > 0 && !vacateRoomsOnTransfer) {
      message.warning(`${occupiedRooms} student(s) still have active rooms. Enable automatic room vacation to transfer this batch.`);
      return;
    }

    Modal.confirm({
      title: `Transfer batch ${selectedTransferBatch.name}?`,
      content: (
        <Space direction="vertical" size={6}>
          <Text>
            Move <strong>{studentCount}</strong> active student(s) from{' '}
            <strong>{selectedTransferBatch.hostel_name || hostelName || 'current hostel'}</strong> to{' '}
            <strong>{targetHostel?.name || 'selected hostel'}</strong>.
          </Text>
          {occupiedRooms > 0 && (
            <Text type="warning">
              {occupiedRooms} active room allotment(s) in the current hostel will be vacated automatically.
            </Text>
          )}
          {vacateRoomsOnTransfer && autoAllocateOnTransfer && (
            <Text type="success">
              Rooms in {targetHostel?.name || 'destination hostel'} will be auto-allotted during transfer.
            </Text>
          )}
          <Text type="secondary">Historical mess bills, attendance, and payments will be preserved.</Text>
        </Space>
      ),
      okText: 'Confirm Transfer',
      onOk: async () => {
        setSubmitting(true);
        try {
          const payload = {
            target_hostel_id: targetHostelId,
            vacate_rooms: vacateRoomsOnTransfer,
            ...(vacateRoomsOnTransfer && autoAllocateOnTransfer ? {
              auto_allocate_rooms: true,
              fill_strategy: transferFillStrategy,
              department_rule: transferDepartmentRule,
              rule_enforcement: transferRuleEnforcement,
            } : {}),
          };
          const response = await wardenAPI.transferBatch(selectedTransferBatch.id, payload);
          message.success(response.data?.message || 'Batch transferred successfully.');
          setTransferBatchId(undefined);
          setTargetHostelId(undefined);
          setTransferPreview(null);
          setTransferRoomPlan(null);
          await loadWorkspaceData();
        } catch (error) {
          message.error(error.response?.data?.message || 'Batch transfer failed.');
        } finally {
          setSubmitting(false);
        }
      }
    });
  };

  const executeVacate = async ({ mode, studentIds = [], batchId = null }) => {
    setSubmitting(true);
    try {
      const response = await wardenAPI.vacateStudents({
        mode,
        student_ids: studentIds,
        batch_id: batchId,
        vacate_scope: vacateScope
      });
      message.success(response.data?.message || 'Vacate completed successfully.');
      setSelectedStudentIds([]);
      if (mode === 'batch') {
        setVacateBatchId(undefined);
        setVacatePreview(null);
      }
      await loadWorkspaceData();
    } catch (error) {
      message.error(error.response?.data?.message || 'Unable to vacate student(s).');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmVacateIndividual = (ids) => {
    if (!ids.length) return;
    const isRoomOnly = vacateScope === 'room_only';
    Modal.confirm({
      title: isRoomOnly
        ? `Vacate rooms for ${ids.length} student(s)?`
        : `Vacate ${ids.length} student(s) from hostel?`,
      okType: 'danger',
      okText: isRoomOnly ? 'Vacate Rooms' : 'Vacate Students',
      content: (
        <Space direction="vertical" size={6}>
          <Text>
            {isRoomOnly
              ? 'Active room allotments will be released and room occupancy updated. Students remain active in the hostel.'
              : 'Active room allotments will be released, enrollments set to inactive, and student accounts deactivated.'}
          </Text>
          <Text type="secondary">Historical mess bills, attendance, and payment records will be preserved.</Text>
        </Space>
      ),
      onOk: () => executeVacate({ mode: 'individual', studentIds: ids })
    });
  };

  const confirmVacateBatch = () => {
    if (!canVacateBatch) return;
    const { activeStudents: count, occupiedRooms: occupied, studentsWithDues: duesCount } = currentVacatePreview.summary;
    const isRoomOnly = vacateScope === 'room_only';

    Modal.confirm({
      title: isRoomOnly
        ? `Vacate all rooms for batch ${selectedVacateBatch.name}?`
        : `Vacate entire batch ${selectedVacateBatch.name}?`,
      okType: 'danger',
      okText: isRoomOnly ? 'Vacate Batch Rooms' : 'Vacate Entire Batch',
      content: (
        <Space direction="vertical" size={6}>
          <Text>
            This affects <strong>{count}</strong> active student(s) and releases <strong>{occupied}</strong> occupied room(s).
          </Text>
          {duesCount > 0 && (
            <Text type="warning">
              Warning: {duesCount} student(s) in this batch still have remaining dues recorded.
            </Text>
          )}
          <Text type="secondary">
            {isRoomOnly
              ? 'Students will remain enrolled in the hostel without room assignments.'
              : 'All active enrollments and student logins in this batch will be deactivated. Historical records are preserved.'}
          </Text>
        </Space>
      ),
      onOk: () => executeVacate({ mode: 'batch', batchId: selectedVacateBatch.id })
    });
  };

  const previewColumns = [
    { title: 'Roll Number', dataIndex: 'roll_number', key: 'roll_number', render: (v) => v || '—' },
    { title: 'Student Name', dataIndex: 'userName', key: 'userName', render: (name) => <Text strong>{name}</Text> },
    {
      title: 'Current Room',
      key: 'room',
      render: (_, row) => row.has_room ? <Tag color="blue">Room {row.room_number}</Tag> : <Tag>No Room</Tag>
    },
    {
      title: 'Remaining Dues',
      dataIndex: 'remaining_dues',
      key: 'remaining_dues',
      align: 'right',
      render: (val) => Number(val || 0) > 0 ? <Tag color="orange">₹{Number(val).toFixed(0)}</Tag> : '₹0'
    }
  ];

  const individualColumns = [
    { title: 'Roll Number', dataIndex: 'roll_number', key: 'roll_number', render: (v) => v || '—' },
    { title: 'Student Name', dataIndex: 'userName', key: 'userName', render: (name) => <Text strong>{name}</Text> },
    { title: 'Batch', dataIndex: 'batch', key: 'batch', render: (v) => v ? <Tag>{v}</Tag> : '—' },
    {
      title: 'Room',
      key: 'room',
      render: (_, record) => {
        const room = formatRoomLabel(record);
        return room ? <Tag color="blue">{room}</Tag> : <Tag>Unassigned</Tag>;
      }
    },
    {
      title: 'Action',
      key: 'action',
      align: 'right',
      render: (_, record) => {
        const id = getStudentId(record);
        const hasRoom = Boolean(formatRoomLabel(record));
        return (
          <Button
            danger
            size="small"
            disabled={submitting || (vacateScope === 'room_only' && !hasRoom)}
            onClick={() => confirmVacateIndividual([id])}
          >
            {vacateScope === 'room_only' ? 'Vacate Room' : 'Vacate'}
          </Button>
        );
      }
    }
  ];

  const hostelBatchOptions = hostelBatches.map((batch) => ({
    value: batch.id,
    label: `${batch.name} (${(batch.college || 'nec').toUpperCase()} · ${batch.gender || 'N/A'}) — ${batch.student_count ?? 0} students`
  }));

  const renderBatchPreview = (batchId, preview, previewLoading, emptyText) => (
    <>
      {preview && !previewLoading && (
        <WorkspaceTableSummary entries={[
          ['Active students', preview.summary.activeStudents],
          ['Occupied rooms', preview.summary.occupiedRooms],
          ['Students with dues', preview.summary.studentsWithDues],
          ['Total remaining dues', `₹${Number(preview.summary.totalRemainingDues).toLocaleString('en-IN')}`],
        ]} />
      )}
      <Table
        rowKey="student_id"
        size="small"
        scroll={{ x: 580 }}
        columns={previewColumns}
        dataSource={previewLoading ? [] : preview?.students ?? []}
        loading={previewLoading}
        pagination={wardenListPagination(8, 'students')}
        locale={{
          emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={
            !batchId ? emptyText : preview ? 'No active students in this batch.' : 'Batch preview unavailable.'
          } />
        }}
      />
    </>
  );

  const tabItems = [
    {
      key: 'transfer',
      label: (
        <span className="warden-transfer-tab-label">
          <MoveRight size={16} aria-hidden="true" />
          <span>Transfer Batch</span>
        </span>
      ),
      children: (
        <section className="workspace-data-panel warden-table-panel" aria-label="Batch transfer">
          <WorkspaceToolbar className="workspace-data-toolbar workspace-toolbar-labeled warden-transfer-toolbar">
            <div className="warden-transfer-field">
              <Text strong>Source batch</Text>
              <Select
                aria-label="Select batch to transfer"
                placeholder="Choose a batch in this hostel"
                loading={loading}
                value={selectedTransferBatchId}
                onChange={(value) => {
                  setTransferBatchId(value);
                  setTargetHostelId(undefined);
                }}
                options={hostelBatchOptions}
                notFoundContent={loading ? undefined : 'No active batches are assigned to your hostel.'}
              />
            </div>
            <div className="warden-transfer-arrow" aria-hidden="true"><MoveRight size={18} /></div>
            <div className="warden-transfer-field">
              <Text strong>Destination hostel</Text>
              <Select
                aria-label="Select destination hostel"
                placeholder="Choose target hostel"
                disabled={!selectedTransferBatch}
                value={targetHostelId}
                onChange={setTargetHostelId}
                options={destinationHostelOptions}
              />
              {targetHostelCapacity && (
                <div className="warden-capacity" role="status">
                  <span><strong>{targetHostelCapacity.availableRooms}</strong> of {targetHostelCapacity.eligibleRooms ?? targetHostelCapacity.totalRooms} student rooms with free beds</span>
                  <span className="warden-capacity-sep" aria-hidden="true">·</span>
                  <span><strong>{targetHostelCapacity.freeBeds}</strong> of {targetHostelCapacity.eligibleBeds ?? targetHostelCapacity.totalBeds} student beds free</span>
                  {selectedTransferBatch?.student_count > targetHostelCapacity.freeBeds && (
                    <Tag color="warning" className="warden-capacity-warn">
                      Not enough beds for {selectedTransferBatch.student_count} students
                    </Tag>
                  )}
                  <div className="warden-capacity-bar" aria-hidden="true">
                    <span style={{ width: `${targetHostelCapacity.eligibleOccupancyRate ?? 0}%` }} />
                  </div>
                </div>
              )}
            </div>
            <div className="workspace-toolbar-actions">
              <Button
                type="primary"
                icon={<MoveRight size={16} aria-hidden="true" />}
                disabled={!selectedTransferBatch || !targetHostelId || submitting}
                loading={submitting}
                onClick={handleTransferBatch}
              >
                Transfer Batch
              </Button>
            </div>
          </WorkspaceToolbar>
          {selectedTransferBatch && (
            <div className="warden-transfer-options">
              <div>
                <Text strong className="warden-transfer-options-title">Room handling</Text>
                <Text type="secondary">Choose what happens to rooms when this batch moves.</Text>
              </div>
              <div className="warden-transfer-checks">
                <Checkbox
                  className={`warden-option-card${vacateRoomsOnTransfer ? ' is-checked' : ''}`}
                  checked={vacateRoomsOnTransfer}
                  onChange={(event) => setVacateRoomsOnTransfer(event.target.checked)}
                >
                  <span className="warden-option-title">Release current rooms</span>
                  <span className="warden-option-desc">
                    Free the batch's active rooms in {selectedTransferBatch?.hostel_name || hostelName || 'the current hostel'}.
                  </span>
                </Checkbox>
                {vacateRoomsOnTransfer && (
                  <Checkbox
                    className={`warden-option-card${autoAllocateOnTransfer ? ' is-checked' : ''}`}
                    checked={autoAllocateOnTransfer}
                    onChange={(event) => { setAutoAllocateOnTransfer(event.target.checked); setTransferRoomPlan(null); }}
                  >
                    <span className="warden-option-title">Auto-allocate in destination</span>
                    <span className="warden-option-desc">Assign rooms in the new hostel using the rules below.</span>
                  </Checkbox>
                )}
              </div>
              {vacateRoomsOnTransfer && autoAllocateOnTransfer && (
                <div className="warden-transfer-rules">
                  <div className="warden-transfer-field">
                    <Text strong>Department mix</Text>
                    <Select value={transferDepartmentRule} onChange={setTransferDepartmentRule} options={DEPARTMENT_RULE_OPTIONS} aria-label="Transfer department rule" />
                  </div>
                  <div className="warden-transfer-field">
                    <Text strong>Fill order</Text>
                    <Select value={transferFillStrategy} onChange={setTransferFillStrategy} options={FILL_STRATEGY_OPTIONS} aria-label="Transfer fill strategy" />
                  </div>
                  <div className="warden-transfer-field">
                    <Text strong>Rule mode</Text>
                    <Select value={transferRuleEnforcement} onChange={setTransferRuleEnforcement} options={RULE_ENFORCEMENT_OPTIONS} aria-label="Transfer rule mode" />
                  </div>
                  <Button
                    className="warden-transfer-preview"
                    disabled={!targetHostelId || submitting}
                    loading={transferPlanLoading}
                    onClick={handlePreviewBatchTransferRooms}
                  >
                    Preview destination rooms
                  </Button>
                </div>
              )}
              {transferRoomPlan && (
                <div className="warden-transfer-plan" role="status">
                  <Text strong>Destination plan</Text>
                  <Tag color="success">{transferRoomPlan.summary?.assignedCount || 0} matched to rooms</Tag>
                  <Tag color={transferRoomPlan.summary?.unassignedCount ? 'warning' : 'default'}>
                    {transferRoomPlan.summary?.unassignedCount || 0} unassigned
                  </Tag>
                </div>
              )}
            </div>
          )}
          {renderBatchPreview(
            selectedTransferBatchId,
            currentTransferPreview,
            Boolean(selectedTransferBatchId && transferPreviewLoading),
            'Choose a source batch to preview its students.'
          )}
        </section>
      )
    },
    {
      key: 'promote',
      label: (
        <span className="warden-transfer-tab-label">
          <ArrowUpRight size={16} aria-hidden="true" />
          <span>Promote Batch</span>
        </span>
      ),
      children: (
        <PromoteBatchPanel batchOptions={hostelBatchOptions} batchesLoading={loading} onPromoted={loadWorkspaceData} />
      )
    },
    {
      key: 'vacate',
      label: (
        <span className="warden-transfer-tab-label">
          <DoorOpen size={16} aria-hidden="true" />
          <span>Vacate Students</span>
        </span>
      ),
      children: (
        <section className="workspace-data-panel warden-table-panel" aria-label="Student vacate">
          <WorkspaceToolbar className="workspace-data-toolbar workspace-toolbar-labeled warden-vacate-options">
            <div className="warden-transfer-field">
              <Text strong>Vacate mode</Text>
              <SelectionOptions
                aria-label="Vacate mode"
                value={vacateMode}
                onChange={(mode) => {
                  setVacateMode(mode);
                  setSelectedStudentIds([]);
                }}
                options={[{ value: 'individual', label: 'Individual Students' }, { value: 'batch', label: 'Whole Batch' }]}
              />
            </div>
            <div className="warden-transfer-field">
              <Text strong>Vacate scope</Text>
              <SelectionOptions aria-label="Vacate scope" value={vacateScope} onChange={setVacateScope}
                options={[{ value: 'hostel', label: 'Hostel Checkout' }, { value: 'room_only', label: 'Room Only' }]} />
              <Text type="secondary">
                {vacateScope === 'hostel' ? 'Release rooms, end enrollment, and deactivate student logins.' : 'Release rooms and keep students enrolled.'}
              </Text>
            </div>
          </WorkspaceToolbar>

          {vacateMode === 'batch' ? (
            <>
              <WorkspaceToolbar className="workspace-data-toolbar workspace-toolbar-labeled">
                <div className="warden-transfer-field">
                  <Text strong>Batch to vacate</Text>
                  <Select
                    aria-label="Select batch to vacate"
                    placeholder="Choose an active batch"
                    loading={loading}
                    value={selectedVacateBatchId}
                    onChange={setVacateBatchId}
                    options={hostelBatchOptions}
                    notFoundContent={loading ? undefined : 'No active batches are assigned to your hostel.'}
                  />
                </div>
                <div className="workspace-toolbar-actions">
                  <Button
                    color="danger"
                    variant="solid"
                    icon={<DoorOpen size={16} aria-hidden="true" />}
                    disabled={!canVacateBatch}
                    loading={submitting}
                    onClick={confirmVacateBatch}
                  >
                    {vacateScope === 'room_only' ? 'Vacate All Rooms in Batch' : 'Vacate Entire Batch'}
                  </Button>
                </div>
              </WorkspaceToolbar>
              {renderBatchPreview(
                selectedVacateBatchId,
                currentVacatePreview,
                Boolean(selectedVacateBatchId && vacatePreviewLoading),
                'Choose a batch to preview its students.'
              )}
            </>
          ) : (
            <>
              <WorkspaceToolbar className="workspace-data-toolbar">
                <Input
                  aria-label="Search students"
                  className="workspace-search"
                  prefix={<Search size={16} aria-hidden="true" />}
                  allowClear
                  placeholder="Search name, roll number or room"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                />
                <Select
                  aria-label="Filter by batch"
                  allowClear
                  placeholder="All batches"
                  className="workspace-toolbar-filter"
                  value={batchFilter}
                  onChange={setBatchFilter}
                  options={hostelBatches.map((batch) => ({ value: batch.id, label: batch.name }))}
                />
                <Checkbox checked={onlyWithRoom} onChange={(event) => setOnlyWithRoom(event.target.checked)}>
                  Occupied rooms only
                </Checkbox>
                <div className="workspace-toolbar-actions">
                  <Button
                    color="danger"
                    variant="solid"
                    icon={<DoorOpen size={16} aria-hidden="true" />}
                    disabled={!selectedStudentIds.length || submitting}
                    loading={submitting}
                    onClick={() => confirmVacateIndividual(selectedStudentIds)}
                  >
                    {vacateScope === 'room_only'
                      ? `Vacate Rooms (${selectedStudentIds.length})`
                      : `Vacate Selected (${selectedStudentIds.length})`}
                  </Button>
                </div>
              </WorkspaceToolbar>
              <Table
                size="small"
                scroll={{ x: 680 }}
                loading={loading}
                rowKey={getStudentId}
                rowSelection={{
                  selectedRowKeys: selectedStudentIds,
                  onChange: setSelectedStudentIds,
                  getCheckboxProps: (record) => ({
                    disabled: vacateScope === 'room_only' && !formatRoomLabel(record)
                  })
                }}
                columns={individualColumns}
                dataSource={filteredStudents}
                pagination={wardenListPagination(10, 'students')}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching students found." /> }}
              />
            </>
          )}
        </section>
      )
    }
  ];

  return (
    <WardenWorkspace showHostelCard={false}>
      <section className="module-page warden-page">
        <WorkspaceContextHeader
          title="Transfer & Vacate"
          headingAs="h1"
          description="Move batches between hostels, promote a batch to new rooms, or manage room and hostel checkouts."
          scope={hostelName}
          actions={
            <Button icon={<RefreshCw size={16} aria-hidden="true" />} onClick={refreshWorkspace} loading={loading}>
              Refresh
            </Button>
          }
        />
        <Tabs
          className="warden-admission-tabs warden-transfer-tabs"
          type="card"
          defaultActiveKey="transfer"
          items={tabItems}
        />
      </section>
    </WardenWorkspace>
  );
};

export default BatchTransferVacate;
