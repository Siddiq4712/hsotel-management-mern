import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App, ConfigProvider } from 'antd';
import AutoAllotModal from './AutoAllotModal';
import { wardenAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  wardenAPI: {
    getAllocationPolicy: vi.fn(),
    getRooms: vi.fn(),
    previewBulkAutoAllot: vi.fn(),
    applyBulkAutoAllot: vi.fn(),
  },
}));

const waitingStudents = [
  { userId: 1, userName: 'Arun', session_id: 10, batch: '2025-2029' },
  { userId: 2, userName: 'Bala', session_id: 10, batch: '2025-2029' },
  { userId: 3, userName: 'Chitra', session_id: 11, batch: '2024-2028' },
];
const availableRooms = [{ id: 3, room_number: 'S101', floor: 1, spacesLeft: 2 }];

const plan = {
  policy: {},
  assignments: [
    { student_id: 1, userName: 'Arun', room_id: 3, room_number: 'S101', floor: 1, status: 'ready', roommate_departments: [] },
    { student_id: 2, userName: 'Bala', room_id: 3, room_number: 'S101', floor: 1, status: 'ready', fallback_used: true, roommate_departments: [] },
  ],
  unassigned: [{ student_id: 3, userName: 'Chitra', status: 'unassigned', reason: 'No available beds from room S101 onwards.' }],
  summary: { totalStudents: 3, assignedCount: 2, unassignedCount: 1 },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  wardenAPI.getAllocationPolicy.mockResolvedValue({ data: { data: { room_allocation_strategy: 'sequential' } } });
  wardenAPI.getRooms.mockResolvedValue({ data: { data: [
    { id: 4, room_number: 'S102', floor: 1, is_active: true },
    { id: 1, room_number: 'G01', floor: 0, is_active: true },
    { id: 3, room_number: 'S101', floor: 1, is_active: true },
  ] } });
  wardenAPI.previewBulkAutoAllot.mockResolvedValue({ data: { data: plan } });
  wardenAPI.applyBulkAutoAllot.mockResolvedValue({ data: { message: 'Done.' } });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderModal = async (props = {}) => {
  await act(async () => {
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <AutoAllotModal open waitingStudents={waitingStudents} availableRooms={availableRooms} onClose={vi.fn()} {...props} />
        </App>
      </ConfigProvider>
    );
  });
  return within(screen.getByRole('dialog'));
};

const choose = async (dialog, label, text) => {
  await act(async () => { fireEvent.mouseDown(dialog.getByRole('combobox', { name: label })); });
  const matches = await screen.findAllByText(text, { selector: '.ant-select-item-option-content' });
  await act(async () => { fireEvent.click(matches[matches.length - 1]); });
};

it('shows waiting and free-bed counts and sends the batch and start room with the preview', async () => {
  const dialog = await renderModal();
  expect(dialog.getByText('3 students waiting · 2 beds free')).toBeInTheDocument();
  expect(dialog.getByText(/Only 2 free beds for 3 students/)).toBeInTheDocument();

  await choose(dialog, 'Students to place', '2025-2029 (2)');
  await choose(dialog, 'Start room', 'S101 · Floor 1');
  expect(dialog.getByText(/Only room S101 onwards is used/)).toBeInTheDocument();

  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: /Preview plan/i })); });
  expect(wardenAPI.previewBulkAutoAllot).toHaveBeenCalledWith(expect.objectContaining({
    session_id: 10, start_room_id: 3, fill_strategy: 'sequential',
  }));
  expect(wardenAPI.previewBulkAutoAllot.mock.calls[0][0]).not.toHaveProperty('end_room_id');
}, 60000);

it('filters the plan by outcome and groups placed students by room', async () => {
  const dialog = await renderModal();
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: /Preview plan/i })); });
  expect(dialog.getByText('Ready to assign 2 of 3 students.')).toBeInTheDocument();

  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: /Not placed/ })); });
  expect(dialog.getByText('No available beds from room S101 onwards.')).toBeInTheDocument();
  expect(dialog.queryByText('Arun')).not.toBeInTheDocument();

  await act(async () => { fireEvent.click(dialog.getByText('By room')); });
  const roomList = within(dialog.getByRole('list', { name: 'Rooms in plan' }));
  expect(roomList.getByText('Arun')).toBeInTheDocument();
  expect(roomList.getByText('Bala')).toBeInTheDocument();
}, 60000);

it('blocks saving after a setting changes until the plan is previewed again', async () => {
  const onApplied = vi.fn();
  const dialog = await renderModal({ onApplied });
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: /Preview plan/i })); });
  expect(dialog.getByRole('button', { name: /Confirm & Auto-Allot \(2\)/ })).toBeEnabled();

  await choose(dialog, 'Department rule', 'Same department per room (group)');
  expect(dialog.getByText('Settings changed since this preview.')).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: /Confirm & Auto-Allot \(0\)/ })).toBeDisabled();

  const [previewAgain] = dialog.getAllByRole('button', { name: /Preview again/ });
  await act(async () => { fireEvent.click(previewAgain); });
  const confirm = dialog.getByRole('button', { name: /Confirm & Auto-Allot \(2\)/ });
  expect(confirm).toBeEnabled();
  await act(async () => { fireEvent.click(confirm); });
  expect(wardenAPI.applyBulkAutoAllot).toHaveBeenCalledWith(expect.objectContaining({ department_rule: 'same_department' }));
  expect(onApplied).toHaveBeenCalled();
}, 60000);
