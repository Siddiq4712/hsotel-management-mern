import React from 'react';
import { App } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { adminAPI, workflowAPI } from '../../services/api';
import WorkflowSettings from './WorkflowSettings';

vi.mock('../../services/api', () => ({
  adminAPI: { getHostels: vi.fn() },
  workflowAPI: {
    getHostelSettings: vi.fn(),
    getHostelSettingsHistory: vi.fn(),
    updateHostelSettings: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function settings(hostel_id, require_parent_approval) {
  return { data: { data: { hostel_id, revision: 1, configuration: { outpass: { require_parent_approval } } } } };
}

it('keeps late responses from changing the selected hostel settings or revision', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  adminAPI.getHostels.mockResolvedValue({ data: { data: [{ id: 1, name: 'North Hostel' }, { id: 2, name: 'South Hostel' }] } });
  let resolveNorth;
  let resolveSouth;
  const northSettings = new Promise(resolve => { resolveNorth = resolve; });
  const southSettings = new Promise(resolve => { resolveSouth = resolve; });
  workflowAPI.getHostelSettings.mockImplementation(id => id === 1 ? northSettings : southSettings);
  workflowAPI.getHostelSettingsHistory.mockResolvedValue({ data: { data: [] } });
  workflowAPI.updateHostelSettings.mockResolvedValue(settings(2, false));
  render(<App><WorkflowSettings /></App>);
  await waitFor(() => expect(workflowAPI.getHostelSettings).toHaveBeenCalledWith(1));

  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Select hostel' }));
  fireEvent.click(await screen.findByText('South Hostel'));
  await waitFor(() => expect(workflowAPI.getHostelSettings).toHaveBeenCalledWith(2));
  for (const saveButton of screen.getAllByRole('button', { name: 'Save Settings' })) {
    expect(saveButton).toBeDisabled();
  }
  await act(async () => resolveSouth(settings(2, false)));
  await act(async () => resolveNorth(settings(1, true)));

  const parentConsent = screen.getByText('Require Parent Consent').closest('label').querySelector('button');
  expect(parentConsent).toHaveAttribute('aria-checked', 'false');
  const tutorApproval = screen.getByText('Require Tutor Approval').closest('label').querySelector('button');
  fireEvent.click(tutorApproval);
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
  await waitFor(() => expect(workflowAPI.updateHostelSettings).toHaveBeenCalledWith(2, {
    revision: 1,
    configuration: expect.objectContaining({
      outpass: expect.objectContaining({ require_parent_approval: false, require_tutor_approval: true }),
    }),
  }));
});
