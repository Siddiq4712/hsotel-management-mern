import React from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, ConfigProvider, message, Modal } from 'antd';
import ManageRooms from './ManageRooms';
import RoomManagementTabs from './RoomManagementTabs';
import { adminAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  adminAPI: {
    getHostels: vi.fn(),
    getRoomTypes: vi.fn(),
    getRooms: vi.fn(),
    setRoomCategories: vi.fn(),
    updateRoomType: vi.fn(),
    deleteBulkRooms: vi.fn(),
    getAssignableStudents: vi.fn(),
    assignRoomStudents: vi.fn(),
    unassignRoomStudent: vi.fn(),
  }
}));

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  message.destroy();
  vi.restoreAllMocks();
});

it('bulk marks only the rooms visible after admin filters are applied', async () => {
  const data = list => ({ data: { data: list } });
  const hostel = { id: 3, name: 'Maple Hall' };
  const type = { id: 7, name: 'Double', hostel_id: 3, capacity: 2 };
  const room = { hostel_id: 3, room_type_id: 7, floor: 0, room_category: 'student', availability: 'available', RoomType: type };
  adminAPI.getHostels.mockResolvedValue(data([hostel]));
  adminAPI.getRoomTypes.mockResolvedValue(data([type]));
  adminAPI.getRooms.mockResolvedValue(data([
    { ...room, id: 4, room_number: 'A-101' },
    { ...room, id: 5, room_number: 'A-102', floor: 1 },
    { ...room, id: 6, room_number: 'A-103', availability: 'unavailable' },
  ]));
  adminAPI.setRoomCategories.mockResolvedValue(data({}));

  render(<ConfigProvider theme={{ token: { motion: false } }}><App><ManageRooms /></App></ConfigProvider>);
  await screen.findByRole('cell', { name: 'A-101' });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Filter rooms by floor' }));
  fireEvent.click(await screen.findByText('Floor 0', { selector: '.ant-select-item-option-content' }));
  const availability = within(screen.getByRole('radiogroup', { name: 'Availability' }));
  expect(availability.getByRole('radio', { name: 'All' })).toBeChecked();
  fireEvent.click(availability.getByRole('radio', { name: 'Available' }));
  expect(screen.queryByRole('cell', { name: 'A-102' })).not.toBeInTheDocument();
  expect(screen.queryByRole('cell', { name: 'A-103' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Select Filtered Rooms' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mark as staff rooms' }));
  await waitFor(() => expect(adminAPI.setRoomCategories).toHaveBeenCalledExactlyOnceWith({ room_ids: [4], room_category: 'staff' }));
}, 120000);

