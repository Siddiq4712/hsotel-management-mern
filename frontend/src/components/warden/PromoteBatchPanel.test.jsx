import React from 'react';
import { beforeAll, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { Modal } from 'antd';
import PromoteBatchPanel from './PromoteBatchPanel';
import { wardenAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  wardenAPI: {
    getRooms: vi.fn(),
    promoteBatch: vi.fn(),
  }
}));

beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

const plan = (overrides = {}) => ({
  batchId: 10,
  batchName: '2025-2029',
  assignments: [{ student_id: 1, userName: 'Arun', roll_number: '251', room_number: 'S101', floor: 1, from_room_number: 'G01', status: 'ready' }],
  unassigned: [],
  summary: { assignedCount: 1, unassignedCount: 0 },
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  wardenAPI.getRooms.mockResolvedValue({
    data: {
      data: [
        { id: 2, room_number: 'S201', floor: 2, is_active: true, RoomType: { name: '3-Sharing' } },
        { id: 1, room_number: 'G01', floor: 0, is_active: true },
        { id: 3, room_number: 'S101', floor: 1, is_active: true },
        { id: 4, room_number: 'NOFLOOR', floor: null, is_active: true },
      ]
    }
  });
});

afterEach(() => {
  Modal.destroyAll();
  cleanup();
});

const pick = async (label, optionText) => {
  fireEvent.mouseDown(screen.getByLabelText(label));
  const options = await screen.findAllByText(optionText);
  fireEvent.click(options[options.length - 1]);
};

const renderPanel = (props = {}) => render(
  <PromoteBatchPanel batchOptions={[{ value: 10, label: '2025-2029' }]} batchesLoading={false} {...props} />
);

it('lists only rooms with a floor, in floor order, and limits end rooms to after the start room', async () => {
  renderPanel();
  await waitFor(() => expect(wardenAPI.getRooms).toHaveBeenCalled());

  fireEvent.mouseDown(screen.getByLabelText('Select start room'));
  const list = await screen.findByRole('listbox');
  const labels = within(list.parentElement).getAllByText(/Floor/).map(node => node.textContent);
  expect(labels[0]).toContain('G01');
  expect(screen.queryByText(/NOFLOOR/)).toBeNull();

  fireEvent.click((await screen.findAllByText('S101 · Floor 1')).pop());
  fireEvent.mouseDown(screen.getByLabelText('Select end room'));
  expect((await screen.findAllByText('S201 · Floor 2 · 3-Sharing')).length).toBeGreaterThan(0);
  expect(screen.queryAllByText('G01 · Floor 0').length).toBeLessThanOrEqual(1);
}, 20000);

it('labels and disables staff and unavailable rooms in both promotion range pickers', async () => {
  wardenAPI.getRooms.mockResolvedValue({ data: { data: [
    { id: 1, room_number: '101', floor: 0 },
    { id: 2, room_number: '102', floor: 0, room_category: 'staff' },
    { id: 3, room_number: '103', floor: 0, availability: 'unavailable' },
  ] } });
  renderPanel();
  for (const picker of ['Select start room', 'Select end room']) {
    fireEvent.mouseDown(screen.getByLabelText(picker));
    for (const tag of ['Staff', 'Unavailable']) {
      const labels = await screen.findAllByText(tag, { selector: '.ant-tag' });
      expect(labels.at(-1).closest('.ant-select-item-option')).toHaveClass('ant-select-item-option-disabled');
    }
    if (picker === 'Select start room') fireEvent.click((await screen.findAllByText('101 · Floor 0')).at(-1));
  }
}, 30000);

it('previews, then promotes with the chosen start room', async () => {
  wardenAPI.promoteBatch.mockResolvedValueOnce({ data: { data: plan() } });
  wardenAPI.promoteBatch.mockResolvedValueOnce({ data: { message: 'Promoted.' } });
  const onPromoted = vi.fn();
  renderPanel({ onPromoted });
  await waitFor(() => expect(wardenAPI.getRooms).toHaveBeenCalled());

  await pick('Select batch to promote', '2025-2029');
  await pick('Select start room', 'S101 · Floor 1');

  const promoteButton = screen.getByRole('button', { name: /Promote Batch/ });
  expect(promoteButton.disabled).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: /Preview promotion/ }));
  await screen.findByText('1 matched to rooms');
  expect(wardenAPI.promoteBatch).toHaveBeenCalledWith(10, expect.objectContaining({ start_room_id: 3, end_room_id: null, dry_run: true }));

  fireEvent.click(screen.getByRole('button', { name: /Promote Batch/ }));
  await waitFor(() => expect(document.querySelector('.ant-modal-confirm .ant-btn-primary')).toBeTruthy());
  fireEvent.click(document.querySelector('.ant-modal-confirm .ant-btn-primary'));

  await waitFor(() => expect(wardenAPI.promoteBatch).toHaveBeenLastCalledWith(10, expect.objectContaining({ start_room_id: 3, dry_run: false })));
  await waitFor(() => expect(onPromoted).toHaveBeenCalled());
}, 20000);

it('keeps Promote disabled when some students do not fit the range', async () => {
  wardenAPI.promoteBatch.mockResolvedValueOnce({
    data: { data: plan({
      unassigned: [{ student_id: 2, userName: 'Bala', status: 'unassigned', reason: 'No available beds from room S101 onwards.' }],
      summary: { assignedCount: 1, unassignedCount: 1 },
    }) }
  });
  const { container } = renderPanel();
  await waitFor(() => expect(wardenAPI.getRooms).toHaveBeenCalled());
  await pick('Select batch to promote', '2025-2029');
  await pick('Select start room', 'S101 · Floor 1');
  fireEvent.click(screen.getByRole('button', { name: /Preview promotion/ }));

  await screen.findByText('1 without a room');
  expect(screen.getByText('No available beds from room S101 onwards.')).toBeTruthy();
  expect(within(container).getByRole('button', { name: /Promote Batch/ }).disabled).toBe(true);
}, 20000);
