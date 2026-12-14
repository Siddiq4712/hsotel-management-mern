import React, { useEffect, useState } from 'react';
import { Button, Collapse, Empty, Segmented, Skeleton, Space, Table, Tag } from 'antd';
import Alert from './WorkspaceAlert';
import { availabilityOptions, categoryOptions } from '../../utils/roomDirectory';
import RoomAvailabilityModal, { formatRoomAvailabilityDate, RoomStatusBadges } from './RoomAvailabilityModal';

export function OccupancyRoomFilters({ category, availability, onChange }) {
  return <Space wrap className="mb-3">
    <span>Category</span>
    <Segmented aria-label="Room category" value={category} options={categoryOptions}
      onChange={value => onChange({ category: value })} />
    <span>Availability</span>
    <Segmented aria-label="Room availability" value={availability} options={availabilityOptions}
      onChange={value => onChange({ availability: value })} />
  </Space>;
}

export default function RoomOccupancyLists({
  fetchRoomDetails, setRoomAvailability, onRoomsChanged, onAvailabilityChange,
  hostelId = 'all', view = 'floors', showHostel = false, revision = 0, active = true,
}) {
  const [filters, setFilters] = useState({ category: 'all', availability: 'all' });
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [availabilityRoom, setAvailabilityRoom] = useState(null);
  const unavailable = view === 'unavailable';
  const { category } = filters;
  const availability = unavailable ? 'unavailable' : filters.availability;

  useEffect(() => {
    if (!active || !fetchRoomDetails) return undefined;
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchRoomDetails({
      ...(hostelId !== 'all' && { hostel_id: hostelId }),
      ...(category !== 'all' && { category }),
      ...(availability !== 'all' && { availability }),
    }).then(response => {
      if (!cancelled) setRooms(response.data?.data ?? []);
    }).catch(err => {
      if (!cancelled) setError(err.response?.data?.message || 'Could not load rooms.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [active, fetchRoomDetails, hostelId, category, availability, revision, retry]);

  const columns = [
    { title: 'Room', dataIndex: 'room_number', render: (number, room) => <strong>
      {number}{unavailable && showHostel && ` · ${room.hostelName}`}
    </strong> },
    ...(unavailable ? [
      { title: 'Reason', dataIndex: 'unavailable_reason', render: value => value || '—' },
      { title: 'Marked by', dataIndex: 'unavailable_by_name', render: (value, room) => value || room.unavailable_by || '—' },
      { title: 'Since', dataIndex: 'unavailable_since', render: value => formatRoomAvailabilityDate(value) || '—' },
      { title: 'Expected return', dataIndex: 'expected_available_on', render: value => formatRoomAvailabilityDate(value) || '—' },
    ] : [
      { title: 'Room type', dataIndex: 'roomTypeName' },
      { title: 'Status', key: 'badges', render: (_, room) => <RoomStatusBadges room={room} /> },
      { title: 'Occupancy', key: 'occupancy', render: (_, room) => `${room.occupied} / ${room.capacity}` },
      { title: 'Free beds', key: 'openSlots', render: (_, room) => room.categoryOpenSlots ?? room.openSlots },
    ]),
    {
      title: unavailable ? 'Occupants still inside' : 'Occupants',
      key: 'occupants',
      render: (_, room) => room.occupants?.length
        ? <Space wrap size={[0, 4]}>{room.occupants.map(person => (
            <Tag key={person.userId}>{person.userName}{person.resident_type === 'staff' && ' · Staff'}</Tag>
          ))}</Space>
        : room.occupied || 'None',
    },
    ...(setRoomAvailability ? [{
      title: 'Action', key: 'action', render: (_, room) => {
        const label = room.availability === 'unavailable' ? 'Mark available' : 'Mark unavailable';
        return <Button size="small" aria-label={`${label}: room ${room.room_number}`}
          onClick={() => (onAvailabilityChange ?? setAvailabilityRoom)(room)}>{label}</Button>;
      },
    }] : []),
  ];
  const table = rows => <Table size="small" rowKey="id" columns={columns} dataSource={rows}
    pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} />;

  const floors = new Map();
  if (!unavailable) {
    for (const room of rooms) {
      const key = `${room.hostel_id}:${room.floor ?? 'unassigned'}`;
      if (!floors.has(key)) floors.set(key, {
        key, label: showHostel ? `${room.hostelName} · ${room.floorLabel}` : room.floorLabel, rooms: [],
      });
      floors.get(key).rooms.push(room);
    }
  }

  return <>
    {!unavailable && <OccupancyRoomFilters {...filters} onChange={values => setFilters(previous => ({ ...previous, ...values }))} />}
    {loading ? <Skeleton active paragraph={{ rows: 2 }} /> : error ? (
      <Alert showIcon type="error" title={error} action={<Button onClick={() => setRetry(value => value + 1)}>Retry</Button>} />
    ) : !rooms.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={unavailable ? 'No unavailable rooms.' : 'No rooms match these filters.'} />
      : unavailable ? table(rooms)
        : <Collapse defaultActiveKey={[floors.keys().next().value]}
          items={[...floors.values()].map(floor => ({ key: floor.key, label: floor.label, children: table(floor.rooms) }))} />}
    {setRoomAvailability && !onAvailabilityChange && <RoomAvailabilityModal
      open={Boolean(availabilityRoom)} room={availabilityRoom} setAvailability={setRoomAvailability}
      onClose={() => setAvailabilityRoom(null)} onChanged={async () => {
        setRetry(value => value + 1);
        await onRoomsChanged?.();
      }} />}
  </>;
}
