import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MyMessCharges from './MyMessCharges';
import { studentAPI } from '../../services/api';

vi.mock('../../services/api', () => ({ studentAPI: { getMyDailyMessCharges: vi.fn() } }));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => vi.unstubAllGlobals());

it('shows the student statement in Mess Details and keeps the payment action', async () => {
  studentAPI.getMyDailyMessCharges.mockResolvedValue({ data: { data: {
    monthlySummary: {
      monthlyCalculatedDailyRate: 50,
      studentTotalManDaysForMonth: 20,
      totalMonthlySpecialFoodCost: 25,
      historicalFinalAmount: 1100,
      baseDays: 25,
      approvedReductionDays: 5,
      flatFees: [{ fee_type: 'water_fee', amount: 80 }],
    },
    dailyCharges: [{ date: '2026-12-01', attendance_status: 'P', baseMessCharge: 50, specialFoodCost: 25, dailyTotalCharge: 75 }],
  } } });

  render(<MyMessCharges />);
  expect(screen.getByRole('heading', { name: 'Mess Details' })).toBeVisible();
  expect(await screen.findByText('₹1,100.00')).toBeVisible();
  expect(screen.getByText('water fee')).toBeVisible();
  expect(screen.getByText('Present')).toBeVisible();
  expect(screen.getByText('₹75.00')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Pay Mess Fees (IOB)' })).toHaveAttribute('href',
    'https://www.iobnet.co.in/iobpay/commonpage.do?type=MESS%20FEES');
});
