import { useWorkspaceFeedback } from './workspaceFeedback';
import React, { useEffect, useState } from 'react';
import { Button, DatePicker, Input, Modal, Radio, Skeleton, Tag, Tooltip } from 'antd';
import Alert from './WorkspaceAlert';
import { ArrowRight, Ban, CheckCircle2, MoveRight, Users } from 'lucide-react';
import dayjs from 'dayjs';
import './RoomAvailability.css';

const REASON_PRESETS = ['Plumbing issue', 'Electrical fault', 'Broken furniture', 'Pest control', 'Painting / renovation'];

export const formatRoomAvailabilityDate = value => (value ? dayjs(value).format('D MMM YYYY') : null);

/** Small tags for a room's category and availability, used in room tables. */
export function RoomStatusBadges({ room }) {
  if (!room) return null;
  const unavailable = room.availability === 'unavailable';
  const details = [
    room.unavailable_by_name && `Marked by ${room.unavailable_by_name}`,
    room.expected_available_on && `Expected back ${formatRoomAvailabilityDate(room.expected_available_on)}`,
  ].filter(Boolean).join(' · ');
  return (
    <span className="room-status-tags">
      {room.room_category === 'staff' && <Tag color="blue">Staff</Tag>}
      {unavailable && (
        <Tooltip title={details || undefined}>
          <Tag color="red" icon={<Ban size={11} aria-hidden="true" />}>
            Unavailable{room.unavailable_reason ? ` · ${room.unavailable_reason}` : ''}
            {room.unavailable_since ? ` · since ${formatRoomAvailabilityDate(room.unavailable_since)}` : ''}
          </Tag>
        </Tooltip>
      )}
    </span>
  );
}

