import React from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, ConfigProvider, message, Modal } from 'antd';
import { adminAPI, wardenAPI } from '../../services/api';
import BulkRoomCreator from './BulkRoomCreator';
vi.setConfig({ testTimeout: 60000 });

vi.mock('../../services/api', () => ({
  adminAPI: { getHostels: vi.fn(), getRoomTypes: vi.fn(), previewBulkRooms: vi.fn(), createBulkRooms: vi.fn(), deleteBulkRooms: vi.fn(), getRooms: vi.fn() },
  wardenAPI: {
    getRoomTypes: vi.fn(), previewBulkRooms: vi.fn(), createBulkRooms: vi.fn(), deleteBulkRooms: vi.fn(), getRooms: vi.fn(),
    setRoomCategories: vi.fn(), setRoomAvailability: vi.fn(),
  }
}));
vi.mock('antd', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, Select: ({ id, value, options = [], onChange, disabled, 'aria-label': ariaLabel }) => <select id={id} aria-label={ariaLabel} disabled={disabled} value={value ?? ''} onChange={event => onChange(/^\d+$/.test(event.target.value) ? Number(event.target.value) : event.target.value || undefined)}>
    <option value="">Choose</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select> };
});
const types = [{ id: 4, hostel_id: 2, name: 'Double', capacity: 2 }, { id: 5, hostel_id: 3, name: 'Triple', capacity: 3 }];
const preview = { hostel_name: 'Hostel II', room_type_name: 'Double', floor: 0, total: 100, to_create: 99, skipped: 1,
  rooms: [{ room_number: 'S1', exists: false }, { room_number: 'S2', exists: true }] };
beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  vi.clearAllMocks();
  for (const api of [adminAPI, wardenAPI]) {
    api.getRoomTypes.mockResolvedValue({ data: { data: types } });
    api.previewBulkRooms.mockResolvedValue({ data: { data: preview } });
    api.createBulkRooms.mockResolvedValue({ data: { data: { ...preview, created: 99 } } });
    api.getRooms.mockResolvedValue({ data: { data: [] } });
    api.deleteBulkRooms.mockResolvedValue({ data: { data: { deleted: 1 } } });
  }
  adminAPI.getHostels.mockResolvedValue({ data: { data: [{ id: 2, name: 'Hostel II' }, { id: 3, name: 'Hostel III' }] } });
});
afterEach(() => { cleanup(); message.destroy(); Modal.destroyAll(); vi.restoreAllMocks(); });
async function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Bulk Create Rooms' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Preview Rooms' })).toBeEnabled());
  return within(dialog);
}
it('warden previews and saves using assigned hostel without a hostel selector', async () => {
  const onCreated = vi.fn();
  render(<BulkRoomCreator onCreated={onCreated} showRooms />);
  const dialog = await open();
  expect(dialog.queryByLabelText('Hostel')).toBeNull();
  fireEvent.change(dialog.getByLabelText('Room Type'), { target: { value: '4' } });
  fireEvent.change(dialog.getByLabelText('Prefix (optional)'), { target: { value: 'S' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Preview Rooms' }));
  await dialog.findByText('Skip existing');
  expect(wardenAPI.previewBulkRooms).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'S', start_number: 1, end_number: 100, room_type_id: 4 }));
  expect(wardenAPI.previewBulkRooms.mock.calls[0][0]).not.toHaveProperty('hostel_id');
  fireEvent.click(dialog.getByRole('button', { name: 'Create 99 Rooms' }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  expect(wardenAPI.createBulkRooms).toHaveBeenCalledWith(wardenAPI.previewBulkRooms.mock.calls[0][0]);
  expect(wardenAPI.getRooms).toHaveBeenCalledTimes(2);
});
it('admin selects a hostel and sees only its room types', async () => {
  render(<BulkRoomCreator isAdmin />);
  const dialog = await open();
  expect(dialog.getByLabelText('Room Type')).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Hostel'), { target: { value: '2' } });
  expect(await dialog.findByRole('option', { name: 'Double (2 beds)' })).toBeInTheDocument();
  expect(dialog.queryByRole('option', { name: 'Triple (3 beds)' })).toBeNull();
  fireEvent.change(dialog.getByLabelText('Room Type'), { target: { value: '4' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Preview Rooms' }));
  await dialog.findByText('Skip existing');
  expect(adminAPI.previewBulkRooms).toHaveBeenCalledWith(expect.objectContaining({ hostel_id: 2, room_type_id: 4 }));
  fireEvent.change(dialog.getByLabelText('Hostel'), { target: { value: '3' } });
  expect(dialog.getByLabelText('Room Type')).toHaveValue('');
  expect(dialog.getByRole('button', { name: 'Create Rooms' })).toBeDisabled();
});
it('changing the pattern invalidates the preview before saving', async () => {
  render(<BulkRoomCreator />);
  const dialog = await open();
  fireEvent.change(dialog.getByLabelText('Room Type'), { target: { value: '4' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Preview Rooms' }));
  await dialog.findByText('Skip existing');
  fireEvent.change(dialog.getByLabelText('End Number'), { target: { value: '50' } });
  expect(dialog.getByRole('button', { name: 'Create Rooms' })).toBeDisabled();
  expect(wardenAPI.createBulkRooms).not.toHaveBeenCalled();
});

it('deletes only selected filtered empty rooms after confirmation and clears hidden selections', async () => {
  const rooms = [
    { id: 1, room_number: 'S1', floor: 0, room_type_id: 4, occupancy_count: 0, RoomType: { name: 'Double', capacity: 2 } },
    { id: 2, room_number: 'S2', floor: 0, room_type_id: 4, occupancy_count: 1, RoomType: { name: 'Double', capacity: 2 } },
    { id: 3, room_number: 'G1', floor: 1, room_type_id: 4, occupancy_count: 0, RoomType: { name: 'Double', capacity: 2 } }
  ];
  wardenAPI.getRooms.mockResolvedValueOnce({ data: { data: rooms } }).mockResolvedValue({ data: { data: rooms.slice(1) } });
  let confirmation;
  vi.spyOn(Modal, 'confirm').mockImplementation(options => { confirmation = options; return { destroy() {} }; });
  render(<BulkRoomCreator showRooms />);
  await screen.findByText('S1');
  fireEvent.change(screen.getByLabelText('Filter room prefix'), { target: { value: 'S' } });
  expect(screen.queryByText('G1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Select Filtered Rooms' }));
  expect(screen.getByRole('button', { name: 'Delete Selected (1)' })).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Filter room prefix'), { target: { value: 'G' } });
  expect(screen.getByRole('button', { name: 'Delete Selected (0)' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Filter room prefix'), { target: { value: 'S' } });
  fireEvent.click(screen.getByRole('button', { name: 'Select Filtered Rooms' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete Selected (1)' }));
  expect(wardenAPI.deleteBulkRooms).not.toHaveBeenCalled();
  expect(confirmation.content).toBe('S1');
  await act(async () => { await confirmation.onOk(); });
  expect(wardenAPI.deleteBulkRooms).toHaveBeenCalledWith({ room_ids: [1] });
  expect(screen.queryByText('S1')).toBeNull();
  expect(screen.getByText('S2')).toBeInTheDocument();
});

it('filters the directory by floor, category, and availability before bulk marking rooms as staff', async () => {
  const room = { floor: 0, room_category: 'student', availability: 'available', occupancy_count: 0 };
  wardenAPI.getRooms.mockResolvedValue({ data: { data: [
    { ...room, id: 1, room_number: 'A01' },
    { ...room, id: 2, room_number: 'A02', floor: 1 },
    { ...room, id: 3, room_number: 'A03', room_category: 'staff' },
    { ...room, id: 4, room_number: 'A04', availability: 'unavailable' },
  ] } });
  wardenAPI.setRoomCategories.mockResolvedValue({ data: { data: {} } });
  render(<App><BulkRoomCreator showRooms /></App>);
  await screen.findByText('A01');
  fireEvent.change(screen.getByLabelText('Filter floor'), { target: { value: '0' } });
  const category = within(screen.getByRole('radiogroup', { name: 'Category' }));
  const availability = within(screen.getByRole('radiogroup', { name: 'Availability' }));
  expect(category.getByRole('radio', { name: 'All' })).toBeChecked();
  expect(availability.getByRole('radio', { name: 'All' })).toBeChecked();
  fireEvent.click(category.getByRole('radio', { name: 'Student' }));
  fireEvent.click(availability.getByRole('radio', { name: 'Available' }));
  expect(screen.queryByText('A02')).not.toBeInTheDocument();
  expect(screen.queryByText('A03')).not.toBeInTheDocument();
  expect(screen.queryByText('A04')).not.toBeInTheDocument();
  fireEvent.click(availability.getByRole('radio', { name: 'All' }));
  expect(screen.getByText('A04')).toBeInTheDocument();
  fireEvent.click(availability.getByRole('radio', { name: 'Available' }));
  fireEvent.click(screen.getByRole('button', { name: 'Select Filtered Rooms' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mark as staff rooms' }));
  await waitFor(() => expect(wardenAPI.setRoomCategories).toHaveBeenCalledExactlyOnceWith({ room_ids: [1], room_category: 'staff' }));
  await waitFor(() => expect(wardenAPI.getRooms).toHaveBeenCalledTimes(2));
});

it('marks a room unavailable from the directory and restores it after refreshing', async () => {
  let room = { id: 10, floor: 0, room_number: 'S10', availability: 'available', occupancy_count: 1 };
  let movePreviews = 0;
  wardenAPI.getRooms.mockImplementation(async () => ({ data: { data: [room] } }));
  wardenAPI.setRoomAvailability.mockImplementation(async (_, change) => {
    const occupants = [{ student_id: 20, userName: 'Room Resident' }, { student_id: 21, userName: 'Second Resident' }];
    if (change.dry_run) {
      const split = change.occupant_handling === 'move' && ++movePreviews > 1;
      const moves = change.occupant_handling === 'move'
        ? occupants.map((person, index) => ({
            ...person, ...(split && index === 1 ? { room_id: 12, room_number: 'S12', floor: 1 }
              : { room_id: 11, room_number: 'S11', floor: 0 }),
          })) : [];
      return { data: { data: { occupants, moves, unplaced: [] } } };
    }
    room = { ...room, availability: change.availability, unavailable_reason: change.reason };
    return { data: { data: { room } } };
  });
  await act(async () => {
    render(<ConfigProvider theme={{ token: { motion: false } }}><App><BulkRoomCreator showRooms /></App></ConfigProvider>);
  });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mark unavailable: room S10' })); });
  const unavailableDialog = within(screen.getByRole('dialog', { name: 'Mark room S10 unavailable' }));
  expect(unavailableDialog.getByText('Room Resident')).toBeInTheDocument();
  await act(async () => { fireEvent.click(unavailableDialog.getByRole('radio', { name: /Move them now/ })); });
  const preview = within(unavailableDialog.getByRole('region', { name: 'Move preview' }));
  expect(preview.getByText('Room S10')).toBeInTheDocument();
  const groundFloor = within(preview.getByRole('region', { name: 'Destination Room S11' }));
  expect(groundFloor.getByText('Ground Floor (0)')).toBeInTheDocument();
  expect(groundFloor.getByText('Room Resident')).toBeInTheDocument();
  expect(groundFloor.getByText('Second Resident')).toBeInTheDocument();
  fireEvent.click(unavailableDialog.getByRole('radio', { name: /Keep them in the room/ }));
  await act(async () => { fireEvent.click(unavailableDialog.getByRole('radio', { name: /Move them now/ })); });
  const splitPreview = within(unavailableDialog.getByRole('region', { name: 'Move preview' }));
  expect(within(splitPreview.getByRole('region', { name: 'Destination Room S11' })).getByText('Room Resident')).toBeInTheDocument();
  const upperFloor = within(splitPreview.getByRole('region', { name: 'Destination Room S12' }));
  expect(upperFloor.getByText('Floor 1')).toBeInTheDocument();
  expect(upperFloor.getByText('Second Resident')).toBeInTheDocument();
  fireEvent.change(unavailableDialog.getByRole('textbox', { name: 'Reason' }), { target: { value: 'Plumbing issue' } });
  fireEvent.click(unavailableDialog.getByRole('radio', { name: /Keep them in the room/ }));
  await act(async () => { fireEvent.click(unavailableDialog.getByRole('button', { name: 'Mark unavailable' })); });
  expect(wardenAPI.setRoomAvailability).toHaveBeenCalledWith(10, {
    availability: 'unavailable', reason: 'Plumbing issue', occupant_handling: 'keep',
  });
  expect(screen.getByText('Unavailable · Plumbing issue')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mark available: room S10' }));
  const availableDialog = within(await screen.findByRole('dialog', { name: 'Make room S10 available' }));
  await act(async () => { fireEvent.click(availableDialog.getByRole('button', { name: 'Mark available' })); });
  expect(wardenAPI.setRoomAvailability).toHaveBeenCalledWith(10, { availability: 'available' });
  expect(screen.getByRole('button', { name: 'Mark unavailable: room S10' })).toBeEnabled();
}, 120000);

it('shows room occupancy and paginates four rooms at a time', async () => {
  const rooms = Array.from({ length: 5 }, (_, index) => ({
    id: index + 1, room_number: `R${index + 1}`, floor: 0, room_type_id: 5,
    occupancy_count: index === 0 ? 3 : 0, RoomType: { name: 'Triple', capacity: 3 }, Hostel: { name: 'Hostel II' },
  }));
  wardenAPI.getRooms.mockResolvedValue({ data: { data: rooms } });
  await act(async () => { render(<BulkRoomCreator showRooms />); });

  const fullRoom = within(screen.getByText('R1').closest('tr'));
  expect(fullRoom.getByText('3 / 3')).toBeInTheDocument();
  expect(fullRoom.getByText('Full')).toBeInTheDocument();
  expect(fullRoom.getByRole('button', { name: 'Delete' })).toBeDisabled();
  expect(screen.getByText('Showing 1–4 of 5 rooms')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('R5')).toBeInTheDocument();
  expect(screen.getByText('Showing 5–5 of 5 rooms')).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('1'));
  expect(screen.getByText('Showing 1–4 of 5 rooms')).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('2'));
  expect(screen.getByText('R5')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search room number' }), { target: { value: 'R1' } });
  expect(screen.getByText('R1')).toBeInTheDocument();
  expect(screen.queryByText('R5')).not.toBeInTheDocument();
});
