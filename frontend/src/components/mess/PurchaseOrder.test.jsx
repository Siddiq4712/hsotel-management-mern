import React from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import Purchases from './PurchaseOrder';
import { messAPI } from '../../services/api';

vi.setConfig({ testTimeout: 30000 });

vi.mock('../../services/api', () => ({ messAPI: {
  getReceivedPurchaseOrders: vi.fn(), getItems: vi.fn(), getStores: vi.fn(), receivePurchaseOrder: vi.fn(),
  getInventoryTransactions: vi.fn(), recordInventoryPurchase: vi.fn(),
} }));
const access = vi.hoisted(() => ({ can: vi.fn() }));
vi.mock('../../context/PermissionContext', async importOriginal => ({
  ...await importOriginal(), usePermissions: () => ({ can: access.can }),
}));
vi.mock('./PurchaseSuggestions', () => ({ default: ({ onReceiveItem }) => <button onClick={() => onReceiveItem({ item_id: 1, quantity_needed: 10 })}>Receive suggested rice</button> }));
vi.mock('antd', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, message: { success: vi.fn(), error: vi.fn() },
    Select: ({ options, value, onChange, id, placeholder, disabled }) => <select id={id} value={value ?? ''} disabled={disabled} onChange={event => onChange(Number(event.target.value))}>
      <option value="">{placeholder}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>,
  };
});
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});
beforeEach(() => {
  vi.clearAllMocks();
  access.can.mockReturnValue(true);
  messAPI.getItems.mockResolvedValue({ data: { data: [{ id: 1, name: 'Rice', unit_id: 3, UOM: { abbreviation: 'kg' } }] } });
  messAPI.getStores.mockResolvedValue({ data: { data: [{ id: 2, name: 'Supplier One' }] } });
  messAPI.getReceivedPurchaseOrders.mockResolvedValue({ data: { data: [] } });
  messAPI.getInventoryTransactions.mockResolvedValue({ data: { data: [] } });
  messAPI.receivePurchaseOrder.mockResolvedValue({ data: { success: true } });
  messAPI.recordInventoryPurchase.mockResolvedValue({ data: { success: true } });
});
afterEach(cleanup);

it('records received quantities and rates without making an expense request', async () => {
  const user = userEvent.setup();
  render(<Purchases />);
  const receive = await screen.findByRole('button', { name: 'Record Purchase', exact: true });
  await waitFor(() => expect(receive).toBeEnabled());
  fireEvent.click(receive);
  fireEvent.change(screen.getByLabelText('Order reference (optional)'), { target: { value: 'PO-001' } });
  fireEvent.change(screen.getByLabelText('Supplier store'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Item', { exact: true }), { target: { value: '1' } });
  await user.type(screen.getByLabelText('Received quantity'), '10');
  await user.type(screen.getByLabelText('Purchase rate (₹ / unit)'), '50');
  expect(await screen.findByText('Total purchase value: ₹500.00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save purchase & add stock' }));
  await waitFor(() => expect(messAPI.receivePurchaseOrder).toHaveBeenCalledWith({ order_reference: 'PO-001', store_id: 2, items: [{ item_id: 1, quantity: 10, unit_price: 50 }] }));
  expect(messAPI.recordInventoryPurchase).not.toHaveBeenCalled();
  await waitFor(() => expect(message.success).toHaveBeenCalled());
});

it('lets suggestions prefill quantity and preserves the form on a duplicate receipt rejection', async () => {
  const user = userEvent.setup();
  render(<Purchases />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Record Purchase', exact: true })).toBeEnabled());
  fireEvent.click(screen.getByRole('tab', { name: 'Purchase Suggestions' }));
  fireEvent.click(await screen.findByText('Receive suggested rice'));
  expect(screen.getByLabelText('Received quantity')).toHaveValue('10.00');
  fireEvent.change(screen.getByLabelText('Order reference (optional)'), { target: { value: 'PO-EXISTING' } });
  fireEvent.change(screen.getByLabelText('Supplier store'), { target: { value: '2' } });
  await user.type(screen.getByLabelText('Purchase rate (₹ / unit)'), '40');
  messAPI.receivePurchaseOrder.mockRejectedValue({ response: { data: { message: 'Already received.' } } });
  fireEvent.click(screen.getByRole('button', { name: 'Save purchase & add stock' }));
  expect(await screen.findByText('Already received.')).toBeInTheDocument();
  expect(screen.getByLabelText('Order reference (optional)')).toHaveValue('PO-EXISTING');
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('prefills the master price and saves a direct purchase when the reference is blank', async () => {
  const user = userEvent.setup();
  messAPI.getItems.mockResolvedValue({ data: { data: [{ id: 1, name: 'Rice', unit_price: '52.50', unit_id: 3, UOM: { abbreviation: 'kg' } }] } });
  render(<Purchases />);
  const record = screen.getByRole('button', { name: 'Record Purchase', exact: true });
  await waitFor(() => expect(record).toBeEnabled());
  fireEvent.click(record);
  fireEvent.change(screen.getByLabelText('Supplier store'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Item', { exact: true }), { target: { value: '1' } });
  expect(screen.getByLabelText('Purchase rate (₹ / unit)')).toHaveValue('52.50');
  await user.type(screen.getByLabelText('Received quantity'), '3');
  expect(await screen.findByText('Total purchase value: ₹157.50')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save purchase & add stock' }));
  await waitFor(() => expect(messAPI.recordInventoryPurchase).toHaveBeenCalledWith({
    items: [{ item_id: 1, quantity: 3, unit_price: 52.5, store_id: 2, unit: 'kg', unit_id: 3 }],
  }));
  expect(messAPI.receivePurchaseOrder).not.toHaveBeenCalled();
});

it('shows old direct purchases and groups order lines without listing them twice', async () => {
  messAPI.getInventoryTransactions.mockResolvedValue({ data: { data: [
    { id: 9, Item: { name: 'Rice' }, Store: { name: 'Supplier One' }, transaction_date: '2026-12-08', quantity: 10, unit_price: 50 },
    { id: 8, Item: { name: 'Sugar' }, Store: { name: 'Supplier Two' }, transaction_date: '2026-12-07', quantity: 4, unit_price: 30 },
  ] } });
  messAPI.getReceivedPurchaseOrders.mockResolvedValue({ data: { data: [
    { key: 'order-1', order_reference: 'PO-001', store_name: 'Supplier One', received_date: '2026-12-08', total_amount: 500,
      items: [{ id: 9, item_name: 'Rice', quantity: 10, unit_price: 50 }] },
  ] } });
  render(<Purchases />);
  expect(await screen.findByText('PO-001')).toBeInTheDocument();
  expect(screen.getAllByText('Rice')).toHaveLength(1);
  expect(screen.getByText('Sugar')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Search purchases'), { target: { value: 'po-001' } });
  expect(screen.getByText('PO-001')).toBeInTheDocument();
  expect(screen.queryByText('Sugar')).not.toBeInTheDocument();
});

it('keeps the direct entry form available to inventory staff and loads only permitted history', async () => {
  access.can.mockImplementation(screen => screen === 'inventory');
  render(<Purchases />);
  const record = screen.getByRole('button', { name: 'Record Purchase', exact: true });
  await waitFor(() => expect(record).toBeEnabled());
  fireEvent.click(record);
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(screen.queryByLabelText(/Order reference/)).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Purchase Suggestions' })).not.toBeInTheDocument();
  expect(messAPI.getReceivedPurchaseOrders).not.toHaveBeenCalled();
});