function RoomMovePreview({ from, moves, unplaced }) {
  const destinations = new Map();
  for (const move of moves) {
    if (!destinations.has(move.room_id)) {
      destinations.set(move.room_id, { roomNumber: move.room_number, floor: move.floor, residents: [] });
    }
    destinations.get(move.room_id).residents.push(move);
  }
  return (
    <section aria-label="Move preview" className="room-move-preview">
      <header className="room-move-preview-header">
        <h4>Move preview</h4>
        <span>From <strong>Room {from}</strong></span>
      </header>
      {[...destinations.entries()].map(([id, destination]) => (
        <section key={id} aria-label={`Destination Room ${destination.roomNumber}`} className="room-move-destination">
          <div className="room-move-destination-header">
            <ArrowRight size={17} aria-hidden="true" />
            <h5>Room {destination.roomNumber}</h5>
            {destination.floor != null && <span>{Number(destination.floor) === 0 ? 'Ground Floor (0)' : `Floor ${destination.floor}`}</span>}
            <span className="room-move-count">{destination.residents.length} {destination.residents.length === 1 ? 'person' : 'people'}</span>
          </div>
          <ul className="room-move-roster">
            {destination.residents.map(person => (
              <li key={person.student_id}>
                <strong>{person.userName}</strong>
                {(person.roll_number || person.resident_type === 'staff') &&
                  <span>{[person.resident_type === 'staff' && 'Staff', person.roll_number].filter(Boolean).join(' · ')}</span>}
                {person.fallback_used && <Tag color="gold">Rule fallback</Tag>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {unplaced.length > 0 && (
        <Alert type="warning" showIcon
          title={`${unplaced.length} ${unplaced.length === 1 ? 'person still needs' : 'people still need'} a room`}
          description={<ul className="room-move-unplaced">{unplaced.map(person => (
            <li key={person.student_id}><strong>{person.userName}</strong><span>{person.reason || 'No free bed'}</span></li>
          ))}</ul>}
        />
      )}
    </section>
  );
}

/**
 * Marks a room unavailable (with reason, optional return date and, for occupied rooms, move or keep)
 * or puts an unavailable room back into service. `setAvailability(roomId, body)` is the warden or admin API.
 */
export default function RoomAvailabilityModal({ open, room, setAvailability, onClose, onChanged }) {
  const { message } = useWorkspaceFeedback();
  const restoring = room?.availability === 'unavailable';
  const [lookLoading, setLookLoading] = useState(false);
  const [lookError, setLookError] = useState('');
  const [occupants, setOccupants] = useState([]);
  const [reason, setReason] = useState('');
  const [expectedDate, setExpectedDate] = useState(null);
  const [handling, setHandling] = useState(null);
  const [movePlan, setMovePlan] = useState(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !room) return undefined;
    setReason('');
    setExpectedDate(null);
    setHandling(null);
    setMovePlan(null);
    setOccupants([]);
    setLookError('');
    if (restoring) return undefined;
    let cancelled = false;
    setLookLoading(true);
    setAvailability(room.id, { availability: 'unavailable', dry_run: true })
      .then(res => { if (!cancelled) setOccupants(res.data?.data?.occupants || []); })
      .catch(error => { if (!cancelled) setLookError(error.response?.data?.message || 'Could not check who is in this room.'); })
      .finally(() => { if (!cancelled) setLookLoading(false); });
    return () => { cancelled = true; };
  }, [open, room, restoring, setAvailability]);

  async function chooseHandling(value) {
    setHandling(value);
    setMovePlan(null);
    if (value !== 'move') return;
    setPlanLoading(true);
    try {
      const res = await setAvailability(room.id, { availability: 'unavailable', occupant_handling: 'move', dry_run: true });
      setMovePlan(res.data?.data || null);
    } catch (error) {
      message.error(error.response?.data?.message || 'Could not plan where to move the occupants.');
      setHandling(null);
    } finally {
      setPlanLoading(false);
    }
  }

  const occupied = occupants.length > 0;
  const unplaced = movePlan?.unplaced || [];
  const reasonOk = reason.trim().length > 0;
  const canMark = !restoring && !lookLoading && !lookError && reasonOk
    && (!occupied || handling === 'keep' || (handling === 'move' && movePlan && !unplaced.length));

  async function save() {
    setSaving(true);
    try {
      const body = restoring
        ? { availability: 'available' }
        : {
            availability: 'unavailable',
            reason: reason.trim(),
            ...(expectedDate ? { expected_available_on: expectedDate.format('YYYY-MM-DD') } : {}),
            ...(occupied ? { occupant_handling: handling } : {}),
          };
      const res = await setAvailability(room.id, body);
      message.success(res.data?.message || (restoring ? 'Room is available again.' : 'Room marked unavailable.'));
      await onChanged?.(res.data?.data);
      onClose?.();
    } catch (error) {
      message.error(error.response?.data?.message || 'Could not change room availability.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onCancel={() => !saving && onClose?.()}
      closable={!saving}
      mask={{ closable: !saving }}
      width={restoring ? 480 : 620}
      title={(
        <span className="room-availability-title">
          {restoring ? <CheckCircle2 size={18} aria-hidden="true" /> : <Ban size={18} aria-hidden="true" />}
          {restoring ? `Make room ${room?.room_number} available` : `Mark room ${room?.room_number} unavailable`}
        </span>
      )}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Cancel</Button>,
        <Button key="save" type="primary" danger={!restoring} loading={saving}
          disabled={restoring ? false : !canMark} onClick={save}>
          {restoring ? 'Mark available' : handling === 'move' ? `Move ${movePlan?.moves?.length || 0} & mark unavailable` : 'Mark unavailable'}
        </Button>,
      ]}
    >
      {restoring ? (
        <div className="room-availability-restore">
          <p>Room <strong>{room?.room_number}</strong> will take new allotments again.</p>
          <dl>
            {room?.unavailable_reason && <div><dt>Reason</dt><dd>{room.unavailable_reason}</dd></div>}
            {room?.unavailable_since && <div><dt>Unavailable since</dt><dd>{formatRoomAvailabilityDate(room.unavailable_since)}</dd></div>}
            {room?.expected_available_on && <div><dt>Expected back</dt><dd>{formatRoomAvailabilityDate(room.expected_available_on)}</dd></div>}
          </dl>
        </div>
      ) : (
        <div className="room-availability-form">
          <label className="room-availability-field">
            <span>Reason <em aria-hidden="true">*</em></span>
            <Input aria-label="Reason" maxLength={255} showCount placeholder="What is wrong with the room?"
              value={reason} onChange={event => setReason(event.target.value)} disabled={saving} />
          </label>
          <div className="room-availability-presets" role="group" aria-label="Common reasons">
            {REASON_PRESETS.map(preset => (
              <button key={preset} type="button" className={reason === preset ? 'is-active' : ''}
                onClick={() => setReason(preset)} disabled={saving}>{preset}</button>
            ))}
          </div>
          <label className="room-availability-field">
            <span>Expected back (optional)</span>
            <DatePicker aria-label="Expected return date" value={expectedDate} onChange={setExpectedDate} disabled={saving}
              format="D MMM YYYY" disabledDate={date => date && date.isBefore(dayjs().startOf('day'))} />
          </label>

          {lookLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : lookError ? (
            <Alert type="error" showIcon title={lookError} />
          ) : occupied ? (
            <section className="room-availability-occupants" aria-label="People in this room">
              <h3><Users size={15} aria-hidden="true" />{occupants.length} {occupants.length === 1 ? 'person lives' : 'people live'} here</h3>
              {!(handling === 'move' && movePlan) && <ul>
                {occupants.map(person => (
                  <li key={person.student_id}>
                    {person.userName}{person.roll_number ? ` · ${person.roll_number}` : ''}
                    {person.resident_type === 'staff' && <Tag color="purple">Staff</Tag>}
                  </li>
                ))}
              </ul>}
              <Radio.Group className="room-availability-choice" value={handling} onChange={event => chooseHandling(event.target.value)} disabled={saving}>
                <Radio value="move">
                  <span className="room-availability-choice-title"><MoveRight size={14} aria-hidden="true" />Move them now</span>
                  <span className="room-availability-choice-desc">Keep everyone together if one eligible room can fit them. Split the group across rooms when needed.</span>
                </Radio>
                <Radio value="keep">
                  <span className="room-availability-choice-title"><Users size={14} aria-hidden="true" />Keep them in the room</span>
                  <span className="room-availability-choice-desc">They stay where they are. Nobody new can be placed here.</span>
                </Radio>
              </Radio.Group>

              {handling === 'move' && (
                planLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : movePlan && (
                  <RoomMovePreview from={room.room_number} moves={movePlan.moves ?? []} unplaced={unplaced} />
                )
              )}
            </section>
          ) : (
            <p className="room-availability-note">The room is empty. It will be skipped by every allotment until you make it available again.</p>
          )}
        </div>
      )}
    </Modal>
  );
}
