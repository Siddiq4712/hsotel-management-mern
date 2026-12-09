import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App, ConfigProvider } from 'antd';
import RoomAllotment from './RoomAllotment';
import { wardenAPI } from '../../services/api';

vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { hostel: { name: 'North Hostel' } } }) }));
vi.mock('../../services/api', () => ({
  wardenAPI: {
    getStudents: vi.fn(),
    getAvailableRooms: vi.fn(),
    allotRoom: vi.fn(),
    getAllocationPolicy: vi.fn(),
    previewBulkAutoAllot: vi.fn(),
    applyBulkAutoAllot: vi.fn(),
  },
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('allows only the available seats and reviews the selected student before assigning', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const students = [
    { userId: 21, userName: 'Resident A', roll_number: 'NEC21' },
    { userId: 22, userName: 'Resident B', roll_number: 'NEC22' },
    { userId: 23, userName: 'Already assigned', tbl_RoomAllotments: [{ is_active: true }] },
  ];
  wardenAPI.getStudents.mockResolvedValueOnce({ data: { data: students } })
    .mockResolvedValueOnce({ data: { data: students.slice(1) } });
  wardenAPI.getAvailableRooms.mockResolvedValueOnce({ data: { data: [
    { id: 102, room_number: '102', occupancy: { occupied: 2, capacity: 3, occupancyRate: 67, openSlotsByResident: { student: 1, staff: 0 } } },
  ] } }).mockResolvedValueOnce({ data: { data: [] } });
  wardenAPI.allotRoom.mockResolvedValue({});

  await act(async () => { render(<ConfigProvider theme={{ token: { motion: false } }}><App><RoomAllotment /></App></ConfigProvider>); });
  expect(screen.queryByText('Already assigned')).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: /Resident A/ })).toBeDisabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Target room' }));
  fireEvent.click(await screen.findByText('Room 102', { selector: '.ant-select-item-option-content .allotment-room-option > span:first-child' }, { timeout: 10000 }));
  expect(screen.getByText('67%')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('checkbox', { name: /Resident A/ }));
  expect(screen.getByRole('checkbox', { name: /Resident B/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Assign to Room 102' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('Resident A')).toBeInTheDocument();
  expect(wardenAPI.allotRoom).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Confirm & Save' })); });
  expect(wardenAPI.allotRoom).toHaveBeenCalledExactlyOnceWith({ student_id: 21, room_id: 102 });
  const waitingList = within(screen.getByRole('list', { name: 'Students without rooms' }));
  expect(waitingList.queryByText('Resident A')).not.toBeInTheDocument();
  expect(waitingList.getByText('Resident B')).toBeInTheDocument();
}, 90000);

it('reuses the department shuffle from the preview when applying bulk auto-allotment', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const students = [
    { userId: 21, userName: 'Resident A', roll_number: 'NEC21', department: 'CSE' },
    { userId: 22, userName: 'Resident B', roll_number: 'NEC22', department: 'ECE' },
  ];
  wardenAPI.getStudents.mockResolvedValueOnce({ data: { data: students } }).mockResolvedValueOnce({ data: { data: [] } });
  wardenAPI.getAvailableRooms.mockResolvedValue({ data: { data: [
    { id: 102, room_number: '102', occupancy: { occupied: 0, capacity: 2, occupancyRate: 0, openSlotsByResident: { student: 2, staff: 2 } } },
  ] } });
  wardenAPI.getAllocationPolicy.mockResolvedValue({ data: { data: { room_department_rule: 'different_departments', room_allocation_strategy: 'fill_first', room_batch_rule: 'same_batch', room_rule_enforcement: 'strict' } } });
  const seed = '0123456789abcdef0123456789abcdef';
  wardenAPI.previewBulkAutoAllot.mockResolvedValue({
    data: {
      data: {
        policy: { department_order: 'random', department_order_seed: seed },
        assignments: [
          { student_id: 21, roll_number: 'NEC21', userName: 'Resident A', department: 'CSE', batch: '2024', room_number: '102', status: 'ready', roommate_departments: [] },
          { student_id: 22, roll_number: 'NEC22', userName: 'Resident B', department: 'ECE', batch: '2024', room_number: '102', status: 'ready', roommate_departments: ['CSE'] },
        ],
        unassigned: [],
        summary: { totalStudents: 2, assignedCount: 2, unassignedCount: 0 },
      },
    },
  });
  wardenAPI.applyBulkAutoAllot.mockResolvedValue({ data: { message: 'Auto-allotted 2 student(s).' } });

  await act(async () => { render(<ConfigProvider theme={{ token: { motion: false } }}><App><RoomAllotment /></App></ConfigProvider>); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Auto-Allot Waiting \(2\)/i })); });
  const dialog = within(screen.getByRole('dialog'));
  await act(async () => { fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Student allocation order' })); });
  expect(screen.queryByText('Department (A–Z)')).not.toBeInTheDocument();
  await act(async () => { fireEvent.click(await screen.findByText('Name (A–Z)')); });
  await act(async () => { fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Department order' })); });
  await act(async () => { fireEvent.click(await screen.findByText('Random')); });
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: /Preview Plan/i })); });
  expect(wardenAPI.previewBulkAutoAllot).toHaveBeenCalledWith(expect.objectContaining({ student_order: 'name', department_order: 'random', department_rule: 'different_departments', rule_enforcement: 'strict' }));
  expect(await dialog.findByText(/Ready to assign 2 of 2/i)).toBeInTheDocument();
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: /Confirm & Auto-Allot \(2\)/i })); });
  expect(wardenAPI.applyBulkAutoAllot).toHaveBeenCalledWith(expect.objectContaining({ student_order: 'name', department_order: 'random', department_order_seed: seed, department_rule: 'different_departments', rule_enforcement: 'strict' }));
}, 90000);

it('uses the Students and Staff counts from the API for the board and the auto-allot dialog', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  wardenAPI.getStudents.mockResolvedValue({ data: { data: [{ userId: 20, userName: 'Waiting Resident' }] } });
  wardenAPI.getAvailableRooms.mockResolvedValue({ data: { data: [
    { id: 1, room_number: '101', room_category: 'student', occupancy: { occupied: 1, capacity: 3, openSlotsByResident: { student: 2, staff: 0 } } },
    { id: 2, room_number: '102', room_category: 'staff', occupancy: { occupied: 0, capacity: 5, openSlotsByResident: { student: 0, staff: 5 } } },
    { id: 3, room_number: '103', availability: 'unavailable', occupancy: { occupied: 0, capacity: 4, openSlotsByResident: { student: 0, staff: 0 } } },
  ] } });
  render(<ConfigProvider theme={{ token: { motion: false } }}><App><RoomAllotment /></App></ConfigProvider>);
  expect(await screen.findByText('2 beds free for students')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Staff' }));
  expect(await screen.findByText('5 beds free for staff')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Auto-Allot Staff (1)' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('1 staff member waiting · 5 beds free')).toBeInTheDocument();
}, 60000);
