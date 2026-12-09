import React from 'react';
import { Space, Tag } from 'antd';
import { canOccupy, compareRoomNumbers, isRoomUnavailable, roomCategory } from '../../../../shared/roomAllocationRules';

export const compareRoomPositions = (a, b) => Number(a.floor) - Number(b.floor) || compareRoomNumbers(a.room_number, b.room_number);

export function roomRangeOption(room, residentType, showRoomType = false) {
  const description = [room.room_number, `Floor ${room.floor}`, showRoomType && room.RoomType?.name].filter(Boolean).join(' · ');
  const staff = roomCategory(room) === 'staff';
  const unavailable = isRoomUnavailable(room);
  const label = [description, staff && 'Staff', unavailable && 'Unavailable'].filter(Boolean).join(' · ');
  return { value: room.id, label, description, staff, unavailable, disabled: !canOccupy(room, residentType) };
}

export function renderRoomRangeOption({ data }) {
  if (!data.staff && !data.unavailable) return data.label;
  return <Space size="small">
    {data.description}
    {data.staff && <Tag color="blue">Staff</Tag>}
    {data.unavailable && <Tag color="red">Unavailable</Tag>}
  </Space>;
}
