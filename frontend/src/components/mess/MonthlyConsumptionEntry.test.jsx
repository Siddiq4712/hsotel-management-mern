import React from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { messAPI } from '../../services/api';
import MonthlyConsumptionEntry from './MonthlyConsumptionEntry';

vi.mock('./InventoryWorkspace', () => ({
  useInventoryWorkspace: () => ({ id: 10, billing_policy: { mode: 'shared', hostel_ids: [1, 2] } }),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'mess', hostel_id: 1 } }) }));
vi.mock('../../services/api', () => ({
  messAPI: { getItemStock: vi.fn(), getMonthlyConsumption: vi.fn(), previewMonthlyConsumption: vi.fn(), postMonthlyConsumption: vi.fn() },
}));
vi.mock('antd', async importOriginal => {
  const antd = await importOriginal();
  return { ...antd, Select: ({ options, value, onChange, 'aria-label': label }) => <select aria-label={label} value={value || ''}
    onChange={event => onChange(Number(event.target.value))}><option value="">Select</option>
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select> };
});

const response = data => ({ data: { data } });
const mount = onPosted => render(<MemoryRouter><MonthlyConsumptionEntry active revision={0} onPosted={onPosted} /></MemoryRouter>);

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});
beforeEach(() => {
  vi.clearAllMocks();
  messAPI.getItemStock.mockResolvedValue(response([{ Item: { id: 7, name: 'Rice', unit_id: 3, UOM: { abbreviation: 'kg' } } }]));
  messAPI.getMonthlyConsumption.mockResolvedValue(response({ method: null, label: 'Shared kitchen' }));
  messAPI.previewMonthlyConsumption.mockResolvedValue(response({ label: 'Shared kitchen', total_cost: 1150,
    items: [{ item_id: 7, name: 'Rice', unit: 'kg', quantity: 25, cost: 1150 }] }));
  messAPI.postMonthlyConsumption.mockResolvedValue(response({ total_cost: 1150 }));
});
afterEach(cleanup);

it('reviews the monthly cost before posting the selected quantities', async () => {
  const onPosted = vi.fn();
  mount(onPosted);
  fireEvent.click(await screen.findByRole('button', { name: 'Add item' }));
  await screen.findByRole('option', { name: 'Rice' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Item' }), { target: { value: '7' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity used' }), { target: { value: '25' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review monthly total' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Total cost ₹1,150.00')).toBeInTheDocument();
  expect(messAPI.postMonthlyConsumption).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Post and deduct stock' }));
  await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
  expect(messAPI.postMonthlyConsumption).toHaveBeenCalledWith({
    month: expect.stringMatching(/^\d{4}-\d{2}$/), items: [{ item_id: 7, quantity: 25 }], expected_total_cost: 1150,
  });
});

it('shows the report link and prevents monthly entry when daily entries exist', async () => {
  messAPI.getMonthlyConsumption.mockResolvedValue(response({ method: 'daily', blocked_reason: 'This month already has daily consumption.' }));
  mount(vi.fn());
  expect(await screen.findByText('This month already has daily consumption.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View Consumption Report' })).toHaveAttribute('href', expect.stringContaining('/consumption-report'));
  expect(screen.queryByRole('button', { name: 'Add item' })).not.toBeInTheDocument();
});
