import React from 'react';
import { App, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messAPI } from '../../services/api';
import UOMManagement from './UOMManagement';

vi.mock('../../services/api', () => ({
  messAPI: { getUOMs: vi.fn(), deleteUOM: vi.fn() },
}));

const litre = { id: 2, name: 'Litre', abbreviation: 'L', type: 'volume' };
const response = units => ({ data: { data: units } });

async function openDeleteDialog() {
  render(<ConfigProvider theme={{ token: { motion: false } }}><App><UOMManagement /></App></ConfigProvider>);
  const button = await screen.findByRole('button', { name: 'Delete Litre' }, { timeout: 10000 });
  await waitFor(() => expect(button).toBeEnabled(), { timeout: 10000 });
  fireEvent.click(button);
  const title = await screen.findByText('Delete Litre?', {}, { timeout: 10000 });
  return within(title.closest('[role="dialog"]'));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  messAPI.getUOMs.mockResolvedValue(response([litre]));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('deletes only on confirmation and refreshes the units', async () => {
  messAPI.getUOMs.mockResolvedValueOnce(response([litre])).mockResolvedValueOnce(response([]));
  messAPI.deleteUOM.mockResolvedValue({});
  const dialog = await openDeleteDialog();
  expect(messAPI.deleteUOM).not.toHaveBeenCalled();

  fireEvent.click(dialog.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('No units yet')).toBeInTheDocument();
  expect(messAPI.deleteUOM).toHaveBeenCalledExactlyOnceWith(litre.id);
}, 30000);

it('keeps a unit in the table and shows the error when the unit is in use', async () => {
  const error = 'Cannot delete UOM that is being used';
  messAPI.deleteUOM.mockRejectedValue({ response: { data: { message: error } } });
  const dialog = await openDeleteDialog();
  fireEvent.click(dialog.getByRole('button', { name: 'Delete' }));
  expect(await dialog.findByText(error)).toBeInTheDocument();

  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('cell', { name: 'Litre' })).toBeInTheDocument();
}, 30000);
