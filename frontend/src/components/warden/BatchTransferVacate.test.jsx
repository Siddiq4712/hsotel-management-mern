import React from 'react';
import { beforeAll, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ConfigProvider, Modal, message } from 'antd';
import BatchTransferVacate from './BatchTransferVacate';
import { wardenAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  wardenAPI: {
    getSessions: vi.fn(),
    getHostels: vi.fn(),
    getStudents: vi.fn(),
    getBatchTransferPreview: vi.fn(),
    transferBatch: vi.fn(),
    vacateStudents: vi.fn()
  }
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'warden', hostel_id: 1, hostel: { id: 1, name: 'Boys Hostel A' } } })
}));

vi.mock('../../context/StaffWorkspaceContext', () => ({
  useStaffWorkspace: () => null
}));

beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

beforeEach(() => {
  vi.clearAllMocks();
  wardenAPI.getSessions.mockResolvedValue({
    data: {
      data: [
        { id: 10, name: '2024-2028', college: 'nec', gender: 'male', hostel_id: '1', hostel_name: 'Boys Hostel A', student_count: 2 },
        { id: 11, name: '2025-2029', college: 'nec', gender: 'male', hostel_id: 2 },
        { id: 12, name: '2026-2030', college: 'nec', gender: 'male', hostel_id: null }
      ]
    }
  });
  wardenAPI.getHostels.mockResolvedValue({
    data: {
      data: [
        { id: 1, name: 'Boys Hostel A' },
        { id: 2, name: 'Boys Hostel B' }
      ]
    }
  });
  wardenAPI.getStudents.mockResolvedValue({
    data: {
      data: [
        { userId: 101, userName: 'Arun Kumar', roll_number: '2410001', batch: '2024-2028', session_id: 10, room_number: '101' },
        { userId: 102, userName: 'Bala S', roll_number: '2410002', batch: '2024-2028', session_id: 10, room_number: null }
      ]
    }
  });
  wardenAPI.getBatchTransferPreview.mockResolvedValue({
    data: {
      data: {
        batch: { id: 10, name: '2024-2028', hostel_id: 1 },
        students: [
          { student_id: 101, userName: 'Arun Kumar', roll_number: '2410001', has_room: true, room_number: '101', remaining_dues: 500 },
          { student_id: 102, userName: 'Bala S', roll_number: '2410002', has_room: false, room_number: null, remaining_dues: 0 }
        ],
        summary: { activeStudents: 2, occupiedRooms: 1, studentsWithDues: 1, totalRemainingDues: 500 }
      }
    }
  });
  wardenAPI.transferBatch.mockResolvedValue({ data: { success: true, message: 'Batch transferred.' } });
  wardenAPI.vacateStudents.mockResolvedValue({ data: { success: true, message: 'Vacated.' } });
});

afterEach(() => {
  cleanup();
  Modal.destroyAll();
  message.destroy();
  vi.restoreAllMocks();
});

const renderPage = () => render(
  <ConfigProvider theme={{ token: { motion: false } }}>
    <BatchTransferVacate />
  </ConfigProvider>
);

it('previews and transfers a whole batch to another hostel', async () => {
  wardenAPI.getHostels.mockResolvedValue({ data: { data: [
    { id: 1, name: 'Boys Hostel A' },
    { id: 2, name: 'Boys Hostel B', totalRooms: 3, totalBeds: 14, availableRooms: 1, eligibleRooms: 1, eligibleBeds: 4, freeBeds: 1 },
  ] } });
  vi.spyOn(Modal, 'confirm').mockImplementation((opts) => {
    opts.onOk();
    return { destroy() {} };
  });

  renderPage();

  const batchSelect = await screen.findByLabelText('Select batch to transfer');
  fireEvent.mouseDown(batchSelect);
  const assignedBatch = await screen.findByText(/2024-2028 \(NEC · male\)/);
  expect(screen.queryByText(/2025-2029 \(NEC · male\)/)).not.toBeInTheDocument();
  expect(screen.queryByText(/2026-2030 \(NEC · male\)/)).not.toBeInTheDocument();
  fireEvent.click(assignedBatch);

  await waitFor(() => expect(wardenAPI.getBatchTransferPreview).toHaveBeenCalledWith(10));
  expect(await screen.findByText('Students with dues')).toBeInTheDocument();
  expect(await screen.findByText('Arun Kumar')).toBeInTheDocument();

  const hostelSelect = screen.getByLabelText('Select destination hostel');
  fireEvent.mouseDown(hostelSelect);
  fireEvent.click(await screen.findByText('Boys Hostel B · 1 student bed free'));
  expect(screen.getByText('of 4 student beds free', { exact: false })).toBeInTheDocument();
  expect(screen.getByText('Not enough beds for 2 students')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Transfer Batch/i }));

  await waitFor(() => {
    expect(wardenAPI.transferBatch).toHaveBeenCalledWith(10, {
      target_hostel_id: 2,
      vacate_rooms: true
    });
  });
}, 30000);

