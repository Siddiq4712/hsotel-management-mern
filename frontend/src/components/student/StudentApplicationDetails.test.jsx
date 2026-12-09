import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import StudentApplicationDetails from './StudentApplicationDetails';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the gate pass reviewer, movements, and planned-versus-actual return timing', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  render(<StudentApplicationDetails kind="gatepass" row={{
    id: 4,
    status: 'late_return',
    purpose: 'Family visit',
    destination: 'Coimbatore',
    createdAt: '2026-10-09T09:00:00+05:30',
    approved_date: '2026-10-09T10:00:00+05:30',
    Approver: { userName: 'Sample Warden' },
    remarks: 'Use the main gate.',
    from_date: '2026-10-10T08:00:00+05:30',
    exit_time: '2026-10-10T08:02:00+05:30',
    to_date: '2026-10-10T19:00:00+05:30',
    return_time: '2026-10-10T19:15:00+05:30',
  }} />);

  expect(screen.getByText('Sample Warden')).toBeInTheDocument();
  expect(screen.getByText(/10:00 AM · Sample Warden/)).toBeInTheDocument();
  expect(screen.getByText('15 minutes late')).toBeInTheDocument();
  expect(screen.getByText('Exit recorded')).toBeInTheDocument();
  expect(screen.getByText('Return recorded')).toBeInTheDocument();
  expect(screen.getByText('Use the main gate.')).toBeInTheDocument();
});
