import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Checkbox, Empty, Input, Modal, Progress, Segmented, Select, Skeleton, Space, Tag } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { ArrowRight, DoorOpen, RefreshCw, Search, Sparkles, Users } from 'lucide-react';
import { PermissionButton as Button } from '../common/PermissionControls';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';
import { useScopeDraft } from '../common/WorkspaceScope';
import { useWardenHostelName } from './WardenWorkspace';
import { wardenAPI } from '../../services/api';
import AutoAllotModal from './AutoAllotModal';
import './RoomAllotment.css';

function RoomAllotment() {
  const { message } = useWorkspaceFeedback();
  const hostelName = useWardenHostelName();
  const [students, setStudents] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState(null);
  const [studentIds, setStudentIds] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [autoModalOpen, setAutoModalOpen] = useState(false);
  const [residentType, setResidentType] = useState('student');
  const staffMode = residentType === 'staff';
  const noun = staffMode ? 'staff member' : 'student';
  const nouns = staffMode ? 'staff' : 'students';
  const request = useRef(0);
  useScopeDraft(studentIds.length > 0, saving);

  const refresh = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    setLoadError('');
    try {
      const [studentRes, roomRes] = await Promise.all([
        wardenAPI.getStudents(residentType === 'staff' ? { resident: 'staff' } : undefined),
        wardenAPI.getAvailableRooms(),
      ]);
      if (current !== request.current) return;

      const waiting = (studentRes.data.data || []).filter(student =>
        !student.tbl_RoomAllotments?.some(allotment => allotment.is_active));
      const available = (roomRes.data.data || [])
        .filter(room => room.occupancy?.openSlotsByResident?.[residentType] > 0)
        .map(room => ({
          ...room,
          occupied: room.occupancy.occupied,
          capacity: room.occupancy.capacity,
          spacesLeft: room.occupancy.openSlotsByResident[residentType],
        }));
      const waitingIds = new Set(waiting.map(student => student.userId));
      setStudents(waiting);
      setRooms(available);
      setStudentIds(previous => previous.filter(id => waitingIds.has(id)));
    } catch {
      if (current === request.current) setLoadError('Could not load the room allotment board.');
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [residentType]);

  function switchResidents(value) {
    setResidentType(value);
    setRoomId(null);
    setStudentIds([]);
    setSearch('');
  }

  useEffect(() => {
    refresh();
    return () => { request.current++; };
  }, [refresh]);

  const room = rooms.find(item => item.id === roomId);
  const freeBeds = rooms.reduce((total, item) => total + item.spacesLeft, 0);
  const roomLabel = room ? `Room ${room.room_number}` : '';
  const query = search.trim().toLowerCase();
  const visibleStudents = students.filter(student => [student.userName, student.roll_number].join(' ').toLowerCase().includes(query));
  const selectedCount = studentIds.length;
  const canSelect = Boolean(room?.spacesLeft) && !loading && !loadError && !saving;
  const canAssign = canSelect && selectedCount > 0 && selectedCount <= room.spacesLeft;
  const percent = room?.occupancy.occupancyRate ?? 0;

  function selectRoom(value) {
    setRoomId(value);
    setStudentIds([]);
  }

  function toggleStudent(id) {
    setStudentIds(previous => previous.includes(id) ? previous.filter(value => value !== id)
      : previous.length < room.spacesLeft ? [...previous, id] : previous);
  }

  async function confirmAllotment() {
    if (!canAssign) return;
    setSaving(true);
    try {
      const results = await Promise.allSettled(studentIds.map(id => wardenAPI.allotRoom({ student_id: id, room_id: roomId })));
      const failed = studentIds.filter((_, index) => results[index].status === 'rejected');
      const saved = selectedCount - failed.length;
      if (saved === selectedCount) {
        message.success(saved === 1 ? `${staffMode ? 'Staff member' : 'Student'} assigned to the room.` : `${saved} ${nouns} assigned to the room.`);
        setRoomId(null);
      } else if (saved) {
        message.warning(`Assigned ${saved} of ${selectedCount} ${nouns}. Review the remaining selection.`);
      } else {
        message.error(results[0].reason?.response?.data?.message || 'Could not save the allotment.');
      }
      setStudentIds(failed);
      setConfirming(false);
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleAutoApplied() {
    setAutoModalOpen(false);
    await refresh();
  }

  const roomOptions = rooms.map(item => ({
    value: item.id,
    disabled: item.spacesLeft <= 0,
    label: <span className="allotment-room-option">
      <span><DoorOpen size={16} aria-hidden="true" />Room {item.room_number}{item.room_category === 'staff' && <Tag color="blue" className="allotment-staff-tag">Staff</Tag>}</span>
      <span className={`allotment-slot-badge${item.spacesLeft ? '' : ' is-full'}`}>
        {item.spacesLeft ? `${item.spacesLeft} ${item.spacesLeft === 1 ? 'slot' : 'slots'} available` : 'Full'}
      </span>
    </span>,
  }));

  return (
    <div className="module-page room-allotment-page">
      <WorkspaceContextHeader title="Room Allotment Board" headingAs="h1"
        description={hostelName ? `Select a room and assign ${nouns} in ${hostelName}.` : `Select a room and assign ${nouns}.`}
        actions={
          <Space wrap>
            <Segmented aria-label="Who to allot" value={residentType} onChange={switchResidents} disabled={saving}
              options={[{ value: 'student', label: 'Students' }, { value: 'staff', label: 'Staff' }]} />
            {students.length > 0 && typeof wardenAPI.previewBulkAutoAllot === 'function' && (
              <Button permissionAction="create" icon={<Sparkles size={16} />} onClick={() => setAutoModalOpen(true)} disabled={loading || saving}>
                {staffMode ? 'Auto-Allot Staff' : 'Auto-Allot Waiting'} ({students.length})
              </Button>
            )}
            <Button icon={<RefreshCw size={16} />} onClick={refresh} loading={loading} disabled={saving}>Refresh List</Button>
          </Space>
        } />

      {loadError && <Alert type="error" showIcon title={loadError} className="allotment-load-error" />}
      <div className="allotment-board">
        <div className="allotment-workflow">
          <section className="allotment-panel allotment-panel-body" aria-labelledby="allotment-room-heading">
            <h2 id="allotment-room-heading"><span className="allotment-step" aria-hidden="true">1</span>Room Selection</h2>
            {!loading && !loadError && <p className="allotment-helper" role="status">
              {freeBeds} {freeBeds === 1 ? 'bed' : 'beds'} free for {nouns}
            </p>}
            <label className="allotment-label" htmlFor="allotment-target">Select target room</label>
            <Select id="allotment-target" aria-label="Target room" className="allotment-target"
              placeholder="Select a room" value={room?.id} onChange={selectRoom} options={roomOptions}
              disabled={loading || saving || Boolean(loadError)} loading={loading} notFoundContent="No rooms available" />
            {room && <div className="allotment-capacity">
              <div className="allotment-capacity-bar">
                <div><span>Room capacity status</span><strong>{percent}%</strong></div>
                <Progress aria-label="Room capacity status" percent={percent} showInfo={false} size={['100%', 6]} strokeColor="#3265ed" railColor="#dfe7f4" />
              </div>
              <dl><div><dt>Occupied</dt><dd>{room.occupied}</dd></div><div><dt>Total</dt><dd>{room.capacity}</dd></div></dl>
            </div>}
          </section>

          <section className="allotment-panel" aria-labelledby="allotment-students-heading">
            <div className="allotment-panel-body">
              <div className="allotment-students-heading">
                <h2 id="allotment-students-heading"><span className="allotment-step" aria-hidden="true">2</span>{staffMode ? 'Assign Staff' : 'Assign Student Members'}</h2>
                <span className="allotment-count">{selectedCount} selected</span>
              </div>
              <Input aria-label={`Search ${nouns} for allotment`} prefix={<Search size={15} aria-hidden="true" />}
                placeholder="Filter by name or roll number" value={search} onChange={event => setSearch(event.target.value)} allowClear />
              <p className="allotment-helper">{room
                ? room.spacesLeft ? `Select up to ${room.spacesLeft} ${room.spacesLeft === 1 ? noun : nouns} for ${roomLabel}.` : `${roomLabel} is full.`
                : `Select a room to start assigning ${nouns}.`}</p>
              {loading && !students.length ? <Skeleton active paragraph={{ rows: 3 }} />
                : visibleStudents.length ? <div className="allotment-student-grid">
                  {visibleStudents.map(student => {
                    const checked = studentIds.includes(student.userId);
                    return <Checkbox key={student.userId} className="allotment-student" checked={checked}
                      disabled={!canSelect || (!checked && selectedCount >= room.spacesLeft)} onChange={() => toggleStudent(student.userId)}>
                      <span>{student.userName}</span><small>{student.roll_number || 'No roll number'}</small>
                    </Checkbox>;
                  })}
                </div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query ? `No ${nouns} match your search.` : `No ${nouns} are waiting for a room.`} />}
            </div>
            <footer className="allotment-footer">
              <span role="status">{selectedCount} {selectedCount === 1 ? noun : nouns} selected</span>
              <Button permissionAction="create" type="primary" icon={<ArrowRight size={16} />} disabled={!canAssign}
                onClick={() => setConfirming(true)}>{room ? `Assign to ${roomLabel}` : `Assign ${nouns}`}</Button>
            </footer>
          </section>
        </div>

        <aside className="allotment-panel allotment-waiting" aria-labelledby="allotment-waiting-heading">
          <h2 id="allotment-waiting-heading"><Users size={18} aria-hidden="true" />Waiting List</h2>
          <div className="allotment-panel-body">
            <div className="allotment-waiting-count"><span>{staffMode ? 'Staff without rooms' : 'Students without rooms'}</span><strong>{loading && !students.length || loadError ? '—' : students.length}</strong></div>
            {loading && !students.length ? <Skeleton active paragraph={{ rows: 3 }} />
              : students.length ? <ul className="allotment-waiting-list" aria-label={staffMode ? 'Staff without rooms' : 'Students without rooms'} tabIndex={0}>
                {students.map(student => <li key={student.userId}><span>{student.userName}</span><small>{student.roll_number}</small></li>)}
              </ul> : !loadError && <p className="allotment-helper">No {nouns} are waiting for a room.</p>}
          </div>
        </aside>
      </div>

      <Modal title="Confirm Room Allotment" open={confirming} centered width={680}
        onCancel={() => !saving && setConfirming(false)} mask={{ closable: !saving }} closable={!saving} keyboard={!saving}
        footer={<>
          <Button disabled={saving} onClick={() => setConfirming(false)}>Cancel</Button>
          <Button permissionAction="create" type="primary" loading={saving} disabled={!canAssign && !saving} onClick={confirmAllotment}>Confirm &amp; Save</Button>
        </>}>
        <p>Assign {selectedCount} {selectedCount === 1 ? noun : nouns} to <strong>{roomLabel}</strong>?</p>
        <ul className="allotment-confirm-students">
          {students.filter(student => studentIds.includes(student.userId)).map(student => <li key={student.userId}>{student.userName}</li>)}
        </ul>
      </Modal>

      <AutoAllotModal open={autoModalOpen} onClose={() => setAutoModalOpen(false)} onApplied={handleAutoApplied}
        waitingStudents={students} availableRooms={rooms} residentType={residentType} />
    </div>
  );
}

export default RoomAllotment;
