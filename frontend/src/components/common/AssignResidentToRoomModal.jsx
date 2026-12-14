import React, { useEffect, useState } from 'react';
import { Input, Modal, Radio, Spin } from 'antd';
import Alert from './WorkspaceAlert';
import { BedDouble, Search } from 'lucide-react';
import { residentKind } from '../../../../shared/roomAllocationRules';
import './AssignResidentToRoomModal.css';

export default function AssignResidentToRoomModal({ room, assignment, onClose, onAssigned }) {
  const [residents, setResidents] = useState([]);
  const [residentId, setResidentId] = useState();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    assignment.loadResidents(room).then(people => {
      if (active) setResidents(people);
    }).catch(err => {
      if (active) setError(err.response?.data?.message || 'Unable to load residents waiting for a room.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [assignment, room]);

  const options = residents.filter(person => {
    return Number(person.hostel_id) === Number(room.hostel_id)
      && !person.room_number
      && !person.tbl_RoomAllotments?.some(allotment => allotment.is_active !== false)
      && room.openSlotsByResident?.[residentKind(person)] > 0;
  }).map(person => ({
    value: person.userId ?? person.id,
    name: person.userName ?? person.username,
    details: [person.roll_number, residentKind(person) === 'staff' && 'Staff'].filter(Boolean).join(' · '),
  }));
  const query = search.trim().toLowerCase();
  const visibleOptions = options.filter(({ name, details }) => `${name ?? ''} ${details}`.toLowerCase().includes(query));
  const canAssign = visibleOptions.some(option => option.value === residentId);

  async function assign() {
    if (!canAssign || saving) return;
    setSaving(true);
    setError('');
    try {
      await assignment.assign(room, residentId);
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to assign this resident.');
      setSaving(false);
      return;
    }
    await onAssigned();
  }

  return (
    <Modal open centered width={500} className="assign-resident-modal"
      title={`Assign a resident to Room ${room.room_number}`} onCancel={saving ? undefined : onClose}
      onOk={assign} okText="Assign resident" confirmLoading={saving}
      okButtonProps={{ disabled: loading || !canAssign }}
      cancelButtonProps={{ disabled: saving }} closable={!saving} keyboard={!saving} mask={{ closable: !saving }}>
      <div className="assign-resident-content">
        <div className="assign-resident-room">
          <span className="assign-resident-room-icon"><BedDouble size={20} aria-hidden="true" /></span>
          <div>
            <strong>{room.hostelName}</strong>
            <span>{room.occupied} of {room.capacity} beds occupied</span>
          </div>
        </div>
        {error && <Alert type="error" showIcon title={error} />}
        <div className="assign-resident-picker">
          <label htmlFor="occupancy-resident-picker">Resident without a room</label>
          <Input id="occupancy-resident-picker" placeholder="Search name or resident code" allowClear
            prefix={<Search size={16} aria-hidden="true" />} disabled={saving || loading || !options.length}
            value={search} onChange={event => setSearch(event.target.value)} />
          {loading ? (
            <div className="assign-resident-state" role="status"><Spin size="small" /> Loading residents…</div>
          ) : visibleOptions.length > 0 ? (
            <Radio.Group className="assign-resident-list" name="occupancy-resident"
              aria-label="Eligible residents" disabled={saving} value={residentId}
              onChange={event => setResidentId(event.target.value)}>
              {visibleOptions.map(option => (
                <Radio key={option.value} value={option.value} className="assign-resident-option">
                  <strong>{option.name}</strong>
                  {option.details && <span className="assign-resident-details">{option.details}</span>}
                </Radio>
              ))}
            </Radio.Group>
          ) : (options.length > 0 || !error) && (
            <div className="assign-resident-state" role="status">
              {query ? 'No residents match your search.' : 'No eligible residents are waiting for a room in this hostel.'}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
