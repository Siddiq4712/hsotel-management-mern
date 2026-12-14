import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Col, Empty, Input, Modal, Row, Select, Spin, Tag } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Search, UserMinus, Users } from 'lucide-react';
import { adminAPI } from '../../services/api';
import { roomHasOccupants } from '../../utils/roomDirectory';
import WorkspaceAlert from '../common/WorkspaceAlert';

export function getRoomOccupants(room) {
  return (room?.tbl_RoomAllotments || [])
    .filter(allotment => allotment?.is_active !== false && allotment?.AllotmentStudent)
    .map(allotment => allotment.AllotmentStudent);
}

export function getRoomCapacity(room) {
  return Number(room?.occupancy?.capacity ?? room?.RoomType?.capacity) || 0;
}

export function getRoomUsedBeds(room) {
  if (room?.occupancy) return room.occupancy.occupied;
  const occupants = getRoomOccupants(room);
  return Math.max(Number(room?.occupancy_count) || 0, occupants.length, room && roomHasOccupants(room) ? 1 : 0);
}

export function getRoomAvailableBeds(room) {
  if (room?.occupancy) return room.occupancy.openSlots;
  const capacity = getRoomCapacity(room);
  if (capacity <= 0) return 0;
  return Math.max(0, capacity - getRoomUsedBeds(room));
}

