import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import React, { useEffect, useMemo, useState } from 'react';
import { Empty, Modal, Segmented, Select, Skeleton, Table, Tag, Tooltip } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { AlertTriangle, BedDouble, CheckCircle2, DoorOpen, Layers, ListOrdered, RotateCcw, Sparkles, Users, XCircle } from 'lucide-react';
import { PermissionButton as Button } from '../common/PermissionControls';
import { wardenAPI } from '../../services/api';
import {
  BATCH_RULE_OPTIONS,
  DEPARTMENT_ORDER_OPTIONS,
  DEPARTMENT_RULE_OPTIONS,
  FILL_STRATEGY_OPTIONS,
  STUDENT_ORDER_OPTIONS,
} from '../../../../shared/roomAllocationRules';
import { compareRoomPositions, renderRoomRangeOption, roomRangeOption } from './roomRangeOptions';
import './AutoAllotModal.css';

const FILL_HINTS = {
  fill_first: 'Tops up partly filled rooms before opening empty ones.',
  spread_even: 'Keeps every room at a similar occupancy.',
  sequential: 'Goes floor by floor, room by room, from the start room.',
};

const RULE_MODE_OPTIONS = [
  { value: 'prefer', label: 'Prefer' },
  { value: 'strict', label: 'Strict' },
];

const RESULT_FILTERS = ['all', 'placed', 'fallback', 'unplaced'];

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function Field({ label, hint, children }) {
  return (
    <div className="auto-allot-field">
      <span className="auto-allot-field-label">{label}</span>
      {children}
      {hint && <span className="auto-allot-field-hint">{hint}</span>}
    </div>
  );
}

function SettingsGroup({ icon: Icon, title, children }) {
  return (
    <section className="auto-allot-group" aria-label={title}>
      <h3><Icon size={15} aria-hidden="true" />{title}</h3>
      {children}
    </section>
  );
}

/**
 * Dialog that previews and applies automatic room allocation for students waiting for a room.
 * Settings sit on the left; the preview on the right can be filtered and viewed by student or by room.
 */