it('vacates an individual student', async () => {
  vi.spyOn(Modal, 'confirm').mockImplementation((opts) => {
    opts.onOk();
    return { destroy() {} };
  });

  renderPage();

  fireEvent.click(await screen.findByRole('tab', { name: /Vacate Students/i }));
  expect(await screen.findByText('Arun Kumar')).toBeInTheDocument();

  const vacateButtons = screen.getAllByRole('button', { name: 'Vacate' });
  fireEvent.click(vacateButtons[0]);

  await waitFor(() => {
    expect(wardenAPI.vacateStudents).toHaveBeenCalledWith({
      mode: 'individual',
      student_ids: [101],
      batch_id: null,
      vacate_scope: 'hostel'
    });
  });
}, 30000);

it('offers only batches assigned to the hostel and vacates the selected batch', async () => {
  vi.spyOn(Modal, 'confirm').mockImplementation((opts) => {
    opts.onOk();
    return { destroy() {} };
  });

  renderPage();

  fireEvent.click(await screen.findByRole('tab', { name: /Vacate Students/i }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Whole Batch' }));

  const vacateBatchSelect = await screen.findByLabelText('Select batch to vacate');
  fireEvent.mouseDown(vacateBatchSelect);
  const options = await screen.findAllByText(/2024-2028 \(NEC · male\)/);
  expect(screen.queryByText(/2025-2029 \(NEC · male\)/)).not.toBeInTheDocument();
  expect(screen.queryByText(/2026-2030 \(NEC · male\)/)).not.toBeInTheDocument();
  fireEvent.click(options[options.length - 1]);

  await waitFor(() => expect(wardenAPI.getBatchTransferPreview).toHaveBeenCalledWith(10));
  const vacateButton = screen.getByRole('button', { name: /Vacate Entire Batch/i });
  await waitFor(() => expect(vacateButton).toBeEnabled());
  fireEvent.click(vacateButton);

  await waitFor(() => {
    expect(wardenAPI.vacateStudents).toHaveBeenCalledWith({
      mode: 'batch',
      student_ids: [],
      batch_id: 10,
      vacate_scope: 'hostel'
    });
  });
}, 30000);

it('blocks whole-batch checkout while its preview is pending or failed and allows retry', async () => {
  const confirm = vi.spyOn(Modal, 'confirm');
  let rejectPreview;
  wardenAPI.getBatchTransferPreview.mockImplementationOnce(() => new Promise((_, reject) => {
    rejectPreview = reject;
  }));

  renderPage();
  fireEvent.click(await screen.findByRole('tab', { name: /Vacate Students/i }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Whole Batch' }));
  fireEvent.mouseDown(await screen.findByLabelText('Select batch to vacate'));
  fireEvent.click(await screen.findByText(/2024-2028 \(NEC · male\)/));

  const vacateButton = screen.getByRole('button', { name: /Vacate Entire Batch/i });
  await waitFor(() => expect(rejectPreview).toBeTypeOf('function'));
  expect(vacateButton).toBeDisabled();
  fireEvent.click(vacateButton);

  await act(async () => rejectPreview(new Error('Preview failed')));
  expect(await screen.findByText('Batch preview unavailable.')).toBeInTheDocument();
  expect(vacateButton).toBeDisabled();
  fireEvent.click(vacateButton);
  expect(confirm).not.toHaveBeenCalled();
  expect(wardenAPI.vacateStudents).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(vacateButton).toBeEnabled());
}, 30000);

it('transfers batch with destination auto-room allocation when enabled', async () => {
  vi.spyOn(Modal, 'confirm').mockImplementation((opts) => {
    opts.onOk();
    return { destroy() {} };
  });

  renderPage();

  const batchSelect = await screen.findByLabelText('Select batch to transfer');
  fireEvent.mouseDown(batchSelect);
  fireEvent.click(await screen.findByText(/2024-2028 \(NEC · male\)/));
  await waitFor(() => expect(wardenAPI.getBatchTransferPreview).toHaveBeenCalledWith(10));

  const hostelSelect = screen.getByLabelText('Select destination hostel');
  fireEvent.mouseDown(hostelSelect);
  fireEvent.click(await screen.findByText('Boys Hostel B'));

  fireEvent.click(screen.getByRole('checkbox', { name: /Auto-allocate in destination/i }));
  fireEvent.click(screen.getByRole('button', { name: /Transfer Batch/i }));

  await waitFor(() => {
    expect(wardenAPI.transferBatch).toHaveBeenCalledWith(10, expect.objectContaining({
      target_hostel_id: 2,
      vacate_rooms: true,
      auto_allocate_rooms: true,
      department_rule: 'any',
      fill_strategy: 'fill_first',
      rule_enforcement: 'prefer',
    }));
  });
}, 30000);
