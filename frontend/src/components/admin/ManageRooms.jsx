import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Card, Col, Button, Space, Tag, Modal, Input, Form, InputNumber, Select, Row, Table, Typography } from 'antd';
import { message } from '../common/workspaceFeedback';
import { Plus, RefreshCw, Search, UserPlus } from 'lucide-react';
import { adminAPI } from '../../services/api';
import { availabilityOptions, categoryOptions, filterRooms, occupancyOptions, roomHasOccupants } from '../../utils/roomDirectory';
import BulkRoomCreator from '../common/BulkRoomCreator';
import RoomAssignmentModal, { getRoomCapacity, getRoomUsedBeds } from './RoomAssignmentModal';
import WorkspaceAlert from '../common/WorkspaceAlert';
import SelectionOptions from '../common/SelectionOptions';
import RoomAvailabilityModal, { RoomStatusBadges } from '../common/RoomAvailabilityModal';
import RoomCategoryBar from '../common/RoomCategoryBar';

const { Text } = Typography;

export default function ManageRooms({ active = true }) {
  const [form] = Form.useForm();
  const formHostel = Form.useWatch('hostel_id', form);
  const [rooms, setRooms] = useState([]);
  const [hostels, setHostels] = useState([]);
  const [roomTypes, setRoomTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const loadRevision = useRef(0);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [hostelFilter, setHostelFilter] = useState();
  const [occupancy, setOccupancy] = useState();
  const [floor, setFloor] = useState();
  const [category, setCategory] = useState();
  const [availability, setAvailability] = useState();
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignTargetRoom, setAssignTargetRoom] = useState(null);
  const [availabilityRoom, setAvailabilityRoom] = useState(null);
  const [selectedRoomIds, setSelectedRoomIds] = useState([]);

  const fetchData = useCallback(async () => {
    const revision = ++loadRevision.current;
    setLoading(true);
    setError('');
    try {
      const [roomResponse, hostelResponse, typeResponse] = await Promise.all([
        adminAPI.getRooms(), adminAPI.getHostels(), adminAPI.getRoomTypes()
      ]);
      if (revision !== loadRevision.current) return;
      setRooms(roomResponse.data.data || []);
      setHostels(hostelResponse.data.data || []);
      setRoomTypes(typeResponse.data.data || []);
    } catch (error) {
      if (revision === loadRevision.current) setError(error.message || 'Unable to load rooms.');
    } finally {
      if (revision === loadRevision.current) setLoading(false);
    }
  }, []);

  useEffect(() => { if (active) fetchData(); }, [active, fetchData]);

  const openRoom = (room) => {
    setEditingId(room?.id ?? null);
    form.resetFields();
    form.setFieldsValue(room
      ? { hostel_id: room.hostel_id, room_type_id: room.room_type_id, room_number: room.room_number, floor: room.floor }
      : { hostel_id: hostelFilter });
    setIsModalOpen(true);
  };

  const saveRoom = async (values) => {
    setSaving(true);
    try {
      if (editingId) await adminAPI.updateRoom(editingId, values);
      else await adminAPI.createRoom(values);
      message.success(editingId ? 'Room updated.' : 'Room added.');
      setIsModalOpen(false);
      await fetchData();
    } catch (error) {
      message.error(error.message || 'Unable to save room.');
    } finally {
      setSaving(false);
    }
  };

  const deleteRoom = (room) => {
    Modal.confirm({
      title: `Delete room ${room.room_number}?`,
      content: room.Hostel?.name,
      okText: 'Delete room',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await adminAPI.deleteBulkRooms({ room_ids: [room.id], hostel_id: Number(room.hostel_id) });
          setRooms(current => current.filter(item => item.id !== room.id));
          message.success('Room deleted.');
          await fetchData();
        } catch (error) {
          message.error(error.message || 'Unable to delete room.');
          throw error;
        }
      }
    });
  };

  const openAssign = (room = null) => {
    setAssignTargetRoom(room);
    setAssignModalOpen(true);
  };

  const visibleRooms = filterRooms(rooms, { search, hostel: hostelFilter, occupancy, floor, category, availability });
  const selectedRooms = visibleRooms.filter(room => selectedRoomIds.includes(room.id));
  const hasFilters = Boolean(search.trim() || hostelFilter || occupancy || floor != null || category || availability);
  const updateFilter = setter => value => { setter(value); setSelectedRoomIds([]); };
  const clearFilters = () => {
    setSearch('');
    setHostelFilter(undefined);
    setOccupancy(undefined);
    setFloor(undefined);
    setCategory(undefined);
    setAvailability(undefined);
    setSelectedRoomIds([]);
  };
  const hostelOptions = hostels.map(hostel => ({ value: hostel.id, label: hostel.name }));
  const typeOptions = roomTypes.filter(type => Number(type.hostel_id) === Number(formHostel))
    .map(type => ({ value: type.id, label: type.name }));

  return <Card>
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        <h2 className="text-base font-semibold text-slate-900 m-0">Room Directory</h2>
        {!loading && !error && (
          <Tag className="m-0 rounded-full border-slate-200 bg-slate-50 text-slate-600 font-medium">
            {hasFilters ? `${visibleRooms.length} of ${rooms.length}` : rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}
          </Tag>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<RefreshCw size={16} />} loading={loading} onClick={fetchData}>Refresh</Button>
        <Button icon={<UserPlus size={16} />} disabled={loading || Boolean(error) || rooms.length === 0} onClick={() => openAssign()}>Assign Room</Button>
        <BulkRoomCreator isAdmin triggerType="default" onCreated={fetchData} />
        <Button type="primary" icon={<Plus size={16} />} disabled={loading || Boolean(error)} onClick={() => openRoom()}>Add Room</Button>
      </div>
    </div>
    <div className="flex flex-wrap items-end gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200/80 mb-4">
      <Input className="w-full sm:w-64" aria-label="Search room number" placeholder="Search room number" allowClear
        prefix={<Search size={16} aria-hidden="true" />} value={search} onChange={event => updateFilter(setSearch)(event.target.value)} />
      <Select className="w-full sm:w-48" aria-label="Filter rooms by hostel" placeholder="All hostels" allowClear
        value={hostelFilter} onChange={updateFilter(setHostelFilter)} options={hostelOptions} />
      <Select className="w-full sm:w-36" aria-label="Filter rooms by floor" placeholder="All floors" allowClear
        value={floor} onChange={updateFilter(setFloor)}
        options={[...new Set(rooms.map(room => room.floor).filter(value => value != null))].sort((a, b) => a - b)
          .map(value => ({ value, label: `Floor ${value}` }))} />
      {[
        { label: 'Category', key: 'category', value: category, setter: setCategory, options: categoryOptions },
        { label: 'Availability', key: 'availability', value: availability, setter: setAvailability, options: availabilityOptions },
        { label: 'Occupancy', key: 'occupancy', value: occupancy, setter: setOccupancy, options: occupancyOptions },
      ].map(({ label, key, value, setter, options }) => (
        <div key={key}>
          <span id={`admin-room-filter-${key}`} className="block mb-1 text-xs text-slate-600">{label}</span>
          <SelectionOptions name={`admin-room-filter-${key}`} aria-labelledby={`admin-room-filter-${key}`} value={value ?? 'all'} options={options}
            onChange={next => updateFilter(setter)(next === 'all' ? undefined : next)} />
        </div>
      ))}
      {hasFilters && (
        <Button type="link" size="small" className="ml-auto px-1" onClick={clearFilters}>
          Clear filters
        </Button>
      )}
    </div>
    {error && <WorkspaceAlert type="error" showIcon title={error} className="mb-4" />}
    {adminAPI.setRoomCategories && <>
      <Button size="small" className="mb-3" disabled={loading || Boolean(error) || !visibleRooms.length}
        onClick={() => setSelectedRoomIds(visibleRooms.map(room => room.id))}>Select Filtered Rooms</Button>
      <RoomCategoryBar selectedRooms={selectedRooms} setRoomCategories={adminAPI.setRoomCategories}
        onClear={() => setSelectedRoomIds([])} onChanged={fetchData} />
    </>}
    <Table rowKey="id" loading={loading} dataSource={visibleRooms} scroll={{ x: 1180 }}
      rowSelection={{ selectedRowKeys: selectedRoomIds, onChange: keys => setSelectedRoomIds(keys), preserveSelectedRowKeys: true }}
      pagination={{ defaultPageSize: 10, showSizeChanger: true, showTotal: (total, [first, last]) => <Text type="secondary" className="text-xs">{first}–{last} of {total} rooms</Text> }}
      locale={{ emptyText: error ? 'Rooms could not be loaded' : (hasFilters ? 'No rooms match your filters' : 'No rooms yet') }}
      columns={[
        { title: 'Room number', dataIndex: 'room_number', width: 130, render: value => <span className="font-semibold text-slate-900">{value}</span> },
        { title: 'Hostel', key: 'hostel', render: (_, room) => room.Hostel?.name || '—' },
        { title: 'Floor', dataIndex: 'floor', align: 'center', width: 90, render: value => value ?? '—' },
        { title: 'Room type', key: 'type', render: (_, room) => room.RoomType?.name || '—' },
        { title: 'Occupancy', key: 'occupancy', width: 160, render: (_, room) => {
          const used = getRoomUsedBeds(room);
          const capacity = getRoomCapacity(room);
          const isFull = capacity > 0 && used >= capacity;
          const occupied = roomHasOccupants(room) || used > 0;
          const color = isFull ? 'red' : occupied ? 'blue' : 'green';
          const label = isFull ? 'Full' : occupied ? 'Occupied' : 'Empty';
          return (
            <div className="inline-flex items-center gap-2.5">
              <Tag color={color} className="m-0 min-w-[74px] text-center">{label}</Tag>
              {capacity > 0 && <span className="text-xs font-medium text-slate-600 tabular-nums">{used} / {capacity}</span>}
            </div>
          );
        } },
        { title: 'Status', key: 'status', width: 200, render: (_, room) => (
          room.availability === 'unavailable' || room.room_category === 'staff'
            ? <RoomStatusBadges room={room} />
            : <Text type="secondary" className="text-xs">Available</Text>
        ) },
        { title: 'Actions', key: 'actions', align: 'center', width: 340, render: (_, room) => <Space size="small">
          <Button size="small" aria-label={`Assign student to room ${room.room_number}`} disabled={loading || Boolean(error) || room.availability === 'unavailable'}
            title={room.availability === 'unavailable' ? 'This room is unavailable' : undefined} onClick={() => openAssign(room)}>Assign</Button>
          <Button size="small" aria-label={`${room.availability === 'unavailable' ? 'Mark available' : 'Mark unavailable'}: room ${room.room_number}`}
            disabled={loading || Boolean(error)} onClick={() => setAvailabilityRoom(room)}>
            {room.availability === 'unavailable' ? 'Mark available' : 'Mark unavailable'}
          </Button>
          <Button size="small" aria-label={`Edit room ${room.room_number}`} disabled={loading || Boolean(error)} onClick={() => openRoom(room)}>Edit</Button>
          <Button size="small" danger aria-label={`Delete room ${room.room_number}`} disabled={loading || Boolean(error) || roomHasOccupants(room)}
            title={roomHasOccupants(room) ? 'Occupied rooms cannot be deleted' : undefined} onClick={() => deleteRoom(room)}>Delete</Button>
        </Space> },
      ]} />
    <Modal title={editingId ? 'Edit Room' : 'Add Room'} open={isModalOpen} onCancel={() => setIsModalOpen(false)}
      onOk={() => form.submit()} okText={editingId ? 'Save changes' : 'Add room'} confirmLoading={saving} forceRender
      cancelButtonProps={{ disabled: saving }} closable={!saving} keyboard={!saving} mask={{ closable: !saving }}>
      <Form form={form} name="admin-room" layout="vertical" onFinish={saveRoom} disabled={saving}
        onValuesChange={changed => { if (Object.hasOwn(changed, 'hostel_id')) form.setFieldValue('room_type_id', undefined); }}>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Form.Item name="hostel_id" label="Hostel" rules={[{ required: true }]}>
              <Select placeholder="Choose a hostel" options={hostelOptions} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="room_type_id" label="Room type" rules={[{ required: true }]}>
              <Select placeholder={formHostel ? 'Choose a room type' : 'Choose a hostel first'} disabled={!formHostel}
                options={typeOptions} notFoundContent="No room types for this hostel" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="room_number" label="Room number" rules={[{ required: true, whitespace: true }]}>
              <Input placeholder="e.g. A-101" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="floor" label="Floor" rules={[{ required: true }]}>
              <InputNumber min={0} precision={0} className="w-full" />
            </Form.Item>
          </Col>
        </Row>
      </Form>
    </Modal>
    <RoomAvailabilityModal open={Boolean(availabilityRoom)} room={availabilityRoom} setAvailability={adminAPI.setRoomAvailability}
      onClose={() => setAvailabilityRoom(null)} onChanged={fetchData} />
    <RoomAssignmentModal
      open={assignModalOpen}
      initialRoom={assignTargetRoom}
      defaultHostelId={hostelFilter}
      rooms={rooms}
      hostels={hostels}
      onClose={() => { setAssignModalOpen(false); setAssignTargetRoom(null); }}
      onUpdated={fetchData}
    />
  </Card>;
}