function AutoAllotModal({ open, onClose, onApplied, waitingStudents = [], availableRooms = [], residentType = 'student' }) {
  const staffMode = residentType === 'staff';
  const noun = staffMode ? 'staff member' : 'student';
  const { message } = useWorkspaceFeedback();
  const [policyLoading, setPolicyLoading] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [plan, setPlan] = useState(null);
  const [planStale, setPlanStale] = useState(false);
  const [allRooms, setAllRooms] = useState(null);

  const [sessionId, setSessionId] = useState('all');
  const [startRoomId, setStartRoomId] = useState(null);
  const [endRoomId, setEndRoomId] = useState(null);
  const [fillStrategy, setFillStrategy] = useState('fill_first');
  const [departmentRule, setDepartmentRule] = useState('any');
  const [batchRule, setBatchRule] = useState('same_batch');
  const [ruleEnforcement, setRuleEnforcement] = useState('prefer');
  const [studentOrder, setStudentOrder] = useState('default');
  const [departmentOrder, setDepartmentOrder] = useState('none');

  const [resultFilter, setResultFilter] = useState('all');
  const [resultView, setResultView] = useState('students');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setPlan(null);
    setPlanStale(false);
    setResultFilter('all');

    if (typeof wardenAPI.getAllocationPolicy === 'function') {
      setPolicyLoading(true);
      wardenAPI.getAllocationPolicy()
        .then(res => {
          const policy = res.data?.data;
          if (cancelled || !policy) return;
          if (policy.room_allocation_strategy) setFillStrategy(policy.room_allocation_strategy);
          if (policy.room_department_rule) setDepartmentRule(policy.room_department_rule);
          if (policy.room_batch_rule) setBatchRule(policy.room_batch_rule);
          if (policy.room_rule_enforcement) setRuleEnforcement(policy.room_rule_enforcement);
        })
        .catch(() => { /* Keep local defaults when the policy endpoint is unavailable. */ })
        .finally(() => { if (!cancelled) setPolicyLoading(false); });
    }

    // Full room list (including full rooms) so any room can mark the start or end of the range.
    if (typeof wardenAPI.getRooms === 'function') {
      wardenAPI.getRooms()
        .then(res => { if (!cancelled) setAllRooms(res.data?.data || []); })
        .catch(() => { if (!cancelled) setAllRooms(null); });
    }
    return () => { cancelled = true; };
  }, [open]);

  const rangeRooms = useMemo(() => {
    const source = allRooms ?? availableRooms;
    return source.filter(room => room.is_active !== false && room.floor != null && room.floor !== '').sort(compareRoomPositions);
  }, [allRooms, availableRooms]);
  const startRoom = rangeRooms.find(room => room.id === startRoomId);
  const endRoom = rangeRooms.find(room => room.id === endRoomId);
  const startOptions = rangeRooms.map(room => roomRangeOption(room, residentType));
  const endOptions = rangeRooms.filter(room => !startRoom || compareRoomPositions(room, startRoom) >= 0)
    .map(room => roomRangeOption(room, residentType));

  useEffect(() => {
    setStartRoomId(null);
    setEndRoomId(null);
  }, [residentType]);

  const batchOptions = useMemo(() => {
    const counts = new Map();
    for (const student of waitingStudents) {
      if (!student.session_id) continue;
      const key = Number(student.session_id);
      const entry = counts.get(key) || { name: student.batch || `Batch ${key}`, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
    return [
      { value: 'all', label: `All waiting students (${waitingStudents.length})` },
      ...[...counts.entries()].map(([value, { name, count }]) => ({ value, label: `${name} (${count})` })),
    ];
  }, [waitingStudents]);

  const freeBeds = availableRooms.reduce((sum, room) => {
    if ((startRoom || endRoom) && room.floor == null) return sum;
    if (startRoom && compareRoomPositions(room, startRoom) < 0) return sum;
    if (endRoom && compareRoomPositions(room, endRoom) > 0) return sum;
    return sum + (Number(room.spacesLeft) || 0);
  }, 0);
  const batchSelected = !staffMode && sessionId !== 'all';
  const targetCount = batchSelected
    ? waitingStudents.filter(student => Number(student.session_id) === Number(sessionId)).length
    : waitingStudents.length;

  const busy = policyLoading || previewLoading || applying;
  const change = setter => value => {
    setter(value);
    if (plan) setPlanStale(true);
  };

  const options = {
    fill_strategy: fillStrategy,
    department_rule: departmentRule,
    batch_rule: batchRule,
    rule_enforcement: ruleEnforcement,
    student_order: studentOrder,
    department_order: departmentOrder,
    ...(batchSelected ? { session_id: sessionId } : {}),
    ...(staffMode ? { resident_type: 'staff' } : {}),
    ...(startRoomId ? { start_room_id: startRoomId } : {}),
    ...(endRoomId ? { end_room_id: endRoomId } : {}),
  };
  const departmentOrderSeed = plan?.policy?.department_order_seed;

  async function runPreview() {
    if (typeof wardenAPI.previewBulkAutoAllot !== 'function') return;
    setPreviewLoading(true);
    try {
      const res = await wardenAPI.previewBulkAutoAllot(options);
      setPlan(res.data?.data || null);
      setPlanStale(false);
      setResultFilter('all');
    } catch (error) {
      message.error(error.response?.data?.message || 'Unable to preview automatic room allocation.');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function apply() {
    if (typeof wardenAPI.applyBulkAutoAllot !== 'function') return;
    setApplying(true);
    try {
      const res = await wardenAPI.applyBulkAutoAllot({
        ...options,
        ...(departmentOrder === 'random' ? { department_order_seed: departmentOrderSeed } : {}),
      });
      message.success(res.data?.message || 'Automatic room allocation completed.');
      setPlan(null);
      await onApplied?.();
    } catch (error) {
      message.error(error.response?.data?.message || 'Automatic room allocation failed.');
    } finally {
      setApplying(false);
    }
  }

  function resetRange() {
    setStartRoomId(null);
    setEndRoomId(null);
    if (plan) setPlanStale(true);
  }

  const assignments = plan?.assignments || [];
  const unassigned = plan?.unassigned || [];
  const fallbackCount = assignments.filter(row => row.fallback_used).length;
  const summary = {
    total: plan?.summary?.totalStudents ?? assignments.length + unassigned.length,
    placed: plan?.summary?.assignedCount ?? assignments.length,
    fallback: fallbackCount,
    unplaced: plan?.summary?.unassignedCount ?? unassigned.length,
  };
  const filteredRows = (() => {
    if (resultFilter === 'placed') return assignments.filter(row => !row.fallback_used);
    if (resultFilter === 'fallback') return assignments.filter(row => row.fallback_used);
    if (resultFilter === 'unplaced') return unassigned;
    return [...unassigned, ...assignments];
  })();
  const roomGroups = useMemo(() => {
    const groups = new Map();
    for (const row of assignments) {
      if (!groups.has(row.room_id)) {
        groups.set(row.room_id, { room_id: row.room_id, room_number: row.room_number, floor: row.floor, existing: row.roommate_departments?.length || 0, students: [] });
      }
      groups.get(row.room_id).students.push(row);
    }
    return [...groups.values()].sort(compareRoomPositions);
  }, [assignments]);

  const canApply = Boolean(assignments.length) && !planStale && !busy && !(departmentOrder === 'random' && !departmentOrderSeed);

  const columns = [
    { title: 'Roll No', dataIndex: 'roll_number', width: 100, render: v => v || '—' },
    { title: 'Student', dataIndex: 'userName', width: 160, ellipsis: true, render: v => <strong>{v}</strong> },
    { title: 'Department', dataIndex: 'department', width: 110, ellipsis: true, render: v => v || '—' },
    { title: 'Batch', dataIndex: 'batch', width: 100, render: v => v || '—' },
    {
      title: 'Room',
      key: 'room',
      width: 130,
      render: (_, row) => row.status === 'ready'
        ? (
          <Tooltip title={row.fallback_used ? 'Placed outside the preferred rules because no matching bed was free.' : undefined}>
            <Tag color={row.fallback_used ? 'gold' : 'green'}>{row.room_number}{row.floor != null ? ` · F${row.floor}` : ''}</Tag>
          </Tooltip>
        )
        : <Tag color="red">Not placed</Tag>,
    },
    {
      title: 'Roommates / reason',
      key: 'note',
      width: 280,
      render: (_, row) => row.status === 'ready'
        ? <span className="auto-allot-muted">{row.roommate_departments?.length ? `With ${row.roommate_departments.join(', ')}` : 'First in room'}</span>
        : <span className="auto-allot-reason">{row.reason}</span>,
    },
  ];

  const statTiles = [
    { key: 'all', icon: Users, label: 'Students', value: summary.total, tone: 'neutral' },
    { key: 'placed', icon: CheckCircle2, label: 'Placed by rules', value: summary.placed - summary.fallback, tone: 'success' },
    { key: 'fallback', icon: AlertTriangle, label: 'Placed with fallback', value: summary.fallback, tone: 'warning' },
    { key: 'unplaced', icon: XCircle, label: 'Not placed', value: summary.unplaced, tone: 'danger' },
  ];

  return (
    <Modal
      className="auto-allot-modal"
      open={open}
      width={1120}
      centered
      onCancel={() => !applying && onClose?.()}
      mask={{ closable: !applying }}
      closable={!applying}
      title={(
        <div className="auto-allot-title">
          <span className="auto-allot-title-icon" aria-hidden="true"><Sparkles size={18} /></span>
          <div>
            <span>{staffMode ? 'Auto-allot staff rooms' : 'Auto-allot rooms'}</span>
            <small>{plural(waitingStudents.length, noun)} waiting · {plural(freeBeds, 'bed')} free</small>
          </div>
        </div>
      )}
      footer={(
        <div className="auto-allot-footer">
          <span className="auto-allot-footer-note" role="status">
            {!plan ? `Preview to see where ${plural(targetCount, noun)} will go.`
              : planStale ? 'Settings changed. Preview again before saving.'
                : `Ready to assign ${summary.placed} of ${plural(summary.total, noun)}.`}
          </span>
          <div className="auto-allot-footer-actions">
            <Button disabled={applying} onClick={onClose}>Cancel</Button>
            <Button loading={previewLoading} disabled={policyLoading || applying || targetCount === 0} onClick={runPreview}>
              {plan ? 'Preview again' : 'Preview plan'}
            </Button>
            <Button permissionAction="create" type="primary" loading={applying} disabled={!canApply} onClick={apply}>
              Confirm &amp; Auto-Allot ({planStale ? 0 : summary.placed})
            </Button>
          </div>
        </div>
      )}
    >
      <div className="auto-allot-layout">
        <aside className="auto-allot-settings" aria-label="Allocation settings">
          {policyLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : (
            <>
              <SettingsGroup icon={Users} title="Who to place">
                {staffMode ? (
                  <p className="auto-allot-staff-note">All {plural(waitingStudents.length, noun)} waiting. Staff rooms fill first, then empty student rooms. Staff never share with students.</p>
                ) : (
                  <Field label="Students">
                    <Select aria-label="Students to place" value={sessionId} options={batchOptions} disabled={busy} onChange={change(setSessionId)} />
                  </Field>
                )}
              </SettingsGroup>

              <SettingsGroup icon={DoorOpen} title="Where to place">
                <div className="auto-allot-range">
                  <Field label="Start room">
                    <Select aria-label="Start room" allowClear showSearch optionFilterProp="label" placeholder="Any room"
                      value={startRoomId} options={startOptions} optionRender={renderRoomRangeOption} disabled={busy}
                      onChange={value => { change(setStartRoomId)(value ?? null); setEndRoomId(null); }} />
                  </Field>
                  <Field label="End room">
                    <Select aria-label="End room" allowClear showSearch optionFilterProp="label" placeholder="Last room"
                      value={endRoomId} options={endOptions} optionRender={renderRoomRangeOption}
                      disabled={busy} onChange={value => change(setEndRoomId)(value ?? null)} />
                  </Field>
                </div>
                <span className="auto-allot-field-hint">
                  {startRoom
                    ? `Only room ${startRoom.room_number} onwards is used. Lower floors are skipped.`
                    : 'Leave empty to use every room in the hostel.'}
                  {(startRoomId || endRoomId) && (
                    <button type="button" className="auto-allot-link" onClick={resetRange} disabled={busy}>
                      <RotateCcw size={12} aria-hidden="true" />Clear range
                    </button>
                  )}
                </span>
                <Field label="Fill order" hint={FILL_HINTS[fillStrategy]}>
                  <Select aria-label="Fill order" value={fillStrategy} options={FILL_STRATEGY_OPTIONS} disabled={busy} onChange={change(setFillStrategy)} />
                </Field>
              </SettingsGroup>

              <SettingsGroup icon={Layers} title="Who shares a room">
                <Field label="Departments">
                  <Select aria-label="Department rule" value={departmentRule} options={DEPARTMENT_RULE_OPTIONS} disabled={busy} onChange={change(setDepartmentRule)} />
                </Field>
                {!staffMode && (
                  <Field label="Batches">
                    <Select aria-label="Batch rule" value={batchRule} options={BATCH_RULE_OPTIONS} disabled={busy} onChange={change(setBatchRule)} />
                  </Field>
                )}
                <Field label="When rules can't be met"
                  hint={ruleEnforcement === 'strict' ? 'Students stay unplaced rather than break a rule.' : 'Students may be placed against a rule if no matching bed is free.'}>
                  <Segmented block aria-label="Rule mode" value={ruleEnforcement} options={RULE_MODE_OPTIONS} disabled={busy} onChange={change(setRuleEnforcement)} />
                </Field>
              </SettingsGroup>

              <SettingsGroup icon={ListOrdered} title="Placement order">
                <Field label="Students">
                  <Select aria-label="Student allocation order" value={studentOrder} options={STUDENT_ORDER_OPTIONS} disabled={busy} onChange={change(setStudentOrder)} />
                </Field>
                <Field label="Departments">
                  <Select aria-label="Department order" value={departmentOrder} options={DEPARTMENT_ORDER_OPTIONS} disabled={busy} onChange={change(setDepartmentOrder)} />
                </Field>
              </SettingsGroup>
            </>
          )}
        </aside>

        <section className="auto-allot-results" aria-label="Allocation preview" aria-busy={previewLoading}>
          {!plan ? (
            <div className="auto-allot-empty">
              {previewLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : (
                <>
                  <span className="auto-allot-empty-icon" aria-hidden="true"><BedDouble size={28} /></span>
                  <h3>No plan yet</h3>
                  <p>Choose the settings on the left, then preview. Nothing is saved until you confirm.</p>
                  <dl className="auto-allot-empty-stats">
                    <div><dt>To place</dt><dd>{targetCount}</dd></div>
                    <div><dt>Free beds</dt><dd>{freeBeds}</dd></div>
                  </dl>
                  {targetCount > freeBeds && (
                    <Alert type="warning" showIcon title={`Only ${plural(freeBeds, 'free bed')} for ${plural(targetCount, noun)}. Some will stay unplaced.`} />
                  )}
                </>
              )}
            </div>
          ) : (
            <div className={`auto-allot-plan${planStale ? ' is-stale' : ''}`}>
              {planStale && (
                <Alert type="info" showIcon title="Settings changed since this preview."
                  action={<Button size="small" onClick={runPreview} loading={previewLoading}>Preview again</Button>} />
              )}
              <div className="auto-allot-stats" role="group" aria-label="Plan summary">
                {statTiles.map(({ key, icon: Icon, label, value, tone }) => (
                  <button key={key} type="button" className={`auto-allot-stat is-${tone}${resultFilter === key ? ' is-active' : ''}`}
                    aria-pressed={resultFilter === key} onClick={() => { setResultFilter(key); setResultView('students'); }}>
                    <Icon size={16} aria-hidden="true" />
                    <strong>{value}</strong>
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="auto-allot-plan-toolbar">
                <span className="auto-allot-muted">
                  {resultView === 'rooms'
                    ? <>{plural(roomGroups.length, 'room')} receive students{summary.fallback > 0 && <span className="auto-allot-legend">Amber = placed with fallback</span>}</>
                    : `Showing ${filteredRows.length} of ${summary.total}`}
                </span>
                <Segmented aria-label="Preview view" value={resultView} onChange={setResultView}
                  options={[{ value: 'students', label: 'By student' }, { value: 'rooms', label: 'By room' }]} />
              </div>

              {resultView === 'students' ? (
                <Table size="small" rowKey="student_id" columns={columns} dataSource={filteredRows}
                  scroll={{ x: 860, y: 360 }} pagination={filteredRows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false}
                  locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No students in this group." /> }}
                  rowClassName={row => (row.status === 'ready' ? '' : 'auto-allot-row-unplaced')} />
              ) : roomGroups.length ? (
                <ul className="auto-allot-room-grid" aria-label="Rooms in plan">
                  {roomGroups.map(group => (
                    <li key={group.room_id} className="auto-allot-room">
                      <div className="auto-allot-room-head">
                        <strong>{group.room_number}</strong>
                        <span>{group.floor != null ? `Floor ${group.floor}` : ''}</span>
                      </div>
                      <span className="auto-allot-muted">
                        +{group.students.length} new{group.existing ? ` · ${group.existing} already there` : ''}
                      </span>
                      <ul>
                        {group.students.map(student => (
                          <li key={student.student_id} className={student.fallback_used ? 'is-fallback' : undefined}>
                            <span>{student.userName}</span>
                            <small>{student.department || '—'}</small>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No students could be placed with these settings." />}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}

export default AutoAllotModal;
