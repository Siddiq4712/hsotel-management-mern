import React from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import StockManagement from './StockManagement';
import { messAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  messAPI: {
    getItemStock: vi.fn(),
    getItems: vi.fn(),
    getItemCategories: vi.fn(),
    getUOMs: vi.fn(),
    updateItemStock: vi.fn(),
    updateStockItemDetails: vi.fn(),
    createBulkStock: vi.fn(),
    exportUnitRateCalculation: vi.fn(),
  },
}));

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});

beforeEach(() => {
  vi.clearAllMocks();
  messAPI.getItemStock.mockResolvedValue({
    data: {
      data: [
        {
          id: 1,
          inventory_id: 10,
          item_id: 7,
          hostel_id: 1,
          current_stock: 25,
          minimum_stock: 10,
          effective_unit_price: 54.5,
          Item: {
            id: 7,
            name: 'Basmati Rice',
            category_id: 2,
            unit_id: 3,
            tbl_ItemCategory: { name: 'Grains' },
            UOM: { abbreviation: 'kg' },
          },
        },
        {
          id: 2,
          inventory_id: 10,
          item_id: 8,
          hostel_id: 1,
          current_stock: 2,
          minimum_stock: 5,
          effective_unit_price: 120,
          Item: {
            id: 8,
            name: 'Sunflower Oil',
            category_id: 4,
            unit_id: 6,
            tbl_ItemCategory: { name: 'Oils' },
            UOM: { abbreviation: 'L' },
          },
        },
      ],
    },
  });
  messAPI.getItems.mockResolvedValue({
    data: {
      data: [
        { id: 7, name: 'Basmati Rice', category_id: 2, unit_id: 3, UOM: { abbreviation: 'kg' } },
        { id: 8, name: 'Sunflower Oil', category_id: 4, unit_id: 6, UOM: { abbreviation: 'L' } },
      ],
    },
  });
  messAPI.getItemCategories.mockResolvedValue({
    data: {
      data: [
        { id: 2, name: 'Grains' },
        { id: 4, name: 'Oils' },
      ],
    },
  });
  messAPI.getUOMs.mockResolvedValue({
    data: {
      data: [
        { id: 3, name: 'Kilogram', abbreviation: 'kg' },
        { id: 6, name: 'Litre', abbreviation: 'L' },
      ],
    },
  });
  messAPI.updateStockItemDetails.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

it('renders arranged current stock columns, summary totals, and filters low stock items', async () => {
  render(<StockManagement />);
  await screen.findByText('Basmati Rice');

  for (const heading of ['Material name', 'Category', 'Unit', 'Current stock', 'Weighted unit rate', 'Stock value', 'Stock status', 'Actions']) {
    expect(screen.getAllByText(heading).length).toBeGreaterThan(0);
  }
  expect(screen.getByText('₹54.50')).toBeInTheDocument();
  expect(screen.getByText('₹1,362.50')).toBeInTheDocument();
  expect(screen.getByText('Showing 2 of 2 items')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('switch', { name: 'Low stock only' }));
  expect(screen.queryByText('Basmati Rice')).not.toBeInTheDocument();
  expect(screen.getByText('Sunflower Oil')).toBeInTheDocument();
  expect(screen.getByText('Showing 1 of 2 items')).toBeInTheDocument();
}, 15000);

it('edits item details including current stock, minimum stock, and unit rate', async () => {
  render(<StockManagement />);
  await screen.findByText('Basmati Rice');

  fireEvent.click(screen.getByRole('button', { name: 'Edit Basmati Rice' }));
  const dialog = await screen.findByRole('dialog');

  fireEvent.change(within(dialog).getByLabelText('Item Name'), { target: { value: 'Ponni Rice' } });
  fireEvent.change(within(dialog).getByLabelText('Current Stock'), { target: { value: '30' } });
  fireEvent.change(within(dialog).getByLabelText('Minimum Stock'), { target: { value: '12' } });
  fireEvent.change(within(dialog).getByLabelText('Unit Rate (₹)'), { target: { value: '62.25' } });

  fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

  await waitFor(() => {
    expect(messAPI.updateStockItemDetails).toHaveBeenCalledWith(7, {
      name: 'Ponni Rice',
      category_id: 2,
      unit_id: 3,
      current_stock: 30,
      minimum_stock: 12,
      unit_rate: 62.25,
      rate_edited: true,
    });
  }, { timeout: 10000 });
}, 15000);
