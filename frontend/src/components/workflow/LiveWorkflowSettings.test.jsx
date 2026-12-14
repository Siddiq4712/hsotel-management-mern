import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import LiveWorkflowSettings from './LiveWorkflowSettings';
import { workflowAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  workflowAPI: {
    listExitPolicyScopes: vi.fn(), getExitPolicy: vi.fn(), publishExitPolicy: vi.fn(),
  },
}));

afterEach(() => vi.unstubAllGlobals());

test('the actual settings loads the assigned scope and publishes the inline rule change with its revision', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  const scope = { id: 14, name: 'North Hostel', scope: 'hostel', role: 'associate_warden', canEdit: true };
  workflowAPI.listExitPolicyScopes.mockResolvedValue({ data: { data: [scope] } });
  workflowAPI.getExitPolicy.mockResolvedValue({ data: { data: {
    ...scope, revision: 4, versions: [], residents: [{ id: '11', name: 'Test Student', dept: 'CSE', batch: '2025' }],
  } } });
  workflowAPI.publishExitPolicy.mockResolvedValue({ data: { data: { revision: 5 } } });
  render(<LiveWorkflowSettings />);
  fireEvent.click(await screen.findByRole('button', { name: 'Default Rules' }, { timeout: 10000 }));
  expect(screen.getByText('North Hostel')).toBeVisible();
  expect(screen.queryByRole('combobox',{name:/hostel|college|policy/i})).toBeNull();
  fireEvent.change(screen.getByLabelText('Sunday · outing Gate pass'), { target: { value: 'Optional' } });
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Test draft' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish', exact: true }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Reason for change'), { target: { value: 'Sunday outing policy' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Publish version' }));
  await waitFor(() => expect(workflowAPI.publishExitPolicy).toHaveBeenCalledWith(14, 'hostel', expect.objectContaining({
    expectedRevision: 4,
    reason: 'Sunday outing policy',
    policy: expect.objectContaining({
      weekly: expect.arrayContaining([expect.objectContaining({ name: 'Sunday · outing', requirements: ['Disabled', 'Optional'] })]),
    }),
  })));
  expect(await screen.findByText('Version 5', { exact: true })).toBeVisible();
}, 30000);
