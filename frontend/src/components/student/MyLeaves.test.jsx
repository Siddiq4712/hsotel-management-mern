import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { studentAPI } from '../../services/api';
import MyLeaves from './MyLeaves';

vi.mock('../../services/api', () => ({
  default: {},
  studentAPI: { getMyLeaves: vi.fn(), getProfile: vi.fn() },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens history first and lists leave requests by newest submission before filtering by reference', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  studentAPI.getMyLeaves.mockResolvedValue({ data: { data: [
    { id: 2, leave_type: 'casual', createdAt: '2026-12-20', from_date: '2026-12-28', to_date: '2026-12-28', status: 'approved' },
    { id: 3, leave_type: 'sick', createdAt: '2026-12-29', from_date: '2026-12-31', to_date: '2027-01-01', status: 'pending' },
  ] } });
  studentAPI.getProfile.mockResolvedValue({ data: { data: null } });

  render(<MyLeaves />);
  expect(screen.getByRole('tab', { name: 'Request history', selected: true })).toBeVisible();
  const latest = await screen.findByRole('button', { name: 'View details for LR-3' });
  const rows = within(screen.getByRole('table')).getAllByRole('row');
  expect(rows[1]).toContainElement(latest);
  expect(within(rows[1]).getByText('31 Dec 2026 – 01 Jan 2027')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('textbox', { name: 'Search leave requests' }), { target: { value: ' lr-2 ' } });
  expect(screen.queryByRole('button', { name: 'View details for LR-3' })).toBeNull();
  expect(screen.getByRole('button', { name: 'View details for LR-2' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  fireEvent.click(screen.getByRole('button', { name: 'View details for LR-3' }));
  await waitFor(() => expect(studentAPI.getProfile).toHaveBeenCalled());
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Leave request · LR-3')).toBeInTheDocument();
});
