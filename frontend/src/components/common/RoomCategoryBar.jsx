import { useWorkspaceFeedback } from './workspaceFeedback';
import React, { useState } from 'react';
import { Button, Modal } from 'antd';
import { Briefcase, GraduationCap, X } from 'lucide-react';
import './RoomAvailability.css';

/**
 * Bar shown above a room table while rooms are selected. Sets the selected rooms to
 * student or staff rooms. `setRoomCategories({ room_ids, room_category })` is the warden or admin API.
 * Rooms with students in them cannot become staff rooms; the server skips them and they are listed.
 */
export default function RoomCategoryBar({ selectedRooms, setRoomCategories, onClear, onChanged }) {
  const { message } = useWorkspaceFeedback();
  const [saving, setSaving] = useState(null);
  const [skipped, setSkipped] = useState(null);
  if (!selectedRooms.length && !skipped) return null;

  async function apply(category) {
    setSaving(category);
    try {
      const res = await setRoomCategories({ room_ids: selectedRooms.map(room => room.id), room_category: category });
      const result = res.data?.data || {};
      if (result.skipped?.length) {
        message.warning(res.data?.message);
        setSkipped(result.skipped);
      } else {
        message.success(res.data?.message || 'Room categories updated.');
      }
      onClear?.();
      await onChanged?.();
    } catch (error) {
      message.error(error.response?.data?.message || 'Could not change room categories.');
    } finally {
      setSaving(null);
    }
  }

  const staffCount = selectedRooms.filter(room => room.room_category === 'staff').length;
  return (
    <>
      {selectedRooms.length > 0 && (
        <div className="room-category-bar" role="region" aria-label="Selected rooms">
          <strong>{selectedRooms.length} {selectedRooms.length === 1 ? 'room' : 'rooms'} selected</strong>
          <span className="room-category-bar-mix">{staffCount} staff · {selectedRooms.length - staffCount} student</span>
          <span className="room-category-bar-actions">
            <Button size="small" icon={<GraduationCap size={14} aria-hidden="true" />} loading={saving === 'student'}
              disabled={Boolean(saving) || staffCount === 0} onClick={() => apply('student')}>Mark as student rooms</Button>
            <Button size="small" icon={<Briefcase size={14} aria-hidden="true" />} loading={saving === 'staff'}
              disabled={Boolean(saving) || staffCount === selectedRooms.length} onClick={() => apply('staff')}>Mark as staff rooms</Button>
            <Button size="small" type="text" aria-label="Clear selection" icon={<X size={14} aria-hidden="true" />}
              disabled={Boolean(saving)} onClick={onClear} />
          </span>
        </div>
      )}
      <Modal open={Boolean(skipped)} title="Some rooms were not changed" onCancel={() => setSkipped(null)}
        footer={<Button type="primary" onClick={() => setSkipped(null)}>OK</Button>}>
        <ul className="room-category-skipped">
          {(skipped || []).map(item => (
            <li key={item.id}><strong>{item.room_number ? `Room ${item.room_number}` : `Room #${item.id}`}</strong><span>{item.reason}</span></li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