it('keeps room type editing and protects occupied rooms in the filtered directory', async () => {
  const data = list => ({ data: { data: list } });
  const hostel = { id: 3, name: 'Maple Hall' };
  const type = { id: 7, name: 'Double', hostel_id: 3, capacity: 2, description: 'Two beds' };
  const empty = { id: 4, room_number: 'A-101', hostel_id: 3, room_type_id: 7, Hostel: hostel, RoomType: type };
  const occupied = { ...empty, id: 5, room_number: 'A-102', occupancy_count: 1 };
  adminAPI.getHostels.mockResolvedValue(data([hostel]));
  adminAPI.getRoomTypes.mockResolvedValue(data([type]));
  adminAPI.getRooms.mockResolvedValue(data([empty, occupied]));
  adminAPI.updateRoomType.mockResolvedValue(data({ ...type, name: 'Twin' }));
  adminAPI.deleteBulkRooms.mockImplementation(async () => {
    adminAPI.getRooms.mockResolvedValue(data([occupied]));
    return data({ deleted: 1 });
  });
  const confirmation = vi.spyOn(Modal, 'confirm').mockImplementation(() => ({}));

  render(<ConfigProvider theme={{ token: { motion: false } }}><RoomManagementTabs /></ConfigProvider>);
  const edit = await screen.findByRole('button', { name: 'Edit room type Double' }, { timeout: 10000 });
  fireEvent.click(edit);
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Room type name'), { target: { value: 'Twin' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(adminAPI.updateRoomType).toHaveBeenCalledWith(7, expect.objectContaining({ name: 'Twin', hostel_id: 3 })), { timeout: 5000 });

  fireEvent.click(screen.getByRole('tab', { name: 'Rooms' }));
  expect(await screen.findByRole('button', { name: 'Delete room A-102' })).toBeDisabled();
  const search = screen.getByRole('textbox', { name: 'Search room number' });
  fireEvent.change(search, { target: { value: '101' } });
  expect(screen.queryByRole('cell', { name: 'A-102' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete room A-101' }));
  expect(confirmation).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delete room A-101?' }));
  expect(adminAPI.deleteBulkRooms).not.toHaveBeenCalled();

  await act(async () => confirmation.mock.calls[0][0].onOk());
  expect(adminAPI.deleteBulkRooms).toHaveBeenCalledWith({ room_ids: [4], hostel_id: 3 });
  expect(screen.getByText('No rooms match your filters')).toBeInTheDocument();
}, 120000);

it('allows admin to assign and unassign students from Manage Rooms within room capacity and hostel', async () => {
  const data = list => ({ data: { data: list } });
  const maple = { id: 3, name: 'Maple Hall' };
  const cedar = { id: 4, name: 'Cedar Hall' };
  const type = { id: 7, name: 'Double', hostel_id: 3, capacity: 2, description: 'Two beds' };
  const roomA = {
    id: 40,
    room_number: 'A-101',
    hostel_id: 3,
    room_type_id: 7,
    occupancy_count: 1,
    is_occupied: true,
    Hostel: maple,
    RoomType: type,
    tbl_RoomAllotments: [
      { id: 1, student_id: 11, is_active: true, AllotmentStudent: { userId: 11, userName: 'Resident One', roll_number: 'NEC11' } }
    ],
  };
  const students = [
    { userId: 22, userName: 'Resident Two', roll_number: 'NEC22', hostel_id: 3 },
    { userId: 23, userName: 'Resident Three', roll_number: 'NEC23', hostel_id: 3 },
    { userId: 24, userName: 'Other Hostel Student', roll_number: 'NEC24', hostel_id: 4 },
  ];

  adminAPI.getHostels.mockResolvedValue(data([maple, cedar]));
  adminAPI.getRoomTypes.mockResolvedValue(data([type]));
  adminAPI.getRooms.mockResolvedValue(data([roomA]));
  adminAPI.getAssignableStudents.mockResolvedValue(data(students));
  adminAPI.assignRoomStudents.mockResolvedValue({ data: { success: true, message: 'Student assigned to room A-101.' } });
  adminAPI.unassignRoomStudent.mockResolvedValue({ data: { success: true, message: 'Student removed from the room.' } });
  const confirmation = vi.spyOn(Modal, 'confirm').mockImplementation(() => ({}));

  render(<ConfigProvider theme={{ token: { motion: false } }}><RoomManagementTabs /></ConfigProvider>);
  fireEvent.click(await screen.findByRole('tab', { name: 'Rooms' }));

  const assignBtn = await screen.findByRole('button', { name: 'Assign student to room A-101' });
  fireEvent.click(assignBtn);

  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByText('Resident One')).toBeInTheDocument();
  expect(dialog.getByText('1 bed available')).toBeInTheDocument();
  expect(dialog.queryByText('Other Hostel Student')).not.toBeInTheDocument();

  const residentTwoCheckbox = dialog.getByRole('checkbox', { name: /Resident Two/ });
  const residentThreeCheckbox = dialog.getByRole('checkbox', { name: /Resident Three/ });
  fireEvent.click(residentTwoCheckbox);
  expect(residentThreeCheckbox).toBeDisabled();

  fireEvent.click(dialog.getByRole('button', { name: 'Assign (1)' }));
  await waitFor(() => expect(adminAPI.assignRoomStudents).toHaveBeenCalledWith(40, { student_ids: [22] }));

  // Reopen to verify unassign flow
  fireEvent.click(await screen.findByRole('button', { name: 'Assign student to room A-101' }));
  const reopenedDialog = within(await screen.findByRole('dialog'));
  fireEvent.click(await reopenedDialog.findByRole('button', { name: 'Unassign Resident One from room A-101' }));
  expect(confirmation).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remove Resident One from Room A-101?' }));
  await act(async () => confirmation.mock.calls[0][0].onOk());
  expect(adminAPI.unassignRoomStudent).toHaveBeenCalledWith(40, { student_id: 11 });
}, 120000);
