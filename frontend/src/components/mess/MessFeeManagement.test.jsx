import React from 'react';
import { App } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import MessFeeManagement from './MessFeeManagement';
import { messAPI } from '../../services/api';

vi.mock('../../services/api', () => ({
  messAPI: { generateMonthlyMessReport: vi.fn(), generateDailyRateReport: vi.fn(), getStudents: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows finalized amounts from the billing service and preserves their rounding', async () => {
  messAPI.generateMonthlyMessReport.mockResolvedValue({
    data: { finalized: true, summary: { dailyRate: 17.25, grandTotal: 88 }, data: [{
      studentId: 1, name: 'Test Resident', regNo: '123', baseDays: 6, approvedReductionDays: 1, messDays: 5,
      dailyRate: 17.25, messAmount: 86.25, waterCharges: 1.10, additionalAmount: 1.10,
      total: 87.35, roundingUp: 0.65, finalAmount: 88, bedCharges: 0, hinduIndianExpress: 0,
    }] },
  });
  render(<App><MessFeeManagement /></App>);
  fireEvent.click(await screen.findByRole('button', { name: 'View bill for Test Resident' }));
  const details = await screen.findByRole('dialog');
  expect(within(details).getByText('Billable days')).toBeInTheDocument();
  expect(within(details).getByText('₹86.25')).toBeInTheDocument();
  expect(within(details).getByText('Payable amount · ₹88.00')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Bills finalized' })).toBeDisabled();
  expect(messAPI.generateDailyRateReport).not.toHaveBeenCalled();
  expect(messAPI.getStudents).not.toHaveBeenCalled();
});

it('keeps issuing available for students whose saved-rate bills have yet to be issued', async () => {
  messAPI.generateMonthlyMessReport.mockResolvedValue({
    data: { ratesLocked: true, issuedCount: 1, finalized: false, summary: {}, data: [
      { studentId: 1, name: 'Issued resident', issued: true, finalAmount: 200 },
      { studentId: 2, name: 'Remaining resident', issued: false, finalAmount: 125 },
    ] },
  });
  render(<App><MessFeeManagement /></App>);
  expect(await screen.findByText('1 of 2 bills issued')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Finalize & Send Emails' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Add Manual Fee' })).toBeDisabled();
});

it('shows the workbook amount and identifies the historical preview', async () => {
  messAPI.generateMonthlyMessReport.mockResolvedValue({
    data: { workbookStatement: true, finalized: false, summary: { dailyRate: 95.25 }, data: [{
      studentId: 1, name: 'Workbook Resident', regNo: '123', messDays: 29, dailyRate: 95.25,
      messAmount: 2762.25, waterCharges: 0, additionalAmount: 450, bedCharges: 0, hinduIndianExpress: 39.88,
      total: 3252.13, roundingUp: 0.87, finalAmount: 3253,
    }] },
  });
  render(<App><MessFeeManagement /></App>);
  expect(await screen.findByText('Workbook preview')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Finalize & Send Emails' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'View bill for Workbook Resident' }));
  const details = await screen.findByRole('dialog');
  expect(within(details).getByText('Daily mess rate (includes water)')).toBeInTheDocument();
  expect(within(details).getByText('Payable amount · ₹3,253.00')).toBeInTheDocument();
});
