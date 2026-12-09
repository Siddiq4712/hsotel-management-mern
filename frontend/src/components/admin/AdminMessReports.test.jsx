import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AdminMessReports from './AdminMessReports';
import { adminAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  adminAPI: {
    getHostels: vi.fn(),
    getMessReport: vi.fn(),
  },
}));
vi.mock('../../utils/billingDate', async () => {
  const moment = (await import('moment')).default;
  return { initialBillingDate: () => moment('2026-12-01') };
});
vi.mock('../common/MonthSelector', () => ({
  MonthStringSelector: ({ id, value, onChange }) => (
    <input id={id} aria-label="Report month" value={value} onChange={event => onChange(event.target.value)} />
  ),
}));
vi.mock('../common/PermissionControls', () => ({
  PermissionButton: ({ children, disabled, onClick, type, htmlType }) => (
    <button type={htmlType || 'button'} disabled={disabled} onClick={onClick} data-variant={type}>{children}</button>
  ),
}));
vi.mock('antd', () => {
  const Wrap = ({ children }) => <div>{children}</div>;
  return {
    Alert: ({ title, message, description }) => <div>{title || message}{description}</div>,
    Empty: ({ description }) => <div>{description}</div>,
    Input: ({ id, value, onChange, 'aria-label': ariaLabel }) => <input id={id} aria-label={ariaLabel} value={value} onChange={onChange} />,
    Select: ({ id, options = [], value, onChange, placeholder, 'aria-label': ariaLabel }) => (
      <select id={id} aria-label={ariaLabel} value={value ?? ''} onChange={event => onChange(Number(event.target.value) || event.target.value)}>
        <option value="">{placeholder || 'Select'}</option>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    ),
    Table: ({ dataSource = [], columns = [] }) => (
      <table>
        <thead><tr>{columns.map(column => <th key={column.key}>{column.title}</th>)}</tr></thead>
        <tbody>
          {dataSource.map((row, index) => (
            <tr key={index}>{columns.map(column => <td key={column.key}>{column.render(row[column.dataIndex], row, index)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    ),
    Tabs: ({ activeKey, defaultActiveKey, onChange, items = [] }) => {
      const [internalKey, setInternalKey] = React.useState(defaultActiveKey ?? items[0]?.key);
      const currentKey = activeKey ?? internalKey;
      const selectTab = key => {
        if (activeKey === undefined) setInternalKey(key);
        onChange?.(key);
      };
      const activeItem = items.find(item => item.key === currentKey) || items[0];
      return (
        <div>
          <div role="tablist">
            {items.map(item => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={item.key === currentKey}
                onClick={() => selectTab(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {activeItem ? <div role="tabpanel">{activeItem.children}</div> : null}
        </div>
      );
    },
    Typography: { Title: ({ children, id }) => <h2 id={id}>{children}</h2>, Text: Wrap, Paragraph: Wrap },
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  adminAPI.getHostels.mockResolvedValue({ data: { data: [{ id: 1, name: 'North Hostel' }, { id: 2, name: 'South Hostel' }] } });
});
afterEach(cleanup);

it('shows daily rate summary, separate water food total, formatted values, and shared scope', async () => {
  adminAPI.getMessReport.mockResolvedValue({
    data: {
      data: {
        status: 'Calculated preview',
        billingMode: 'shared',
        scopeLabel: 'North Hostel + South Hostel',
        expenses: [{ name: 'Rice & Grocery', amount: 12000 }, { name: 'Water Charges', amount: 1500 }],
        subTotal: 13500,
        deductions: {
          cashToken: { amount: 500 },
          creditToken: { amount: 0 },
          specialOrders: { amount: 1000 },
          guestIncome: { amount: 0 },
        },
        totalDeductions: 1500,
        totalExpenses: 12000,
        waterTotal: 1500,
        foodExpenses: 10500,
        totalManDays: 100,
        dailyRate: 105,
      },
    },
  });

  render(<AdminMessReports kind="daily-rate" />);
  const hostelSelect = await screen.findByLabelText('Hostel');
  await waitFor(() => expect(within(hostelSelect).getByRole('option', { name: 'North Hostel' })).toBeInTheDocument());
  fireEvent.change(hostelSelect, { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));

  expect(await screen.findByText('North Hostel + South Hostel · 2026-12')).toBeInTheDocument();
  expect(screen.getByText('Calculated preview')).toBeInTheDocument();
  expect(screen.getByText('₹105.00 / day')).toBeInTheDocument();
  expect(screen.getByText('₹10,500.00')).toBeInTheDocument();

  const table = screen.getByRole('table');
  expect(within(table).getByText('Water charges (billed separately)')).toBeInTheDocument();
  expect(within(table).getByText('Net food expenses')).toBeInTheDocument();
  expect(within(table).getByText('10,500.00')).toBeInTheDocument();
  expect(within(table).getByText('105.00')).toBeInTheDocument();
});

it('shows all four reports on one page and preserves shared hostel and month filters across tabs', async () => {
  adminAPI.getMessReport.mockImplementation(async (_hostelId, kind) => {
    if (kind === 'monthly-mess') {
      return {
        data: {
          data: {
            status: 'Finalized',
            rows: [{
              name: 'Example Student', messDays: 25, dailyRate: 90, messAmount: 2250,
              additionalAmount: 40, bedCharges: 10, guestIncome: 25, hinduIndianExpress: 15,
              aprilFine: 5, total: 2345.3, netAmount: 2346,
            }],
          },
        },
      };
    }
    if (kind === 'daily-rate') {
      return {
        data: {
          data: {
            status: 'Calculated preview',
            expenses: [{ name: 'Rice & Grocery', amount: 12000 }],
            subTotal: 12000,
            deductions: {},
            totalDeductions: 0,
            totalExpenses: 12000,
            waterTotal: 0,
            foodExpenses: 12000,
            totalManDays: 100,
            dailyRate: 120,
          },
        },
      };
    }
    if (kind === 'mess-expenses') {
      return {
        data: {
          data: {
            status: 'Expense ledger',
            total: 1250.4,
            categories: [{ category: 'Gas', amount: 1250.4 }],
            entries: [{ date: '2026-12-03', category: 'Gas', scope: 'North Hostel', description: 'Cylinder refill', recordedBy: 'Mess Staff', amount: 1250.4 }],
          },
        },
      };
    }
    return {
      data: {
        data: {
          veg: [{ name: 'Food Student', roll_number: '22CS01', room_number: '101', meal_type: 'Breakfast', category: 'Veg', food: 'Dosa', quantity: 2 }],
          nonVeg: [],
          unclassified: [],
        },
      },
    };
  });

  render(<AdminMessReports />);
  expect(screen.getByRole('heading', { name: 'Mess Reports' })).toBeInTheDocument();
  const tabs = ['Monthly Mess Report', 'Daily Rate Report', 'Mess Expense Details', 'Additional Food Report'];
  tabs.forEach(tabName => expect(screen.getByRole('tab', { name: tabName })).toBeInTheDocument());

  const hostelSelect = await screen.findByLabelText('Hostel');
  await waitFor(() => expect(within(hostelSelect).getByRole('option', { name: 'North Hostel' })).toBeInTheDocument());
  fireEvent.change(hostelSelect, { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Report month'), { target: { value: '2026-04' } });
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  expect(await screen.findByRole('cell', { name: 'Example Student' })).toBeInTheDocument();
  expect(adminAPI.getMessReport).toHaveBeenCalledWith(1, 'monthly-mess', { month: 4, year: 2026 });

  fireEvent.click(screen.getByRole('tab', { name: 'Daily Rate Report' }));
  expect(screen.getByLabelText('Hostel')).toHaveValue('1');
  expect(screen.getByLabelText('Report month')).toHaveValue('2026-04');
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  expect(await screen.findByText('₹120.00 / day')).toBeInTheDocument();
  expect(adminAPI.getMessReport).toHaveBeenCalledWith(1, 'daily-rate', { month: 4, year: 2026 });

  fireEvent.click(screen.getByRole('tab', { name: 'Mess Expense Details' }));
  expect(screen.getByLabelText('Hostel')).toHaveValue('1');
  expect(screen.getByLabelText('Report month')).toHaveValue('2026-04');
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  expect(await screen.findByText('Total expenses · ₹1,250.40')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Recorded entries' }));
  expect(await screen.findByRole('cell', { name: 'Cylinder refill' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'Additional Food Report' }));
  expect(screen.getByLabelText('Hostel')).toHaveValue('1');
  fireEvent.change(screen.getByLabelText('Serving date'), { target: { value: '2026-04-20' } });
  fireEvent.change(screen.getByLabelText('Meal'), { target: { value: 'Breakfast' } });
  fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
  expect(await screen.findByRole('cell', { name: 'Dosa' })).toBeInTheDocument();
  expect(adminAPI.getMessReport).toHaveBeenCalledWith(1, 'additional-food', { date: '2026-04-20', meal_type: 'Breakfast' });

  fireEvent.click(screen.getByRole('tab', { name: 'Monthly Mess Report' }));
  expect(screen.getByLabelText('Report month')).toHaveValue('2026-04');
  expect(screen.getByRole('cell', { name: 'Example Student' })).toBeInTheDocument();
}, 15000);
