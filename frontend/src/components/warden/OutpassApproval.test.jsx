import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import OutpassApproval from './OutpassApproval';
import { outpassAPI } from '../../services/api';

vi.mock('../../services/api', () => ({ outpassAPI: {
  getWardenOutpasses: vi.fn(), getWardenOutpass: vi.fn(), approveOutpass: vi.fn(), rejectOutpass: vi.fn(),
} }));
vi.mock('./WardenWorkspace', () => ({ useWardenHostelName: () => 'East Hostel' }));
vi.mock('../../services/workflowSettingsClient', () => ({ fetchMyHostelWorkflowSettings: async () => ({}) }));
vi.mock('../../context/PermissionContext', async () => ({
  ScreenPermissionContext: (await import('react')).createContext(null), usePermissions: () => ({ can: () => true }),
}));

const rows = ['First resident', 'Second resident'].map((userName, index) => ({
  id: index + 1, Student: { userName, room_number: 'S-101', department: 'CSE', batch_year: 2024 },
  status: 'pending', updatedAt: '2026-12-13T01:00:00Z',
  from_date: '2026-12-13T10:00:00Z', to_date: '2026-12-13T11:00:00Z', purpose: 'Family visit',
}));
const result = data => ({ data: { data } });
const open = url => render(<MemoryRouter initialEntries={[url]}><OutpassApproval /></MemoryRouter>);

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  vi.resetAllMocks();
  outpassAPI.getWardenOutpasses.mockResolvedValue(result(rows));
  outpassAPI.getWardenOutpass.mockImplementation(async id => result(rows[Number(id) - 1]));
});
afterEach(() => vi.unstubAllGlobals());

test('review advances in queue order and preserves the filter in the full page link', async () => {
  open('/outpass-approval?q=resident&review=1');
  fireEvent.click(await screen.findByRole('button', { name: 'Approve & next' }, { timeout: 10000 }));
  await waitFor(() => expect(outpassAPI.getWardenOutpass).toHaveBeenCalledWith('2', expect.anything()), { timeout: 5000 });
  expect(outpassAPI.approveOutpass).toHaveBeenCalledWith('1', { remarks: '', version: rows[0].updatedAt });
  expect(await within(await screen.findByRole('dialog', {}, {timeout:5000})).findByText('Second resident', {}, {timeout:5000})).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open full page' })).toHaveAttribute('href', '/outpass-approval/2?q=resident');
}, 30000);

test('direct review requires a decline reason and shows a concurrent decision', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T01:00:00Z'));
  open('/outpass-approval/1');
  expect(await screen.findByText('Year 3')).toBeVisible();
  expect(screen.getByText('Room S-101')).toBeVisible();
  expect(screen.getByText('Dept CSE')).toBeVisible();
  vi.useRealTimers();
  fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
  expect(screen.getByRole('button', { name: 'Confirm decline' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Incomplete details' }));
  outpassAPI.rejectOutpass.mockRejectedValueOnce(Object.assign(new Error('Changed'), { status: 409 }));
  outpassAPI.getWardenOutpass.mockResolvedValueOnce(result({
    ...rows[0], status: 'approved', Approver: { userName: 'Meena' }, approved_date: rows[0].updatedAt,
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm decline' }));
  expect(await screen.findByText(/Already approved by Meena/)).toBeVisible();
  expect(outpassAPI.getWardenOutpasses).not.toHaveBeenCalled();
}, 30000);