export default function RoomAssignmentModal({
  open,
  initialRoom = null,
  defaultHostelId,
  rooms = [],
  hostels = [],
  onClose,
  onUpdated,
}) {
  const [hostelId, setHostelId] = useState();
  const [roomId, setRoomId] = useState();
  const [students, setStudents] = useState([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState(null);
  const requestRef = useRef(0);

  const loadAssignableStudents = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoadingStudents(true);
    setLoadError('');
    try {
      const response = await adminAPI.getAssignableStudents();
      if (requestId !== requestRef.current) return;
      setStudents(response.data?.data || []);
    } catch (error) {
      if (requestId === requestRef.current) {
        setLoadError(error.message || 'Unable to load unassigned students.');
      }
    } finally {
      if (requestId === requestRef.current) {
        setLoadingStudents(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) {
      requestRef.current += 1;
      return;
    }
    setHostelId(initialRoom?.hostel_id ?? defaultHostelId ?? undefined);
    setRoomId(initialRoom?.id ?? undefined);
    setSearch('');
    setSelectedIds([]);
    loadAssignableStudents();
  }, [open, initialRoom, defaultHostelId, loadAssignableStudents]);

  const selectedRoom = useMemo(() => {
    if (roomId == null) return null;
    return rooms.find(item => Number(item.id) === Number(roomId))
      || (initialRoom && Number(initialRoom.id) === Number(roomId) ? initialRoom : null);
  }, [rooms, roomId, initialRoom]);

  const occupants = useMemo(() => getRoomOccupants(selectedRoom), [selectedRoom]);
  const capacity = getRoomCapacity(selectedRoom);
  const usedBeds = getRoomUsedBeds(selectedRoom);
  const availableBeds = getRoomAvailableBeds(selectedRoom);

  const hostelOptions = useMemo(
    () => hostels.map(hostel => ({ value: hostel.id, label: hostel.name })),
    [hostels]
  );

  const roomOptions = useMemo(() => {
    const filtered = rooms.filter(room =>
      room.is_active !== false && (!hostelId || Number(room.hostel_id) === Number(hostelId))
    );
    return filtered
      .sort((a, b) => String(a.room_number).localeCompare(String(b.room_number), undefined, { numeric: true }))
      .map(room => {
        const free = getRoomAvailableBeds(room);
        const cap = getRoomCapacity(room);
        const hostelLabel = room.Hostel?.name ? ` · ${room.Hostel.name}` : '';
        const statusLabel = cap > 0 ? `${free} of ${cap} free` : 'No capacity';
        return {
          value: room.id,
          label: `Room ${room.room_number}${hostelLabel} (${statusLabel})`,
        };
      });
  }, [rooms, hostelId]);

  const eligibleStudents = useMemo(() => {
    if (!selectedRoom) return [];
    const query = search.trim().toLowerCase();
    return students.filter(student => {
      if (Number(student.hostel_id) !== Number(selectedRoom.hostel_id)) return false;
      if (!query) return true;
      return [student.userName, student.roll_number, student.userMail]
        .some(field => String(field ?? '').toLowerCase().includes(query));
    });
  }, [students, selectedRoom, search]);

  const toggleStudent = (studentId) => {
    setSelectedIds(current => {
      if (current.includes(studentId)) return current.filter(id => id !== studentId);
      if (current.length >= availableBeds) return current;
      return [...current, studentId];
    });
  };

  const handleAssign = async () => {
    if (!selectedRoom || !selectedIds.length || availableBeds <= 0) return;
    setSaving(true);
    try {
      const response = await adminAPI.assignRoomStudents(selectedRoom.id, { student_ids: selectedIds });
      message.success(response.data?.message || 'Student assigned to room.');
      await onUpdated?.();
      onClose?.();
    } catch (error) {
      message.error(error.message || 'Unable to assign student to room.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnassign = (student) => {
    if (!selectedRoom) return;
    Modal.confirm({
      title: `Remove ${student.userName} from Room ${selectedRoom.room_number}?`,
      content: 'This will end the student’s current room allotment and free up the bed.',
      okText: 'Remove from room',
      okButtonProps: { danger: true },
      onOk: async () => {
        setRemovingId(student.userId);
        try {
          await adminAPI.unassignRoomStudent(selectedRoom.id, { student_id: student.userId });
          message.success(`${student.userName} removed from Room ${selectedRoom.room_number}.`);
          setSelectedIds([]);
          await Promise.all([onUpdated?.(), loadAssignableStudents()]);
        } catch (error) {
          message.error(error.message || 'Unable to remove student from room.');
          throw error;
        } finally {
          setRemovingId(null);
        }
      },
    });
  };

  const busy = saving || Boolean(removingId);

  return (
    <Modal
      title={initialRoom ? `Assign Students — Room ${initialRoom.room_number}` : 'Assign Room to Student'}
      open={open}
      width={640}
      onCancel={() => !busy && onClose?.()}
      mask={{ closable: !busy }}
      closable={!busy}
      keyboard={!busy}
      footer={
        <>
          <Button disabled={busy} onClick={() => onClose?.()}>Cancel</Button>
          <Button
            type="primary"
            loading={saving}
            disabled={!selectedRoom || selectedIds.length === 0 || availableBeds <= 0 || busy}
            onClick={handleAssign}
          >
            {selectedIds.length > 0 ? `Assign (${selectedIds.length})` : 'Assign'}
          </Button>
        </>
      }
    >
      {!initialRoom && (
        <Row gutter={12} className="mb-4">
          <Col xs={24} sm={10}>
            <label htmlFor="assign-room-hostel" className="block text-xs font-medium text-slate-600 mb-1">Hostel</label>
            <Select
              id="assign-room-hostel"
              aria-label="Filter assignment by hostel"
              className="w-full"
              placeholder="All hostels"
              allowClear
              disabled={busy}
              value={hostelId}
              options={hostelOptions}
              onChange={(value) => {
                setHostelId(value);
                setRoomId(undefined);
                setSelectedIds([]);
                setSearch('');
              }}
            />
          </Col>
          <Col xs={24} sm={14}>
            <label htmlFor="assign-room-select" className="block text-xs font-medium text-slate-600 mb-1">Room</label>
            <Select
              id="assign-room-select"
              aria-label="Select room to assign"
              className="w-full"
              showSearch
              optionFilterProp="label"
              placeholder="Choose a room"
              disabled={busy}
              value={roomId}
              options={roomOptions}
              notFoundContent="No rooms available"
              onChange={(value) => {
                setRoomId(value);
                setSelectedIds([]);
                setSearch('');
              }}
            />
          </Col>
        </Row>
      )}

      {selectedRoom ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div>
              <div className="text-sm font-semibold text-slate-800">
                Room {selectedRoom.room_number}
                {selectedRoom.Hostel?.name ? ` · ${selectedRoom.Hostel.name}` : ''}
              </div>
              <div className="text-xs text-slate-500">
                {selectedRoom.RoomType?.name || 'Room'} · {usedBeds} / {capacity || '—'} beds occupied
              </div>
            </div>
            <Tag color={availableBeds > 0 ? 'green' : 'red'}>
              {availableBeds > 0 ? `${availableBeds} bed${availableBeds === 1 ? '' : 's'} available` : 'Full'}
            </Tag>
          </div>

          {occupants.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <Users size={14} aria-hidden="true" />
                Current Occupants ({occupants.length})
              </div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {occupants.map(student => (
                  <div
                    key={student.userId}
                    className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-800">{student.userName}</div>
                      <div className="truncate text-xs text-slate-500">
                        {student.roll_number || student.userMail || 'No roll number'}
                        {student.resident_type === 'staff' ? ' · Staff resident' : ''}
                      </div>
                    </div>
                    <Button
                      size="small"
                      danger
                      icon={<UserMinus size={14} />}
                      aria-label={`Unassign ${student.userName} from room ${selectedRoom.room_number}`}
                      loading={removingId === student.userId}
                      disabled={busy && removingId !== student.userId}
                      onClick={() => handleUnassign(student)}
                    >
                      Unassign
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {availableBeds <= 0 ? (
            <WorkspaceAlert
              type="info"
              showIcon
              title="This room is at full capacity. Unassign an occupant or choose another room with available beds."
            />
          ) : (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Assign Students ({selectedIds.length} / {availableBeds} selected)
                </span>
                <span className="text-xs text-slate-500">
                  Showing unassigned students in {selectedRoom.Hostel?.name || 'this hostel'}
                </span>
              </div>

              <Input
                aria-label="Search students to assign"
                placeholder="Search student by name, roll number, or email"
                allowClear
                className="mb-2.5"
                prefix={<Search size={15} aria-hidden="true" />}
                value={search}
                onChange={event => setSearch(event.target.value)}
                disabled={busy}
              />

              {loadError && <WorkspaceAlert type="error" showIcon title={loadError} className="mb-2.5" />}

              {loadingStudents ? (
                <div className="flex justify-center py-6">
                  <Spin size="small" />
                </div>
              ) : eligibleStudents.length > 0 ? (
                <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
                  {eligibleStudents.map(student => {
                    const checked = selectedIds.includes(student.userId);
                    const limitReached = !checked && selectedIds.length >= availableBeds;
                    return (
                      <label
                        key={student.userId}
                        className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors ${
                          checked
                            ? 'border-blue-300 bg-blue-50/70'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        } ${limitReached || busy ? 'cursor-not-allowed opacity-60' : ''}`}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={busy || limitReached}
                          onChange={() => toggleStudent(student.userId)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-slate-800">{student.userName}</div>
                          <div className="truncate text-xs text-slate-500">
                            {student.roll_number || 'No roll number'}
                            {student.userMail ? ` · ${student.userMail}` : ''}
                            {student.resident_type === 'staff' ? ' · Staff resident' : ''}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    search.trim()
                      ? 'No unassigned students match your search.'
                      : `No unassigned students in ${selectedRoom.Hostel?.name || 'this hostel'}.`
                  }
                />
              )}
            </div>
          )}
        </div>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="Select a room above to view current occupants and assign students."
        />
      )}
    </Modal>
  );
}
